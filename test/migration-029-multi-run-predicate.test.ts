/**
 * Regression test for migration 029 predicate fix.
 *
 * Verifies that the corrected CTE predicate (count(DISTINCT pending_approval_step_id) = 1)
 * correctly handles multiple workflow_runs rows sharing the same run_id and/or
 * pending_approval_step_id, without causing ambiguous authorization or false rejections.
 */

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { up as repairApprovalResumptionTargets } from '../packages/db/src/migrations/029_authoritative_approval_resumption_targets.js';
import { db } from '../packages/db/src/index.js';

// Skip if not in disposable PostgreSQL environment
if (process.env.CI_DISPOSABLE_DATABASE !== 'true' || process.env.DATABASE_URL !== process.env.ISOLATED_TEST_DATABASE_URL) {
  console.warn('[SKIP] migration-029-multi-run-predicate requires disposable PostgreSQL');
  process.exit(0);
}

async function main() {
  const runId = `cert_multi_run_${randomUUID()}`;
  const requestId = `cert_req_${randomUUID()}`;
  const callId = `cert_call_${randomUUID()}`;
  const stepId1 = 'step_alpha';
  const stepId2 = 'step_beta';
  const now = Date.now();

  // Clean up any prior runs with same tag prefix
  await db('approval_resumption_outbox').whereLike('run_id', `${runId.split('_')[0]}_%`).del();
  await db('workflow_runs').whereLike('run_id', `${runId.split('_')[0]}_%`).del();
  await db('runs').where({ id: runId }).del();

  try {
    // ===== Fixture setup =====

    // Create parent run in WAITING_FOR_APPROVAL state
    await db('runs').insert({
      id: runId,
      principal_id: `cert_principal_${randomUUID()}`,
      workspace_id: `cert_workspace_${randomUUID()}`,
      session_id: `sess_cert_${randomUUID()}`,
      prompt: 'multi-run predicate regression test',
      status: 'WAITING_FOR_APPROVAL',
      state: 'WAITING_FOR_APPROVAL',
      execution_checkpoint: 'WAITING_FOR_APPROVAL',
      pending_approval: JSON.stringify({
        id: requestId,
        runId,
        toolCall: { id: callId, name: 'test_tool', arguments: {} },
        permissionLevel: 'WRITE'
      }),
      createdAt: now,
      updatedAt: now,
    });

    // Create approval request with PENDING status
    await db('approvals').insert({
      id: requestId,
      run_id: runId,
      tool_call_id: callId,
      status: 'PENDING',
      permission_level: 'WRITE',
      risk: 'medium',
      argument_fingerprint: JSON.stringify({}),
      created_at: now,
    });

    // Create outbox row in valid state for repair (APPROVED_UNCLAIMED)
    await db('approval_resumption_outbox').insert({
      id: `cert_outbox_${randomUUID()}`,
      approval_id: requestId,
      run_id: runId,
      principal_id: null, // will be set below from runs table
      workspace_id: null,
      decision: 'ALLOW_ONCE',
      state: 'APPROVED_UNCLAIMED',
      target_type: 'RUN', // ambiguous — needs repair to WORKFLOW
      workflow_run_id: null,
      workflow_step_id: null,
      fencing_token: 0,
      attempts: 0,
      created_at: now,
      updated_at: now,
    });

    const runRow = await db('runs').where({ id: runId }).first();
    const principalId = runRow.principal_id;
    const workspaceId = runRow.workspace_id;

    // Update outbox with correct principal/workspace from the run
    await db('approval_resumption_outbox')
      .where({ approval_id: requestId })
      .update({ principal_id: principalId, workspace_id: workspaceId });

    // Create tool_call row matching approval requirements
    await db('tool_calls').insert({
      id: callId,
      run_id: runId,
      tool: 'test_tool',
      arguments: JSON.stringify({}),
      status: 'PENDING',
      started_at: now,
    }).onConflict('id').ignore();

    // Update approval to match outbox decision (required by CTE condition a.status = o.decision)
    await db('approvals')
      .where({ id: requestId })
      .update({ status: 'ALLOW_ONCE', resolved_by: principalId });

    // ===== TEST 1: Two workflow_runs with SAME pending_approval_step_id =====
    // This simulates a scenario where two physical rows share the same step.
    // The predicate should count only ONE distinct step, so repair SHOULD succeed.

    const wfRunId1 = `cert_wf_run_1_${randomUUID()}`;
    const wfRunId2 = `cert_wf_run_2_${randomUUID()}`;

    await db('workflow_definitions').insert({
      id: `cert_wf_def_${randomUUID()}`, version: 1, name: 'test', principal_id: principalId,
      input_schema: '{}', steps: JSON.stringify([{ stepId: stepId1 }]), execution_policy: '{}', output_schema: '{}',
      created_at: now, updated_at: now,
    });

    // Two workflow_runs rows sharing the SAME run_id and SAME pending_approval_step_id
    await db('workflow_runs').insert([
      { id: wfRunId1, workflow_id: null as any, run_id: runId, principal_id: principalId, session_id: `sess_${randomUUID()}`, state: 'WAITING_FOR_APPROVAL', step_states: '{}', step_outputs: '{}', step_attempts: '{}', pending_approval_step_id: stepId1, created_at: now, updated_at: now },
      { id: wfRunId2, workflow_id: null as any, run_id: runId, principal_id: principalId, session_id: `sess_${randomUUID()}`, state: 'WAITING_FOR_APPROVAL', step_states: '{}', step_outputs: '{}', step_attempts: '{}', pending_approval_step_id: stepId1, created_at: now, updated_at: now },
    ]);

    // Create matching workflow_steps for both rows (required by JOIN condition)
    await db('workflow_steps').insert([
      { id: `cert_wf_step_1_${randomUUID()}`, workflow_run_id: wfRunId1, step_id: stepId1, name: 'step-alpha', state: 'WAITING_FOR_APPROVAL', depends_on: '[]', attempt: 1, side_effect_level: 'NONE', approval_required: true },
      { id: `cert_wf_step_2_${randomUUID()}`, workflow_run_id: wfRunId2, step_id: stepId1, name: 'step-alpha', state: 'WAITING_FOR_APPROVAL', depends_on: '[]', attempt: 1, side_effect_level: 'NONE', approval_required: true },
    ]);

    // Also create the run's WAITING_FOR_APPROVAL state row (required by CTE)
    await db('runs').where({ id: runId }).update({ state: 'WAITING_FOR_APPROVAL' });

    console.log('[TEST 1] Two workflow_runs with SAME pending_approval_step_id...');

    // Before repair
    const preRepair = await db('approval_resumption_outbox').where({ approval_id: requestId }).first();
    assert.equal(preRepair.target_type, 'RUN', 'Pre-repair target should be RUN (ambiguous)');

    // Run migration repair
    await repairApprovalResumptionTargets(db);

    // After repair — should succeed because count(DISTINCT stepId) = 1
    const postRepairSameStep = await db('approval_resumption_outbox').where({ approval_id: requestId }).first();
    assert.equal(postRepairSameStep.target_type, 'WORKFLOW',
      'TEST 1 FAILED: Should repair to WORKFLOW when two rows share the same step (distinct count = 1)');
    assert.ok(postRepairSameStep.workflow_run_id,
      'TEST 1 FAILED: workflow_run_id should be set after repair');

    console.log('[TEST 1] PASSED — distinct step count = 1 correctly allows repair');

    // ===== TEST 2: Two workflow_runs with DIFFERENT pending_approval_step_ids =====
    // Reset outbox to ambiguous state
    await db('approval_resumption_outbox').where({ approval_id: requestId }).update({
      target_type: 'RUN', workflow_run_id: null, workflow_step_id: null, state: 'APPROVED_UNCLAIMED'
    });

    // Delete the duplicate step and add a second distinct pending step
    await db('workflow_steps').del();

    const wfRunId3 = `cert_wf_run_3_${randomUUID()}`;
    await db('workflow_runs').where({ id: wfRunId2 }).del();
    await db('workflow_runs').insert({
      id: wfRunId3, workflow_id: null as any, run_id: runId, principal_id: principalId, session_id: `sess_${randomUUID()}`,
      state: 'WAITING_FOR_APPROVAL', step_states: '{}', step_outputs: '{}', step_attempts: '{}', pending_approval_step_id: stepId2,
      created_at: now, updated_at: now,
    });

    // Create workflow_steps for both distinct steps (one per row)
    await db('workflow_steps').insert([
      { id: `cert_wf_step_3_${randomUUID()}`, workflow_run_id: wfRunId1, step_id: stepId1, name: 'step-alpha', state: 'WAITING_FOR_APPROVAL', depends_on: '[]', attempt: 1, side_effect_level: 'NONE', approval_required: true },
      { id: `cert_wf_step_4_${randomUUID()}`, workflow_run_id: wfRunId3, step_id: stepId2, name: 'step-beta', state: 'WAITING_FOR_APPROVAL', depends_on: '[]', attempt: 1, side_effect_level: 'NONE', approval_required: true },
    ]);

    console.log('[TEST 2] Two workflow_runs with DIFFERENT pending_approval_step_ids...');

    // Before repair — should still be RUN (ambiguous)
    const preRepairDiff = await db('approval_resumption_outbox').where({ approval_id: requestId }).first();
    assert.equal(preRepairDiff.target_type, 'RUN', 'Pre-repair target should be RUN');

    // Run migration repair again
    await repairApprovalResumptionTargets(db);

    // After repair — should NOT succeed because count(DISTINCT stepId) = 2 > 1
    const postRepairDiffStep = await db('approval_resumption_outbox').where({ approval_id: requestId }).first();
    assert.equal(postRepairDiffStep?.target_type, 'RUN',
      'TEST 2 FAILED: Should NOT repair when two distinct pending steps exist (distinct count > 1)');

    console.log('[TEST 2] PASSED — distinct step count = 2 correctly blocks ambiguous repair');

    // ===== TEST 3: Single workflow_run with valid state (baseline) =====
    await db('approval_resumption_outbox').where({ approval_id: requestId }).update({
      target_type: 'RUN', workflow_run_id: null, workflow_step_id: null, state: 'APPROVED_UNCLAIMED'
    });

    // Clean up extra rows — keep only one valid row
    await db('workflow_runs').where({ id: wfRunId3 }).del();
    await db('workflow_steps').whereIn('id', ['cert_wf_step_4_cert_wf_step_5']).del().catch(() => {});

    console.log('[TEST 3] Single workflow_run baseline...');

    // Run repair — should succeed (baseline case)
    await repairApprovalResumptionTargets(db);

    const postRepairSingle = await db('approval_resumption_outbox').where({ approval_id: requestId }).first();
    assert.equal(postRepairSingle.target_type, 'WORKFLOW',
      'TEST 3 FAILED: Should repair to WORKFLOW for single valid workflow_run');
    assert.ok(postRepairSingle.workflow_step_id === stepId1,
      'TEST 3 FAILED: workflow_step_id should match the unique pending step');

    console.log('[TEST 3] PASSED — single valid row correctly repairs to WORKFLOW');

    // ===== TEST 4: Stale state (non-WAITING_FOR_APPROVAL) rows are excluded =====
    await db('approval_resumption_outbox').where({ approval_id: requestId }).update({
      target_type: 'RUN', workflow_run_id: null, workflow_step_id: null, state: 'APPROVED_UNCLAIMED'
    });

    // Change the single row's state to RUNNING (stale)
    await db('workflow_runs').where({ id: wfRunId1 }).update({ state: 'RUNNING', pending_approval_step_id: null });

    console.log('[TEST 4] Stale workflow_run rows excluded...');

    // Run repair — should NOT succeed because the only row is stale
    await repairApprovalResumptionTargets(db);

    const postRepairStale = await db('approval_resumption_outbox').where({ approval_id: requestId }).first();
    assert.equal(postRepairStale.target_type, 'RUN',
      'TEST 4 FAILED: Should NOT repair when workflow_run state is stale (not WAITING_FOR_APPROVAL)');

    console.log('[TEST 4] PASSED — stale rows correctly excluded from distinct count');

    // ===== TEST 5: Multiple workflow_runs with same step_id but one stale =====
    await db('approval_resumption_outbox').where({ approval_id: requestId }).update({
      target_type: 'RUN', workflow_run_id: null, workflow_step_id: null, state: 'APPROVED_UNCLAIMED'
    });

    // Restore the valid row and add a stale duplicate with same step_id
    await db('workflow_runs').where({ id: wfRunId1 }).update({ state: 'WAITING_FOR_APPROVAL', pending_approval_step_id: stepId1 });

    const wfRunId5 = `cert_wf_run_5_${randomUUID()}`;
    await db('workflow_runs').insert({
      id: wfRunId5, workflow_id: null as any, run_id: runId, principal_id: principalId, session_id: `sess_${randomUUID()}`,
      state: 'COMPLETED', step_states: '{}', step_outputs: '{}', step_attempts: '{}', pending_approval_step_id: stepId1,
      created_at: now, updated_at: now,
    });

    await db('workflow_steps').insert({
      id: `cert_wf_step_5_${randomUUID()}`, workflow_run_id: wfRunId5, step_id: stepId1, name: 'step-alpha', state: 'COMPLETED', depends_on: '[]', attempt: 1, side_effect_level: 'NONE', approval_required: true
    });

    console.log('[TEST 5] Multiple rows same step but one stale...');

    // Run repair — should succeed because only ONE distinct pending step among WAITING_FOR_APPROVAL rows
    await repairApprovalResumptionTargets(db);

    const postRepairMixed = await db('approval_resumption_outbox').where({ approval_id: requestId }).first();
    assert.equal(postRepairMixed.target_type, 'WORKFLOW',
      'TEST 5 FAILED: Should repair when only one distinct pending step among active rows (stale excluded)');

    console.log('[TEST 5] PASSED — stale duplicates correctly excluded from distinct count');

    console.log('\n=== ALL TESTS PASSED ===');
    console.log('Migration 029 predicate correctly handles:');
    console.log('  - Multiple workflow_runs with same step_id (distinct count = 1 → repair succeeds)');
    console.log('  - Multiple workflow_runs with different step_ids (distinct count > 1 → blocks ambiguous repair)');
    console.log('  - Single valid row (baseline → repair succeeds)');
    console.log('  - Stale rows excluded from distinct count');

  } finally {
    // Cleanup
    await db('approval_resumption_outbox').where({ approval_id: requestId }).del();
    await db('workflow_runs').where({ run_id: runId }).del();
    await db('workflow_steps').whereLike('id', 'cert_wf_step_%').del().catch(() => {});
    await db('approvals').where({ id: requestId }).del();
    await db('tool_calls').where({ id: callId }).del();
    await db('runs').where({ id: runId }).del();
  }
}

main().catch((err) => {
  console.error('TEST FAILURE:', err.message);
  process.exitCode = 1;
});

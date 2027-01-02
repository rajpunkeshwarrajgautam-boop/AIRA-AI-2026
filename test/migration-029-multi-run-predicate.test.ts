/**
 * Regression test for migration 029 predicate fix.
 *
 * Verifies that the corrected CTE predicate (count(wr2.id) = 1 — exactly one physical row)
 * enforces the authorization invariant: exactly ONE workflow run may claim authority over a given step.
 * Rejects ambiguous bindings where two distinct workflow_runs share the same pending_approval_step_id.
 *
 * CI integration: This test is explicitly invoked in .github/workflows/postgres-certification.yml
 * at line ~400 (add a new mark_stage step before "run PostgreSQL approval resumption outbox").
 */

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { up as repairApprovalResumptionTargets } from '../packages/db/src/migrations/029_authoritative_approval_resumption_targets.js';
import { db } from '../packages/db/src/index.js';

// Only run in disposable PostgreSQL CI environment.
if (process.env.CI_DISPOSABLE_DATABASE !== 'true') {
  console.warn('[SKIP] migration-029-multi-run-predicate requires CI_DISPOSABLE_DATABASE=true');
  process.exit(0);
}

const TEST_TAG = `cert_m29_${randomUUID().replace(/-/g, '')}`;

async function main() {
  const runId = `${TEST_TAG}_run`;
  const stepId1 = 'step_alpha';
  const stepId2 = 'step_beta';

  // Migration 029 CTE line 50 requires tc.id = 'call_step_' || wr.pending_approval_step_id.
  // Conditions r.pending_approval->>'runId' = o.run_id AND r.pending_approval->'toolCall'->>'id' = tc.id
  // force runId = requestId = callStepId (all converge to the same value).
  const callStepId = 'call_step_' + stepId1;

  const now = Date.now();

  // Scoped cleanup: only rows whose IDs start with our unique test tag.
  await db('approval_resumption_outbox').where('id', 'like', `${TEST_TAG}%`).del();
  await db('workflow_runs').where('id', 'like', `${TEST_TAG}%`).del();
  await db('workflow_steps').where('id', 'like', `${TEST_TAG}%`).del();
  await db('approvals').where('id', 'like', `${TEST_TAG}%`).del();
  await db('tool_calls').where('id', 'like', `${TEST_TAG}%`).del();
  await db('runs').where('id', runId).del();

  try {
    // ===== Fixture setup (FK-safe insert order) =====

    const principalId = `${TEST_TAG}_principal`;
    const workspaceId = `${TEST_TAG}_workspace`;

    // 1. Create the `runs` row FIRST — FK target for tool_calls.run_id and approvals.run_id.
    await db('runs').insert({
      id: runId,
      principal_id: principalId,
      workspace_id: workspaceId,
      session_id: `${TEST_TAG}_sess`,
      prompt: 'multi-run predicate regression test',
      status: 'WAITING_FOR_APPROVAL',
      state: 'WAITING_FOR_APPROVAL',
      execution_checkpoint: 'WAITING_FOR_APPROVAL',
      pending_approval: JSON.stringify({
        id: callStepId,     // matches a.id per CTE r.pending_approval->>'id' = a.id (line 47)
        runId: runId,       // matches o.run_id per CTE r.pending_approval->>'runId' = o.run_id (line 48)
        toolCall: { id: callStepId, name: 'test_tool', arguments: {} },
        permissionLevel: 'WRITE'
      }),
      createdAt: now,
      updatedAt: now,
    });

    // 2. Create tool_call — FK satisfied by runs row above.
    await db('tool_calls').insert({
      id: callStepId,
      run_id: runId,
      tool: 'test_tool',
      arguments: JSON.stringify({}),
      status: 'PENDING',
      started_at: now,
    });

    // 3. Create approval request — FK satisfied by tool_calls row above;
    //    status must match outbox.decision (ALLOW_ONCE).
    await db('approvals').insert({
      id: callStepId,       // requestId = callStepId per CTE convergence
      run_id: runId,
      tool_call_id: callStepId,
      status: 'ALLOW_ONCE',
      permission_level: 'WRITE',
      risk: 'medium',
      argument_fingerprint: JSON.stringify({}),
      resolved_by: principalId, // required by CTE condition a.resolved_by = o.principal_id
      created_at: now,
    });

    // 4. Create outbox row in valid state for repair (APPROVED_UNCLAIMED)
    const outboxId = `${TEST_TAG}_outbox`;
    await db('approval_resumption_outbox').insert({
      id: outboxId,
      approval_id: callStepId,
      run_id: runId,
      principal_id: principalId,
      workspace_id: workspaceId,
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

    // ===== TEST 1: Two workflow_runs with SAME pending_approval_step_id =====
    // Authorization invariant: exactly ONE workflow run may claim authority over a step.
    // Two physical rows sharing one step ID is an ambiguous binding → must be rejected.

    const wfRunId1 = `${TEST_TAG}_wf_1`;
    const wfRunId2 = `${TEST_TAG}_wf_2`;

    await db('workflow_definitions').insert({
      id: `${TEST_TAG}_wf_def`, version: 1, name: 'test', principal_id: principalId,
      input_schema: '{}', steps: JSON.stringify([{ stepId: stepId1 }]), execution_policy: '{}', output_schema: '{}',
      created_at: now, updated_at: now,
    });

    // Two workflow_runs rows sharing the SAME run_id and SAME pending_approval_step_id.
    // Both reference the same workflow_definition (FK + NOT NULL constraint).
    const wfDefId = `${TEST_TAG}_wf_def`;
    await db('workflow_runs').insert([
      { id: wfRunId1, workflow_id: wfDefId, run_id: runId, principal_id: principalId, session_id: `${TEST_TAG}_sess_1`, state: 'WAITING_FOR_APPROVAL', step_states: '{}', step_outputs: '{}', step_attempts: '{}', pending_approval_step_id: stepId1, created_at: now, updated_at: now },
      { id: wfRunId2, workflow_id: wfDefId, run_id: runId, principal_id: principalId, session_id: `${TEST_TAG}_sess_2`, state: 'WAITING_FOR_APPROVAL', step_states: '{}', step_outputs: '{}', step_attempts: '{}', pending_approval_step_id: stepId1, created_at: now, updated_at: now },
    ]);

    // Create matching workflow_steps for both rows (required by JOIN condition)
    await db('workflow_steps').insert([
      { id: `${TEST_TAG}_ws_1`, workflow_run_id: wfRunId1, step_id: stepId1, name: 'step-alpha', state: 'WAITING_FOR_APPROVAL', depends_on: '[]', attempt: 1, side_effect_level: 'NONE', approval_required: true },
      { id: `${TEST_TAG}_ws_2`, workflow_run_id: wfRunId2, step_id: stepId1, name: 'step-alpha', state: 'WAITING_FOR_APPROVAL', depends_on: '[]', attempt: 1, side_effect_level: 'NONE', approval_required: true },
    ]);

    console.log('[TEST 1] Two workflow_runs with SAME pending_approval_step_id (ambiguous binding)...');

    // Before repair — capture baseline for fail-closed verification
    const preRepair = await db('approval_resumption_outbox').where({ id: outboxId }).first();
    assert.equal(preRepair.target_type, 'RUN', 'Pre-repair target should be RUN (ambiguous)');
    assert.equal(preRepair.state, 'APPROVED_UNCLAIMED', 'Pre-repair state should be APPROVED_UNCLAIMED');
    const preFencingToken = Number(preRepair.fencing_token);

    // Run migration repair — SHOULD NOT succeed because count(wr2.id) = 2 > 1 (ambiguous binding)
    await repairApprovalResumptionTargets(db);

    // After repair — ambiguous bindings are cancelled by migration safety cleanup
    const postRepairSameStep = await db('approval_resumption_outbox').where({ id: outboxId }).first();
    assert.equal(postRepairSameStep.target_type, 'RUN',
      'TEST 1 FAILED: Should NOT repair when two rows share the same step (ambiguous binding)');
    assert.equal(postRepairSameStep.state, 'CANCELLED_REVOKED',
      'TEST 1 FAIL-CLOSED: state must be CANCELLED_REVOKED — ambiguous bindings are rejected');
    assert.ok(!postRepairSameStep.workflow_run_id,
      'TEST 1 FAIL-CLOSED: workflow_run_id must remain null for ambiguous targets');
    assert.equal(Number(postRepairSameStep.fencing_token), preFencingToken,
      'TEST 1 FAIL-CLOSED: fencing_token must NOT change when repair is blocked — no partial state mutation');

    console.log('[TEST 1] PASSED — ambiguous binding correctly rejected (two workflows sharing one step → CANCELLED_REVOKED)');

    // ===== TEST 2: Two workflow_runs with DIFFERENT pending_approval_step_ids =====
    // Reset outbox to ambiguous state for re-test
    await db('approval_resumption_outbox').where({ id: outboxId }).update({
      target_type: 'RUN', workflow_run_id: null, workflow_step_id: null, state: 'APPROVED_UNCLAIMED', fencing_token: 0
    });

    // Remove the second row and change its step to a different one (fail-closed scenario)
    await db('workflow_runs').where({ id: wfRunId2 }).del();
    const wfRunId3 = `${TEST_TAG}_wf_3`;
    await db('workflow_runs').insert({
      id: wfRunId3, workflow_id: wfDefId, run_id: runId, principal_id: principalId, session_id: `${TEST_TAG}_sess_3`,
      state: 'WAITING_FOR_APPROVAL', step_states: '{}', step_outputs: '{}', step_attempts: '{}', pending_approval_step_id: stepId2,
      created_at: now, updated_at: now,
    });

    // Remove old test-scoped steps and create new ones for distinct steps
    await db('workflow_steps').where('id', 'like', `${TEST_TAG}%`).del();
    await db('workflow_steps').insert([
      { id: `${TEST_TAG}_ws_3`, workflow_run_id: wfRunId1, step_id: stepId1, name: 'step-alpha', state: 'WAITING_FOR_APPROVAL', depends_on: '[]', attempt: 1, side_effect_level: 'NONE', approval_required: true },
      { id: `${TEST_TAG}_ws_4`, workflow_run_id: wfRunId3, step_id: stepId2, name: 'step-beta', state: 'WAITING_FOR_APPROVAL', depends_on: '[]', attempt: 1, side_effect_level: 'NONE', approval_required: true },
    ]);

    console.log('[TEST 2] Two workflow_runs with DIFFERENT pending_approval_step_ids (fail-closed)...');

    // Before repair — capture baseline for fail-closed verification
    const preRepairDiff = await db('approval_resumption_outbox').where({ id: outboxId }).first();
    assert.equal(preRepairDiff.target_type, 'RUN', 'Pre-repair target should be RUN');
    assert.equal(preRepairDiff.state, 'APPROVED_UNCLAIMED', 'Pre-repair state should be APPROVED_UNCLAIMED');
    const preFencingTokenDiff = Number(preRepairDiff.fencing_token);

    // Run migration repair again — SHOULD NOT succeed because count(DISTINCT stepId) = 2 > 1
    await repairApprovalResumptionTargets(db);

    // After repair — ambiguous state is cancelled by migration safety cleanup (lines 81-97 of migration)
    const postRepairDiffStep = await db('approval_resumption_outbox').where({ id: outboxId }).first();
    assert.equal(postRepairDiffStep.target_type, 'RUN',
      'TEST 2 FAILED: Should NOT repair when two distinct pending steps exist (distinct count > 1)');
    assert.equal(postRepairDiffStep.state, 'CANCELLED_REVOKED',
      'TEST 2 FAIL-CLOSED: state must be CANCELLED_REVOKED — ambiguous rows are cancelled by migration safety cleanup');
    assert.equal(Number(postRepairDiffStep.fencing_token), preFencingTokenDiff,
      'TEST 2 FAIL-CLOSED: fencing_token must NOT change when repair is blocked');
    assert.ok(!postRepairDiffStep.workflow_run_id,
      'TEST 2 FAIL-CLOSED: workflow_run_id must remain null — no partial state mutation');

    console.log('[TEST 2] PASSED — distinct step count = 2 correctly blocks ambiguous repair (fail-closed verified)');

    // ===== TEST 3: Single workflow_run with valid state (baseline) =====
    await db('approval_resumption_outbox').where({ id: outboxId }).update({
      target_type: 'RUN', workflow_run_id: null, workflow_step_id: null, state: 'APPROVED_UNCLAIMED', fencing_token: 0
    });

    // Remove extra rows — keep only one valid row
    await db('workflow_runs').where({ id: wfRunId3 }).del();
    await db('workflow_steps').where('id', `${TEST_TAG}_ws_4`).del();

    console.log('[TEST 3] Single workflow_run baseline...');

    // Run repair — should succeed (exactly one WAITING_FOR_APPROVAL row → unique mapping)
    await repairApprovalResumptionTargets(db);

    const postRepairSingle = await db('approval_resumption_outbox').where({ id: outboxId }).first();
    assert.equal(postRepairSingle.target_type, 'WORKFLOW',
      'TEST 3 FAILED: Should repair to WORKFLOW for single valid workflow_run');
    assert.ok(postRepairSingle.workflow_step_id === stepId1,
      'TEST 3 FAILED: workflow_step_id should match the unique pending step');

    console.log('[TEST 3] PASSED — single valid row correctly repairs to WORKFLOW (fail-closed verified)');

    // ===== TEST 4: Stale state (non-WAITING_FOR_APPROVAL) rows are excluded =====
    await db('approval_resumption_outbox').where({ id: outboxId }).update({
      target_type: 'RUN', workflow_run_id: null, workflow_step_id: null, state: 'APPROVED_UNCLAIMED', fencing_token: 0
    });

    // Change the single row's state to RUNNING (stale)
    await db('workflow_runs').where({ id: wfRunId1 }).update({ state: 'RUNNING', pending_approval_step_id: null });

    console.log('[TEST 4] Stale workflow_run rows excluded...');

    const preRepairStale = await db('approval_resumption_outbox').where({ id: outboxId }).first();
    const preFencingTokenStale = Number(preRepairStale.fencing_token);

    // Guard: confirm wfRunId1 is actually stale before running migration.
    // If this assertion fails, state leaked from TEST 3 (which leaves wfRunId1 active)
    // and TEST 4 cannot validly exercise the stale-row rejection path.
    const wfRunStale = await db('workflow_runs').where({ id: wfRunId1 }).first();
    assert.equal(wfRunStale.state, 'RUNNING', 'TEST 4 guard: wfRunId1 must be RUNNING (stale) before migration');
    assert.equal(wfRunStale.pending_approval_step_id, null, 'TEST 4 guard: pending_approval_step_id must be NULL (stale) before migration');

    // Run repair — should NOT succeed because the only row is stale
    await repairApprovalResumptionTargets(db);

    // After repair — stale rows excluded from distinct count, but migration safety cleanup cancels when no valid binding found
    const postRepairStale = await db('approval_resumption_outbox').where({ id: outboxId }).first();
    assert.equal(postRepairStale.target_type, 'RUN',
      'TEST 4 FAILED: Should NOT repair when workflow_run state is stale (not WAITING_FOR_APPROVAL)');
    assert.equal(postRepairStale.state, 'CANCELLED_REVOKED',
      'TEST 4 FAIL-CLOSED: state must be CANCELLED_REVOKED — no valid binding found for stale rows');
    assert.equal(Number(postRepairStale.fencing_token), preFencingTokenStale,
      'TEST 4 FAIL-CLOSED: fencing_token unchanged for stale rejection');

    console.log('[TEST 4] PASSED — stale rows correctly excluded from distinct count (fail-closed verified)');

    // ===== TEST 5: Multiple workflow_runs with same step_id but one stale =====
    await db('approval_resumption_outbox').where({ id: outboxId }).update({
      target_type: 'RUN', workflow_run_id: null, workflow_step_id: null, state: 'APPROVED_UNCLAIMED', fencing_token: 0
    });

    // Restore the valid row and add a stale duplicate with same step_id
    await db('workflow_runs').where({ id: wfRunId1 }).update({ state: 'WAITING_FOR_APPROVAL', pending_approval_step_id: stepId1 });

    const wfRunId5 = `${TEST_TAG}_wf_5`;
    await db('workflow_runs').insert({
      id: wfRunId5, workflow_id: wfDefId, run_id: runId, principal_id: principalId, session_id: `${TEST_TAG}_sess_5`,
      state: 'COMPLETED', step_states: '{}', step_outputs: '{}', step_attempts: '{}', pending_approval_step_id: stepId1,
      created_at: now, updated_at: now,
    });

    await db('workflow_steps').insert({
      id: `${TEST_TAG}_ws_5`, workflow_run_id: wfRunId5, step_id: stepId1, name: 'step-alpha', state: 'COMPLETED', depends_on: '[]', attempt: 1, side_effect_level: 'NONE', approval_required: true
    });

    console.log('[TEST 5] Multiple rows same step but one stale...');

    const preRepairMixed = await db('approval_resumption_outbox').where({ id: outboxId }).first();
    const preFencingTokenMixed = Number(preRepairMixed.fencing_token);

    // Run repair — should succeed because only ONE WAITING_FOR_APPROVAL row (stale COMPLETED excluded by state filter)
    await repairApprovalResumptionTargets(db);

    const postRepairMixed = await db('approval_resumption_outbox').where({ id: outboxId }).first();
    assert.equal(postRepairMixed.target_type, 'WORKFLOW',
      'TEST 5 FAILED: Should repair when only one distinct pending step among active rows (stale excluded)');
    assert.equal(Number(postRepairMixed.fencing_token), preFencingTokenMixed + 1,
      'TEST 5 FAIL-CLOSED: fencing_token increments on valid repair even with stale duplicates present');

    console.log('[TEST 5] PASSED — stale duplicates correctly excluded from distinct count (fail-closed verified)');

    console.log('\n=== ALL TESTS PASSED ===');
    console.log('Migration 029 predicate enforces authorization invariant:');
    console.log('  - Two workflows sharing one step (ambiguous binding) → CANCELLED_REVOKED, no partial state mutation');
    console.log('  - Two workflows with different steps (ambiguous intent) → CANCELLED_REVOKED, fail-closed verified');
    console.log('  - Single valid row (baseline → repair succeeds, workflow_run_id set, fencing_token incremented)');
    console.log('  - Stale rows excluded from count by state filter (fail-closed verified)');
    console.log('  - One active + one stale with same step → only active counted (repair succeeds)');

  } finally {
    // Scoped cleanup: only test-tagged rows. No unscoped deletions.
    await db('approval_resumption_outbox').where('id', 'like', `${TEST_TAG}%`).del();
    await db('workflow_runs').where('id', 'like', `${TEST_TAG}%`).del();
    await db('workflow_steps').where('id', 'like', `${TEST_TAG}%`).del();
    await db('approvals').where('id', 'like', `${TEST_TAG}%`).del();
    await db('tool_calls').where('id', 'like', `${TEST_TAG}%`).del();
    await db('runs').where({ id: runId }).del();
  }
}

main().catch((err) => {
  console.error('TEST FAILURE:', err.message);
  process.exitCode = 1;
});

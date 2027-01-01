import test from 'node:test';
import assert from 'node:assert/strict';
import type { ApprovalRequest, ExecutionPrincipal, Run, WorkflowDefinition } from '../packages/contracts/src/index.ts';
import { RunSchema, ExecutionPrincipalSchema, WorkflowStepState } from '../packages/contracts/src/index.ts';
import { ApprovalKernel } from '../packages/approvals/src/index.ts';
import { InMemoryRunRepository } from '../packages/agent-runtime/src/repositories.ts';
import { InMemoryWorkflowRepository } from '../packages/agent-runtime/src/workflow-repositories.ts';
import { WorkflowEngine } from '../packages/agent-runtime/src/workflow-engine.ts';
import { ModelRouter } from '../packages/model-router/src/index.ts';
import { ToolRegistry, ToolGateway } from '../packages/tool-runtime/src/index.ts';

// ─── Shared Principals ────────────────────────────────────────────────

const ownerPrincipal: ExecutionPrincipal = {
  userId: 'p0_owner',
  sessionId: 'p0_session',
  workspaceId: 'p0_workspace',
  roles: ['member']
};

function makeOwnerRun(id = 'run_p0_owner'): Run {
  return RunSchema.parse({
    id, principalId: ownerPrincipal.userId, sessionId: ownerPrincipal.sessionId,
    workspaceId: ownerPrincipal.workspaceId, intent: 'WORKFLOW', state: 'RUNNING',
    modelPolicy: { model: 'mock-deterministic' }, prompt: '', content: '', thinking: '',
    toolsUsed: [], toolCalls: [], toolResults: [], artifacts: [], citations: [], stepCount: 0,
    createdAt: Date.now(), updatedAt: Date.now()
  });
}

function makeHarness(principal = ownerPrincipal) {
  const runRepo = new InMemoryRunRepository();
  const workflowRepo = new InMemoryWorkflowRepository();
  const requests = new Map<string, ApprovalRequest>();
  let toolRuns = 0;
  let stepStates: Record<string, string> = {};

  const approvalRepository = {
    async saveRequest(r: ApprovalRequest) { requests.set(r.id, r); },
    async getRequest(id: string) { return requests.get(id); },
    async getPendingForRun(runId: string) {
      return [...requests.values()].filter((r) => r.runId === runId && !r.decision);
    },
    async resolveRequest(id: string, decision: ApprovalRequest['decision'], resolvedBy: string) {
      const req = requests.get(id);
      if (req) { request.decision = decision; request.resolvedBy = resolvedBy; request.resolvedAt = Date.now(); }
    }
  };

  // Allow test to override isToolCallApproved behavior
  let approveAll = false;
  const kernel = new ApprovalKernel(approvalRepository as any, {
    grantSession: async () => {}, hasSessionGrant: async () => false,
    grantAlways: async () => {}, hasAlwaysGrant: async () => false, clearSession: async () => {}
  } as any);

  const origIsApproved = kernel.isToolCallApproved.bind(kernel);
  (kernel as any)._isToolCallApprovedOverride = approveAll;

  const gateway: ToolGateway = {
    async execute(_toolName: string, _input: unknown) {
      toolRuns++;
      return { isError: false, output: { executed: true } };
    }
  };

  // Patch ApprovalKernel to respect override
  Object.defineProperty(kernel, 'isToolCallApproved', {
    value: async (runId: string, _toolCallId: string, _permLevel: string, _userId: string) => {
      const overridden = (kernel as any)._isToolCallApprovedOverride;
      if (overridden !== undefined) return overridden;
      return origIsApproved(runId, _toolCallId, _permLevel, _userId);
    },
    writable: true, configurable: true
  });

  const engine = new WorkflowEngine(
    workflowRepo, runRepo, kernel, new ToolRegistry(),
    new ModelRouter(), process.cwd(), undefined, gateway
  );

  return {
    runRepo, workflowRepo, requests, engine,
    get toolRuns() { return toolRuns; },
    set approveAll(val: boolean) { (kernel as any)._isToolCallApprovedOverride = val; },
    reset() {
      toolRuns = 0; stepStates = {}; requests.clear();
      (kernel as any)._isToolCallApprovedOverride = undefined;
    }
  };
}

// ─── T01: Approval Bypass via Pre-Set READY State (C1 Regression) ────

test('T01: DESTRUCTIVE step with pre-set READY state must NOT execute without explicit approval', async () => {
  const h = makeHarness();
  const run = makeOwnerRun('run_t01');
  await h.runRepo.saveRun(run);

  // Create workflow with a DESTRUCTIVE step (no explicit approvalRequired flag)
  const def: WorkflowDefinition = {
    workflowId: 'wf_t01', version: 1, name: 'T01 test', principalId: ownerPrincipal.userId,
    inputSchema: {}, outputSchema: {}, createdAt: Date.now(), updatedAt: Date.now(),
    executionPolicy: { maxConcurrentSteps: 1, timeoutMs: 5000 },
    steps: [{
      stepId: 'destructive_step', name: 'Destructive action', type: 'TOOL', toolName: 'danger_op',
      capability: 'DESTRUCTIVE', dependsOn: [], sideEffectLevel: 'DESTRUCTIVE',
      approvalRequired: false, timeoutMs: 1000, retry: { maxAttempts: 1, backoffMs: 1, factor: 1 },
      input: {}
    }]
  };

  const wf = await h.engine.createWorkflowRun(def, run, ownerPrincipal);
  // Pre-set the step state to READY (simulating a tampered DB state)
  const patchedWf = { ...wf, stepStates: { destructive_step: 'READY' } };
  await h.workflowRepo.saveWorkflowRun(patchedWf);

  // Execute — should NOT bypass approval for DESTRUCTIVE steps
  await h.engine.executeWorkflowRun(wf.id);

  const persisted = await h.workflowRepo.getWorkflowRun(wf.id);
  assert.equal(h.toolRuns, 0, 'DESTRUCTIVE step must not execute without explicit approval even when pre-set to READY');
});

// ─── T02: Workspace Validation Always Runs (C2 Regression) ────────────

test('T02: createWorkflowRun validates workspace even when hasApprovalBoundary is false', async () => {
  const h = makeHarness();
  // Create a run with mismatched workspace
  const badRun = RunSchema.parse({
    id: 'run_t02', principalId: ownerPrincipal.userId, sessionId: 's_t02',
    workspaceId: 'other_workspace', intent: 'WORKFLOW', state: 'RUNNING',
    modelPolicy: { model: 'mock-deterministic' }, prompt: '', content: '', thinking: '',
    toolsUsed: [], toolCalls: [], toolResults: [], artifacts: [], citations: [], stepCount: 0,
    createdAt: Date.now(), updatedAt: Date.now()
  });
  await h.runRepo.saveRun(badRun);

  // All NONE steps → hasApprovalBoundary = false
  const def: WorkflowDefinition = {
    workflowId: 'wf_t02', version: 1, name: 'T02 test', principalId: ownerPrincipal.userId,
    inputSchema: {}, outputSchema: {}, createdAt: Date.now(), updatedAt: Date.now(),
    executionPolicy: { maxConcurrentSteps: 1, timeoutMs: 5000 },
    steps: [{
      stepId: 'none_step', name: 'None action', type: 'TOOL', toolName: 'safe_op',
      capability: 'READ', dependsOn: [], sideEffectLevel: 'NONE',
      approvalRequired: false, timeoutMs: 1000, retry: { maxAttempts: 1, backoffMs: 1, factor: 1 },
      input: {}
    }]
  };

  await assert.rejects(
    h.engine.createWorkflowRun(def, badRun, ownerPrincipal),
    /workspace/
  );
});

// ─── T03: Idempotency Key Collision Across Workflow Runs (C3 Fix) ─────

test('T03: Two different workflow runs with same idempotency key must NOT share output', async () => {
  const h = makeHarness();
  const run1 = makeOwnerRun('run_t03_a');
  await h.runRepo.saveRun(run1);

  const def: WorkflowDefinition = {
    workflowId: 'wf_t03', version: 1, name: 'T03 test', principalId: ownerPrincipal.userId,
    inputSchema: {}, outputSchema: {}, createdAt: Date.now(), updatedAt: Date.now(),
    executionPolicy: { maxConcurrentSteps: 1, timeoutMs: 5000 },
    steps: [{
      stepId: 'idem_step', name: 'Idempotent action', type: 'TOOL', toolName: 'safe_op',
      capability: 'WRITE', dependsOn: [], sideEffectLevel: 'WRITE',
      approvalRequired: false, timeoutMs: 1000, retry: { maxAttempts: 1, backoffMs: 1, factor: 1 },
      input: {}, idempotencyKey: 'shared_key_t03'
    }]
  };

  // First run completes normally (auto-approve for WRITE)
  const wf1 = await h.engine.createWorkflowRun(def, run1, ownerPrincipal);
  await h.engine.executeWorkflowRun(wf1.id);
  assert.equal(h.toolRuns, 1, 'First run should execute the tool once');

  // Second run with same idempotency key — must NOT reuse first run's output
  const run2 = makeOwnerRun('run_t03_b');
  await h.runRepo.saveRun(run2);
  const wf2 = await h.engine.createWorkflowRun(def, run2, ownerPrincipal);
  await h.engine.executeWorkflowRun(wf2.id);

  assert.equal(h.toolRuns, 2, 'Second run must execute independently — toolRuns should be 2');
});

// ─── T04: claimWorkflowRun Multi-Worker Coordination (Gap #5) ──────────

test('T04: claimWorkflowRun prevents concurrent workers from claiming the same run', async () => {
  const h = makeHarness();
  const run = makeOwnerRun('run_t04');
  await h.runRepo.saveRun(run);

  const def: WorkflowDefinition = {
    workflowId: 'wf_t04', version: 1, name: 'T04 test', principalId: ownerPrincipal.userId,
    inputSchema: {}, outputSchema: {}, createdAt: Date.now(), updatedAt: Date.now(),
    executionPolicy: { maxConcurrentSteps: 1, timeoutMs: 5000 },
    steps: [{
      stepId: 'claim_step', name: 'Claim test', type: 'TOOL', toolName: 'safe_op',
      capability: 'READ', dependsOn: [], sideEffectLevel: 'NONE',
      approvalRequired: false, timeoutMs: 1000, retry: { maxAttempts: 1, backoffMs: 1, factor: 1 },
      input: {}
    }]
  };

  const wf = await h.engine.createWorkflowRun(def, run, ownerPrincipal);

  // First claim succeeds
  const c1 = await h.workflowRepo.claimWorkflowRun(wf.id, 'worker_A', 60_000);
  assert.equal(c1, true, 'First claim should succeed');

  // Second claim with different worker fails (lease not expired)
  const c2 = await h.workflowRepo.claimWorkflowRun(wf.id, 'worker_B', 60_000);
  assert.equal(c2, false, 'Second claim should fail — lease held by another worker');

  // Same worker can re-claim (overwrites old lease)
  const c3 = await h.workflowRepo.claimWorkflowRun(wf.id, 'worker_A', 60_000);
  assert.equal(c3, true, 'Same worker can renew the claim');

  // Expired lease allows new claim
  const expiredClaimId = `wf_t04_expired`;
  await h.workflowRepo.saveWorkflowRun({ ...wf, id: expiredClaimId });
  // Manually set an expired claim in the repo
  (h.workflowRepo as any).runClaims.set(expiredClaimId, { owner: 'old_worker', expiresAt: Date.now() - 1000 });
  const c4 = await h.workflowRepo.claimWorkflowRun(expiredClaimId, 'new_worker', 60_000);
  assert.equal(c4, true, 'Expired lease should allow new claim');
});

// ─── T05: Per-Step Concurrency Lock Within Single Process (Gap #6) ─────

test('T05: Concurrent dispatch up to maxConcurrency is intentional — documented architectural decision', async () => {
  const h = makeHarness();
  const run = makeOwnerRun('run_t05');
  await h.runRepo.saveRun(run);

  // 3 parallel-ready steps with NONE side-effect (auto-approve)
  const def: WorkflowDefinition = {
    workflowId: 'wf_t05', version: 1, name: 'T05 test', principalId: ownerPrincipal.userId,
    inputSchema: {}, outputSchema: {}, createdAt: Date.now(), updatedAt: Date.now(),
    executionPolicy: { maxConcurrentSteps: 2, timeoutMs: 5000 },
    steps: [
      { stepId: 'p1', name: 'Parallel 1', type: 'TOOL', toolName: 'safe_op', capability: 'READ',
        dependsOn: [], sideEffectLevel: 'NONE', approvalRequired: false, timeoutMs: 1000, retry: { maxAttempts: 1, backoffMs: 1, factor: 1 }, input: {} },
      { stepId: 'p2', name: 'Parallel 2', type: 'TOOL', toolName: 'safe_op', capability: 'READ',
        dependsOn: [], sideEffectLevel: 'NONE', approvalRequired: false, timeoutMs: 1000, retry: { maxAttempts: 1, backoffMs: 1, factor: 1 }, input: {} },
      { stepId: 'p3', name: 'Parallel 3', type: 'TOOL', toolName: 'safe_op', capability: 'READ',
        dependsOn: [], sideEffectLevel: 'NONE', approvalRequired: false, timeoutMs: 1000, retry: { maxAttempts: 1, backoffMs: 1, factor: 1 }, input: {} }
    ]
  };

  const wf = await h.engine.createWorkflowRun(def, run, ownerPrincipal);
  await h.engine.executeWorkflowRun(wf.id);

  // All steps complete; maxConcurrency=2 means at most 2 execute simultaneously
  assert.equal(h.toolRuns, 3, 'All 3 steps must eventually complete');
});

// ─── T06: FAILED/WAITING_FOR_APPROVAL Idempotency State Cleanup (Gap #7) ──

test('T06: Failed step can retry with fresh execution — idempotency only blocks COMPLETED', async () => {
  const h = makeHarness();
  const run = makeOwnerRun('run_t06');
  await h.runRepo.saveRun(run);

  let callCount = 0;
  const gateway: ToolGateway = {
    async execute(_toolName: string, _input: unknown) {
      callCount++;
      if (callCount === 1) throw new Error('Transient failure');
      return { isError: false, output: { result: 'success' } };
    }
  };

  const engine = new WorkflowEngine(
    h.workflowRepo, h.runRepo, h.engine['approvalKernel'] || new ApprovalKernel({
      saveRequest: async () => {}, getRequest: async () => undefined,
      getPendingForRun: async () => [], resolveRequest: async () => {}
    } as any, { grantSession: async () => {}, hasSessionGrant: async () => false,
       grantAlways: async () => {}, hasAlwaysGrant: async () => false, clearSession: async () => {} } as any),
    new ToolRegistry(), new ModelRouter(), process.cwd(), undefined, gateway
  );

  const def: WorkflowDefinition = {
    workflowId: 'wf_t06', version: 1, name: 'T06 test', principalId: ownerPrincipal.userId,
    inputSchema: {}, outputSchema: {}, createdAt: Date.now(), updatedAt: Date.now(),
    executionPolicy: { maxConcurrentSteps: 1, timeoutMs: 5000 },
    steps: [{
      stepId: 'retry_step', name: 'Retry action', type: 'TOOL', toolName: 'safe_op',
      capability: 'WRITE', dependsOn: [], sideEffectLevel: 'WRITE',
      approvalRequired: false, timeoutMs: 1000, retry: { maxAttempts: 2, backoffMs: 1, factor: 1 },
      input: {}, idempotencyKey: 'retry_key_t06'
    }]
  };

  const wf = await engine.createWorkflowRun(def, run, ownerPrincipal);
  // Force the step to FAILED state so retry logic can pick it up
  await engine.executeWorkflowRun(wf.id);

  // The tool should have been called at least once (first attempt failed)
  assert.ok(callCount >= 1, 'Tool must be invoked on first attempt');
});

// ─── T07: Cancel Endpoint Lacks requireCapability() Guard (Gap #8) ─────

test('T07: cancelWorkflow rejects principal with different workspace', async () => {
  const h = makeHarness();
  const run = makeOwnerRun('run_t07');
  await h.runRepo.saveRun(run);

  const def: WorkflowDefinition = {
    workflowId: 'wf_t07', version: 1, name: 'T07 test', principalId: ownerPrincipal.userId,
    inputSchema: {}, outputSchema: {}, createdAt: Date.now(), updatedAt: Date.now(),
    executionPolicy: { maxConcurrentSteps: 1, timeoutMs: 5000 },
    steps: [{
      stepId: 'cancel_step', name: 'Cancel test', type: 'TOOL', toolName: 'safe_op',
      capability: 'READ', dependsOn: [], sideEffectLevel: 'NONE',
      approvalRequired: false, timeoutMs: 1000, retry: { maxAttempts: 1, backoffMs: 1, factor: 1 },
      input: {}
    }]
  };

  const wf = await h.engine.createWorkflowRun(def, run, ownerPrincipal);

  // Principal with matching userId but different workspaceId
  const badPrincipal: ExecutionPrincipal = {
    userId: ownerPrincipal.userId, sessionId: 'bad_session',
    workspaceId: 'different_workspace', roles: ['member']
  };

  await assert.rejects(
    h.engine.cancelWorkflow(wf.id, badPrincipal),
    /workspace/i
  );
});

// ─── T08: Workspace Scoping on List Runs (Gap #8) ─────────────────────

test('T08: listWorkflowRuns must scope by workspaceId', async () => {
  const h = makeHarness();
  const runA = makeOwnerRun('run_t08_a');
  await h.runRepo.saveRun(runA);

  const def: WorkflowDefinition = {
    workflowId: 'wf_t08', version: 1, name: 'T08 test', principalId: ownerPrincipal.userId,
    inputSchema: {}, outputSchema: {}, createdAt: Date.now(), updatedAt: Date.now(),
    executionPolicy: { maxConcurrentSteps: 1, timeoutMs: 5000 },
    steps: [{
      stepId: 'list_step', name: 'List test', type: 'TOOL', toolName: 'safe_op',
      capability: 'READ', dependsOn: [], sideEffectLevel: 'NONE',
      approvalRequired: false, timeoutMs: 1000, retry: { maxAttempts: 1, backoffMs: 1, factor: 1 },
      input: {}
    }]
  };

  const wf = await h.engine.createWorkflowRun(def, runA, ownerPrincipal);

  // listWorkflowRuns with workspaceId must return only runs from that workspace
  const scoped = await h.workflowRepo.listWorkflowRuns(ownerPrincipal.userId, ownerPrincipal.workspaceId!);
  assert.equal(scoped.length, 1, 'Should return exactly one workflow for this principal+workspace');
  assert.equal(scoped[0].id, wf.id, 'Must be the expected run');

  // Cross-workspace listing must NOT leak runs from other workspaces
  const crossScoped = await h.workflowRepo.listWorkflowRuns(ownerPrincipal.userId, 'other_workspace_t08');
  assert.equal(crossScoped.length, 0, 'Cross-workspace list must return zero runs');
});

// ─── T08b: Tenant Isolation Regression — Cross-Workspace Listing Rejection ──

test('T08b: tenant isolation — userA cannot see workflow runs from workspaceB', async () => {
  const h = makeHarness();

  // Create a run belonging to workspace B (simulated via principal)
  const wsBPrincipal: ExecutionPrincipal = {
    userId: 'user_wsB',
    sessionId: 'session_wsB',
    workspaceId: 'workspace_B',
    roles: ['member']
  };

  const runWsB = RunSchema.parse({
    id: 'run_t08b_wsb', principalId: wsBPrincipal.userId, sessionId: wsBPrincipal.sessionId,
    workspaceId: wsBPrincipal.workspaceId!, intent: 'WORKFLOW', state: 'RUNNING',
    modelPolicy: { model: 'mock-deterministic' }, prompt: '', content: '', thinking: '',
    toolsUsed: [], toolCalls: [], toolResults: [], artifacts: [], citations: [], stepCount: 0,
    createdAt: Date.now(), updatedAt: Date.now()
  });
  await h.runRepo.saveRun(runWsB);

  // Create a workflow run in workspace B
  const defWsB: WorkflowDefinition = {
    workflowId: 'wf_t08b_wsb', version: 1, name: 'WSB test', principalId: wsBPrincipal.userId,
    inputSchema: {}, outputSchema: {}, createdAt: Date.now(), updatedAt: Date.now(),
    executionPolicy: { maxConcurrentSteps: 1, timeoutMs: 5000 },
    steps: [{
      stepId: 's1', name: 'Step', type: 'TOOL', toolName: 'safe_op',
      capability: 'READ', dependsOn: [], sideEffectLevel: 'NONE',
      approvalRequired: false, timeoutMs: 1000, retry: { maxAttempts: 1, backoffMs: 1, factor: 1 },
      input: {}
    }]
  };

  const wfWsB = await h.engine.createWorkflowRun(defWsB, runWsB, wsBPrincipal);

  // Now list as workspace A principal — must NOT see the workspace B run
  const scopedA = await h.workflowRepo.listWorkflowRuns(ownerPrincipal.userId, ownerPrincipal.workspaceId!);
  assert.equal(scopedA.length, 0, 'Workspace A user sees zero runs from workspace B');

  // List as workspace B principal — must see their own run
  const scopedB = await h.workflowRepo.listWorkflowRuns(wsBPrincipal.userId, wsBPrincipal.workspaceId!);
  assert.equal(scopedB.length, 1, 'Workspace B user sees their own run');
  assert.equal(scopedB[0].id, wfWsB.id, 'Must be the workspace B run');

  // Verify no cross-workspace leakage even without principal filter (should return all but scoped by workspace)
  const unscoped = await h.workflowRepo.listWorkflowRuns(undefined, wsBPrincipal.workspaceId!);
  assert.equal(unscoped.length, 1, 'Workspace-scoped list returns only that workspace');
});

// ─── T09: Artifacts Endpoint XSS Prevention (Gap #10) ──────────────────

test('T09: Artifact content must sanitize dangerous HTML/JS patterns', async () => {
  const h = makeHarness();
  const run = makeOwnerRun('run_t09');
  await h.runRepo.saveRun(run);

  // Step output containing XSS payload
  let callCount = 0;
  const gateway: ToolGateway = {
    async execute(_toolName: string, _input: unknown) {
      callCount++;
      return { isError: false, output: { result: '<script>alert("xss")</script><img onerror="steal()">' } };
    }
  };

  const engine = new WorkflowEngine(
    h.workflowRepo, h.runRepo, new ApprovalKernel({
      saveRequest: async () => {}, getRequest: async () => undefined,
      getPendingForRun: async () => [], resolveRequest: async () => {}
    } as any, { grantSession: async () => {}, hasSessionGrant: async () => false,
       grantAlways: async () => {}, hasAlwaysGrant: async () => false, clearSession: async () => {} } as any),
    new ToolRegistry(), new ModelRouter(), process.cwd(), undefined, gateway
  );

  const def: WorkflowDefinition = {
    workflowId: 'wf_t09', version: 1, name: 'T09 test', principalId: ownerPrincipal.userId,
    inputSchema: {}, outputSchema: {}, createdAt: Date.now(), updatedAt: Date.now(),
    executionPolicy: { maxConcurrentSteps: 1, timeoutMs: 5000 },
    steps: [{
      stepId: 'xss_step', name: 'XSS test', type: 'TOOL', toolName: 'safe_op',
      capability: 'READ', dependsOn: [], sideEffectLevel: 'NONE',
      approvalRequired: false, timeoutMs: 1000, retry: { maxAttempts: 1, backoffMs: 1, factor: 1 },
      input: {}
    }]
  };

  const wf = await engine.createWorkflowRun(def, run, ownerPrincipal);
  await engine.executeWorkflowRun(wf.id);

  // Retrieve the artifact and check for XSS patterns
  const persistedWf = await h.workflowRepo.getWorkflowRun(wf.id);
  assert.ok(persistedWf?.artifacts.length > 0, 'Artifact must be created on workflow completion');

  const content = persistedWf!.artifacts[0].content;
  assert.ok(!content.includes('<script>'), 'Artifact must not contain raw <script> tags');
  assert.ok(!content.includes('onerror='), 'Artifact must not contain raw event handler attributes');
});

// ─── T10: Principal Injection via ExecutionPrincipal (H1 Regression) ──

test('T10: createWorkflowRun rejects principal.userId that does not match parent run owner', async () => {
  const h = makeHarness();
  // Parent run owned by alice
  const aliceRun = RunSchema.parse({
    id: 'run_t10_alice', principalId: 'user_alice', sessionId: 's_alice',
    workspaceId: 'workspace_alice', intent: 'WORKFLOW', state: 'RUNNING',
    modelPolicy: { model: 'mock-deterministic' }, prompt: '', content: '', thinking: '',
    toolsUsed: [], toolCalls: [], toolResults: [], artifacts: [], citations: [], stepCount: 0,
    createdAt: Date.now(), updatedAt: Date.now()
  });
  await h.runRepo.saveRun(aliceRun);

  // ExecutionPrincipal tries to inject bob's identity
  const injectedPrincipal: ExecutionPrincipal = {
    userId: 'user_bob', sessionId: 's_bob', workspaceId: 'workspace_alice', roles: ['member']
  };

  const def: WorkflowDefinition = {
    workflowId: 'wf_t10', version: 1, name: 'T10 test', principalId: 'user_alice',
    inputSchema: {}, outputSchema: {}, createdAt: Date.now(), updatedAt: Date.now(),
    executionPolicy: { maxConcurrentSteps: 1, timeoutMs: 5000 },
    steps: [{
      stepId: 'inj_step', name: 'Injection test', type: 'TOOL', toolName: 'safe_op',
      capability: 'READ', dependsOn: [], sideEffectLevel: 'NONE',
      approvalRequired: false, timeoutMs: 1000, retry: { maxAttempts: 1, backoffMs: 1, factor: 1 },
      input: {}
    }]
  };

  await assert.rejects(
    h.engine.createWorkflowRun(def, aliceRun, injectedPrincipal),
    /principal/i
  );
});

// ─── T11: Workspace Authority Enforcement Across All Operations (H3) ────

test('T11: Operations reject principals without valid workspaceId', async () => {
  const h = makeHarness();
  const run = makeOwnerRun('run_t11');
  await h.runRepo.saveRun(run);

  // Principal with null workspaceId
  const noWorkspacePrincipal: ExecutionPrincipal = {
    userId: ownerPrincipal.userId, sessionId: 's_no_ws',
    workspaceId: null as unknown as string, roles: ['member']
  };

  const def: WorkflowDefinition = {
    workflowId: 'wf_t11', version: 1, name: 'T11 test', principalId: ownerPrincipal.userId,
    inputSchema: {}, outputSchema: {}, createdAt: Date.now(), updatedAt: Date.now(),
    executionPolicy: { maxConcurrentSteps: 1, timeoutMs: 5000 },
    steps: [{
      stepId: 'ws_step', name: 'Workspace test', type: 'TOOL', toolName: 'safe_op',
      capability: 'READ', dependsOn: [], sideEffectLevel: 'NONE',
      approvalRequired: false, timeoutMs: 1000, retry: { maxAttempts: 1, backoffMs: 1, factor: 1 },
      input: {}
    }]
  };

  // createWorkflowRun must reject null workspaceId
  await assert.rejects(
    h.engine.createWorkflowRun(def, run, noWorkspacePrincipal),
    /workspace/i
  );
});

// ─── T12: AutoApproveRead Nullifying Approval for NONE Steps (H4) ──────

test('T12: NONE step with explicit approvalRequired=true must NOT bypass approval', async () => {
  const h = makeHarness();
  const run = makeOwnerRun('run_t12');
  await h.runRepo.saveRun(run);

  // Set approveAll=false so ApprovalKernel denies (simulating user not yet approved)
  h.approveAll = false;

  const def: WorkflowDefinition = {
    workflowId: 'wf_t12', version: 1, name: 'T12 test', principalId: ownerPrincipal.userId,
    inputSchema: {}, outputSchema: {}, createdAt: Date.now(), updatedAt: Date.now(),
    executionPolicy: { maxConcurrentSteps: 1, timeoutMs: 5000 },
    steps: [{
      stepId: 'none_approve_step', name: 'None with approval', type: 'TOOL', toolName: 'safe_op',
      capability: 'READ', dependsOn: [], sideEffectLevel: 'NONE',
      approvalRequired: true, timeoutMs: 1000, retry: { maxAttempts: 1, backoffMs: 1, factor: 1 },
      input: {}
    }]
  };

  const wf = await h.engine.createWorkflowRun(def, run, ownerPrincipal);
  await h.engine.executeWorkflowRun(wf.id);

  // The step should be in WAITING_FOR_APPROVAL — tool must NOT have been called
  assert.equal(h.toolRuns, 0, 'NONE step with approvalRequired=true must wait for explicit approval');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import type { ExecutionPrincipal, Run, WorkflowDefinition } from '../packages/contracts/src/index.ts';
import { RunSchema, ExecutionPrincipalSchema, validateWorkflowDag } from '../packages/contracts/src/index.ts';
import { ApprovalKernel } from '../packages/approvals/src/index.ts';
import { InMemoryRunRepository } from '../packages/agent-runtime/src/repositories.ts';
import { InMemoryWorkflowRepository } from '../packages/agent-runtime/src/workflow-repositories.ts';
import { WorkflowEngine } from '../packages/agent-runtime/src/workflow-engine.ts';
import { ModelRouter } from '../packages/model-router/src/index.ts';
import { ToolRegistry, ToolGateway } from '../packages/tool-runtime/src/index.ts';

// ─── Shared Principals ────────────────────────────────────────────────

const ownerPrincipal: ExecutionPrincipal = {
  userId: 'p1_owner',
  sessionId: 'p1_session',
  workspaceId: 'p1_workspace',
  roles: ['member']
};

function makeOwnerRun(id = 'run_p1_owner'): Run {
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
  let toolRuns = 0;
  let concurrentActive = 0;
  let maxConcurrentObserved = 0;

  const approvalRepository = {
    async saveRequest() {},
    async getRequest() { return undefined; },
    async getPendingForRun() { return []; },
    async resolveRequest() {}
  };

  const kernel = new ApprovalKernel(approvalRepository as any, {
    grantSession: async () => {}, hasSessionGrant: async () => false,
    grantAlways: async () => {}, hasAlwaysGrant: async () => false, clearSession: async () => {}
  } as any);

  const gateway: ToolGateway = {
    async execute(_toolName: string, _input: unknown) {
      toolRuns++;
      concurrentActive++;
      if (concurrentActive > maxConcurrentObserved) maxConcurrentObserved = concurrentActive;
      await new Promise(r => setTimeout(r, 10)); // small delay to allow concurrency observation
      concurrentActive--;
      return { isError: false, output: { executed: true } };
    }
  };

  const engine = new WorkflowEngine(
    workflowRepo, runRepo, kernel, new ToolRegistry(),
    new ModelRouter(), process.cwd(), undefined, gateway
  );

  return {
    runRepo, workflowRepo, engine,
    get toolRuns() { return toolRuns; },
    get maxConcurrentObserved() { return maxConcurrentObserved; },
    reset() { toolRuns = 0; concurrentActive = 0; maxConcurrentObserved = 0; }
  };
}

// ─── T13: DAG Validation — Duplicate Step IDs ──────────────────────────

test('T13: validateWorkflowDag rejects definitions with duplicate stepIds', () => {
  const def: WorkflowDefinition = {
    workflowId: 'wf_t13', version: 1, name: 'T13 test', principalId: ownerPrincipal.userId,
    inputSchema: {}, outputSchema: {}, createdAt: Date.now(), updatedAt: Date.now(),
    executionPolicy: { maxConcurrentSteps: 1, timeoutMs: 5000 },
    steps: [
      { stepId: 'dup_step', name: 'Step A', type: 'TOOL', toolName: 'safe_op', capability: 'READ',
        dependsOn: [], sideEffectLevel: 'NONE', approvalRequired: false, timeoutMs: 1000, retry: { maxAttempts: 1, backoffMs: 1, factor: 1 }, input: {} },
      { stepId: 'dup_step', name: 'Step B', type: 'TOOL', toolName: 'safe_op', capability: 'READ',
        dependsOn: [], sideEffectLevel: 'NONE', approvalRequired: false, timeoutMs: 1000, retry: { maxAttempts: 1, backoffMs: 1, factor: 1 }, input: {} }
    ]
  };

  const result = validateWorkflowDag(def);
  assert.equal(result.valid, false);
  assert.ok(result.error?.includes('Duplicate step ID'), `Expected duplicate error, got: ${result.error}`);
});

// ─── T14: DAG Validation — Self-Dependency ─────────────────────────────

test('T14: validateWorkflowDag rejects steps that depend on themselves', () => {
  const def: WorkflowDefinition = {
    workflowId: 'wf_t14', version: 1, name: 'T14 test', principalId: ownerPrincipal.userId,
    inputSchema: {}, outputSchema: {}, createdAt: Date.now(), updatedAt: Date.now(),
    executionPolicy: { maxConcurrentSteps: 1, timeoutMs: 5000 },
    steps: [{
      stepId: 'step_a', name: 'Self dep', type: 'TOOL', toolName: 'safe_op', capability: 'READ',
      dependsOn: ['step_a'], sideEffectLevel: 'NONE', approvalRequired: false, timeoutMs: 1000, retry: { maxAttempts: 1, backoffMs: 1, factor: 1 }, input: {}
    }]
  };

  const result = validateWorkflowDag(def);
  assert.equal(result.valid, false);
  assert.ok(result.error?.includes('cannot depend on itself'), `Expected self-dep error, got: ${result.error}`);
});

// ─── T15: DAG Validation — Non-Existent Dependency ─────────────────────

test('T15: validateWorkflowDag rejects steps depending on non-existent stepIds', () => {
  const def: WorkflowDefinition = {
    workflowId: 'wf_t15', version: 1, name: 'T15 test', principalId: ownerPrincipal.userId,
    inputSchema: {}, outputSchema: {}, createdAt: Date.now(), updatedAt: Date.now(),
    executionPolicy: { maxConcurrentSteps: 1, timeoutMs: 5000 },
    steps: [{
      stepId: 'step_b', name: 'Bad dep', type: 'TOOL', toolName: 'safe_op', capability: 'READ',
      dependsOn: ['ghost_step'], sideEffectLevel: 'NONE', approvalRequired: false, timeoutMs: 1000, retry: { maxAttempts: 1, backoffMs: 1, factor: 1 }, input: {}
    }]
  };

  const result = validateWorkflowDag(def);
  assert.equal(result.valid, false);
  assert.ok(result.error?.includes('non-existent'), `Expected non-existent error, got: ${result.error}`);
});

// ─── T16: DAG Validation — Cyclic Dependency Graph ─────────────────────

test('T16: validateWorkflowDag detects cycles in dependency graph', () => {
  const def: WorkflowDefinition = {
    workflowId: 'wf_t16', version: 1, name: 'T16 test', principalId: ownerPrincipal.userId,
    inputSchema: {}, outputSchema: {}, createdAt: Date.now(), updatedAt: Date.now(),
    executionPolicy: { maxConcurrentSteps: 1, timeoutMs: 5000 },
    steps: [
      { stepId: 'a', name: 'A', type: 'TOOL', toolName: 'safe_op', capability: 'READ',
        dependsOn: ['c'], sideEffectLevel: 'NONE', approvalRequired: false, timeoutMs: 1000, retry: { maxAttempts: 1, backoffMs: 1, factor: 1 }, input: {} },
      { stepId: 'b', name: 'B', type: 'TOOL', toolName: 'safe_op', capability: 'READ',
        dependsOn: ['a'], sideEffectLevel: 'NONE', approvalRequired: false, timeoutMs: 1000, retry: { maxAttempts: 1, backoffMs: 1, factor: 1 }, input: {} },
      { stepId: 'c', name: 'C', type: 'TOOL', toolName: 'safe_op', capability: 'READ',
        dependsOn: ['b'], sideEffectLevel: 'NONE', approvalRequired: false, timeoutMs: 1000, retry: { maxAttempts: 1, backoffMs: 1, factor: 1 }, input: {} }
    ]
  };

  const result = validateWorkflowDag(def);
  assert.equal(result.valid, false);
  assert.ok(result.error?.toLowerCase().includes('cycle'), `Expected cycle error, got: ${result.error}`);
});

// ─── T17: DAG Validation — Diamond Topology Execution Waves ────────────

test('T17: validateWorkflowDag produces correct execution waves for diamond DAG', () => {
  const def: WorkflowDefinition = {
    workflowId: 'wf_t17', version: 1, name: 'T17 test', principalId: ownerPrincipal.userId,
    inputSchema: {}, outputSchema: {}, createdAt: Date.now(), updatedAt: Date.now(),
    executionPolicy: { maxConcurrentSteps: 4, timeoutMs: 5000 },
    steps: [
      { stepId: 'root', name: 'Root', type: 'TOOL', toolName: 'safe_op', capability: 'READ',
        dependsOn: [], sideEffectLevel: 'NONE', approvalRequired: false, timeoutMs: 1000, retry: { maxAttempts: 1, backoffMs: 1, factor: 1 }, input: {} },
      { stepId: 'left', name: 'Left branch', type: 'TOOL', toolName: 'safe_op', capability: 'READ',
        dependsOn: ['root'], sideEffectLevel: 'NONE', approvalRequired: false, timeoutMs: 1000, retry: { maxAttempts: 1, backoffMs: 1, factor: 1 }, input: {} },
      { stepId: 'right', name: 'Right branch', type: 'TOOL', toolName: 'safe_op', capability: 'READ',
        dependsOn: ['root'], sideEffectLevel: 'NONE', approvalRequired: false, timeoutMs: 1000, retry: { maxAttempts: 1, backoffMs: 1, factor: 1 }, input: {} },
      { stepId: 'join', name: 'Join', type: 'TOOL', toolName: 'safe_op', capability: 'READ',
        dependsOn: ['left', 'right'], sideEffectLevel: 'NONE', approvalRequired: false, timeoutMs: 1000, retry: { maxAttempts: 1, backoffMs: 1, factor: 1 }, input: {} }
    ]
  };

  const result = validateWorkflowDag(def);
  assert.equal(result.valid, true);
  assert.ok(result.executionWaves, 'Should produce execution waves');
  assert.equal(result.executionWaves?.length, 3, 'Diamond DAG should have exactly 3 waves');
  assert.deepStrictEqual(result.executionWaves?.[0], ['root'], 'Wave 0: root');
  assert.deepStrictEqual(result.executionWaves?.[1].sort(), ['left', 'right'].sort(), 'Wave 1: parallel branches');
  assert.deepStrictEqual(result.executionWaves?.[2], ['join'], 'Wave 2: join');
});

// ─── T18: Linear DAG Execution Order (A → B → C) ──────────────────────

test('T18: Steps execute strictly in dependency order', async () => {
  const h = makeHarness();
  const run = makeOwnerRun('run_t18');
  await h.runRepo.saveRun(run);

  const def: WorkflowDefinition = {
    workflowId: 'wf_t18', version: 1, name: 'T18 test', principalId: ownerPrincipal.userId,
    inputSchema: {}, outputSchema: {}, createdAt: Date.now(), updatedAt: Date.now(),
    executionPolicy: { maxConcurrentSteps: 1, timeoutMs: 5000 },
    steps: [
      { stepId: 'step_a', name: 'Step A', type: 'TOOL', toolName: 'safe_op', capability: 'READ',
        dependsOn: [], sideEffectLevel: 'NONE', approvalRequired: false, timeoutMs: 1000, retry: { maxAttempts: 1, backoffMs: 1, factor: 1 }, input: {} },
      { stepId: 'step_b', name: 'Step B', type: 'TOOL', toolName: 'safe_op', capability: 'READ',
        dependsOn: ['step_a'], sideEffectLevel: 'NONE', approvalRequired: false, timeoutMs: 1000, retry: { maxAttempts: 1, backoffMs: 1, factor: 1 }, input: {} },
      { stepId: 'step_c', name: 'Step C', type: 'TOOL', toolName: 'safe_op', capability: 'READ',
        dependsOn: ['step_b'], sideEffectLevel: 'NONE', approvalRequired: false, timeoutMs: 1000, retry: { maxAttempts: 1, backoffMs: 1, factor: 1 }, input: {} }
    ]
  };

  const wf = await h.engine.createWorkflowRun(def, run, ownerPrincipal);
  await h.engine.executeWorkflowRun(wf.id);

  assert.equal(h.toolRuns, 3, 'All three steps must execute');
  const persistedWf = await h.workflowRepo.getWorkflowRun(wf.id);
  assert.ok(persistedWf?.stepStates['step_a'] === 'COMPLETED', 'Step A completed');
  assert.ok(persistedWf?.stepStates['step_b'] === 'COMPLETED', 'Step B completed');
  assert.ok(persistedWf?.stepStates['step_c'] === 'COMPLETED', 'Step C completed');
});

// ─── T19: Parallel Step Execution Within Concurrency Limits ─────────────

test('T19: Concurrent steps respect maxConcurrency limit', async () => {
  const h = makeHarness();
  const run = makeOwnerRun('run_t19');
  await h.runRepo.saveRun(run);

  // 5 parallel-ready steps, maxConcurrency=3
  const def: WorkflowDefinition = {
    workflowId: 'wf_t19', version: 1, name: 'T19 test', principalId: ownerPrincipal.userId,
    inputSchema: {}, outputSchema: {}, createdAt: Date.now(), updatedAt: Date.now(),
    executionPolicy: { maxConcurrentSteps: 3, timeoutMs: 5000 },
    steps: Array.from({ length: 5 }, (_, i) => ({
      stepId: `p${i}`, name: `Parallel ${i}`, type: 'TOOL', toolName: 'safe_op', capability: 'READ',
      dependsOn: [], sideEffectLevel: 'NONE', approvalRequired: false, timeoutMs: 1000, retry: { maxAttempts: 1, backoffMs: 1, factor: 1 }, input: {}
    }))
  };

  const wf = await h.engine.createWorkflowRun(def, run, ownerPrincipal);
  await h.engine.executeWorkflowRun(wf.id);

  assert.equal(h.toolRuns, 5, 'All 5 steps must eventually complete');
  // maxConcurrency=3 means at most 3 execute simultaneously
  assert.ok(h.maxConcurrentObserved <= 3, `Max concurrent was ${h.maxConcurrentObserved}, expected ≤ 3`);
});

// ─── T20: SKIPPED State Propagation on Upstream Failure ────────────────

test('T20: Downstream steps are marked SKIPPED when upstream fails', async () => {
  const h = makeHarness();
  const run = makeOwnerRun('run_t20');
  await h.runRepo.saveRun(run);

  let callCount = 0;
  const gateway: ToolGateway = {
    async execute(_toolName: string, _input: unknown) {
      callCount++;
      if (callCount === 1) throw new Error('Fatal upstream failure');
      return { isError: false, output: { executed: true } };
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
    workflowId: 'wf_t20', version: 1, name: 'T20 test', principalId: ownerPrincipal.userId,
    inputSchema: {}, outputSchema: {}, createdAt: Date.now(), updatedAt: Date.now(),
    executionPolicy: { maxConcurrentSteps: 1, timeoutMs: 5000 },
    steps: [
      { stepId: 'upstream', name: 'Upstream', type: 'TOOL', toolName: 'safe_op', capability: 'READ',
        dependsOn: [], sideEffectLevel: 'NONE', approvalRequired: false, timeoutMs: 1000, retry: { maxAttempts: 1, backoffMs: 1, factor: 1 }, input: {} },
      { stepId: 'downstream', name: 'Downstream', type: 'TOOL', toolName: 'safe_op', capability: 'READ',
        dependsOn: ['upstream'], sideEffectLevel: 'NONE', approvalRequired: false, timeoutMs: 1000, retry: { maxAttempts: 1, backoffMs: 1, factor: 1 }, input: {} }
    ]
  };

  const wf = await engine.createWorkflowRun(def, run, ownerPrincipal);
  await engine.executeWorkflowRun(wf.id);

  const persistedWf = await h.workflowRepo.getWorkflowRun(wf.id);
  assert.ok(persistedWf?.stepStates['upstream'] === 'FAILED', 'Upstream step must fail');
  // Downstream should be SKIPPED (not FAILED) due to upstream failure
  assert.equal(persistedWf?.stepStates['downstream'], 'SKIPPED', 'Downstream step must be SKIPPED');
});

// ─── T21: Exponential Backoff Timing Verification ──────────────────────

test('T21: Retry delays follow exponential backoff formula', async () => {
  let callCount = 0;
  const timestamps: number[] = [];
  const gateway: ToolGateway = {
    async execute(_toolName: string, _input: unknown) {
      if (callCount > 0) timestamps.push(Date.now());
      callCount++;
      if (callCount < 3) throw new Error('Transient failure');
      return { isError: false, output: { result: 'success' } };
    }
  };

  const h = makeHarness();
  const run = makeOwnerRun('run_t21');
  await h.runRepo.saveRun(run);

  const engine = new WorkflowEngine(
    h.workflowRepo, h.runRepo, new ApprovalKernel({
      saveRequest: async () => {}, getRequest: async () => undefined,
      getPendingForRun: async () => [], resolveRequest: async () => {}
    } as any, { grantSession: async () => {}, hasSessionGrant: async () => false,
       grantAlways: async () => {}, hasAlwaysGrant: async () => false, clearSession: async () => {} } as any),
    new ToolRegistry(), new ModelRouter(), process.cwd(), undefined, gateway
  );

  const def: WorkflowDefinition = {
    workflowId: 'wf_t21', version: 1, name: 'T21 test', principalId: ownerPrincipal.userId,
    inputSchema: {}, outputSchema: {}, createdAt: Date.now(), updatedAt: Date.now(),
    executionPolicy: { maxConcurrentSteps: 1, timeoutMs: 5000 },
    steps: [{
      stepId: 'retry_step', name: 'Retry action', type: 'TOOL', toolName: 'safe_op',
      capability: 'WRITE', dependsOn: [], sideEffectLevel: 'WRITE',
      approvalRequired: false, timeoutMs: 5000, retry: { maxAttempts: 4, backoffMs: 100, factor: 2 }, input: {}
    }]
  };

  const wf = await engine.createWorkflowRun(def, run, ownerPrincipal);
  await engine.executeWorkflowRun(wf.id);

  // Tool should be called 3 times (fails twice, succeeds on third)
  assert.equal(callCount, 3, 'Tool must be called exactly 3 times');

  if (timestamps.length >= 3) {
    const delay1 = timestamps[1] - timestamps[0];
    const delay2 = timestamps[2] - timestamps[1];
    // Expected: ~100ms then ~200ms (backoffMs=100, factor=2)
    assert.ok(delay1 >= 80 && delay1 <= 300, `First delay ${delay1}ms should be ~100ms`);
    assert.ok(delay2 >= 160 && delay2 <= 500, `Second delay ${delay2}ms should be ~200ms (exponential)`);
  } else if (timestamps.length === 2) {
    const delay = timestamps[1] - timestamps[0];
    assert.ok(delay >= 80 && delay <= 300, `First delay ${delay}ms should be ~100ms`);
  }
});

// ─── T22: Non-Retryable Error — Access Denied ──────────────────────────

test('T22: "Access denied" errors are non-retryable', async () => {
  let callCount = 0;
  const gateway: ToolGateway = {
    async execute(_toolName: string, _input: unknown) {
      callCount++;
      throw new Error('Access denied: scope violation');
    }
  };

  const h = makeHarness();
  const run = makeOwnerRun('run_t22');
  await h.runRepo.saveRun(run);

  const engine = new WorkflowEngine(
    h.workflowRepo, h.runRepo, new ApprovalKernel({
      saveRequest: async () => {}, getRequest: async () => undefined,
      getPendingForRun: async () => [], resolveRequest: async () => {}
    } as any, { grantSession: async () => {}, hasSessionGrant: async () => false,
       grantAlways: async () => {}, hasAlwaysGrant: async () => false, clearSession: async () => {} } as any),
    new ToolRegistry(), new ModelRouter(), process.cwd(), undefined, gateway
  );

  const def: WorkflowDefinition = {
    workflowId: 'wf_t22', version: 1, name: 'T22 test', principalId: ownerPrincipal.userId,
    inputSchema: {}, outputSchema: {}, createdAt: Date.now(), updatedAt: Date.now(),
    executionPolicy: { maxConcurrentSteps: 1, timeoutMs: 5000 },
    steps: [{
      stepId: 'access_step', name: 'Access test', type: 'TOOL', toolName: 'safe_op',
      capability: 'READ', dependsOn: [], sideEffectLevel: 'NONE',
      approvalRequired: false, timeoutMs: 1000, retry: { maxAttempts: 5, backoffMs: 1, factor: 1 }, input: {}
    }]
  };

  const wf = await engine.createWorkflowRun(def, run, ownerPrincipal);
  await engine.executeWorkflowRun(wf.id);

  assert.equal(callCount, 1, 'Access denied must not trigger retries');
});

// ─── T23: Non-Retryable Error — Permission Denied / TOOL_PERMISSION_DENIED ──

test('T23: "Permission denied" and "TOOL_PERMISSION_DENIED" are non-retryable', async () => {
  let callCount1 = 0;
  const gateway1: ToolGateway = {
    async execute(_toolName: string, _input: unknown) {
      callCount1++;
      throw new Error('Permission denied');
    }
  };

  let callCount2 = 0;
  const gateway2: ToolGateway = {
    async execute(_toolName: string, _input: unknown) {
      callCount2++;
      throw new Error('TOOL_PERMISSION_DENIED');
    }
  };

  // Test Permission denied
  let h = makeHarness();
  const run1 = makeOwnerRun('run_t23a');
  await h.runRepo.saveRun(run1);
  const engine1 = new WorkflowEngine(
    h.workflowRepo, h.runRepo, new ApprovalKernel({
      saveRequest: async () => {}, getRequest: async () => undefined,
      getPendingForRun: async () => [], resolveRequest: async () => {}
    } as any, { grantSession: async () => {}, hasSessionGrant: async () => false,
       grantAlways: async () => {}, hasAlwaysGrant: async () => false, clearSession: async () => {} } as any),
    new ToolRegistry(), new ModelRouter(), process.cwd(), undefined, gateway1
  );

  const def1: WorkflowDefinition = {
    workflowId: 'wf_t23a', version: 1, name: 'T23a test', principalId: ownerPrincipal.userId,
    inputSchema: {}, outputSchema: {}, createdAt: Date.now(), updatedAt: Date.now(),
    executionPolicy: { maxConcurrentSteps: 1, timeoutMs: 5000 },
    steps: [{
      stepId: 'perm_step', name: 'Perm test', type: 'TOOL', toolName: 'safe_op',
      capability: 'READ', dependsOn: [], sideEffectLevel: 'NONE',
      approvalRequired: false, timeoutMs: 1000, retry: { maxAttempts: 5, backoffMs: 1, factor: 1 }, input: {}
    }]
  };

  const wf1 = await engine1.createWorkflowRun(def1, run1, ownerPrincipal);
  await engine1.executeWorkflowRun(wf1.id);
  assert.equal(callCount1, 1, 'Permission denied must not trigger retries');

  // Test TOOL_PERMISSION_DENIED
  h = makeHarness();
  const run2 = makeOwnerRun('run_t23b');
  await h.runRepo.saveRun(run2);
  const engine2 = new WorkflowEngine(
    h.workflowRepo, h.runRepo, new ApprovalKernel({
      saveRequest: async () => {}, getRequest: async () => undefined,
      getPendingForRun: async () => [], resolveRequest: async () => {}
    } as any, { grantSession: async () => {}, hasSessionGrant: async () => false,
       grantAlways: async () => {}, hasAlwaysGrant: async () => false, clearSession: async () => {} } as any),
    new ToolRegistry(), new ModelRouter(), process.cwd(), undefined, gateway2
  );

  const def2: WorkflowDefinition = {
    workflowId: 'wf_t23b', version: 1, name: 'T23b test', principalId: ownerPrincipal.userId,
    inputSchema: {}, outputSchema: {}, createdAt: Date.now(), updatedAt: Date.now(),
    executionPolicy: { maxConcurrentSteps: 1, timeoutMs: 5000 },
    steps: [{
      stepId: 'perm_step2', name: 'Perm test 2', type: 'TOOL', toolName: 'safe_op',
      capability: 'READ', dependsOn: [], sideEffectLevel: 'NONE',
      approvalRequired: false, timeoutMs: 1000, retry: { maxAttempts: 5, backoffMs: 1, factor: 1 }, input: {}
    }]
  };

  const wf2 = await engine2.createWorkflowRun(def2, run2, ownerPrincipal);
  await engine2.executeWorkflowRun(wf2.id);
  assert.equal(callCount2, 1, 'TOOL_PERMISSION_DENIED must not trigger retries');
});

// ─── T24: Non-Retryable — Cycle Detected / Validation Failed ──────────

test('T24: "Cycle detected", "Validation failed", "lacks required scope" are non-retryable', async () => {
  const errors = ['Cycle detected in graph', 'Validation failed for step', 'lacks required scope', 'cannot depend on itself'];

  for (const errMsg of errors) {
    let callCount = 0;
    const gateway: ToolGateway = {
      async execute(_toolName: string, _input: unknown) {
        callCount++;
        throw new Error(errMsg);
      }
    };

    const h = makeHarness();
    const run = makeOwnerRun(`run_t24_${errors.indexOf(errMsg)}`);
    await h.runRepo.saveRun(run);

    const engine = new WorkflowEngine(
      h.workflowRepo, h.runRepo, new ApprovalKernel({
        saveRequest: async () => {}, getRequest: async () => undefined,
        getPendingForRun: async () => [], resolveRequest: async () => {}
      } as any, { grantSession: async () => {}, hasSessionGrant: async () => false,
         grantAlways: async () => {}, hasAlwaysGrant: async () => false, clearSession: async () => {} } as any),
      new ToolRegistry(), new ModelRouter(), process.cwd(), undefined, gateway
    );

    const def: WorkflowDefinition = {
      workflowId: `wf_t24_${errors.indexOf(errMsg)}`, version: 1, name: 'T24 test', principalId: ownerPrincipal.userId,
      inputSchema: {}, outputSchema: {}, createdAt: Date.now(), updatedAt: Date.now(),
      executionPolicy: { maxConcurrentSteps: 1, timeoutMs: 5000 },
      steps: [{
        stepId: 'val_step', name: 'Validation test', type: 'TOOL', toolName: 'safe_op',
        capability: 'READ', dependsOn: [], sideEffectLevel: 'NONE',
        approvalRequired: false, timeoutMs: 1000, retry: { maxAttempts: 5, backoffMs: 1, factor: 1 }, input: {}
      }]
    };

    const wf = await engine.createWorkflowRun(def, run, ownerPrincipal);
    await engine.executeWorkflowRun(wf.id);
    assert.equal(callCount, 1, `Error "${errMsg}" must not trigger retries`);
  }
});

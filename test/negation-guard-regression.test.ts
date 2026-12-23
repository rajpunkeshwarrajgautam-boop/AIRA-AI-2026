/**
 * Regression tests for intent classification negation guards.
 *
 * These tests verify that prompts explicitly declining scheduling or automation
 * are classified as TOOL_ACTION (not AUTOMATION_CREATE) in both layers:
 *   1. SemanticReasoner.evaluateFastPath() — Fast Path C2 returns TOOL_ACTION so tools dispatch via TOOL_PIPELINE
 *   2. ServerIntentRouter.matchDeterministicRules() — Rule B / Fast Path D with metadata.automationProhibited=true
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SemanticReasoner } from '../packages/agent-runtime/src/behavioral/semantic-reasoner.js';
import { ServerIntentRouter } from '../packages/agent-runtime/src/router.js';
import { CapabilityRegistry } from '../packages/agent-runtime/src/registry.js';

const testPrincipal = {
  userId: 'negation-guard-test',
  sessionId: 'negation-guard-session',
  roles: ['member'] as string[]
};

// ── Semantic Reasoner (Fast Path C2) ────────────────────────────────

describe('SemanticReasoner — automation negation guard', () => {
  const reasoner = new SemanticReasoner();

  it('rejects "Do not schedule any automation" as ANSWER, not AUTOMATION_CREATE', async () => {
    const result = await reasoner.analyze({ prompt: 'Do not schedule any automation.' });
    assert.strictEqual(result.primaryIntent, 'TOOL_ACTION');
    assert.ok(!/AUTOMATION/.test(String(result.reasoningStrategy || '')));
  });

  it('rejects "don\'t create a cron job" as ANSWER', async () => {
    const result = await reasoner.analyze({ prompt: "Don't create a cron job." });
    assert.strictEqual(result.primaryIntent, 'TOOL_ACTION');
  });

  it('rejects "never set up automated tasks" as ANSWER', async () => {
    const result = await reasoner.analyze({ prompt: 'Never set up automated tasks.' });
    assert.strictEqual(result.primaryIntent, 'TOOL_ACTION');
  });

  it('rejects "no need for a weekly schedule" as ANSWER', async () => {
    const result = await reasoner.analyze({ prompt: 'No need for a weekly schedule.' });
    assert.strictEqual(result.primaryIntent, 'TOOL_ACTION');
  });

  it('rejects "avoid scheduling any automation" as ANSWER', async () => {
    const result = await reasoner.analyze({ prompt: 'Avoid scheduling any automation.' });
    assert.strictEqual(result.primaryIntent, 'TOOL_ACTION');
  });

  it('rejects read-only mission that mentions automation with negation', async () => {
    const result = await reasoner.analyze({
      prompt: 'Review the codebase. Do not schedule or persist any automation.'
    });
    assert.strictEqual(result.primaryIntent, 'TOOL_ACTION');
  });

  it('still classifies positive scheduling requests as AUTOMATION_CREATE', async () => {
    const result = await reasoner.analyze({ prompt: 'Schedule a daily backup at 2am.' });
    assert.strictEqual(result.primaryIntent, 'AUTOMATION_CREATE');
  });

  it('still classifies "create an automation" (positive) as AUTOMATION_CREATE', async () => {
    const result = await reasoner.analyze({ prompt: 'Create an automation for this task.' });
    assert.strictEqual(result.primaryIntent, 'AUTOMATION_CREATE');
  });
});

// ── Server Intent Router (Rule B / Fast Path D) ─────────────────────

describe('ServerIntentRouter — automation negation guard', () => {
  const router = new ServerIntentRouter(new CapabilityRegistry());

  it('rejects "Do not schedule any automation" as non-AUTOMATION_CREATE', async () => {
    const result = await router.route({ prompt: 'Do not schedule any automation.', principal: testPrincipal });
    assert.notStrictEqual(result.intent, 'AUTOMATION_CREATE');
    assert.strictEqual(result.metadata?.automationProhibited, true);
  });

  it('rejects "don\'t set up a cron job" as non-AUTOMATION_CREATE', async () => {
    const result = await router.route({ prompt: "Don't set up a cron job.", principal: testPrincipal });
    assert.notStrictEqual(result.intent, 'AUTOMATION_CREATE');
    assert.strictEqual(result.metadata?.automationProhibited, true);
  });

  it('rejects "never create automated tasks" as non-AUTOMATION_CREATE', async () => {
    const result = await router.route({ prompt: 'Never create automated tasks.', principal: testPrincipal });
    assert.notStrictEqual(result.intent, 'AUTOMATION_CREATE');
    assert.strictEqual(result.metadata?.automationProhibited, true);
  });

  it('rejects read-only mission with negated automation mention', async () => {
    const result = await router.route({
      prompt: 'Inspect the repo. Do not schedule or persist any automation.',
      principal: testPrincipal
    });
    assert.notStrictEqual(result.intent, 'AUTOMATION_CREATE');
    assert.strictEqual(result.metadata?.automationProhibited, true);
  });

  it('still classifies positive scheduling as AUTOMATION_CREATE', async () => {
    const result = await router.route({ prompt: 'Schedule a weekly report every Monday.', principal: testPrincipal });
    assert.strictEqual(result.intent, 'AUTOMATION_CREATE');
  });

  it('still classifies "setup an automation" (positive) as AUTOMATION_CREATE', async () => {
    const result = await router.route({ prompt: 'Setup an automation for backups.', principal: testPrincipal });
    assert.strictEqual(result.intent, 'AUTOMATION_CREATE');
  });
});

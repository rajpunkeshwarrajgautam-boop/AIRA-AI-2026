/** Audit logging utilities for W13 Enterprise Admin — client-side event buffer + server middleware stubs.
 *
 * Client side: collects audit events in memory and flushes them to the API on commit.
 * Server side (stub): defines the expected endpoint contract for Express/Fastify/Hono adapters.
 */

import type { AuditAction, AuditLog } from '../types/enterprise-admin';

// ── Types ────────────────────────────────────────────────────────────────

interface PendingEvent {
  id: string;
  workspaceId: string;
  actorId: string;
  action: AuditAction;
  entityType: string;
  entityId: string;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  ipAddress?: string;
  userAgent?: string;
  createdAt: number;
}

// ── Client-side event buffer ─────────────────────────────────────────────

const BUFFER_MAX = 50; // Flush when buffer reaches this size
let pendingEvents: PendingEvent[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;
const FLUSH_INTERVAL_MS = 5_000; // Batch-flush every 5s if events exist

/** Generate a deterministic client-side event ID. */
function generateEventId(): string {
  return `evt_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

/** Queue an audit event for later flush to the server API. */
export function queueAuditEvent(params: Omit<PendingEvent, 'id' | 'createdAt'>): void {
  const event: PendingEvent = {
    ...params,
    id: generateEventId(),
    createdAt: Date.now()
  };

  pendingEvents.push(event);

  // Flush immediately if buffer is full
  if (pendingEvents.length >= BUFFER_MAX) {
    flushAuditEvents();
    return;
  }

  // Schedule a batched flush
  if (!flushTimer) {
    flushTimer = setTimeout(() => {
      flushTimer = null;
      flushAuditEvents();
    }, FLUSH_INTERVAL_MS);
  }
}

/** Flush all pending audit events to the server API. */
export async function flushAuditEvents(): Promise<void> {
  if (pendingEvents.length === 0) return;

  const eventsToFlush = [...pendingEvents];
  pendingEvents = [];

  try {
    await fetch('/api/enterprise/audit/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ events: eventsToFlush })
    });
  } catch (_err) {
    // On failure, re-queue events for next flush cycle.
    pendingEvents.unshift(...eventsToFlush);
  }
}

/** Cancel any scheduled flush and clear the buffer (useful on unmount). */
export function cancelPendingFlush(): void {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  pendingEvents = [];
}

// ── Server middleware stub (Express/Fastify/Hono adapter) ────────────────

/**
 * Server-side audit log writer — stub for API route handlers.
 * In production, this writes to the enterprise_audit_logs table via Knex.
 */
export async function writeAuditLog(params: Omit<AuditLog, 'id'>): Promise<void> {
  // Production implementation would use Knex:
  //   await knex('enterprise_audit_logs').insert({ ...params, id: generateId() });

  // Stub: log to console for development visibility.
  const isDev = typeof window !== 'undefined' && (window as unknown as Record<string, unknown>)['__DEV_MODE__'] === true;
  if (isDev) {
    const entry: Record<string, unknown> = { ...params };
    entry.createdAt = new Date(params.createdAt).toISOString();
    console.log('[audit]', JSON.stringify(entry));
  }
}

/** Express middleware that attaches audit context to the request. */
export function createAuditMiddleware() {
  return async (req: unknown, _res: unknown, next: () => void) => {
    // Attach principal and IP to req for downstream audit logging.
    const typedReq = req as Record<string, unknown>;
    typedReq['auditContext'] = {
      actorId: (typedReq['user'] as Record<string, string>)?.id ?? 'anonymous',
      workspaceId: (typedReq['params'] as Record<string, string>)?.workspace_id ?? '',
      ipAddress: (typedReq['ip'] as string) ?? '127.0.0.1',
      userAgent: ((typedReq['headers'] as Record<string, string>)?.['user-agent']) ?? ''
    };
    next();
  };
}

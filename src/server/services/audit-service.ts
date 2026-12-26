import type { Request } from 'express';
import type { AuditLogEntry } from '../../shared/types.js';
import { createId } from '../crypto.js';
import type { Database } from '../db/index.js';

const SENSITIVE_KEY_RE = /password|secret|token|apikey|api_key|authorization|cookie|credential|hash|recovery|private/i;

export function redactAuditMetadata(input: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!input || typeof input !== 'object') return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    if (SENSITIVE_KEY_RE.test(k)) {
      out[k] = '[REDACTED]';
      continue;
    }
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      out[k] = redactAuditMetadata(v as Record<string, unknown>);
    } else if (typeof v === 'string' && v.length > 500) {
      out[k] = `${v.slice(0, 500)}...[truncated]`;
    } else {
      out[k] = v;
    }
  }
  return out;
}

export interface AuditEventInput {
  workspaceId?: string | null;
  actorUserId?: string | null;
  actorEmail?: string | null;
  actorMode?: string | null;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  outcome?: 'success' | 'failure' | 'denied';
  ipAddress?: string | null;
  userAgent?: string | null;
  requestId?: string | null;
  metadata?: Record<string, unknown>;
}

export async function recordAuditEvent(db: Database, event: AuditEventInput): Promise<void> {
  try {
    const id = createId('aud');
    const safeMeta = redactAuditMetadata(event.metadata);
    await db.query(
      `INSERT INTO audit_logs (
        id, workspace_id, actor_user_id, actor_email, actor_mode,
        action, target_type, target_id, outcome, ip_address, user_agent, request_id, metadata_json
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb)`,
      [
        id,
        event.workspaceId || null,
        event.actorUserId || null,
        event.actorEmail ? event.actorEmail.slice(0, 200) : null,
        event.actorMode || null,
        event.action.slice(0, 120),
        event.targetType ? event.targetType.slice(0, 80) : null,
        event.targetId ? event.targetId.slice(0, 160) : null,
        event.outcome || 'success',
        event.ipAddress ? String(event.ipAddress).slice(0, 120) : null,
        event.userAgent ? String(event.userAgent).slice(0, 300) : null,
        event.requestId ? String(event.requestId).slice(0, 120) : null,
        JSON.stringify(safeMeta),
      ]
    );
  } catch (err) {
    console.warn('[audit] Failed to persist audit event:', event.action, err instanceof Error ? err.message : String(err));
  }
}

export function auditFromRequest(
  req: Request,
  action: string,
  extra?: Partial<Omit<AuditEventInput, 'action' | 'ipAddress' | 'userAgent' | 'requestId'>>
): AuditEventInput {
  const reqId = (req as Request & { requestId?: string }).requestId || null;
  return {
    workspaceId: extra?.workspaceId ?? req.auth?.workspaceId ?? null,
    actorUserId: extra?.actorUserId ?? req.auth?.userId ?? null,
    actorEmail: extra?.actorEmail ?? req.auth?.email ?? null,
    actorMode: extra?.actorMode ?? req.auth?.mode ?? null,
    action,
    targetType: extra?.targetType ?? null,
    targetId: extra?.targetId ?? null,
    outcome: extra?.outcome ?? 'success',
    ipAddress: req.ip || req.socket?.remoteAddress || null,
    userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
    requestId: reqId,
    metadata: extra?.metadata,
  };
}

export async function listAuditLogs(
  db: Database,
  options: { workspaceId?: string; limit?: number; offset?: number; actionPrefix?: string }
): Promise<AuditLogEntry[]> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (options.workspaceId) {
    params.push(options.workspaceId);
    where.push(`workspace_id = $${params.length}`);
  }
  if (options.actionPrefix?.trim()) {
    params.push(`${options.actionPrefix.trim()}%`);
    where.push(`action LIKE $${params.length}`);
  }
  const limit = Math.min(Math.max(Number(options.limit || 100), 1), 500);
  const offset = Math.max(Number(options.offset || 0), 0);
  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const res = await db.query<Record<string, unknown>>(
    `SELECT
       id, workspace_id, actor_user_id, actor_email, actor_mode,
       action, target_type, target_id, outcome, ip_address, user_agent, request_id, metadata_json, created_at
     FROM audit_logs
     ${whereSql}
     ORDER BY created_at DESC
     LIMIT ${limit} OFFSET ${offset}`,
    params
  );
  return res.rows.map((r) => ({
    id: String(r.id),
    workspaceId: r.workspace_id ? String(r.workspace_id) : null,
    actorUserId: r.actor_user_id ? String(r.actor_user_id) : null,
    actorEmail: r.actor_email ? String(r.actor_email) : null,
    actorMode: r.actor_mode ? String(r.actor_mode) : null,
    action: String(r.action),
    targetType: r.target_type ? String(r.target_type) : null,
    targetId: r.target_id ? String(r.target_id) : null,
    outcome: (r.outcome === 'failure' || r.outcome === 'denied' ? r.outcome : 'success') as 'success' | 'failure' | 'denied',
    ipAddress: r.ip_address ? String(r.ip_address) : null,
    userAgent: r.user_agent ? String(r.user_agent) : null,
    requestId: r.request_id ? String(r.request_id) : null,
    metadata:
      r.metadata_json && typeof r.metadata_json === 'object'
        ? (r.metadata_json as Record<string, unknown>)
        : {},
    createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at || ''),
  }));
}

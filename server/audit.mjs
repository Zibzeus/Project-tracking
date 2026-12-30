import { requireAuth, requireLeaderOrAdmin } from './auth.mjs';
import { newId, nowIso, sendJson } from './utils.mjs';

function stringifyVal(val, format) {
  if (val === null || val === undefined || val === '') return '—';
  if (typeof format === 'function') return String(format(val));
  if (typeof val === 'boolean') return val ? 'Ya' : 'Tidak';
  return String(val);
}

export function diffFields(before, after, fieldDefs) {
  const changes = [];
  for (const def of fieldDefs) {
    const fromRaw = before ? before[def.key] : undefined;
    const toRaw = after ? after[def.key] : undefined;
    const fromStr = stringifyVal(fromRaw, def.format);
    const toStr = stringifyVal(toRaw, def.format);
    if (fromStr !== toStr) {
      changes.push({
        field: def.key,
        label: def.label,
        from: fromStr.slice(0, 180),
        to: toStr.slice(0, 180),
      });
    }
  }
  return changes;
}

export function recordAudit(db, {
  entityType,
  entityId,
  entityLabel = '',
  action,
  user = null,
  changes = [],
  summary = '',
  now = nowIso(),
}) {
  if (!entityType || !entityId || !action) return;
  db.prepare(`
    INSERT INTO audit_logs (
      id, entity_type, entity_id, entity_label, action,
      actor_id, actor_name, changes_json, summary, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    newId(),
    String(entityType),
    String(entityId),
    String(entityLabel || '').slice(0, 200),
    String(action),
    user?.id || null,
    String(user?.name || 'System').slice(0, 120),
    JSON.stringify(Array.isArray(changes) ? changes : []),
    String(summary || '').slice(0, 500),
    now
  );
}

function formatAuditRow(r) {
  let changes = [];
  try { changes = JSON.parse(r.changes_json || '[]'); } catch { changes = []; }
  return {
    id: r.id,
    entityType: r.entity_type,
    entityId: r.entity_id,
    entityLabel: r.entity_label || '',
    action: r.action,
    actorId: r.actor_id || null,
    actorName: r.actor_name || r.user_name || 'System',
    changes: Array.isArray(changes) ? changes : [],
    summary: r.summary || '',
    createdAt: r.created_at,
  };
}

export function listEntityAudit(db, entityType, entityId, limit = 80) {
  const safeLimit = Math.max(1, Math.min(200, Number(limit) || 80));
  const rows = db.prepare(`
    SELECT a.*, u.name AS user_name
    FROM audit_logs a
    LEFT JOIN users u ON u.id = a.actor_id
    WHERE a.entity_type = ? AND a.entity_id = ?
    ORDER BY a.created_at DESC
    LIMIT ?
  `).all(String(entityType), String(entityId), safeLimit);
  return rows.map(formatAuditRow);
}

export async function handleAuditRoutes(db, req, res, pathname, searchParams) {
  if (req.method === 'GET' && pathname === '/api/audit') {
    const { user } = requireAuth(db, req);
    const entityType = (searchParams.get('entityType') || '').trim();
    const entityId = (searchParams.get('entityId') || '').trim();

    if (entityType && entityId) {
      const limit = Math.max(1, Math.min(200, Number(searchParams.get('limit')) || 80));
      const logs = listEntityAudit(db, entityType, entityId, limit);
      sendJson(res, 200, { logs, total: logs.length });
      return true;
    }

    requireLeaderOrAdmin(user);
    const actorId = (searchParams.get('actorId') || '').trim();
    const action = (searchParams.get('action') || '').trim();
    const q = (searchParams.get('q') || '').trim().toLowerCase();
    const limit = Math.max(1, Math.min(300, Number(searchParams.get('limit')) || 100));

    const clauses = [];
    const params = [];
    if (entityType) {
      clauses.push('a.entity_type = ?');
      params.push(entityType);
    }
    if (actorId) {
      clauses.push('a.actor_id = ?');
      params.push(actorId);
    }
    if (action) {
      clauses.push('a.action = ?');
      params.push(action);
    }
    if (q) {
      clauses.push('(LOWER(a.entity_label) LIKE ? OR LOWER(a.summary) LIKE ? OR LOWER(a.actor_name) LIKE ? OR LOWER(a.changes_json) LIKE ?)');
      const like = `%${q}%`;
      params.push(like, like, like, like);
    }

    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const total = db.prepare(`SELECT COUNT(*) AS c FROM audit_logs a ${where}`).get(...params).c;
    const rows = db.prepare(`
      SELECT a.*, u.name AS user_name
      FROM audit_logs a
      LEFT JOIN users u ON u.id = a.actor_id
      ${where}
      ORDER BY a.created_at DESC
      LIMIT ?
    `).all(...params, limit);

    sendJson(res, 200, { logs: rows.map(formatAuditRow), total: Number(total) });
    return true;
  }

  return false;
}

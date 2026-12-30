import { diffFields, recordAudit } from './audit.mjs';
import { isAdmin, isLeaderOrAdmin, requireAuth } from './auth.mjs';
import { config } from './config.mjs';
import { HttpError, isValidDateString, newId, nowIso, readJsonBody, sendJson } from './utils.mjs';
import { notifyLeaderUrgentRequest, notifyRequesterCompleted } from './whatsapp.mjs';

function todayKeyJakarta() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: config.defaultTimezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function isDueSoon(dateStr) {
  if (!dateStr) return false;
  const todayMs = new Date(`${todayKeyJakarta()}T00:00:00Z`).getTime();
  const dueMs = new Date(`${dateStr.slice(0, 10)}T00:00:00Z`).getTime();
  if (Number.isNaN(dueMs)) return false;
  return Math.round((dueMs - todayMs) / 86400000) <= 1;
}

export const REQUEST_CATEGORIES = [
  'resource_backup',
  'escalation',
  'technical_review',
  'approval_budget',
  'tooling_access',
  'lainnya',
];

export const REQUEST_STATUSES = [
  'open',
  'in_progress',
  'delegated',
  'done',
  'deferred',
  'declined',
];

export const MATRIX_LEVELS = ['high', 'low'];

export function computeQuadrant(urgency, impact) {
  if (urgency === 'high' && impact === 'high') return 'Q1';
  if (urgency === 'low' && impact === 'high') return 'Q2';
  if (urgency === 'high' && impact === 'low') return 'Q3';
  return 'Q4';
}

function generateRequestCode(db) {
  const year = new Date().getFullYear();
  const prefix = `REQ-${year}-`;
  const rows = db.prepare('SELECT code FROM team_requests WHERE code LIKE ?').all(`${prefix}%`);
  let maxNum = 0;
  for (const row of rows) {
    const suffix = Number(row.code.slice(prefix.length));
    if (Number.isInteger(suffix) && suffix > maxNum) maxNum = suffix;
  }
  return `${prefix}${String(maxNum + 1).padStart(3, '0')}`;
}

function formatRequestRow(row) {
  return {
    id: row.id,
    code: row.code,
    title: row.title,
    description: row.description || '',
    category: row.category,
    urgency: row.urgency,
    impact: row.impact,
    quadrant: computeQuadrant(row.urgency, row.impact),
    status: row.status,
    projectId: row.project_id || null,
    projectCode: row.project_code || null,
    projectTitle: row.project_title || null,
    productId: row.product_id || null,
    productName: row.product_name || null,
    requesterId: row.requester_id,
    requesterName: row.requester_name || '',
    updatedByName: row.updater_name || row.requester_name || '',
    assignedTo: row.assigned_to || null,
    assignedToName: row.assigned_to_name || null,
    leaderResponse: row.leader_response || '',
    dueDate: row.due_date || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function fetchRequestById(db, requestId) {
  const row = db.prepare(`
    SELECT tr.*,
           req.name AS requester_name,
           asg.name AS assigned_to_name,
           uu.name AS updater_name,
           p.code AS project_code,
           p.title AS project_title,
           pr.name AS product_name
    FROM team_requests tr
    JOIN users req ON req.id = tr.requester_id
    LEFT JOIN users asg ON asg.id = tr.assigned_to
    LEFT JOIN users uu ON uu.id = tr.updated_by
    LEFT JOIN projects p ON p.id = tr.project_id
    LEFT JOIN products pr ON pr.id = tr.product_id
    WHERE tr.id = ?
  `).get(requestId);
  return row ? formatRequestRow(row) : null;
}

export function listOpenPriorityRequests(db, limit = 15) {
  return db.prepare(`
    SELECT tr.code, tr.title, tr.category, tr.urgency, tr.impact, tr.status, tr.due_date,
           req.name AS requester_name, p.code AS project_code
    FROM team_requests tr
    JOIN users req ON req.id = tr.requester_id
    LEFT JOIN projects p ON p.id = tr.project_id
    WHERE tr.status IN ('open', 'in_progress', 'delegated')
    ORDER BY (tr.urgency = 'high' AND tr.impact = 'high') DESC,
             tr.impact = 'high' DESC,
             tr.urgency = 'high' DESC,
             tr.created_at ASC
    LIMIT ?
  `).all(limit).map((r) => ({
    code: r.code,
    title: r.title,
    quadrant: computeQuadrant(r.urgency, r.impact),
    status: r.status,
    requester: r.requester_name,
    projectCode: r.project_code || null,
    dueDate: r.due_date || null,
  }));
}

export async function handleRequestRoutes(db, req, res, pathname) {
  if (req.method === 'GET' && pathname === '/api/requests') {
    requireAuth(db, req);
    const rows = db.prepare(`
      SELECT tr.*,
             req.name AS requester_name,
             asg.name AS assigned_to_name,
             uu.name AS updater_name,
             p.code AS project_code,
             p.title AS project_title,
             pr.name AS product_name
      FROM team_requests tr
      JOIN users req ON req.id = tr.requester_id
      LEFT JOIN users asg ON asg.id = tr.assigned_to
      LEFT JOIN users uu ON uu.id = tr.updated_by
      LEFT JOIN projects p ON p.id = tr.project_id
      LEFT JOIN products pr ON pr.id = tr.product_id
      ORDER BY (tr.status IN ('open','in_progress','delegated')) DESC,
               (tr.urgency = 'high' AND tr.impact = 'high') DESC,
               tr.impact = 'high' DESC,
               tr.urgency = 'high' DESC,
               tr.created_at DESC
    `).all();
    const requests = rows.map(formatRequestRow);
    const active = requests.filter((r) => ['open', 'in_progress', 'delegated'].includes(r.status));
    sendJson(res, 200, {
      requests,
      summary: {
        openTotal: active.length,
        q1Open: active.filter((r) => r.quadrant === 'Q1').length,
        q2Open: active.filter((r) => r.quadrant === 'Q2').length,
        q3Open: active.filter((r) => r.quadrant === 'Q3').length,
        q4Open: active.filter((r) => r.quadrant === 'Q4').length,
        inProgressTotal: requests.filter((r) => r.status === 'in_progress').length,
        delegatedTotal: requests.filter((r) => r.status === 'delegated').length,
        doneTotal: requests.filter((r) => r.status === 'done').length,
      },
    });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/requests') {
    const { user } = requireAuth(db, req);
    const body = await readJsonBody(req);
    const title = String(body.title || '').trim();
    if (title.length < 3 || title.length > 160) {
      throw new HttpError(400, 'Judul request wajib 3–160 karakter.');
    }
    const description = String(body.description || '').trim().slice(0, 3000);
    const category = String(body.category || 'resource_backup');
    if (!REQUEST_CATEGORIES.includes(category)) {
      throw new HttpError(400, 'Kategori request tidak valid.');
    }
    const urgency = String(body.urgency || 'high');
    const impact = String(body.impact || 'high');
    if (!MATRIX_LEVELS.includes(urgency) || !MATRIX_LEVELS.includes(impact)) {
      throw new HttpError(400, 'Nilai urgency/impact harus high atau low.');
    }
    const dueDate = body.dueDate || null;
    if (!isValidDateString(dueDate)) {
      throw new HttpError(400, 'Format tanggal due date harus YYYY-MM-DD.');
    }
    const projectId = body.projectId && db.prepare('SELECT id FROM projects WHERE id = ?').get(String(body.projectId))
      ? String(body.projectId)
      : null;
    const productId = body.productId && db.prepare('SELECT id FROM products WHERE id = ?').get(String(body.productId))
      ? String(body.productId)
      : null;

    const id = newId();
    const code = generateRequestCode(db);
    const now = nowIso();
    db.prepare(`
      INSERT INTO team_requests (
        id, code, title, description, category, urgency, impact, status,
        project_id, product_id, requester_id, updated_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?)
    `).run(id, code, title, description, category, urgency, impact, projectId, productId, user.id, user.id, now, now);

    recordAudit(db, { entityType: 'request', entityId: id, entityLabel: `${code} · ${title}`, action: 'created', user, summary: `Request diajukan (${computeQuadrant(urgency, impact)}).`, now });
    const createdReq = fetchRequestById(db, id);
    if (createdReq && (createdReq.quadrant === 'Q1' || (urgency === 'high' && isDueSoon(dueDate)))) {
      db.prepare('UPDATE team_requests SET wa_urgent_notified_date = ? WHERE id = ?').run(todayKeyJakarta(), id);
      void notifyLeaderUrgentRequest(
        db,
        createdReq,
        createdReq.quadrant === 'Q1' ? 'Request Q1 (High Impact & High Urgency) baru masuk!' : 'Request urgensi tinggi mendekati jadwal!'
      );
    }
    sendJson(res, 201, { request: createdReq });
    return true;
  }

  const reqMatch = pathname.match(/^\/api\/requests\/([^/]+)$/);
  if (reqMatch) {
    const { user } = requireAuth(db, req);
    const requestId = decodeURIComponent(reqMatch[1]);
    const existing = db.prepare('SELECT * FROM team_requests WHERE id = ?').get(requestId);
    if (!existing) {
      throw new HttpError(404, 'Request tidak ditemukan.');
    }
    const lead = isLeaderOrAdmin(user);
    const isOwner = existing.requester_id === user.id;

    if (req.method === 'PATCH') {
      if (!lead && !(isOwner && existing.status === 'open')) {
        throw new HttpError(403, 'Hanya Leader Team / Administrator yang dapat menindaklanjuti request ini.');
      }
      const body = await readJsonBody(req);
      const title = body.title !== undefined ? String(body.title).trim() : existing.title;
      if (title.length < 3 || title.length > 160) {
        throw new HttpError(400, 'Judul request wajib 3–160 karakter.');
      }
      const description = body.description !== undefined ? String(body.description).trim().slice(0, 3000) : existing.description;
      const category = body.category !== undefined ? String(body.category) : existing.category;
      if (!REQUEST_CATEGORIES.includes(category)) {
        throw new HttpError(400, 'Kategori request tidak valid.');
      }
      const urgency = body.urgency !== undefined ? String(body.urgency) : existing.urgency;
      const impact = body.impact !== undefined ? String(body.impact) : existing.impact;
      if (!MATRIX_LEVELS.includes(urgency) || !MATRIX_LEVELS.includes(impact)) {
        throw new HttpError(400, 'Nilai urgency/impact harus high atau low.');
      }
      const dueDate = body.dueDate !== undefined ? (body.dueDate || null) : existing.due_date;
      if (!isValidDateString(dueDate)) {
        throw new HttpError(400, 'Format tanggal due date harus YYYY-MM-DD.');
      }

      let nextStatus = existing.status;
      let nextAssignedTo = existing.assigned_to;
      let nextResponse = existing.leader_response;
      let nextProjectId = existing.project_id;
      let nextProductId = existing.product_id;

      if (lead) {
        if (body.status !== undefined) {
          if (!REQUEST_STATUSES.includes(String(body.status))) {
            throw new HttpError(400, 'Status request tidak valid.');
          }
          nextStatus = String(body.status);
        }
        if (body.assignedTo !== undefined) {
          nextAssignedTo = body.assignedTo && db.prepare('SELECT id FROM users WHERE id = ?').get(String(body.assignedTo))
            ? String(body.assignedTo)
            : null;
        }
        if (body.leaderResponse !== undefined) {
          nextResponse = String(body.leaderResponse).trim().slice(0, 2000);
        }
        if (body.projectId !== undefined) {
          nextProjectId = body.projectId && db.prepare('SELECT id FROM projects WHERE id = ?').get(String(body.projectId))
            ? String(body.projectId)
            : null;
        }
        if (body.productId !== undefined) {
          nextProductId = body.productId && db.prepare('SELECT id FROM products WHERE id = ?').get(String(body.productId))
            ? String(body.productId)
            : null;
        }
      } else if (body.status === 'declined') {
        nextStatus = 'declined';
      } else if (body.status !== undefined && body.status !== 'open') {
        throw new HttpError(403, 'Hanya Leader Team / Administrator yang dapat mengubah status triage.');
      }

      const now = nowIso();
      db.prepare(`
        UPDATE team_requests
        SET title = ?, description = ?, category = ?, urgency = ?, impact = ?,
            status = ?, assigned_to = ?, leader_response = ?, project_id = ?, product_id = ?,
            due_date = ?, updated_by = ?, updated_at = ?
        WHERE id = ?
      `).run(title, description, category, urgency, impact, nextStatus, nextAssignedTo, nextResponse, nextProjectId, nextProductId, dueDate, user.id, now, requestId);

      recordAudit(db, {
        entityType: 'request',
        entityId: requestId,
        entityLabel: `${existing.code} · ${title}`,
        action: 'updated',
        user,
        changes: diffFields(existing, { title, urgency, impact, status: nextStatus, leader_response: nextResponse }, [
          { key: 'title', label: 'Judul' },
          { key: 'urgency', label: 'Urgency' },
          { key: 'impact', label: 'Impact' },
          { key: 'status', label: 'Status' },
          { key: 'leader_response', label: 'Respon Leader' },
        ]),
        now,
      });

      const updatedReq = fetchRequestById(db, requestId);
      if (updatedReq && nextStatus === 'done' && (existing.status !== 'done' || nextResponse !== existing.leader_response)) {
        void notifyRequesterCompleted(db, updatedReq, user.name);
      }
      sendJson(res, 200, { request: updatedReq });
      return true;
    }

    if (req.method === 'DELETE') {
      if (!isAdmin(user) && !(isOwner && existing.status === 'open')) {
        throw new HttpError(403, 'Tidak memiliki izin menghapus request ini.');
      }
      recordAudit(db, { entityType: 'request', entityId: requestId, entityLabel: `${existing.code} · ${existing.title}`, action: 'deleted', user, summary: 'Request dihapus.' });
      db.prepare('DELETE FROM team_requests WHERE id = ?').run(requestId);
      sendJson(res, 200, { ok: true });
      return true;
    }
  }

  return false;
}

import { recordAudit } from './audit.mjs';
import { isLeaderOrAdmin, requireAuth } from './auth.mjs';
import { config } from './config.mjs';
import { HttpError, isValidDateString, newId, nowIso, readJsonBody, sendJson, validateExternalUrl } from './utils.mjs';

function todayDateKey() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: config.defaultTimezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function listMeetings(db) {
  const today = todayDateKey();
  const meetings = db.prepare(`
    SELECT m.*, u.name AS creator_name, uu.name AS updater_name
    FROM sync_meetings m
    LEFT JOIN users u ON u.id = m.created_by
    LEFT JOIN users uu ON uu.id = m.updated_by
    ORDER BY m.meeting_date DESC, m.created_at DESC
  `).all();

  const items = db.prepare(`
    SELECT i.*, u.name AS owner_name, p.code AS project_code
    FROM sync_action_items i
    LEFT JOIN users u ON u.id = i.owner_id
    LEFT JOIN projects p ON p.id = i.project_id
    ORDER BY i.is_done ASC, COALESCE(i.due_date, '9999-12-31') ASC, i.created_at ASC
  `).all();

  const itemMap = new Map();
  for (const it of items) {
    if (!itemMap.has(it.meeting_id)) itemMap.set(it.meeting_id, []);
    itemMap.get(it.meeting_id).push({
      id: it.id,
      meetingId: it.meeting_id,
      title: it.title,
      ownerId: it.owner_id || null,
      ownerName: it.owner_name || null,
      customerName: it.customer_name || '',
      projectId: it.project_id || null,
      projectCode: it.project_code || null,
      dueDate: it.due_date || null,
      isDone: Boolean(it.is_done),
      isOverdue: Boolean(!it.is_done && it.due_date && it.due_date < today),
      createdAt: it.created_at,
    });
  }

  return meetings.map((m) => {
    const mItems = itemMap.get(m.id) || [];
    return {
      id: m.id,
      title: m.title,
      meetingDate: m.meeting_date,
      deckUrl: m.deck_url || '',
      summary: m.summary || '',
      createdBy: m.created_by,
      creatorName: m.creator_name || '',
      updatedByName: m.updater_name || m.creator_name || '',
      createdAt: m.created_at,
      items: mItems,
      openCount: mItems.filter((i) => !i.isDone).length,
      doneCount: mItems.filter((i) => i.isDone).length,
    };
  });
}

export async function handleSyncHubRoutes(db, req, res, pathname) {
  if (req.method === 'GET' && pathname === '/api/sync-meetings') {
    requireAuth(db, req);
    sendJson(res, 200, { meetings: listMeetings(db) });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/sync-meetings') {
    const { user } = requireAuth(db, req);
    const body = await readJsonBody(req);
    const title = String(body.title || '').trim();
    if (title.length < 2) throw new HttpError(400, 'Judul rapat wajib diisi.');
    const meetingDate = body.meetingDate || todayDateKey();
    if (!isValidDateString(meetingDate)) throw new HttpError(400, 'Format tanggal rapat harus YYYY-MM-DD.');
    const deckUrl = body.deckUrl ? await validateExternalUrl(body.deckUrl, { allowLoopback: false }) : '';
    const id = newId();
    const now = nowIso();
    db.prepare(`
      INSERT INTO sync_meetings (id, title, meeting_date, deck_url, summary, created_by, updated_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, title.slice(0, 160), meetingDate, deckUrl, String(body.summary || '').trim(), user.id, user.id, now, now);
    recordAudit(db, { entityType: 'sync_meeting', entityId: id, entityLabel: title.slice(0, 160), action: 'created', user, summary: `Rapat dibuat (${meetingDate}).`, now });
    sendJson(res, 201, { meeting: listMeetings(db).find((m) => m.id === id) });
    return true;
  }

  const importMatch = pathname.match(/^\/api\/sync-meetings\/([^/]+)\/import-monday$/);
  if (req.method === 'POST' && importMatch) {
    requireAuth(db, req);
    const meetingId = decodeURIComponent(importMatch[1]);
    if (!db.prepare('SELECT id FROM sync_meetings WHERE id = ?').get(meetingId)) {
      throw new HttpError(404, 'Rapat tidak ditemukan.');
    }
    const monday = db.prepare(`
      SELECT items_json FROM ai_briefings
      WHERE kind = 'monday_weekly' AND scope_key = 'team'
      ORDER BY period_key DESC, created_at DESC LIMIT 1
    `).get();
    if (!monday) {
      throw new HttpError(404, 'Belum ada Monday Take Notes AI yang dapat diimpor.');
    }
    const aiItems = JSON.parse(monday.items_json || '[]');
    const existingTitles = new Set(
      db.prepare('SELECT LOWER(title) AS t FROM sync_action_items WHERE meeting_id = ?').all(meetingId).map((r) => r.t)
    );
    const insert = db.prepare(`
      INSERT INTO sync_action_items (id, meeting_id, title, owner_id, customer_name, project_id, due_date, is_done, created_at, updated_at)
      VALUES (?, ?, ?, NULL, '', ?, NULL, 0, ?, ?)
    `);
    const now = nowIso();
    let importedCount = 0;
    for (const item of aiItems) {
      const text = String(item?.text || '').trim();
      if (!text || item.done || existingTitles.has(text.toLowerCase())) continue;
      const proj = item.projectCode
        ? db.prepare('SELECT id FROM projects WHERE code = ?').get(String(item.projectCode))
        : null;
      insert.run(newId(), meetingId, text.slice(0, 300), proj?.id || null, now, now);
      importedCount += 1;
    }
    sendJson(res, 200, { importedCount, meeting: listMeetings(db).find((m) => m.id === meetingId) });
    return true;
  }

  const itemsAddMatch = pathname.match(/^\/api\/sync-meetings\/([^/]+)\/items$/);
  if (req.method === 'POST' && itemsAddMatch) {
    requireAuth(db, req);
    const meetingId = decodeURIComponent(itemsAddMatch[1]);
    if (!db.prepare('SELECT id FROM sync_meetings WHERE id = ?').get(meetingId)) {
      throw new HttpError(404, 'Rapat tidak ditemukan.');
    }
    const body = await readJsonBody(req);
    const title = String(body.title || '').trim();
    if (title.length < 2) throw new HttpError(400, 'Isi action item wajib diisi.');
    if (!isValidDateString(body.dueDate)) throw new HttpError(400, 'Format tanggal due date harus YYYY-MM-DD.');
    const ownerId = body.ownerId && db.prepare('SELECT id FROM users WHERE id = ?').get(String(body.ownerId))
      ? String(body.ownerId) : null;
    const projectId = body.projectId && db.prepare('SELECT id FROM projects WHERE id = ?').get(String(body.projectId))
      ? String(body.projectId) : null;
    const now = nowIso();
    db.prepare(`
      INSERT INTO sync_action_items (id, meeting_id, title, owner_id, customer_name, project_id, due_date, is_done, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
    `).run(newId(), meetingId, title.slice(0, 300), ownerId, String(body.customerName || '').trim(), projectId, body.dueDate || null, now, now);
    sendJson(res, 201, { meeting: listMeetings(db).find((m) => m.id === meetingId) });
    return true;
  }

  const itemModMatch = pathname.match(/^\/api\/sync-meetings\/([^/]+)\/items\/([^/]+)$/);
  if (itemModMatch) {
    requireAuth(db, req);
    const meetingId = decodeURIComponent(itemModMatch[1]);
    const itemId = decodeURIComponent(itemModMatch[2]);
    if (req.method === 'PATCH') {
      const existing = db.prepare('SELECT * FROM sync_action_items WHERE id = ? AND meeting_id = ?').get(itemId, meetingId);
      if (!existing) throw new HttpError(404, 'Action item tidak ditemukan.');
      const body = await readJsonBody(req);
      const nextDone = body.isDone !== undefined ? (body.isDone ? 1 : 0) : existing.is_done;
      const nextTitle = body.title !== undefined ? String(body.title).trim().slice(0, 300) : existing.title;
      db.prepare('UPDATE sync_action_items SET title = ?, is_done = ?, updated_at = ? WHERE id = ?')
        .run(nextTitle, nextDone, nowIso(), itemId);
      sendJson(res, 200, { meeting: listMeetings(db).find((m) => m.id === meetingId) });
      return true;
    }
    if (req.method === 'DELETE') {
      db.prepare('DELETE FROM sync_action_items WHERE id = ? AND meeting_id = ?').run(itemId, meetingId);
      sendJson(res, 200, { meeting: listMeetings(db).find((m) => m.id === meetingId) });
      return true;
    }
  }

  const meetingMatch = pathname.match(/^\/api\/sync-meetings\/([^/]+)$/);
  if (meetingMatch) {
    const { user } = requireAuth(db, req);
    const meetingId = decodeURIComponent(meetingMatch[1]);
    const existing = db.prepare('SELECT * FROM sync_meetings WHERE id = ?').get(meetingId);
    if (!existing) throw new HttpError(404, 'Rapat tidak ditemukan.');
    if (req.method === 'DELETE') {
      if (!isLeaderOrAdmin(user) && existing.created_by !== user.id) throw new HttpError(403, 'Akses ditolak.');
      recordAudit(db, { entityType: 'sync_meeting', entityId: meetingId, entityLabel: existing.title, action: 'deleted', user, summary: 'Rapat dihapus.' });
      db.prepare('DELETE FROM sync_meetings WHERE id = ?').run(meetingId);
      sendJson(res, 200, { ok: true });
      return true;
    }
  }

  return false;
}

import { isAdmin, requireAdmin, requireAuth, requireLeaderOrAdmin } from './auth.mjs';
import { config } from './config.mjs';
import { runInTransaction } from './db.mjs';
import { HttpError, isValidDateString, newId, nowIso, readJsonBody, sendJson } from './utils.mjs';

const UNIT_STATUSES = ['ready', 'on_pov', 'booked', 'maintenance'];
const POV_STATUSES = ['active', 'won', 'lost', 'cancelled'];
const POV_LEADS = ['joint', 'disti', 'vendor'];
const POV_ENGAGEMENTS = ['high', 'waiting_customer', 'low_at_risk', 'other'];
const CRITERIA_STATUSES = ['in_progress', 'passed', 'failed', 'blocked'];

function daysUntilDate(dateStr, timezone = config.defaultTimezone) {
  if (!dateStr) return null;
  const todayStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const todayMs = new Date(`${todayStr}T00:00:00Z`).getTime();
  const targetMs = new Date(`${dateStr.slice(0, 10)}T00:00:00Z`).getTime();
  if (Number.isNaN(todayMs) || Number.isNaN(targetMs)) return null;
  return Math.round((targetMs - todayMs) / 86400000);
}

function generatePovCode(db) {
  const year = new Date().getFullYear();
  const prefix = `POV-${year}-`;
  const rows = db.prepare('SELECT code FROM povs WHERE code LIKE ?').all(`${prefix}%`);
  let maxNum = 0;
  for (const row of rows) {
    const suffix = Number(row.code.slice(prefix.length));
    if (Number.isInteger(suffix) && suffix > maxNum) maxNum = suffix;
  }
  return `${prefix}${String(maxNum + 1).padStart(3, '0')}`;
}

function recordUnitHistory(db, unitId, action, statusSnapshot, customerName, notes, actorId, now) {
  db.prepare(`
    INSERT INTO demo_unit_history (id, unit_id, action, status_snapshot, customer_name, notes, actor_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(newId(), unitId, action, statusSnapshot, customerName || '', notes || '', actorId || null, now);
}

function listDemoUnits(db) {
  const rows = db.prepare(`
    SELECT du.*,
           pr.name AS product_name,
           p.code AS project_code,
           u.name AS pic_name
    FROM demo_units du
    LEFT JOIN products pr ON pr.id = du.product_id
    LEFT JOIN projects p ON p.id = du.project_id
    LEFT JOIN users u ON u.id = du.pic_user_id
    ORDER BY du.status = 'on_pov' DESC, du.status = 'booked' DESC, du.name ASC
  `).all();

  const historyRows = db.prepare(`
    SELECT h.*, u.name AS actor_name
    FROM demo_unit_history h
    LEFT JOIN users u ON u.id = h.actor_id
    ORDER BY h.created_at DESC
  `).all();
  const historyMap = new Map();
  for (const h of historyRows) {
    if (!historyMap.has(h.unit_id)) historyMap.set(h.unit_id, []);
    const list = historyMap.get(h.unit_id);
    if (list.length < 20) {
      list.push({
        id: h.id,
        action: h.action,
        statusSnapshot: h.status_snapshot,
        customerName: h.customer_name,
        notes: h.notes,
        actorName: h.actor_name || 'System',
        createdAt: h.created_at,
      });
    }
  }

  const units = rows.map((r) => ({
    id: r.id,
    name: r.name,
    model: r.model,
    serialNumber: r.serial_number,
    productId: r.product_id || null,
    productName: r.product_name || null,
    owner: r.owner,
    status: r.status,
    projectId: r.project_id || null,
    projectCode: r.project_code || null,
    customerName: r.customer_name || '',
    picUserId: r.pic_user_id || null,
    picName: r.pic_name || null,
    location: r.location || '',
    notes: r.notes || '',
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    history: historyMap.get(r.id) || [],
  }));

  const total = units.length;
  const ready = units.filter((u) => u.status === 'ready').length;
  const onPov = units.filter((u) => u.status === 'on_pov').length;
  const booked = units.filter((u) => u.status === 'booked').length;
  const maintenance = units.filter((u) => u.status === 'maintenance').length;
  const utilizationPct = total > 0 ? Math.round(((onPov + booked) / total) * 100) : 0;
  return { units, summary: { total, ready, onPov, booked, maintenance, utilizationPct } };
}

function hydratePovs(db, rows) {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const placeholders = ids.map(() => '?').join(',');
  const criteriaRows = db.prepare(`
    SELECT * FROM pov_criteria WHERE pov_id IN (${placeholders}) ORDER BY created_at ASC
  `).all(...ids);
  const critMap = new Map();
  for (const c of criteriaRows) {
    if (!critMap.has(c.pov_id)) critMap.set(c.pov_id, []);
    critMap.get(c.pov_id).push({
      id: c.id,
      povId: c.pov_id,
      title: c.title,
      status: c.status,
      notes: c.notes || '',
      createdAt: c.created_at,
      updatedAt: c.updated_at,
    });
  }

  return rows.map((r) => {
    const criteria = critMap.get(r.id) || [];
    let modules = [];
    let docsLinks = {};
    try { modules = JSON.parse(r.modules_json || '[]'); } catch { modules = []; }
    try { docsLinks = JSON.parse(r.docs_links_json || '{}'); } catch { docsLinks = {}; }
    return {
      id: r.id,
      code: r.code,
      projectId: r.project_id || null,
      projectCode: r.project_code || null,
      productId: r.product_id || null,
      productName: r.product_name || null,
      customerName: r.customer_name,
      partnerName: r.partner_name || '',
      platform: r.platform || '',
      modules: Array.isArray(modules) ? modules : [],
      stage: r.stage,
      status: r.status,
      leadBy: r.lead_by,
      engagement: r.engagement,
      mainPicId: r.main_pic_id || null,
      mainPicName: r.main_pic_name || null,
      backupPicId: r.backup_pic_id || null,
      backupPicName: r.backup_pic_name || null,
      demoUnitId: r.demo_unit_id || null,
      demoUnitName: r.demo_unit_name || null,
      demoUnitSerial: r.demo_unit_serial || null,
      competition: r.competition || '',
      licenseExpiry: r.license_expiry || null,
      daysToExpiry: daysUntilDate(r.license_expiry),
      resultNotes: r.result_notes || '',
      architectureNotes: r.architecture_notes || '',
      docsLinks: docsLinks && typeof docsLinks === 'object' ? docsLinks : {},
      criteria,
      criteriaSummary: {
        passed: criteria.filter((c) => c.status === 'passed').length,
        total: criteria.length,
      },
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  });
}

function getPovById(db, povId) {
  const row = db.prepare(`
    SELECT pv.*,
           p.code AS project_code,
           pr.name AS product_name,
           mp.name AS main_pic_name,
           bp.name AS backup_pic_name,
           du.name AS demo_unit_name,
           du.serial_number AS demo_unit_serial
    FROM povs pv
    LEFT JOIN projects p ON p.id = pv.project_id
    LEFT JOIN products pr ON pr.id = pv.product_id
    LEFT JOIN users mp ON mp.id = pv.main_pic_id
    LEFT JOIN users bp ON bp.id = pv.backup_pic_id
    LEFT JOIN demo_units du ON du.id = pv.demo_unit_id
    WHERE pv.id = ?
  `).get(povId);
  return row ? hydratePovs(db, [row])[0] : null;
}

export function listExpiringPovs(db, withinDays = 14) {
  const rows = db.prepare(`
    SELECT pv.code, pv.customer_name, pv.stage, pv.license_expiry, u.name AS pic_name
    FROM povs pv
    LEFT JOIN users u ON u.id = pv.main_pic_id
    WHERE pv.status = 'active' AND pv.license_expiry IS NOT NULL
  `).all();
  return rows
    .map((r) => ({ ...r, daysToExpiry: daysUntilDate(r.license_expiry) }))
    .filter((r) => r.daysToExpiry !== null && r.daysToExpiry <= withinDays)
    .sort((a, b) => a.daysToExpiry - b.daysToExpiry);
}

function releaseDemoUnit(db, unitId, reason, actorId, now) {
  if (!unitId) return;
  const unit = db.prepare('SELECT id, customer_name FROM demo_units WHERE id = ?').get(unitId);
  if (!unit) return;
  db.prepare(`
    UPDATE demo_units SET status = 'ready', project_id = NULL, customer_name = '', pic_user_id = NULL, updated_at = ?
    WHERE id = ?
  `).run(now, unitId);
  recordUnitHistory(db, unitId, 'released', 'ready', unit.customer_name, reason, actorId, now);
}

function assignDemoUnit(db, unitId, pov, actorId, now) {
  if (!unitId) return;
  const unit = db.prepare('SELECT id FROM demo_units WHERE id = ?').get(unitId);
  if (!unit) return;
  db.prepare(`
    UPDATE demo_units SET status = 'on_pov', project_id = ?, customer_name = ?, pic_user_id = ?, updated_at = ?
    WHERE id = ?
  `).run(pov.project_id || null, pov.customer_name, pov.main_pic_id || null, now, unitId);
  recordUnitHistory(db, unitId, 'assigned_pov', 'on_pov', pov.customer_name, `Assigned ke ${pov.code}`, actorId, now);
}

export async function handlePovDemoRoutes(db, req, res, pathname) {
  if (req.method === 'GET' && pathname === '/api/demo-units') {
    requireAuth(db, req);
    sendJson(res, 200, listDemoUnits(db));
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/demo-units') {
    const { user } = requireAuth(db, req);
    const body = await readJsonBody(req);
    const name = String(body.name || '').trim();
    const serialNumber = String(body.serialNumber || '').trim();
    if (name.length < 2 || serialNumber.length < 2) {
      throw new HttpError(400, 'Nama unit dan Serial Number wajib diisi.');
    }
    const dup = db.prepare('SELECT id FROM demo_units WHERE LOWER(serial_number) = LOWER(?)').get(serialNumber);
    if (dup) throw new HttpError(409, 'Serial Number tersebut sudah terdaftar.');
    const status = UNIT_STATUSES.includes(body.status) ? body.status : 'ready';
    const productId = body.productId && db.prepare('SELECT id FROM products WHERE id = ?').get(String(body.productId))
      ? String(body.productId) : null;
    const projectId = body.projectId && db.prepare('SELECT id FROM projects WHERE id = ?').get(String(body.projectId))
      ? String(body.projectId) : null;
    const picUserId = body.picUserId && db.prepare('SELECT id FROM users WHERE id = ?').get(String(body.picUserId))
      ? String(body.picUserId) : null;
    const id = newId();
    const now = nowIso();
    runInTransaction(db, () => {
      db.prepare(`
        INSERT INTO demo_units (id, name, model, serial_number, product_id, owner, status, project_id, customer_name, pic_user_id, location, notes, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id, name, String(body.model || '').trim(), serialNumber, productId,
        String(body.owner || 'Virtus Pool').trim(), status, projectId,
        String(body.customerName || '').trim(), picUserId,
        String(body.location || 'Office Jakarta').trim(), String(body.notes || '').trim(), now, now
      );
      recordUnitHistory(db, id, 'created', status, body.customerName || '', 'Unit ditambahkan ke inventaris.', user.id, now);
    });
    const unit = listDemoUnits(db).units.find((u) => u.id === id);
    sendJson(res, 201, { unit });
    return true;
  }

  const unitMatch = pathname.match(/^\/api\/demo-units\/([^/]+)$/);
  if (unitMatch) {
    const { user } = requireAuth(db, req);
    const unitId = decodeURIComponent(unitMatch[1]);
    const existing = db.prepare('SELECT * FROM demo_units WHERE id = ?').get(unitId);
    if (!existing) throw new HttpError(404, 'Demo unit tidak ditemukan.');

    if (req.method === 'PATCH') {
      const body = await readJsonBody(req);
      const name = body.name !== undefined ? String(body.name).trim() : existing.name;
      const model = body.model !== undefined ? String(body.model).trim() : existing.model;
      const owner = body.owner !== undefined ? String(body.owner).trim() : existing.owner;
      const status = body.status !== undefined && UNIT_STATUSES.includes(body.status) ? body.status : existing.status;
      const customerName = body.customerName !== undefined ? String(body.customerName).trim() : existing.customer_name;
      const location = body.location !== undefined ? String(body.location).trim() : existing.location;
      const notes = body.notes !== undefined ? String(body.notes).trim() : existing.notes;
      const productId = body.productId !== undefined
        ? (body.productId && db.prepare('SELECT id FROM products WHERE id = ?').get(String(body.productId)) ? String(body.productId) : null)
        : existing.product_id;
      const projectId = body.projectId !== undefined
        ? (body.projectId && db.prepare('SELECT id FROM projects WHERE id = ?').get(String(body.projectId)) ? String(body.projectId) : null)
        : existing.project_id;
      const picUserId = body.picUserId !== undefined
        ? (body.picUserId && db.prepare('SELECT id FROM users WHERE id = ?').get(String(body.picUserId)) ? String(body.picUserId) : null)
        : existing.pic_user_id;
      const now = nowIso();
      runInTransaction(db, () => {
        db.prepare(`
          UPDATE demo_units SET name = ?, model = ?, product_id = ?, owner = ?, status = ?, project_id = ?, customer_name = ?, pic_user_id = ?, location = ?, notes = ?, updated_at = ?
          WHERE id = ?
        `).run(name, model, productId, owner, status, projectId, customerName, picUserId, location, notes, now, unitId);
        if (status !== existing.status || customerName !== existing.customer_name || location !== existing.location) {
          recordUnitHistory(db, unitId, 'updated', status, customerName, notes || `Status: ${existing.status} → ${status}`, user.id, now);
        }
      });
      sendJson(res, 200, { unit: listDemoUnits(db).units.find((u) => u.id === unitId) });
      return true;
    }

    if (req.method === 'DELETE') {
      requireLeaderOrAdmin(user);
      db.prepare('DELETE FROM demo_units WHERE id = ?').run(unitId);
      sendJson(res, 200, { ok: true });
      return true;
    }
  }

  if (req.method === 'GET' && pathname === '/api/povs') {
    requireAuth(db, req);
    const rows = db.prepare(`
      SELECT pv.*,
             p.code AS project_code,
             pr.name AS product_name,
             mp.name AS main_pic_name,
             bp.name AS backup_pic_name,
             du.name AS demo_unit_name,
             du.serial_number AS demo_unit_serial
      FROM povs pv
      LEFT JOIN projects p ON p.id = pv.project_id
      LEFT JOIN products pr ON pr.id = pv.product_id
      LEFT JOIN users mp ON mp.id = pv.main_pic_id
      LEFT JOIN users bp ON bp.id = pv.backup_pic_id
      LEFT JOIN demo_units du ON du.id = pv.demo_unit_id
      ORDER BY pv.status = 'active' DESC, COALESCE(pv.license_expiry, '9999-12-31') ASC, pv.updated_at DESC
    `).all();
    sendJson(res, 200, { povs: hydratePovs(db, rows) });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/povs') {
    const { user } = requireAuth(db, req);
    const body = await readJsonBody(req);
    const customerName = String(body.customerName || '').trim();
    if (customerName.length < 2) throw new HttpError(400, 'Nama customer wajib diisi.');
    if (!isValidDateString(body.licenseExpiry)) throw new HttpError(400, 'Format tanggal lisensi harus YYYY-MM-DD.');

    const status = POV_STATUSES.includes(body.status) ? body.status : 'active';
    const leadBy = POV_LEADS.includes(body.leadBy) ? body.leadBy : 'joint';
    const engagement = POV_ENGAGEMENTS.includes(body.engagement) ? body.engagement : 'high';
    const projectId = body.projectId && db.prepare('SELECT id FROM projects WHERE id = ?').get(String(body.projectId)) ? String(body.projectId) : null;
    const productId = body.productId && db.prepare('SELECT id FROM products WHERE id = ?').get(String(body.productId)) ? String(body.productId) : null;
    const mainPicId = body.mainPicId && db.prepare('SELECT id FROM users WHERE id = ?').get(String(body.mainPicId)) ? String(body.mainPicId) : user.id;
    const backupPicId = body.backupPicId && db.prepare('SELECT id FROM users WHERE id = ?').get(String(body.backupPicId)) ? String(body.backupPicId) : null;
    const demoUnitId = body.demoUnitId && db.prepare('SELECT id FROM demo_units WHERE id = ?').get(String(body.demoUnitId)) ? String(body.demoUnitId) : null;
    const modules = Array.isArray(body.modules) ? body.modules.map((m) => String(m).trim()).filter(Boolean) : [];

    const id = newId();
    const code = generatePovCode(db);
    const now = nowIso();
    runInTransaction(db, () => {
      db.prepare(`
        INSERT INTO povs (
          id, code, project_id, product_id, customer_name, partner_name, platform, modules_json,
          stage, status, lead_by, engagement, main_pic_id, backup_pic_id, demo_unit_id,
          competition, license_expiry, result_notes, architecture_notes, docs_links_json, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id, code, projectId, productId, customerName, String(body.partnerName || '').trim(),
        String(body.platform || '').trim(), JSON.stringify(modules),
        String(body.stage || 'pre_pov').trim(), status, leadBy, engagement,
        mainPicId, backupPicId, demoUnitId, String(body.competition || '').trim(),
        body.licenseExpiry || null, String(body.resultNotes || '').trim(),
        String(body.architectureNotes || '').trim(), JSON.stringify(body.docsLinks || {}),
        user.id, now, now
      );
      if (Array.isArray(body.criteria)) {
        const ins = db.prepare('INSERT INTO pov_criteria (id, pov_id, title, status, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
        for (const c of body.criteria) {
          const title = typeof c === 'string' ? c.trim() : String(c?.title || '').trim();
          if (title) ins.run(newId(), id, title.slice(0, 200), 'in_progress', '', now, now);
        }
      }
      if (demoUnitId && status === 'active') {
        assignDemoUnit(db, demoUnitId, { code, project_id: projectId, customer_name: customerName, main_pic_id: mainPicId }, user.id, now);
      }
    });
    sendJson(res, 201, { pov: getPovById(db, id) });
    return true;
  }

  const povMatch = pathname.match(/^\/api\/povs\/([^/]+)$/);
  if (povMatch) {
    const { user } = requireAuth(db, req);
    const povId = decodeURIComponent(povMatch[1]);
    const existing = db.prepare('SELECT * FROM povs WHERE id = ?').get(povId);
    if (!existing) throw new HttpError(404, 'PoV tidak ditemukan.');

    if (req.method === 'PATCH') {
      const body = await readJsonBody(req);
      if (body.licenseExpiry !== undefined && !isValidDateString(body.licenseExpiry)) {
        throw new HttpError(400, 'Format tanggal lisensi harus YYYY-MM-DD.');
      }
      const nextStatus = body.status !== undefined && POV_STATUSES.includes(body.status) ? body.status : existing.status;
      const nextDemoUnitId = body.demoUnitId !== undefined
        ? (body.demoUnitId && db.prepare('SELECT id FROM demo_units WHERE id = ?').get(String(body.demoUnitId)) ? String(body.demoUnitId) : null)
        : existing.demo_unit_id;
      const nextCustomer = body.customerName !== undefined ? String(body.customerName).trim() : existing.customer_name;
      const nextProjectId = body.projectId !== undefined
        ? (body.projectId && db.prepare('SELECT id FROM projects WHERE id = ?').get(String(body.projectId)) ? String(body.projectId) : null)
        : existing.project_id;
      const nextMainPic = body.mainPicId !== undefined
        ? (body.mainPicId && db.prepare('SELECT id FROM users WHERE id = ?').get(String(body.mainPicId)) ? String(body.mainPicId) : null)
        : existing.main_pic_id;
      const nextProductId = body.productId !== undefined
        ? (body.productId && db.prepare('SELECT id FROM products WHERE id = ?').get(String(body.productId)) ? String(body.productId) : null)
        : existing.product_id;
      const nextBackupPic = body.backupPicId !== undefined
        ? (body.backupPicId && db.prepare('SELECT id FROM users WHERE id = ?').get(String(body.backupPicId)) ? String(body.backupPicId) : null)
        : existing.backup_pic_id;
      const now = nowIso();

      runInTransaction(db, () => {
        db.prepare(`
          UPDATE povs SET
            project_id = ?, product_id = ?, customer_name = ?, partner_name = ?, platform = ?,
            modules_json = ?, stage = ?, status = ?, lead_by = ?, engagement = ?,
            main_pic_id = ?, backup_pic_id = ?, demo_unit_id = ?, competition = ?,
            license_expiry = ?, result_notes = ?, architecture_notes = ?, docs_links_json = ?, updated_at = ?
          WHERE id = ?
        `).run(
          nextProjectId,
          nextProductId,
          nextCustomer,
          body.partnerName !== undefined ? String(body.partnerName).trim() : existing.partner_name,
          body.platform !== undefined ? String(body.platform).trim() : existing.platform,
          body.modules !== undefined ? JSON.stringify(Array.isArray(body.modules) ? body.modules : []) : existing.modules_json,
          body.stage !== undefined ? String(body.stage).trim() : existing.stage,
          nextStatus,
          body.leadBy !== undefined && POV_LEADS.includes(body.leadBy) ? body.leadBy : existing.lead_by,
          body.engagement !== undefined && POV_ENGAGEMENTS.includes(body.engagement) ? body.engagement : existing.engagement,
          nextMainPic,
          nextBackupPic,
          nextDemoUnitId,
          body.competition !== undefined ? String(body.competition).trim() : existing.competition,
          body.licenseExpiry !== undefined ? (body.licenseExpiry || null) : existing.license_expiry,
          body.resultNotes !== undefined ? String(body.resultNotes).trim() : existing.result_notes,
          body.architectureNotes !== undefined ? String(body.architectureNotes).trim() : existing.architecture_notes,
          body.docsLinks !== undefined ? JSON.stringify(body.docsLinks || {}) : existing.docs_links_json,
          now,
          povId
        );

        if (existing.demo_unit_id && existing.demo_unit_id !== nextDemoUnitId) {
          releaseDemoUnit(db, existing.demo_unit_id, `Dilepas dari ${existing.code}`, user.id, now);
        }
        if (nextStatus !== 'active' && nextDemoUnitId) {
          releaseDemoUnit(db, nextDemoUnitId, `PoV ${existing.code} selesai (${nextStatus})`, user.id, now);
        } else if (nextStatus === 'active' && nextDemoUnitId && nextDemoUnitId !== existing.demo_unit_id) {
          assignDemoUnit(db, nextDemoUnitId, { code: existing.code, project_id: nextProjectId, customer_name: nextCustomer, main_pic_id: nextMainPic }, user.id, now);
        }
      });

      sendJson(res, 200, { pov: getPovById(db, povId) });
      return true;
    }

    if (req.method === 'DELETE') {
      requireAdmin(user);
      const now = nowIso();
      runInTransaction(db, () => {
        if (existing.demo_unit_id) {
          releaseDemoUnit(db, existing.demo_unit_id, `PoV ${existing.code} dihapus`, user.id, now);
        }
        db.prepare('DELETE FROM povs WHERE id = ?').run(povId);
      });
      sendJson(res, 200, { ok: true });
      return true;
    }
  }

  const critAddMatch = pathname.match(/^\/api\/povs\/([^/]+)\/criteria$/);
  if (req.method === 'POST' && critAddMatch) {
    requireAuth(db, req);
    const povId = decodeURIComponent(critAddMatch[1]);
    if (!db.prepare('SELECT id FROM povs WHERE id = ?').get(povId)) throw new HttpError(404, 'PoV tidak ditemukan.');
    const body = await readJsonBody(req);
    const title = String(body.title || '').trim();
    if (title.length < 2) throw new HttpError(400, 'Kriteria sukses wajib diisi.');
    const now = nowIso();
    db.prepare('INSERT INTO pov_criteria (id, pov_id, title, status, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(newId(), povId, title.slice(0, 200), CRITERIA_STATUSES.includes(body.status) ? body.status : 'in_progress', String(body.notes || '').trim(), now, now);
    sendJson(res, 201, { pov: getPovById(db, povId) });
    return true;
  }

  const critModMatch = pathname.match(/^\/api\/povs\/([^/]+)\/criteria\/([^/]+)$/);
  if (critModMatch) {
    requireAuth(db, req);
    const povId = decodeURIComponent(critModMatch[1]);
    const cid = decodeURIComponent(critModMatch[2]);
    if (req.method === 'PATCH') {
      const existing = db.prepare('SELECT * FROM pov_criteria WHERE id = ? AND pov_id = ?').get(cid, povId);
      if (!existing) throw new HttpError(404, 'Kriteria tidak ditemukan.');
      const body = await readJsonBody(req);
      const nextStatus = body.status && CRITERIA_STATUSES.includes(body.status) ? body.status : existing.status;
      const nextTitle = body.title !== undefined ? String(body.title).trim() : existing.title;
      const nextNotes = body.notes !== undefined ? String(body.notes).trim() : existing.notes;
      db.prepare('UPDATE pov_criteria SET title = ?, status = ?, notes = ?, updated_at = ? WHERE id = ?')
        .run(nextTitle, nextStatus, nextNotes, nowIso(), cid);
      sendJson(res, 200, { pov: getPovById(db, povId) });
      return true;
    }
    if (req.method === 'DELETE') {
      db.prepare('DELETE FROM pov_criteria WHERE id = ? AND pov_id = ?').run(cid, povId);
      sendJson(res, 200, { pov: getPovById(db, povId) });
      return true;
    }
  }

  const povLogMatch = pathname.match(/^\/api\/povs\/([^/]+)\/log$/);
  if (req.method === 'POST' && povLogMatch) {
    const { user } = requireAuth(db, req);
    const povId = decodeURIComponent(povLogMatch[1]);
    const pov = db.prepare('SELECT * FROM povs WHERE id = ?').get(povId);
    if (!pov) throw new HttpError(404, 'PoV tidak ditemukan.');
    const body = await readJsonBody(req);
    const note = String(body.note || '').trim();
    if (note.length < 2) throw new HttpError(400, 'Catatan update PoV wajib diisi.');
    const nextAction = String(body.nextAction || '').trim();
    const now = nowIso();
    runInTransaction(db, () => {
      db.prepare('UPDATE povs SET result_notes = ?, updated_at = ? WHERE id = ?').run(note, now, povId);
      if (pov.project_id) {
        const proj = db.prepare('SELECT phase, status, progress, next_action FROM projects WHERE id = ?').get(pov.project_id);
        if (proj) {
          db.prepare('UPDATE projects SET next_action = ?, last_activity_at = ?, updated_at = ? WHERE id = ?')
            .run(nextAction || proj.next_action, now, now, pov.project_id);
          db.prepare(`
            INSERT INTO project_updates (id, project_id, user_id, note, is_blocker, phase_snapshot, status_snapshot, progress_snapshot, created_at)
            VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?)
          `).run(newId(), pov.project_id, user.id, `[${pov.code}] ${note}`, proj.phase, proj.status, proj.progress, now);
        }
      }
    });
    sendJson(res, 200, { pov: getPovById(db, povId), syncedToProject: Boolean(pov.project_id) });
    return true;
  }

  return false;
}

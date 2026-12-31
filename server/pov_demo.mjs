import { diffFields, recordAudit } from './audit.mjs';
import { isAdmin, isLeaderOrAdmin, requireAdmin, requireAuth, requireLeaderOrAdmin } from './auth.mjs';
import { config } from './config.mjs';
import { runInTransaction } from './db.mjs';
import { decryptPii, encryptPii } from './pqc.mjs';
import { HttpError, isValidDateString, newId, nowIso, readJsonBody, sendJson } from './utils.mjs';
import { notifyLeaderBackupApproval, notifyRequesterBackupDecision } from './whatsapp.mjs';

function decPovCustomer(row) {
  return row?.customer_name ? decryptPii(row.customer_name, `povs:customer:${row.id}`) : '';
}

function decPovPartner(row) {
  return row?.partner_name ? decryptPii(row.partner_name, `povs:partner:${row.id}`) : '';
}

const POV_STAGE_LABEL_MAP = {
  pre_pov: 'Pre-PoV',
  deployment: 'Deployment Unit',
  data_feed: 'Data Feed Validation',
  w1_workshop: 'W1 Workshop',
  w2_workshop: 'W2 Workshop',
  wrap_up: 'Wrap Up',
};

const UNIT_STATUSES = ['ready', 'on_pov', 'booked', 'maintenance'];
const POV_STATUSES = ['active', 'won', 'lost', 'cancelled'];
const POV_LEADS = ['joint', 'disti', 'vendor'];
const POV_ENGAGEMENTS = ['high', 'waiting_customer', 'low_at_risk', 'other'];
const CRITERIA_STATUSES = ['in_progress', 'passed', 'failed', 'blocked'];
const VAULT_TYPES = ['credential', 'license', 'ssh_cli', 'console_url', 'other'];
const ACCESSORY_CATEGORIES = ['sfp', 'fiber_cable', 'copper_cable', 'tap_splitter', 'power_adapter', 'console_cable', 'other'];

function canAccessPovVault(user, povRow, approvedBackupIds = null) {
  if (!user || !povRow) return false;
  if (isLeaderOrAdmin(user)) return true;
  if (povRow.main_pic_id && povRow.main_pic_id === user.id) return true;
  if (povRow.backup_pic_id && povRow.backup_pic_id === user.id) return true;
  if (approvedBackupIds && approvedBackupIds.has(user.id)) return true;
  return false;
}

function canAccessPovVaultDb(db, user, povRow) {
  if (canAccessPovVault(user, povRow)) return true;
  if (!user || !povRow) return false;
  const hit = db.prepare(`
    SELECT 1 FROM pov_backup_pics WHERE pov_id = ? AND user_id = ? AND approval_status = 'approved'
  `).get(povRow.id, user.id);
  return Boolean(hit);
}

function syncPrimaryBackupColumn(db, povId) {
  const first = db.prepare(`
    SELECT user_id FROM pov_backup_pics
    WHERE pov_id = ? AND approval_status = 'approved'
    ORDER BY created_at ASC LIMIT 1
  `).get(povId);
  db.prepare('UPDATE povs SET backup_pic_id = ? WHERE id = ?').run(first ? first.user_id : null, povId);
}

function listPovVaultEntries(db, povId) {
  const rows = db.prepare(`
    SELECT v.*, uc.name AS created_by_name, uu.name AS updated_by_name
    FROM pov_vault_entries v
    LEFT JOIN users uc ON uc.id = v.created_by
    LEFT JOIN users uu ON uu.id = v.updated_by
    WHERE v.pov_id = ?
    ORDER BY v.created_at ASC
  `).all(povId);
  return rows.map((r) => ({
    id: r.id,
    povId: r.pov_id,
    entryType: r.entry_type,
    label: r.label,
    hostUrl: r.host_url || '',
    username: r.username ? decryptPii(r.username, `pov_vault:user:${r.id}`) : '',
    secretValue: r.secret_value ? decryptPii(r.secret_value, `pov_vault:secret:${r.id}`) : '',
    notes: r.notes ? decryptPii(r.notes, `pov_vault:notes:${r.id}`) : '',
    createdByName: r.created_by_name || '',
    updatedByName: r.updated_by_name || r.created_by_name || '',
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

function getAccessoryLoanedQty(db, accessoryId, excludePovId = null) {
  const row = excludePovId
    ? db.prepare(`
        SELECT COALESCE(SUM(pa.qty), 0) AS total
        FROM pov_accessories pa
        JOIN povs pv ON pv.id = pa.pov_id
        WHERE pa.accessory_id = ? AND pv.status = 'active' AND pa.pov_id != ?
      `).get(accessoryId, excludePovId)
    : db.prepare(`
        SELECT COALESCE(SUM(pa.qty), 0) AS total
        FROM pov_accessories pa
        JOIN povs pv ON pv.id = pa.pov_id
        WHERE pa.accessory_id = ? AND pv.status = 'active'
      `).get(accessoryId);
  return Number(row?.total || 0);
}

function listAccessories(db) {
  const rows = db.prepare(`
    SELECT a.*, uc.name AS created_by_name, uu.name AS updated_by_name
    FROM inventory_accessories a
    LEFT JOIN users uc ON uc.id = a.created_by
    LEFT JOIN users uu ON uu.id = a.updated_by
    ORDER BY a.category ASC, a.name ASC
  `).all();

  const loanRows = db.prepare(`
    SELECT pa.id AS link_id, pa.accessory_id, pa.pov_id, pa.qty, pa.notes,
           pv.code AS pov_code, pv.customer_name
    FROM pov_accessories pa
    JOIN povs pv ON pv.id = pa.pov_id
    WHERE pv.status = 'active'
    ORDER BY pv.code ASC
  `).all();

  const loansMap = new Map();
  for (const l of loanRows) {
    if (!loansMap.has(l.accessory_id)) loansMap.set(l.accessory_id, []);
    loansMap.get(l.accessory_id).push({
      linkId: l.link_id,
      povId: l.pov_id,
      povCode: l.pov_code,
      customerName: decPovCustomer({ id: l.pov_id, customer_name: l.customer_name }),
      qty: Number(l.qty),
      notes: l.notes || '',
    });
  }

  const accessories = rows.map((r) => {
    const activeLoans = loansMap.get(r.id) || [];
    const totalQty = Number(r.total_qty);
    const loanedQty = activeLoans.reduce((sum, l) => sum + l.qty, 0);
    return {
      id: r.id,
      name: r.name,
      category: r.category,
      spec: r.spec || '',
      serialOrAsset: r.serial_or_asset || '',
      totalQty,
      loanedQty,
      availableQty: Math.max(0, totalQty - loanedQty),
      location: r.location || '',
      notes: r.notes || '',
      activeLoans,
      createdByName: r.created_by_name || '',
      updatedByName: r.updated_by_name || r.created_by_name || '',
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  });

  const totalQty = accessories.reduce((s, a) => s + a.totalQty, 0);
  const loanedQty = accessories.reduce((s, a) => s + a.loanedQty, 0);
  return {
    accessories,
    summary: {
      totalTypes: accessories.length,
      totalQty,
      loanedQty,
      availableQty: Math.max(0, totalQty - loanedQty),
    },
  };
}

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
           u.name AS pic_name,
           uc.name AS created_by_name,
           uu.name AS updated_by_name
    FROM demo_units du
    LEFT JOIN products pr ON pr.id = du.product_id
    LEFT JOIN projects p ON p.id = du.project_id
    LEFT JOIN users u ON u.id = du.pic_user_id
    LEFT JOIN users uc ON uc.id = du.created_by
    LEFT JOIN users uu ON uu.id = du.updated_by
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
    createdByName: r.created_by_name || '',
    updatedByName: r.updated_by_name || r.created_by_name || '',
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

function hydratePovs(db, rows, user = null) {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const placeholders = ids.map(() => '?').join(',');
  const criteriaRows = db.prepare(`
    SELECT * FROM pov_criteria WHERE pov_id IN (${placeholders}) ORDER BY created_at ASC
  `).all(...ids);
  const logRows = db.prepare(`
    SELECT l.*, u.name AS user_name
    FROM pov_logs l
    LEFT JOIN users u ON u.id = l.user_id
    WHERE l.pov_id IN (${placeholders})
    ORDER BY l.created_at DESC
  `).all(...ids);
  const vaultCounts = db.prepare(`
    SELECT pov_id, COUNT(*) AS c FROM pov_vault_entries WHERE pov_id IN (${placeholders}) GROUP BY pov_id
  `).all(...ids);
  const vaultCountMap = new Map(vaultCounts.map((v) => [v.pov_id, Number(v.c)]));
  const accRows = db.prepare(`
    SELECT pa.id, pa.pov_id, pa.accessory_id, pa.qty, pa.notes,
           a.name, a.category, a.spec, a.serial_or_asset
    FROM pov_accessories pa
    JOIN inventory_accessories a ON a.id = pa.accessory_id
    WHERE pa.pov_id IN (${placeholders})
    ORDER BY a.category ASC, a.name ASC
  `).all(...ids);
  const accMap = new Map();
  for (const a of accRows) {
    if (!accMap.has(a.pov_id)) accMap.set(a.pov_id, []);
    accMap.get(a.pov_id).push({
      id: a.id,
      accessoryId: a.accessory_id,
      name: a.name,
      category: a.category,
      spec: a.spec || '',
      serialOrAsset: a.serial_or_asset || '',
      qty: Number(a.qty),
      notes: a.notes || '',
    });
  }
  const backupRows = db.prepare(`
    SELECT pb.*, u.name AS user_name, rq.name AS requested_by_name, ap.name AS approved_by_name
    FROM pov_backup_pics pb
    JOIN users u ON u.id = pb.user_id
    LEFT JOIN users rq ON rq.id = pb.requested_by
    LEFT JOIN users ap ON ap.id = pb.approved_by
    WHERE pb.pov_id IN (${placeholders})
    ORDER BY pb.created_at ASC
  `).all(...ids);
  const backupMap = new Map();
  const pendingBackupMap = new Map();
  const approvedBackupIdMap = new Map();
  for (const b of backupRows) {
    const entry = {
      userId: b.user_id,
      name: b.user_name,
      approvalStatus: b.approval_status,
      requestedBy: b.requested_by || null,
      requestedByName: b.requested_by_name || '',
      approvedByName: b.approved_by_name || '',
      approvalNote: b.approval_note || '',
      createdAt: b.created_at,
    };
    if (b.approval_status === 'pending') {
      if (!pendingBackupMap.has(b.pov_id)) pendingBackupMap.set(b.pov_id, []);
      pendingBackupMap.get(b.pov_id).push(entry);
    } else {
      if (!backupMap.has(b.pov_id)) backupMap.set(b.pov_id, []);
      backupMap.get(b.pov_id).push(entry);
      if (!approvedBackupIdMap.has(b.pov_id)) approvedBackupIdMap.set(b.pov_id, new Set());
      approvedBackupIdMap.get(b.pov_id).add(b.user_id);
    }
  }
  const logMap = new Map();
  for (const l of logRows) {
    if (!logMap.has(l.pov_id)) logMap.set(l.pov_id, []);
    logMap.get(l.pov_id).push({
      id: l.id,
      povId: l.pov_id,
      authorName: l.author_name || l.user_name || 'System',
      stageLabel: l.stage_label || '',
      note: l.note,
      nextAction: l.next_action || '',
      createdAt: l.created_at,
    });
  }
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
      const backupPics = backupMap.get(r.id) || [];
      const primaryBackup = backupPics[0] || null;
      return {
        id: r.id,
        code: r.code,
        projectId: r.project_id || null,
        projectCode: r.project_code || null,
        productId: r.product_id || null,
        productName: r.product_name || null,
        customerName: decPovCustomer(r),
        partnerName: decPovPartner(r),
        platform: r.platform || '',
        modules: Array.isArray(modules) ? modules : [],
        stage: r.stage,
        customStage: r.custom_stage || '',
        status: r.status,
        leadBy: r.lead_by,
        engagement: r.engagement,
        mainPicId: r.main_pic_id || null,
        mainPicName: r.main_pic_name || null,
        backupPicId: primaryBackup ? primaryBackup.userId : (r.backup_pic_id || null),
        backupPicName: primaryBackup ? primaryBackup.name : (r.backup_pic_name || null),
        backupPics,
        pendingBackupPics: pendingBackupMap.get(r.id) || [],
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
        logs: logMap.get(r.id) || [],
        vaultCount: vaultCountMap.get(r.id) || 0,
        canAccessVault: canAccessPovVault(user, r, approvedBackupIdMap.get(r.id)),
        accessories: accMap.get(r.id) || [],
        createdByName: r.created_by_name || '',
        updatedByName: r.updated_by_name || r.created_by_name || '',
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      };
  });
}

function getPovById(db, povId, user = null) {
  const row = db.prepare(`
    SELECT pv.*,
           p.code AS project_code,
           pr.name AS product_name,
           mp.name AS main_pic_name,
           bp.name AS backup_pic_name,
           du.name AS demo_unit_name,
           du.serial_number AS demo_unit_serial,
           uc.name AS created_by_name,
           uu.name AS updated_by_name
    FROM povs pv
    LEFT JOIN projects p ON p.id = pv.project_id
    LEFT JOIN products pr ON pr.id = pv.product_id
    LEFT JOIN users mp ON mp.id = pv.main_pic_id
    LEFT JOIN users bp ON bp.id = pv.backup_pic_id
    LEFT JOIN demo_units du ON du.id = pv.demo_unit_id
    LEFT JOIN users uc ON uc.id = pv.created_by
    LEFT JOIN users uu ON uu.id = pv.updated_by
    WHERE pv.id = ?
  `).get(povId);
  return row ? hydratePovs(db, [row], user)[0] : null;
}

export function listExpiringPovs(db, withinDays = 14) {
  const rows = db.prepare(`
    SELECT pv.id, pv.code, pv.customer_name, pv.stage, pv.license_expiry, u.name AS pic_name
    FROM povs pv
    LEFT JOIN users u ON u.id = pv.main_pic_id
    WHERE pv.status = 'active' AND pv.license_expiry IS NOT NULL
  `).all();
  return rows
    .map((r) => ({ ...r, customer_name: decPovCustomer(r), daysToExpiry: daysUntilDate(r.license_expiry) }))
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
        INSERT INTO demo_units (id, name, model, serial_number, product_id, owner, status, project_id, customer_name, pic_user_id, location, notes, created_by, updated_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id, name, String(body.model || '').trim(), serialNumber, productId,
        String(body.owner || 'Virtus Pool').trim(), status, projectId,
        String(body.customerName || '').trim(), picUserId,
        String(body.location || 'Office Jakarta').trim(), String(body.notes || '').trim(), user.id, user.id, now, now
      );
      recordUnitHistory(db, id, 'created', status, body.customerName || '', 'Unit ditambahkan ke inventaris.', user.id, now);
      recordAudit(db, { entityType: 'demo_unit', entityId: id, entityLabel: `${name} (${serialNumber})`, action: 'created', user, summary: `Demo unit ditambahkan (${status}).`, now });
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
          UPDATE demo_units SET name = ?, model = ?, product_id = ?, owner = ?, status = ?, project_id = ?, customer_name = ?, pic_user_id = ?, location = ?, notes = ?, updated_by = ?, updated_at = ?
          WHERE id = ?
        `).run(name, model, productId, owner, status, projectId, customerName, picUserId, location, notes, user.id, now, unitId);
        if (status !== existing.status || customerName !== existing.customer_name || location !== existing.location) {
          recordUnitHistory(db, unitId, 'updated', status, customerName, notes || `Status: ${existing.status} → ${status}`, user.id, now);
        }
        recordAudit(db, {
          entityType: 'demo_unit',
          entityId: unitId,
          entityLabel: `${name} (${existing.serial_number})`,
          action: 'updated',
          user,
          changes: diffFields(existing, { name, model, owner, status, customer_name: customerName, location, notes }, [
            { key: 'name', label: 'Nama Unit' },
            { key: 'status', label: 'Status' },
            { key: 'customer_name', label: 'Customer' },
            { key: 'location', label: 'Lokasi' },
            { key: 'notes', label: 'Catatan' },
          ]),
          now,
        });
      });
      sendJson(res, 200, { unit: listDemoUnits(db).units.find((u) => u.id === unitId) });
      return true;
    }

    if (req.method === 'DELETE') {
      requireLeaderOrAdmin(user);
      recordAudit(db, { entityType: 'demo_unit', entityId: unitId, entityLabel: `${existing.name} (${existing.serial_number})`, action: 'deleted', user, summary: 'Demo unit dihapus.' });
      db.prepare('DELETE FROM demo_units WHERE id = ?').run(unitId);
      sendJson(res, 200, { ok: true });
      return true;
    }
  }

  if (req.method === 'GET' && pathname === '/api/accessories') {
    requireAuth(db, req);
    sendJson(res, 200, listAccessories(db));
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/accessories') {
    const { user } = requireAuth(db, req);
    const body = await readJsonBody(req);
    const name = String(body.name || '').trim();
    if (name.length < 2) throw new HttpError(400, 'Nama aksesoris wajib diisi.');
    const category = ACCESSORY_CATEGORIES.includes(body.category) ? body.category : 'other';
    const totalQty = Number.parseInt(String(body.totalQty ?? '1'), 10);
    if (!Number.isInteger(totalQty) || totalQty < 0) {
      throw new HttpError(400, 'Total stok harus berupa angka bulat >= 0.');
    }
    const id = newId();
    const now = nowIso();
    db.prepare(`
      INSERT INTO inventory_accessories (id, name, category, spec, serial_or_asset, total_qty, location, notes, created_by, updated_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id, name.slice(0, 140), category,
      String(body.spec || '').trim().slice(0, 200),
      String(body.serialOrAsset || '').trim().slice(0, 120),
      totalQty,
      String(body.location || 'Office Jakarta').trim().slice(0, 120),
      String(body.notes || '').trim().slice(0, 1000),
      user.id, user.id, now, now
    );
    recordAudit(db, { entityType: 'accessory', entityId: id, entityLabel: name, action: 'created', user, summary: `Aksesoris ditambahkan (${category}, stok ${totalQty}).`, now });
    const accessory = listAccessories(db).accessories.find((a) => a.id === id);
    sendJson(res, 201, { accessory });
    return true;
  }

  const accMatch = pathname.match(/^\/api\/accessories\/([^/]+)$/);
  if (accMatch) {
    const { user } = requireAuth(db, req);
    const accId = decodeURIComponent(accMatch[1]);
    const existing = db.prepare('SELECT * FROM inventory_accessories WHERE id = ?').get(accId);
    if (!existing) throw new HttpError(404, 'Aksesoris tidak ditemukan.');

    if (req.method === 'PATCH') {
      const body = await readJsonBody(req);
      const name = body.name !== undefined ? String(body.name).trim() : existing.name;
      if (name.length < 2) throw new HttpError(400, 'Nama aksesoris wajib diisi.');
      const category = body.category !== undefined && ACCESSORY_CATEGORIES.includes(body.category) ? body.category : existing.category;
      const loanedQty = getAccessoryLoanedQty(db, accId);
      const totalQty = body.totalQty !== undefined ? Number.parseInt(String(body.totalQty), 10) : Number(existing.total_qty);
      if (!Number.isInteger(totalQty) || totalQty < 0) {
        throw new HttpError(400, 'Total stok harus berupa angka bulat >= 0.');
      }
      if (totalQty < loanedQty) {
        throw new HttpError(400, `Total stok tidak boleh kurang dari jumlah yang sedang dipinjam di PoV aktif (${loanedQty}).`);
      }
      const spec = body.spec !== undefined ? String(body.spec).trim().slice(0, 200) : existing.spec;
      const serialOrAsset = body.serialOrAsset !== undefined ? String(body.serialOrAsset).trim().slice(0, 120) : existing.serial_or_asset;
      const location = body.location !== undefined ? String(body.location).trim().slice(0, 120) : existing.location;
      const notes = body.notes !== undefined ? String(body.notes).trim().slice(0, 1000) : existing.notes;
      const now = nowIso();
      db.prepare(`
        UPDATE inventory_accessories
        SET name = ?, category = ?, spec = ?, serial_or_asset = ?, total_qty = ?, location = ?, notes = ?, updated_by = ?, updated_at = ?
        WHERE id = ?
      `).run(name, category, spec, serialOrAsset, totalQty, location, notes, user.id, now, accId);
      recordAudit(db, {
        entityType: 'accessory',
        entityId: accId,
        entityLabel: name,
        action: 'updated',
        user,
        changes: diffFields(existing, { name, category, spec, total_qty: totalQty, location, notes }, [
          { key: 'name', label: 'Nama' },
          { key: 'category', label: 'Kategori' },
          { key: 'total_qty', label: 'Total Stok' },
          { key: 'location', label: 'Lokasi' },
        ]),
        now,
      });
      const accessory = listAccessories(db).accessories.find((a) => a.id === accId);
      sendJson(res, 200, { accessory });
      return true;
    }

    if (req.method === 'DELETE') {
      requireLeaderOrAdmin(user);
      const loanedQty = getAccessoryLoanedQty(db, accId);
      if (loanedQty > 0) {
        throw new HttpError(409, `Aksesoris masih dipinjam pada PoV aktif (${loanedQty} unit). Lepas atau tutup PoV terkait terlebih dahulu.`);
      }
      runInTransaction(db, () => {
        db.prepare('DELETE FROM pov_accessories WHERE accessory_id = ?').run(accId);
        db.prepare('DELETE FROM inventory_accessories WHERE id = ?').run(accId);
        recordAudit(db, { entityType: 'accessory', entityId: accId, entityLabel: existing.name, action: 'deleted', user, summary: 'Aksesoris dihapus dari inventaris.' });
      });
      sendJson(res, 200, { ok: true });
      return true;
    }
  }

  if (req.method === 'GET' && pathname === '/api/povs') {
    const { user } = requireAuth(db, req);
    const rows = db.prepare(`
      SELECT pv.*,
             p.code AS project_code,
             pr.name AS product_name,
             mp.name AS main_pic_name,
             bp.name AS backup_pic_name,
             du.name AS demo_unit_name,
             du.serial_number AS demo_unit_serial,
             uc.name AS created_by_name,
             uu.name AS updated_by_name
      FROM povs pv
      LEFT JOIN projects p ON p.id = pv.project_id
      LEFT JOIN products pr ON pr.id = pv.product_id
      LEFT JOIN users mp ON mp.id = pv.main_pic_id
      LEFT JOIN users bp ON bp.id = pv.backup_pic_id
      LEFT JOIN demo_units du ON du.id = pv.demo_unit_id
      LEFT JOIN users uc ON uc.id = pv.created_by
      LEFT JOIN users uu ON uu.id = pv.updated_by
      ORDER BY pv.status = 'active' DESC, COALESCE(pv.license_expiry, '9999-12-31') ASC, pv.updated_at DESC
    `).all();
    sendJson(res, 200, { povs: hydratePovs(db, rows, user) });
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

    const customStage = String(body.customStage || '').trim().slice(0, 80);
    const id = newId();
    const code = generatePovCode(db);
    const now = nowIso();
    const encCustomer = encryptPii(customerName, `povs:customer:${id}`);
    const encPartner = body.partnerName ? encryptPii(String(body.partnerName).trim(), `povs:partner:${id}`) : '';
    runInTransaction(db, () => {
      db.prepare(`
        INSERT INTO povs (
          id, code, project_id, product_id, customer_name, partner_name, platform, modules_json,
          stage, custom_stage, status, lead_by, engagement, main_pic_id, backup_pic_id, demo_unit_id,
          competition, license_expiry, result_notes, architecture_notes, docs_links_json, created_by, updated_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id, code, projectId, productId, encCustomer, encPartner,
        String(body.platform || '').trim(), JSON.stringify(modules),
        String(body.stage || 'pre_pov').trim(), customStage, status, leadBy, engagement,
        mainPicId, backupPicId, demoUnitId, String(body.competition || '').trim(),
        body.licenseExpiry || null, String(body.resultNotes || '').trim(),
        String(body.architectureNotes || '').trim(), JSON.stringify(body.docsLinks || {}),
        user.id, user.id, now, now
      );
      if (Array.isArray(body.criteria)) {
        const ins = db.prepare('INSERT INTO pov_criteria (id, pov_id, title, status, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
        for (const c of body.criteria) {
          const title = typeof c === 'string' ? c.trim() : String(c?.title || '').trim();
          if (title) ins.run(newId(), id, title.slice(0, 200), 'in_progress', '', now, now);
        }
      }
      if (Array.isArray(body.accessories) && body.accessories.length > 0) {
        const insAcc = db.prepare(`
          INSERT INTO pov_accessories (id, pov_id, accessory_id, qty, notes, assigned_by, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(pov_id, accessory_id) DO UPDATE SET qty = excluded.qty, notes = excluded.notes, updated_at = excluded.updated_at
        `);
        for (const item of body.accessories) {
          const accId = String(item?.accessoryId || '').trim();
          const qty = Number.parseInt(String(item?.qty ?? '1'), 10);
          if (!accId || !Number.isInteger(qty) || qty < 1) continue;
          const acc = db.prepare('SELECT id, name, total_qty FROM inventory_accessories WHERE id = ?').get(accId);
          if (!acc) throw new HttpError(400, 'Aksesoris yang dipilih tidak ditemukan.');
          if (status === 'active') {
            const avail = Math.max(0, Number(acc.total_qty) - getAccessoryLoanedQty(db, accId, id));
            if (qty > avail) {
              throw new HttpError(400, `Stok ${acc.name} tidak mencukupi (tersedia ${avail}).`);
            }
          }
          insAcc.run(newId(), id, accId, qty, String(item?.notes || '').trim().slice(0, 240), user.id, now, now);
        }
      }
      if (backupPicId && backupPicId !== mainPicId) {
        db.prepare(`
          INSERT OR IGNORE INTO pov_backup_pics (pov_id, user_id, approval_status, requested_by, approved_by, approved_at, created_at)
          VALUES (?, ?, 'approved', ?, ?, ?, ?)
        `).run(id, backupPicId, user.id, user.id, now, now);
      }
      if (demoUnitId && status === 'active') {
        assignDemoUnit(db, demoUnitId, { code, project_id: projectId, customer_name: customerName, main_pic_id: mainPicId }, user.id, now);
      }
      recordAudit(db, { entityType: 'pov', entityId: id, entityLabel: `${code} · ${customerName}`, action: 'created', user, summary: `PoV baru dibuat (${customStage || POV_STAGE_LABEL_MAP[body.stage || 'pre_pov'] || body.stage || 'pre_pov'}).`, now });
    });
    sendJson(res, 201, { pov: getPovById(db, id, user) });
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
      const existingCustomerPlain = decPovCustomer(existing);
      const existingPartnerPlain = decPovPartner(existing);
      const nextCustomer = body.customerName !== undefined ? String(body.customerName).trim() : existingCustomerPlain;
      const nextPartnerPlain = body.partnerName !== undefined ? String(body.partnerName).trim() : existingPartnerPlain;
      const encCustomer = encryptPii(nextCustomer, `povs:customer:${povId}`);
      const encPartner = nextPartnerPlain ? encryptPii(nextPartnerPlain, `povs:partner:${povId}`) : '';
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
      const nextStage = body.stage !== undefined ? String(body.stage).trim() : existing.stage;
      const nextCustomStage = body.customStage !== undefined
        ? String(body.customStage || '').trim().slice(0, 80)
        : (body.stage !== undefined ? '' : (existing.custom_stage || ''));
      const now = nowIso();

      runInTransaction(db, () => {
        db.prepare(`
          UPDATE povs SET
            project_id = ?, product_id = ?, customer_name = ?, partner_name = ?, platform = ?,
            modules_json = ?, stage = ?, custom_stage = ?, status = ?, lead_by = ?, engagement = ?,
            main_pic_id = ?, backup_pic_id = ?, demo_unit_id = ?, competition = ?,
            license_expiry = ?, result_notes = ?, architecture_notes = ?, docs_links_json = ?, updated_by = ?, updated_at = ?
          WHERE id = ?
        `).run(
          nextProjectId,
          nextProductId,
          encCustomer,
          encPartner,
          body.platform !== undefined ? String(body.platform).trim() : existing.platform,
          body.modules !== undefined ? JSON.stringify(Array.isArray(body.modules) ? body.modules : []) : existing.modules_json,
          nextStage,
          nextCustomStage,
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
          user.id,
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

        let returnedAccSummary = '';
        if (nextStatus !== 'active' && existing.status === 'active') {
          const accReturned = db.prepare('SELECT COALESCE(SUM(qty), 0) AS total FROM pov_accessories WHERE pov_id = ?').get(povId);
          const count = Number(accReturned?.total || 0);
          if (count > 0) returnedAccSummary = ` (${count} unit aksesoris otomatis kembali ke stok ready)`;
        }

        recordAudit(db, {
          entityType: 'pov',
          entityId: povId,
          entityLabel: `${existing.code} · ${nextCustomer}`,
          action: 'updated',
          user,
          summary: returnedAccSummary ? `PoV ditutup${returnedAccSummary}.` : '',
          changes: diffFields(existing, {
            ...existing,
            stage: nextStage,
            custom_stage: nextCustomStage,
            status: nextStatus,
            engagement: body.engagement !== undefined && POV_ENGAGEMENTS.includes(body.engagement) ? body.engagement : existing.engagement,
            license_expiry: body.licenseExpiry !== undefined ? (body.licenseExpiry || null) : existing.license_expiry,
            competition: body.competition !== undefined ? String(body.competition).trim() : existing.competition,
          }, [
            { key: 'stage', label: 'Stage', format: (v) => POV_STAGE_LABEL_MAP[v] || v },
            { key: 'custom_stage', label: 'Custom Stage' },
            { key: 'status', label: 'Status' },
            { key: 'engagement', label: 'Engagement' },
            { key: 'license_expiry', label: 'License Expiry' },
            { key: 'competition', label: 'Kompetitor' },
          ]),
          now,
        });
      });

      sendJson(res, 200, { pov: getPovById(db, povId, user) });
      return true;
    }

    if (req.method === 'DELETE') {
      requireAdmin(user);
      const now = nowIso();
      runInTransaction(db, () => {
        if (existing.demo_unit_id) {
          releaseDemoUnit(db, existing.demo_unit_id, `PoV ${existing.code} dihapus`, user.id, now);
        }
        recordAudit(db, { entityType: 'pov', entityId: povId, entityLabel: `${existing.code} · ${decPovCustomer(existing)}`, action: 'deleted', user, summary: 'PoV dihapus.', now });
        db.prepare('DELETE FROM povs WHERE id = ?').run(povId);
      });
      sendJson(res, 200, { ok: true });
      return true;
    }
  }

  const critAddMatch = pathname.match(/^\/api\/povs\/([^/]+)\/criteria$/);
  if (req.method === 'POST' && critAddMatch) {
    const { user } = requireAuth(db, req);
    const povId = decodeURIComponent(critAddMatch[1]);
    const pov = db.prepare('SELECT id, code, customer_name FROM povs WHERE id = ?').get(povId);
    if (!pov) throw new HttpError(404, 'PoV tidak ditemukan.');
    const body = await readJsonBody(req);
    const title = String(body.title || '').trim();
    if (title.length < 2) throw new HttpError(400, 'Kriteria sukses wajib diisi.');
    const now = nowIso();
    db.prepare('INSERT INTO pov_criteria (id, pov_id, title, status, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(newId(), povId, title.slice(0, 200), CRITERIA_STATUSES.includes(body.status) ? body.status : 'in_progress', String(body.notes || '').trim(), now, now);
    db.prepare('UPDATE povs SET updated_by = ?, updated_at = ? WHERE id = ?').run(user.id, now, povId);
    recordAudit(db, { entityType: 'pov', entityId: povId, entityLabel: `${pov.code} · ${decPovCustomer(pov)}`, action: 'criteria_updated', user, summary: `Menambah kriteria PoV: "${title}".`, now });
    sendJson(res, 201, { pov: getPovById(db, povId, user) });
    return true;
  }

  const critModMatch = pathname.match(/^\/api\/povs\/([^/]+)\/criteria\/([^/]+)$/);
  if (critModMatch) {
    const { user } = requireAuth(db, req);
    const povId = decodeURIComponent(critModMatch[1]);
    const cid = decodeURIComponent(critModMatch[2]);
    const pov = db.prepare('SELECT id, code, customer_name FROM povs WHERE id = ?').get(povId);
    if (!pov) throw new HttpError(404, 'PoV tidak ditemukan.');
    if (req.method === 'PATCH') {
      const existing = db.prepare('SELECT * FROM pov_criteria WHERE id = ? AND pov_id = ?').get(cid, povId);
      if (!existing) throw new HttpError(404, 'Kriteria tidak ditemukan.');
      const body = await readJsonBody(req);
      const nextStatus = body.status && CRITERIA_STATUSES.includes(body.status) ? body.status : existing.status;
      const nextTitle = body.title !== undefined ? String(body.title).trim() : existing.title;
      const nextNotes = body.notes !== undefined ? String(body.notes).trim() : existing.notes;
      const now = nowIso();
      db.prepare('UPDATE pov_criteria SET title = ?, status = ?, notes = ?, updated_at = ? WHERE id = ?')
        .run(nextTitle, nextStatus, nextNotes, now, cid);
      db.prepare('UPDATE povs SET updated_by = ?, updated_at = ? WHERE id = ?').run(user.id, now, povId);
      recordAudit(db, { entityType: 'pov', entityId: povId, entityLabel: `${pov.code} · ${decPovCustomer(pov)}`, action: 'criteria_updated', user, summary: `Kriteria "${nextTitle}": ${existing.status} → ${nextStatus}.`, now });
      sendJson(res, 200, { pov: getPovById(db, povId, user) });
      return true;
    }
    if (req.method === 'DELETE') {
      const now = nowIso();
      db.prepare('DELETE FROM pov_criteria WHERE id = ? AND pov_id = ?').run(cid, povId);
      db.prepare('UPDATE povs SET updated_by = ?, updated_at = ? WHERE id = ?').run(user.id, now, povId);
      recordAudit(db, { entityType: 'pov', entityId: povId, entityLabel: `${pov.code} · ${decPovCustomer(pov)}`, action: 'criteria_updated', user, summary: 'Menghapus kriteria PoV.', now });
      sendJson(res, 200, { pov: getPovById(db, povId, user) });
      return true;
    }
  }

  const povAccAddMatch = pathname.match(/^\/api\/povs\/([^/]+)\/accessories$/);
  if (req.method === 'POST' && povAccAddMatch) {
    const { user } = requireAuth(db, req);
    const povId = decodeURIComponent(povAccAddMatch[1]);
    const pov = db.prepare('SELECT id, code, customer_name, status FROM povs WHERE id = ?').get(povId);
    if (!pov) throw new HttpError(404, 'PoV tidak ditemukan.');
    const body = await readJsonBody(req);
    const accessoryId = String(body.accessoryId || '').trim();
    const qty = Number.parseInt(String(body.qty ?? '1'), 10);
    if (!accessoryId) throw new HttpError(400, 'Pilih aksesoris terlebih dahulu.');
    if (!Number.isInteger(qty) || qty < 1) throw new HttpError(400, 'Jumlah harus minimal 1.');
    const acc = db.prepare('SELECT id, name, total_qty FROM inventory_accessories WHERE id = ?').get(accessoryId);
    if (!acc) throw new HttpError(404, 'Aksesoris tidak ditemukan.');
    if (pov.status === 'active') {
      const available = Math.max(0, Number(acc.total_qty) - getAccessoryLoanedQty(db, accessoryId, povId));
      if (qty > available) {
        throw new HttpError(400, `Stok ${acc.name} tidak mencukupi (tersedia ${available}).`);
      }
    }
    const now = nowIso();
    const notes = String(body.notes || '').trim().slice(0, 240);
    db.prepare(`
      INSERT INTO pov_accessories (id, pov_id, accessory_id, qty, notes, assigned_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(pov_id, accessory_id) DO UPDATE SET qty = excluded.qty, notes = excluded.notes, assigned_by = excluded.assigned_by, updated_at = excluded.updated_at
    `).run(newId(), povId, accessoryId, qty, notes, user.id, now, now);
    db.prepare('UPDATE povs SET updated_by = ?, updated_at = ? WHERE id = ?').run(user.id, now, povId);
    recordAudit(db, { entityType: 'pov', entityId: povId, entityLabel: `${pov.code} · ${decPovCustomer(pov)}`, action: 'accessory_linked', user, summary: `Menautkan aksesoris "${acc.name}" (${qty} unit).`, now });
    sendJson(res, 200, { pov: getPovById(db, povId, user) });
    return true;
  }

  const povAccDelMatch = pathname.match(/^\/api\/povs\/([^/]+)\/accessories\/([^/]+)$/);
  if (req.method === 'DELETE' && povAccDelMatch) {
    const { user } = requireAuth(db, req);
    const povId = decodeURIComponent(povAccDelMatch[1]);
    const linkId = decodeURIComponent(povAccDelMatch[2]);
    const pov = db.prepare('SELECT id, code, customer_name FROM povs WHERE id = ?').get(povId);
    if (!pov) throw new HttpError(404, 'PoV tidak ditemukan.');
    const link = db.prepare(`
      SELECT pa.id, pa.qty, a.name FROM pov_accessories pa
      JOIN inventory_accessories a ON a.id = pa.accessory_id
      WHERE pa.id = ? AND pa.pov_id = ?
    `).get(linkId, povId);
    if (!link) throw new HttpError(404, 'Tautan aksesoris tidak ditemukan.');
    const now = nowIso();
    db.prepare('DELETE FROM pov_accessories WHERE id = ? AND pov_id = ?').run(linkId, povId);
    db.prepare('UPDATE povs SET updated_by = ?, updated_at = ? WHERE id = ?').run(user.id, now, povId);
    recordAudit(db, { entityType: 'pov', entityId: povId, entityLabel: `${pov.code} · ${decPovCustomer(pov)}`, action: 'accessory_unlinked', user, summary: `Melepas aksesoris "${link.name}" (${link.qty} unit) kembali ke stok.`, now });
    sendJson(res, 200, { pov: getPovById(db, povId, user) });
    return true;
  }

  if (req.method === 'GET' && pathname === '/api/approvals/backup-pic') {
    const { user } = requireAuth(db, req);
    const lead = isLeaderOrAdmin(user);
    const projPending = db.prepare(`
      SELECT pm.project_id, pm.user_id, pm.added_by, pm.approval_note, pm.created_at,
             p.code, p.title, p.client_name,
             u.name AS candidate_name,
             rq.name AS requester_name
      FROM project_members pm
      JOIN projects p ON p.id = pm.project_id
      JOIN users u ON u.id = pm.user_id
      LEFT JOIN users rq ON rq.id = pm.added_by
      WHERE pm.approval_status = 'pending'
      ORDER BY pm.created_at DESC
    `).all();
    const povPending = db.prepare(`
      SELECT pb.pov_id, pb.user_id, pb.requested_by, pb.approval_note, pb.created_at,
             pv.code, pv.platform, pv.customer_name,
             u.name AS candidate_name,
             rq.name AS requester_name
      FROM pov_backup_pics pb
      JOIN povs pv ON pv.id = pb.pov_id
      JOIN users u ON u.id = pb.user_id
      LEFT JOIN users rq ON rq.id = pb.requested_by
      WHERE pb.approval_status = 'pending'
      ORDER BY pb.created_at DESC
    `).all();

    const items = [];
    for (const r of projPending) {
      if (!lead && r.added_by !== user.id && r.user_id !== user.id) continue;
      items.push({
        kind: 'project',
        entityId: r.project_id,
        entityCode: r.code,
        entityLabel: r.title,
        customerName: decryptPii(r.client_name, `projects:client:${r.project_id}`),
        userId: r.user_id,
        userName: r.candidate_name,
        requestedBy: r.added_by || null,
        requestedByName: r.requester_name || '',
        reason: r.approval_note || '',
        createdAt: r.created_at,
      });
    }
    for (const r of povPending) {
      if (!lead && r.requested_by !== user.id && r.user_id !== user.id) continue;
      items.push({
        kind: 'pov',
        entityId: r.pov_id,
        entityCode: r.code,
        entityLabel: r.platform || 'PoV',
        customerName: decPovCustomer({ id: r.pov_id, customer_name: r.customer_name }),
        userId: r.user_id,
        userName: r.candidate_name,
        requestedBy: r.requested_by || null,
        requestedByName: r.requester_name || '',
        reason: r.approval_note || '',
        createdAt: r.created_at,
      });
    }
    items.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    sendJson(res, 200, { items });
    return true;
  }

  const povBackupAddMatch = pathname.match(/^\/api\/povs\/([^/]+)\/backups$/);
  if (req.method === 'POST' && povBackupAddMatch) {
    const { user } = requireAuth(db, req);
    const povId = decodeURIComponent(povBackupAddMatch[1]);
    const pov = db.prepare('SELECT * FROM povs WHERE id = ?').get(povId);
    if (!pov) throw new HttpError(404, 'PoV tidak ditemukan.');
    const body = await readJsonBody(req);
    const targetUserId = String(body.userId || '').trim();
    if (!targetUserId) throw new HttpError(400, 'Pilih anggota tim untuk Backup PIC.');
    if (targetUserId === pov.main_pic_id) throw new HttpError(400, 'User tersebut sudah menjadi Main PIC pada PoV ini.');
    const targetUser = db.prepare('SELECT id, name FROM users WHERE id = ? AND is_active = 1').get(targetUserId);
    if (!targetUser) throw new HttpError(404, 'Anggota tim tidak ditemukan atau nonaktif.');

    const approvedCount = Number(
      db.prepare(`
        SELECT COUNT(*) AS c FROM pov_backup_pics
        WHERE pov_id = ? AND approval_status = 'approved' AND user_id != ?
      `).get(povId, targetUserId)?.c || 0
    );
    const needsApproval = approvedCount >= 1 && !isLeaderOrAdmin(user);
    const reason = String(body.reason || '').trim().slice(0, 300);
    const now = nowIso();
    const customerPlain = decPovCustomer(pov);

    runInTransaction(db, () => {
      if (needsApproval) {
        db.prepare(`
          INSERT INTO pov_backup_pics (pov_id, user_id, approval_status, requested_by, approved_by, approved_at, approval_note, created_at)
          VALUES (?, ?, 'pending', ?, NULL, NULL, ?, ?)
          ON CONFLICT(pov_id, user_id) DO UPDATE SET
            approval_status = 'pending',
            requested_by = excluded.requested_by,
            approved_by = NULL,
            approved_at = NULL,
            approval_note = excluded.approval_note,
            created_at = excluded.created_at
        `).run(povId, targetUserId, user.id, reason, now);
        recordAudit(db, {
          entityType: 'pov',
          entityId: povId,
          entityLabel: `${pov.code} · ${customerPlain}`,
          action: 'backup_requested',
          user,
          summary: `Mengajukan ${targetUser.name} sebagai Backup PIC tambahan (menunggu approval Leader)${reason ? `: "${reason}"` : '.'}`,
          now,
        });
      } else {
        db.prepare(`
          INSERT INTO pov_backup_pics (pov_id, user_id, approval_status, requested_by, approved_by, approved_at, approval_note, created_at)
          VALUES (?, ?, 'approved', ?, ?, ?, '', ?)
          ON CONFLICT(pov_id, user_id) DO UPDATE SET
            approval_status = 'approved',
            approved_by = excluded.approved_by,
            approved_at = excluded.approved_at,
            approval_note = ''
        `).run(povId, targetUserId, user.id, user.id, now, now);
        syncPrimaryBackupColumn(db, povId);
        recordAudit(db, {
          entityType: 'pov',
          entityId: povId,
          entityLabel: `${pov.code} · ${customerPlain}`,
          action: 'backup_added',
          user,
          summary: `${targetUser.name} ditetapkan sebagai Backup PIC.`,
          now,
        });
      }
      db.prepare('UPDATE povs SET updated_by = ?, updated_at = ? WHERE id = ?').run(user.id, now, povId);
    });

    if (needsApproval) {
      void notifyLeaderBackupApproval(db, {
        kind: 'pov',
        code: pov.code,
        targetLabel: customerPlain,
        candidateName: targetUser.name,
        requesterName: user.name,
        reason,
      }).catch(() => {});
    }

    sendJson(res, 200, { pov: getPovById(db, povId, user), pendingApproval: needsApproval });
    return true;
  }

  const povBackupApproveMatch = pathname.match(/^\/api\/povs\/([^/]+)\/backups\/([^/]+)\/approve$/);
  if (req.method === 'POST' && povBackupApproveMatch) {
    const { user } = requireAuth(db, req);
    requireLeaderOrAdmin(user);
    const povId = decodeURIComponent(povBackupApproveMatch[1]);
    const targetUserId = decodeURIComponent(povBackupApproveMatch[2]);
    const pov = db.prepare('SELECT * FROM povs WHERE id = ?').get(povId);
    if (!pov) throw new HttpError(404, 'PoV tidak ditemukan.');
    const row = db.prepare(`
      SELECT pb.*, u.name AS target_name
      FROM pov_backup_pics pb
      JOIN users u ON u.id = pb.user_id
      WHERE pb.pov_id = ? AND pb.user_id = ? AND pb.approval_status = 'pending'
    `).get(povId, targetUserId);
    if (!row) throw new HttpError(404, 'Pengajuan Backup PIC pending tidak ditemukan.');

    const body = await readJsonBody(req);
    const decision = String(body.decision || '').trim();
    if (decision !== 'approve' && decision !== 'reject') {
      throw new HttpError(400, 'Keputusan harus approve atau reject.');
    }
    const note = String(body.note || '').trim().slice(0, 300);
    const now = nowIso();
    const customerPlain = decPovCustomer(pov);
    const approved = decision === 'approve';

    runInTransaction(db, () => {
      if (approved) {
        db.prepare(`
          UPDATE pov_backup_pics
          SET approval_status = 'approved', approved_by = ?, approved_at = ?, approval_note = ?
          WHERE pov_id = ? AND user_id = ?
        `).run(user.id, now, note || row.approval_note || '', povId, targetUserId);
        syncPrimaryBackupColumn(db, povId);
        recordAudit(db, {
          entityType: 'pov',
          entityId: povId,
          entityLabel: `${pov.code} · ${customerPlain}`,
          action: 'backup_approved',
          user,
          summary: `Menyetujui ${row.target_name} sebagai Backup PIC tambahan${note ? ` (${note})` : ''}.`,
          now,
        });
      } else {
        db.prepare('DELETE FROM pov_backup_pics WHERE pov_id = ? AND user_id = ?').run(povId, targetUserId);
        recordAudit(db, {
          entityType: 'pov',
          entityId: povId,
          entityLabel: `${pov.code} · ${customerPlain}`,
          action: 'backup_rejected',
          user,
          summary: `Menolak pengajuan ${row.target_name} sebagai Backup PIC tambahan${note ? ` (${note})` : ''}.`,
          now,
        });
      }
      db.prepare('UPDATE povs SET updated_by = ?, updated_at = ? WHERE id = ?').run(user.id, now, povId);
    });

    if (row.requested_by) {
      void notifyRequesterBackupDecision(db, {
        kind: 'pov',
        code: pov.code,
        targetLabel: customerPlain,
        candidateName: row.target_name,
        requesterId: row.requested_by,
        approved,
        actorName: user.name,
        note,
      }).catch(() => {});
    }

    sendJson(res, 200, { pov: getPovById(db, povId, user) });
    return true;
  }

  const povBackupDelMatch = pathname.match(/^\/api\/povs\/([^/]+)\/backups\/([^/]+)$/);
  if (req.method === 'DELETE' && povBackupDelMatch) {
    const { user } = requireAuth(db, req);
    const povId = decodeURIComponent(povBackupDelMatch[1]);
    const targetUserId = decodeURIComponent(povBackupDelMatch[2]);
    const pov = db.prepare('SELECT * FROM povs WHERE id = ?').get(povId);
    if (!pov) throw new HttpError(404, 'PoV tidak ditemukan.');
    const row = db.prepare(`
      SELECT pb.*, u.name AS target_name FROM pov_backup_pics pb
      JOIN users u ON u.id = pb.user_id
      WHERE pb.pov_id = ? AND pb.user_id = ?
    `).get(povId, targetUserId);
    if (!row) throw new HttpError(404, 'Backup PIC tidak ditemukan.');
    const allowed = isLeaderOrAdmin(user) || pov.main_pic_id === user.id || row.requested_by === user.id || targetUserId === user.id;
    if (!allowed) throw new HttpError(403, 'Tidak memiliki izin menghapus Backup PIC ini.');
    const now = nowIso();
    runInTransaction(db, () => {
      db.prepare('DELETE FROM pov_backup_pics WHERE pov_id = ? AND user_id = ?').run(povId, targetUserId);
      syncPrimaryBackupColumn(db, povId);
      db.prepare('UPDATE povs SET updated_by = ?, updated_at = ? WHERE id = ?').run(user.id, now, povId);
      recordAudit(db, {
        entityType: 'pov',
        entityId: povId,
        entityLabel: `${pov.code} · ${decPovCustomer(pov)}`,
        action: 'backup_removed',
        user,
        summary: `Menghapus/membatalkan Backup PIC "${row.target_name}".`,
        now,
      });
    });
    sendJson(res, 200, { pov: getPovById(db, povId, user) });
    return true;
  }

  const vaultBaseMatch = pathname.match(/^\/api\/povs\/([^/]+)\/vault$/);
  if (vaultBaseMatch) {
    const { user } = requireAuth(db, req);
    const povId = decodeURIComponent(vaultBaseMatch[1]);
    const pov = db.prepare('SELECT id, code, customer_name, main_pic_id, backup_pic_id FROM povs WHERE id = ?').get(povId);
    if (!pov) throw new HttpError(404, 'PoV tidak ditemukan.');
    if (!canAccessPovVaultDb(db, user, pov)) {
      throw new HttpError(403, 'Akses Vault ditolak. Hanya Main PIC, Backup PIC PoV ini, Leader Team, atau Administrator yang diizinkan.');
    }

    if (req.method === 'GET') {
      sendJson(res, 200, { entries: listPovVaultEntries(db, povId) });
      return true;
    }

    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      const label = String(body.label || '').trim();
      if (label.length < 2) throw new HttpError(400, 'Label kredensial/license wajib diisi.');
      const entryType = VAULT_TYPES.includes(body.entryType) ? body.entryType : 'credential';
      const id = newId();
      const now = nowIso();
      const hostUrl = String(body.hostUrl || '').trim().slice(0, 300);
      const usernamePlain = String(body.username || '').trim().slice(0, 240);
      const secretPlain = String(body.secretValue || '').slice(0, 2000);
      const notesPlain = String(body.notes || '').trim().slice(0, 2000);
      db.prepare(`
        INSERT INTO pov_vault_entries (
          id, pov_id, entry_type, label, host_url, username, secret_value, notes, created_by, updated_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id, povId, entryType, label.slice(0, 140), hostUrl,
        usernamePlain ? encryptPii(usernamePlain, `pov_vault:user:${id}`) : '',
        secretPlain ? encryptPii(secretPlain, `pov_vault:secret:${id}`) : '',
        notesPlain ? encryptPii(notesPlain, `pov_vault:notes:${id}`) : '',
        user.id, user.id, now, now
      );
      recordAudit(db, {
        entityType: 'pov_vault',
        entityId: povId,
        entityLabel: `${pov.code} · ${decPovCustomer(pov)}`,
        action: 'created',
        user,
        summary: `Menambah item Vault "${label.slice(0, 100)}" (${entryType}).`,
        now,
      });
      const entries = listPovVaultEntries(db, povId);
      sendJson(res, 201, { entry: entries.find((e) => e.id === id), entries });
      return true;
    }
  }

  const vaultItemMatch = pathname.match(/^\/api\/povs\/([^/]+)\/vault\/([^/]+)$/);
  if (vaultItemMatch) {
    const { user } = requireAuth(db, req);
    const povId = decodeURIComponent(vaultItemMatch[1]);
    const entryId = decodeURIComponent(vaultItemMatch[2]);
    const pov = db.prepare('SELECT id, code, customer_name, main_pic_id, backup_pic_id FROM povs WHERE id = ?').get(povId);
    if (!pov) throw new HttpError(404, 'PoV tidak ditemukan.');
    if (!canAccessPovVaultDb(db, user, pov)) {
      throw new HttpError(403, 'Akses Vault ditolak. Hanya Main PIC, Backup PIC PoV ini, Leader Team, atau Administrator yang diizinkan.');
    }
    const existing = db.prepare('SELECT * FROM pov_vault_entries WHERE id = ? AND pov_id = ?').get(entryId, povId);
    if (!existing) throw new HttpError(404, 'Item Vault tidak ditemukan.');

    if (req.method === 'PATCH') {
      const body = await readJsonBody(req);
      const label = body.label !== undefined ? String(body.label).trim() : existing.label;
      if (label.length < 2) throw new HttpError(400, 'Label kredensial/license wajib diisi.');
      const entryType = body.entryType !== undefined && VAULT_TYPES.includes(body.entryType) ? body.entryType : existing.entry_type;
      const hostUrl = body.hostUrl !== undefined ? String(body.hostUrl).trim().slice(0, 300) : existing.host_url;
      const encUser = body.username !== undefined
        ? (String(body.username).trim() ? encryptPii(String(body.username).trim().slice(0, 240), `pov_vault:user:${entryId}`) : '')
        : existing.username;
      const encSecret = body.clearSecret
        ? ''
        : body.secretValue !== undefined && String(body.secretValue) !== ''
          ? encryptPii(String(body.secretValue).slice(0, 2000), `pov_vault:secret:${entryId}`)
          : existing.secret_value;
      const encNotes = body.notes !== undefined
        ? (String(body.notes).trim() ? encryptPii(String(body.notes).trim().slice(0, 2000), `pov_vault:notes:${entryId}`) : '')
        : existing.notes;
      const now = nowIso();
      db.prepare(`
        UPDATE pov_vault_entries
        SET entry_type = ?, label = ?, host_url = ?, username = ?, secret_value = ?, notes = ?, updated_by = ?, updated_at = ?
        WHERE id = ? AND pov_id = ?
      `).run(entryType, label.slice(0, 140), hostUrl, encUser, encSecret, encNotes, user.id, now, entryId, povId);
      recordAudit(db, {
        entityType: 'pov_vault',
        entityId: povId,
        entityLabel: `${pov.code} · ${decPovCustomer(pov)}`,
        action: 'updated',
        user,
        summary: `Memperbarui item Vault "${label.slice(0, 100)}" (${entryType}).`,
        now,
      });
      const entries = listPovVaultEntries(db, povId);
      sendJson(res, 200, { entry: entries.find((e) => e.id === entryId), entries });
      return true;
    }

    if (req.method === 'DELETE') {
      const now = nowIso();
      db.prepare('DELETE FROM pov_vault_entries WHERE id = ? AND pov_id = ?').run(entryId, povId);
      recordAudit(db, {
        entityType: 'pov_vault',
        entityId: povId,
        entityLabel: `${pov.code} · ${decPovCustomer(pov)}`,
        action: 'deleted',
        user,
        summary: `Menghapus item Vault "${existing.label}".`,
        now,
      });
      sendJson(res, 200, { ok: true, entries: listPovVaultEntries(db, povId) });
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
    const rawNote = String(body.note || '').trim().slice(0, 4000);
    const nextAction = String(body.nextAction || '').trim().slice(0, 1000);
    const nextStage = body.stage ? String(body.stage).trim() : pov.stage;
    const hasCustomStageInput = body.customStage !== undefined;
    const incomingCustomStage = hasCustomStageInput ? String(body.customStage || '').trim().slice(0, 80) : '';
    const nextCustomStage = incomingCustomStage
      ? incomingCustomStage
      : (hasCustomStageInput || body.stage ? '' : (pov.custom_stage || ''));
    const stageLabel = nextCustomStage || POV_STAGE_LABEL_MAP[nextStage] || nextStage;
    if (rawNote.length < 2 && nextAction.length < 2 && nextStage === pov.stage && nextCustomStage === (pov.custom_stage || '')) {
      throw new HttpError(400, 'Isi catatan update PoV, next action, atau ubah stage.');
    }
    const note = rawNote || (nextAction ? `Update next action pada stage ${stageLabel}.` : `Stage PoV diperbarui ke ${stageLabel}.`);
    const now = nowIso();
    runInTransaction(db, () => {
      db.prepare(`
        INSERT INTO pov_logs (id, pov_id, user_id, author_name, stage_label, note, next_action, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(newId(), povId, user.id, user.name, stageLabel, note, nextAction, now);
      db.prepare('UPDATE povs SET stage = ?, custom_stage = ?, result_notes = ?, updated_by = ?, updated_at = ? WHERE id = ?')
        .run(nextStage, nextCustomStage, note, user.id, now, povId);
      recordAudit(db, { entityType: 'pov', entityId: povId, entityLabel: `${pov.code} · ${decPovCustomer(pov)}`, action: 'logged', user, summary: `[${stageLabel}] ${note.slice(0, 200)}`, now });
      if (pov.project_id) {
        const proj = db.prepare('SELECT phase, status, progress, next_action FROM projects WHERE id = ?').get(pov.project_id);
        if (proj) {
          db.prepare('UPDATE projects SET next_action = ?, last_activity_at = ?, updated_by = ?, updated_at = ? WHERE id = ?')
            .run(nextAction || proj.next_action, now, user.id, now, pov.project_id);
          db.prepare(`
            INSERT INTO project_updates (
              id, project_id, user_id, note, is_blocker, phase_snapshot, status_snapshot, progress_snapshot,
              stage_label, next_action_snapshot, created_at
            ) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)
          `).run(newId(), pov.project_id, user.id, `[${pov.code}] ${note}`, proj.phase, proj.status, proj.progress, stageLabel, nextAction, now);
        }
      }
    });
    sendJson(res, 200, { pov: getPovById(db, povId, user), syncedToProject: Boolean(pov.project_id) });
    return true;
  }

  return false;
}

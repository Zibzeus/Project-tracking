import { isAdmin, isLeaderOrAdmin, requireAuth } from './auth.mjs';
import { runInTransaction } from './db.mjs';
import { HttpError, newId, nowIso, readJsonBody, sendJson } from './utils.mjs';

const QUOTE_TYPES = ['bom', 'vm_sizing', 'combined'];

function generateQuoteCode(db) {
  const year = new Date().getFullYear();
  const prefix = `BOM-${year}-`;
  const rows = db.prepare('SELECT code FROM sizing_quotes WHERE code LIKE ?').all(`${prefix}%`);
  let maxNum = 0;
  for (const row of rows) {
    const suffix = Number(row.code.slice(prefix.length));
    if (Number.isInteger(suffix) && suffix > maxNum) maxNum = suffix;
  }
  return `${prefix}${String(maxNum + 1).padStart(3, '0')}`;
}

function formatQuoteRow(r) {
  let bomItems = [];
  let vmSpecs = {};
  try { bomItems = JSON.parse(r.bom_items_json || '[]'); } catch { bomItems = []; }
  try { vmSpecs = JSON.parse(r.vm_specs_json || '{}'); } catch { vmSpecs = {}; }
  return {
    id: r.id,
    code: r.code,
    projectId: r.project_id || null,
    projectCode: r.project_code || null,
    projectTitle: r.project_title || null,
    clientName: r.client_name || null,
    productId: r.product_id || null,
    productName: r.product_name || null,
    title: r.title,
    quoteType: r.quote_type,
    versionNum: Number(r.version_num || 1),
    isPrimary: Boolean(r.is_primary),
    bomItems: Array.isArray(bomItems) ? bomItems : [],
    vmSpecs: vmSpecs && typeof vmSpecs === 'object' ? vmSpecs : {},
    notes: r.notes || '',
    createdBy: r.created_by,
    creatorName: r.creator_name || '',
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function getQuoteById(db, id) {
  const row = db.prepare(`
    SELECT q.*, p.code AS project_code, p.title AS project_title, p.client_name,
           pr.name AS product_name, u.name AS creator_name
    FROM sizing_quotes q
    LEFT JOIN projects p ON p.id = q.project_id
    LEFT JOIN products pr ON pr.id = q.product_id
    LEFT JOIN users u ON u.id = q.created_by
    WHERE q.id = ?
  `).get(id);
  return row ? formatQuoteRow(row) : null;
}

export async function handleSizingRoutes(db, req, res, pathname, searchParams) {
  if (req.method === 'GET' && pathname === '/api/sizing') {
    requireAuth(db, req);
    const projectId = searchParams.get('projectId') || '';
    const rows = projectId
      ? db.prepare(`
          SELECT q.*, p.code AS project_code, p.title AS project_title, p.client_name,
                 pr.name AS product_name, u.name AS creator_name
          FROM sizing_quotes q
          LEFT JOIN projects p ON p.id = q.project_id
          LEFT JOIN products pr ON pr.id = q.product_id
          LEFT JOIN users u ON u.id = q.created_by
          WHERE q.project_id = ?
          ORDER BY q.is_primary DESC, q.version_num DESC, q.created_at DESC
        `).all(projectId)
      : db.prepare(`
          SELECT q.*, p.code AS project_code, p.title AS project_title, p.client_name,
                 pr.name AS product_name, u.name AS creator_name
          FROM sizing_quotes q
          LEFT JOIN projects p ON p.id = q.project_id
          LEFT JOIN products pr ON pr.id = q.product_id
          LEFT JOIN users u ON u.id = q.created_by
          ORDER BY q.updated_at DESC
        `).all();
    sendJson(res, 200, { quotes: rows.map(formatQuoteRow) });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/sizing') {
    const { user } = requireAuth(db, req);
    const body = await readJsonBody(req);
    const title = String(body.title || '').trim();
    if (title.length < 2) throw new HttpError(400, 'Judul quote BOM / Sizing wajib diisi.');
    const quoteType = QUOTE_TYPES.includes(body.quoteType) ? body.quoteType : 'combined';
    const projectId = body.projectId && db.prepare('SELECT id FROM projects WHERE id = ?').get(String(body.projectId))
      ? String(body.projectId) : null;
    const productId = body.productId && db.prepare('SELECT id FROM products WHERE id = ?').get(String(body.productId))
      ? String(body.productId) : null;
    const bomItems = Array.isArray(body.bomItems) ? body.bomItems : [];
    const vmSpecs = body.vmSpecs && typeof body.vmSpecs === 'object' ? body.vmSpecs : {};
    const isPrimary = Boolean(body.isPrimary);

    const id = newId();
    const code = generateQuoteCode(db);
    const now = nowIso();
    runInTransaction(db, () => {
      let versionNum = 1;
      if (projectId) {
        const maxRow = db.prepare('SELECT COALESCE(MAX(version_num), 0) AS mv FROM sizing_quotes WHERE project_id = ?').get(projectId);
        versionNum = Number(maxRow.mv) + 1;
        if (isPrimary) {
          db.prepare('UPDATE sizing_quotes SET is_primary = 0 WHERE project_id = ?').run(projectId);
        }
      }
      db.prepare(`
        INSERT INTO sizing_quotes (
          id, code, project_id, product_id, title, quote_type, version_num, is_primary,
          bom_items_json, vm_specs_json, notes, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id, code, projectId, productId, title.slice(0, 160), quoteType, versionNum,
        isPrimary ? 1 : 0, JSON.stringify(bomItems), JSON.stringify(vmSpecs),
        String(body.notes || '').trim().slice(0, 2000), user.id, now, now
      );
    });
    sendJson(res, 201, { quote: getQuoteById(db, id) });
    return true;
  }

  const quoteMatch = pathname.match(/^\/api\/sizing\/([^/]+)$/);
  if (quoteMatch) {
    const { user } = requireAuth(db, req);
    const quoteId = decodeURIComponent(quoteMatch[1]);
    const existing = db.prepare('SELECT * FROM sizing_quotes WHERE id = ?').get(quoteId);
    if (!existing) throw new HttpError(404, 'Quote BOM / Sizing tidak ditemukan.');

    if (req.method === 'PATCH') {
      const body = await readJsonBody(req);
      const nextProjectId = body.projectId !== undefined
        ? (body.projectId && db.prepare('SELECT id FROM projects WHERE id = ?').get(String(body.projectId)) ? String(body.projectId) : null)
        : existing.project_id;
      const nextProductId = body.productId !== undefined
        ? (body.productId && db.prepare('SELECT id FROM products WHERE id = ?').get(String(body.productId)) ? String(body.productId) : null)
        : existing.product_id;
      const nextIsPrimary = body.isPrimary !== undefined ? (body.isPrimary ? 1 : 0) : existing.is_primary;
      const now = nowIso();
      runInTransaction(db, () => {
        if (nextIsPrimary && nextProjectId) {
          db.prepare('UPDATE sizing_quotes SET is_primary = 0 WHERE project_id = ?').run(nextProjectId);
        }
        db.prepare(`
          UPDATE sizing_quotes
          SET title = ?, project_id = ?, product_id = ?, quote_type = ?, is_primary = ?,
              bom_items_json = ?, vm_specs_json = ?, notes = ?, updated_at = ?
          WHERE id = ?
        `).run(
          body.title !== undefined ? String(body.title).trim().slice(0, 160) : existing.title,
          nextProjectId,
          nextProductId,
          body.quoteType !== undefined && QUOTE_TYPES.includes(body.quoteType) ? body.quoteType : existing.quote_type,
          nextIsPrimary,
          body.bomItems !== undefined ? JSON.stringify(Array.isArray(body.bomItems) ? body.bomItems : []) : existing.bom_items_json,
          body.vmSpecs !== undefined ? JSON.stringify(body.vmSpecs || {}) : existing.vm_specs_json,
          body.notes !== undefined ? String(body.notes).trim().slice(0, 2000) : existing.notes,
          now,
          quoteId
        );
      });
      sendJson(res, 200, { quote: getQuoteById(db, quoteId) });
      return true;
    }

    if (req.method === 'DELETE') {
      if (!isAdmin(user) && !isLeaderOrAdmin(user) && existing.created_by !== user.id) {
        throw new HttpError(403, 'Tidak diizinkan menghapus quote ini.');
      }
      db.prepare('DELETE FROM sizing_quotes WHERE id = ?').run(quoteId);
      sendJson(res, 200, { ok: true });
      return true;
    }
  }

  return false;
}

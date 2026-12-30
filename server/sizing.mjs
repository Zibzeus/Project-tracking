import { diffFields, recordAudit } from './audit.mjs';
import { isAdmin, isLeaderOrAdmin, requireAuth, requireLeaderOrAdmin } from './auth.mjs';
import { runInTransaction } from './db.mjs';
import { decryptPii } from './pqc.mjs';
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
    clientName: r.client_name && r.project_id ? decryptPii(r.client_name, `projects:client:${r.project_id}`) : (r.client_name || null),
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
    updatedByName: r.updater_name || r.creator_name || '',
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function getQuoteById(db, id) {
  const row = db.prepare(`
    SELECT q.*, p.code AS project_code, p.title AS project_title, p.client_name,
           pr.name AS product_name, u.name AS creator_name, uu.name AS updater_name
    FROM sizing_quotes q
    LEFT JOIN projects p ON p.id = q.project_id
    LEFT JOIN products pr ON pr.id = q.product_id
    LEFT JOIN users u ON u.id = q.created_by
    LEFT JOIN users uu ON uu.id = q.updated_by
    WHERE q.id = ?
  `).get(id);
  return row ? formatQuoteRow(row) : null;
}

function parseDepIds(raw) {
  try {
    const arr = JSON.parse(raw || '[]');
    return Array.isArray(arr) ? arr.filter((id) => typeof id === 'string' && id.trim()) : [];
  } catch {
    return [];
  }
}

function listHydratedModules(db) {
  const rows = db.prepare(`
    SELECT m.*, p.name AS product_name, p.vendor AS product_vendor,
           uc.name AS created_by_name, uu.name AS updated_by_name
    FROM product_modules m
    LEFT JOIN products p ON p.id = m.product_id
    LEFT JOIN users uc ON uc.id = m.created_by
    LEFT JOIN users uu ON uu.id = m.updated_by
    ORDER BY COALESCE(p.name, m.vendor) ASC, m.sort_order ASC, m.name ASC
  `).all();

  const byId = new Map(rows.map((r) => [r.id, r]));
  const requiredByMap = new Map();
  const parsedDepsMap = new Map();

  for (const r of rows) {
    const validDeps = [...new Set(parseDepIds(r.dependencies_json))].filter((id) => id !== r.id && byId.has(id));
    parsedDepsMap.set(r.id, validDeps);
    for (const depId of validDeps) {
      if (!requiredByMap.has(depId)) requiredByMap.set(depId, []);
      requiredByMap.get(depId).push({
        id: r.id,
        code: r.code,
        name: r.name,
        category: r.category || '',
      });
    }
  }

  return rows.map((r) => {
    const depIds = parsedDepsMap.get(r.id) || [];
    return {
      id: r.id,
      productId: r.product_id || null,
      productName: r.product_name || null,
      vendor: r.vendor || r.product_vendor || r.product_name || '',
      code: r.code,
      name: r.name,
      category: r.category || '',
      description: r.description || '',
      dependencyIds: depIds,
      dependsOn: depIds.map((id) => {
        const ref = byId.get(id);
        return { id: ref.id, code: ref.code, name: ref.name, category: ref.category || '' };
      }),
      requiredBy: requiredByMap.get(r.id) || [],
      defaultQty: Math.max(1, Number(r.default_qty) || 1),
      defaultTerm: r.default_term || '12 bulan',
      defaultNotes: r.default_notes || '',
      sortOrder: Number(r.sort_order) || 0,
      createdByName: r.created_by_name || '',
      updatedByName: r.updated_by_name || r.created_by_name || '',
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  });
}

function sanitizeDependencyIds(db, input, excludeId = null) {
  if (!Array.isArray(input)) return [];
  const validRows = db.prepare('SELECT id FROM product_modules').all();
  const validSet = new Set(validRows.map((r) => r.id));
  const out = [];
  for (const raw of input) {
    if (typeof raw !== 'string') continue;
    const id = raw.trim();
    if (!id || id === excludeId || !validSet.has(id) || out.includes(id)) continue;
    out.push(id);
  }
  return out;
}

export async function handleSizingRoutes(db, req, res, pathname, searchParams) {
  if (req.method === 'GET' && pathname === '/api/sizing/modules') {
    requireAuth(db, req);
    sendJson(res, 200, { modules: listHydratedModules(db) });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/sizing/modules') {
    const { user } = requireAuth(db, req);
    requireLeaderOrAdmin(user);
    const body = await readJsonBody(req);
    const code = String(body.code || '').trim().toUpperCase().slice(0, 60);
    const name = String(body.name || '').trim().slice(0, 120);
    if (code.length < 2) throw new HttpError(400, 'Kode module wajib minimal 2 karakter.');
    if (name.length < 2) throw new HttpError(400, 'Nama module wajib minimal 2 karakter.');
    const dup = db.prepare('SELECT id FROM product_modules WHERE LOWER(code) = LOWER(?)').get(code);
    if (dup) throw new HttpError(409, 'Kode module tersebut sudah digunakan.');

    const productRow = body.productId
      ? db.prepare('SELECT id, name, vendor FROM products WHERE id = ?').get(String(body.productId))
      : null;
    const vendor = String(body.vendor || '').trim().slice(0, 80) || productRow?.vendor || productRow?.name || '';
    const category = String(body.category || '').trim().slice(0, 60);
    const description = String(body.description || '').trim().slice(0, 1500);
    const depIds = sanitizeDependencyIds(db, body.dependencyIds);
    const defaultQty = Math.max(1, Math.round(Number(body.defaultQty) || 1));
    const defaultTerm = String(body.defaultTerm || '12 bulan').trim().slice(0, 40) || '12 bulan';
    const defaultNotes = String(body.defaultNotes || '').trim().slice(0, 200);
    const sortOrder = Math.round(Number(body.sortOrder) || 0);

    const id = newId();
    const now = nowIso();
    db.prepare(`
      INSERT INTO product_modules (
        id, product_id, vendor, code, name, category, description,
        dependencies_json, default_qty, default_term, default_notes, sort_order, created_by, updated_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id, productRow?.id || null, vendor, code, name, category, description,
      JSON.stringify(depIds), defaultQty, defaultTerm, defaultNotes, sortOrder, user.id, user.id, now, now
    );

    recordAudit(db, { entityType: 'module', entityId: id, entityLabel: `${code} · ${name}`, action: 'created', user, summary: `Module baru ditambahkan (${vendor || category}).`, now });
    const created = listHydratedModules(db).find((m) => m.id === id);
    sendJson(res, 201, { module: created });
    return true;
  }

  const modMatch = pathname.match(/^\/api\/sizing\/modules\/([^/]+)$/);
  if (modMatch) {
    const { user } = requireAuth(db, req);
    const modId = decodeURIComponent(modMatch[1]);
    const existing = db.prepare('SELECT * FROM product_modules WHERE id = ?').get(modId);
    if (!existing) throw new HttpError(404, 'Module tidak ditemukan.');

    if (req.method === 'PATCH') {
      requireLeaderOrAdmin(user);
      const body = await readJsonBody(req);
      const code = body.code !== undefined ? String(body.code || '').trim().toUpperCase().slice(0, 60) : existing.code;
      const name = body.name !== undefined ? String(body.name || '').trim().slice(0, 120) : existing.name;
      if (code.length < 2) throw new HttpError(400, 'Kode module wajib minimal 2 karakter.');
      if (name.length < 2) throw new HttpError(400, 'Nama module wajib minimal 2 karakter.');
      const dup = db.prepare('SELECT id FROM product_modules WHERE LOWER(code) = LOWER(?) AND id != ?').get(code, modId);
      if (dup) throw new HttpError(409, 'Kode module tersebut sudah digunakan.');

      let nextProductId = existing.product_id;
      let productRow = null;
      if (body.productId !== undefined) {
        productRow = body.productId
          ? db.prepare('SELECT id, name, vendor FROM products WHERE id = ?').get(String(body.productId))
          : null;
        nextProductId = productRow?.id || null;
      }
      const vendor = body.vendor !== undefined
        ? (String(body.vendor || '').trim().slice(0, 80) || productRow?.vendor || productRow?.name || '')
        : existing.vendor;
      const category = body.category !== undefined ? String(body.category || '').trim().slice(0, 60) : existing.category;
      const description = body.description !== undefined ? String(body.description || '').trim().slice(0, 1500) : existing.description;
      const depIds = body.dependencyIds !== undefined
        ? sanitizeDependencyIds(db, body.dependencyIds, modId)
        : sanitizeDependencyIds(db, parseDepIds(existing.dependencies_json), modId);
      const defaultQty = body.defaultQty !== undefined ? Math.max(1, Math.round(Number(body.defaultQty) || 1)) : existing.default_qty;
      const defaultTerm = body.defaultTerm !== undefined ? (String(body.defaultTerm || '12 bulan').trim().slice(0, 40) || '12 bulan') : existing.default_term;
      const defaultNotes = body.defaultNotes !== undefined ? String(body.defaultNotes || '').trim().slice(0, 200) : existing.default_notes;
      const sortOrder = body.sortOrder !== undefined ? Math.round(Number(body.sortOrder) || 0) : existing.sort_order;
      const now = nowIso();

      db.prepare(`
        UPDATE product_modules
        SET product_id = ?, vendor = ?, code = ?, name = ?, category = ?, description = ?,
            dependencies_json = ?, default_qty = ?, default_term = ?, default_notes = ?, sort_order = ?, updated_by = ?, updated_at = ?
        WHERE id = ?
      `).run(
        nextProductId, vendor, code, name, category, description,
        JSON.stringify(depIds), defaultQty, defaultTerm, defaultNotes, sortOrder, user.id, now, modId
      );

      recordAudit(db, {
        entityType: 'module',
        entityId: modId,
        entityLabel: `${code} · ${name}`,
        action: 'updated',
        user,
        changes: diffFields(existing, { code, name, vendor, category, description, default_qty: defaultQty, default_term: defaultTerm }, [
          { key: 'code', label: 'Kode Module' },
          { key: 'name', label: 'Nama Module' },
          { key: 'vendor', label: 'Vendor' },
          { key: 'category', label: 'Kategori' },
          { key: 'description', label: 'Deskripsi' },
          { key: 'default_qty', label: 'Default Qty' },
          { key: 'default_term', label: 'Default Durasi' },
        ]),
        now,
      });

      const updated = listHydratedModules(db).find((m) => m.id === modId);
      sendJson(res, 200, { module: updated });
      return true;
    }

    if (req.method === 'DELETE') {
      requireLeaderOrAdmin(user);
      const now = nowIso();
      runInTransaction(db, () => {
        recordAudit(db, { entityType: 'module', entityId: modId, entityLabel: `${existing.code} · ${existing.name}`, action: 'deleted', user, summary: 'Module dihapus dari katalog.', now });
        db.prepare('DELETE FROM product_modules WHERE id = ?').run(modId);
        const others = db.prepare('SELECT id, dependencies_json FROM product_modules').all();
        const upd = db.prepare('UPDATE product_modules SET dependencies_json = ?, updated_at = ? WHERE id = ?');
        for (const o of others) {
          const deps = parseDepIds(o.dependencies_json);
          if (deps.includes(modId)) {
            upd.run(JSON.stringify(deps.filter((d) => d !== modId)), now, o.id);
          }
        }
      });
      sendJson(res, 200, { ok: true });
      return true;
    }
  }

  if (req.method === 'GET' && pathname === '/api/sizing') {
    requireAuth(db, req);
    const projectId = searchParams.get('projectId') || '';
    const rows = projectId
      ? db.prepare(`
          SELECT q.*, p.code AS project_code, p.title AS project_title, p.client_name,
                 pr.name AS product_name, u.name AS creator_name, uu.name AS updater_name
          FROM sizing_quotes q
          LEFT JOIN projects p ON p.id = q.project_id
          LEFT JOIN products pr ON pr.id = q.product_id
          LEFT JOIN users u ON u.id = q.created_by
          LEFT JOIN users uu ON uu.id = q.updated_by
          WHERE q.project_id = ?
          ORDER BY q.is_primary DESC, q.version_num DESC, q.created_at DESC
        `).all(projectId)
      : db.prepare(`
          SELECT q.*, p.code AS project_code, p.title AS project_title, p.client_name,
                 pr.name AS product_name, u.name AS creator_name, uu.name AS updater_name
          FROM sizing_quotes q
          LEFT JOIN projects p ON p.id = q.project_id
          LEFT JOIN products pr ON pr.id = q.product_id
          LEFT JOIN users u ON u.id = q.created_by
          LEFT JOIN users uu ON uu.id = q.updated_by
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
          bom_items_json, vm_specs_json, notes, created_by, updated_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id, code, projectId, productId, title.slice(0, 160), quoteType, versionNum,
        isPrimary ? 1 : 0, JSON.stringify(bomItems), JSON.stringify(vmSpecs),
        String(body.notes || '').trim().slice(0, 2000), user.id, user.id, now, now
      );
      recordAudit(db, { entityType: 'sizing_quote', entityId: id, entityLabel: `${code} · ${title}`, action: 'created', user, summary: `Quote v${versionNum} dibuat (${bomItems.length} module).`, now });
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
              bom_items_json = ?, vm_specs_json = ?, notes = ?, updated_by = ?, updated_at = ?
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
          user.id,
          now,
          quoteId
        );
        recordAudit(db, { entityType: 'sizing_quote', entityId: quoteId, entityLabel: `${existing.code} · ${body.title || existing.title}`, action: 'updated', user, summary: 'Quote BOM / Sizing diperbarui.', now });
      });
      sendJson(res, 200, { quote: getQuoteById(db, quoteId) });
      return true;
    }

    if (req.method === 'DELETE') {
      if (!isAdmin(user) && !isLeaderOrAdmin(user) && existing.created_by !== user.id) {
        throw new HttpError(403, 'Tidak diizinkan menghapus quote ini.');
      }
      recordAudit(db, { entityType: 'sizing_quote', entityId: quoteId, entityLabel: `${existing.code} · ${existing.title}`, action: 'deleted', user, summary: 'Quote BOM / Sizing dihapus.' });
      db.prepare('DELETE FROM sizing_quotes WHERE id = ?').run(quoteId);
      sendJson(res, 200, { ok: true });
      return true;
    }
  }

  return false;
}

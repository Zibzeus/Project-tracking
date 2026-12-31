import { diffFields, recordAudit } from './audit.mjs';
import { requireAuth, requireLeaderOrAdmin } from './auth.mjs';
import { runInTransaction } from './db.mjs';
import { decryptPii, encryptPii } from './pqc.mjs';
import { HttpError, newId, nowIso, readJsonBody, sendJson } from './utils.mjs';
import { computeDaysIdle, computeTeamWorkload } from './workload.mjs';

const VALID_PROFICIENCIES = ['primary', 'secondary'];
const CONTACT_ROLES = ['pm', 'principal_se', 'principal_sales'];

export function listStakeholderContacts(db) {
  const rows = db.prepare(`
    SELECT c.*, pr.name AS product_name, uc.name AS created_by_name, uu.name AS updated_by_name
    FROM stakeholder_contacts c
    LEFT JOIN products pr ON pr.id = c.product_id
    LEFT JOIN users uc ON uc.id = c.created_by
    LEFT JOIN users uu ON uu.id = c.updated_by
    ORDER BY c.is_active DESC, c.role_type ASC, c.name ASC
  `).all();
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    roleType: r.role_type,
    company: r.company || '',
    productId: r.product_id || null,
    productName: r.product_name || null,
    email: r.email ? decryptPii(r.email, `contacts:email:${r.id}`) : '',
    phone: r.phone ? decryptPii(r.phone, `contacts:phone:${r.id}`) : '',
    notes: r.notes || '',
    isActive: Boolean(r.is_active),
    createdByName: r.created_by_name || '',
    updatedByName: r.updated_by_name || r.created_by_name || '',
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

function listHydratedProducts(db) {
  const workload = computeTeamWorkload(db);
  const loadByUser = new Map(workload.members.map((m) => [m.userId, m]));

  const products = db.prepare(`
    SELECT pr.*, uc.name AS created_by_name, uu.name AS updated_by_name
    FROM products pr
    LEFT JOIN users uc ON uc.id = pr.created_by
    LEFT JOIN users uu ON uu.id = pr.updated_by
    ORDER BY pr.is_active DESC, pr.category ASC, pr.name ASC
  `).all();

  const specialistRows = db.prepare(`
    SELECT up.product_id, up.user_id, up.proficiency,
           u.name, u.email, u.role, u.is_active, u.max_load_capacity
    FROM user_products up
    JOIN users u ON u.id = up.user_id
    WHERE u.is_active = 1
    ORDER BY up.proficiency = 'primary' DESC, u.name ASC
  `).all();

  const projectRows = db.prepare(`
    SELECT pp.product_id,
           p.id, p.code, p.title, p.client_name, p.partner_name, p.track, p.stage,
           p.status, p.priority, p.progress, p.target_date, p.no_current_activity,
           p.last_activity_at, p.updated_at
    FROM project_products pp
    JOIN projects p ON p.id = pp.project_id
    ORDER BY p.status IN ('done', 'cancelled') ASC, p.updated_at DESC
  `).all();

  const memberRows = db.prepare(`
    SELECT pm.project_id, pm.user_id, pm.assignment_role, u.name
    FROM project_members pm
    JOIN users u ON u.id = pm.user_id
    ORDER BY pm.assignment_role = 'pic' DESC, u.name ASC
  `).all();

  const projectMembersMap = new Map();
  for (const m of memberRows) {
    if (!projectMembersMap.has(m.project_id)) projectMembersMap.set(m.project_id, []);
    projectMembersMap.get(m.project_id).push({
      userId: m.user_id,
      name: m.name,
      assignmentRole: m.assignment_role,
    });
  }

  const specialistMap = new Map();
  for (const s of specialistRows) {
    if (!specialistMap.has(s.product_id)) specialistMap.set(s.product_id, []);
    const wl = loadByUser.get(s.user_id);
    specialistMap.get(s.product_id).push({
      userId: s.user_id,
      name: s.name,
      email: s.email ? decryptPii(s.email, `users:email:${s.user_id}`) : '',
      role: s.role,
      proficiency: s.proficiency,
      totalLoad: wl?.totalLoad ?? 0,
      maxLoadCapacity: wl?.maxLoadCapacity ?? Number(s.max_load_capacity || 5.0),
      utilizationPct: wl?.utilizationPct ?? 0,
      loadLevel: wl?.loadLevel ?? 'light',
    });
  }

  const projectMap = new Map();
  for (const p of projectRows) {
    if (!projectMap.has(p.product_id)) projectMap.set(p.product_id, []);
    projectMap.get(p.product_id).push({
      id: p.id,
      code: p.code,
      title: p.title,
      clientName: decryptPii(p.client_name, `projects:client:${p.id}`),
      partnerName: p.partner_name ? decryptPii(p.partner_name, `projects:partner:${p.id}`) : '',
      track: p.track,
      stage: p.stage,
      status: p.status,
      priority: p.priority,
      progress: Number(p.progress),
      targetDate: p.target_date,
      noCurrentActivity: Boolean(p.no_current_activity),
      daysIdle: computeDaysIdle(p.last_activity_at || p.updated_at),
      members: projectMembersMap.get(p.id) || [],
    });
  }

  return products.map((prod) => {
    const specialists = specialistMap.get(prod.id) || [];
    const projects = projectMap.get(prod.id) || [];
    const activeProjects = projects.filter((p) => !['done', 'cancelled'].includes(p.status) && p.stage !== 'lost_dropped');
    const presalesCount = activeProjects.filter((p) => p.track === 'presales').length;
    const postsalesCount = activeProjects.filter((p) => p.track === 'postsales').length;

    let coverageRisk = 'healthy';
    if (specialists.length === 0) {
      coverageRisk = 'no_se';
    } else if (specialists.length === 1) {
      coverageRisk = 'single_se';
    } else if (specialists.every((s) => s.loadLevel === 'high' || s.loadLevel === 'overload')) {
      coverageRisk = 'all_busy';
    }

    return {
      id: prod.id,
      name: prod.name,
      vendor: prod.vendor,
      category: prod.category,
      description: prod.description,
      isActive: Boolean(prod.is_active),
      createdByName: prod.created_by_name || '',
      updatedByName: prod.updated_by_name || prod.created_by_name || '',
      createdAt: prod.created_at,
      updatedAt: prod.updated_at,
      specialists,
      projects,
      activeProjectCount: activeProjects.length,
      presalesCount,
      postsalesCount,
      coverageRisk,
    };
  });
}

function replaceSpecialists(db, productId, specialistsInput, now) {
  db.prepare('DELETE FROM user_products WHERE product_id = ?').run(productId);
  const insert = db.prepare(`
    INSERT OR REPLACE INTO user_products (user_id, product_id, proficiency, created_at)
    VALUES (?, ?, ?, ?)
  `);
  for (const item of specialistsInput) {
    if (!item || typeof item.userId !== 'string') continue;
    const exists = db.prepare('SELECT id FROM users WHERE id = ?').get(item.userId);
    if (!exists) continue;
    const prof = VALID_PROFICIENCIES.includes(item.proficiency) ? item.proficiency : 'primary';
    insert.run(item.userId, productId, prof, now);
  }
}

export async function handleProductRoutes(db, req, res, pathname) {
  if (req.method === 'GET' && pathname === '/api/products') {
    requireAuth(db, req);
    sendJson(res, 200, { products: listHydratedProducts(db) });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/products') {
    const { user } = requireAuth(db, req);
    requireLeaderOrAdmin(user);
    const body = await readJsonBody(req);
    const name = String(body.name || '').trim();
    if (name.length < 2 || name.length > 100) {
      throw new HttpError(400, 'Nama produk wajib 2–100 karakter.');
    }
    const vendor = String(body.vendor || '').trim().slice(0, 80);
    const category = String(body.category || 'Lainnya').trim().slice(0, 60) || 'Lainnya';
    const description = String(body.description || '').trim().slice(0, 1000);
    const dup = db.prepare('SELECT id FROM products WHERE LOWER(name) = LOWER(?)').get(name);
    if (dup) throw new HttpError(409, 'Nama produk tersebut sudah ada.');

    const id = newId();
    const now = nowIso();
    runInTransaction(db, () => {
      db.prepare(`
        INSERT INTO products (id, name, vendor, category, description, is_active, created_by, updated_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
      `).run(id, name, vendor, category, description, user.id, user.id, now, now);
      if (Array.isArray(body.specialists)) {
        replaceSpecialists(db, id, body.specialists, now);
      }
      recordAudit(db, { entityType: 'product', entityId: id, entityLabel: name, action: 'created', user, summary: `Produk ditambahkan (${vendor || category}).`, now });
    });

    const created = listHydratedProducts(db).find((p) => p.id === id);
    sendJson(res, 201, { product: created });
    return true;
  }

  const productMatch = pathname.match(/^\/api\/products\/([^/]+)$/);
  if (productMatch) {
    const { user } = requireAuth(db, req);
    const productId = decodeURIComponent(productMatch[1]);
    const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
    if (!existing) throw new HttpError(404, 'Produk tidak ditemukan.');

    if (req.method === 'PATCH') {
      requireLeaderOrAdmin(user);
      const body = await readJsonBody(req);
      const name = body.name !== undefined ? String(body.name).trim() : existing.name;
      if (name.length < 2 || name.length > 100) {
        throw new HttpError(400, 'Nama produk wajib 2–100 karakter.');
      }
      const dup = db.prepare('SELECT id FROM products WHERE LOWER(name) = LOWER(?) AND id != ?').get(name, productId);
      if (dup) throw new HttpError(409, 'Nama produk tersebut sudah dipakai.');
      const vendor = body.vendor !== undefined ? String(body.vendor).trim().slice(0, 80) : existing.vendor;
      const category = body.category !== undefined ? (String(body.category).trim().slice(0, 60) || 'Lainnya') : existing.category;
      const description = body.description !== undefined ? String(body.description).trim().slice(0, 1000) : existing.description;
      const isActive = body.isActive !== undefined ? (body.isActive ? 1 : 0) : existing.is_active;
      const now = nowIso();

      runInTransaction(db, () => {
        db.prepare(`
          UPDATE products SET name = ?, vendor = ?, category = ?, description = ?, is_active = ?, updated_by = ?, updated_at = ?
          WHERE id = ?
        `).run(name, vendor, category, description, isActive, user.id, now, productId);
        if (Array.isArray(body.specialists)) {
          replaceSpecialists(db, productId, body.specialists, now);
        }
        recordAudit(db, {
          entityType: 'product',
          entityId: productId,
          entityLabel: name,
          action: 'updated',
          user,
          changes: diffFields(existing, { name, vendor, category, description, is_active: isActive }, [
            { key: 'name', label: 'Nama Produk' },
            { key: 'vendor', label: 'Vendor' },
            { key: 'category', label: 'Kategori' },
            { key: 'description', label: 'Deskripsi' },
            { key: 'is_active', label: 'Aktif', format: (v) => (v ? 'Ya' : 'Tidak') },
          ]),
          now,
        });
      });

      const updated = listHydratedProducts(db).find((p) => p.id === productId);
      sendJson(res, 200, { product: updated });
      return true;
    }

    if (req.method === 'DELETE') {
      requireLeaderOrAdmin(user);
      recordAudit(db, { entityType: 'product', entityId: productId, entityLabel: existing.name, action: 'deleted', user, summary: 'Produk dihapus dari katalog.' });
      db.prepare('DELETE FROM products WHERE id = ?').run(productId);
      sendJson(res, 200, { ok: true });
      return true;
    }
  }

  if (req.method === 'GET' && pathname === '/api/contacts') {
    requireAuth(db, req);
    sendJson(res, 200, { contacts: listStakeholderContacts(db) });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/contacts') {
    const { user } = requireAuth(db, req);
    requireLeaderOrAdmin(user);
    const body = await readJsonBody(req);
    const name = String(body.name || '').trim();
    if (name.length < 2 || name.length > 120) {
      throw new HttpError(400, 'Nama PM / Principal wajib 2–120 karakter.');
    }
    const roleType = String(body.roleType || 'pm').trim();
    if (!CONTACT_ROLES.includes(roleType)) {
      throw new HttpError(400, 'Peran kontak tidak valid (pm, principal_se, principal_sales).');
    }
    const productId = body.productId && db.prepare('SELECT id FROM products WHERE id = ?').get(String(body.productId))
      ? String(body.productId) : null;
    const company = String(body.company || '').trim().slice(0, 120);
    const emailPlain = String(body.email || '').trim().slice(0, 160);
    const phonePlain = String(body.phone || '').trim().slice(0, 40);
    const notes = String(body.notes || '').trim().slice(0, 1000);
    const id = newId();
    const now = nowIso();
    db.prepare(`
      INSERT INTO stakeholder_contacts (id, name, role_type, company, product_id, email, phone, notes, is_active, created_by, updated_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
    `).run(
      id, name, roleType, company, productId,
      emailPlain ? encryptPii(emailPlain, `contacts:email:${id}`) : '',
      phonePlain ? encryptPii(phonePlain, `contacts:phone:${id}`) : '',
      notes, user.id, user.id, now, now
    );
    recordAudit(db, { entityType: 'contact', entityId: id, entityLabel: `${name} (${roleType})`, action: 'created', user, summary: `Menambah kontak ${roleType}: ${name}.`, now });
    const contact = listStakeholderContacts(db).find((c) => c.id === id);
    sendJson(res, 201, { contact });
    return true;
  }

  const contactMatch = pathname.match(/^\/api\/contacts\/([^/]+)$/);
  if (contactMatch) {
    const { user } = requireAuth(db, req);
    requireLeaderOrAdmin(user);
    const contactId = decodeURIComponent(contactMatch[1]);
    const existing = db.prepare('SELECT * FROM stakeholder_contacts WHERE id = ?').get(contactId);
    if (!existing) throw new HttpError(404, 'Kontak PM / Principal tidak ditemukan.');

    if (req.method === 'PATCH') {
      const body = await readJsonBody(req);
      const name = body.name !== undefined ? String(body.name).trim() : existing.name;
      if (name.length < 2 || name.length > 120) {
        throw new HttpError(400, 'Nama PM / Principal wajib 2–120 karakter.');
      }
      const roleType = body.roleType !== undefined ? String(body.roleType).trim() : existing.role_type;
      if (!CONTACT_ROLES.includes(roleType)) {
        throw new HttpError(400, 'Peran kontak tidak valid.');
      }
      const productId = body.productId !== undefined
        ? (body.productId && db.prepare('SELECT id FROM products WHERE id = ?').get(String(body.productId)) ? String(body.productId) : null)
        : existing.product_id;
      const company = body.company !== undefined ? String(body.company).trim().slice(0, 120) : existing.company;
      const encEmail = body.email !== undefined
        ? (String(body.email).trim() ? encryptPii(String(body.email).trim().slice(0, 160), `contacts:email:${contactId}`) : '')
        : existing.email;
      const encPhone = body.phone !== undefined
        ? (String(body.phone).trim() ? encryptPii(String(body.phone).trim().slice(0, 40), `contacts:phone:${contactId}`) : '')
        : existing.phone;
      const notes = body.notes !== undefined ? String(body.notes).trim().slice(0, 1000) : existing.notes;
      const isActive = body.isActive !== undefined ? (body.isActive ? 1 : 0) : existing.is_active;
      const now = nowIso();
      db.prepare(`
        UPDATE stakeholder_contacts
        SET name = ?, role_type = ?, company = ?, product_id = ?, email = ?, phone = ?, notes = ?, is_active = ?, updated_by = ?, updated_at = ?
        WHERE id = ?
      `).run(name, roleType, company, productId, encEmail, encPhone, notes, isActive, user.id, now, contactId);
      recordAudit(db, {
        entityType: 'contact',
        entityId: contactId,
        entityLabel: `${name} (${roleType})`,
        action: 'updated',
        user,
        changes: diffFields(existing, { name, role_type: roleType, company, is_active: isActive }, [
          { key: 'name', label: 'Nama' },
          { key: 'role_type', label: 'Peran' },
          { key: 'company', label: 'Perusahaan' },
          { key: 'is_active', label: 'Aktif', format: (v) => (v ? 'Ya' : 'Tidak') },
        ]),
        now,
      });
      const contact = listStakeholderContacts(db).find((c) => c.id === contactId);
      sendJson(res, 200, { contact });
      return true;
    }

    if (req.method === 'DELETE') {
      runInTransaction(db, () => {
        db.prepare('UPDATE projects SET pm_contact_id = NULL WHERE pm_contact_id = ?').run(contactId);
        db.prepare('DELETE FROM stakeholder_contacts WHERE id = ?').run(contactId);
        recordAudit(db, { entityType: 'contact', entityId: contactId, entityLabel: existing.name, action: 'deleted', user, summary: 'Kontak PM / Principal dihapus.' });
      });
      sendJson(res, 200, { ok: true });
      return true;
    }
  }

  return false;
}

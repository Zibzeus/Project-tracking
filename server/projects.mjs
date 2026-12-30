import { isAdmin, isLeaderOrAdmin, requireAuth } from './auth.mjs';
import { runInTransaction } from './db.mjs';
import { HttpError, isValidDateString, newId, nowIso, readJsonBody, sendJson } from './utils.mjs';
import { computeDaysIdle } from './workload.mjs';

export const PROJECT_TRACKS = ['presales', 'postsales'];
export const PRESALES_STAGES = ['discovery', 'demo_sizing', 'pov_proposal', 'rfp_negotiation', 'won_handover', 'lost_dropped'];
export const POSTSALES_STAGES = ['kickoff_handover', 'staging_transit', 'implementation', 'uat_bast', 'support_done'];
export const PROJECT_PHASES = ['presales', 'handover', 'postsales', 'support'];
export const PROJECT_STATUSES = ['planned', 'in_progress', 'blocked', 'on_hold', 'done', 'cancelled'];
export const PROJECT_PRIORITIES = ['low', 'medium', 'high', 'critical'];
export const ASSIGNMENT_ROLES = ['pic', 'sub_pic'];

function validStagesForTrack(track) {
  return track === 'postsales' ? POSTSALES_STAGES : PRESALES_STAGES;
}

function defaultStageForTrack(track) {
  return track === 'postsales' ? 'kickoff_handover' : 'discovery';
}

function syncPhaseFromTrackStage(track, stage) {
  if (track === 'presales') {
    if (stage === 'won_handover') return 'handover';
    return 'presales';
  }
  if (stage === 'kickoff_handover') return 'handover';
  if (stage === 'support_done') return 'support';
  return 'postsales';
}

export function getProjectMemberRole(db, projectId, userId) {
  const row = db.prepare(`
    SELECT assignment_role FROM project_members WHERE project_id = ? AND user_id = ?
  `).get(projectId, userId);
  return row ? row.assignment_role : null;
}

export function canEditProject(db, project, user) {
  if (isLeaderOrAdmin(user) || project.created_by === user.id) return true;
  return Boolean(getProjectMemberRole(db, project.id, user.id));
}

function generateProjectCode(db) {
  const year = new Date().getFullYear();
  const prefix = `PRJ-${year}-`;
  const rows = db.prepare('SELECT code FROM projects WHERE code LIKE ?').all(`${prefix}%`);
  let maxNum = 0;
  for (const row of rows) {
    const suffix = Number(row.code.slice(prefix.length));
    if (Number.isInteger(suffix) && suffix > maxNum) maxNum = suffix;
  }
  return `${prefix}${String(maxNum + 1).padStart(3, '0')}`;
}

function replaceProjectProducts(db, projectId, productIds, now) {
  db.prepare('DELETE FROM project_products WHERE project_id = ?').run(projectId);
  const insert = db.prepare(`
    INSERT OR IGNORE INTO project_products (project_id, product_id, created_at)
    VALUES (?, ?, ?)
  `);
  for (const rawId of productIds) {
    if (typeof rawId !== 'string' || !rawId.trim()) continue;
    const exists = db.prepare('SELECT id FROM products WHERE id = ?').get(rawId);
    if (exists) insert.run(projectId, rawId, now);
  }
}

function hydrateProjects(db, rows, currentUserId) {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const placeholders = ids.map(() => '?').join(',');

  const memberRows = db.prepare(`
    SELECT pm.project_id, pm.user_id, pm.assignment_role, pm.created_at,
           u.name, u.email, u.role
    FROM project_members pm
    JOIN users u ON u.id = pm.user_id
    WHERE pm.project_id IN (${placeholders})
    ORDER BY pm.assignment_role = 'pic' DESC, u.name ASC
  `).all(...ids);

  const productRows = db.prepare(`
    SELECT pp.project_id, pr.id, pr.name, pr.vendor, pr.category
    FROM project_products pp
    JOIN products pr ON pr.id = pp.product_id
    WHERE pp.project_id IN (${placeholders})
    ORDER BY pr.name ASC
  `).all(...ids);

  const docCounts = db.prepare(`
    SELECT project_id, COUNT(*) AS count, COALESCE(SUM(size_bytes), 0) AS total_bytes
    FROM project_documents
    WHERE project_id IN (${placeholders})
    GROUP BY project_id
  `).all(...ids);

  const latestUpdates = db.prepare(`
    SELECT pu.project_id, pu.note, pu.is_blocker, pu.created_at, u.name AS author_name
    FROM project_updates pu
    JOIN users u ON u.id = pu.user_id
    WHERE pu.id IN (
      SELECT id FROM (
        SELECT id, ROW_NUMBER() OVER (PARTITION BY project_id ORDER BY created_at DESC) AS rn
        FROM project_updates
        WHERE project_id IN (${placeholders})
      ) WHERE rn = 1
    )
  `).all(...ids);

  const memberMap = new Map();
  for (const m of memberRows) {
    if (!memberMap.has(m.project_id)) memberMap.set(m.project_id, []);
    memberMap.get(m.project_id).push({
      userId: m.user_id,
      name: m.name,
      email: m.email,
      userRole: m.role,
      assignmentRole: m.assignment_role,
      createdAt: m.created_at,
    });
  }

  const productMap = new Map();
  for (const pr of productRows) {
    if (!productMap.has(pr.project_id)) productMap.set(pr.project_id, []);
    productMap.get(pr.project_id).push({
      id: pr.id,
      name: pr.name,
      vendor: pr.vendor,
      category: pr.category,
    });
  }

  const docMap = new Map(docCounts.map((d) => [d.project_id, { count: Number(d.count), totalBytes: Number(d.total_bytes) }]));
  const updateMap = new Map(latestUpdates.map((u) => [u.project_id, {
    note: u.note,
    isBlocker: Boolean(u.is_blocker),
    createdAt: u.created_at,
    authorName: u.author_name,
  }]));

  return rows.map((row) => {
    const members = memberMap.get(row.id) || [];
    const myMembership = members.find((m) => m.userId === currentUserId) || null;
    const docs = docMap.get(row.id) || { count: 0, totalBytes: 0 };
    const track = PROJECT_TRACKS.includes(row.track) ? row.track : 'presales';
    const allowedStages = validStagesForTrack(track);
    const stage = allowedStages.includes(row.stage) ? row.stage : defaultStageForTrack(track);
    const lastActivityAt = row.last_activity_at || row.updated_at;
    return {
      id: row.id,
      code: row.code,
      title: row.title,
      clientName: row.client_name,
      partnerName: row.partner_name || '',
      description: row.description,
      track,
      stage,
      phase: row.phase,
      status: row.status,
      priority: row.priority,
      progress: Number(row.progress),
      nextAction: row.next_action || '',
      challenges: row.challenges || '',
      noCurrentActivity: Boolean(row.no_current_activity),
      lastActivityAt,
      handedOverAt: row.handed_over_at || null,
      daysIdle: computeDaysIdle(lastActivityAt),
      startDate: row.start_date,
      targetDate: row.target_date,
      createdBy: row.created_by,
      createdByName: row.creator_name || '',
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      members,
      products: productMap.get(row.id) || [],
      myAssignmentRole: myMembership ? myMembership.assignmentRole : null,
      documentCount: docs.count,
      documentBytes: docs.totalBytes,
      latestUpdate: updateMap.get(row.id) || null,
    };
  });
}

function getProjectDetail(db, projectId, currentUserId) {
  const row = db.prepare(`
    SELECT p.*, u.name AS creator_name
    FROM projects p
    LEFT JOIN users u ON u.id = p.created_by
    WHERE p.id = ?
  `).get(projectId);
  if (!row) return null;

  const [project] = hydrateProjects(db, [row], currentUserId);
  const updates = db.prepare(`
    SELECT pu.*, u.name AS author_name, u.role AS author_role
    FROM project_updates pu
    JOIN users u ON u.id = pu.user_id
    WHERE pu.project_id = ?
    ORDER BY pu.created_at DESC
  `).all(projectId).map((u) => ({
    id: u.id,
    projectId: u.project_id,
    userId: u.user_id,
    authorName: u.author_name,
    authorRole: u.author_role,
    note: u.note,
    isBlocker: Boolean(u.is_blocker),
    phaseSnapshot: u.phase_snapshot,
    statusSnapshot: u.status_snapshot,
    progressSnapshot: Number(u.progress_snapshot),
    createdAt: u.created_at,
  }));

  const documents = db.prepare(`
    SELECT pd.*, u.name AS uploader_name
    FROM project_documents pd
    JOIN users u ON u.id = pd.uploaded_by
    WHERE pd.project_id = ?
    ORDER BY pd.created_at DESC
  `).all(projectId).map((d) => ({
    id: d.id,
    projectId: d.project_id,
    uploadedBy: d.uploaded_by,
    uploaderName: d.uploader_name,
    category: d.category,
    versionNote: d.version_note,
    originalName: d.original_name,
    mimeType: d.mime_type,
    sizeBytes: Number(d.size_bytes),
    createdAt: d.created_at,
  }));

  return { project, updates, documents };
}

function validateEnum(value, allowed, label) {
  const text = String(value || '');
  if (!allowed.includes(text)) {
    throw new HttpError(400, `${label} tidak valid.`);
  }
  return text;
}

function validateProgress(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0 || num > 100) {
    throw new HttpError(400, 'Progress harus antara 0 sampai 100.');
  }
  return Math.round(num);
}

export async function handleProjectRoutes(db, req, res, pathname, searchParams, removeProjectFiles) {
  if (req.method === 'GET' && pathname === '/api/projects') {
    const { user } = requireAuth(db, req);
    const scope = searchParams.get('scope') || 'all';
    const track = searchParams.get('track') || '';
    const stage = searchParams.get('stage') || '';
    const phase = searchParams.get('phase') || '';
    const status = searchParams.get('status') || '';
    const productId = searchParams.get('productId') || '';
    const staleOnly = searchParams.get('staleOnly') === '1';
    const unassignedOnly = searchParams.get('unassignedOnly') === '1';
    const noActivityParam = searchParams.get('noActivity');
    const query = (searchParams.get('q') || '').trim().toLowerCase();

    const clauses = [];
    const params = [];

    if (scope === 'mine') {
      clauses.push('EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = p.id AND pm.user_id = ?)');
      params.push(user.id);
    }
    if (track && PROJECT_TRACKS.includes(track)) {
      clauses.push('p.track = ?');
      params.push(track);
    }
    if (stage) {
      clauses.push('p.stage = ?');
      params.push(stage);
    }
    if (phase && PROJECT_PHASES.includes(phase)) {
      clauses.push('p.phase = ?');
      params.push(phase);
    }
    if (status && PROJECT_STATUSES.includes(status)) {
      clauses.push('p.status = ?');
      params.push(status);
    }
    if (productId) {
      clauses.push('EXISTS (SELECT 1 FROM project_products pp WHERE pp.project_id = p.id AND pp.product_id = ?)');
      params.push(productId);
    }
    if (unassignedOnly) {
      clauses.push('NOT EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = p.id)');
    }
    if (noActivityParam === '1' || noActivityParam === '0') {
      clauses.push('p.no_current_activity = ?');
      params.push(Number(noActivityParam));
    }
    if (query) {
      clauses.push('(LOWER(p.title) LIKE ? OR LOWER(p.client_name) LIKE ? OR LOWER(p.partner_name) LIKE ? OR LOWER(p.code) LIKE ?)');
      const like = `%${query}%`;
      params.push(like, like, like, like);
    }

    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = db.prepare(`
      SELECT p.*, u.name AS creator_name
      FROM projects p
      LEFT JOIN users u ON u.id = p.created_by
      ${where}
      ORDER BY p.updated_at DESC
    `).all(...params);

    let hydrated = hydrateProjects(db, rows, user.id);
    if (staleOnly) {
      hydrated = hydrated.filter((p) => p.daysIdle > 7 && !['done', 'cancelled'].includes(p.status));
    }

    sendJson(res, 200, { projects: hydrated });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/projects') {
    const { user } = requireAuth(db, req);
    const body = await readJsonBody(req);
    const title = String(body.title || '').trim();
    const clientName = String(body.clientName || '').trim();
    if (title.length < 3 || title.length > 160) {
      throw new HttpError(400, 'Judul project wajib 3–160 karakter.');
    }
    if (clientName.length < 2 || clientName.length > 120) {
      throw new HttpError(400, 'Nama End-Customer/Client wajib diisi.');
    }
    const partnerName = String(body.partnerName || '').trim().slice(0, 120);
    const description = String(body.description || '').trim().slice(0, 4000);
    const nextAction = String(body.nextAction || '').trim().slice(0, 500);
    const challenges = String(body.challenges || '').trim().slice(0, 1500);
    const noCurrentActivity = Boolean(body.noCurrentActivity);

    const track = body.track
      ? validateEnum(body.track, PROJECT_TRACKS, 'Track')
      : (body.phase === 'postsales' || body.phase === 'support' ? 'postsales' : 'presales');
    const stage = body.stage
      ? validateEnum(body.stage, validStagesForTrack(track), 'Stage')
      : defaultStageForTrack(track);
    const phase = body.phase && PROJECT_PHASES.includes(body.phase)
      ? body.phase
      : syncPhaseFromTrackStage(track, stage);

    const status = body.status ? validateEnum(body.status, PROJECT_STATUSES, 'Status') : 'in_progress';
    const priority = body.priority ? validateEnum(body.priority, PROJECT_PRIORITIES, 'Prioritas') : 'medium';
    const progress = body.progress !== undefined ? validateProgress(body.progress) : 0;
    const startDate = body.startDate || null;
    const targetDate = body.targetDate || null;
    if (!isValidDateString(startDate) || !isValidDateString(targetDate)) {
      throw new HttpError(400, 'Format tanggal harus YYYY-MM-DD.');
    }

    const memberInputs = Array.isArray(body.members) ? body.members : [];
    const productIds = Array.isArray(body.productIds) ? body.productIds : [];
    const id = newId();
    const now = nowIso();

    const code = runInTransaction(db, () => {
      const nextCode = generateProjectCode(db);
      db.prepare(`
        INSERT INTO projects (
          id, code, title, client_name, partner_name, description, track, stage, phase,
          status, priority, progress, next_action, challenges, no_current_activity,
          last_activity_at, start_date, target_date, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id, nextCode, title, clientName, partnerName, description, track, stage, phase,
        status, priority, progress, nextAction, challenges, noCurrentActivity ? 1 : 0,
        now, startDate, targetDate, user.id, now, now
      );

      if (productIds.length) {
        replaceProjectProducts(db, id, productIds, now);
      }

      const insertMember = db.prepare(`
        INSERT OR REPLACE INTO project_members (project_id, user_id, assignment_role, added_by, created_at)
        VALUES (?, ?, ?, ?, ?)
      `);

      let creatorIncluded = false;
      for (const item of memberInputs) {
        if (!item || typeof item.userId !== 'string') continue;
        const targetUser = db.prepare('SELECT id FROM users WHERE id = ? AND is_active = 1').get(item.userId);
        if (!targetUser) continue;
        const assignmentRole = ASSIGNMENT_ROLES.includes(item.assignmentRole) ? item.assignmentRole : 'sub_pic';
        insertMember.run(id, targetUser.id, assignmentRole, user.id, now);
        if (targetUser.id === user.id) creatorIncluded = true;
      }
      if (!creatorIncluded && body.assignSelf !== false) {
        insertMember.run(id, user.id, 'pic', user.id, now);
      }

      db.prepare(`
        INSERT INTO project_updates (
          id, project_id, user_id, note, is_blocker, phase_snapshot, status_snapshot, progress_snapshot, created_at
        ) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?)
      `).run(newId(), id, user.id, `Project dibuat di ${track === 'postsales' ? 'Post-Sales' : 'Presales'} (${stage}).`, phase, status, progress, now);

      return nextCode;
    });

    const detail = getProjectDetail(db, id, user.id);
    sendJson(res, 201, { ...detail, code });
    return true;
  }

  const handoverMatch = pathname.match(/^\/api\/projects\/([^/]+)\/handover$/);
  if (req.method === 'POST' && handoverMatch) {
    const { user } = requireAuth(db, req);
    const projectId = decodeURIComponent(handoverMatch[1]);
    const existing = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId);
    if (!existing) throw new HttpError(404, 'Project tidak ditemukan.');
    if (!canEditProject(db, existing, user)) {
      throw new HttpError(403, 'Hanya Manager, Creator, PIC, atau Sub-PIC yang dapat melakukan handover.');
    }

    const body = await readJsonBody(req);
    const note = String(body.note || '').trim().slice(0, 1500) || 'Handover dari Presales ke Post-Sales dimulai.';
    const newMembers = Array.isArray(body.newMembers) ? body.newMembers : [];
    const now = nowIso();

    runInTransaction(db, () => {
      db.prepare(`
        UPDATE projects
        SET track = 'postsales', stage = 'kickoff_handover', phase = 'handover',
            status = 'in_progress', no_current_activity = 0, handed_over_at = ?,
            last_activity_at = ?, updated_at = ?
        WHERE id = ?
      `).run(now, now, now, projectId);

      const upsertMember = db.prepare(`
        INSERT INTO project_members (project_id, user_id, assignment_role, added_by, created_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(project_id, user_id) DO UPDATE SET assignment_role = excluded.assignment_role
      `);
      for (const item of newMembers) {
        if (!item || typeof item.userId !== 'string') continue;
        const target = db.prepare('SELECT id FROM users WHERE id = ? AND is_active = 1').get(item.userId);
        if (!target) continue;
        const role = ASSIGNMENT_ROLES.includes(item.assignmentRole) ? item.assignmentRole : 'pic';
        upsertMember.run(projectId, target.id, role, user.id, now);
      }

      db.prepare(`
        INSERT INTO project_updates (
          id, project_id, user_id, note, is_blocker, phase_snapshot, status_snapshot, progress_snapshot, created_at
        ) VALUES (?, ?, ?, ?, 0, 'handover', 'in_progress', ?, ?)
      `).run(newId(), projectId, user.id, `[HANDOVER → POST-SALES] ${note}`, existing.progress, now);
    });

    sendJson(res, 200, getProjectDetail(db, projectId, user.id));
    return true;
  }

  const touchMatch = pathname.match(/^\/api\/projects\/([^/]+)\/touch$/);
  if (req.method === 'POST' && touchMatch) {
    const { user } = requireAuth(db, req);
    const projectId = decodeURIComponent(touchMatch[1]);
    const existing = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId);
    if (!existing) throw new HttpError(404, 'Project tidak ditemukan.');
    if (!canEditProject(db, existing, user)) {
      throw new HttpError(403, 'Hanya Manager, Creator, PIC, atau Sub-PIC yang dapat memperbarui status project ini.');
    }

    const body = await readJsonBody(req);
    const note = String(body.note || '').trim().slice(0, 500);
    const now = nowIso();
    runInTransaction(db, () => {
      db.prepare('UPDATE projects SET last_activity_at = ?, updated_at = ? WHERE id = ?').run(now, now, projectId);
      if (note || !body.silent) {
        db.prepare(`
          INSERT INTO project_updates (
            id, project_id, user_id, note, is_blocker, phase_snapshot, status_snapshot, progress_snapshot, created_at
          ) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?)
        `).run(
          newId(),
          projectId,
          user.id,
          note || 'Pre-sync check: tidak ada perubahan.',
          existing.phase,
          existing.status,
          existing.progress,
          now
        );
      }
    });

    sendJson(res, 200, getProjectDetail(db, projectId, user.id));
    return true;
  }

  const projectMatch = pathname.match(/^\/api\/projects\/([^/]+)$/);
  if (projectMatch) {
    const { user } = requireAuth(db, req);
    const projectId = decodeURIComponent(projectMatch[1]);
    const existing = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId);
    if (!existing) {
      throw new HttpError(404, 'Project tidak ditemukan.');
    }

    if (req.method === 'GET') {
      sendJson(res, 200, getProjectDetail(db, projectId, user.id));
      return true;
    }

    if (req.method === 'PATCH') {
      if (!canEditProject(db, existing, user)) {
        throw new HttpError(403, 'Hanya Administrator, Leader Team, Creator, PIC, atau Sub-PIC yang dapat mengedit project ini.');
      }
      const body = await readJsonBody(req);
      const title = body.title !== undefined ? String(body.title).trim() : existing.title;
      const clientName = body.clientName !== undefined ? String(body.clientName).trim() : existing.client_name;
      if (title.length < 3 || title.length > 160) {
        throw new HttpError(400, 'Judul project wajib 3–160 karakter.');
      }
      if (clientName.length < 2 || clientName.length > 120) {
        throw new HttpError(400, 'Nama End-Customer/Client wajib diisi.');
      }
      const partnerName = body.partnerName !== undefined ? String(body.partnerName).trim().slice(0, 120) : (existing.partner_name || '');
      const description = body.description !== undefined ? String(body.description).trim().slice(0, 4000) : existing.description;
      const nextAction = body.nextAction !== undefined ? String(body.nextAction).trim().slice(0, 500) : (existing.next_action || '');
      const challenges = body.challenges !== undefined ? String(body.challenges).trim().slice(0, 1500) : (existing.challenges || '');
      const noCurrentActivity = body.noCurrentActivity !== undefined ? (body.noCurrentActivity ? 1 : 0) : existing.no_current_activity;

      const track = body.track !== undefined
        ? validateEnum(body.track, PROJECT_TRACKS, 'Track')
        : (PROJECT_TRACKS.includes(existing.track) ? existing.track : 'presales');
      const stage = body.stage !== undefined
        ? validateEnum(body.stage, validStagesForTrack(track), 'Stage')
        : (track !== existing.track ? defaultStageForTrack(track) : existing.stage);
      const phase = body.phase !== undefined
        ? validateEnum(body.phase, PROJECT_PHASES, 'Fase')
        : syncPhaseFromTrackStage(track, stage);

      const status = body.status !== undefined ? validateEnum(body.status, PROJECT_STATUSES, 'Status') : existing.status;
      const priority = body.priority !== undefined ? validateEnum(body.priority, PROJECT_PRIORITIES, 'Prioritas') : existing.priority;
      const progress = body.progress !== undefined ? validateProgress(body.progress) : existing.progress;
      const startDate = body.startDate !== undefined ? (body.startDate || null) : existing.start_date;
      const targetDate = body.targetDate !== undefined ? (body.targetDate || null) : existing.target_date;
      if (!isValidDateString(startDate) || !isValidDateString(targetDate)) {
        throw new HttpError(400, 'Format tanggal harus YYYY-MM-DD.');
      }

      const now = nowIso();
      runInTransaction(db, () => {
        db.prepare(`
          UPDATE projects
          SET title = ?, client_name = ?, partner_name = ?, description = ?, track = ?, stage = ?, phase = ?,
              status = ?, priority = ?, progress = ?, next_action = ?, challenges = ?,
              no_current_activity = ?, last_activity_at = ?, start_date = ?, target_date = ?, updated_at = ?
          WHERE id = ?
        `).run(
          title, clientName, partnerName, description, track, stage, phase,
          status, priority, progress, nextAction, challenges,
          noCurrentActivity, now, startDate, targetDate, now, projectId
        );

        if (Array.isArray(body.productIds)) {
          replaceProjectProducts(db, projectId, body.productIds, now);
        }

        const changes = [];
        if (stage !== existing.stage) changes.push(`stage ${existing.stage} → ${stage}`);
        if (status !== existing.status) changes.push(`status ${existing.status} → ${status}`);
        if (progress !== existing.progress) changes.push(`progress ${existing.progress}% → ${progress}%`);
        if (changes.length) {
          db.prepare(`
            INSERT INTO project_updates (
              id, project_id, user_id, note, is_blocker, phase_snapshot, status_snapshot, progress_snapshot, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            newId(),
            projectId,
            user.id,
            `Perubahan: ${changes.join(', ')}.`,
            status === 'blocked' ? 1 : 0,
            phase,
            status,
            progress,
            now
          );
        }
      });

      sendJson(res, 200, getProjectDetail(db, projectId, user.id));
      return true;
    }

    if (req.method === 'DELETE') {
      if (!isAdmin(user)) {
        throw new HttpError(403, 'Hanya Administrator yang boleh menghapus project.');
      }
      db.prepare('DELETE FROM projects WHERE id = ?').run(projectId);
      removeProjectFiles(projectId);
      sendJson(res, 200, { ok: true });
      return true;
    }
  }

  const membersMatch = pathname.match(/^\/api\/projects\/([^/]+)\/members$/);
  if (req.method === 'POST' && membersMatch) {
    const { user } = requireAuth(db, req);
    const projectId = decodeURIComponent(membersMatch[1]);
    const existing = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId);
    if (!existing) throw new HttpError(404, 'Project tidak ditemukan.');

    const body = await readJsonBody(req);
    const targetUserId = body.userId ? String(body.userId) : user.id;
    const assignmentRole = validateEnum(body.assignmentRole || 'sub_pic', ASSIGNMENT_ROLES, 'Peran PIC/Sub-PIC');
    const targetUser = db.prepare('SELECT id, name FROM users WHERE id = ? AND is_active = 1').get(targetUserId);
    if (!targetUser) throw new HttpError(404, 'Anggota tim tidak ditemukan atau nonaktif.');

    const now = nowIso();
    runInTransaction(db, () => {
      db.prepare(`
        INSERT INTO project_members (project_id, user_id, assignment_role, added_by, created_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(project_id, user_id) DO UPDATE SET assignment_role = excluded.assignment_role, added_by = excluded.added_by
      `).run(projectId, targetUserId, assignmentRole, user.id, now);
      db.prepare('UPDATE projects SET last_activity_at = ?, updated_at = ? WHERE id = ?').run(now, now, projectId);
      db.prepare(`
        INSERT INTO project_updates (
          id, project_id, user_id, note, is_blocker, phase_snapshot, status_snapshot, progress_snapshot, created_at
        ) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?)
      `).run(
        newId(),
        projectId,
        user.id,
        `${targetUser.name} ditetapkan sebagai ${assignmentRole === 'pic' ? 'PIC' : 'Sub-PIC'}.`,
        existing.phase,
        existing.status,
        existing.progress,
        now
      );
    });

    sendJson(res, 200, getProjectDetail(db, projectId, user.id));
    return true;
  }

  const memberDeleteMatch = pathname.match(/^\/api\/projects\/([^/]+)\/members\/([^/]+)$/);
  if (req.method === 'DELETE' && memberDeleteMatch) {
    const { user } = requireAuth(db, req);
    const projectId = decodeURIComponent(memberDeleteMatch[1]);
    const targetUserId = decodeURIComponent(memberDeleteMatch[2]);
    const existing = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId);
    if (!existing) throw new HttpError(404, 'Project tidak ditemukan.');

    const myRole = getProjectMemberRole(db, projectId, user.id);
    const allowed = isLeaderOrAdmin(user) || existing.created_by === user.id || myRole === 'pic' || targetUserId === user.id;
    if (!allowed) {
      throw new HttpError(403, 'Tidak memiliki izin menghapus anggota dari project ini.');
    }
    const now = nowIso();
    db.prepare('DELETE FROM project_members WHERE project_id = ? AND user_id = ?').run(projectId, targetUserId);
    db.prepare('UPDATE projects SET last_activity_at = ?, updated_at = ? WHERE id = ?').run(now, now, projectId);
    sendJson(res, 200, getProjectDetail(db, projectId, user.id));
    return true;
  }

  const updatesMatch = pathname.match(/^\/api\/projects\/([^/]+)\/updates$/);
  if (req.method === 'POST' && updatesMatch) {
    const { user } = requireAuth(db, req);
    const projectId = decodeURIComponent(updatesMatch[1]);
    const existing = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId);
    if (!existing) throw new HttpError(404, 'Project tidak ditemukan.');
    if (!canEditProject(db, existing, user)) {
      throw new HttpError(403, 'Hanya Manager, Creator, PIC, atau Sub-PIC yang dapat menambahkan update.');
    }

    const body = await readJsonBody(req);
    const note = String(body.note || '').trim();
    if (note.length < 2 || note.length > 4000) {
      throw new HttpError(400, 'Catatan update wajib 2–4000 karakter.');
    }
    const isBlocker = Boolean(body.isBlocker);
    const nextAction = body.nextAction !== undefined ? String(body.nextAction).trim().slice(0, 500) : (existing.next_action || '');
    const nextStage = body.stage ? validateEnum(body.stage, validStagesForTrack(existing.track), 'Stage') : existing.stage;
    const nextPhase = body.phase ? validateEnum(body.phase, PROJECT_PHASES, 'Fase') : syncPhaseFromTrackStage(existing.track, nextStage);
    const nextStatus = body.status
      ? validateEnum(body.status, PROJECT_STATUSES, 'Status')
      : (isBlocker ? 'blocked' : existing.status);
    const nextProgress = body.progress !== undefined ? validateProgress(body.progress) : existing.progress;
    const now = nowIso();

    runInTransaction(db, () => {
      db.prepare(`
        UPDATE projects SET stage = ?, phase = ?, status = ?, progress = ?, next_action = ?, last_activity_at = ?, updated_at = ?
        WHERE id = ?
      `).run(nextStage, nextPhase, nextStatus, nextProgress, nextAction, now, now, projectId);
      db.prepare(`
        INSERT INTO project_updates (
          id, project_id, user_id, note, is_blocker, phase_snapshot, status_snapshot, progress_snapshot, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(newId(), projectId, user.id, note, isBlocker ? 1 : 0, nextPhase, nextStatus, nextProgress, now);
    });

    sendJson(res, 201, getProjectDetail(db, projectId, user.id));
    return true;
  }

  return false;
}

import { diffFields, listEntityAudit, recordAudit } from './audit.mjs';
import { isAdmin, isLeaderOrAdmin, requireAuth, requireLeaderOrAdmin } from './auth.mjs';
import { runInTransaction } from './db.mjs';
import { decryptPii, encryptPii } from './pqc.mjs';
import { notifyLeaderBackupApproval, notifyRequesterBackupDecision } from './whatsapp.mjs';
import { HttpError, isValidDateString, newId, nowIso, readJsonBody, sendJson } from './utils.mjs';

function decClient(row) {
  return row?.client_name ? decryptPii(row.client_name, `projects:client:${row.id}`) : '';
}

function decPartner(row) {
  return row?.partner_name ? decryptPii(row.partner_name, `projects:partner:${row.id}`) : '';
}
import { computeDaysIdle } from './workload.mjs';

export const PROJECT_TRACKS = ['presales', 'postsales'];
export const PRESALES_STAGES = ['discovery', 'demo_sizing', 'pov_proposal', 'rfp_negotiation', 'won_handover', 'lost_dropped'];
export const POSTSALES_STAGES = ['kickoff_handover', 'staging_transit', 'implementation', 'uat_bast', 'support_done'];
export const PROJECT_PHASES = ['presales', 'handover', 'postsales', 'support'];
export const PROJECT_STATUSES = ['planned', 'in_progress', 'blocked', 'on_hold', 'done', 'cancelled'];
export const PROJECT_PRIORITIES = ['low', 'medium', 'high', 'critical'];
export const ASSIGNMENT_ROLES = ['pic', 'sub_pic'];
const CRITERIA_STATUSES = ['in_progress', 'passed', 'failed', 'blocked'];

const STAGE_LABEL_MAP = {
  discovery: 'Discovery',
  demo_sizing: 'Demo / Sizing',
  pov_proposal: 'PoV / Proposal',
  rfp_negotiation: 'RFP / Negosiasi',
  won_handover: 'Won (Siap Handover)',
  lost_dropped: 'Lost / Dropped',
  kickoff_handover: 'Kickoff / Handover',
  staging_transit: 'Staging / Transit',
  implementation: 'Implementation',
  uat_bast: 'UAT / BAST',
  support_done: 'Support / Done',
};

const PROJECT_AUDIT_FIELDS = [
  { key: 'title', label: 'Judul' },
  { key: 'client_name', label: 'Customer' },
  { key: 'partner_name', label: 'Partner' },
  { key: 'track', label: 'Track' },
  { key: 'stage', label: 'Stage', format: (v) => STAGE_LABEL_MAP[v] || v },
  { key: 'custom_stage', label: 'Custom Stage' },
  { key: 'status', label: 'Status' },
  { key: 'priority', label: 'Prioritas' },
  { key: 'progress', label: 'Progress', format: (v) => `${v}%` },
  { key: 'next_action', label: 'Next Action' },
  { key: 'challenges', label: 'Challenges' },
  { key: 'no_current_activity', label: 'No Activity', format: (v) => (v ? 'Ya' : 'Tidak') },
  { key: 'target_date', label: 'Target Date' },
];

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
    SELECT assignment_role FROM project_members
    WHERE project_id = ? AND user_id = ? AND approval_status = 'approved'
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
    SELECT pm.project_id, pm.user_id, pm.assignment_role, pm.approval_status, pm.added_by, pm.approval_note, pm.created_at,
           u.name, u.email, u.role,
           ab.name AS added_by_name,
           ap.name AS approved_by_name
    FROM project_members pm
    JOIN users u ON u.id = pm.user_id
    LEFT JOIN users ab ON ab.id = pm.added_by
    LEFT JOIN users ap ON ap.id = pm.approved_by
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

  const povRows = db.prepare(`
    SELECT pv.id, pv.project_id, pv.code, pv.stage, pv.custom_stage, pv.status, pv.license_expiry,
           du.name AS demo_unit_name
    FROM povs pv
    LEFT JOIN demo_units du ON du.id = pv.demo_unit_id
    WHERE pv.project_id IN (${placeholders})
    ORDER BY pv.status = 'active' DESC, pv.updated_at DESC
  `).all(...ids);

  const povMap = new Map();
  for (const pv of povRows) {
    if (!povMap.has(pv.project_id)) {
      povMap.set(pv.project_id, {
        id: pv.id,
        code: pv.code,
        stage: pv.stage,
        customStage: pv.custom_stage || '',
        status: pv.status,
        licenseExpiry: pv.license_expiry || null,
        demoUnitName: pv.demo_unit_name || null,
      });
    }
  }

  const memberMap = new Map();
  const pendingMemberMap = new Map();
  for (const m of memberRows) {
    const entry = {
      userId: m.user_id,
      name: m.name,
      email: m.email ? decryptPii(m.email, `users:email:${m.user_id}`) : '',
      userRole: m.role,
      assignmentRole: m.assignment_role,
      approvalStatus: m.approval_status || 'approved',
      addedBy: m.added_by || null,
      addedByName: m.added_by_name || '',
      approvedByName: m.approved_by_name || '',
      approvalNote: m.approval_note || '',
      createdAt: m.created_at,
    };
    if (entry.approvalStatus === 'pending') {
      if (!pendingMemberMap.has(m.project_id)) pendingMemberMap.set(m.project_id, []);
      pendingMemberMap.get(m.project_id).push(entry);
    } else {
      if (!memberMap.has(m.project_id)) memberMap.set(m.project_id, []);
      memberMap.get(m.project_id).push(entry);
    }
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

  const allContactRows = db.prepare(`
    SELECT c.id, c.name, c.role_type, c.company, c.product_id, pr.name AS product_name, c.email, c.phone
    FROM stakeholder_contacts c
    LEFT JOIN products pr ON pr.id = c.product_id
  `).all();
  const contactById = new Map(allContactRows.map((c) => [c.id, {
    id: c.id,
    name: c.name,
    roleType: c.role_type,
    company: c.company || '',
    productId: c.product_id || null,
    productName: c.product_name || null,
    email: c.email ? decryptPii(c.email, `contacts:email:${c.id}`) : '',
    phone: c.phone ? decryptPii(c.phone, `contacts:phone:${c.id}`) : '',
  }]));

  const ppRows = db.prepare(`
    SELECT project_id, contact_id FROM project_principals WHERE project_id IN (${placeholders})
  `).all(...ids);
  const principalsMap = new Map();
  for (const r of ppRows) {
    const info = contactById.get(r.contact_id);
    if (!info) continue;
    if (!principalsMap.has(r.project_id)) principalsMap.set(r.project_id, []);
    principalsMap.get(r.project_id).push(info);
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
      clientName: decClient(row),
      partnerName: decPartner(row),
      description: row.description,
      track,
      stage,
      customStage: row.custom_stage || '',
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
      updatedBy: row.updated_by || null,
      updatedByName: row.updater_name || row.creator_name || '',
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      members,
      pendingMembers: pendingMemberMap.get(row.id) || [],
      products: productMap.get(row.id) || [],
      pmContactId: row.pm_contact_id || null,
      pmContact: row.pm_contact_id ? (contactById.get(row.pm_contact_id) || null) : null,
      principals: principalsMap.get(row.id) || [],
      myAssignmentRole: myMembership ? myMembership.assignmentRole : null,
      documentCount: docs.count,
      documentBytes: docs.totalBytes,
      latestUpdate: updateMap.get(row.id) || null,
      linkedPov: povMap.get(row.id) || null,
    };
  });
}

function getProjectDetail(db, projectId, currentUserId) {
  const row = db.prepare(`
    SELECT p.*, u.name AS creator_name, uu.name AS updater_name
    FROM projects p
    LEFT JOIN users u ON u.id = p.created_by
    LEFT JOIN users uu ON uu.id = p.updated_by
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
    stageLabel: u.stage_label || '',
    nextActionSnapshot: u.next_action_snapshot || '',
    createdAt: u.created_at,
  }));

  const criteria = db.prepare(`
    SELECT pc.*, uc.name AS created_by_name, uu.name AS updated_by_name
    FROM project_criteria pc
    LEFT JOIN users uc ON uc.id = pc.created_by
    LEFT JOIN users uu ON uu.id = pc.updated_by
    WHERE pc.project_id = ?
    ORDER BY pc.created_at ASC
  `).all(projectId).map((c) => ({
    id: c.id,
    projectId: c.project_id,
    title: c.title,
    status: c.status,
    notes: c.notes || '',
    createdByName: c.created_by_name || '',
    updatedByName: c.updated_by_name || c.created_by_name || '',
    createdAt: c.created_at,
    updatedAt: c.updated_at,
  }));

  const auditLogs = listEntityAudit(db, 'project', projectId, 80);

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

  return { project, updates, documents, criteria, auditLogs };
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

function replaceProjectPrincipals(db, projectId, principalIds, now) {
  db.prepare('DELETE FROM project_principals WHERE project_id = ?').run(projectId);
  const uniqueIds = [...new Set(principalIds.filter((id) => typeof id === 'string' && id.trim()))];
  const existsStmt = db.prepare("SELECT id FROM stakeholder_contacts WHERE id = ? AND role_type IN ('principal_se','principal_sales')");
  const ins = db.prepare('INSERT OR IGNORE INTO project_principals (project_id, contact_id, created_at) VALUES (?, ?, ?)');
  for (const cid of uniqueIds) {
    if (existsStmt.get(cid)) ins.run(projectId, cid, now);
  }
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
    const pmId = searchParams.get('pmId') || '';
    const staleOnly = searchParams.get('staleOnly') === '1';
    const unassignedOnly = searchParams.get('unassignedOnly') === '1';
    const noActivityParam = searchParams.get('noActivity');
    const query = (searchParams.get('q') || '').trim().toLowerCase();

    const clauses = [];
    const params = [];

    if (scope === 'mine') {
      clauses.push("EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = p.id AND pm.user_id = ? AND pm.approval_status = 'approved')");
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
    if (pmId) {
      clauses.push('p.pm_contact_id = ?');
      params.push(pmId);
    }
    if (unassignedOnly) {
      clauses.push("NOT EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = p.id AND pm.approval_status = 'approved')");
    }
    if (noActivityParam === '1' || noActivityParam === '0') {
      clauses.push('p.no_current_activity = ?');
      params.push(Number(noActivityParam));
    }

    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = db.prepare(`
      SELECT p.*, u.name AS creator_name, uu.name AS updater_name
      FROM projects p
      LEFT JOIN users u ON u.id = p.created_by
      LEFT JOIN users uu ON uu.id = p.updated_by
      ${where}
      ORDER BY p.updated_at DESC
    `).all(...params);

    let hydrated = hydrateProjects(db, rows, user.id);
    if (query) {
      hydrated = hydrated.filter((p) =>
        p.title.toLowerCase().includes(query) ||
        p.clientName.toLowerCase().includes(query) ||
        p.partnerName.toLowerCase().includes(query) ||
        p.code.toLowerCase().includes(query)
      );
    }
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
    const principalIds = Array.isArray(body.principalIds) ? body.principalIds : [];
    const pmContactId = body.pmContactId && db.prepare("SELECT id FROM stakeholder_contacts WHERE id = ? AND role_type = 'pm'").get(String(body.pmContactId))
      ? String(body.pmContactId)
      : null;
    const id = newId();
    const now = nowIso();

    const customStage = String(body.customStage || '').trim().slice(0, 80);
    const code = runInTransaction(db, () => {
      const nextCode = generateProjectCode(db);
      const encClient = encryptPii(clientName, `projects:client:${id}`);
      const encPartner = partnerName ? encryptPii(partnerName, `projects:partner:${id}`) : '';
      db.prepare(`
        INSERT INTO projects (
          id, code, title, client_name, partner_name, description, track, stage, custom_stage, phase,
          status, priority, progress, next_action, challenges, no_current_activity,
          last_activity_at, start_date, target_date, pm_contact_id, created_by, updated_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id, nextCode, title, encClient, encPartner, description, track, stage, customStage, phase,
        status, priority, progress, nextAction, challenges, noCurrentActivity ? 1 : 0,
        now, startDate, targetDate, pmContactId, user.id, user.id, now, now
      );

      if (productIds.length) {
        replaceProjectProducts(db, id, productIds, now);
      }
      if (principalIds.length) {
        replaceProjectPrincipals(db, id, principalIds, now);
      }

      const insertMember = db.prepare(`
        INSERT OR REPLACE INTO project_members (
          project_id, user_id, assignment_role, added_by, approval_status, approved_by, approved_at, approval_note, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const pendingNotifyList = [];
      let creatorIncluded = false;
      let approvedSubPicCount = 0;
      const autoApproveAll = isLeaderOrAdmin(user);
      for (const item of memberInputs) {
        if (!item || typeof item.userId !== 'string') continue;
        const targetUser = db.prepare('SELECT id, name FROM users WHERE id = ? AND is_active = 1').get(item.userId);
        if (!targetUser) continue;
        const assignmentRole = ASSIGNMENT_ROLES.includes(item.assignmentRole) ? item.assignmentRole : 'sub_pic';
        const needsApproval = assignmentRole === 'sub_pic' && approvedSubPicCount >= 1 && !autoApproveAll;
        if (needsApproval) {
          insertMember.run(id, targetUser.id, assignmentRole, user.id, 'pending', null, null, '', now);
          pendingNotifyList.push(targetUser.name);
        } else {
          insertMember.run(id, targetUser.id, assignmentRole, user.id, 'approved', user.id, now, '', now);
          if (assignmentRole === 'sub_pic') approvedSubPicCount += 1;
        }
        if (targetUser.id === user.id) creatorIncluded = true;
      }
      if (!creatorIncluded && body.assignSelf !== false) {
        insertMember.run(id, user.id, 'pic', user.id, 'approved', user.id, now, '', now);
      }

      const stageLabel = customStage || STAGE_LABEL_MAP[stage] || stage;
      db.prepare(`
        INSERT INTO project_updates (
          id, project_id, user_id, note, is_blocker, phase_snapshot, status_snapshot, progress_snapshot,
          stage_label, next_action_snapshot, created_at
        ) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)
      `).run(newId(), id, user.id, `Project dibuat di ${track === 'postsales' ? 'Post-Sales' : 'Presales'} (${stageLabel}).`, phase, status, progress, stageLabel, nextAction, now);

      recordAudit(db, {
        entityType: 'project',
        entityId: id,
        entityLabel: `${nextCode} · ${clientName}`,
        action: 'created',
        user,
        summary: `Project baru dibuat di ${track === 'postsales' ? 'Post-Sales' : 'Presales'} (${stageLabel}).`,
        now,
      });

      return { nextCode, pendingNotifyList };
    });

    for (const candidateName of code.pendingNotifyList) {
      void notifyLeaderBackupApproval(db, {
        kind: 'project',
        code: code.nextCode,
        targetLabel: clientName,
        candidateName,
        requesterName: user.name,
      }).catch(() => {});
    }

    const detail = getProjectDetail(db, id, user.id);
    sendJson(res, 201, { ...detail, code: code.nextCode });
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
        SET track = 'postsales', stage = 'kickoff_handover', custom_stage = '', phase = 'handover',
            status = 'in_progress', no_current_activity = 0, handed_over_at = ?,
            last_activity_at = ?, updated_by = ?, updated_at = ?
        WHERE id = ?
      `).run(now, now, user.id, now, projectId);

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
          id, project_id, user_id, note, is_blocker, phase_snapshot, status_snapshot, progress_snapshot,
          stage_label, next_action_snapshot, created_at
        ) VALUES (?, ?, ?, ?, 0, 'handover', 'in_progress', ?, 'Kickoff / Handover', '', ?)
      `).run(newId(), projectId, user.id, `[HANDOVER → POST-SALES] ${note}`, existing.progress, now);

      recordAudit(db, {
        entityType: 'project',
        entityId: projectId,
        entityLabel: `${existing.code} · ${decClient(existing)}`,
        action: 'handover',
        user,
        changes: diffFields(existing, { ...existing, track: 'postsales', stage: 'kickoff_handover', status: 'in_progress' }, PROJECT_AUDIT_FIELDS),
        summary: note,
        now,
      });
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
      db.prepare('UPDATE projects SET last_activity_at = ?, updated_by = ?, updated_at = ? WHERE id = ?').run(now, user.id, now, projectId);
      if (note || !body.silent) {
        const stageLabel = existing.custom_stage || STAGE_LABEL_MAP[existing.stage] || existing.stage;
        db.prepare(`
          INSERT INTO project_updates (
            id, project_id, user_id, note, is_blocker, phase_snapshot, status_snapshot, progress_snapshot,
            stage_label, next_action_snapshot, created_at
          ) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, '', ?)
        `).run(
          newId(),
          projectId,
          user.id,
          note || 'Pre-sync check: tidak ada perubahan.',
          existing.phase,
          existing.status,
          existing.progress,
          stageLabel,
          now
        );
      }
      recordAudit(db, {
        entityType: 'project',
        entityId: projectId,
        entityLabel: `${existing.code} · ${decClient(existing)}`,
        action: 'touched',
        user,
        summary: note || 'Pre-sync check: tidak ada perubahan.',
        now,
      });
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
      const existingPlain = {
        ...existing,
        client_name: decClient(existing),
        partner_name: decPartner(existing),
      };
      const title = body.title !== undefined ? String(body.title).trim() : existing.title;
      const clientName = body.clientName !== undefined ? String(body.clientName).trim() : existingPlain.client_name;
      if (title.length < 3 || title.length > 160) {
        throw new HttpError(400, 'Judul project wajib 3–160 karakter.');
      }
      if (clientName.length < 2 || clientName.length > 120) {
        throw new HttpError(400, 'Nama End-Customer/Client wajib diisi.');
      }
      const partnerName = body.partnerName !== undefined ? String(body.partnerName).trim().slice(0, 120) : existingPlain.partner_name;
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
      const customStage = body.customStage !== undefined
        ? String(body.customStage || '').trim().slice(0, 80)
        : (body.stage !== undefined ? '' : (existing.custom_stage || ''));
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

      const afterRow = {
        title,
        client_name: clientName,
        partner_name: partnerName,
        track,
        stage,
        custom_stage: customStage,
        status,
        priority,
        progress,
        next_action: nextAction,
        challenges,
        no_current_activity: noCurrentActivity,
        target_date: targetDate,
      };
      const fieldChanges = diffFields(existingPlain, afterRow, PROJECT_AUDIT_FIELDS);
      const encClient = encryptPii(clientName, `projects:client:${projectId}`);
      const encPartner = partnerName ? encryptPii(partnerName, `projects:partner:${projectId}`) : '';

      const pmContactId = body.pmContactId !== undefined
        ? (body.pmContactId && db.prepare("SELECT id FROM stakeholder_contacts WHERE id = ? AND role_type = 'pm'").get(String(body.pmContactId))
          ? String(body.pmContactId)
          : null)
        : (existing.pm_contact_id || null);

      const now = nowIso();
      runInTransaction(db, () => {
        db.prepare(`
          UPDATE projects
          SET title = ?, client_name = ?, partner_name = ?, description = ?, track = ?, stage = ?, custom_stage = ?, phase = ?,
              status = ?, priority = ?, progress = ?, next_action = ?, challenges = ?,
              no_current_activity = ?, last_activity_at = ?, start_date = ?, target_date = ?, pm_contact_id = ?, updated_by = ?, updated_at = ?
          WHERE id = ?
        `).run(
          title, encClient, encPartner, description, track, stage, customStage, phase,
          status, priority, progress, nextAction, challenges,
          noCurrentActivity, now, startDate, targetDate, pmContactId, user.id, now, projectId
        );

        if (Array.isArray(body.productIds)) {
          replaceProjectProducts(db, projectId, body.productIds, now);
        }
        if (Array.isArray(body.principalIds)) {
          replaceProjectPrincipals(db, projectId, body.principalIds, now);
        }

        const changes = [];
        if (stage !== existing.stage) changes.push(`stage ${STAGE_LABEL_MAP[existing.stage] || existing.stage} → ${STAGE_LABEL_MAP[stage] || stage}`);
        if (customStage !== (existing.custom_stage || '') && customStage) changes.push(`custom stage → ${customStage}`);
        if (status !== existing.status) changes.push(`status ${existing.status} → ${status}`);
        if (progress !== existing.progress) changes.push(`progress ${existing.progress}% → ${progress}%`);
        if (changes.length) {
          const stageLabel = customStage || STAGE_LABEL_MAP[stage] || stage;
          db.prepare(`
            INSERT INTO project_updates (
              id, project_id, user_id, note, is_blocker, phase_snapshot, status_snapshot, progress_snapshot,
              stage_label, next_action_snapshot, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            newId(),
            projectId,
            user.id,
            `Perubahan: ${changes.join(', ')}.`,
            status === 'blocked' ? 1 : 0,
            phase,
            status,
            progress,
            stageLabel,
            nextAction !== existing.next_action ? nextAction : '',
            now
          );
        }

        if (fieldChanges.length > 0 || Array.isArray(body.productIds)) {
          recordAudit(db, {
            entityType: 'project',
            entityId: projectId,
            entityLabel: `${existing.code} · ${clientName}`,
            action: 'updated',
            user,
            changes: fieldChanges,
            summary: Array.isArray(body.productIds) && fieldChanges.length === 0 ? 'Daftar produk project diperbarui.' : '',
            now,
          });
        }
      });

      sendJson(res, 200, getProjectDetail(db, projectId, user.id));
      return true;
    }

    if (req.method === 'DELETE') {
      if (!isAdmin(user)) {
        throw new HttpError(403, 'Hanya Administrator yang boleh menghapus project.');
      }
      recordAudit(db, {
        entityType: 'project',
        entityId: projectId,
        entityLabel: `${existing.code} · ${decClient(existing)}`,
        action: 'deleted',
        user,
        summary: `Project "${existing.title}" dihapus beserta dokumennya.`,
      });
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

    const approvedSubPicCount = Number(
      db.prepare(`
        SELECT COUNT(*) AS c FROM project_members
        WHERE project_id = ? AND assignment_role = 'sub_pic' AND approval_status = 'approved' AND user_id != ?
      `).get(projectId, targetUserId)?.c || 0
    );
    const needsApproval = assignmentRole === 'sub_pic' && approvedSubPicCount >= 1 && !isLeaderOrAdmin(user);
    const reason = String(body.reason || '').trim().slice(0, 300);
    const now = nowIso();
    const roleText = assignmentRole === 'pic' ? 'PIC' : 'Sub-PIC';
    const clientPlain = decClient(existing);

    runInTransaction(db, () => {
      if (needsApproval) {
        db.prepare(`
          INSERT INTO project_members (
            project_id, user_id, assignment_role, added_by, approval_status, approved_by, approved_at, approval_note, created_at
          ) VALUES (?, ?, ?, ?, 'pending', NULL, NULL, ?, ?)
          ON CONFLICT(project_id, user_id) DO UPDATE SET
            assignment_role = excluded.assignment_role,
            added_by = excluded.added_by,
            approval_status = 'pending',
            approved_by = NULL,
            approved_at = NULL,
            approval_note = excluded.approval_note,
            created_at = excluded.created_at
        `).run(projectId, targetUserId, assignmentRole, user.id, reason, now);
        recordAudit(db, {
          entityType: 'project',
          entityId: projectId,
          entityLabel: `${existing.code} · ${clientPlain}`,
          action: 'member_requested',
          user,
          summary: `Mengajukan ${targetUser.name} sebagai Sub-PIC tambahan (menunggu approval Leader)${reason ? `: "${reason}"` : '.'}`,
          now,
        });
      } else {
        db.prepare(`
          INSERT INTO project_members (
            project_id, user_id, assignment_role, added_by, approval_status, approved_by, approved_at, approval_note, created_at
          ) VALUES (?, ?, ?, ?, 'approved', ?, ?, '', ?)
          ON CONFLICT(project_id, user_id) DO UPDATE SET
            assignment_role = excluded.assignment_role,
            added_by = excluded.added_by,
            approval_status = 'approved',
            approved_by = excluded.approved_by,
            approved_at = excluded.approved_at,
            approval_note = ''
        `).run(projectId, targetUserId, assignmentRole, user.id, user.id, now, now);
        db.prepare('UPDATE projects SET last_activity_at = ?, updated_by = ?, updated_at = ? WHERE id = ?').run(now, user.id, now, projectId);
        db.prepare(`
          INSERT INTO project_updates (
            id, project_id, user_id, note, is_blocker, phase_snapshot, status_snapshot, progress_snapshot,
            stage_label, next_action_snapshot, created_at
          ) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, '', ?)
        `).run(
          newId(),
          projectId,
          user.id,
          `${targetUser.name} ditetapkan sebagai ${roleText}.`,
          existing.phase,
          existing.status,
          existing.progress,
          existing.custom_stage || STAGE_LABEL_MAP[existing.stage] || existing.stage,
          now
        );
        recordAudit(db, {
          entityType: 'project',
          entityId: projectId,
          entityLabel: `${existing.code} · ${clientPlain}`,
          action: 'member_added',
          user,
          summary: `${targetUser.name} ditetapkan sebagai ${roleText}.`,
          now,
        });
      }
    });

    if (needsApproval) {
      void notifyLeaderBackupApproval(db, {
        kind: 'project',
        code: existing.code,
        targetLabel: clientPlain,
        candidateName: targetUser.name,
        requesterName: user.name,
        reason,
      }).catch(() => {});
    }

    sendJson(res, 200, { ...getProjectDetail(db, projectId, user.id), pendingApproval: needsApproval });
    return true;
  }

  const memberApproveMatch = pathname.match(/^\/api\/projects\/([^/]+)\/members\/([^/]+)\/approve$/);
  if (req.method === 'POST' && memberApproveMatch) {
    const { user } = requireAuth(db, req);
    requireLeaderOrAdmin(user);
    const projectId = decodeURIComponent(memberApproveMatch[1]);
    const targetUserId = decodeURIComponent(memberApproveMatch[2]);
    const existing = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId);
    if (!existing) throw new HttpError(404, 'Project tidak ditemukan.');
    const mem = db.prepare(`
      SELECT pm.*, u.name AS target_name
      FROM project_members pm
      JOIN users u ON u.id = pm.user_id
      WHERE pm.project_id = ? AND pm.user_id = ? AND pm.approval_status = 'pending'
    `).get(projectId, targetUserId);
    if (!mem) throw new HttpError(404, 'Pengajuan Sub-PIC pending tidak ditemukan.');

    const body = await readJsonBody(req);
    const decision = String(body.decision || '').trim();
    if (decision !== 'approve' && decision !== 'reject') {
      throw new HttpError(400, 'Keputusan harus approve atau reject.');
    }
    const note = String(body.note || '').trim().slice(0, 300);
    const now = nowIso();
    const clientPlain = decClient(existing);
    const approved = decision === 'approve';

    runInTransaction(db, () => {
      if (approved) {
        db.prepare(`
          UPDATE project_members
          SET approval_status = 'approved', approved_by = ?, approved_at = ?, approval_note = ?
          WHERE project_id = ? AND user_id = ?
        `).run(user.id, now, note || mem.approval_note || '', projectId, targetUserId);
        db.prepare('UPDATE projects SET last_activity_at = ?, updated_by = ?, updated_at = ? WHERE id = ?').run(now, user.id, now, projectId);
        db.prepare(`
          INSERT INTO project_updates (
            id, project_id, user_id, note, is_blocker, phase_snapshot, status_snapshot, progress_snapshot,
            stage_label, next_action_snapshot, created_at
          ) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, '', ?)
        `).run(
          newId(),
          projectId,
          user.id,
          `${mem.target_name} disetujui sebagai Sub-PIC tambahan oleh ${user.name}.`,
          existing.phase,
          existing.status,
          existing.progress,
          existing.custom_stage || STAGE_LABEL_MAP[existing.stage] || existing.stage,
          now
        );
        recordAudit(db, {
          entityType: 'project',
          entityId: projectId,
          entityLabel: `${existing.code} · ${clientPlain}`,
          action: 'member_approved',
          user,
          summary: `Menyetujui ${mem.target_name} sebagai Sub-PIC tambahan${note ? ` (${note})` : ''}.`,
          now,
        });
      } else {
        db.prepare('DELETE FROM project_members WHERE project_id = ? AND user_id = ?').run(projectId, targetUserId);
        recordAudit(db, {
          entityType: 'project',
          entityId: projectId,
          entityLabel: `${existing.code} · ${clientPlain}`,
          action: 'member_rejected',
          user,
          summary: `Menolak pengajuan ${mem.target_name} sebagai Sub-PIC tambahan${note ? ` (${note})` : ''}.`,
          now,
        });
      }
    });

    if (mem.added_by) {
      void notifyRequesterBackupDecision(db, {
        kind: 'project',
        code: existing.code,
        targetLabel: clientPlain,
        candidateName: mem.target_name,
        requesterId: mem.added_by,
        approved,
        actorName: user.name,
        note,
      }).catch(() => {});
    }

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
    const memberRow = db.prepare('SELECT added_by, approval_status FROM project_members WHERE project_id = ? AND user_id = ?').get(projectId, targetUserId);
    const isOwnPending = Boolean(memberRow && memberRow.approval_status === 'pending' && memberRow.added_by === user.id);
    const allowed = isLeaderOrAdmin(user) || existing.created_by === user.id || myRole === 'pic' || targetUserId === user.id || isOwnPending;
    if (!allowed) {
      throw new HttpError(403, 'Tidak memiliki izin menghapus anggota dari project ini.');
    }
    const targetName = db.prepare('SELECT name FROM users WHERE id = ?').get(targetUserId)?.name || targetUserId;
    const now = nowIso();
    runInTransaction(db, () => {
      db.prepare('DELETE FROM project_members WHERE project_id = ? AND user_id = ?').run(projectId, targetUserId);
      db.prepare('UPDATE projects SET last_activity_at = ?, updated_by = ?, updated_at = ? WHERE id = ?').run(now, user.id, now, projectId);
      recordAudit(db, {
        entityType: 'project',
        entityId: projectId,
        entityLabel: `${existing.code} · ${decClient(existing)}`,
        action: 'member_removed',
        user,
        summary: `${targetName} dilepas dari tim project.`,
        now,
      });
    });
    sendJson(res, 200, getProjectDetail(db, projectId, user.id));
    return true;
  }

  const critAddMatch = pathname.match(/^\/api\/projects\/([^/]+)\/criteria$/);
  if (req.method === 'POST' && critAddMatch) {
    const { user } = requireAuth(db, req);
    const projectId = decodeURIComponent(critAddMatch[1]);
    const existing = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId);
    if (!existing) throw new HttpError(404, 'Project tidak ditemukan.');
    if (!canEditProject(db, existing, user)) throw new HttpError(403, 'Tidak memiliki izin menambah kriteria di project ini.');
    const body = await readJsonBody(req);
    const title = String(body.title || '').trim().slice(0, 200);
    if (title.length < 2) throw new HttpError(400, 'Judul use case / kriteria wajib diisi.');
    const status = CRITERIA_STATUSES.includes(body.status) ? body.status : 'in_progress';
    const notes = String(body.notes || '').trim().slice(0, 1000);
    const now = nowIso();
    runInTransaction(db, () => {
      db.prepare(`
        INSERT INTO project_criteria (id, project_id, title, status, notes, created_by, updated_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(newId(), projectId, title, status, notes, user.id, user.id, now, now);
      db.prepare('UPDATE projects SET updated_by = ?, updated_at = ? WHERE id = ?').run(user.id, now, projectId);
      recordAudit(db, {
        entityType: 'project',
        entityId: projectId,
        entityLabel: `${existing.code} · ${decClient(existing)}`,
        action: 'criteria_updated',
        user,
        summary: `Menambah success criteria: "${title}".`,
        now,
      });
    });
    sendJson(res, 201, getProjectDetail(db, projectId, user.id));
    return true;
  }

  const critModMatch = pathname.match(/^\/api\/projects\/([^/]+)\/criteria\/([^/]+)$/);
  if (critModMatch) {
    const { user } = requireAuth(db, req);
    const projectId = decodeURIComponent(critModMatch[1]);
    const cid = decodeURIComponent(critModMatch[2]);
    const existing = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId);
    if (!existing) throw new HttpError(404, 'Project tidak ditemukan.');
    if (!canEditProject(db, existing, user)) throw new HttpError(403, 'Tidak memiliki izin mengubah kriteria di project ini.');
    const crit = db.prepare('SELECT * FROM project_criteria WHERE id = ? AND project_id = ?').get(cid, projectId);
    if (!crit) throw new HttpError(404, 'Kriteria tidak ditemukan.');
    const now = nowIso();

    if (req.method === 'PATCH') {
      const body = await readJsonBody(req);
      const nextTitle = body.title !== undefined ? String(body.title).trim().slice(0, 200) : crit.title;
      const nextStatus = body.status !== undefined && CRITERIA_STATUSES.includes(body.status) ? body.status : crit.status;
      const nextNotes = body.notes !== undefined ? String(body.notes).trim().slice(0, 1000) : crit.notes;
      runInTransaction(db, () => {
        db.prepare(`
          UPDATE project_criteria SET title = ?, status = ?, notes = ?, updated_by = ?, updated_at = ?
          WHERE id = ?
        `).run(nextTitle, nextStatus, nextNotes, user.id, now, cid);
        db.prepare('UPDATE projects SET updated_by = ?, updated_at = ? WHERE id = ?').run(user.id, now, projectId);
        recordAudit(db, {
          entityType: 'project',
          entityId: projectId,
          entityLabel: `${existing.code} · ${decClient(existing)}`,
          action: 'criteria_updated',
          user,
          changes: diffFields(crit, { title: nextTitle, status: nextStatus, notes: nextNotes }, [
            { key: 'title', label: 'Kriteria' },
            { key: 'status', label: 'Status Kriteria' },
            { key: 'notes', label: 'Catatan Kriteria' },
          ]),
          summary: `Memperbarui kriteria: "${nextTitle}".`,
          now,
        });
      });
      sendJson(res, 200, getProjectDetail(db, projectId, user.id));
      return true;
    }

    if (req.method === 'DELETE') {
      runInTransaction(db, () => {
        db.prepare('DELETE FROM project_criteria WHERE id = ?').run(cid);
        db.prepare('UPDATE projects SET updated_by = ?, updated_at = ? WHERE id = ?').run(user.id, now, projectId);
        recordAudit(db, {
          entityType: 'project',
          entityId: projectId,
          entityLabel: `${existing.code} · ${decClient(existing)}`,
          action: 'criteria_updated',
          user,
          summary: `Menghapus success criteria: "${crit.title}".`,
          now,
        });
      });
      sendJson(res, 200, getProjectDetail(db, projectId, user.id));
      return true;
    }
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
    const rawNote = String(body.note || '').trim().slice(0, 4000);
    const hasCustomStageInput = body.customStage !== undefined;
    const incomingCustomStage = hasCustomStageInput ? String(body.customStage || '').trim().slice(0, 80) : '';
    const nextActionProvided = body.nextAction !== undefined;
    const incomingNextAction = nextActionProvided ? String(body.nextAction || '').trim().slice(0, 1000) : '';
    const nextStage = body.stage ? validateEnum(body.stage, validStagesForTrack(existing.track), 'Stage') : existing.stage;
    const nextCustomStage = incomingCustomStage
      ? incomingCustomStage
      : (hasCustomStageInput || body.stage ? '' : (existing.custom_stage || ''));
    const stageChanged = nextStage !== existing.stage || nextCustomStage !== (existing.custom_stage || '');

    if (rawNote.length < 2 && incomingNextAction.length < 2 && !stageChanged) {
      throw new HttpError(400, 'Isi catatan update, next action, atau ubah stage terlebih dahulu.');
    }
    const stageLabel = nextCustomStage || STAGE_LABEL_MAP[nextStage] || nextStage;
    const note = rawNote || (incomingNextAction ? `Update next action pada stage ${stageLabel}.` : `Stage diperbarui ke ${stageLabel}.`);
    const isBlocker = Boolean(body.isBlocker);
    const nextAction = nextActionProvided ? (incomingNextAction || existing.next_action || '') : (existing.next_action || '');
    const nextPhase = body.phase ? validateEnum(body.phase, PROJECT_PHASES, 'Fase') : syncPhaseFromTrackStage(existing.track, nextStage);
    const nextStatus = body.status
      ? validateEnum(body.status, PROJECT_STATUSES, 'Status')
      : (isBlocker ? 'blocked' : existing.status);
    const nextProgress = body.progress !== undefined ? validateProgress(body.progress) : existing.progress;
    const now = nowIso();

    runInTransaction(db, () => {
      db.prepare(`
        UPDATE projects SET stage = ?, custom_stage = ?, phase = ?, status = ?, progress = ?, next_action = ?, last_activity_at = ?, updated_by = ?, updated_at = ?
        WHERE id = ?
      `).run(nextStage, nextCustomStage, nextPhase, nextStatus, nextProgress, nextAction, now, user.id, now, projectId);
      db.prepare(`
        INSERT INTO project_updates (
          id, project_id, user_id, note, is_blocker, phase_snapshot, status_snapshot, progress_snapshot,
          stage_label, next_action_snapshot, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        newId(), projectId, user.id, note, isBlocker ? 1 : 0, nextPhase, nextStatus, nextProgress,
        stageLabel, incomingNextAction, now
      );
      recordAudit(db, {
        entityType: 'project',
        entityId: projectId,
        entityLabel: `${existing.code} · ${decClient(existing)}`,
        action: 'logged',
        user,
        changes: diffFields(existing, {
          ...existing,
          stage: nextStage,
          custom_stage: nextCustomStage,
          status: nextStatus,
          progress: nextProgress,
          next_action: nextAction,
        }, PROJECT_AUDIT_FIELDS),
        summary: note.slice(0, 220),
        now,
      });
    });

    sendJson(res, 201, getProjectDetail(db, projectId, user.id));
    return true;
  }

  return false;
}

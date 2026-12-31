import { requireAuth } from './auth.mjs';
import { config } from './config.mjs';
import { decryptPii } from './pqc.mjs';
import { sendJson } from './utils.mjs';

const ROLE_WEIGHT = {
  pic: 1.0,
  sub_pic: 0.5,
};

const PRIORITY_MULTIPLIER = {
  critical: 1.5,
  high: 1.25,
  medium: 1.0,
  low: 0.75,
};

function round2(num) {
  return Math.round(num * 100) / 100;
}

export function computeDaysIdle(isoTimestamp, timezone = config.defaultTimezone) {
  if (!isoTimestamp) return 0;
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const todayStr = formatter.format(new Date());
  const targetStr = formatter.format(new Date(isoTimestamp));
  const todayMs = new Date(`${todayStr}T00:00:00Z`).getTime();
  const targetMs = new Date(`${targetStr}T00:00:00Z`).getTime();
  if (Number.isNaN(todayMs) || Number.isNaN(targetMs)) return 0;
  return Math.max(0, Math.round((todayMs - targetMs) / 86400000));
}

export function classifyLoadLevel(utilizationPct) {
  if (utilizationPct > 100) return 'overload';
  if (utilizationPct >= 81) return 'high';
  if (utilizationPct >= 50) return 'optimal';
  return 'light';
}

export function computeTeamWorkload(db) {
  const users = db.prepare(`
    SELECT id, name, email, role, secondary_role, is_active, max_load_capacity
    FROM users
    WHERE is_active = 1
    ORDER BY CASE role WHEN 'administrator' THEN 1 WHEN 'leader_team' THEN 2 ELSE 3 END, name ASC
  `).all();

  const userProductsRows = db.prepare(`
    SELECT up.user_id, up.proficiency, pr.id AS product_id, pr.name, pr.vendor, pr.category
    FROM user_products up
    JOIN products pr ON pr.id = up.product_id
    WHERE pr.is_active = 1
    ORDER BY up.proficiency = 'primary' DESC, pr.name ASC
  `).all();

  const userProductMap = new Map();
  for (const row of userProductsRows) {
    if (!userProductMap.has(row.user_id)) userProductMap.set(row.user_id, []);
    userProductMap.get(row.user_id).push({
      productId: row.product_id,
      name: row.name,
      vendor: row.vendor,
      category: row.category,
      proficiency: row.proficiency,
    });
  }

  const activeProjects = db.prepare(`
    SELECT id, code, title, client_name, partner_name, track, stage, status, priority,
           progress, no_current_activity, last_activity_at, updated_at, target_date
    FROM projects
    WHERE status NOT IN ('done', 'cancelled', 'on_hold')
      AND no_current_activity = 0
      AND stage != 'lost_dropped'
    ORDER BY priority = 'critical' DESC, priority = 'high' DESC, updated_at DESC
  `).all();

  const projectProductRows = db.prepare(`
    SELECT pp.project_id, pr.id AS product_id, pr.name, pr.vendor, pr.category
    FROM project_products pp
    JOIN products pr ON pr.id = pp.product_id
    ORDER BY pr.name ASC
  `).all();

  const projectProductMap = new Map();
  for (const row of projectProductRows) {
    if (!projectProductMap.has(row.project_id)) projectProductMap.set(row.project_id, []);
    projectProductMap.get(row.project_id).push({
      id: row.product_id,
      name: row.name,
      vendor: row.vendor,
      category: row.category,
    });
  }

  const memberAssignments = db.prepare(`
    SELECT pm.project_id, pm.user_id, pm.assignment_role
    FROM project_members pm
    WHERE pm.approval_status = 'approved'
  `).all();

  const projectMemberMap = new Map();
  for (const m of memberAssignments) {
    if (!projectMemberMap.has(m.project_id)) projectMemberMap.set(m.project_id, []);
    projectMemberMap.get(m.project_id).push(m);
  }

  const memberBuckets = new Map();
  for (const u of users) {
    const cap = Number(u.max_load_capacity) > 0 ? Number(u.max_load_capacity) : 5.0;
    memberBuckets.set(u.id, {
      userId: u.id,
      name: u.name,
      email: u.email ? decryptPii(u.email, `users:email:${u.id}`) : '',
      role: u.role,
      secondaryRole: u.secondary_role || null,
      maxLoadCapacity: cap,
      presalesLoad: 0,
      presalesCount: 0,
      postsalesLoad: 0,
      postsalesCount: 0,
      blockedCount: 0,
      staleCount: 0,
      products: userProductMap.get(u.id) || [],
      assignments: [],
    });
  }

  const unassignedProjects = [];

  for (const p of activeProjects) {
    const pMembers = projectMemberMap.get(p.id) || [];
    const daysIdle = computeDaysIdle(p.last_activity_at || p.updated_at);
    const pProducts = projectProductMap.get(p.id) || [];
    const multiplier = PRIORITY_MULTIPLIER[p.priority] ?? 1.0;

    if (pMembers.length === 0) {
      unassignedProjects.push({
        id: p.id,
        code: p.code,
        title: p.title,
        clientName: decryptPii(p.client_name, `projects:client:${p.id}`),
        partnerName: p.partner_name ? decryptPii(p.partner_name, `projects:partner:${p.id}`) : '',
        track: p.track,
        stage: p.stage,
        status: p.status,
        priority: p.priority,
        daysIdle,
        products: pProducts,
      });
      continue;
    }

    for (const pm of pMembers) {
      const bucket = memberBuckets.get(pm.user_id);
      if (!bucket) continue;
      const roleWeight = ROLE_WEIGHT[pm.assignment_role] ?? 0.5;
      const points = round2(roleWeight * multiplier);
      if (p.track === 'postsales') {
        bucket.postsalesLoad = round2(bucket.postsalesLoad + points);
        bucket.postsalesCount += 1;
      } else {
        bucket.presalesLoad = round2(bucket.presalesLoad + points);
        bucket.presalesCount += 1;
      }
      if (p.status === 'blocked') bucket.blockedCount += 1;
      if (daysIdle > 7) bucket.staleCount += 1;

      bucket.assignments.push({
        projectId: p.id,
        code: p.code,
        title: p.title,
        clientName: decryptPii(p.client_name, `projects:client:${p.id}`),
        partnerName: p.partner_name ? decryptPii(p.partner_name, `projects:partner:${p.id}`) : '',
        track: p.track,
        stage: p.stage,
        status: p.status,
        priority: p.priority,
        progress: Number(p.progress),
        assignmentRole: pm.assignment_role,
        roleWeight,
        multiplier,
        points,
        daysIdle,
        targetDate: p.target_date,
        products: pProducts,
      });
    }
  }

  const members = [...memberBuckets.values()].map((m) => {
    const totalLoad = round2(m.presalesLoad + m.postsalesLoad);
    const utilizationPct = m.maxLoadCapacity > 0 ? Math.round((totalLoad / m.maxLoadCapacity) * 100) : 0;
    const loadLevel = classifyLoadLevel(utilizationPct);
    m.assignments.sort((a, b) => b.points - a.points || b.daysIdle - a.daysIdle);
    return {
      ...m,
      totalLoad,
      utilizationPct,
      loadLevel,
    };
  }).sort((a, b) => b.utilizationPct - a.utilizationPct || b.totalLoad - a.totalLoad);

  const avgUtilizationPct = members.length
    ? Math.round(members.reduce((sum, m) => sum + m.utilizationPct, 0) / members.length)
    : 0;

  return {
    formula: {
      roleWeight: ROLE_WEIGHT,
      priorityMultiplier: PRIORITY_MULTIPLIER,
      thresholds: { light: '<50%', optimal: '50-80%', high: '81-100%', overload: '>100%' },
    },
    summary: {
      avgUtilizationPct,
      overloadCount: members.filter((m) => m.loadLevel === 'overload').length,
      highCount: members.filter((m) => m.loadLevel === 'high').length,
      optimalCount: members.filter((m) => m.loadLevel === 'optimal').length,
      lightCount: members.filter((m) => m.loadLevel === 'light').length,
      unassignedCount: unassignedProjects.length,
    },
    members,
    unassignedProjects,
  };
}

export async function handleWorkloadRoutes(db, req, res, pathname) {
  if (req.method === 'GET' && pathname === '/api/workload') {
    requireAuth(db, req);
    sendJson(res, 200, computeTeamWorkload(db));
    return true;
  }
  return false;
}

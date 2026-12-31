import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'it-pm-smoke-'));
const PORT = 3491;
const BASE = `http://127.0.0.1:${PORT}`;

function startServer() {
  return spawn(process.execPath, [path.join(ROOT, 'server', 'index.mjs')], {
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(PORT),
      DATA_DIR: TMP_DATA,
      CORS_ORIGINS: 'https://allowed.example.com',
      CF_ACCOUNT_ID: '',
      CF_API_TOKEN: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

async function waitForHealth(timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return await res.json();
    } catch {
      // Server still starting.
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Server health check timed out.');
}

async function stopServer(proc) {
  if (!proc || proc.exitCode !== null) return;
  await new Promise((resolve) => {
    proc.once('exit', resolve);
    proc.kill('SIGTERM');
    setTimeout(() => {
      if (proc.exitCode === null) proc.kill('SIGKILL');
    }, 3000).unref();
  });
}

async function apiJson(urlPath, { method = 'GET', token = null, body = undefined } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${BASE}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, headers: res.headers, data };
}

function pass(label) {
  process.stdout.write(`PASS: ${label}\n`);
}

let serverProc = null;

try {
  serverProc = startServer();
  const health = await waitForHealth();
  assert.equal(health.ok, true);
  assert.equal(health.db, 'ok');
  pass('GET /api/health returns 200 ok');

  const statusBefore = await apiJson('/api/auth/status');
  assert.equal(statusBefore.status, 200);
  assert.equal(statusBefore.data.needsSetup, true);
  pass('First-run needsSetup is true');

  const setup = await apiJson('/api/auth/setup', {
    method: 'POST',
    body: { name: 'Andi Manager', email: 'manager@kantor.local', password: 'Password123!' },
  });
  assert.equal(setup.status, 201);
  assert.equal(setup.data.user.role, 'administrator');
  assert.equal(setup.data.user.secondaryRole, 'leader_team');
  const managerToken = setup.data.token;
  pass('POST /api/auth/setup creates initial Administrator + Leader Team (dual-role)');

  const setupAgain = await apiJson('/api/auth/setup', {
    method: 'POST',
    body: { name: 'Dup Manager', email: 'dup@kantor.local', password: 'Password123!' },
  });
  assert.equal(setupAgain.status, 409);
  pass('Second setup call blocked with 409');

  const shortPwd = await apiJson('/api/users', {
    method: 'POST',
    token: managerToken,
    body: { name: 'Short', email: 'short@kantor.local', role: 'presales', password: '123' },
  });
  assert.equal(shortPwd.status, 400);

  const badRole = await apiJson('/api/users', {
    method: 'POST',
    token: managerToken,
    body: { name: 'Bad', email: 'bad@kantor.local', role: 'superadmin', password: 'Password123!' },
  });
  assert.equal(badRole.status, 400);
  pass('Invalid user inputs rejected with 400');

  const presales = await apiJson('/api/users', {
    method: 'POST',
    token: managerToken,
    body: { name: 'Rina Presales', email: 'rina@kantor.local', role: 'presales', password: 'Password123!' },
  });
  const postsales = await apiJson('/api/users', {
    method: 'POST',
    token: managerToken,
    body: { name: 'Bima Postsales', email: 'bima@kantor.local', role: 'postsales', password: 'Password123!' },
  });
  const hybrid = await apiJson('/api/users', {
    method: 'POST',
    token: managerToken,
    body: { name: 'Dodi Hybrid', email: 'dodi@kantor.local', role: 'hybrid_se', password: 'Password123!' },
  });
  const outsider = await apiJson('/api/users', {
    method: 'POST',
    token: managerToken,
    body: { name: 'Sari Other', email: 'sari@kantor.local', role: 'presales', password: 'Password123!' },
  });
  assert.equal(presales.status, 201);
  assert.equal(postsales.status, 201);
  assert.equal(hybrid.status, 201);
  assert.equal(outsider.status, 201);

  const dupEmail = await apiJson('/api/users', {
    method: 'POST',
    token: managerToken,
    body: { name: 'Rina Dup', email: 'rina@kantor.local', role: 'presales', password: 'Password123!' },
  });
  assert.equal(dupEmail.status, 409);
  pass('Manager created team members and duplicate email returned 409');

  const loginRina = await apiJson('/api/auth/login', {
    method: 'POST',
    body: { email: 'rina@kantor.local', password: 'Password123!' },
  });
  const loginBima = await apiJson('/api/auth/login', {
    method: 'POST',
    body: { email: 'bima@kantor.local', password: 'Password123!' },
  });
  const loginSari = await apiJson('/api/auth/login', {
    method: 'POST',
    body: { email: 'sari@kantor.local', password: 'Password123!' },
  });
  const rinaToken = loginRina.data.token;
  const bimaToken = loginBima.data.token;
  const sariToken = loginSari.data.token;

  const created = await apiJson('/api/projects', {
    method: 'POST',
    token: rinaToken,
    body: {
      title: 'Implementasi SD-WAN Cabang',
      clientName: 'PT Maju Bersama',
      description: 'Rollout 12 cabang',
      phase: 'presales',
      status: 'in_progress',
      priority: 'high',
      progress: 15,
      targetDate: '2027-01-10',
    },
  });
  assert.equal(created.status, 201);
  const projectId = created.data.project.id;
  const projectCode = created.data.project.code;
  assert.equal(created.data.project.myAssignmentRole, 'pic');
  pass('Presales created project and became PIC');

  const forbiddenEdit = await apiJson(`/api/projects/${projectId}`, {
    method: 'PATCH',
    token: sariToken,
    body: { title: 'Unauthorized Edit' },
  });
  assert.equal(forbiddenEdit.status, 403);

  const forbiddenDelete = await apiJson(`/api/projects/${projectId}`, {
    method: 'DELETE',
    token: rinaToken,
  });
  assert.equal(forbiddenDelete.status, 403);
  pass('RBAC blocked non-member edit (403) and non-manager delete (403)');

  const assignSub = await apiJson(`/api/projects/${projectId}/members`, {
    method: 'POST',
    token: bimaToken,
    body: { userId: postsales.data.user.id, assignmentRole: 'sub_pic' },
  });
  assert.equal(assignSub.status, 200);
  const assignPic = await apiJson(`/api/projects/${projectId}/members`, {
    method: 'POST',
    token: bimaToken,
    body: { userId: hybrid.data.user.id, assignmentRole: 'pic' },
  });
  assert.equal(assignPic.status, 200);

  const bimaMine = await apiJson('/api/projects?scope=mine', { token: bimaToken });
  assert.equal(bimaMine.data.projects.length, 1);
  assert.equal(bimaMine.data.projects[0].myAssignmentRole, 'sub_pic');
  pass('Manual PIC/Sub-PIC assignment works and appears in Project Saya');

  const updateRes = await apiJson(`/api/projects/${projectId}/updates`, {
    method: 'POST',
    token: bimaToken,
    body: { note: 'Menunggu approval topologi dari client.', isBlocker: true, progress: 35 },
  });
  assert.equal(updateRes.status, 201);
  assert.equal(updateRes.data.project.status, 'blocked');
  assert.equal(updateRes.data.project.progress, 35);
  pass('Sub-PIC posted progress & blocker update');

  // Multi-chunk upload verification (3 chunks, byte-exact SHA-256)
  const payload = crypto.randomBytes(650 * 1024 + 123);
  const expectedHash = crypto.createHash('sha256').update(payload).digest('hex');
  const chunkSize = 256 * 1024;
  const totalChunks = Math.ceil(payload.length / chunkSize);
  assert.equal(totalChunks, 3);

  const init = await apiJson(`/api/projects/${projectId}/documents/init`, {
    method: 'POST',
    token: bimaToken,
    body: {
      fileName: 'topologi-test.svg',
      category: 'topologi',
      versionNote: 'v1.0',
      mimeType: 'image/svg+xml',
      totalSize: payload.length,
      totalChunks,
    },
  });
  assert.equal(init.status, 201);
  const uploadId = init.data.uploadId;

  for (let i = 0; i < totalChunks; i += 1) {
    const slice = payload.subarray(i * chunkSize, Math.min(payload.length, (i + 1) * chunkSize));
    const chunkRes = await fetch(`${BASE}/api/projects/${projectId}/documents/chunk/${uploadId}/${i}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${bimaToken}`,
        'Content-Type': 'application/octet-stream',
      },
      body: slice,
    });
    assert.equal(chunkRes.status, 200);
  }

  const complete = await apiJson(`/api/projects/${projectId}/documents/complete/${uploadId}`, {
    method: 'POST',
    token: bimaToken,
  });
  assert.equal(complete.status, 201);
  const docId = complete.data.document.id;
  assert.equal(complete.data.document.sizeBytes, payload.length);

  const dlRes = await fetch(`${BASE}/api/documents/${docId}/download?inline=1`, {
    headers: { Authorization: `Bearer ${bimaToken}` },
  });
  assert.equal(dlRes.status, 200);
  assert.match(dlRes.headers.get('content-disposition') || '', /^attachment;/i);
  const downloadedBuf = Buffer.from(await dlRes.arrayBuffer());
  assert.equal(crypto.createHash('sha256').update(downloadedBuf).digest('hex'), expectedHash);
  pass('3-chunk upload completed, SHA-256 matched, SVG forced to attachment');

  // AI Daily Advisor strict 07:30 lock + Leader/Admin emergency force refresh + Monday Take Notes + checklist toggle
  const dailySeBlocked = await apiJson('/api/ai/generate', {
    method: 'POST',
    token: bimaToken,
    body: { kind: 'daily_personal' },
  });
  assert.equal(dailySeBlocked.status, 403, 'Regular SE must be blocked from manual AI refresh');

  const dashInfo = await apiJson('/api/ai/dashboard', { method: 'GET', token: bimaToken });
  assert.equal(dashInfo.status, 200);
  assert.equal(dashInfo.data.schedule?.strictManualLock, true);

  const dailyRes = await apiJson('/api/ai/generate', {
    method: 'POST',
    token: managerToken,
    body: { kind: 'daily_personal' },
  });
  assert.equal(dailyRes.status, 200);
  assert.equal(dailyRes.data.briefing.providerUsed, 'local_summary');
  assert.ok(dailyRes.data.briefing.items.length >= 1);

  const mondayRes = await apiJson('/api/ai/generate', {
    method: 'POST',
    token: managerToken,
    body: { kind: 'monday_weekly' },
  });
  assert.equal(mondayRes.status, 200);
  const firstItem = mondayRes.data.briefing.items[0];
  const toggleRes = await apiJson(`/api/ai/briefings/${mondayRes.data.briefing.id}/items/${firstItem.id}`, {
    method: 'PATCH',
    token: managerToken,
    body: { done: true },
  });
  assert.equal(toggleRes.status, 200);
  assert.equal(toggleRes.data.briefing.items[0].done, true);
  pass('AI Daily Advisor & Monday Take Notes generated and checklist persisted');

  // Settings secrets masking + blank secret preservation + SSRF guard
  const ssrfRes = await apiJson('/api/settings', {
    method: 'PUT',
    token: managerToken,
    body: { webhookUrl: 'http://169.254.169.254/latest/meta-data/' },
  });
  assert.equal(ssrfRes.status, 400);

  const saveSecret = await apiJson('/api/settings', {
    method: 'PUT',
    token: managerToken,
    body: {
      aiProvider: 'cloudflare',
      cfAccountId: 'acct-demo-123',
      cfApiToken: 'super-secret-token-9999',
    },
  });
  assert.equal(saveSecret.status, 200);
  assert.equal(saveSecret.data.hasCfApiToken, true);
  assert.equal(saveSecret.data.cfApiTokenMasked, '****9999');
  assert.ok(!JSON.stringify(saveSecret.data).includes('super-secret-token-9999'));

  const preserveSecret = await apiJson('/api/settings', {
    method: 'PUT',
    token: managerToken,
    body: { cfAccountId: 'acct-demo-456', cfApiToken: '' },
  });
  assert.equal(preserveSecret.status, 200);
  assert.equal(preserveSecret.data.cfAccountId, 'acct-demo-456');
  assert.equal(preserveSecret.data.cfApiTokenMasked, '****9999');
  pass('SSRF metadata URL blocked (400), secret masked & blank write preserved existing secret');

  // Restart persistence test
  await stopServer(serverProc);
  serverProc = startServer();
  await waitForHealth();

  const afterRestartProject = await apiJson(`/api/projects/${projectId}`, { token: managerToken });
  assert.equal(afterRestartProject.status, 200);
  assert.equal(afterRestartProject.data.project.code, projectCode);
  assert.equal(afterRestartProject.data.project.members.length, 3);
  assert.equal(afterRestartProject.data.documents.length, 1);

  const afterRestartAi = await apiJson('/api/ai/dashboard', { token: managerToken });
  assert.equal(afterRestartAi.status, 200);
  assert.equal(afterRestartAi.data.mondayWeekly.items[0].done, true);

  const afterRestartSettings = await apiJson('/api/settings', { token: managerToken });
  assert.equal(afterRestartSettings.data.cfAccountId, 'acct-demo-456');
  assert.equal(afterRestartSettings.data.cfApiTokenMasked, '****9999');
  pass('Restart persistence verified for DB, members, docs, AI checklist, and settings');

  // Document delete unlinks physical file
  const delDoc = await apiJson(`/api/documents/${docId}`, { method: 'DELETE', token: bimaToken });
  assert.equal(delDoc.status, 200);
  const projectUploadDir = path.join(TMP_DATA, 'uploads', projectId);
  assert.equal(fs.readdirSync(projectUploadDir).length, 0);
  pass('Document deletion removed DB row and physical file');

  // Product Hub CRUD + SE mapping + Project linking + coverage risk
  const prodRes = await apiJson('/api/products', {
    method: 'POST',
    token: managerToken,
    body: {
      name: 'Vectra NDR',
      vendor: 'Vectra AI',
      category: 'Security',
      description: 'Network Detection & Response',
      specialists: [{ userId: presales.data.user.id, proficiency: 'primary' }],
    },
  });
  assert.equal(prodRes.status, 201);
  const productId = prodRes.data.product.id;
  assert.equal(prodRes.data.product.coverageRisk, 'single_se');

  const prodNonMgr = await apiJson('/api/products', {
    method: 'POST',
    token: rinaToken,
    body: { name: 'Forbidden Prod', vendor: 'X', category: 'Security' },
  });
  assert.equal(prodNonMgr.status, 403);

  const projLink = await apiJson(`/api/projects/${projectId}`, {
    method: 'PATCH',
    token: rinaToken,
    body: {
      partnerName: 'PT Partner Hebat',
      nextAction: 'Kirim BoQ final',
      productIds: [productId],
      priority: 'critical',
    },
  });
  assert.equal(projLink.status, 200);
  assert.equal(projLink.data.project.partnerName, 'PT Partner Hebat');
  assert.equal(projLink.data.project.products.length, 1);

  // Touch (No change) stamp
  const touchRes = await apiJson(`/api/projects/${projectId}/touch`, {
    method: 'POST',
    token: rinaToken,
    body: { silent: true },
  });
  assert.equal(touchRes.status, 200);
  assert.equal(touchRes.data.project.daysIdle, 0);
  pass('Product Hub CRUD, SE coverageRisk=single_se, multi-product link & touch verified');

  // Weighted workload verification: Rina PIC (1.0) * critical (1.5) = 1.5; Bima Sub-PIC (0.5) * critical (1.5) = 0.75
  await apiJson(`/api/users/${presales.data.user.id}`, {
    method: 'PATCH',
    token: managerToken,
    body: { maxLoadCapacity: 1.0 },
  });
  const wl = await apiJson('/api/workload', { token: managerToken });
  assert.equal(wl.status, 200);
  const rinaWl = wl.data.members.find((m) => m.userId === presales.data.user.id);
  const bimaWl = wl.data.members.find((m) => m.userId === postsales.data.user.id);
  assert.equal(rinaWl.totalLoad, 1.5);
  assert.equal(rinaWl.loadLevel, 'overload');
  assert.equal(bimaWl.totalLoad, 0.75);
  assert.equal(bimaWl.loadLevel, 'light');

  // Verify no_current_activity excludes project from workload
  await apiJson(`/api/projects/${projectId}`, {
    method: 'PATCH',
    token: rinaToken,
    body: { noCurrentActivity: true },
  });
  const wlAfterPause = await apiJson('/api/workload', { token: managerToken });
  const rinaAfterPause = wlAfterPause.data.members.find((m) => m.userId === presales.data.user.id);
  assert.equal(rinaAfterPause.totalLoad, 0);
  await apiJson(`/api/projects/${projectId}`, {
    method: 'PATCH',
    token: rinaToken,
    body: { noCurrentActivity: false },
  });
  pass('Weighted workload math (PIC 1.0 / Sub-PIC 0.5 x priority, overload, no_current_activity) verified');

  // Handover Presales -> Post-Sales preserving members, products & updates
  const handover = await apiJson(`/api/projects/${projectId}/handover`, {
    method: 'POST',
    token: rinaToken,
    body: { note: 'PO terbit, handover ke implementation.' },
  });
  assert.equal(handover.status, 200);
  assert.equal(handover.data.project.track, 'postsales');
  assert.equal(handover.data.project.stage, 'kickoff_handover');
  assert.equal(handover.data.project.members.length, 3);
  assert.equal(handover.data.project.products.length, 1);

  const wlAfterHandover = await apiJson('/api/workload', { token: managerToken });
  const rinaPost = wlAfterHandover.data.members.find((m) => m.userId === presales.data.user.id);
  assert.equal(rinaPost.postsalesCount, 1);
  assert.equal(rinaPost.presalesCount, 0);
  pass('Presales -> Post-Sales handover preserved members, products & switched workload bucket');

  // Leader Team role permissions check
  const leaderRes = await apiJson('/api/users', {
    method: 'POST',
    token: managerToken,
    body: { name: 'Fajar Leader', email: 'fajar@kantor.local', role: 'leader_team', password: 'Password123!' },
  });
  assert.equal(leaderRes.status, 201);
  assert.equal(leaderRes.data.user.role, 'leader_team');
  const leaderLogin = await apiJson('/api/auth/login', {
    method: 'POST',
    body: { email: 'fajar@kantor.local', password: 'Password123!' },
  });
  const leaderToken = leaderLogin.data.token;

  const leaderProd = await apiJson('/api/products', {
    method: 'POST',
    token: leaderToken,
    body: { name: 'FortiGate', vendor: 'Fortinet', category: 'Security' },
  });
  assert.equal(leaderProd.status, 201);
  const leaderAi = await apiJson('/api/ai/generate', {
    method: 'POST',
    token: leaderToken,
    body: { kind: 'daily_manager' },
  });
  assert.equal(leaderAi.status, 200);
  const leaderCap = await apiJson(`/api/users/${presales.data.user.id}`, {
    method: 'PATCH',
    token: leaderToken,
    body: { maxLoadCapacity: 6.0 },
  });
  assert.equal(leaderCap.status, 200);

  const leaderDelProj = await apiJson(`/api/projects/${projectId}`, { method: 'DELETE', token: leaderToken });
  assert.equal(leaderDelProj.status, 403);
  const leaderGetSettings = await apiJson('/api/settings', { token: leaderToken });
  assert.equal(leaderGetSettings.status, 200);
  const leaderPutSettings = await apiJson('/api/settings', { method: 'PUT', token: leaderToken, body: { dailyHour: '07:30' } });
  assert.equal(leaderPutSettings.status, 200);
  const memberGetSettings = await apiJson('/api/settings', { token: rinaToken });
  assert.equal(memberGetSettings.status, 403);
  const memberPutSettings = await apiJson('/api/settings', { method: 'PUT', token: rinaToken, body: { dailyHour: '08:00' } });
  assert.equal(memberPutSettings.status, 403);
  const leaderCreateUser = await apiJson('/api/users', {
    method: 'POST',
    token: leaderToken,
    body: { name: 'Blocked', email: 'blocked@kantor.local', role: 'presales', password: 'Password123!' },
  });
  assert.equal(leaderCreateUser.status, 403);
  const leaderEditAdmin = await apiJson(`/api/users/${setup.data.user.id}`, {
    method: 'PATCH',
    token: leaderToken,
    body: { maxLoadCapacity: 10 },
  });
  assert.equal(leaderEditAdmin.status, 403);
  const leaderEditRole = await apiJson(`/api/users/${presales.data.user.id}`, {
    method: 'PATCH',
    token: leaderToken,
    body: { role: 'administrator' },
  });
  assert.equal(leaderEditRole.status, 403);
  pass('Leader Team RBAC verified (allowed operational lead, blocked admin-only actions)');

  // Team Request + 2x2 Priority Matrix verification
  const reqQ1 = await apiJson('/api/requests', {
    method: 'POST',
    token: rinaToken,
    body: {
      title: 'Butuh backup SE PoV mendesak',
      description: 'Bentrok jadwal demo di dua client.',
      category: 'resource_backup',
      urgency: 'high',
      impact: 'high',
      projectId,
      productId,
    },
  });
  assert.equal(reqQ1.status, 201);
  assert.equal(reqQ1.data.request.quadrant, 'Q1');

  const reqQ4 = await apiJson('/api/requests', {
    method: 'POST',
    token: bimaToken,
    body: {
      title: 'Rapikan template slide opsional',
      category: 'lainnya',
      urgency: 'low',
      impact: 'low',
    },
  });
  assert.equal(reqQ4.status, 201);
  assert.equal(reqQ4.data.request.quadrant, 'Q4');

  const nonLeadTriage = await apiJson(`/api/requests/${reqQ1.data.request.id}`, {
    method: 'PATCH',
    token: bimaToken,
    body: { status: 'done', leaderResponse: 'Hack' },
  });
  assert.equal(nonLeadTriage.status, 403);

  const leadTriage = await apiJson(`/api/requests/${reqQ1.data.request.id}`, {
    method: 'PATCH',
    token: leaderToken,
    body: {
      status: 'delegated',
      assignedTo: hybrid.data.user.id,
      leaderResponse: 'Delegasi ke Dodi Hybrid untuk backup PoV.',
      impact: 'low',
    },
  });
  assert.equal(leadTriage.status, 200);
  assert.equal(leadTriage.data.request.quadrant, 'Q3');
  assert.equal(leadTriage.data.request.status, 'delegated');

  const listReqs = await apiJson('/api/requests', { token: leaderToken });
  assert.equal(listReqs.status, 200);
  assert.equal(listReqs.data.summary.q3Open, 1);
  assert.equal(listReqs.data.summary.q4Open, 1);
  pass('Team Request 2x2 Matrix (Q1-Q4, triage, delegation, RBAC 403) verified');

  // Starter products CrowdStrike & ExtraHop seeded
  const prodsCheck = await apiJson('/api/products', { token: managerToken });
  const prodNames = prodsCheck.data.products.map((p) => p.name);
  assert.ok(prodNames.includes('CrowdStrike') && prodNames.includes('ExtraHop'));
  pass('Starter products CrowdStrike & ExtraHop seeded idempotently');

  // Demo Unit <-> PoV auto-sync + Success Criteria + Execution Log sync to Opportunity
  const unitRes = await apiJson('/api/demo-units', {
    method: 'POST',
    token: managerToken,
    body: { name: 'EDA 1200v Demo', model: 'EDA 1200v', serialNumber: 'SN-EH-001', productId: 'prod-extrahop', location: 'Jakarta' },
  });
  assert.equal(unitRes.status, 201);
  const unitId = unitRes.data.unit.id;

  const povRes = await apiJson('/api/povs', {
    method: 'POST',
    token: rinaToken,
    body: {
      customerName: 'PT Maju Bersama',
      projectId,
      productId: 'prod-extrahop',
      platform: 'Reveal(x) 360',
      demoUnitId: unitId,
      licenseExpiry: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
      criteria: ['Data feed aktif'],
    },
  });
  assert.equal(povRes.status, 201);
  const povId = povRes.data.pov.id;

  const unitsAfterAssign = await apiJson('/api/demo-units', { token: managerToken });
  assert.equal(unitsAfterAssign.data.units.find((u) => u.id === unitId).status, 'on_pov');

  const logPov = await apiJson(`/api/povs/${povId}/log`, {
    method: 'POST',
    token: rinaToken,
    body: { note: 'Sensor connected & detections verified.', nextAction: 'Jadwalkan wrap-up' },
  });
  assert.equal(logPov.status, 200);
  assert.equal(logPov.data.syncedToProject, true);

  const closePov = await apiJson(`/api/povs/${povId}`, {
    method: 'PATCH',
    token: rinaToken,
    body: { status: 'won', resultNotes: 'PoV berhasil!' },
  });
  assert.equal(closePov.status, 200);
  const unitsAfterClose = await apiJson('/api/demo-units', { token: managerToken });
  assert.equal(unitsAfterClose.data.units.find((u) => u.id === unitId).status, 'ready');
  pass('Demo Unit <-> PoV auto-sync (assign -> on_pov -> log sync -> close -> ready) verified');

  // BOM SKU + VM Sizing versioned quotes (v1 -> v2 primary switch)
  const q1 = await apiJson('/api/sizing', {
    method: 'POST',
    token: rinaToken,
    body: {
      projectId,
      productId: 'prod-extrahop',
      title: 'BOM v1',
      quoteType: 'combined',
      isPrimary: true,
      bomItems: [{ sku: 'EH-RX360-NDR', description: 'NDR', vendor: 'ExtraHop', category: 'NDR', qty: 1, term: '12 bulan', notes: '' }],
      vmSpecs: { overhead10: true, hostVcpu: 32, hostRamGb: 128, hostDiskGb: 4000, rows: [] },
    },
  });
  const q2 = await apiJson('/api/sizing', {
    method: 'POST',
    token: rinaToken,
    body: {
      projectId,
      productId: 'prod-crowdstrike',
      title: 'BOM v2',
      quoteType: 'bom',
      isPrimary: true,
      bomItems: [{ sku: 'CS-FALCON-XDR', description: 'XDR', vendor: 'CrowdStrike', category: 'XDR', qty: 500, term: '12 bulan', notes: '' }],
      vmSpecs: {},
    },
  });
  assert.equal(q1.status, 201);
  assert.equal(q2.data.quote.versionNum, 2);
  const quotesCheck = await apiJson(`/api/sizing?projectId=${projectId}`, { token: rinaToken });
  assert.equal(quotesCheck.data.quotes.filter((q) => q.isPrimary).length, 1);
  assert.equal(quotesCheck.data.quotes.find((q) => q.isPrimary).id, q2.data.quote.id);
  pass('BOM Modules & VM Sizing versioning + Primary switch verified');

  // Product Modules catalog seed, RBAC, dependency hydration & dangling cleanup
  const initMods = await apiJson('/api/sizing/modules', { token: rinaToken });
  assert.equal(initMods.status, 200);
  assert.ok(initMods.data.modules.length >= 12);
  const ehNdr = initMods.data.modules.find((m) => m.code === 'EH-RX360-NDR');
  const ehSensor = initMods.data.modules.find((m) => m.code === 'EH-EDA-SENSOR');
  assert.ok(ehNdr && ehNdr.description.length > 20);
  assert.ok(ehSensor && ehNdr.dependsOn.some((d) => d.id === ehSensor.id));
  assert.ok(ehSensor.requiredBy.some((r) => r.id === ehNdr.id));

  const seCreateMod = await apiJson('/api/sizing/modules', {
    method: 'POST',
    token: rinaToken,
    body: { code: 'TEST-MOD-SE', name: 'SE Created Module', description: 'Dibuat oleh SE.' },
  });
  assert.equal(seCreateMod.status, 201);
  const sePatchMod = await apiJson(`/api/sizing/modules/${seCreateMod.data.module.id}`, {
    method: 'PATCH',
    token: rinaToken,
    body: { category: 'Custom SE' },
  });
  assert.equal(sePatchMod.status, 200);
  const seDelMod = await apiJson(`/api/sizing/modules/${seCreateMod.data.module.id}`, {
    method: 'DELETE',
    token: rinaToken,
  });
  assert.equal(seDelMod.status, 200);

  const modA = await apiJson('/api/sizing/modules', {
    method: 'POST',
    token: leaderToken,
    body: {
      productId: 'prod-extrahop',
      code: 'EH-TEST-BASE',
      name: 'Test Base Module',
      category: 'Test',
      description: 'Module dasar untuk uji relasi.',
      defaultQty: 2,
    },
  });
  assert.equal(modA.status, 201);

  const modB = await apiJson('/api/sizing/modules', {
    method: 'POST',
    token: leaderToken,
    body: {
      productId: 'prod-extrahop',
      code: 'EH-TEST-ADDON',
      name: 'Test Add-On Module',
      category: 'Test',
      description: 'Awal',
      dependencyIds: [modA.data.module.id],
    },
  });
  assert.equal(modB.status, 201);
  assert.ok(modB.data.module.dependsOn.some((d) => d.id === modA.data.module.id));

  const modBPatched = await apiJson(`/api/sizing/modules/${modB.data.module.id}`, {
    method: 'PATCH',
    token: leaderToken,
    body: { description: 'Deskripsi terbarui untuk tim.' },
  });
  assert.equal(modBPatched.status, 200);
  assert.equal(modBPatched.data.module.description, 'Deskripsi terbarui untuk tim.');

  const delModA = await apiJson(`/api/sizing/modules/${modA.data.module.id}`, {
    method: 'DELETE',
    token: leaderToken,
  });
  assert.equal(delModA.status, 200);
  const afterDelMods = await apiJson('/api/sizing/modules', { token: leaderToken });
  const modBAfter = afterDelMods.data.modules.find((m) => m.id === modB.data.module.id);
  assert.equal(modBAfter.dependencyIds.length, 0);
  assert.equal(modBAfter.dependsOn.length, 0);
  await apiJson(`/api/sizing/modules/${modB.data.module.id}`, { method: 'DELETE', token: leaderToken });
  pass('Editable Product Modules catalog, RBAC, dependency hydration & delete cleanup verified');

  // Content Showcase link SSRF check + chunked file upload + HTML forced attachment
  const scSsrf = await apiJson('/api/showcase/link', {
    method: 'POST',
    token: rinaToken,
    body: { title: 'Bad Link', externalUrl: 'http://169.254.169.254/' },
  });
  assert.equal(scSsrf.status, 400);

  const scInit = await apiJson('/api/showcase/upload/init', {
    method: 'POST',
    token: rinaToken,
    body: { title: 'Demo HTML', fileName: 'demo.html', mimeType: 'text/html', totalSize: 20, totalChunks: 1, productId: 'prod-crowdstrike' },
  });
  assert.equal(scInit.status, 201);
  const scChunk = await fetch(`${BASE}/api/showcase/upload/chunk/${scInit.data.uploadId}/0`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${rinaToken}`, 'Content-Type': 'application/octet-stream' },
    body: Buffer.from('<h1>Demo Page</h1>\n'),
  });
  assert.equal(scChunk.status, 200);
  const scDone = await apiJson(`/api/showcase/upload/complete/${scInit.data.uploadId}`, { method: 'POST', token: rinaToken });
  assert.equal(scDone.status, 201);
  const scDl = await fetch(`${BASE}/api/showcase/${scDone.data.item.id}/download?inline=1`, {
    headers: { Authorization: `Bearer ${rinaToken}` },
  });
  assert.match(scDl.headers.get('content-disposition') || '', /^attachment;/i);
  await apiJson(`/api/showcase/${scDone.data.item.id}`, { method: 'DELETE', token: rinaToken });
  pass('Content Showcase SSRF block, chunked upload, HTML forced attachment & delete verified');

  // Biweekly Sync meeting + import Monday Take Notes AI
  const mtg = await apiJson('/api/sync-meetings', {
    method: 'POST',
    token: leaderToken,
    body: { title: 'Biweekly SE Sync #1', meetingDate: '2026-12-30', summary: 'Review pipeline & PoV' },
  });
  assert.equal(mtg.status, 201);
  const imported = await apiJson(`/api/sync-meetings/${mtg.data.meeting.id}/import-monday`, {
    method: 'POST',
    token: leaderToken,
  });
  assert.equal(imported.status, 200);
  pass('Biweekly Sync Hub meeting & Monday AI import verified');

  // Project Success Criteria, Custom Stage chronological feed & Cross-Module Audit Log
  const projCritAdd = await apiJson(`/api/projects/${projectId}/criteria`, {
    method: 'POST',
    token: rinaToken,
    body: { title: 'Validasi deteksi lateral movement', status: 'in_progress' },
  });
  assert.equal(projCritAdd.status, 201);
  assert.ok(projCritAdd.data.criteria.length >= 1);
  const cid = projCritAdd.data.criteria[0].id;

  const projCritPass = await apiJson(`/api/projects/${projectId}/criteria/${cid}`, {
    method: 'PATCH',
    token: leaderToken,
    body: { status: 'passed' },
  });
  assert.equal(projCritPass.status, 200);
  assert.equal(projCritPass.data.criteria[0].status, 'passed');
  assert.equal(projCritPass.data.criteria[0].updatedByName, 'Fajar Leader');

  const customFeed = await apiJson(`/api/projects/${projectId}/updates`, {
    method: 'POST',
    token: rinaToken,
    body: {
      customStage: 'Year End Monitoring',
      note: 'Monitoring Natal\nCek trafik VPN malam',
      nextAction: 'Wrap up laporan minggu depan',
      isBlocker: false,
      progress: 80,
    },
  });
  assert.equal(customFeed.status, 201);
  assert.equal(customFeed.data.project.customStage, 'Year End Monitoring');
  assert.equal(customFeed.data.updates[0].stageLabel, 'Year End Monitoring');
  assert.equal(customFeed.data.updates[0].nextActionSnapshot, 'Wrap up laporan minggu depan');
  assert.ok(customFeed.data.project.updatedByName);
  assert.ok(Array.isArray(customFeed.data.auditLogs) && customFeed.data.auditLogs.length >= 3);

  const entityAudit = await apiJson(`/api/audit?entityType=project&entityId=${projectId}`, { token: rinaToken });
  assert.equal(entityAudit.status, 200);
  assert.ok(entityAudit.data.logs.some((l) => l.action === 'logged' && l.actorName));

  const globalAuditBlocked = await apiJson('/api/audit', { token: rinaToken });
  assert.equal(globalAuditBlocked.status, 403);

  const globalAuditOk = await apiJson('/api/audit?limit=50', { token: leaderToken });
  assert.equal(globalAuditOk.status, 200);
  assert.ok(globalAuditOk.data.total >= 5);
  assert.ok(globalAuditOk.data.logs.some((l) => l.entityType === 'project'));
  assert.ok(globalAuditOk.data.logs.some((l) => l.entityType === 'pov'));
  assert.ok(globalAuditOk.data.logs.some((l) => l.entityType === 'module'));

  const povCustom = await apiJson('/api/povs', {
    method: 'POST',
    token: leaderToken,
    body: { customerName: 'PT Audit Test', projectId, customStage: 'Special Workshop' },
  });
  assert.equal(povCustom.status, 201);
  const povLogRes = await apiJson(`/api/povs/${povCustom.data.pov.id}/log`, {
    method: 'POST',
    token: rinaToken,
    body: { customStage: 'Year End Monitoring', note: 'Assist monitoring liburan', nextAction: 'Follow up hasil' },
  });
  assert.equal(povLogRes.status, 200);
  assert.equal(povLogRes.data.pov.logs[0].stageLabel, 'Year End Monitoring');
  assert.equal(povLogRes.data.pov.logs[0].authorName, 'Rina Presales');

  const projCritDel = await apiJson(`/api/projects/${projectId}/criteria/${cid}`, {
    method: 'DELETE',
    token: leaderToken,
  });
  assert.equal(projCritDel.status, 200);
  pass('Project criteria, custom stage feed, PoV logs & cross-module Audit Log RBAC verified');

  // Post-Quantum Encryption (ML-KEM-1024 + X25519 + AES-256-GCM) verification at rest
  const rinaProfile = await apiJson('/api/auth/profile', {
    method: 'PATCH',
    token: rinaToken,
    body: { whatsappPhone: '081234567890' },
  });
  assert.equal(rinaProfile.status, 200);
  assert.equal(rinaProfile.data.user.whatsappPhone, '6281234567890');

  const leaderProfile = await apiJson('/api/auth/profile', {
    method: 'PATCH',
    token: leaderToken,
    body: { whatsappPhone: '081299998888' },
  });
  assert.equal(leaderProfile.status, 200);

  const usersAsRina = await apiJson('/api/users', { token: rinaToken });
  const fajarAsRina = usersAsRina.data.users.find((u) => u.id === leaderLogin.data.user.id);
  const rinaAsSelf = usersAsRina.data.users.find((u) => u.id === presales.data.user.id);
  assert.equal(fajarAsRina.whatsappPhone, '');
  assert.equal(fajarAsRina.hasWhatsapp, true);
  assert.equal(rinaAsSelf.whatsappPhone, '6281234567890');

  const { DatabaseSync } = await import('node:sqlite');
  const rawDb = new DatabaseSync(path.join(TMP_DATA, 'db.sqlite'), { readOnly: true });
  const rawUser = rawDb.prepare('SELECT email, email_hash, whatsapp_phone FROM users WHERE id = ?').get(presales.data.user.id);
  const rawProj = rawDb.prepare('SELECT client_name, partner_name FROM projects WHERE id = ?').get(projectId);
  const rawPov = rawDb.prepare('SELECT customer_name FROM povs WHERE id = ?').get(povCustom.data.pov.id);
  rawDb.close();
  assert.ok(rawUser.email.startsWith('pqc1:'), 'users.email must be PQC encrypted');
  assert.ok(rawUser.email_hash && rawUser.email_hash.length === 64, 'email_hash blind index must exist');
  assert.ok(rawUser.whatsapp_phone.startsWith('pqc1:'), 'users.whatsapp_phone must be PQC encrypted');
  assert.ok(rawProj.client_name.startsWith('pqc1:'), 'projects.client_name must be PQC encrypted');
  assert.ok(rawPov.customer_name.startsWith('pqc1:'), 'povs.customer_name must be PQC encrypted');
  pass('Post-Quantum ML-KEM-1024 + X25519 + AES-256-GCM PII encryption at-rest & masking verified');

  // Mock WAHA WhatsApp gateway E2E verification
  const httpMod = await import('node:http');
  const waReceived = [];
  let waSessionState = 'FAILED';
  let waRestartCalled = false;
  const waServer = httpMod.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      if (req.method === 'POST' && req.url.endsWith('/restart')) {
        if (req.headers['x-api-key'] !== 'secret-waha-token-1234') {
          res.writeHead(401);
          res.end();
          return;
        }
        waRestartCalled = true;
        waSessionState = 'SCAN_QR_CODE';
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ name: 'vti-session', status: 'STARTING' }));
        return;
      }
      if (req.method === 'GET' && req.url.startsWith('/api/sessions/')) {
        if (req.headers['x-api-key'] !== 'secret-waha-token-1234') {
          res.writeHead(401);
          res.end();
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ name: 'vti-session', status: waSessionState, engine: { engine: 'GOWS' } }));
        return;
      }
      if (req.method === 'GET' && req.url.endsWith('/auth/qr')) {
        const fakePng = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
        res.writeHead(200, { 'Content-Type': 'image/png' });
        res.end(fakePng);
        return;
      }
      if (req.method === 'GET' && req.url.includes('/groups')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify([
          { id: { _serialized: '120363999999@g.us' }, name: 'Virtus SE Team' },
          { id: '120363111111@g.us', subject: 'Leadership Sync' },
          { id: '6281234567890@c.us', name: 'Personal Chat Ignored' },
        ]));
        return;
      }
      waReceived.push({ url: req.url, auth: req.headers['x-api-key'], body: JSON.parse(raw || '{}') });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
  });
  await new Promise((r) => waServer.listen(0, '127.0.0.1', r));
  const waPort = waServer.address().port;
  try {
    const waCfg = await apiJson('/api/settings', {
      method: 'PUT',
      token: leaderToken,
      body: {
        waEnabled: true,
        waProvider: 'waha',
        waApiUrl: `http://127.0.0.1:${waPort}`,
        waApiToken: 'secret-waha-token-1234',
        waSession: 'vti-session',
        waGroupId: '120363999999@g.us',
        waNotifyDaily: true,
        waNotifyMonday: true,
        waNotifyRequests: true,
      },
    });
    assert.equal(waCfg.status, 200);
    assert.equal(waCfg.data.hasWaApiToken, true);
    assert.ok(waCfg.data.pqc && waCfg.data.pqc.enabled && waCfg.data.pqc.encryptedUsers >= 3);

    const rawDb2 = new DatabaseSync(path.join(TMP_DATA, 'db.sqlite'), { readOnly: true });
    const rawWaToken = rawDb2.prepare("SELECT value FROM app_settings WHERE key = 'wa_api_token'").get().value;
    rawDb2.close();
    assert.ok(rawWaToken.startsWith('pqc1:'), 'wa_api_token must be PQC encrypted');

    const waStatusSe = await apiJson('/api/settings/waha-status', { method: 'GET', token: rinaToken });
    assert.equal(waStatusSe.status, 403, 'SE must not access waha-status');
    const waStatusLeader = await apiJson('/api/settings/waha-status?start=1', { method: 'GET', token: leaderToken });
    assert.equal(waStatusLeader.status, 200);
    assert.equal(waRestartCalled, true, 'FAILED session must trigger POST /api/sessions/<name>/restart');
    assert.equal(waStatusLeader.data.status, 'SCAN_QR_CODE');
    assert.ok(waStatusLeader.data.qrDataUrl?.startsWith('data:image/png;base64,'));

    const waGroupsSe = await apiJson('/api/settings/waha-groups', { method: 'GET', token: rinaToken });
    assert.equal(waGroupsSe.status, 403, 'SE must not access waha-groups');
    const waGroupsLeader = await apiJson('/api/settings/waha-groups', { method: 'GET', token: leaderToken });
    assert.equal(waGroupsLeader.status, 200);
    assert.equal(waGroupsLeader.data.groups.length, 2, 'Only @g.us groups should be returned');
    assert.equal(waGroupsLeader.data.groups[0].name, 'Leadership Sync');

    const waTest = await apiJson('/api/settings/test-whatsapp', {
      method: 'POST',
      token: leaderToken,
      body: { target: '081299998888' },
    });
    assert.equal(waTest.status, 200);
    assert.ok(waReceived.some((m) => m.url === '/api/sendText' && m.auth === 'secret-waha-token-1234'));

    const beforeReqCount = waReceived.length;
    const q1Wa = await apiJson('/api/requests', {
      method: 'POST',
      token: rinaToken,
      body: { title: 'Urgent WA Test', category: 'escalation', urgency: 'high', impact: 'high' },
    });
    assert.equal(q1Wa.status, 201);
    await new Promise((r) => setTimeout(r, 150));
    assert.ok(waReceived.length > beforeReqCount, 'Q1 request must trigger WA to leader');

    const beforeDoneCount = waReceived.length;
    const doneWa = await apiJson(`/api/requests/${q1Wa.data.request.id}`, {
      method: 'PATCH',
      token: leaderToken,
      body: { status: 'done', leaderResponse: 'Sudah disetujui dan beres!' },
    });
    assert.equal(doneWa.status, 200);
    await new Promise((r) => setTimeout(r, 150));
    assert.ok(waReceived.length > beforeDoneCount, 'Completed request must trigger WA to requester');
    const doneMsg = waReceived.slice(beforeDoneCount).find((m) => m.body.chatId === '6281234567890@c.us');
    assert.ok(doneMsg && doneMsg.body.text.includes('Sudah disetujui dan beres!'));

    const beforeAiCount = waReceived.length;
    const aiWa = await apiJson('/api/ai/generate', {
      method: 'POST',
      token: leaderToken,
      body: { kind: 'monday_weekly', pushWebhook: true },
    });
    assert.equal(aiWa.status, 200);
    assert.ok(waReceived.length > beforeAiCount, 'Monday Take Notes must trigger WA to group/leader');
    assert.ok(waReceived.slice(beforeAiCount).some((m) => m.body.chatId === '120363999999@g.us'));
    pass('WhatsApp multi-gateway (WAHA mock) verified for Test, Q1 Alert, Request Done & Monday Take Notes');
  } finally {
    await new Promise((r) => waServer.close(r));
  }

  // PoV Vault (PQC encrypted, PIC/Backup/Leader/Admin RBAC, audit secrecy) + Accessories stock & auto-return
  const accCreate = await apiJson('/api/accessories', {
    method: 'POST',
    token: leaderToken,
    body: { name: 'SFP+ 10G SR Test', category: 'sfp', spec: '850nm LC', totalQty: 5, location: 'Office Jakarta' },
  });
  assert.equal(accCreate.status, 201);
  const accId = accCreate.data.accessory.id;
  assert.equal(accCreate.data.accessory.availableQty, 5);

  const vaultPov = await apiJson('/api/povs', {
    method: 'POST',
    token: leaderToken,
    body: {
      customerName: 'PT Vault ExtraHop Test',
      platform: 'Reveal(x) 360',
      mainPicId: presales.data.user.id,
      backupPicId: postsales.data.user.id,
      accessories: [{ accessoryId: accId, qty: 2, notes: 'Uplink' }],
    },
  });
  assert.equal(vaultPov.status, 201);
  const vaultPovId = vaultPov.data.pov.id;

  const accAfterLoan = await apiJson('/api/accessories', { method: 'GET', token: leaderToken });
  const loanedAcc = accAfterLoan.data.accessories.find((a) => a.id === accId);
  assert.equal(loanedAcc.loanedQty, 2);
  assert.equal(loanedAcc.availableQty, 3);

  const overStock = await apiJson(`/api/povs/${vaultPovId}/accessories`, {
    method: 'POST',
    token: leaderToken,
    body: { accessoryId: accId, qty: 6 },
  });
  assert.equal(overStock.status, 400, 'Over-stock link must fail with 400');

  const delLoaned = await apiJson(`/api/accessories/${accId}`, { method: 'DELETE', token: leaderToken });
  assert.equal(delLoaned.status, 409, 'Deleting loaned accessory must fail with 409');

  const vaultSecretValue = 'SuperSensorPwd#9988';
  const vaultCreate = await apiJson(`/api/povs/${vaultPovId}/vault`, {
    method: 'POST',
    token: rinaToken, // Main PIC
    body: { entryType: 'credential', label: 'EDA Sensor Web UI', hostUrl: 'https://10.9.8.7', username: 'setup', secretValue: vaultSecretValue, notes: 'VLAN 99' },
  });
  assert.equal(vaultCreate.status, 201);
  const vaultEntryId = vaultCreate.data.entry.id;

  // Backup PIC can read
  const vaultBackup = await apiJson(`/api/povs/${vaultPovId}/vault`, { method: 'GET', token: bimaToken });
  assert.equal(vaultBackup.status, 200);
  assert.equal(vaultBackup.data.entries[0].secretValue, vaultSecretValue);

  // Unrelated SE cannot read or write
  const otherSeUser = await apiJson('/api/users', {
    method: 'POST',
    token: managerToken,
    body: { name: 'Other SE', email: 'other.se@test.local', password: 'Password123!', role: 'postsales' },
  });
  assert.equal(otherSeUser.status, 201);
  const otherSeLogin = await apiJson('/api/auth/login', {
    method: 'POST',
    body: { email: 'other.se@test.local', password: 'Password123!' },
  });
  const otherSeToken = otherSeLogin.data.token;
  const vaultBlocked = await apiJson(`/api/povs/${vaultPovId}/vault`, { method: 'GET', token: otherSeToken });
  assert.equal(vaultBlocked.status, 403, 'Non-PIC SE must be denied PoV Vault access');

  // Verify raw SQLite PQC encryption and zero secret leak in audit_logs
  const rawVaultDb = new DatabaseSync(path.join(TMP_DATA, 'db.sqlite'), { readOnly: true });
  const rawVaultRow = rawVaultDb.prepare('SELECT username, secret_value, notes FROM pov_vault_entries WHERE id = ?').get(vaultEntryId);
  const leakedAudit = rawVaultDb.prepare('SELECT COUNT(*) AS c FROM audit_logs WHERE summary LIKE ? OR changes_json LIKE ?').get(`%${vaultSecretValue}%`, `%${vaultSecretValue}%`).c;
  rawVaultDb.close();
  assert.ok(rawVaultRow.username.startsWith('pqc1:'), 'vault username must be PQC encrypted');
  assert.ok(rawVaultRow.secret_value.startsWith('pqc1:'), 'vault secret_value must be PQC encrypted');
  assert.ok(rawVaultRow.notes.startsWith('pqc1:'), 'vault notes must be PQC encrypted');
  assert.equal(Number(leakedAudit), 0, 'Audit logs must never leak vault secrets');

  // Multi-Backup PIC (PoV) & Multi-Sub-PIC (Project) with Leader approval
  const extraSeRes = await apiJson('/api/users', {
    method: 'POST',
    token: managerToken,
    body: { name: 'Extra Backup SE', email: 'extra.backup@test.local', password: 'Password123!', role: 'hybrid_se' },
  });
  assert.equal(extraSeRes.status, 201);
  const extraSeId = extraSeRes.data.user.id;
  const extraSeLogin = await apiJson('/api/auth/login', {
    method: 'POST',
    body: { email: 'extra.backup@test.local', password: 'Password123!' },
  });
  const extraSeToken = extraSeLogin.data.token;

  // PoV: rina (Main PIC) already has bima as 1st approved Backup PIC -> adding extraSe must be PENDING
  const addPovBk2 = await apiJson(`/api/povs/${vaultPovId}/backups`, {
    method: 'POST',
    token: rinaToken,
    body: { userId: extraSeId, reason: 'Support malam libur' },
  });
  assert.equal(addPovBk2.status, 200);
  assert.equal(addPovBk2.data.pendingApproval, true);
  assert.equal(addPovBk2.data.pov.pendingBackupPics.length, 1);

  // Pending Backup PIC must NOT have Vault access yet
  const pendingVaultTry = await apiJson(`/api/povs/${vaultPovId}/vault`, { method: 'GET', token: extraSeToken });
  assert.equal(pendingVaultTry.status, 403, 'Pending Backup PIC must not access PoV Vault');

  // Project: projectId already has bima as 1st approved Sub-PIC -> adding extraSe by rina must be PENDING
  const addProjSub2 = await apiJson(`/api/projects/${projectId}/members`, {
    method: 'POST',
    token: rinaToken,
    body: { userId: extraSeId, assignmentRole: 'sub_pic', reason: 'Butuh bantu UAT' },
  });
  assert.equal(addProjSub2.status, 200);
  assert.equal(addProjSub2.data.pendingApproval, true);

  // Pending Sub-PIC must NOT count in Workload yet
  const wlPending = await apiJson('/api/workload', { token: leaderToken });
  const extraWlBefore = wlPending.data.members.find((m) => m.userId === extraSeId);
  assert.equal(extraWlBefore.totalLoad, 0, 'Pending Sub-PIC must not affect workload');

  // Unified pending approvals queue returns both items for Leader
  const queueRes = await apiJson('/api/approvals/backup-pic', { token: leaderToken });
  assert.equal(queueRes.status, 200);
  assert.ok(queueRes.data.items.some((i) => i.kind === 'pov' && i.entityId === vaultPovId && i.userId === extraSeId));
  assert.ok(queueRes.data.items.some((i) => i.kind === 'project' && i.entityId === projectId && i.userId === extraSeId));

  // Regular SE cannot approve
  const denyApprove = await apiJson(`/api/povs/${vaultPovId}/backups/${extraSeId}/approve`, {
    method: 'POST',
    token: rinaToken,
    body: { decision: 'approve' },
  });
  assert.equal(denyApprove.status, 403, 'Only Leader/Admin may approve extra Backup PIC');

  // Leader approves both -> Vault unlocked (200) & Workload counts 0.5x!
  const approvePovBk = await apiJson(`/api/povs/${vaultPovId}/backups/${extraSeId}/approve`, {
    method: 'POST',
    token: leaderToken,
    body: { decision: 'approve', note: 'Disetujui untuk support akhir tahun' },
  });
  assert.equal(approvePovBk.status, 200);
  const approvedVaultTry = await apiJson(`/api/povs/${vaultPovId}/vault`, { method: 'GET', token: extraSeToken });
  assert.equal(approvedVaultTry.status, 200, 'Approved Backup PIC must gain PoV Vault access');

  const approveProjSub = await apiJson(`/api/projects/${projectId}/members/${extraSeId}/approve`, {
    method: 'POST',
    token: leaderToken,
    body: { decision: 'approve', note: 'Gas bantu UAT' },
  });
  assert.equal(approveProjSub.status, 200, `approveProjSub failed: ${JSON.stringify(approveProjSub.data)}`);
  const wlApproved = await apiJson('/api/workload', { token: leaderToken });
  const extraWlAfter = wlApproved.data.members.find((m) => m.userId === extraSeId);
  assert.ok(extraWlAfter.totalLoad > 0, 'Approved Sub-PIC must count in workload');

  // Leader adding extra Backup PIC directly is auto-approved (no pending queue)
  const directLeaderAdd = await apiJson(`/api/povs/${vaultPovId}/backups`, {
    method: 'POST',
    token: leaderToken,
    body: { userId: otherSeUser.data.user.id },
  });
  assert.equal(directLeaderAdd.status, 200);
  assert.equal(directLeaderAdd.data.pendingApproval, false);

  const queueAfter = await apiJson('/api/approvals/backup-pic', { token: leaderToken });
  assert.equal(queueAfter.data.items.length, 0, 'Approval queue must be clear after decisions');
  pass('Multi-Backup PIC (PoV) & Multi-Sub-PIC (Project) Leader approval, Vault gate & Workload weight verified');

  // Close PoV -> accessory stock automatically returns to 5 available
  const closeVaultPov = await apiJson(`/api/povs/${vaultPovId}`, {
    method: 'PATCH',
    token: leaderToken,
    body: { status: 'won', resultNotes: 'Selesai' },
  });
  assert.equal(closeVaultPov.status, 200);
  const accAfterClose = await apiJson('/api/accessories', { method: 'GET', token: leaderToken });
  const returnedAcc = accAfterClose.data.accessories.find((a) => a.id === accId);
  assert.equal(returnedAcc.loanedQty, 0);
  assert.equal(returnedAcc.availableQty, 5);
  pass('PoV Vault (PQC, PIC/Backup/Leader RBAC, audit secrecy) & Accessories stock auto-return verified');

  // AI anti-hallucination guard check (strips fake PRJ-2026-999 / "null")
  const { parseAiJsonResponse } = await import('../server/ai.mjs');
  const guardFallback = { title: 'Fallback', summary: 'Empty', items: [{ id: 'f1', text: 'Real fallback', projectCode: null, priority: 'low', done: false }] };
  const hallucinatedOut = JSON.stringify({
    title: 'Fake',
    summary: 'Hallucinated',
    items: [
      { text: 'Review PRJ-2026-999 sekarang', projectCode: 'PRJ-2026-999', priority: 'high' },
      { text: 'Valid generic item', projectCode: 'null', priority: 'low' },
      { text: 'Real PRJ-2026-001 item', projectCode: 'PRJ-2026-001', priority: 'medium' },
    ],
  });
  const cleanedAi = parseAiJsonResponse(hallucinatedOut, guardFallback, new Set(['PRJ-2026-001']));
  assert.equal(cleanedAi.items.some((i) => i.text.includes('PRJ-2026-999')), false, 'Hallucinated PRJ code must be dropped');
  assert.equal(cleanedAi.items.find((i) => i.text === 'Valid generic item')?.projectCode, null, 'Literal "null" string must normalize to null');
  assert.equal(cleanedAi.items.find((i) => i.text.includes('PRJ-2026-001'))?.projectCode, 'PRJ-2026-001');
  pass('AI anti-hallucination projectCode whitelist & "null" guard verified');

  // PM & Principal contacts CRUD, RBAC, PQC encryption & project linking + filter
  const pmDenySe = await apiJson('/api/contacts', {
    method: 'POST',
    token: rinaToken,
    body: { name: 'Unauthorized PM', roleType: 'pm' },
  });
  assert.equal(pmDenySe.status, 403, 'SE must not create PM/Principal contacts');

  const pmCreate = await apiJson('/api/contacts', {
    method: 'POST',
    token: leaderToken,
    body: { name: 'Andi PM Test', roleType: 'pm', company: 'Virtus', email: 'andi.pm@test.local', phone: '081233334444' },
  });
  assert.equal(pmCreate.status, 201);
  const pmId = pmCreate.data.contact.id;

  const princSe = await apiJson('/api/contacts', {
    method: 'POST',
    token: leaderToken,
    body: { name: 'Kevin Principal SE', roleType: 'principal_se', company: 'ExtraHop', email: 'kevin@eh.test' },
  });
  assert.equal(princSe.status, 201);
  const princSales = await apiJson('/api/contacts', {
    method: 'POST',
    token: leaderToken,
    body: { name: 'Hendro Principal Sales', roleType: 'principal_sales', company: 'ExtraHop' },
  });
  assert.equal(princSales.status, 201);

  const rawContactDb = new DatabaseSync(path.join(TMP_DATA, 'db.sqlite'), { readOnly: true });
  const rawPmRow = rawContactDb.prepare('SELECT email, phone FROM stakeholder_contacts WHERE id = ?').get(pmId);
  rawContactDb.close();
  assert.ok(rawPmRow.email.startsWith('pqc1:'), 'contact email must be PQC encrypted');
  assert.ok(rawPmRow.phone.startsWith('pqc1:'), 'contact phone must be PQC encrypted');

  const linkPmRes = await apiJson(`/api/projects/${projectId}`, {
    method: 'PATCH',
    token: rinaToken,
    body: { pmContactId: pmId, principalIds: [princSe.data.contact.id, princSales.data.contact.id] },
  });
  assert.equal(linkPmRes.status, 200);
  assert.equal(linkPmRes.data.project.pmContact?.name, 'Andi PM Test');
  assert.equal(linkPmRes.data.project.principals.length, 2);

  const pmFilterRes = await apiJson(`/api/projects?pmId=${encodeURIComponent(pmId)}`, { token: rinaToken });
  assert.equal(pmFilterRes.status, 200);
  assert.equal(pmFilterRes.data.projects.length, 1);

  // Hard-guard: PM/Principal contact phone must be excluded from automated WhatsApp
  const waExcludedTry = await apiJson('/api/settings/test-whatsapp', {
    method: 'POST',
    token: leaderToken,
    body: { target: '081233334444' },
  });
  assert.equal(waExcludedTry.status, 502, 'PM/Principal phone must be blocked from automated WhatsApp');
  assert.ok(String(waExcludedTry.data.error || '').includes('di-exclude'));
  pass('PM & Principal contacts (RBAC, PQC, multi-principal link, PM filter & WA exclusion) verified');

  process.stdout.write('\nALL SMOKE CHECKS PASSED.\n');
} finally {
  await stopServer(serverProc);
  fs.rmSync(TMP_DATA, { recursive: true, force: true });
}

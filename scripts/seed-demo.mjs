import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROD_DATA_DIR = path.resolve(ROOT_DIR, 'data');

if (!process.env.DATA_DIR) {
  console.error('ERROR: DATA_DIR wajib diset eksplisit (contoh: DATA_DIR="./data-demo"). Seed dibatalkan demi keamanan produksi.');
  process.exit(1);
}

const TARGET_DATA_DIR = path.resolve(ROOT_DIR, process.env.DATA_DIR);
if (TARGET_DATA_DIR === PROD_DATA_DIR || TARGET_DATA_DIR.startsWith(PROD_DATA_DIR + path.sep)) {
  console.error(`ERROR: DILARANG menjalankan seed-demo pada direktori produksi (${PROD_DATA_DIR})!`);
  process.exit(1);
}

const shouldReset = process.argv.includes('--reset');
if (shouldReset && fs.existsSync(TARGET_DATA_DIR)) {
  fs.rmSync(TARGET_DATA_DIR, { recursive: true, force: true });
}
fs.mkdirSync(TARGET_DATA_DIR, { recursive: true });

// Set isolated env before importing server modules
process.env.DATA_DIR = TARGET_DATA_DIR;
if (!process.env.PQC_KEY_PATH) {
  process.env.PQC_KEY_PATH = path.join(TARGET_DATA_DIR, 'pqc-master.key.json');
}

const { recordAudit } = await import('../server/audit.mjs');
const { hashPassword } = await import('../server/auth.mjs');
const { config } = await import('../server/config.mjs');
const { closeDb, getDb, setSetting } = await import('../server/db.mjs');
const { blindIndexEmail, encryptPii } = await import('../server/pqc.mjs');
const { newId } = await import('../server/utils.mjs');

function isoDaysAgo(days, hour = 9, min = 30) {
  const dt = new Date(Date.now() - days * 86400000);
  dt.setUTCHours(hour - 7, min, 0, 0); // approximate WIB
  return dt.toISOString();
}

function dateDaysFromNow(offsetDays) {
  const dt = new Date(Date.now() + offsetDays * 86400000);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(dt);
}

const db = getDb();
const existingUsers = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
if (existingUsers > 0) {
  console.log(`Database demo sudah berisi ${existingUsers} akun. Gunakan --reset untuk membuat ulang mock data.`);
  closeDb();
  process.exit(0);
}

const DEMO_PASS = 'VirtusDemo2026!';
const passHash = hashPassword(DEMO_PASS);
const now = new Date().toISOString();

// 1. 5 Demo Users across all roles (PQC encrypted email & WhatsApp!)
const usersSpec = [
  { id: 'u-najib', name: 'Mochamad Najib', email: 'najib.demo@virtus.local', phone: '6281200001001', role: 'administrator', secondary: 'leader_team', cap: 5.0 },
  { id: 'u-fajar', name: 'Fajar Pratama', email: 'fajar.demo@virtus.local', phone: '6281200001002', role: 'leader_team', secondary: null, cap: 5.0 },
  { id: 'u-rina', name: 'Rina Kusuma', email: 'rina.demo@virtus.local', phone: '6281200001003', role: 'presales', secondary: null, cap: 5.0 },
  { id: 'u-bima', name: 'Bima Saputra', email: 'bima.demo@virtus.local', phone: '6281200001004', role: 'postsales', secondary: null, cap: 5.0 },
  { id: 'u-dina', name: 'Dina Maharani', email: 'dina.demo@virtus.local', phone: '6281200001005', role: 'hybrid_se', secondary: null, cap: 4.0 },
];

const insUser = db.prepare(`
  INSERT INTO users (id, name, email, email_hash, whatsapp_phone, role, secondary_role, password_hash, is_active, max_load_capacity, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
`);
for (const u of usersSpec) {
  insUser.run(
    u.id, u.name,
    encryptPii(u.email, `users:email:${u.id}`),
    blindIndexEmail(u.email),
    encryptPii(u.phone, `users:wa:${u.id}`),
    u.role, u.secondary, passHash, u.cap, isoDaysAgo(45), now
  );
}
const userById = Object.fromEntries(usersSpec.map((u) => [u.id, u]));

// 2. 4 Products covering all coverageRisk states (healthy, single_se, all_busy, no_se)
const insProd = db.prepare(`
  INSERT OR REPLACE INTO products (id, name, vendor, category, description, is_active, created_by, updated_by, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, 1, 'u-najib', 'u-najib', ?, ?)
`);
insProd.run('prod-crowdstrike', 'CrowdStrike', 'CrowdStrike', 'Security', 'Endpoint Protection, Falcon XDR, Identity Protection, Cloud Security & Next-Gen SIEM.', isoDaysAgo(40), isoDaysAgo(5));
insProd.run('prod-extrahop', 'ExtraHop', 'ExtraHop', 'Network', 'Reveal(x) 360 NDR, NPM, IDS, Forensics, Sensor & Recordstore.', isoDaysAgo(40), isoDaysAgo(3));
insProd.run('prod-fortigate', 'Fortinet FortiGate', 'Fortinet', 'Network Security', 'Next-Generation Firewall (NGFW), SD-WAN & IPS untuk enterprise dan branch office.', isoDaysAgo(30), isoDaysAgo(2));
insProd.run('prod-cortex', 'Palo Alto Cortex', 'Palo Alto', 'SOC / XDR', 'Platform XDR & SOAR (contoh produk tanpa SE spesialis untuk demo warning coverage).', isoDaysAgo(10), isoDaysAgo(10));

// Map specialists to show healthy (CrowdStrike/ExtraHop), single_se/all_busy (FortiGate -> Dina overload), no_se (Cortex)
const insUserProd = db.prepare(`
  INSERT OR REPLACE INTO user_products (user_id, product_id, proficiency, created_at) VALUES (?, ?, ?, ?)
`);
insUserProd.run('u-rina', 'prod-extrahop', 'primary', isoDaysAgo(35));
insUserProd.run('u-rina', 'prod-crowdstrike', 'primary', isoDaysAgo(35));
insUserProd.run('u-bima', 'prod-extrahop', 'primary', isoDaysAgo(35));
insUserProd.run('u-bima', 'prod-crowdstrike', 'secondary', isoDaysAgo(35));
insUserProd.run('u-dina', 'prod-extrahop', 'secondary', isoDaysAgo(35));
insUserProd.run('u-dina', 'prod-crowdstrike', 'primary', isoDaysAgo(35));
insUserProd.run('u-dina', 'prod-fortigate', 'primary', isoDaysAgo(30));

// 3. Add 2 custom Fortinet modules (12 ExtraHop & CrowdStrike modules already seeded by getDb())
const insMod = db.prepare(`
  INSERT OR IGNORE INTO product_modules (
    id, product_id, vendor, code, name, category, description,
    dependencies_json, default_qty, default_term, default_notes, sort_order, created_by, updated_by, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'u-najib', 'u-fajar', ?, ?)
`);
insMod.run(
  'mod-fg-base', 'prod-fortigate', 'Fortinet', 'FG-200F-HW', 'FortiGate 200F Appliance', 'NGFW',
  'Appliance firewall Next-Gen performa tinggi untuk DC/HQ sebagai fondasi layanan keamanan jaringan.',
  '[]', 2, '12 bulan', 'HA Pair disarankan', 1, isoDaysAgo(20), isoDaysAgo(4)
);
insMod.run(
  'mod-fg-utp', 'prod-fortigate', 'Fortinet', 'FG-200F-UTP', 'FortiGuard UTP Bundle', 'License',
  'Bundel proteksi IPS, Antivirus, Web Filtering, dan DNS Security — membutuhkan appliance FortiGate 200F.',
  JSON.stringify(['mod-fg-base']), 2, '12 bulan', 'per appliance', 2, isoDaysAgo(20), isoDaysAgo(4)
);

// 4. 10 Realistic Projects across Presales & Post-Sales
const projectsSpec = [
  {
    id: 'prj-01', code: 'PRJ-2026-001', title: 'PoV Reveal(x) 360 NDR DC & DRC',
    client: 'Bank Nusantara Mandiri', partner: 'PT Solusi Integrasi Jaya',
    desc: 'Evaluasi NDR untuk trafik east-west Data Center Jakarta & DRC Surabaya (peak 40 Gbps).',
    track: 'presales', stage: 'pov_proposal', customStage: 'Year End Monitoring', phase: 'presales',
    status: 'in_progress', priority: 'critical', progress: 65,
    nextAction: 'Kirim ringkasan hasil W2 Workshop ke CISO\nKonfirmasi jadwal Wrap-Up dengan tim SOC',
    challenges: 'Menunggu approval mirror SPAN tambahan dari tim network core.',
    noActivity: 0, lastDaysAgo: 0, targetOffset: 12, creator: 'u-rina', updater: 'u-dina',
    members: [['u-rina', 'pic'], ['u-dina', 'sub_pic']], products: ['prod-extrahop'],
  },
  {
    id: 'prj-02', code: 'PRJ-2026-002', title: 'RFP Falcon XDR & Identity 2.500 Endpoint',
    client: 'Telko Prima Indonesia', partner: 'PT Mitra Cyber Nusantara',
    desc: 'Penggantian antivirus legacy ke CrowdStrike Falcon Insight XDR + Identity Protection.',
    track: 'presales', stage: 'rfp_negotiation', customStage: '', phase: 'presales',
    status: 'in_progress', priority: 'high', progress: 75,
    nextAction: 'Finalisasi BoQ versi v2 bersama tim procurement partner',
    challenges: '',
    noActivity: 0, lastDaysAgo: 1, targetOffset: 18, creator: 'u-dina', updater: 'u-rina',
    members: [['u-dina', 'pic'], ['u-rina', 'sub_pic']], products: ['prod-crowdstrike'],
  },
  {
    id: 'prj-03', code: 'PRJ-2026-003', title: 'Sizing Endpoint + NDR Rumah Sakit',
    client: 'RS Medika Sejahtera', partner: 'PT Delta Sistem',
    desc: 'Assessment awal proteksi endpoint medis & segmentasi jaringan (stale >7 hari untuk demo alert).',
    track: 'presales', stage: 'demo_sizing', customStage: '', phase: 'presales',
    status: 'in_progress', priority: 'medium', progress: 35,
    nextAction: 'Follow up jadwal demo ulang dengan IT Manager RS',
    challenges: 'Pic customer sedang audit akreditasi rumah sakit.',
    noActivity: 0, lastDaysAgo: 11, targetOffset: 25, creator: 'u-dina', updater: 'u-dina',
    members: [['u-dina', 'pic']], products: ['prod-crowdstrike', 'prod-extrahop'],
  },
  {
    id: 'prj-04', code: 'PRJ-2026-004', title: 'Refresh NGFW FortiGate 12 Cabang',
    client: 'PT Energi Khatulistiwa', partner: 'PT Graha Tekno',
    desc: 'Penggantian firewall cabang mining & integrasi SD-WAN ke HQ Jakarta.',
    track: 'presales', stage: 'discovery', customStage: '', phase: 'presales',
    status: 'blocked', priority: 'high', progress: 20,
    nextAction: 'Tunggu daftar bandwidth VPN per site dari customer',
    challenges: 'BLOCKER: Data topologi WAN 5 site Kalimantan belum dikirim.',
    noActivity: 0, lastDaysAgo: 3, targetOffset: 30, creator: 'u-dina', updater: 'u-bima',
    members: [['u-dina', 'pic'], ['u-bima', 'sub_pic']], products: ['prod-fortigate'],
  },
  {
    id: 'prj-05', code: 'PRJ-2026-005', title: 'Discovery Network Visibility Pusat Data',
    client: 'Kementerian Digital RI', partner: 'PT Bhinneka IT',
    desc: 'Peluang baru tanpa SE ditugaskan (untuk demo Unassigned alert di Workload Monitor).',
    track: 'presales', stage: 'discovery', customStage: '', phase: 'presales',
    status: 'planned', priority: 'high', progress: 5,
    nextAction: 'Assign PIC SE untuk meeting discovery awal',
    challenges: '',
    noActivity: 0, lastDaysAgo: 2, targetOffset: 40, creator: 'u-fajar', updater: 'u-fajar',
    members: [], products: ['prod-extrahop'],
  },
  {
    id: 'prj-06', code: 'PRJ-2026-006', title: 'Evaluasi Falcon Cloud Security',
    client: 'PT Retail Sentosa', partner: '',
    desc: 'Deal sedang hold karena freeze anggaran Q1 (flag No current activity).',
    track: 'presales', stage: 'discovery', customStage: '', phase: 'presales',
    status: 'on_hold', priority: 'low', progress: 15,
    nextAction: 'Cek ulang budget kuartal depan',
    challenges: 'Budget freeze sampai Q2.',
    noActivity: 1, lastDaysAgo: 18, targetOffset: 60, creator: 'u-rina', updater: 'u-fajar',
    members: [['u-rina', 'pic']], products: ['prod-crowdstrike'],
  },
  {
    id: 'prj-07', code: 'PRJ-2026-007', title: 'Deployment CrowdStrike 800 Server',
    client: 'PT Asuransi Karya', partner: 'PT Sinar Solusi',
    desc: 'PO sudah terbit — siap 1-klik Handover ke Post-Sales!',
    track: 'presales', stage: 'won_handover', customStage: '', phase: 'handover',
    status: 'in_progress', priority: 'high', progress: 100,
    nextAction: 'Klik Handover ke Post-Sales & jadwalkan Kickoff bersama Bima',
    challenges: '',
    noActivity: 0, lastDaysAgo: 1, targetOffset: 7, creator: 'u-rina', updater: 'u-najib',
    members: [['u-rina', 'pic']], products: ['prod-crowdstrike'],
  },
  {
    id: 'prj-08', code: 'PRJ-2026-008', title: 'Implementasi ExtraHop EDA 6200 & Recordstore',
    client: 'Bank Sentral Daerah', partner: 'PT Solusi Integrasi Jaya',
    desc: 'Pemasangan sensor fisik, konfigurasi SPAN Core Switch, integrasi SIEM, dan training admin.',
    track: 'postsales', stage: 'implementation', customStage: '', phase: 'postsales',
    status: 'in_progress', priority: 'critical', progress: 65,
    nextAction: 'Tuning detection rule NDR\nFinalisasi integrasi syslog ke SOC',
    challenges: 'Maintenance window rack server hanya tersedia Sabtu malam.',
    noActivity: 0, lastDaysAgo: 1, targetOffset: 15, creator: 'u-bima', updater: 'u-bima',
    members: [['u-bima', 'pic'], ['u-dina', 'sub_pic']], products: ['prod-extrahop'],
  },
  {
    id: 'prj-09', code: 'PRJ-2026-009', title: 'Rollout Falcon Prevent 1.200 Endpoint',
    client: 'PT Manufaktur Jaya', partner: 'PT Delta Sistem',
    desc: 'Tahap persiapan deployment agent bertahap untuk pabrik Cikarang & Karawang.',
    track: 'postsales', stage: 'staging_transit', customStage: '', phase: 'postsales',
    status: 'in_progress', priority: 'medium', progress: 30,
    nextAction: 'Validasi koneksi proxy pabrik Karawang sebelum pilot 50 PC',
    challenges: '',
    noActivity: 0, lastDaysAgo: 2, targetOffset: 28, creator: 'u-bima', updater: 'u-bima',
    members: [['u-bima', 'pic']], products: ['prod-crowdstrike'],
  },
  {
    id: 'prj-10', code: 'PRJ-2026-010', title: 'UAT & BAST Reveal(x) 360 Campus Core',
    client: 'Universitas Teknologi Nasional', partner: 'PT Bhinneka IT',
    desc: 'Seluruh kriteria teknis telah lolos; tahap tanda tangan dokumen BAST akhir.',
    track: 'postsales', stage: 'uat_bast', customStage: '', phase: 'postsales',
    status: 'in_progress', priority: 'medium', progress: 90,
    nextAction: 'Kirim dokumen BAST final untuk tanda tangan Wakil Rektor IT',
    challenges: '',
    noActivity: 0, lastDaysAgo: 0, targetOffset: 5, creator: 'u-bima', updater: 'u-rina',
    members: [['u-bima', 'pic'], ['u-rina', 'sub_pic']], products: ['prod-extrahop'],
  },
];

const insProj = db.prepare(`
  INSERT INTO projects (
    id, code, title, client_name, partner_name, description, track, stage, custom_stage, phase,
    status, priority, progress, next_action, challenges, no_current_activity,
    last_activity_at, handed_over_at, start_date, target_date, created_by, updated_by, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
const insPM = db.prepare(`
  INSERT INTO project_members (project_id, user_id, assignment_role, added_by, created_at) VALUES (?, ?, ?, ?, ?)
`);
const insPP = db.prepare(`
  INSERT INTO project_products (project_id, product_id, created_at) VALUES (?, ?, ?)
`);
const insUpd = db.prepare(`
  INSERT INTO project_updates (id, project_id, user_id, note, is_blocker, phase_snapshot, status_snapshot, progress_snapshot, stage_label, next_action_snapshot, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
const insCrit = db.prepare(`
  INSERT INTO project_criteria (id, project_id, title, status, notes, created_by, updated_by, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
`);

for (const p of projectsSpec) {
  const createdAt = isoDaysAgo(p.lastDaysAgo + 21);
  const updatedAt = isoDaysAgo(p.lastDaysAgo);
  insProj.run(
    p.id, p.code, p.title,
    encryptPii(p.client, `projects:client:${p.id}`),
    p.partner ? encryptPii(p.partner, `projects:partner:${p.id}`) : '',
    p.desc, p.track, p.stage, p.customStage, p.phase,
    p.status, p.priority, p.progress, p.nextAction, p.challenges, p.noActivity,
    updatedAt, p.track === 'postsales' ? isoDaysAgo(20) : null,
    dateDaysFromNow(-(p.lastDaysAgo + 21)), dateDaysFromNow(p.targetOffset),
    p.creator, p.updater, createdAt, updatedAt
  );
  for (const [uid, role] of p.members) insPM.run(p.id, uid, role, p.creator, createdAt);
  for (const prid of p.products) insPP.run(p.id, prid, createdAt);

  recordAudit(db, {
    entityType: 'project', entityId: p.id, entityLabel: `${p.code} · ${p.client}`,
    action: 'created', user: userById[p.creator],
    summary: `Project dibuat di ${p.track === 'postsales' ? 'Post-Sales' : 'Presales'}.`,
    now: createdAt,
  });
}

// Detailed Criteria & Bullet Chronological Feed on key demo projects
insCrit.run(newId(), 'prj-01', 'Konektivitas TAP/SPAN & dekripsi TLS 1.3 trafik core DC', 'passed', 'Loss rate < 0.01%', 'u-rina', 'u-dina', isoDaysAgo(14), isoDaysAgo(5));
insCrit.run(newId(), 'prj-01', 'Deteksi otomatis lateral movement & Kerberos anomaly', 'in_progress', 'Menunggu simulasi red team', 'u-rina', 'u-rina', isoDaysAgo(14), isoDaysAgo(1));
insCrit.run(newId(), 'prj-01', 'Integrasi alert ExtraHop ke SIEM SOC customer', 'blocked', 'Firewall port 443 belum dibuka', 'u-dina', 'u-dina', isoDaysAgo(10), isoDaysAgo(1));

insCrit.run(newId(), 'prj-02', 'Simulasi pencegahan ransomware di 20 endpoint pilot', 'passed', 'Seluruh payload terblokir', 'u-dina', 'u-dina', isoDaysAgo(12), isoDaysAgo(4));
insCrit.run(newId(), 'prj-02', 'Review sizing log retention Next-Gen SIEM', 'in_progress', '', 'u-dina', 'u-rina', isoDaysAgo(6), isoDaysAgo(1));

insCrit.run(newId(), 'prj-08', 'Mounting appliance EDA 6200 & Recordstore EXA 5200', 'passed', '', 'u-bima', 'u-bima', isoDaysAgo(16), isoDaysAgo(9));
insCrit.run(newId(), 'prj-08', 'Validasi feed trafik VLAN Server Farm & DMZ', 'in_progress', '', 'u-bima', 'u-dina', isoDaysAgo(8), isoDaysAgo(1));

insUpd.run(newId(), 'prj-01', 'u-rina', 'Pre-PoV kickoff selesai\nTopologi TAP/SPAN DC Jakarta tervalidasi\nDemo unit EDA 6200 dijadwalkan kirim besok', 0, 'presales', 'in_progress', 35, 'PoV / Proposal', 'Pastikan tim network siapkan rack 2U & SFP+ 10G', isoDaysAgo(14));
insUpd.run(newId(), 'prj-01', 'u-dina', 'W2 Workshop selesai bersama tim SOC\n3 anomali DNS tunneling terdeteksi saat PoV\nExecutive summary sedang dirapikan', 0, 'presales', 'in_progress', 60, 'W2 Workshop', 'Review draft Wrap-Up deck bersama Leader', isoDaysAgo(4));
insUpd.run(newId(), 'prj-01', 'u-dina', 'Assist monitoring trafik libur akhir tahun\nSemua sensor stabil dengan throughput rata-rata 28 Gbps\nTidak ada drop packet signifikan', 0, 'presales', 'in_progress', 65, 'Year End Monitoring', 'Kirim ringkasan hasil W2 Workshop ke CISO\nKonfirmasi jadwal Wrap-Up dengan tim SOC', isoDaysAgo(0, 10, 15));

insUpd.run(newId(), 'prj-02', 'u-dina', 'RFP clarification session selesai\nMenambahkan opsi Falcon Identity Protection 2.500 user', 0, 'presales', 'in_progress', 75, 'RFP / Negosiasi', 'Finalisasi BoQ versi v2 bersama tim procurement partner', isoDaysAgo(1));
insUpd.run(newId(), 'prj-04', 'u-dina', 'BLOCKER: Data topologi WAN 5 site Kalimantan belum dikirim oleh customer.\nFollow up ulang melalui partner PT Graha Tekno.', 1, 'presales', 'blocked', 20, 'Discovery', 'Tunggu daftar bandwidth VPN per site dari customer', isoDaysAgo(3));
insUpd.run(newId(), 'prj-08', 'u-bima', 'Konfigurasi SPAN Core Switch selesai\nLanjut tuning detection rule NDR & integrasi SIEM', 0, 'postsales', 'in_progress', 65, 'Implementation', 'Tuning detection rule NDR\nFinalisasi integrasi syslog ke SOC', isoDaysAgo(1));
insUpd.run(newId(), 'prj-10', 'u-bima', 'UAT 100% lulus\nDraft BAST sudah dikirim ke tim IT kampus', 0, 'postsales', 'in_progress', 90, 'UAT / BAST', 'Follow up tanda tangan BAST final', isoDaysAgo(0, 8, 45));

// 5. Local sample documents inside data-demo/uploads/
const insDoc = db.prepare(`
  INSERT INTO project_documents (id, project_id, uploaded_by, category, version_note, original_name, stored_name, mime_type, size_bytes, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
const sampleDocs = [
  { projectId: 'prj-01', userId: 'u-rina', cat: 'topologi', ver: 'v1.2 Final SPAN', name: 'Topologi-PoV-Bank-Nusantara.txt', content: 'TOPOLOGI PoV EXTRAHOP - BANK NUSANTARA MANDIRI (MOCK DATA)\nCore Switch A/B -> Optical TAP 40G -> EDA 6200 Demo Unit\nManagement VLAN: 10.200.10.0/24\nRecordstore: Cloud EXA Trial\n' },
  { projectId: 'prj-01', userId: 'u-dina', cat: 'proposal', ver: 'Draft Wrap-Up', name: 'Executive-Summary-PoV-W2.txt', content: 'RINGKASAN W2 WORKSHOP (MOCK DATA)\n- Trafik dianalisis: 28 Gbps rata-rata\n- Temuan utama: 3 DNS tunneling anomaly & 1 misconfig TLS 1.1\n- Rekomendasi: Reveal(x) 360 NDR + Recordstore\n' },
  { projectId: 'prj-02', userId: 'u-dina', cat: 'boq', ver: 'v2.0 Revisi', name: 'Draft-BoQ-Telko-Prima.txt', content: 'BILL OF QUANTITIES (MOCK DATA)\n- CS-FALCON-XDR x 2500 endpoint (12 bulan)\n- CS-FALCON-IDP x 2500 identity (12 bulan)\n' },
  { projectId: 'prj-10', userId: 'u-bima', cat: 'bast', ver: 'Draft TTD', name: 'Draft-BAST-Universitas-Teknologi.txt', content: 'BERITA ACARA SERAH TERIMA (MOCK DATA)\nSeluruh instalasi & UAT dinyatakan PASS.\n' },
];
for (const d of sampleDocs) {
  const dir = path.join(config.uploadsDir, d.projectId);
  fs.mkdirSync(dir, { recursive: true });
  const docId = newId();
  const stored = `${docId}-${d.name}`;
  const full = path.join(dir, stored);
  fs.writeFileSync(full, d.content, 'utf8');
  insDoc.run(docId, d.projectId, d.userId, d.cat, d.ver, d.name, stored, 'text/plain', Buffer.byteLength(d.content), isoDaysAgo(2));
}

// 6. Demo Units (5 units) + History
const insUnit = db.prepare(`
  INSERT INTO demo_units (id, name, model, serial_number, product_id, owner, status, project_id, customer_name, pic_user_id, location, notes, created_by, updated_by, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'u-najib', ?, ?, ?)
`);
const insUnitHist = db.prepare(`
  INSERT INTO demo_unit_history (id, unit_id, action, status_snapshot, customer_name, notes, actor_id, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)
`);
const unitsSpec = [
  { id: 'unit-01', name: 'ExtraHop EDA 6200 #1', model: 'EDA 6200', sn: 'EH-DEMO-6200-01', prod: 'prod-extrahop', status: 'on_pov', proj: 'prj-01', cust: 'Bank Nusantara Mandiri', pic: 'u-rina', loc: 'DC Jakarta customer', notes: 'Sedang dipakai PoV Bank Nusantara' },
  { id: 'unit-02', name: 'ExtraHop EDA 1200v Lab', model: 'EDA 1200v', sn: 'EH-DEMO-1200V-02', prod: 'prod-extrahop', status: 'ready', proj: null, cust: '', pic: null, loc: 'Virtus Lab Jakarta', notes: 'Siap dipinjam untuk PoV virtual' },
  { id: 'unit-03', name: 'CrowdStrike Falcon Lab Kit', model: 'Cloud Tenant', sn: 'CS-DEMO-TENANT-01', prod: 'prod-crowdstrike', status: 'booked', proj: 'prj-02', cust: 'Telko Prima Indonesia', pic: 'u-dina', loc: 'Cloud Tenant AP-SE', notes: 'Dibooking untuk simulasi XDR lanjutan' },
  { id: 'unit-04', name: 'FortiGate 200F Demo', model: 'FG-200F', sn: 'FG-DEMO-200F-01', prod: 'prod-fortigate', status: 'ready', proj: null, cust: '', pic: null, loc: 'Gudang Demo Virtus Lt. 5', notes: 'Sudah reset factory default' },
  { id: 'unit-05', name: 'ExtraHop EXA 5200', model: 'EXA 5200', sn: 'EH-DEMO-EXA-01', prod: 'prod-extrahop', status: 'maintenance', proj: null, cust: '', pic: null, loc: 'Service Center Jakarta', notes: 'Upgrade firmware & penggantian fan PSU' },
];
for (const u of unitsSpec) {
  insUnit.run(u.id, u.name, u.model, u.sn, u.prod, 'Virtus Pool', u.status, u.proj, u.cust, u.pic, u.loc, u.notes, u.pic || 'u-najib', isoDaysAgo(20), isoDaysAgo(1));
  insUnitHist.run(newId(), u.id, 'created', 'ready', '', 'Unit masuk inventaris demo LAN.', 'u-najib', isoDaysAgo(20));
  if (u.status === 'on_pov') {
    insUnitHist.run(newId(), u.id, 'assigned_pov', 'on_pov', u.cust, 'Assigned ke POV-2026-001', 'u-rina', isoDaysAgo(12));
  }
}

// 7. PoVs (3 active including <=14d expiry alerts, 1 finished won) + Criteria + pov_logs
const insPov = db.prepare(`
  INSERT INTO povs (
    id, code, project_id, product_id, customer_name, partner_name, platform, modules_json,
    stage, custom_stage, status, lead_by, engagement, main_pic_id, backup_pic_id, demo_unit_id,
    competition, license_expiry, result_notes, architecture_notes, docs_links_json, created_by, updated_by, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', ?, ?, ?, ?)
`);
const insPovCrit = db.prepare(`
  INSERT INTO pov_criteria (id, pov_id, title, status, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
`);
const insPovLog = db.prepare(`
  INSERT INTO pov_logs (id, pov_id, user_id, author_name, stage_label, note, next_action, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
`);
const povsSpec = [
  { id: 'pov-01', code: 'POV-2026-001', proj: 'prj-01', prod: 'prod-extrahop', cust: 'Bank Nusantara Mandiri', partner: 'PT Solusi Integrasi Jaya', platform: 'Reveal(x) 360', mods: ['NDR', 'IDS', 'Recordstore'], stage: 'w2_workshop', custom: 'Year End Monitoring', status: 'active', lead: 'joint', eng: 'high', main: 'u-rina', backup: 'u-dina', unit: 'unit-01', comp: 'Darktrace, Vectra', expOffset: 5, arch: 'Optical TAP 40G core switch Jakarta -> EDA 6200', notes: 'Lisensi tinggal 5 hari, perlu perpanjangan jika wrap-up mundur.' },
  { id: 'pov-02', code: 'POV-2026-002', proj: 'prj-02', prod: 'prod-crowdstrike', cust: 'Telko Prima Indonesia', partner: 'PT Mitra Cyber Nusantara', platform: 'Falcon XDR', mods: ['Endpoint', 'XDR', 'Identity'], stage: 'data_feed', custom: '', status: 'active', lead: 'disti', eng: 'high', main: 'u-dina', backup: 'u-rina', unit: 'unit-03', comp: 'SentinelOne', expOffset: 11, arch: 'Agent pilot di 50 Windows/Linux servers + AD DC', notes: 'Menunggu approval deploy di segmen server produksi.' },
  { id: 'pov-03', code: 'POV-2026-003', proj: 'prj-03', prod: 'prod-extrahop', cust: 'RS Medika Sejahtera', partner: 'PT Delta Sistem', platform: 'Reveal(x) 360', mods: ['NDR', 'NPM'], stage: 'pre_pov', custom: '', status: 'active', lead: 'vendor', eng: 'waiting_customer', main: 'u-dina', backup: 'u-bima', unit: null, comp: 'Cisco Stealthwatch', expOffset: 28, arch: 'SPAN port core switch gedung utama', notes: 'Menunggu jadwal dari rumah sakit.' },
  { id: 'pov-04', code: 'POV-2026-004', proj: 'prj-10', prod: 'prod-extrahop', cust: 'Universitas Teknologi Nasional', partner: 'PT Bhinneka IT', platform: 'Reveal(x) 360', mods: ['NDR', 'NPM'], stage: 'wrap_up', custom: '', status: 'won', lead: 'joint', eng: 'high', main: 'u-bima', backup: 'u-rina', unit: null, comp: 'Arista NDR', expOffset: -10, arch: 'Selesai & lanjut PO', notes: 'Won! Lesson learned: fokus ke visibilitas DNS & latency aplikasi kampus.' },
];
for (const pv of povsSpec) {
  insPov.run(
    pv.id, pv.code, pv.proj, pv.prod,
    encryptPii(pv.cust, `povs:customer:${pv.id}`),
    pv.partner ? encryptPii(pv.partner, `povs:partner:${pv.id}`) : '',
    pv.platform, JSON.stringify(pv.mods), pv.stage, pv.custom, pv.status,
    pv.lead, pv.eng, pv.main, pv.backup, pv.unit, pv.comp,
    dateDaysFromNow(pv.expOffset), pv.notes, pv.arch, pv.main, pv.backup || pv.main, isoDaysAgo(16), isoDaysAgo(1)
  );
}
insPovCrit.run(newId(), 'pov-01', 'Dekripsi trafik East-West DC Jakarta', 'passed', 'Berhasil 28 Gbps', isoDaysAgo(14), isoDaysAgo(5));
insPovCrit.run(newId(), 'pov-01', 'Deteksi DNS Tunneling & Lateral Movement', 'passed', '3 kasus terdeteksi', isoDaysAgo(14), isoDaysAgo(3));
insPovCrit.run(newId(), 'pov-01', 'Wrap-Up deck ke CISO & VP IT', 'in_progress', '', isoDaysAgo(5), isoDaysAgo(1));
insPovCrit.run(newId(), 'pov-02', 'Block ransomware simulation', 'passed', '', isoDaysAgo(10), isoDaysAgo(2));
insPovCrit.run(newId(), 'pov-02', 'Identity AD anomaly test', 'in_progress', '', isoDaysAgo(6), isoDaysAgo(1));

insPovLog.run(newId(), 'pov-01', 'u-dina', 'Dina Maharani', 'Year End Monitoring', 'Assist monitoring libur akhir tahun\nTrafik stabil tanpa packet drop', 'Siapkan Wrap-Up sebelum lisensi habis H-5', isoDaysAgo(0, 10, 0));
insPovLog.run(newId(), 'pov-01', 'u-rina', 'Rina Kusuma', 'W2 Workshop', 'Workshop deteksi ancaman bersama SOC selesai', 'Jadwalkan Wrap-Up eksekutif', isoDaysAgo(4));
insPovLog.run(newId(), 'pov-02', 'u-dina', 'Dina Maharani', 'Data Feed Validation', '50 agent Windows & Linux berhasil melapor ke tenant demo', 'Lanjut aktivasi Identity Protection pada DC lab', isoDaysAgo(2));

// 7b. Inventaris Aksesoris & PoV Links + PQC-encrypted Demo Vault
const insAcc = db.prepare(`
  INSERT INTO inventory_accessories (id, name, category, spec, serial_or_asset, total_qty, location, notes, created_by, updated_by, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
const accSpec = [
  ['acc-sfp-10g', 'SFP+ 10G SR Multimode', 'sfp', '850nm LC Duplex', 'VTI-ACC-SFP10', 10, 'Office Jakarta', 'Kompatibel ExtraHop EDA 6200 & switch core', 'u-najib'],
  ['acc-fiber-om4', 'Fiber Patch Cord LC-LC OM4', 'fiber_cable', '5 meter Multimode', 'VTI-ACC-OM4-5M', 12, 'Office Jakarta', 'Kabel optik utama PoV', 'u-najib'],
  ['acc-tap-10g', 'Network TAP 10G Optical 50/50', 'tap_splitter', 'SM/MM LC Passive', 'VTI-TAP-10G-01', 3, 'Office Jakarta', 'Untuk capture mirror tanpa SPAN load', 'u-rina'],
  ['acc-console', 'Kabel Console USB to RJ45', 'console_cable', 'FTDI 1.8m', 'VTI-CON-01', 6, 'Tas SE Jakarta', 'Initial setup sensor di lokasi customer', 'u-bima'],
  ['acc-pwr-c13', 'Power Cord C13-C14', 'power_adapter', '2m 10A PDU Rack', 'VTI-PWR-C13', 8, 'Office Jakarta', 'Kabel power rak datacenter', 'u-dina'],
];
for (const a of accSpec) {
  insAcc.run(a[0], a[1], a[2], a[3], a[4], a[5], a[6], a[7], a[8], a[8], isoDaysAgo(20), isoDaysAgo(2));
}
const insPovAcc = db.prepare(`
  INSERT INTO pov_accessories (id, pov_id, accessory_id, qty, notes, assigned_by, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)
`);
insPovAcc.run(newId(), 'pov-01', 'acc-sfp-10g', 4, 'Dual port uplink & TAP feed EDA 6200', 'u-rina', isoDaysAgo(12), isoDaysAgo(12));
insPovAcc.run(newId(), 'pov-01', 'acc-fiber-om4', 4, 'Patch cord rack core ke sensor', 'u-rina', isoDaysAgo(12), isoDaysAgo(12));
insPovAcc.run(newId(), 'pov-01', 'acc-tap-10g', 1, 'Dipasang di core switch DC Jakarta', 'u-rina', isoDaysAgo(12), isoDaysAgo(12));
insPovAcc.run(newId(), 'pov-02', 'acc-console', 1, 'Cadangan onsite setup', 'u-dina', isoDaysAgo(8), isoDaysAgo(8));

const insVault = db.prepare(`
  INSERT INTO pov_vault_entries (id, pov_id, entry_type, label, host_url, username, secret_value, notes, created_by, updated_by, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
const demoVaults = [
  ['vlt-01', 'pov-01', 'credential', 'ExtraHop EDA 6200 Web UI', 'https://10.200.10.15', 'setup', 'Demo-Sensor-UI#2026', 'Akses admin sensor demo Bank Nusantara (VLAN 99 MGMT).', 'u-rina'],
  ['vlt-02', 'pov-01', 'ssh_cli', 'ExtraHop Sensor SSH / CLI', '10.200.10.15:22', 'shell', 'Demo-SSH-Shell!98', 'Gunakan untuk cek status capture interface & tcpdump.', 'u-rina'],
  ['vlt-03', 'pov-01', 'license', 'Reveal(x) 360 PoV License Code', 'https://extrahop.cloud', '', 'EH-POV-DEMO-2026-99A8-77B2-CC41', 'License demo berlaku H-5, koordinasikan perpanjangan bila wrap-up mundur.', 'u-najib'],
];
for (const v of demoVaults) {
  insVault.run(
    v[0], v[1], v[2], v[3], v[4],
    v[5] ? encryptPii(v[5], `pov_vault:user:${v[0]}`) : '',
    v[6] ? encryptPii(v[6], `pov_vault:secret:${v[0]}`) : '',
    v[7] ? encryptPii(v[7], `pov_vault:notes:${v[0]}`) : '',
    v[8], v[8], isoDaysAgo(12), isoDaysAgo(2)
  );
}

// 7c. Demo multi-backup PICs + 1 pending approval on PoV & 1 pending Sub-PIC on Project
db.prepare(`
  INSERT OR IGNORE INTO pov_backup_pics (pov_id, user_id, approval_status, requested_by, approved_by, approved_at, approval_note, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)
`).run('pov-01', 'u-dina', 'approved', 'u-rina', 'u-najib', isoDaysAgo(11), '', isoDaysAgo(11));
db.prepare(`
  INSERT OR IGNORE INTO pov_backup_pics (pov_id, user_id, approval_status, requested_by, approved_by, approved_at, approval_note, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)
`).run('pov-01', 'u-bima', 'pending', 'u-rina', null, null, 'Butuh backup tambahan untuk monitoring malam libur akhir tahun.', isoDaysAgo(1));
db.prepare(`
  INSERT OR IGNORE INTO project_members (project_id, user_id, assignment_role, added_by, approval_status, approved_by, approved_at, approval_note, created_at)
  VALUES (?, ?, 'sub_pic', ?, 'pending', null, null, ?, ?)
`).run('prj-01', 'u-bima', 'u-rina', 'Bantu troubleshooting jaringan sisi DC DRC.', isoDaysAgo(1));

// 7d. Demo PM & Principal contacts (PQC-encrypted email & phone) + links to projects
const insContact = db.prepare(`
  INSERT OR IGNORE INTO stakeholder_contacts (
    id, name, role_type, company, product_id, email, phone, notes, is_active, created_by, updated_by, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 'u-najib', 'u-najib', ?, ?)
`);
const demoContacts = [
  ['cnt-pm-eh', 'Andi Pratama', 'pm', 'Virtus Technology', 'prod-extrahop', 'andi.pm@demo.local', '081211110001', 'PM lini produk Network & NDR'],
  ['cnt-pm-cs', 'Sari Wulandari', 'pm', 'Virtus Technology', 'prod-crowdstrike', 'sari.pm@demo.local', '081211110002', 'PM lini produk Endpoint & XDR'],
  ['cnt-pr-se-eh', 'Kevin Wijaya', 'principal_se', 'ExtraHop APAC', 'prod-extrahop', 'kevin.se@extrahop.demo', '081211110003', 'Solutions Architect / Principal SE ExtraHop'],
  ['cnt-pr-sls-cs', 'Hendro Susilo', 'principal_sales', 'CrowdStrike ID', 'prod-crowdstrike', 'hendro.sales@crowdstrike.demo', '081211110004', 'Account Executive / Sales Principal CrowdStrike'],
];
for (const c of demoContacts) {
  insContact.run(
    c[0], c[1], c[2], c[3], c[4],
    encryptPii(c[5], `contacts:email:${c[0]}`),
    encryptPii(c[6], `contacts:phone:${c[0]}`),
    c[7], isoDaysAgo(18), isoDaysAgo(2)
  );
}
db.prepare("UPDATE projects SET pm_contact_id = 'cnt-pm-eh' WHERE id IN ('prj-01','prj-03','prj-08','prj-10')").run();
db.prepare("UPDATE projects SET pm_contact_id = 'cnt-pm-cs' WHERE id IN ('prj-02','prj-09')").run();
const insPrinc = db.prepare('INSERT OR IGNORE INTO project_principals (project_id, contact_id, created_at) VALUES (?, ?, ?)');
insPrinc.run('prj-01', 'cnt-pr-se-eh', isoDaysAgo(12));
insPrinc.run('prj-02', 'cnt-pr-sls-cs', isoDaysAgo(10));
insPrinc.run('prj-03', 'cnt-pr-se-eh', isoDaysAgo(7));

// 8. BOM & VM Sizing Quotes (4 quotes including v1 & v2 Primary)
const insQuote = db.prepare(`
  INSERT INTO sizing_quotes (id, code, project_id, product_id, title, quote_type, version_num, is_primary, bom_items_json, vm_specs_json, notes, created_by, updated_by, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
insQuote.run(
  'qt-01', 'BOM-2026-001', 'prj-01', 'prod-extrahop', 'BOM ExtraHop DC Jakarta (Initial)', 'combined', 1, 0,
  JSON.stringify([
    { sku: 'EH-EDA-SENSOR', description: 'EDA Sensor (Hardware / Virtual)', vendor: 'ExtraHop', category: 'Sensor', qty: 1, term: '12 bulan', notes: 'DC Jakarta' },
    { sku: 'EH-RX360-NDR', description: 'Reveal(x) 360 NDR', vendor: 'ExtraHop', category: 'NDR', qty: 1, term: '12 bulan', notes: '' },
  ]),
  JSON.stringify({ overhead10: true, hostVcpu: 32, hostRamGb: 128, hostDiskGb: 4000, rows: [{ name: 'ExtraHop EDA Virtual Sensor', vcpu: 8, ramGb: 32, diskGb: 500, qty: 1 }] }),
  'Versi awal belum memasukkan DRC Surabaya.', 'u-rina', 'u-rina', isoDaysAgo(10), isoDaysAgo(10)
);
insQuote.run(
  'qt-02', 'BOM-2026-002', 'prj-01', 'prod-extrahop', 'BOM ExtraHop DC + DRC + Recordstore (Final)', 'combined', 2, 1,
  JSON.stringify([
    { sku: 'EH-EDA-SENSOR', description: 'EDA Sensor (Hardware / Virtual)', vendor: 'ExtraHop', category: 'Sensor', qty: 2, term: '36 bulan', notes: 'DC & DRC' },
    { sku: 'EH-RX360-NDR', description: 'Reveal(x) 360 NDR', vendor: 'ExtraHop', category: 'NDR', qty: 2, term: '36 bulan', notes: '' },
    { sku: 'EH-RX360-IDS', description: 'Reveal(x) 360 IDS', vendor: 'ExtraHop', category: 'IDS', qty: 2, term: '36 bulan', notes: '' },
    { sku: 'EH-EXA-REC', description: 'Recordstore (EXA / Cloud)', vendor: 'ExtraHop', category: 'Recordstore', qty: 1, term: '36 bulan', notes: '90 hari retention' },
  ]),
  JSON.stringify({ overhead10: true, hostVcpu: 64, hostRamGb: 256, hostDiskGb: 8000, rows: [{ name: 'EDA Virtual Sensor DC/DRC', vcpu: 16, ramGb: 64, diskGb: 1000, qty: 2 }, { name: 'Command Node', vcpu: 8, ramGb: 32, diskGb: 500, qty: 1 }] }),
  'Peak 40 Gbps east-west, 90 hari record retention.', 'u-rina', 'u-dina', isoDaysAgo(3), isoDaysAgo(1)
);
insQuote.run(
  'qt-03', 'BOM-2026-003', 'prj-02', 'prod-crowdstrike', 'BOM CrowdStrike 2.500 Endpoint + Identity', 'bom', 1, 1,
  JSON.stringify([
    { sku: 'CS-FALCON-PREV', description: 'Falcon Prevent (NGAV)', vendor: 'CrowdStrike', category: 'Endpoint', qty: 2500, term: '12 bulan', notes: 'per endpoint' },
    { sku: 'CS-FALCON-XDR', description: 'Falcon Insight XDR (EDR)', vendor: 'CrowdStrike', category: 'XDR', qty: 2500, term: '12 bulan', notes: 'per endpoint' },
    { sku: 'CS-FALCON-IDP', description: 'Falcon Identity Protection', vendor: 'CrowdStrike', category: 'Identity', qty: 2500, term: '12 bulan', notes: 'per identity' },
  ]),
  JSON.stringify({}),
  'Menunggu konfirmasi diskon multi-year dari principal.', 'u-dina', 'u-dina', isoDaysAgo(2), isoDaysAgo(1)
);
insQuote.run(
  'qt-04', 'BOM-2026-004', null, 'prod-fortigate', 'Template HA Pair FortiGate 200F + UTP', 'bom', 1, 0,
  JSON.stringify([
    { sku: 'FG-200F-HW', description: 'FortiGate 200F Appliance', vendor: 'Fortinet', category: 'NGFW', qty: 2, term: '12 bulan', notes: 'HA Pair' },
    { sku: 'FG-200F-UTP', description: 'FortiGuard UTP Bundle', vendor: 'Fortinet', category: 'License', qty: 2, term: '12 bulan', notes: '' },
  ]),
  JSON.stringify({}),
  'Template standar branch office & HQ menengah.', 'u-fajar', 'u-fajar', isoDaysAgo(8), isoDaysAgo(8)
);

// 9. Team Requests across ALL 4 Eisenhower Priority Matrix quadrants (Q1-Q4)
const insReq = db.prepare(`
  INSERT INTO team_requests (id, code, title, description, category, urgency, impact, status, project_id, product_id, requester_id, assigned_to, leader_response, due_date, wa_urgent_notified_date, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?)
`);
insReq.run('req-01', 'REQ-2026-001', 'Approval perpanjangan lisensi PoV Bank Nusantara (H-5)', 'Lisensi Reveal(x) 360 demo habis 5 hari lagi. Mohon eskalasi ke vendor agar tidak terputus saat Wrap-Up.', 'approval_budget', 'high', 'high', 'open', 'prj-01', 'prod-extrahop', 'u-rina', null, '', dateDaysFromNow(1), isoDaysAgo(1), isoDaysAgo(1));
insReq.run('req-02', 'REQ-2026-002', 'Butuh backup SE untuk troubleshooting blocker FortiGate', 'Dina sedang overload >100% dan perlu bantuan review topologi WAN 5 site.', 'resource_backup', 'high', 'high', 'delegated', 'prj-04', 'prod-fortigate', 'u-dina', 'u-bima', 'Bima membantu backup review WAN mulai Kamis pagi.', dateDaysFromNow(2), isoDaysAgo(2), isoDaysAgo(1));
insReq.run('req-03', 'REQ-2026-003', 'Rencana lab internal Falcon Next-Gen SIEM', 'Usulan pembangunan lab uji korelasi log untuk training tim Q1.', 'tooling_access', 'low', 'high', 'open', null, 'prod-crowdstrike', 'u-bima', null, '', dateDaysFromNow(14), isoDaysAgo(4), isoDaysAgo(4));
insReq.run('req-04', 'REQ-2026-004', 'Review arsitektur Sizing DC & DRC Bank Nusantara', 'Minta second opinion Leader sebelum dikirim ke CISO.', 'technical_review', 'low', 'high', 'done', 'prj-01', 'prod-extrahop', 'u-rina', 'u-fajar', 'Sudah direview & OK! Tambahkan catatan failover Recordstore di lampiran slide 4.', dateDaysFromNow(-1), isoDaysAgo(5), isoDaysAgo(2));
insReq.run('req-05', 'REQ-2026-005', 'Akses portal datasheet partner Fortinet', 'Perlu aktivasi akun portal SE untuk unduh release notes 7.4.', 'tooling_access', 'high', 'low', 'in_progress', null, 'prod-fortigate', 'u-bima', 'u-najib', 'Tiket aktivasi sudah dikirim ke admin partner.', dateDaysFromNow(1), isoDaysAgo(2), isoDaysAgo(1));
insReq.run('req-06', 'REQ-2026-006', 'Rapikan warna template PowerPoint internal lama', 'Permintaan kosmetik opsional jika ada waktu luang.', 'lainnya', 'low', 'low', 'deferred', null, null, 'u-rina', null, 'Ditunda sampai akhir kuartal agar fokus pada PoV Bank Nusantara & RFP Telko.', dateDaysFromNow(30), isoDaysAgo(7), isoDaysAgo(5));

// 10. Content Showcase Items (2 local files + 2 external links)
const scDir = path.join(config.uploadsDir, 'showcase');
fs.mkdirSync(scDir, { recursive: true });
const scHtml = `<!doctype html><html lang="id"><head><meta charset="utf-8"><title>Demo One-Pager ExtraHop</title></head><body style="font-family:sans-serif;padding:24px;background:#f1f8fe;color:#000957;"><h1>Virtus · ExtraHop Reveal(x) 360</h1><p>Contoh konten HTML interaktif aman (dirender di sandboxed iframe) untuk presentasi customer.</p><ul><li>Visibilitas East-West real-time</li><li>Deteksi ransomware & lateral movement</li><li>Integrasi SIEM & SOAR</li></ul></body></html>`;
const scHtmlName = 'sc-01-extrahop-onepager.html';
fs.writeFileSync(path.join(scDir, scHtmlName), scHtml, 'utf8');

const scTxt = 'PANDUAN DISCOVERY CROWDSTRIKE (MOCK DATA)\n1. Jumlah endpoint Windows/Mac/Linux\n2. Status Active Directory / Entra ID\n3. Kebutuhan Cloud Workload & Next-Gen SIEM\n';
const scTxtName = 'sc-02-crowdstrike-checklist.txt';
fs.writeFileSync(path.join(scDir, scTxtName), scTxt, 'utf8');

const insSc = db.prepare(`
  INSERT INTO showcase_items (id, title, description, kind, product_id, tags, external_url, original_name, stored_name, mime_type, size_bytes, uploaded_by, updated_by, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
insSc.run('sc-01', 'One-Pager ExtraHop Reveal(x) 360 (HTML Demo)', 'Preview interaktif sandbox untuk presentasi awal customer.', 'file', 'prod-extrahop', 'ndr,html,pitch', '', 'extrahop-onepager.html', scHtmlName, 'text/html', Buffer.byteLength(scHtml), 'u-rina', 'u-rina', isoDaysAgo(6), isoDaysAgo(6));
insSc.run('sc-02', 'Checklist Discovery CrowdStrike', 'Daftar pertanyaan wajib saat meeting pertama customer.', 'file', 'prod-crowdstrike', 'endpoint,discovery', '', 'crowdstrike-checklist.txt', scTxtName, 'text/plain', Buffer.byteLength(scTxt), 'u-dina', 'u-dina', isoDaysAgo(9), isoDaysAgo(9));
insSc.run('sc-03', 'Portal Dokumentasi Resmi Virtus', 'Tautan referensi utama ke website resmi Virtus Technology Indonesia.', 'link', null, 'virtus,referensi', 'https://www.virtusindonesia.com/en/', '', '', '', 0, 'u-najib', 'u-najib', isoDaysAgo(15), isoDaysAgo(15));
insSc.run('sc-04', 'ExtraHop Product Architecture Docs', 'Referensi arsitektur resmi ExtraHop untuk sizing sensor.', 'link', 'prod-extrahop', 'extrahop,docs', 'https://www.extrahop.com/', '', '', '', 0, 'u-fajar', 'u-fajar', isoDaysAgo(12), isoDaysAgo(12));

// 11. Biweekly Sync Meetings (2 meetings with open, done, and overdue items)
const insMtg = db.prepare(`
  INSERT INTO sync_meetings (id, title, meeting_date, deck_url, summary, created_by, updated_by, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
const insItem = db.prepare(`
  INSERT INTO sync_action_items (id, meeting_id, title, owner_id, customer_name, project_id, due_date, is_done, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
insMtg.run('mtg-01', 'Biweekly SE Sync — Akhir Desember 2026', dateDaysFromNow(-2), 'https://www.virtusindonesia.com/en/', 'Review PoV Bank Nusantara, eskalasi blocker FortiGate PT Energi, dan pembagian ulang beban Dina.', 'u-fajar', 'u-fajar', isoDaysAgo(2), isoDaysAgo(2));
insItem.run(newId(), 'mtg-01', 'Kirim perpanjangan lisensi PoV Bank Nusantara ke vendor', 'u-rina', 'Bank Nusantara Mandiri', 'prj-01', dateDaysFromNow(2), 0, isoDaysAgo(2), isoDaysAgo(2));
insItem.run(newId(), 'mtg-01', 'Rebalance 1 project dari Dina (overload) ke Bima', 'u-fajar', 'PT Energi Khatulistiwa', 'prj-04', dateDaysFromNow(-1), 0, isoDaysAgo(2), isoDaysAgo(2)); // Overdue
insItem.run(newId(), 'mtg-01', 'Finalisasi UAT & draft BAST Universitas Teknologi', 'u-bima', 'Universitas Teknologi Nasional', 'prj-10', dateDaysFromNow(5), 1, isoDaysAgo(2), isoDaysAgo(1));

insMtg.run('mtg-02', 'Biweekly SE Sync — Awal Desember 2026', dateDaysFromNow(-16), '', 'Kickoff persiapan PoV Q4 & update katalog Modules BOM.', 'u-najib', 'u-najib', isoDaysAgo(16), isoDaysAgo(16));
insItem.run(newId(), 'mtg-02', 'Update deskripsi 12 modules ExtraHop & CrowdStrike', 'u-najib', '', null, dateDaysFromNow(-10), 1, isoDaysAgo(16), isoDaysAgo(12));

// 12. Pre-seeded AI Briefings (offline ready — instant impressive Command Center!)
const todayKey = dateDaysFromNow(0);
const weekKey = `${new Date().getUTCFullYear()}-W53`;
const insBrief = db.prepare(`
  INSERT OR REPLACE INTO ai_briefings (id, kind, scope_key, user_id, period_key, title, summary_text, items_json, provider_used, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);

const managerItems = [
  { id: 'ai-m-1', text: 'PoV POV-2026-001 (Bank Nusantara Mandiri) tinggal 5 hari lagi — pastikan perpanjangan lisensi atau Wrap-Up.', projectCode: 'PRJ-2026-001', priority: 'high', done: false },
  { id: 'ai-m-2', text: 'Dina Maharani OVERLOAD (>100% kapasitas) — delegasikan dukungan PRJ-2026-004 ke Bima atau Rina.', projectCode: 'PRJ-2026-004', priority: 'high', done: false },
  { id: 'ai-m-3', text: 'PRJ-2026-005 (Kementerian Digital RI) belum memiliki PIC SE — segera tugaskan owner.', projectCode: 'PRJ-2026-005', priority: 'high', done: false },
  { id: 'ai-m-4', text: 'PRJ-2026-003 (RS Medika Sejahtera) idle 11 hari — lakukan follow-up jadwal demo.', projectCode: 'PRJ-2026-003', priority: 'medium', done: false },
  { id: 'ai-m-5', text: 'Request Q1 REQ-2026-001 menunggu approval Leader (H-1 due date).', projectCode: 'PRJ-2026-001', priority: 'high', done: false },
];
insBrief.run('br-mgr', 'daily_manager', 'team', null, todayKey, `Daily AI Advisor Leader · ${todayKey}`, 'Prioritas hari ini: amankan lisensi PoV Bank Nusantara (H-5), atasi overload Dina (>100%), assign PIC untuk peluang Kementerian Digital RI, dan tindak lanjut Request Q1.', JSON.stringify(managerItems), 'demo_seed', now);

const mondayItems = [
  { id: 'ai-w-1', text: '[Q1] Finalisasi perpanjangan lisensi & Wrap-Up Bank Nusantara Mandiri (PRJ-2026-001).', projectCode: 'PRJ-2026-001', priority: 'high', done: false },
  { id: 'ai-w-2', text: '[Handover] Jalankan 1-klik Handover PT Asuransi Karya (PRJ-2026-007) ke tim Post-Sales.', projectCode: 'PRJ-2026-007', priority: 'high', done: false },
  { id: 'ai-w-3', text: '[Blocker] Minta data topologi WAN 5 site PT Energi Khatulistiwa (PRJ-2026-004).', projectCode: 'PRJ-2026-004', priority: 'high', done: false },
  { id: 'ai-w-4', text: '[BAST] Pastikan tanda tangan BAST Universitas Teknologi Nasional selesai minggu ini.', projectCode: 'PRJ-2026-010', priority: 'medium', done: true },
  { id: 'ai-w-5', text: '[Hygiene] Update deal idle >7 hari (RS Medika Sejahtera) lewat 5-Min Pre-Sync Quick Update.', projectCode: 'PRJ-2026-003', priority: 'medium', done: false },
];
insBrief.run('br-mon', 'monday_weekly', 'team', null, weekKey, `Monday Take Notes AI · ${weekKey}`, 'Fokus minggu ini: tutup 1 BAST Post-Sales, selesaikan 1 Handover Won, amankan lisensi PoV H-5, dan bersihkan 1 deal stale + 1 unassigned.', JSON.stringify(mondayItems), 'demo_seed', now);

for (const u of usersSpec) {
  const pItems = [
    { id: `ai-p-${u.id}-1`, text: 'Periksa update terbaru & Success Criteria pada project aktif Anda.', projectCode: u.id === 'u-bima' ? 'PRJ-2026-008' : 'PRJ-2026-001', priority: 'high', done: false },
    { id: `ai-p-${u.id}-2`, text: 'Gunakan 5-Min Pre-Sync Quick Update untuk menjaga status bebas idle >7 hari.', projectCode: null, priority: 'medium', done: false },
  ];
  insBrief.run(`br-p-${u.id}`, 'daily_personal', u.id, u.id, todayKey, `Daily AI Advisor · ${u.name}`, `Ringkasan pribadi untuk ${u.name}: fokus selesaikan action item prioritas tertinggi dan pastikan catatan feed diperbarui hari ini.`, JSON.stringify(pItems), 'demo_seed', now);
}

// 13. Cross-module Audit Log entries with realistic field diffs
recordAudit(db, {
  entityType: 'project', entityId: 'prj-01', entityLabel: 'PRJ-2026-001 · Bank Nusantara Mandiri',
  action: 'logged', user: userById['u-dina'],
  changes: [
    { field: 'custom_stage', label: 'Custom Stage', from: '—', to: 'Year End Monitoring' },
    { field: 'progress', label: 'Progress', from: '60%', to: '65%' },
  ],
  summary: 'Assist monitoring trafik libur akhir tahun (28 Gbps stabil).',
  now: isoDaysAgo(0, 10, 15),
});
recordAudit(db, {
  entityType: 'module', entityId: 'mod-fg-utp', entityLabel: 'FG-200F-UTP · FortiGuard UTP Bundle',
  action: 'created', user: userById['u-fajar'],
  summary: 'Menambah module FortiGate dengan relasi prasyarat ke FG-200F-HW.',
  now: isoDaysAgo(4),
});
recordAudit(db, {
  entityType: 'pov', entityId: 'pov-01', entityLabel: 'POV-2026-001 · Bank Nusantara Mandiri',
  action: 'updated', user: userById['u-rina'],
  changes: [{ field: 'custom_stage', label: 'Custom Stage', from: 'W2 Workshop', to: 'Year End Monitoring' }],
  summary: 'Stage PoV diperbarui.',
  now: isoDaysAgo(1),
});
recordAudit(db, {
  entityType: 'request', entityId: 'req-04', entityLabel: 'REQ-2026-004 · Review arsitektur Sizing DC & DRC',
  action: 'updated', user: userById['u-fajar'],
  changes: [{ field: 'status', label: 'Status', from: 'open', to: 'done' }],
  summary: 'Sudah direview & OK! Tambahkan catatan failover Recordstore.',
  now: isoDaysAgo(2),
});
recordAudit(db, {
  entityType: 'sizing_quote', entityId: 'qt-02', entityLabel: 'BOM-2026-002 · BOM ExtraHop DC + DRC + Recordstore (Final)',
  action: 'created', user: userById['u-rina'],
  summary: 'Quote v2 (Primary) dibuat dengan 4 module.',
  now: isoDaysAgo(3),
});
recordAudit(db, {
  entityType: 'demo_unit', entityId: 'unit-01', entityLabel: 'ExtraHop EDA 6200 #1 (EH-DEMO-6200-01)',
  action: 'updated', user: userById['u-rina'],
  changes: [{ field: 'status', label: 'Status', from: 'ready', to: 'on_pov' }],
  summary: 'Dipinjam untuk POV-2026-001.',
  now: isoDaysAgo(12),
});

setSetting(db, 'wa_enabled', '0');
setSetting(db, 'ai_provider', 'local_summary');

console.log(`SEED DEMO SELESAI di ${TARGET_DATA_DIR}`);
console.log(`Users: ${usersSpec.length}, Projects: ${projectsSpec.length}, Products: 4, Modules: 14, PoVs: ${povsSpec.length}, DemoUnits: ${unitsSpec.length}, Quotes: 4, Requests: 6`);
console.log(`Password semua akun demo: ${DEMO_PASS}`);
closeDb();

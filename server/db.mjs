import { DatabaseSync } from 'node:sqlite';
import { config, ensureDataDirs } from './config.mjs';
import { blindIndexEmail, decryptPii, encryptPii, isPqcEncrypted, resetPqcKeyCache } from './pqc.mjs';

export const SECRET_SETTING_KEYS = new Set(['cf_api_token', 'custom_ai_key', 'webhook_url', 'wa_api_token']);

let dbInstance = null;

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('administrator','leader_team','presales','postsales','hybrid_se')),
  secondary_role TEXT CHECK(secondary_role IS NULL OR secondary_role IN ('administrator','leader_team','presales','postsales','hybrid_se')),
  password_hash TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  max_load_capacity REAL NOT NULL DEFAULT 5.0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  client_name TEXT NOT NULL,
  partner_name TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  track TEXT NOT NULL DEFAULT 'presales',
  stage TEXT NOT NULL DEFAULT 'discovery',
  phase TEXT NOT NULL CHECK(phase IN ('presales','handover','postsales','support')),
  status TEXT NOT NULL CHECK(status IN ('planned','in_progress','blocked','on_hold','done','cancelled')),
  priority TEXT NOT NULL CHECK(priority IN ('low','medium','high','critical')),
  progress INTEGER NOT NULL DEFAULT 0 CHECK(progress BETWEEN 0 AND 100),
  next_action TEXT NOT NULL DEFAULT '',
  challenges TEXT NOT NULL DEFAULT '',
  no_current_activity INTEGER NOT NULL DEFAULT 0,
  last_activity_at TEXT,
  handed_over_at TEXT,
  start_date TEXT,
  target_date TEXT,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS project_members (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  assignment_role TEXT NOT NULL CHECK(assignment_role IN ('pic','sub_pic')),
  added_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  PRIMARY KEY (project_id, user_id)
);

CREATE TABLE IF NOT EXISTS project_updates (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  note TEXT NOT NULL,
  is_blocker INTEGER NOT NULL DEFAULT 0,
  phase_snapshot TEXT NOT NULL,
  status_snapshot TEXT NOT NULL,
  progress_snapshot INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS project_documents (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  uploaded_by TEXT NOT NULL REFERENCES users(id),
  category TEXT NOT NULL CHECK(category IN ('proposal','boq','topologi','sow','bast','lainnya')),
  version_note TEXT NOT NULL DEFAULT '',
  original_name TEXT NOT NULL,
  stored_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS upload_sessions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  category TEXT NOT NULL,
  version_note TEXT NOT NULL DEFAULT '',
  original_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  total_size INTEGER NOT NULL,
  total_chunks INTEGER NOT NULL,
  received_chunks TEXT NOT NULL DEFAULT '[]',
  temp_path TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  name TEXT UNIQUE NOT NULL,
  vendor TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'Lainnya',
  description TEXT NOT NULL DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_products (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  proficiency TEXT NOT NULL DEFAULT 'primary' CHECK(proficiency IN ('primary','secondary')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, product_id)
);

CREATE TABLE IF NOT EXISTS project_products (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (project_id, product_id)
);

CREATE TABLE IF NOT EXISTS ai_briefings (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('daily_personal','daily_manager','monday_weekly')),
  scope_key TEXT NOT NULL,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  period_key TEXT NOT NULL,
  title TEXT NOT NULL,
  summary_text TEXT NOT NULL,
  items_json TEXT NOT NULL,
  provider_used TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(kind, scope_key, period_key)
);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_project_members_user ON project_members(user_id);
CREATE INDEX IF NOT EXISTS idx_project_updates_project ON project_updates(project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_project_documents_project ON project_documents(project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_briefings_lookup ON ai_briefings(kind, scope_key, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_products_product ON user_products(product_id);
CREATE INDEX IF NOT EXISTS idx_project_products_product ON project_products(product_id);

CREATE TABLE IF NOT EXISTS team_requests (
  id TEXT PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL CHECK(category IN ('resource_backup','escalation','technical_review','approval_budget','tooling_access','lainnya')),
  urgency TEXT NOT NULL CHECK(urgency IN ('high','low')),
  impact TEXT NOT NULL CHECK(impact IN ('high','low')),
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','in_progress','delegated','done','deferred','declined')),
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  requester_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  assigned_to TEXT REFERENCES users(id) ON DELETE SET NULL,
  leader_response TEXT NOT NULL DEFAULT '',
  due_date TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_team_requests_status ON team_requests(status, created_at DESC);

CREATE TABLE IF NOT EXISTS demo_units (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  model TEXT NOT NULL DEFAULT '',
  serial_number TEXT UNIQUE NOT NULL,
  product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  owner TEXT NOT NULL DEFAULT 'Virtus Pool',
  status TEXT NOT NULL DEFAULT 'ready' CHECK(status IN ('ready','on_pov','booked','maintenance')),
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  customer_name TEXT NOT NULL DEFAULT '',
  pic_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  location TEXT NOT NULL DEFAULT 'Office Jakarta',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS demo_unit_history (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL REFERENCES demo_units(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  status_snapshot TEXT NOT NULL,
  customer_name TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS povs (
  id TEXT PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  customer_name TEXT NOT NULL,
  partner_name TEXT NOT NULL DEFAULT '',
  platform TEXT NOT NULL DEFAULT '',
  modules_json TEXT NOT NULL DEFAULT '[]',
  stage TEXT NOT NULL DEFAULT 'pre_pov',
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','won','lost','cancelled')),
  lead_by TEXT NOT NULL DEFAULT 'joint' CHECK(lead_by IN ('joint','disti','vendor')),
  engagement TEXT NOT NULL DEFAULT 'high' CHECK(engagement IN ('high','waiting_customer','low_at_risk','other')),
  main_pic_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  backup_pic_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  demo_unit_id TEXT REFERENCES demo_units(id) ON DELETE SET NULL,
  competition TEXT NOT NULL DEFAULT '',
  license_expiry TEXT,
  result_notes TEXT NOT NULL DEFAULT '',
  architecture_notes TEXT NOT NULL DEFAULT '',
  docs_links_json TEXT NOT NULL DEFAULT '{}',
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pov_criteria (
  id TEXT PRIMARY KEY,
  pov_id TEXT NOT NULL REFERENCES povs(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'in_progress' CHECK(status IN ('in_progress','passed','failed','blocked')),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sizing_quotes (
  id TEXT PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  quote_type TEXT NOT NULL DEFAULT 'combined' CHECK(quote_type IN ('bom','vm_sizing','combined')),
  version_num INTEGER NOT NULL DEFAULT 1,
  is_primary INTEGER NOT NULL DEFAULT 0,
  bom_items_json TEXT NOT NULL DEFAULT '[]',
  vm_specs_json TEXT NOT NULL DEFAULT '{}',
  notes TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS showcase_items (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL CHECK(kind IN ('file','link')),
  product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  tags TEXT NOT NULL DEFAULT '',
  external_url TEXT NOT NULL DEFAULT '',
  original_name TEXT NOT NULL DEFAULT '',
  stored_name TEXT NOT NULL DEFAULT '',
  mime_type TEXT NOT NULL DEFAULT '',
  size_bytes INTEGER NOT NULL DEFAULT 0,
  uploaded_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS showcase_upload_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  tags TEXT NOT NULL DEFAULT '',
  original_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  total_size INTEGER NOT NULL,
  total_chunks INTEGER NOT NULL,
  received_chunks TEXT NOT NULL DEFAULT '[]',
  temp_path TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_meetings (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  meeting_date TEXT NOT NULL,
  deck_url TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_action_items (
  id TEXT PRIMARY KEY,
  meeting_id TEXT NOT NULL REFERENCES sync_meetings(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  owner_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  customer_name TEXT NOT NULL DEFAULT '',
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  due_date TEXT,
  is_done INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS product_modules (
  id TEXT PRIMARY KEY,
  product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  vendor TEXT NOT NULL DEFAULT '',
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  dependencies_json TEXT NOT NULL DEFAULT '[]',
  default_qty INTEGER NOT NULL DEFAULT 1,
  default_term TEXT NOT NULL DEFAULT '12 bulan',
  default_notes TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  entity_label TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  actor_name TEXT NOT NULL DEFAULT '',
  changes_json TEXT NOT NULL DEFAULT '[]',
  summary TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS project_criteria (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'in_progress' CHECK(status IN ('in_progress','passed','failed','blocked')),
  notes TEXT NOT NULL DEFAULT '',
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pov_logs (
  id TEXT PRIMARY KEY,
  pov_id TEXT NOT NULL REFERENCES povs(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  author_name TEXT NOT NULL DEFAULT '',
  stage_label TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL,
  next_action TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pov_vault_entries (
  id TEXT PRIMARY KEY,
  pov_id TEXT NOT NULL REFERENCES povs(id) ON DELETE CASCADE,
  entry_type TEXT NOT NULL DEFAULT 'credential' CHECK(entry_type IN ('credential','license','ssh_cli','console_url','other')),
  label TEXT NOT NULL,
  host_url TEXT NOT NULL DEFAULT '',
  username TEXT NOT NULL DEFAULT '',
  secret_value TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS inventory_accessories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'sfp' CHECK(category IN ('sfp','fiber_cable','copper_cable','tap_splitter','power_adapter','console_cable','other')),
  spec TEXT NOT NULL DEFAULT '',
  serial_or_asset TEXT NOT NULL DEFAULT '',
  total_qty INTEGER NOT NULL DEFAULT 1 CHECK(total_qty >= 0),
  location TEXT NOT NULL DEFAULT 'Office Jakarta',
  notes TEXT NOT NULL DEFAULT '',
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pov_accessories (
  id TEXT PRIMARY KEY,
  pov_id TEXT NOT NULL REFERENCES povs(id) ON DELETE CASCADE,
  accessory_id TEXT NOT NULL REFERENCES inventory_accessories(id) ON DELETE RESTRICT,
  qty INTEGER NOT NULL DEFAULT 1 CHECK(qty >= 1),
  notes TEXT NOT NULL DEFAULT '',
  assigned_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(pov_id, accessory_id)
);

CREATE TABLE IF NOT EXISTS pov_backup_pics (
  pov_id TEXT NOT NULL REFERENCES povs(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  approval_status TEXT NOT NULL DEFAULT 'approved' CHECK(approval_status IN ('approved','pending')),
  requested_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  approved_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  approved_at TEXT,
  approval_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  PRIMARY KEY (pov_id, user_id)
);

CREATE TABLE IF NOT EXISTS stakeholder_contacts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role_type TEXT NOT NULL CHECK(role_type IN ('pm','principal_se','principal_sales')),
  company TEXT NOT NULL DEFAULT '',
  product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS project_principals (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  contact_id TEXT NOT NULL REFERENCES stakeholder_contacts(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (project_id, contact_id)
);

CREATE INDEX IF NOT EXISTS idx_demo_unit_history_unit ON demo_unit_history(unit_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_povs_status ON povs(status, license_expiry);
CREATE INDEX IF NOT EXISTS idx_pov_vault_pov ON pov_vault_entries(pov_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_pov_accessories_pov ON pov_accessories(pov_id);
CREATE INDEX IF NOT EXISTS idx_pov_accessories_acc ON pov_accessories(accessory_id);
CREATE INDEX IF NOT EXISTS idx_pov_backup_pics_status ON pov_backup_pics(approval_status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_contacts_role ON stakeholder_contacts(role_type, is_active, name);
CREATE INDEX IF NOT EXISTS idx_project_principals_proj ON project_principals(project_id);
CREATE INDEX IF NOT EXISTS idx_sizing_project ON sizing_quotes(project_id, version_num DESC);
CREATE INDEX IF NOT EXISTS idx_sync_items_meeting ON sync_action_items(meeting_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_product_modules_product ON product_modules(product_id, sort_order, name);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_logs(entity_type, entity_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_project_criteria_project ON project_criteria(project_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_pov_logs_pov ON pov_logs(pov_id, created_at DESC);
`;

const DEFAULT_SETTINGS = [
  ['ai_provider', 'cloudflare'],
  ['cf_account_id', config.envCfAccountId],
  ['cf_api_token', config.envCfApiToken],
  ['cf_model', config.defaultCfModel],
  ['custom_ai_url', 'http://127.0.0.1:11434'],
  ['custom_ai_key', ''],
  ['custom_ai_model', 'llama3.1:8b'],
  ['schedule_timezone', config.defaultTimezone],
  ['daily_hour', '07:30'],
  ['monday_hour', '07:30'],
  ['webhook_url', ''],
  ['webhook_type', 'generic'],
  ['webhook_chat_id', ''],
  ['webhook_enabled', '0'],
  ['wa_enabled', '0'],
  ['wa_provider', 'waha'],
  ['wa_api_url', ''],
  ['wa_api_token', ''],
  ['wa_session', 'default'],
  ['wa_phone_number_id', ''],
  ['wa_group_id', ''],
  ['wa_leader_phone', ''],
  ['wa_notify_daily', '1'],
  ['wa_notify_monday', '1'],
  ['wa_notify_requests', '1'],
];

function ensureColumn(db, table, column, sqlDef) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${sqlDef}`);
  }
}

function runMigrations(db) {
  ensureColumn(db, 'users', 'max_load_capacity', 'REAL NOT NULL DEFAULT 5.0');
  ensureColumn(db, 'users', 'secondary_role', 'TEXT');
  ensureColumn(db, 'projects', 'track', "TEXT NOT NULL DEFAULT 'presales'");
  ensureColumn(db, 'projects', 'partner_name', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'projects', 'stage', "TEXT NOT NULL DEFAULT 'discovery'");
  ensureColumn(db, 'projects', 'next_action', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'projects', 'challenges', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'projects', 'no_current_activity', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'projects', 'last_activity_at', 'TEXT');
  ensureColumn(db, 'projects', 'handed_over_at', 'TEXT');
  ensureColumn(db, 'projects', 'custom_stage', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'projects', 'updated_by', 'TEXT');
  ensureColumn(db, 'project_updates', 'stage_label', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'project_updates', 'next_action_snapshot', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'povs', 'custom_stage', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'povs', 'updated_by', 'TEXT');
  ensureColumn(db, 'demo_units', 'created_by', 'TEXT');
  ensureColumn(db, 'demo_units', 'updated_by', 'TEXT');
  ensureColumn(db, 'products', 'created_by', 'TEXT');
  ensureColumn(db, 'products', 'updated_by', 'TEXT');
  ensureColumn(db, 'product_modules', 'created_by', 'TEXT');
  ensureColumn(db, 'product_modules', 'updated_by', 'TEXT');
  ensureColumn(db, 'sizing_quotes', 'updated_by', 'TEXT');
  ensureColumn(db, 'team_requests', 'updated_by', 'TEXT');
  ensureColumn(db, 'showcase_items', 'updated_by', 'TEXT');
  ensureColumn(db, 'sync_meetings', 'updated_by', 'TEXT');
  ensureColumn(db, 'users', 'email_hash', 'TEXT');
  ensureColumn(db, 'users', 'whatsapp_phone', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'team_requests', 'wa_urgent_notified_date', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'project_members', 'approval_status', "TEXT NOT NULL DEFAULT 'approved'");
  ensureColumn(db, 'project_members', 'approved_by', 'TEXT');
  ensureColumn(db, 'project_members', 'approved_at', 'TEXT');
  ensureColumn(db, 'project_members', 'approval_note', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'projects', 'pm_contact_id', 'TEXT');
  db.exec(`
    INSERT OR IGNORE INTO pov_backup_pics (pov_id, user_id, approval_status, requested_by, approved_by, approved_at, created_at)
    SELECT id, backup_pic_id, 'approved', created_by, created_by, created_at, created_at
    FROM povs
    WHERE backup_pic_id IS NOT NULL AND backup_pic_id != '';
  `);
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_hash ON users(email_hash);');

  const usersDdl = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'").get()?.sql || '';
  if (!usersDdl.includes("'administrator'")) {
    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.exec(`
        CREATE TABLE users_new (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          email TEXT UNIQUE NOT NULL,
          role TEXT NOT NULL CHECK(role IN ('administrator','leader_team','presales','postsales','hybrid_se')),
          secondary_role TEXT CHECK(secondary_role IS NULL OR secondary_role IN ('administrator','leader_team','presales','postsales','hybrid_se')),
          password_hash TEXT NOT NULL,
          is_active INTEGER NOT NULL DEFAULT 1,
          max_load_capacity REAL NOT NULL DEFAULT 5.0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        INSERT INTO users_new (id, name, email, role, secondary_role, password_hash, is_active, max_load_capacity, created_at, updated_at)
        SELECT id, name, email,
               CASE WHEN role = 'manager' THEN 'administrator' ELSE role END,
               NULL,
               password_hash, is_active, max_load_capacity, created_at, updated_at
        FROM users;
        DROP TABLE users;
        ALTER TABLE users_new RENAME TO users;
        COMMIT;
      `);
    } catch (err) {
      db.exec('ROLLBACK;');
      db.exec('PRAGMA foreign_keys = ON;');
      throw err;
    }
    db.exec('PRAGMA foreign_keys = ON;');
    const fkIssues = db.prepare('PRAGMA foreign_key_check').all();
    if (fkIssues.length > 0) {
      throw new Error(`Foreign key check failed after users role migration: ${JSON.stringify(fkIssues)}`);
    }
  }

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_projects_track_stage ON projects(track, stage);
    UPDATE projects SET last_activity_at = updated_at WHERE last_activity_at IS NULL;
    UPDATE projects SET track = 'postsales', stage = 'implementation'
      WHERE phase = 'postsales' AND track = 'presales' AND stage = 'discovery';
    UPDATE projects SET track = 'postsales', stage = 'support_done'
      WHERE phase = 'support' AND track = 'presales' AND stage = 'discovery';
    UPDATE projects SET track = 'postsales', stage = 'kickoff_handover'
      WHERE phase = 'handover' AND track = 'presales' AND stage = 'discovery';
  `);
}

export function getDb() {
  if (dbInstance) return dbInstance;
  ensureDataDirs();
  const db = new DatabaseSync(config.dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA_SQL);
  runMigrations(db);

  const now = new Date().toISOString();
  const seed = db.prepare('INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)');
  for (const [key, value] of DEFAULT_SETTINGS) {
    seed.run(key, value, now);
  }

  const seededRow = db.prepare("SELECT value FROM app_settings WHERE key = 'starter_products_seeded'").get();
  if (!seededRow) {
    const prodCount = db.prepare('SELECT COUNT(*) AS c FROM products').get().c;
    if (prodCount === 0) {
      const insertProd = db.prepare(`
        INSERT OR IGNORE INTO products (id, name, vendor, category, description, is_active, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 1, ?, ?)
      `);
      insertProd.run('prod-crowdstrike', 'CrowdStrike', 'CrowdStrike', 'Security', 'Endpoint Protection, Falcon XDR, Identity, Cloud Security & Next-Gen SIEM.', now, now);
      insertProd.run('prod-extrahop', 'ExtraHop', 'ExtraHop', 'Network', 'Reveal(x) 360 NDR, NPM, IDS, Forensics, Sensor & Recordstore.', now, now);
    }
    seed.run('starter_products_seeded', '1', now);
  }

  const seededModRow = db.prepare("SELECT value FROM app_settings WHERE key = 'starter_modules_seeded'").get();
  if (!seededModRow) {
    const modCount = db.prepare('SELECT COUNT(*) AS c FROM product_modules').get().c;
    if (modCount === 0) {
      const ehId = db.prepare("SELECT id FROM products WHERE id = 'prod-extrahop' OR LOWER(name) = 'extrahop' LIMIT 1").get()?.id || null;
      const csId = db.prepare("SELECT id FROM products WHERE id = 'prod-crowdstrike' OR LOWER(name) = 'crowdstrike' LIMIT 1").get()?.id || null;
      const insertMod = db.prepare(`
        INSERT OR IGNORE INTO product_modules (
          id, product_id, vendor, code, name, category, description,
          dependencies_json, default_qty, default_term, default_notes, sort_order, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const starterModules = [
        ['mod-eh-sensor', ehId, 'ExtraHop', 'EH-EDA-SENSOR', 'EDA Sensor (Hardware / Virtual)', 'Sensor',
          'Appliance sensor fisik/virtual yang menangkap & mendekripsi trafik jaringan (TAP/SPAN) sebagai fondasi pengumpulan data ExtraHop.',
          [], 1, '12 bulan', '', 1],
        ['mod-eh-ndr', ehId, 'ExtraHop', 'EH-RX360-NDR', 'Reveal(x) 360 NDR', 'NDR',
          'Deteksi ancaman berbasis AI/ML di trafik east-west & north-south, deteksi lateral movement, dan investigasi insiden jaringan.',
          ['mod-eh-sensor'], 1, '12 bulan', '', 2],
        ['mod-eh-npm', ehId, 'ExtraHop', 'EH-RX360-NPM', 'Reveal(x) 360 NPM', 'NPM',
          'Monitoring performa aplikasi & jaringan secara real-time (latency L2–L7, database, DNS, HTTP) untuk troubleshooting cepat.',
          ['mod-eh-sensor'], 1, '12 bulan', '', 3],
        ['mod-eh-ids', ehId, 'ExtraHop', 'EH-RX360-IDS', 'Reveal(x) 360 IDS', 'IDS',
          'Intrusion Detection System berbasis signature & behavioral di atas trafik yang sudah didekripsi sensor ExtraHop.',
          ['mod-eh-sensor', 'mod-eh-ndr'], 1, '12 bulan', '', 4],
        ['mod-eh-rec', ehId, 'ExtraHop', 'EH-EXA-REC', 'Recordstore (EXA / Cloud)', 'Recordstore',
          'Penyimpanan metadata transaksi jaringan (records) jangka panjang untuk pencarian historis & threat hunting.',
          ['mod-eh-sensor'], 1, '12 bulan', '', 5],
        ['mod-eh-forensics', ehId, 'ExtraHop', 'EH-FORENSICS', 'Packet Forensics / ETA', 'Forensics',
          'Penyimpanan full packet capture (PCAP) berkecepatan tinggi untuk investigasi forensik mendalam & bukti audit.',
          ['mod-eh-sensor'], 1, '12 bulan', '', 6],
        ['mod-cs-prev', csId, 'CrowdStrike', 'CS-FALCON-PREV', 'Falcon Prevent (NGAV)', 'Endpoint',
          'Proteksi Next-Gen Antivirus berbasis AI & behavioral untuk mencegah malware, ransomware, dan eksploitasi di endpoint.',
          [], 100, '12 bulan', 'per endpoint', 1],
        ['mod-cs-xdr', csId, 'CrowdStrike', 'CS-FALCON-XDR', 'Falcon Insight XDR (EDR)', 'XDR',
          'Endpoint Detection & Response dengan visibilitas telemetri real-time, threat graph, dan isolasi host untuk investigasi SOC.',
          ['mod-cs-prev'], 100, '12 bulan', 'per endpoint', 2],
        ['mod-cs-idp', csId, 'CrowdStrike', 'CS-FALCON-IDP', 'Falcon Identity Protection', 'Identity',
          'Deteksi & pencegahan serangan berbasis identitas/Active Directory (credential theft, Pass-the-Hash, MFA bypass) secara real-time.',
          ['mod-cs-xdr'], 100, '12 bulan', 'per user/identity', 3],
        ['mod-cs-cld', csId, 'CrowdStrike', 'CS-FALCON-CLD', 'Falcon Cloud Security', 'Cloud',
          'Proteksi workload cloud (CWPP), container/Kubernetes, serta CSPM untuk mendeteksi misconfiguration AWS/Azure/GCP.',
          [], 50, '12 bulan', 'per workload', 4],
        ['mod-cs-siem', csId, 'CrowdStrike', 'CS-NG-SIEM', 'Falcon Next-Gen SIEM', 'SIEM',
          'Korelasi log multi-sumber (third-party + telemetri Falcon) berkecepatan tinggi dengan retention dan deteksi terpadu.',
          [], 10, '12 bulan', 'GB/day ingest', 5],
        ['mod-cs-ow', csId, 'CrowdStrike', 'CS-OVERWATCH', 'Falcon OverWatch Managed Hunting', 'MDR',
          'Layanan threat hunting proaktif 24/7 oleh tim analis CrowdStrike untuk mendeteksi ancaman tersembunyi di atas telemetri Falcon.',
          ['mod-cs-xdr'], 100, '12 bulan', 'add-on', 6],
      ];
      for (const m of starterModules) {
        insertMod.run(m[0], m[1], m[2], m[3], m[4], m[5], m[6], JSON.stringify(m[7]), m[8], m[9], m[10], m[11], now, now);
      }
    }
    seed.run('starter_modules_seeded', '1', now);
  }

function migratePiiToPqc(db) {
  runInTransaction(db, () => {
    const users = db.prepare('SELECT id, email, email_hash, whatsapp_phone FROM users').all();
    const updUser = db.prepare('UPDATE users SET email = ?, email_hash = ?, whatsapp_phone = ? WHERE id = ?');
    for (const u of users) {
      let nextEmail = u.email || '';
      let nextHash = u.email_hash || '';
      let nextPhone = u.whatsapp_phone || '';
      let changed = false;

      if (nextEmail && !isPqcEncrypted(nextEmail)) {
        nextHash = blindIndexEmail(nextEmail);
        nextEmail = encryptPii(nextEmail.trim().toLowerCase(), `users:email:${u.id}`);
        changed = true;
      } else if (nextEmail && !nextHash) {
        const plain = decryptPii(nextEmail, `users:email:${u.id}`);
        nextHash = blindIndexEmail(plain);
        changed = true;
      }
      if (nextPhone && !isPqcEncrypted(nextPhone)) {
        nextPhone = encryptPii(nextPhone, `users:wa:${u.id}`);
        changed = true;
      }
      if (changed) updUser.run(nextEmail, nextHash, nextPhone, u.id);
    }

    const projects = db.prepare('SELECT id, client_name, partner_name FROM projects').all();
    const updProj = db.prepare('UPDATE projects SET client_name = ?, partner_name = ? WHERE id = ?');
    for (const p of projects) {
      const nextClient = p.client_name && !isPqcEncrypted(p.client_name)
        ? encryptPii(p.client_name, `projects:client:${p.id}`)
        : p.client_name;
      const nextPartner = p.partner_name && !isPqcEncrypted(p.partner_name)
        ? encryptPii(p.partner_name, `projects:partner:${p.id}`)
        : p.partner_name;
      if (nextClient !== p.client_name || nextPartner !== p.partner_name) {
        updProj.run(nextClient, nextPartner, p.id);
      }
    }

    const povs = db.prepare('SELECT id, customer_name, partner_name FROM povs').all();
    const updPov = db.prepare('UPDATE povs SET customer_name = ?, partner_name = ? WHERE id = ?');
    for (const pv of povs) {
      const nextCustomer = pv.customer_name && !isPqcEncrypted(pv.customer_name)
        ? encryptPii(pv.customer_name, `povs:customer:${pv.id}`)
        : pv.customer_name;
      const nextPartner = pv.partner_name && !isPqcEncrypted(pv.partner_name)
        ? encryptPii(pv.partner_name, `povs:partner:${pv.id}`)
        : pv.partner_name;
      if (nextCustomer !== pv.customer_name || nextPartner !== pv.partner_name) {
        updPov.run(nextCustomer, nextPartner, pv.id);
      }
    }

    const updSetting = db.prepare('UPDATE app_settings SET value = ?, updated_at = ? WHERE key = ?');
    const now = new Date().toISOString();
    for (const key of SECRET_SETTING_KEYS) {
      const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key);
      if (row && row.value && !isPqcEncrypted(row.value)) {
        updSetting.run(encryptPii(row.value, `settings:${key}`), now, key);
      }
    }
  });
}

  migratePiiToPqc(db);

  dbInstance = db;
  return db;
}

export function closeDb() {
  if (!dbInstance) return;
  dbInstance.close();
  dbInstance = null;
  resetPqcKeyCache();
}

export function getSettingMap(db) {
  const rows = db.prepare('SELECT key, value FROM app_settings').all();
  const map = {};
  for (const row of rows) {
    if (SECRET_SETTING_KEYS.has(row.key) && row.value) {
      map[row.key] = decryptPii(row.value, `settings:${row.key}`);
    } else {
      map[row.key] = row.value;
    }
  }
  return map;
}

export function setSetting(db, key, value) {
  const now = new Date().toISOString();
  const raw = String(value ?? '');
  const stored = SECRET_SETTING_KEYS.has(key) && raw
    ? encryptPii(raw, `settings:${key}`)
    : raw;
  db.prepare(`
    INSERT INTO app_settings (key, value, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).run(key, stored, now);
}

export function runInTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

import { DatabaseSync } from 'node:sqlite';
import { config, ensureDataDirs } from './config.mjs';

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
  dbInstance = db;
  return db;
}

export function closeDb() {
  if (!dbInstance) return;
  dbInstance.close();
  dbInstance = null;
}

export function getSettingMap(db) {
  const rows = db.prepare('SELECT key, value FROM app_settings').all();
  const map = {};
  for (const row of rows) {
    map[row.key] = row.value;
  }
  return map;
}

export function setSetting(db, key, value) {
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO app_settings (key, value, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).run(key, String(value ?? ''), now);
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

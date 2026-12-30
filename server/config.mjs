import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadEnvFile(envPath) {
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

loadEnvFile(path.join(ROOT_DIR, '.env'));

const port = Number(process.env.PORT || 3100);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error(`Invalid PORT value: ${process.env.PORT}`);
}

const dataDir = path.resolve(ROOT_DIR, process.env.DATA_DIR || './data');
const uploadsDir = path.join(dataDir, 'uploads');
const tmpUploadsDir = path.join(dataDir, 'tmp-uploads');
const dbPath = path.join(dataDir, 'db.sqlite');
const pqcKeyPath = process.env.PQC_KEY_PATH
  ? path.resolve(process.env.PQC_KEY_PATH)
  : path.join(dataDir, 'pqc-master.key.json');
const webDistDir = process.env.WEB_DIST_DIR
  ? path.resolve(ROOT_DIR, process.env.WEB_DIST_DIR)
  : path.join(ROOT_DIR, 'web', 'dist');

const corsOrigins = (process.env.CORS_ORIGINS || 'http://localhost:5173,http://127.0.0.1:5173')
  .split(',')
  .map((item) => item.trim())
  .filter(Boolean);

export const config = {
  rootDir: ROOT_DIR,
  host: process.env.HOST || '127.0.0.1',
  port,
  dataDir,
  uploadsDir,
  tmpUploadsDir,
  dbPath,
  pqcKeyPath,
  webDistDir,
  corsOrigins,
  cookieSecure: process.env.COOKIE_SECURE === '1',
  defaultTimezone: process.env.DEFAULT_TIMEZONE || 'Asia/Jakarta',
  defaultCfModel: process.env.CF_AI_MODEL || '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  envCfAccountId: (process.env.CF_ACCOUNT_ID || '').trim(),
  envCfApiToken: (process.env.CF_API_TOKEN || '').trim(),
  chunkMaxBytes: 25 * 1024 * 1024,
  diskReserveBytes: 200 * 1024 * 1024,
  jsonMaxBytes: 1 * 1024 * 1024,
  sessionTtlDays: 14,
};

export function ensureDataDirs() {
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.mkdirSync(config.uploadsDir, { recursive: true });
  fs.mkdirSync(config.tmpUploadsDir, { recursive: true });
}

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { handleAiAndSettingsRoutes } from './ai.mjs';
import { handleAuditRoutes } from './audit.mjs';
import { handleAuthRoutes, handleTeamRoutes } from './auth.mjs';
import { config } from './config.mjs';
import { closeDb, getDb } from './db.mjs';
import { cleanupStaleUploads, handleDocumentRoutes, removeProjectFiles } from './documents.mjs';
import { handlePovDemoRoutes } from './pov_demo.mjs';
import { handleProductRoutes } from './products.mjs';
import { handleProjectRoutes } from './projects.mjs';
import { handleRequestRoutes } from './requests.mjs';
import { startScheduler, stopScheduler } from './scheduler.mjs';
import { handleShowcaseRoutes } from './showcase.mjs';
import { handleSizingRoutes } from './sizing.mjs';
import { handleSyncHubRoutes } from './sync_hub.mjs';
import { getDiskStats, HttpError, sendJson } from './utils.mjs';
import { handleWorkloadRoutes } from './workload.mjs';

const STATIC_MIMES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function applySecurityHeaders(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');

  const origin = req.headers.origin;
  if (origin && config.corsOrigins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Vary', 'Origin');
  }
}

function serveStatic(res, pathname) {
  if (!fs.existsSync(config.webDistDir)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Frontend build belum tersedia. Jalankan npm run build.');
    return;
  }

  const normalized = path.normalize(pathname === '/' ? '/index.html' : pathname).replace(/^(\.\.(\/|\\|$))+/, '');
  let target = path.join(config.webDistDir, normalized);
  if (!target.startsWith(config.webDistDir)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
    target = path.join(config.webDistDir, 'index.html');
  }

  const ext = path.extname(target).toLowerCase();
  res.writeHead(200, {
    'Content-Type': STATIC_MIMES[ext] || 'application/octet-stream',
    'Cache-Control': target.endsWith('index.html') ? 'no-cache' : 'public, max-age=31536000, immutable',
  });
  fs.createReadStream(target).pipe(res);
}

const db = getDb();
cleanupStaleUploads(db);
startScheduler(db);

const server = http.createServer(async (req, res) => {
  applySecurityHeaders(req, res);
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const reqUrl = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
  const { pathname, searchParams } = reqUrl;

  try {
    if (pathname === '/api/health' && req.method === 'GET') {
      try {
        db.prepare('SELECT 1').get();
        const disk = getDiskStats(config.dataDir);
        sendJson(res, 200, {
          ok: true,
          db: 'ok',
          diskFreeBytes: disk.freeBytes,
          diskTotalBytes: disk.totalBytes,
          uptimeSec: Math.round(process.uptime()),
        });
      } catch {
        sendJson(res, 503, { ok: false, db: 'error' });
      }
      return;
    }

    if (pathname.startsWith('/api/')) {
      const handled =
        (await handleAuthRoutes(db, req, res, pathname)) ||
        (await handleAuditRoutes(db, req, res, pathname, searchParams)) ||
        (await handleTeamRoutes(db, req, res, pathname)) ||
        (await handleProductRoutes(db, req, res, pathname)) ||
        (await handleRequestRoutes(db, req, res, pathname)) ||
        (await handlePovDemoRoutes(db, req, res, pathname)) ||
        (await handleSizingRoutes(db, req, res, pathname, searchParams)) ||
        (await handleShowcaseRoutes(db, req, res, pathname, searchParams)) ||
        (await handleSyncHubRoutes(db, req, res, pathname)) ||
        (await handleWorkloadRoutes(db, req, res, pathname)) ||
        (await handleProjectRoutes(db, req, res, pathname, searchParams, removeProjectFiles)) ||
        (await handleDocumentRoutes(db, req, res, pathname, searchParams)) ||
        (await handleAiAndSettingsRoutes(db, req, res, pathname));
      if (!handled) {
        sendJson(res, 404, { error: 'Endpoint API tidak ditemukan.' });
      }
      return;
    }

    if (req.method === 'GET' || req.method === 'HEAD') {
      serveStatic(res, pathname);
      return;
    }
    sendJson(res, 405, { error: 'Method tidak didukung.' });
  } catch (err) {
    if (err instanceof HttpError) {
      sendJson(res, err.status, { error: err.message });
      return;
    }
    process.stderr.write(`[server] ${req.method} ${pathname}: ${err.stack || err.message}\n`);
    if (!res.headersSent) {
      sendJson(res, 500, { error: 'Terjadi kesalahan internal pada server.' });
    }
  }
});

server.listen(config.port, config.host, () => {
  process.stdout.write(`IT Project Tracker API listening at http://${config.host}:${config.port}\n`);
});

function shutdown(signal) {
  process.stdout.write(`Received ${signal}, shutting down...\n`);
  stopScheduler();
  server.close(() => {
    closeDb();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 5000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

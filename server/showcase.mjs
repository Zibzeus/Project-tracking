import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { recordAudit } from './audit.mjs';
import { isLeaderOrAdmin, requireAuth } from './auth.mjs';
import { config } from './config.mjs';
import { getDiskStats, HttpError, newId, nowIso, readJsonBody, sanitizeFilename, sendJson, validateExternalUrl } from './utils.mjs';

const SAFE_INLINE_MIMES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'text/plain',
]);

function showcaseDir() {
  const dir = path.join(config.uploadsDir, 'showcase');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function formatShowcaseRow(r) {
  return {
    id: r.id,
    title: r.title,
    description: r.description || '',
    kind: r.kind,
    productId: r.product_id || null,
    productName: r.product_name || null,
    tags: r.tags || '',
    externalUrl: r.external_url || '',
    originalName: r.original_name || '',
    mimeType: r.mime_type || '',
    sizeBytes: Number(r.size_bytes || 0),
    uploadedBy: r.uploaded_by,
    uploaderName: r.uploader_name || '',
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function getShowcaseById(db, id) {
  const row = db.prepare(`
    SELECT s.*, pr.name AS product_name, u.name AS uploader_name
    FROM showcase_items s
    LEFT JOIN products pr ON pr.id = s.product_id
    LEFT JOIN users u ON u.id = s.uploaded_by
    WHERE s.id = ?
  `).get(id);
  return row ? formatShowcaseRow(row) : null;
}

export async function handleShowcaseRoutes(db, req, res, pathname, searchParams) {
  if (req.method === 'GET' && pathname === '/api/showcase') {
    requireAuth(db, req);
    const rows = db.prepare(`
      SELECT s.*, pr.name AS product_name, u.name AS uploader_name
      FROM showcase_items s
      LEFT JOIN products pr ON pr.id = s.product_id
      LEFT JOIN users u ON u.id = s.uploaded_by
      ORDER BY s.created_at DESC
    `).all();
    sendJson(res, 200, { items: rows.map(formatShowcaseRow) });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/showcase/link') {
    const { user } = requireAuth(db, req);
    const body = await readJsonBody(req);
    const title = String(body.title || '').trim();
    if (title.length < 2) throw new HttpError(400, 'Judul materi wajib diisi.');
    const safeUrl = await validateExternalUrl(body.externalUrl, { allowLoopback: false });
    const productId = body.productId && db.prepare('SELECT id FROM products WHERE id = ?').get(String(body.productId))
      ? String(body.productId) : null;
    const id = newId();
    const now = nowIso();
    db.prepare(`
      INSERT INTO showcase_items (id, title, description, kind, product_id, tags, external_url, uploaded_by, updated_by, created_at, updated_at)
      VALUES (?, ?, ?, 'link', ?, ?, ?, ?, ?, ?, ?)
    `).run(id, title.slice(0, 160), String(body.description || '').trim(), productId, String(body.tags || '').trim(), safeUrl, user.id, user.id, now, now);
    recordAudit(db, { entityType: 'showcase', entityId: id, entityLabel: title.slice(0, 160), action: 'created', user, summary: 'Link materi showcase ditambahkan.', now });
    sendJson(res, 201, { item: getShowcaseById(db, id) });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/showcase/upload/init') {
    const { user } = requireAuth(db, req);
    const body = await readJsonBody(req);
    const title = String(body.title || body.fileName || '').trim();
    if (title.length < 2) throw new HttpError(400, 'Judul materi wajib diisi.');
    const originalName = sanitizeFilename(body.fileName);
    const mimeType = String(body.mimeType || 'application/octet-stream').trim().slice(0, 120) || 'application/octet-stream';
    const totalSize = Number(body.totalSize);
    const totalChunks = Number(body.totalChunks);
    if (!Number.isFinite(totalSize) || totalSize < 0) throw new HttpError(400, 'Ukuran file tidak valid.');
    if (!Number.isInteger(totalChunks) || totalChunks < 1) throw new HttpError(400, 'Jumlah chunk tidak valid.');

    const disk = getDiskStats(config.dataDir);
    if (disk.freeBytes < totalSize + config.diskReserveBytes) {
      throw new HttpError(507, 'Ruang disk server lokal tidak mencukupi untuk file ini.');
    }

    const productId = body.productId && db.prepare('SELECT id FROM products WHERE id = ?').get(String(body.productId))
      ? String(body.productId) : null;
    const uploadId = newId();
    const tempPath = path.join(config.tmpUploadsDir, `sc-${uploadId}`);
    fs.mkdirSync(tempPath, { recursive: true });
    db.prepare(`
      INSERT INTO showcase_upload_sessions (
        id, user_id, title, description, product_id, tags, original_name, mime_type, total_size, total_chunks, received_chunks, temp_path, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?)
    `).run(uploadId, user.id, title.slice(0, 160), String(body.description || '').trim(), productId, String(body.tags || '').trim(), originalName, mimeType, totalSize, totalChunks, tempPath, nowIso());
    sendJson(res, 201, { uploadId });
    return true;
  }

  const chunkMatch = pathname.match(/^\/api\/showcase\/upload\/chunk\/([^/]+)\/(\d+)$/);
  if (req.method === 'PUT' && chunkMatch) {
    const { user } = requireAuth(db, req);
    const uploadId = decodeURIComponent(chunkMatch[1]);
    const chunkIndex = Number(chunkMatch[2]);
    const session = db.prepare('SELECT * FROM showcase_upload_sessions WHERE id = ?').get(uploadId);
    if (!session) throw new HttpError(404, 'Sesi upload showcase tidak ditemukan.');
    if (session.user_id !== user.id && !isLeaderOrAdmin(user)) throw new HttpError(403, 'Akses ditolak.');
    if (chunkIndex < 0 || chunkIndex >= session.total_chunks) throw new HttpError(400, 'Nomor chunk tidak valid.');

    fs.mkdirSync(session.temp_path, { recursive: true });
    const partPath = path.join(session.temp_path, `part-${chunkIndex}`);
    let written = 0;
    await new Promise((resolve, reject) => {
      const out = fs.createWriteStream(partPath);
      req.on('data', (buf) => {
        written += buf.length;
        if (written > config.chunkMaxBytes) {
          out.destroy();
          fs.rmSync(partPath, { force: true });
          reject(new HttpError(413, 'Chunk melebihi batas 25 MB.'));
        }
      });
      req.on('error', reject);
      out.on('error', reject);
      out.on('finish', resolve);
      req.pipe(out);
    });

    const received = new Set(JSON.parse(session.received_chunks || '[]'));
    received.add(chunkIndex);
    db.prepare('UPDATE showcase_upload_sessions SET received_chunks = ? WHERE id = ?')
      .run(JSON.stringify([...received].sort((a, b) => a - b)), uploadId);
    sendJson(res, 200, { ok: true });
    return true;
  }

  const completeMatch = pathname.match(/^\/api\/showcase\/upload\/complete\/([^/]+)$/);
  if (req.method === 'POST' && completeMatch) {
    const { user } = requireAuth(db, req);
    const uploadId = decodeURIComponent(completeMatch[1]);
    const session = db.prepare('SELECT * FROM showcase_upload_sessions WHERE id = ?').get(uploadId);
    if (!session) throw new HttpError(404, 'Sesi upload showcase tidak ditemukan.');
    if (session.user_id !== user.id && !isLeaderOrAdmin(user)) throw new HttpError(403, 'Akses ditolak.');
    const received = new Set(JSON.parse(session.received_chunks || '[]'));
    if (received.size !== session.total_chunks) throw new HttpError(400, 'Chunk file belum lengkap.');

    const itemId = newId();
    const storedName = `${itemId}-${session.original_name}`;
    const finalPath = path.join(showcaseDir(), storedName);
    try {
      const out = fs.createWriteStream(finalPath);
      for (let i = 0; i < session.total_chunks; i += 1) {
        const partPath = path.join(session.temp_path, `part-${i}`);
        await pipeline(fs.createReadStream(partPath), out, { end: false });
      }
      await new Promise((resolve, reject) => {
        out.on('error', reject);
        out.end(resolve);
      });
      const sizeBytes = fs.statSync(finalPath).size;
      const now = nowIso();
      db.prepare(`
        INSERT INTO showcase_items (
          id, title, description, kind, product_id, tags, original_name, stored_name, mime_type, size_bytes, uploaded_by, updated_by, created_at, updated_at
        ) VALUES (?, ?, ?, 'file', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(itemId, session.title, session.description, session.product_id, session.tags, session.original_name, storedName, session.mime_type, sizeBytes, user.id, user.id, now, now);
      recordAudit(db, { entityType: 'showcase', entityId: itemId, entityLabel: session.title, action: 'created', user, summary: `File showcase diunggah: ${session.original_name}.`, now });
      db.prepare('DELETE FROM showcase_upload_sessions WHERE id = ?').run(uploadId);
      fs.rmSync(session.temp_path, { recursive: true, force: true });
      sendJson(res, 201, { item: getShowcaseById(db, itemId) });
      return true;
    } catch (err) {
      fs.rmSync(finalPath, { force: true });
      throw err;
    }
  }

  const dlMatch = pathname.match(/^\/api\/showcase\/([^/]+)\/download$/);
  if (req.method === 'GET' && dlMatch) {
    requireAuth(db, req);
    const id = decodeURIComponent(dlMatch[1]);
    const item = db.prepare('SELECT * FROM showcase_items WHERE id = ? AND kind = ?').get(id, 'file');
    if (!item) throw new HttpError(404, 'File showcase tidak ditemukan.');
    const filePath = path.join(showcaseDir(), path.basename(item.stored_name));
    if (!fs.existsSync(filePath)) throw new HttpError(404, 'File fisik tidak ditemukan.');
    const allowInline = searchParams.get('inline') === '1' && SAFE_INLINE_MIMES.has(item.mime_type);
    res.writeHead(200, {
      'Content-Type': allowInline ? item.mime_type : 'application/octet-stream',
      'Content-Length': String(item.size_bytes),
      'Content-Disposition': `${allowInline ? 'inline' : 'attachment'}; filename="${item.original_name.replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(item.original_name)}`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    });
    fs.createReadStream(filePath).pipe(res);
    return true;
  }

  const itemMatch = pathname.match(/^\/api\/showcase\/([^/]+)$/);
  if (req.method === 'DELETE' && itemMatch) {
    const { user } = requireAuth(db, req);
    const id = decodeURIComponent(itemMatch[1]);
    const item = db.prepare('SELECT * FROM showcase_items WHERE id = ?').get(id);
    if (!item) throw new HttpError(404, 'Materi showcase tidak ditemukan.');
    if (!isLeaderOrAdmin(user) && item.uploaded_by !== user.id) {
      throw new HttpError(403, 'Tidak diizinkan menghapus materi ini.');
    }
    recordAudit(db, { entityType: 'showcase', entityId: id, entityLabel: item.title, action: 'deleted', user, summary: 'Materi showcase dihapus.' });
    db.prepare('DELETE FROM showcase_items WHERE id = ?').run(id);
    if (item.kind === 'file' && item.stored_name) {
      fs.rmSync(path.join(showcaseDir(), path.basename(item.stored_name)), { force: true });
    }
    sendJson(res, 200, { ok: true });
    return true;
  }

  return false;
}

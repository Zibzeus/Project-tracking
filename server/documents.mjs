import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { recordAudit } from './audit.mjs';
import { isLeaderOrAdmin, requireAuth } from './auth.mjs';
import { config } from './config.mjs';
import { decryptPii } from './pqc.mjs';
import { canEditProject } from './projects.mjs';
import { getDiskStats, HttpError, newId, nowIso, readJsonBody, sanitizeFilename, sendJson } from './utils.mjs';

export const DOC_CATEGORIES = ['proposal', 'boq', 'topologi', 'sow', 'bast', 'lainnya'];

const SAFE_INLINE_MIMES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'text/plain',
]);

export function removeProjectFiles(projectId) {
  const safeId = path.basename(projectId);
  const projectDir = path.join(config.uploadsDir, safeId);
  if (fs.existsSync(projectDir)) {
    fs.rmSync(projectDir, { recursive: true, force: true });
  }
}

export function cleanupStaleUploads(db, maxAgeHours = 24) {
  const cutoff = Date.now() - maxAgeHours * 60 * 60 * 1000;
  const rows = db.prepare('SELECT id, temp_path, created_at FROM upload_sessions').all();
  for (const row of rows) {
    if (new Date(row.created_at).getTime() < cutoff) {
      if (fs.existsSync(row.temp_path)) {
        fs.rmSync(row.temp_path, { recursive: true, force: true });
      }
      db.prepare('DELETE FROM upload_sessions WHERE id = ?').run(row.id);
    }
  }
}

function getChunkDir(uploadId) {
  return path.join(config.tmpUploadsDir, path.basename(uploadId));
}

function formatDocumentRow(row) {
  return {
    id: row.id,
    projectId: row.project_id,
    uploadedBy: row.uploaded_by,
    uploaderName: row.uploader_name || '',
    category: row.category,
    versionNote: row.version_note,
    originalName: row.original_name,
    mimeType: row.mime_type,
    sizeBytes: Number(row.size_bytes),
    createdAt: row.created_at,
  };
}

export async function handleDocumentRoutes(db, req, res, pathname, searchParams) {
  const initMatch = pathname.match(/^\/api\/projects\/([^/]+)\/documents\/init$/);
  if (req.method === 'POST' && initMatch) {
    const { user } = requireAuth(db, req);
    const projectId = decodeURIComponent(initMatch[1]);
    const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId);
    if (!project) throw new HttpError(404, 'Project tidak ditemukan.');
    if (!canEditProject(db, project, user)) {
      throw new HttpError(403, 'Hanya Manager, Creator, PIC, atau Sub-PIC yang boleh mengunggah dokumen.');
    }

    const body = await readJsonBody(req);
    const originalName = sanitizeFilename(body.fileName);
    const category = String(body.category || 'lainnya');
    if (!DOC_CATEGORIES.includes(category)) {
      throw new HttpError(400, 'Kategori dokumen tidak valid.');
    }
    const versionNote = String(body.versionNote || '').trim().slice(0, 300);
    const mimeType = String(body.mimeType || 'application/octet-stream').trim().slice(0, 120) || 'application/octet-stream';
    const totalSize = Number(body.totalSize);
    const totalChunks = Number(body.totalChunks);

    if (!Number.isFinite(totalSize) || totalSize < 0) {
      throw new HttpError(400, 'Ukuran file tidak valid.');
    }
    if (!Number.isInteger(totalChunks) || totalChunks < 1 || totalChunks > 100000) {
      throw new HttpError(400, 'Jumlah chunk tidak valid.');
    }

    const disk = getDiskStats(config.dataDir);
    if (disk.freeBytes < totalSize + config.diskReserveBytes) {
      const needMb = Math.ceil((totalSize + config.diskReserveBytes) / (1024 * 1024));
      const freeMb = Math.floor(disk.freeBytes / (1024 * 1024));
      throw new HttpError(507, `Ruang disk server tidak cukup (tersedia ${freeMb} MB, butuh minimal ${needMb} MB termasuk cadangan aman).`);
    }

    const uploadId = newId();
    const chunkDir = getChunkDir(uploadId);
    fs.mkdirSync(chunkDir, { recursive: true });
    db.prepare(`
      INSERT INTO upload_sessions (
        id, project_id, user_id, category, version_note, original_name,
        mime_type, total_size, total_chunks, received_chunks, temp_path, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?)
    `).run(uploadId, projectId, user.id, category, versionNote, originalName, mimeType, totalSize, totalChunks, chunkDir, nowIso());

    sendJson(res, 201, { uploadId, maxChunkBytes: config.chunkMaxBytes });
    return true;
  }

  const chunkMatch = pathname.match(/^\/api\/projects\/([^/]+)\/documents\/chunk\/([^/]+)\/(\d+)$/);
  if (req.method === 'PUT' && chunkMatch) {
    const { user } = requireAuth(db, req);
    const projectId = decodeURIComponent(chunkMatch[1]);
    const uploadId = decodeURIComponent(chunkMatch[2]);
    const chunkIndex = Number(chunkMatch[3]);

    const session = db.prepare(`
      SELECT * FROM upload_sessions WHERE id = ? AND project_id = ?
    `).get(uploadId, projectId);
    if (!session) throw new HttpError(404, 'Sesi upload tidak ditemukan atau sudah berakhir.');
    if (session.user_id !== user.id && !isLeaderOrAdmin(user)) {
      throw new HttpError(403, 'Tidak diizinkan mengirim chunk untuk sesi upload ini.');
    }
    if (!Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= session.total_chunks) {
      throw new HttpError(400, 'Nomor chunk di luar batas.');
    }

    const contentLength = Number(req.headers['content-length'] || 0);
    if (contentLength > config.chunkMaxBytes) {
      throw new HttpError(413, 'Ukuran satu chunk melebihi batas 25 MB.');
    }

    fs.mkdirSync(session.temp_path, { recursive: true });
    const chunkFilePath = path.join(session.temp_path, `part-${chunkIndex}`);
    let writtenBytes = 0;

    await new Promise((resolve, reject) => {
      const out = fs.createWriteStream(chunkFilePath);
      req.on('data', (buf) => {
        writtenBytes += buf.length;
        if (writtenBytes > config.chunkMaxBytes) {
          out.destroy();
          fs.rmSync(chunkFilePath, { force: true });
          reject(new HttpError(413, 'Ukuran satu chunk melebihi batas 25 MB.'));
        }
      });
      req.on('error', reject);
      out.on('error', reject);
      out.on('finish', resolve);
      req.pipe(out);
    });

    const received = new Set(JSON.parse(session.received_chunks || '[]'));
    received.add(chunkIndex);
    db.prepare('UPDATE upload_sessions SET received_chunks = ? WHERE id = ?')
      .run(JSON.stringify([...received].sort((a, b) => a - b)), uploadId);

    sendJson(res, 200, { ok: true, chunkIndex, receivedCount: received.size, totalChunks: session.total_chunks });
    return true;
  }

  const completeMatch = pathname.match(/^\/api\/projects\/([^/]+)\/documents\/complete\/([^/]+)$/);
  if (req.method === 'POST' && completeMatch) {
    const { user } = requireAuth(db, req);
    const projectId = decodeURIComponent(completeMatch[1]);
    const uploadId = decodeURIComponent(completeMatch[2]);

    const session = db.prepare(`
      SELECT * FROM upload_sessions WHERE id = ? AND project_id = ?
    `).get(uploadId, projectId);
    if (!session) throw new HttpError(404, 'Sesi upload tidak ditemukan.');
    if (session.user_id !== user.id && !isLeaderOrAdmin(user)) {
      throw new HttpError(403, 'Tidak diizinkan menyelesaikan sesi upload ini.');
    }

    const received = new Set(JSON.parse(session.received_chunks || '[]'));
    if (received.size !== session.total_chunks) {
      throw new HttpError(400, `Chunk belum lengkap (${received.size}/${session.total_chunks}).`);
    }

    const docId = newId();
    const projectUploadDir = path.join(config.uploadsDir, path.basename(projectId));
    fs.mkdirSync(projectUploadDir, { recursive: true });
    const storedName = `${docId}-${session.original_name}`;
    const finalPath = path.join(projectUploadDir, storedName);

    try {
      const out = fs.createWriteStream(finalPath);
      for (let i = 0; i < session.total_chunks; i += 1) {
        const partPath = path.join(session.temp_path, `part-${i}`);
        if (!fs.existsSync(partPath)) {
          out.destroy();
          throw new HttpError(400, `Bagian file ke-${i + 1} hilang di server.`);
        }
        await pipeline(fs.createReadStream(partPath), out, { end: false });
      }
      await new Promise((resolve, reject) => {
        out.on('error', reject);
        out.end(resolve);
      });

      const finalSize = fs.statSync(finalPath).size;
      const now = nowIso();
      db.prepare(`
        INSERT INTO project_documents (
          id, project_id, uploaded_by, category, version_note, original_name,
          stored_name, mime_type, size_bytes, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(docId, projectId, user.id, session.category, session.version_note, session.original_name, storedName, session.mime_type, finalSize, now);
      db.prepare('UPDATE projects SET updated_by = ?, updated_at = ? WHERE id = ?').run(user.id, now, projectId);
      const projMeta = db.prepare('SELECT code, client_name FROM projects WHERE id = ?').get(projectId);
      const projLabel = projMeta ? `${projMeta.code} · ${decryptPii(projMeta.client_name, `projects:client:${projectId}`)}` : projectId;
      recordAudit(db, { entityType: 'project', entityId: projectId, entityLabel: projLabel, action: 'document_added', user, summary: `Mengunggah dokumen: ${session.original_name} (${session.category}).`, now });
      db.prepare('DELETE FROM upload_sessions WHERE id = ?').run(uploadId);
      fs.rmSync(session.temp_path, { recursive: true, force: true });

      const row = db.prepare(`
        SELECT pd.*, u.name AS uploader_name
        FROM project_documents pd
        JOIN users u ON u.id = pd.uploaded_by
        WHERE pd.id = ?
      `).get(docId);
      sendJson(res, 201, { document: formatDocumentRow(row) });
      return true;
    } catch (err) {
      fs.rmSync(finalPath, { force: true });
      throw err;
    }
  }

  const downloadMatch = pathname.match(/^\/api\/documents\/([^/]+)\/download$/);
  if (req.method === 'GET' && downloadMatch) {
    requireAuth(db, req);
    const docId = decodeURIComponent(downloadMatch[1]);
    const doc = db.prepare('SELECT * FROM project_documents WHERE id = ?').get(docId);
    if (!doc) throw new HttpError(404, 'Dokumen tidak ditemukan.');

    const filePath = path.join(config.uploadsDir, path.basename(doc.project_id), path.basename(doc.stored_name));
    if (!fs.existsSync(filePath)) {
      throw new HttpError(404, 'File fisik dokumen tidak ditemukan di server lokal.');
    }

    const wantInline = searchParams.get('inline') === '1';
    const allowInline = wantInline && SAFE_INLINE_MIMES.has(doc.mime_type);
    const disposition = allowInline ? 'inline' : 'attachment';
    const encodedName = encodeURIComponent(doc.original_name);

    res.writeHead(200, {
      'Content-Type': allowInline ? doc.mime_type : 'application/octet-stream',
      'Content-Length': String(doc.size_bytes),
      'Content-Disposition': `${disposition}; filename="${doc.original_name.replace(/"/g, '')}"; filename*=UTF-8''${encodedName}`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    });
    fs.createReadStream(filePath).pipe(res);
    return true;
  }

  const docMatch = pathname.match(/^\/api\/documents\/([^/]+)$/);
  if (req.method === 'DELETE' && docMatch) {
    const { user } = requireAuth(db, req);
    const docId = decodeURIComponent(docMatch[1]);
    const doc = db.prepare('SELECT * FROM project_documents WHERE id = ?').get(docId);
    if (!doc) throw new HttpError(404, 'Dokumen tidak ditemukan.');
    const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(doc.project_id);
    if (!project) throw new HttpError(404, 'Project tidak ditemukan.');
    if (!canEditProject(db, project, user) && doc.uploaded_by !== user.id) {
      throw new HttpError(403, 'Tidak memiliki izin menghapus dokumen ini.');
    }

    const filePath = path.join(config.uploadsDir, path.basename(doc.project_id), path.basename(doc.stored_name));
    const now = nowIso();
    db.prepare('DELETE FROM project_documents WHERE id = ?').run(docId);
    fs.rmSync(filePath, { force: true });
    db.prepare('UPDATE projects SET updated_by = ?, updated_at = ? WHERE id = ?').run(user.id, now, doc.project_id);
    const projClient = decryptPii(project.client_name, `projects:client:${doc.project_id}`);
    recordAudit(db, { entityType: 'project', entityId: doc.project_id, entityLabel: `${project.code} · ${projClient}`, action: 'document_deleted', user, summary: `Menghapus dokumen: ${doc.original_name}.`, now });
    sendJson(res, 200, { ok: true });
    return true;
  }

  return false;
}

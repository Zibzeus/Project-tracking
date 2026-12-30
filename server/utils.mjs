import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { config } from './config.mjs';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function nowIso() {
  return new Date().toISOString();
}

export function newId() {
  return crypto.randomUUID();
}

export function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

export async function readJsonBody(req, maxBytes = config.jsonMaxBytes) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      throw new HttpError(413, 'Ukuran data permintaan terlalu besar.');
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new HttpError(400, 'Format JSON tidak valid.');
    }
    return parsed;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, 'Body JSON tidak dapat dibaca.');
  }
}

export function sanitizeFilename(name) {
  const base = path.basename(String(name || 'dokumen')).replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, '_');
  const collapsed = base.replace(/\s+/g, ' ').trim();
  if (!collapsed || collapsed === '.' || collapsed === '..') return 'dokumen';
  return collapsed.slice(0, 180);
}

export function maskSecret(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  if (text.length <= 4) return '****';
  return `****${text.slice(-4)}`;
}

export function maskUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    const tail = raw.length > 6 ? raw.slice(-4) : '';
    return `${parsed.protocol}//${parsed.host}/****${tail}`;
  } catch {
    return '****';
  }
}

function isPrivateOrMetadataIp(address) {
  if (net.isIPv4(address)) {
    const parts = address.split('.').map(Number);
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0) return 'loopback_or_private';
    if (a === 169 && b === 254) return 'metadata';
    if (a === 172 && b >= 16 && b <= 31) return 'private';
    if (a === 192 && b === 168) return 'private';
    if (a === 100 && b >= 64 && b <= 127) return 'private';
    return null;
  }
  if (net.isIPv6(address)) {
    const lower = address.toLowerCase();
    if (lower === '::1' || lower === '::') return 'loopback';
    if (lower.startsWith('fe80:')) return 'metadata';
    if (lower.startsWith('fc') || lower.startsWith('fd')) return 'private';
    if (lower.startsWith('::ffff:')) return isPrivateOrMetadataIp(lower.slice(7));
    return null;
  }
  return 'invalid';
}

export async function validateExternalUrl(raw, { allowLoopback = false } = {}) {
  const text = String(raw || '').trim();
  if (!text) {
    throw new HttpError(400, 'URL wajib diisi.');
  }
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    throw new HttpError(400, 'Format URL tidak valid.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new HttpError(400, 'URL hanya mendukung skema http atau https.');
  }
  const hostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!hostname) {
    throw new HttpError(400, 'Hostname URL kosong.');
  }
  if (hostname === 'metadata.google.internal' || hostname === '169.254.169.254') {
    throw new HttpError(400, 'Alamat metadata cloud tidak diizinkan.');
  }

  const isLocalHostName = hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
  if (isLocalHostName && allowLoopback) {
    return parsed.toString().replace(/\/+$/, '');
  }

  if (net.isIP(hostname)) {
    const flag = isPrivateOrMetadataIp(hostname);
    if (flag === 'metadata' || (flag && !(allowLoopback && (flag === 'loopback' || flag === 'loopback_or_private')))) {
      throw new HttpError(400, 'Alamat IP internal/lokal tidak diizinkan untuk URL ini.');
    }
    return parsed.toString().replace(/\/+$/, '');
  }

  try {
    const records = await dns.lookup(hostname, { all: true });
    if (!records.length) {
      throw new HttpError(400, 'Hostname tidak dapat di-resolve.');
    }
    for (const record of records) {
      const flag = isPrivateOrMetadataIp(record.address);
      if (flag === 'metadata') {
        throw new HttpError(400, 'Hostname mengarah ke alamat metadata yang diblokir.');
      }
      if (flag && !(allowLoopback && (flag === 'loopback' || flag === 'loopback_or_private' || flag === 'private'))) {
        throw new HttpError(400, 'Hostname mengarah ke jaringan privat/lokal yang diblokir.');
      }
    }
  } catch (err) {
    if (err instanceof HttpError) throw err;
    // Allow unresolvable hostnames? No: fail closed on SSRF-checked webhooks, allow Ollama LAN offline only if IP/localhost matched above.
    throw new HttpError(400, 'Hostname URL tidak dapat diverifikasi.');
  }
  return parsed.toString().replace(/\/+$/, '');
}

export function getDiskStats(targetDir = config.dataDir) {
  const stats = fs.statfsSync(targetDir);
  const blockSize = Number(stats.bsize);
  const totalBytes = Number(stats.blocks) * blockSize;
  const freeBytes = Number(stats.bavail) * blockSize;
  const usedBytes = Math.max(0, totalBytes - freeBytes);
  return { totalBytes, freeBytes, usedBytes };
}

export function isValidDateString(value) {
  if (value === null || value === undefined || value === '') return true;
  if (typeof value !== 'string') return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const dt = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(dt.getTime()) && dt.toISOString().startsWith(value);
}

export function getDirSizeBytes(dirPath) {
  if (!fs.existsSync(dirPath)) return 0;
  let total = 0;
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      total += getDirSizeBytes(fullPath);
    } else if (entry.isFile()) {
      total += fs.statSync(fullPath).size;
    }
  }
  return total;
}

export function isIsoTimeHHMM(value) {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

import { recordAudit } from './audit.mjs';
import { getSettingMap } from './db.mjs';
import { decryptPii } from './pqc.mjs';
import { validateExternalUrl } from './utils.mjs';

export const WA_PROVIDERS = ['waha', 'fonnte', 'meta_cloud'];

export function normalizeWaTarget(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (trimmed.includes('@')) return trimmed;
  let digits = trimmed.replace(/[\s\-()+.]/g, '');
  if (digits.startsWith('0')) digits = `62${digits.slice(1)}`;
  return /^\d{8,16}$/.test(digits) ? digits : '';
}

function maskTarget(target) {
  const s = String(target || '');
  if (!s) return '—';
  if (s.includes('@g.us')) return `Grup ***${s.split('@')[0].slice(-4)}`;
  const digits = s.replace(/@.*/, '');
  return digits.length > 4 ? `****${digits.slice(-4)}` : '****';
}

function getLeaderPhones(db, settings) {
  const targets = new Set();
  const rows = db.prepare(`
    SELECT id, whatsapp_phone FROM users
    WHERE is_active = 1
      AND (role IN ('administrator','leader_team') OR secondary_role IN ('administrator','leader_team'))
      AND whatsapp_phone != ''
  `).all();
  for (const r of rows) {
    const plain = decryptPii(r.whatsapp_phone, `users:wa:${r.id}`);
    const norm = normalizeWaTarget(plain);
    if (norm) targets.add(norm);
  }
  const fallback = normalizeWaTarget(settings.wa_leader_phone);
  if (fallback) targets.add(fallback);
  return [...targets];
}

function getUserPhone(db, userId) {
  if (!userId) return '';
  const row = db.prepare('SELECT id, whatsapp_phone FROM users WHERE id = ?').get(userId);
  if (!row || !row.whatsapp_phone) return '';
  return normalizeWaTarget(decryptPii(row.whatsapp_phone, `users:wa:${row.id}`));
}

function isExcludedStakeholderPhone(db, normTarget) {
  if (!normTarget || normTarget.includes('@g.us')) return false;
  const targetDigits = normTarget.replace(/@.*/, '');
  if (!targetDigits) return false;

  const userRows = db.prepare("SELECT id, whatsapp_phone FROM users WHERE is_active = 1 AND whatsapp_phone != ''").all();
  for (const u of userRows) {
    const plain = decryptPii(u.whatsapp_phone, `users:wa:${u.id}`);
    if (normalizeWaTarget(plain) === targetDigits) return false;
  }

  const contactRows = db.prepare("SELECT id, phone FROM stakeholder_contacts WHERE phone != ''").all();
  for (const c of contactRows) {
    const plain = decryptPii(c.phone, `contacts:phone:${c.id}`);
    if (normalizeWaTarget(plain) === targetDigits) return true;
  }
  return false;
}

export async function sendWhatsAppMessage(db, settings, { target, text, actor = null, contextLabel = 'Notifikasi WhatsApp', allowStakeholder = false }) {
  const enabled = settings.wa_enabled === '1';
  if (!enabled) {
    return { ok: false, skipped: true, reason: 'WhatsApp belum diaktifkan.' };
  }
  const normTarget = normalizeWaTarget(target);
  if (!normTarget) {
    return { ok: false, skipped: true, reason: 'Nomor/Grup WhatsApp tujuan belum valid.' };
  }
  if (!allowStakeholder && isExcludedStakeholderPhone(db, normTarget)) {
    recordAudit(db, {
      entityType: 'whatsapp',
      entityId: 'excluded',
      entityLabel: `${contextLabel} → ${maskTarget(normTarget)}`,
      action: 'skipped',
      user: actor,
      summary: 'Nomor PM/Principal di-exclude dari WhatsApp otomatis.',
    });
    return { ok: false, skipped: true, reason: 'Nomor PM / Principal di-exclude dari notifikasi WhatsApp otomatis.' };
  }
  const provider = WA_PROVIDERS.includes(settings.wa_provider) ? settings.wa_provider : 'waha';
  const token = (settings.wa_api_token || '').trim();
  const apiUrlRaw = (settings.wa_api_url || '').trim();

  try {
    let url;
    let headers = { 'Content-Type': 'application/json' };
    let body;

    if (provider === 'waha') {
      if (!apiUrlRaw) throw new Error('URL WAHA / Evolution API belum diisi.');
      const base = (await validateExternalUrl(apiUrlRaw, { allowLoopback: true })).replace(/\/+$/, '');
      url = base.endsWith('/sendText') ? base : `${base}/api/sendText`;
      if (token) headers['X-Api-Key'] = token;
      const chatId = normTarget.includes('@') ? normTarget : `${normTarget}@c.us`;
      body = JSON.stringify({
        session: (settings.wa_session || 'default').trim() || 'default',
        chatId,
        text,
      });
    } else if (provider === 'fonnte') {
      url = await validateExternalUrl(apiUrlRaw || 'https://api.fonnte.com/send', { allowLoopback: true });
      if (!token) throw new Error('API Token Fonnte belum diisi.');
      headers.Authorization = token;
      body = JSON.stringify({ target: normTarget, message: text });
    } else {
      const phoneNumberId = (settings.wa_phone_number_id || '').trim();
      if (!phoneNumberId || !token) throw new Error('Phone Number ID dan Access Token Meta Cloud API wajib diisi.');
      const base = (await validateExternalUrl(apiUrlRaw || 'https://graph.facebook.com/v21.0', { allowLoopback: true })).replace(/\/+$/, '');
      url = `${base}/${encodeURIComponent(phoneNumberId)}/messages`;
      headers.Authorization = `Bearer ${token}`;
      body = JSON.stringify({
        messaging_product: 'whatsapp',
        to: normTarget.replace(/@.*/, ''),
        type: 'text',
        text: { body: text },
      });
    }

    const res = await fetch(url, {
      method: 'POST',
      headers,
      body,
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) {
      throw new Error(`Gateway HTTP ${res.status}`);
    }

    recordAudit(db, {
      entityType: 'whatsapp',
      entityId: provider,
      entityLabel: `${contextLabel} → ${maskTarget(normTarget)}`,
      action: 'sent',
      user: actor,
      summary: `Terkirim via ${provider}.`,
    });
    return { ok: true, provider, targetMasked: maskTarget(normTarget) };
  } catch (err) {
    recordAudit(db, {
      entityType: 'whatsapp',
      entityId: provider,
      entityLabel: `${contextLabel} → ${maskTarget(normTarget)}`,
      action: 'failed',
      user: actor,
      summary: `Gagal via ${provider}: ${err.message}`,
    });
    return { ok: false, provider, error: err.message };
  }
}

export function formatBriefingWhatsApp(briefing) {
  const lines = [`*${briefing.title}*`, '', briefing.summary || ''];
  if (Array.isArray(briefing.items) && briefing.items.length > 0) {
    lines.push('');
    briefing.items.forEach((item, idx) => {
      const tag = item.projectCode ? `[${item.projectCode}] ` : '';
      lines.push(`${idx + 1}. ${tag}${item.text}`);
    });
  }
  lines.push('', '_Virtus SE Hub · Automated Advisor_');
  return lines.join('\n').trim();
}

export async function sendBriefingWhatsApp(db, { kind, user = null, briefing }) {
  const settings = getSettingMap(db);
  if (settings.wa_enabled !== '1') return [];
  if (kind === 'monday_weekly' && settings.wa_notify_monday !== '1') return [];
  if (kind !== 'monday_weekly' && settings.wa_notify_daily !== '1') return [];

  const text = formatBriefingWhatsApp(briefing);
  const targets = new Set();

  if (kind === 'daily_personal' && user?.id) {
    const phone = getUserPhone(db, user.id);
    if (phone) targets.add(phone);
  } else {
    const grp = normalizeWaTarget(settings.wa_group_id);
    if (grp) targets.add(grp);
    for (const p of getLeaderPhones(db, settings)) targets.add(p);
  }

  const results = [];
  for (const target of targets) {
    results.push(
      await sendWhatsAppMessage(db, settings, {
        target,
        text,
        actor: user,
        contextLabel: kind === 'monday_weekly' ? 'Monday Take Notes' : kind === 'daily_manager' ? 'Daily Advisor Leader' : 'Daily Advisor Personal',
      })
    );
  }
  return results;
}

export async function notifyLeaderUrgentRequest(db, reqObj, reasonText = 'Request urgent mendekati deadline') {
  const settings = getSettingMap(db);
  if (settings.wa_enabled !== '1' || settings.wa_notify_requests !== '1') return [];
  const targets = getLeaderPhones(db, settings);
  if (!targets.length) return [];

  const lines = [
    `*ALERT REQUEST MATRIX (${reqObj.quadrant || 'Q1'})*`,
    reasonText,
    '',
    `Kode: ${reqObj.code}`,
    `Judul: ${reqObj.title}`,
    `Pengaju: ${reqObj.requesterName || '—'}`,
    `Urgency: ${String(reqObj.urgency || '').toUpperCase()} | Impact: ${String(reqObj.impact || '').toUpperCase()}`,
    `Due Date: ${reqObj.dueDate || 'Belum ditentukan'}`,
    reqObj.description ? `Catatan: ${reqObj.description.slice(0, 260)}` : '',
    '',
    'Mohon tindak lanjut & catatan Leader di Virtus SE Hub.',
  ].filter((l) => l !== undefined);

  const text = lines.join('\n').trim();
  const results = [];
  for (const target of targets) {
    results.push(
      await sendWhatsAppMessage(db, settings, {
        target,
        text,
        contextLabel: `Alert Request ${reqObj.code}`,
      })
    );
  }
  return results;
}

export async function notifyRequesterCompleted(db, reqObj, actorName = 'Leader Team') {
  const settings = getSettingMap(db);
  if (settings.wa_enabled !== '1' || settings.wa_notify_requests !== '1') return null;
  const target = getUserPhone(db, reqObj.requesterId);
  if (!target) return { ok: false, skipped: true, reason: 'Pengaju belum mengisi nomor WhatsApp.' };

  const lines = [
    `*UPDATE REQUEST SELESAI — ${reqObj.code}*`,
    '',
    `Judul: ${reqObj.title}`,
    `Status: Selesai`,
    `Diselesaikan oleh: ${actorName}`,
    reqObj.leaderResponse ? `Hasil / Catatan:\n${reqObj.leaderResponse}` : 'Hasil / Catatan: Tidak ada catatan tambahan.',
    '',
    '_Virtus SE Hub · Request Matrix_',
  ];

  return sendWhatsAppMessage(db, settings, {
    target,
    text: lines.join('\n'),
    contextLabel: `Request Done ${reqObj.code}`,
  });
}

async function resolveWahaConfig(settings) {
  const provider = WA_PROVIDERS.includes(settings.wa_provider) ? settings.wa_provider : 'waha';
  if (provider !== 'waha') {
    throw new Error('Fitur QR & daftar grup hanya tersedia untuk provider WAHA.');
  }
  const apiUrlRaw = (settings.wa_api_url || '').trim();
  if (!apiUrlRaw) {
    throw new Error('URL WAHA belum diisi.');
  }
  const base = (await validateExternalUrl(apiUrlRaw, { allowLoopback: true })).replace(/\/+$/, '').replace(/\/api\/sendText$/, '');
  const session = (settings.wa_session || 'default').trim() || 'default';
  const token = (settings.wa_api_token || '').trim();
  const headers = {};
  if (token) headers['X-Api-Key'] = token;
  return { base, session, headers };
}

export async function getWahaStatus(settings, { autoStart = false } = {}) {
  const { base, session, headers } = await resolveWahaConfig(settings);
  const encSession = encodeURIComponent(session);

  let res = await fetch(`${base}/api/sessions/${encSession}`, {
    headers,
    signal: AbortSignal.timeout(10000),
  });

  let data = res.ok ? await res.json().catch(() => ({})) : null;
  let curStatus = data?.status || null;
  let triggered = false;

  if (autoStart) {
    if (res.status === 404) {
      await fetch(`${base}/api/sessions`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: session, start: true }),
        signal: AbortSignal.timeout(12000),
      }).catch(() => null);
      triggered = true;
    } else if (curStatus === 'FAILED') {
      await fetch(`${base}/api/sessions/${encSession}/restart`, {
        method: 'POST',
        headers,
        signal: AbortSignal.timeout(12000),
      }).catch(() => null);
      triggered = true;
    } else if (curStatus === 'STOPPED') {
      await fetch(`${base}/api/sessions/${encSession}/start`, {
        method: 'POST',
        headers,
        signal: AbortSignal.timeout(12000),
      }).catch(() => null);
      triggered = true;
    }
  }

  if (triggered || curStatus === 'STARTING') {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      await new Promise((r) => setTimeout(r, 800));
      res = await fetch(`${base}/api/sessions/${encSession}`, {
        headers,
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) continue;
      data = await res.json().catch(() => ({}));
      curStatus = data?.status || null;
      if (curStatus === 'SCAN_QR_CODE' || curStatus === 'WORKING' || curStatus === 'FAILED') {
        break;
      }
    }
  }

  if (res.status === 404) {
    return { ok: true, session, status: 'STOPPED', engine: null, me: null, qrDataUrl: null };
  }
  if (!res.ok) {
    throw new Error(`WAHA HTTP ${res.status}`);
  }
  return await buildWahaStatusPayload(base, encSession, headers, session, data || {});
}

async function buildWahaStatusPayload(base, encSession, headers, session, data) {
  const status = String(data?.status || 'UNKNOWN');
  let qrDataUrl = null;
  if (status === 'SCAN_QR_CODE') {
    for (let attempt = 0; attempt < 2 && !qrDataUrl; attempt += 1) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, 500));
      const qrRes = await fetch(`${base}/api/${encSession}/auth/qr`, {
        headers: { ...headers, Accept: 'image/png' },
        signal: AbortSignal.timeout(10000),
      }).catch(() => null);
      if (qrRes && qrRes.ok) {
        const ct = (qrRes.headers.get('content-type') || '').toLowerCase();
        if (ct.startsWith('image/')) {
          const buf = Buffer.from(await qrRes.arrayBuffer());
          qrDataUrl = `data:${ct.split(';')[0]};base64,${buf.toString('base64')}`;
        } else {
          const json = await qrRes.json().catch(() => null);
          if (json?.data && typeof json.data === 'string') {
            const mime = json.mimetype || 'image/png';
            qrDataUrl = json.data.startsWith('data:') ? json.data : `data:${mime};base64,${json.data}`;
          }
        }
      }
    }
  }
  return {
    ok: true,
    session,
    status,
    engine: data?.engine?.engine || null,
    me: data?.me ? { id: data.me.id || '', pushName: data.me.pushName || '' } : null,
    qrDataUrl,
  };
}

function extractGroupEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const rawId = typeof raw.id === 'string'
    ? raw.id
    : (raw.id?._serialized || raw.JID || raw.jid || '');
  const id = String(rawId || '').trim();
  if (!id.endsWith('@g.us')) return null;
  const name = String(raw.name || raw.subject || raw.Name || raw.Subject || id).trim();
  return { id, name };
}

export async function listWahaGroups(settings) {
  const { base, session, headers } = await resolveWahaConfig(settings);
  const encSession = encodeURIComponent(session);

  let res = await fetch(`${base}/api/${encSession}/groups?limit=100`, {
    headers,
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) {
    res = await fetch(`${base}/api/${encSession}/chats?limit=100`, {
      headers,
      signal: AbortSignal.timeout(12000),
    });
  }
  if (!res.ok) {
    throw new Error(`WAHA HTTP ${res.status} (pastikan session sudah WORKING)`);
  }
  const payload = await res.json().catch(() => []);
  const rows = Array.isArray(payload) ? payload : Object.values(payload || {});
  const byId = new Map();
  for (const row of rows) {
    const g = extractGroupEntry(row);
    if (g && !byId.has(g.id)) byId.set(g.id, g);
  }
  const groups = [...byId.values()].sort((a, b) => a.name.localeCompare(b.name, 'id'));
  return { groups };
}

export async function notifyLeaderBackupApproval(db, { kind, code, targetLabel, candidateName, requesterName, reason = '' }) {
  const settings = getSettingMap(db);
  if (settings.wa_enabled !== '1' || settings.wa_notify_requests !== '1') return [];
  const targets = getLeaderPhones(db, settings);
  if (!targets.length) return [];

  const roleLabel = kind === 'pov' ? 'Backup PIC PoV' : 'Sub-PIC Project';
  const lines = [
    `*APPROVAL ${roleLabel.toUpperCase()} TAMBAHAN*`,
    '',
    `Kode: ${code} (${targetLabel})`,
    `Kandidat: ${candidateName}`,
    `Diajukan oleh: ${requesterName}`,
    reason ? `Alasan: ${reason}` : '',
    '',
    'Silakan Approve / Tolak 1 klik di Virtus SE Hub (Request Matrix atau detail Project/PoV).',
  ].filter((l) => l !== '');

  const text = lines.join('\n');
  const results = [];
  for (const target of targets) {
    results.push(
      await sendWhatsAppMessage(db, settings, {
        target,
        text,
        contextLabel: `Approval ${roleLabel} ${code}`,
      })
    );
  }
  return results;
}

export async function notifyRequesterBackupDecision(db, { kind, code, targetLabel, candidateName, requesterId, approved, actorName, note = '' }) {
  const settings = getSettingMap(db);
  if (settings.wa_enabled !== '1' || settings.wa_notify_requests !== '1') return null;
  const target = getUserPhone(db, requesterId);
  if (!target) return { ok: false, skipped: true, reason: 'Pengaju belum mengisi nomor WhatsApp.' };

  const roleLabel = kind === 'pov' ? 'Backup PIC PoV' : 'Sub-PIC Project';
  const statusText = approved ? 'DISETUJUI' : 'DITOLAK';
  const lines = [
    `*KEPUTUSAN APPROVAL ${roleLabel.toUpperCase()} — ${statusText}*`,
    '',
    `Kode: ${code} (${targetLabel})`,
    `Kandidat: ${candidateName}`,
    `Diputuskan oleh: ${actorName}`,
    note ? `Catatan Leader: ${note}` : '',
    '',
    '_Virtus SE Hub · Approval Backup PIC_',
  ].filter((l) => l !== '');

  return sendWhatsAppMessage(db, settings, {
    target,
    text: lines.join('\n'),
    contextLabel: `Keputusan ${roleLabel} ${code}`,
  });
}

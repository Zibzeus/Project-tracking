import { isLeaderOrAdmin, requireAuth, requireLeaderOrAdmin } from './auth.mjs';
import { config } from './config.mjs';
import { getSettingMap, setSetting } from './db.mjs';
import { decryptPii, getPqcInfo } from './pqc.mjs';
import {
  getDirSizeBytes,
  getDiskStats,
  HttpError,
  isIsoTimeHHMM,
  maskSecret,
  maskUrl,
  newId,
  nowIso,
  readJsonBody,
  sendJson,
  validateExternalUrl,
} from './utils.mjs';
import { listExpiringPovs } from './pov_demo.mjs';
import { listOpenPriorityRequests } from './requests.mjs';
import {
  getWahaStatus,
  listWahaGroups,
  normalizeWaTarget,
  sendBriefingWhatsApp,
  sendWhatsAppMessage,
  WA_PROVIDERS,
} from './whatsapp.mjs';
import { computeTeamWorkload } from './workload.mjs';

const AI_PROVIDERS = ['cloudflare', 'ollama', 'openai_compat', 'local_summary'];
const WEBHOOK_TYPES = ['generic', 'slack', 'teams', 'telegram'];

export function getLocalDateParts(timezone = 'Asia/Jakarta', date = new Date()) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hour12: false,
  });
  const parts = Object.fromEntries(formatter.formatToParts(date).map((p) => [p.type, p.value]));
  const dateKey = `${parts.year}-${parts.month}-${parts.day}`;
  const timeKey = `${parts.hour === '24' ? '00' : parts.hour}:${parts.minute}`;
  const weekday = parts.weekday;
  return { dateKey, timeKey, weekday, weekKey: computeIsoWeekKey(dateKey) };
}

function computeIsoWeekKey(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dayNum = dt.getUTCDay() || 7;
  dt.setUTCDate(dt.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
  const weekNum = Math.ceil(((dt - yearStart) / 86400000 + 1) / 7);
  return `${dt.getUTCFullYear()}-W${String(weekNum).padStart(2, '0')}`;
}

function daysBetween(dateStrA, dateStrB) {
  if (!dateStrA || !dateStrB) return null;
  const a = new Date(`${dateStrA.slice(0, 10)}T00:00:00Z`);
  const b = new Date(`${dateStrB.slice(0, 10)}T00:00:00Z`);
  return Math.round((b - a) / 86400000);
}

function collectProjectsContext(db, { kind, user, todayKey }) {
  const rows = kind === 'daily_personal' && user
    ? db.prepare(`
        SELECT p.*, pm.assignment_role
        FROM projects p
        JOIN project_members pm ON pm.project_id = p.id
        WHERE pm.user_id = ? AND pm.approval_status = 'approved' AND p.status NOT IN ('done', 'cancelled')
        ORDER BY p.priority = 'critical' DESC, p.status = 'blocked' DESC, COALESCE(p.target_date, '9999-12-31') ASC
      `).all(user.id)
    : db.prepare(`
        SELECT p.*, NULL AS assignment_role
        FROM projects p
        WHERE p.status NOT IN ('done', 'cancelled')
        ORDER BY p.priority = 'critical' DESC, p.status = 'blocked' DESC, COALESCE(p.target_date, '9999-12-31') ASC
      `).all();

  const items = rows.map((row) => {
    const members = db.prepare(`
      SELECT u.name, pm.assignment_role
      FROM project_members pm
      JOIN users u ON u.id = pm.user_id
      WHERE pm.project_id = ? AND pm.approval_status = 'approved'
      ORDER BY pm.assignment_role = 'pic' DESC, u.name ASC
    `).all(row.id);
    const latestUpdate = db.prepare(`
      SELECT note, is_blocker, created_at
      FROM project_updates
      WHERE project_id = ?
      ORDER BY created_at DESC
      LIMIT 1
    `).get(row.id);
    const prods = db.prepare(`
      SELECT pr.name FROM project_products pp JOIN products pr ON pr.id = pp.product_id WHERE pp.project_id = ?
    `).all(row.id).map((r) => r.name);

    const daysToTarget = row.target_date ? daysBetween(todayKey, row.target_date) : null;
    const daysSinceUpdate = daysBetween((row.last_activity_at || row.updated_at).slice(0, 10), todayKey);

    return {
      code: row.code,
      title: row.title,
      client: row.client_name ? decryptPii(row.client_name, `projects:client:${row.id}`) : '',
      partner: row.partner_name ? decryptPii(row.partner_name, `projects:partner:${row.id}`) : '',
      track: row.track || 'presales',
      stage: row.stage || 'discovery',
      phase: row.phase,
      status: row.status,
      priority: row.priority,
      progress: Number(row.progress),
      nextAction: row.next_action || '',
      challenges: row.challenges || '',
      noCurrentActivity: Boolean(row.no_current_activity),
      products: prods,
      myRole: row.assignment_role,
      targetDate: row.target_date,
      daysToTarget,
      daysSinceUpdate,
      pics: members.filter((m) => m.assignment_role === 'pic').map((m) => m.name),
      subPics: members.filter((m) => m.assignment_role === 'sub_pic').map((m) => m.name),
      latestNote: latestUpdate ? latestUpdate.note.slice(0, 180) : '',
      latestIsBlocker: Boolean(latestUpdate?.is_blocker),
    };
  });

  return items;
}

function buildLocalFallbackBriefing(kind, contextProjects, user, periodKey) {
  const blocked = contextProjects.filter((p) => p.status === 'blocked' || p.latestIsBlocker);
  const overdue = contextProjects.filter((p) => p.daysToTarget !== null && p.daysToTarget < 0);
  const dueSoon = contextProjects.filter((p) => p.daysToTarget !== null && p.daysToTarget >= 0 && p.daysToTarget <= 7);
  const stale = contextProjects.filter((p) => p.daysSinceUpdate !== null && p.daysSinceUpdate >= 3);
  const handover = contextProjects.filter((p) => p.phase === 'handover');

  const items = [];
  for (const p of blocked.slice(0, 3)) {
    items.push({
      id: newId(),
      text: `Tindak lanjuti blocker di ${p.code} (${p.title} — ${p.client})${p.latestNote ? `: "${p.latestNote}"` : '.'}`,
      projectCode: p.code,
      priority: 'high',
      done: false,
    });
  }
  for (const p of overdue.slice(0, 3)) {
    items.push({
      id: newId(),
      text: `Deadline lewat ${Math.abs(p.daysToTarget)} hari: ${p.code} (${p.title}), progress ${p.progress}%. Konfirmasi target baru dengan client/tim.`,
      projectCode: p.code,
      priority: 'high',
      done: false,
    });
  }
  for (const p of dueSoon.slice(0, 3)) {
    if (items.some((item) => item.projectCode === p.code)) continue;
    items.push({
      id: newId(),
      text: `Target ${p.daysToTarget === 0 ? 'hari ini' : `${p.daysToTarget} hari lagi`}: ${p.code} (${p.title}) di fase ${p.phase}.`,
      projectCode: p.code,
      priority: 'medium',
      done: false,
    });
  }
  for (const p of handover.slice(0, 2)) {
    if (items.some((item) => item.projectCode === p.code)) continue;
    items.push({
      id: newId(),
      text: `Koordinasikan handover Presales → Post-Sales untuk ${p.code} (${p.title}) beserta dokumen Proposal/BoQ/Topologi.`,
      projectCode: p.code,
      priority: 'medium',
      done: false,
    });
  }
  for (const p of stale.slice(0, 2)) {
    if (items.some((item) => item.projectCode === p.code)) continue;
    items.push({
      id: newId(),
      text: `Sudah ${p.daysSinceUpdate} hari tanpa update: minta status terbaru untuk ${p.code} (${p.title}).`,
      projectCode: p.code,
      priority: 'low',
      done: false,
    });
  }

  if (!items.length) {
    items.push({
      id: newId(),
      text: contextProjects.length
        ? 'Semua project aktif dalam kondisi terkendali. Pastikan catatan update harian tetap diisi.'
        : 'Belum ada project aktif. Tambahkan project baru agar Daily Advisor dapat memantau prioritas Anda.',
      projectCode: null,
      priority: 'low',
      done: false,
    });
  }

  if (kind === 'monday_weekly') {
    return {
      title: `Monday Take Notes (${periodKey})`,
      summary: `Ringkasan mingguan dari ${contextProjects.length} project aktif: ${blocked.length} blocker, ${overdue.length} lewat deadline, ${dueSoon.length} jatuh tempo minggu ini, dan ${handover.length} menunggu handover.`,
      items: items.slice(0, 7),
    };
  }
  if (kind === 'daily_manager') {
    return {
      title: `Daily Advisor Leader (${periodKey})`,
      summary: `Pantauan tim hari ini: ${contextProjects.length} project aktif, ${blocked.length} berstatus blocker/tertahan, ${overdue.length} terlambat, dan ${stale.length} belum di-update ≥ 3 hari.`,
      items: items.slice(0, 6),
    };
  }
  return {
    title: `Daily Advisor — ${user?.name || 'Tim'} (${periodKey})`,
    summary: `Anda memiliki ${contextProjects.length} project aktif (${blocked.length} blocker, ${overdue.length} lewat target, ${dueSoon.length} jatuh tempo 7 hari ke depan).`,
    items: items.slice(0, 5),
  };
}

function buildPrompt(kind, contextProjects, user, periodKey, workloadSummary = null, openRequests = null, expiringPovs = null) {
  const roleLabel = kind === 'monday_weekly'
    ? 'membuat daftar "Monday Take Notes" mingguan untuk rapat & fokus minggu ini bagi seluruh tim IT (Presales, Post-Sales, Hybrid SE)'
    : kind === 'daily_manager'
      ? 'menjadi Daily Advisor pagi untuk Administrator / Leader Team guna memantau risiko lintas tim, beban kerja SE (Overload/High), coverage produk, request Q1/Q2 dari member, handover, dan bottleneck'
      : `menjadi Daily Advisor pagi untuk ${user?.name || 'anggota tim'} (role: ${user?.role || 'engineer'}) fokus pada project yang dia pegang sebagai PIC atau Sub-PIC`;

  const lines = [
    `Anda adalah asisten AI manajemen project IT & SE Hub. Tugas Anda: ${roleLabel}.`,
    'Gunakan Bahasa Indonesia yang ringkas, langsung ke tindakan, dengan istilah IT standar (PIC, Sub-PIC, Presales, Post-Sales, Handover, Blocker, BAST, Overload).',
    `Periode: ${periodKey}.`,
    'Data project aktif saat ini (JSON):',
    JSON.stringify(contextProjects.slice(0, 25)),
  ];
  if (workloadSummary) {
    lines.push('Ringkasan beban kerja tim (JSON):');
    lines.push(JSON.stringify(workloadSummary));
  }
  if (openRequests?.length) {
    lines.push('Request member ke Leader Team (berdasarkan Priority Matrix Q1–Q4):');
    lines.push(JSON.stringify(openRequests));
  }
  if (expiringPovs?.length) {
    lines.push('Lisensi PoV akan kedaluwarsa <= 14 hari:');
    lines.push(JSON.stringify(expiringPovs));
  }
  lines.push(
    'ATURAN KETAT: DILARANG KERAS mengarang kode project, nama customer, atau tugas fiktif yang tidak ada dalam data JSON di atas.',
    'Balas HANYA dalam JSON valid tanpa markdown fence dengan struktur persis:',
    '{"title":"...","summary":"2 kalimat ringkasan","items":[{"text":"tindakan konkret","projectCode":"kode project yang BENAR-BENAR ada di JSON data di atas, atau null","priority":"high|medium|low"}]}',
    'Buat 3 sampai 5 item checklist yang spesifik berdasarkan data nyata di atas.'
  );
  return lines.join('\n');
}

export function parseAiJsonResponse(rawText, fallback, validProjectCodes = new Set()) {
  if (!rawText || typeof rawText !== 'string') return fallback;
  const cleaned = rawText.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      const parsed = JSON.parse(cleaned.slice(start, end + 1));
      const items = Array.isArray(parsed.items)
        ? parsed.items
            .map((it) => {
              const text = String(it?.text || '').trim().slice(0, 400);
              const rawCode = it?.projectCode ? String(it.projectCode).trim() : '';
              const normalizedCode = (!rawCode || rawCode.toLowerCase() === 'null' || rawCode.toLowerCase() === 'none' || !validProjectCodes.has(rawCode))
                ? null
                : rawCode.slice(0, 40);
              return {
                id: newId(),
                text,
                projectCode: normalizedCode,
                priority: ['high', 'medium', 'low'].includes(it?.priority) ? it.priority : 'medium',
                done: false,
              };
            })
            .filter((it) => {
              if (!it.text) return false;
              const mentionedCodes = it.text.match(/\bPRJ-\d{4}-\d+\b/gi) || [];
              return mentionedCodes.every((c) => validProjectCodes.has(c.toUpperCase()));
            })
            .slice(0, 8)
        : [];
      if (parsed.summary && items.length) {
        return {
          title: String(parsed.title || fallback.title).trim().slice(0, 140),
          summary: String(parsed.summary).trim().slice(0, 800),
          items,
        };
      }
    } catch {
      // Fall through to plain text wrapper.
    }
  }
  return fallback;
}

async function callConfiguredAi(settings, prompt) {
  const provider = settings.ai_provider || 'cloudflare';
  if (provider === 'local_summary') {
    return { text: null, providerUsed: 'local_summary', warning: null };
  }

  if (provider === 'cloudflare') {
    const accountId = (settings.cf_account_id || '').trim();
    const token = (settings.cf_api_token || '').trim();
    const model = (settings.cf_model || config.defaultCfModel).trim();
    if (!accountId || !token) {
      return { text: null, providerUsed: 'local_summary', warning: 'Account ID / API Token Cloudflare Workers AI belum diisi di Settings.' };
    }
    const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${model}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messages: [
          { role: 'system', content: 'Anda menghasilkan JSON valid dalam Bahasa Indonesia.' },
          { role: 'user', content: prompt },
        ],
        max_tokens: 700,
      }),
      signal: AbortSignal.timeout(25000),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Cloudflare AI HTTP ${res.status}: ${errText.slice(0, 180)}`);
    }
    const data = await res.json();
    const text = data?.result?.response ?? data?.result?.choices?.[0]?.message?.content ?? '';
    return { text: typeof text === 'string' ? text : JSON.stringify(text), providerUsed: `cloudflare:${model}`, warning: null };
  }

  if (provider === 'ollama') {
    const baseUrl = await validateExternalUrl(settings.custom_ai_url || 'http://127.0.0.1:11434', { allowLoopback: true });
    const model = (settings.custom_ai_model || 'llama3.1:8b').trim();
    const res = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: false,
        format: 'json',
        messages: [
          { role: 'system', content: 'Anda menghasilkan JSON valid dalam Bahasa Indonesia.' },
          { role: 'user', content: prompt },
        ],
      }),
      signal: AbortSignal.timeout(25000),
    });
    if (!res.ok) {
      throw new Error(`Ollama HTTP ${res.status}`);
    }
    const data = await res.json();
    return { text: data?.message?.content || '', providerUsed: `ollama:${model}`, warning: null };
  }

  if (provider === 'openai_compat') {
    const baseUrl = await validateExternalUrl(settings.custom_ai_url || '', { allowLoopback: false });
    const model = (settings.custom_ai_model || 'gpt-4o-mini').trim();
    const apiKey = (settings.custom_ai_key || '').trim();
    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: 'Anda menghasilkan JSON valid dalam Bahasa Indonesia.' },
          { role: 'user', content: prompt },
        ],
        max_tokens: 700,
      }),
      signal: AbortSignal.timeout(25000),
    });
    if (!res.ok) {
      throw new Error(`OpenAI-compat HTTP ${res.status}`);
    }
    const data = await res.json();
    return { text: data?.choices?.[0]?.message?.content || '', providerUsed: `openai_compat:${model}`, warning: null };
  }

  return { text: null, providerUsed: 'local_summary', warning: null };
}

export async function generateBriefing(db, { kind, user = null, periodKey = null, pushWebhook = false, pushWhatsApp = false, force = false }) {
  const settings = getSettingMap(db);
  const timezone = settings.schedule_timezone || config.defaultTimezone;
  const parts = getLocalDateParts(timezone);
  const resolvedPeriod = periodKey || (kind === 'monday_weekly' ? parts.weekKey : parts.dateKey);
  const scopeKey = kind === 'daily_personal' ? user.id : 'team';

  if (!force) {
    const existing = db.prepare(`
      SELECT * FROM ai_briefings WHERE kind = ? AND scope_key = ? AND period_key = ?
    `).get(kind, scopeKey, resolvedPeriod);
    if (existing) {
      return { briefing: formatBriefingRow(existing), skipped: true, warning: null };
    }
  }

  const contextProjects = collectProjectsContext(db, { kind, user, todayKey: parts.dateKey });
  const fallback = buildLocalFallbackBriefing(kind, contextProjects, user, resolvedPeriod);
  let finalResult = fallback;
  let providerUsed = 'local_summary';
  let warning = null;

  const workloadSummary = kind === 'daily_personal'
    ? null
    : computeTeamWorkload(db).members.map((m) => ({
        name: m.name,
        role: m.role,
        load: `${m.totalLoad}/${m.maxLoadCapacity} (${m.utilizationPct}%)`,
        level: m.loadLevel,
        presales: m.presalesCount,
        postsales: m.postsalesCount,
        products: m.products.map((p) => p.name),
      }));

  const openRequests = kind === 'daily_personal' ? null : listOpenPriorityRequests(db);
  const expiringPovs = listExpiringPovs(db, 14);
  const hasRealData = contextProjects.length > 0 || (openRequests && openRequests.length > 0) || expiringPovs.length > 0;
  const validProjectCodes = new Set(contextProjects.map((p) => String(p.code || '').toUpperCase()).filter(Boolean));

  if (hasRealData) {
    try {
      const prompt = buildPrompt(kind, contextProjects, user, resolvedPeriod, workloadSummary, openRequests, expiringPovs);
      const aiOut = await callConfiguredAi(settings, prompt);
      providerUsed = aiOut.providerUsed;
      warning = aiOut.warning;
      if (aiOut.text) {
        finalResult = parseAiJsonResponse(aiOut.text, fallback, validProjectCodes);
      }
    } catch (err) {
      warning = `AI gagal merespons (${err.message}). Menampilkan ringkasan analitik lokal.`;
      providerUsed = 'local_summary';
    }
  } else {
    providerUsed = 'local_summary';
  }

  const id = newId();
  const now = nowIso();
  db.prepare(`
    INSERT INTO ai_briefings (id, kind, scope_key, user_id, period_key, title, summary_text, items_json, provider_used, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(kind, scope_key, period_key) DO UPDATE SET
      title = excluded.title,
      summary_text = excluded.summary_text,
      items_json = excluded.items_json,
      provider_used = excluded.provider_used,
      created_at = excluded.created_at
  `).run(
    id,
    kind,
    scopeKey,
    kind === 'daily_personal' ? user.id : null,
    resolvedPeriod,
    finalResult.title,
    finalResult.summary,
    JSON.stringify(finalResult.items),
    providerUsed,
    now
  );

  const saved = db.prepare(`
    SELECT * FROM ai_briefings WHERE kind = ? AND scope_key = ? AND period_key = ?
  `).get(kind, scopeKey, resolvedPeriod);
  const briefing = formatBriefingRow(saved);

  if (pushWebhook && settings.webhook_enabled === '1' && settings.webhook_url) {
    try {
      await sendWebhookMessage(settings, formatBriefingText(briefing));
    } catch (err) {
      warning = warning ? `${warning} Webhook gagal: ${err.message}` : `Webhook gagal: ${err.message}`;
    }
  }

  if ((pushWebhook || pushWhatsApp) && settings.wa_enabled === '1') {
    try {
      const waResults = await sendBriefingWhatsApp(db, { kind, user, briefing });
      const failed = waResults.find((r) => !r.ok && !r.skipped);
      if (failed) {
        warning = warning ? `${warning} WA gagal: ${failed.error}` : `WA gagal: ${failed.error}`;
      }
    } catch (err) {
      warning = warning ? `${warning} WA gagal: ${err.message}` : `WA gagal: ${err.message}`;
    }
  }

  return { briefing, skipped: false, warning };
}

function formatBriefingText(briefing) {
  const lines = [`*${briefing.title}*`, briefing.summary, ''];
  briefing.items.forEach((item, idx) => {
    lines.push(`${idx + 1}. ${item.text}`);
  });
  return lines.join('\n');
}

export async function sendWebhookMessage(settings, text) {
  const rawUrl = (settings.webhook_url || '').trim();
  const safeUrl = await validateExternalUrl(rawUrl, { allowLoopback: false });
  const type = settings.webhook_type || 'generic';
  let payload;
  if (type === 'slack') {
    payload = { text };
  } else if (type === 'teams') {
    payload = { text };
  } else if (type === 'telegram') {
    const chatId = (settings.webhook_chat_id || '').trim();
    if (!chatId) {
      throw new HttpError(400, 'Chat ID Telegram wajib diisi.');
    }
    payload = { chat_id: chatId, text, parse_mode: 'Markdown' };
  } else {
    payload = { message: text, source: 'it-project-tracker', sentAt: nowIso() };
  }

  const res = await fetch(safeUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
}

function formatBriefingRow(row) {
  if (!row) return null;
  let items = [];
  try {
    items = JSON.parse(row.items_json || '[]');
  } catch {
    items = [];
  }
  return {
    id: row.id,
    kind: row.kind,
    scopeKey: row.scope_key,
    periodKey: row.period_key,
    title: row.title,
    summary: row.summary_text,
    items,
    providerUsed: row.provider_used,
    createdAt: row.created_at,
  };
}

function sanitizeSettingsResponse(db, settings) {
  const disk = getDiskStats(config.dataDir);
  const uploadsBytes = getDirSizeBytes(config.uploadsDir);
  const encryptedUsers = db.prepare("SELECT COUNT(*) AS c FROM users WHERE email LIKE 'pqc1:%'").get().c;
  const encryptedProjects = db.prepare("SELECT COUNT(*) AS c FROM projects WHERE client_name LIKE 'pqc1:%'").get().c;
  const encryptedPovs = db.prepare("SELECT COUNT(*) AS c FROM povs WHERE customer_name LIKE 'pqc1:%'").get().c;
  const encryptedVaultEntries = db.prepare("SELECT COUNT(*) AS c FROM pov_vault_entries WHERE secret_value LIKE 'pqc1:%' OR username LIKE 'pqc1:%' OR notes LIKE 'pqc1:%'").get().c;
  return {
    aiProvider: settings.ai_provider || 'cloudflare',
    cfAccountId: settings.cf_account_id || '',
    hasCfApiToken: Boolean(settings.cf_api_token),
    cfApiTokenMasked: maskSecret(settings.cf_api_token),
    cfModel: settings.cf_model || config.defaultCfModel,
    customAiUrl: settings.custom_ai_url || '',
    hasCustomAiKey: Boolean(settings.custom_ai_key),
    customAiKeyMasked: maskSecret(settings.custom_ai_key),
    customAiModel: settings.custom_ai_model || '',
    scheduleTimezone: settings.schedule_timezone || config.defaultTimezone,
    dailyHour: settings.daily_hour || '07:30',
    mondayHour: settings.monday_hour || '07:30',
    hasWebhookUrl: Boolean(settings.webhook_url),
    webhookUrlMasked: maskUrl(settings.webhook_url),
    webhookType: settings.webhook_type || 'generic',
    webhookChatId: settings.webhook_chat_id || '',
    webhookEnabled: settings.webhook_enabled === '1',
    waEnabled: settings.wa_enabled === '1',
    waProvider: settings.wa_provider || 'waha',
    waApiUrl: settings.wa_api_url || '',
    hasWaApiToken: Boolean(settings.wa_api_token),
    waApiTokenMasked: maskSecret(settings.wa_api_token),
    waSession: settings.wa_session || 'default',
    waPhoneNumberId: settings.wa_phone_number_id || '',
    waGroupId: settings.wa_group_id || '',
    waLeaderPhone: settings.wa_leader_phone || '',
    waNotifyDaily: settings.wa_notify_daily !== '0',
    waNotifyMonday: settings.wa_notify_monday !== '0',
    waNotifyRequests: settings.wa_notify_requests !== '0',
    pqc: {
      ...getPqcInfo(),
      encryptedUsers: Number(encryptedUsers),
      encryptedProjects: Number(encryptedProjects),
      encryptedPovs: Number(encryptedPovs),
      encryptedVaultEntries: Number(encryptedVaultEntries),
    },
    storage: {
      totalBytes: disk.totalBytes,
      freeBytes: disk.freeBytes,
      usedBytes: disk.usedBytes,
      uploadsBytes,
    },
  };
}

export async function handleAiAndSettingsRoutes(db, req, res, pathname) {
  if (req.method === 'GET' && pathname === '/api/ai/dashboard') {
    const { user } = requireAuth(db, req);
    const personal = db.prepare(`
      SELECT * FROM ai_briefings
      WHERE kind = 'daily_personal' AND scope_key = ?
      ORDER BY period_key DESC, created_at DESC LIMIT 1
    `).get(user.id);
    const monday = db.prepare(`
      SELECT * FROM ai_briefings
      WHERE kind = 'monday_weekly' AND scope_key = 'team'
      ORDER BY period_key DESC, created_at DESC LIMIT 1
    `).get();
    const mondayArchive = db.prepare(`
      SELECT id, period_key, title, provider_used, created_at
      FROM ai_briefings
      WHERE kind = 'monday_weekly' AND scope_key = 'team'
      ORDER BY period_key DESC LIMIT 8
    `).all();
    const manager = isLeaderOrAdmin(user)
      ? db.prepare(`
          SELECT * FROM ai_briefings
          WHERE kind = 'daily_manager' AND scope_key = 'team'
          ORDER BY period_key DESC, created_at DESC LIMIT 1
        `).get()
      : null;

    const settings = getSettingMap(db);
    sendJson(res, 200, {
      dailyPersonal: formatBriefingRow(personal),
      dailyManager: formatBriefingRow(manager),
      mondayWeekly: formatBriefingRow(monday),
      mondayArchive: mondayArchive.map((m) => ({
        id: m.id,
        periodKey: m.period_key,
        title: m.title,
        providerUsed: m.provider_used,
        createdAt: m.created_at,
      })),
      schedule: {
        timezone: settings.schedule_timezone || config.defaultTimezone,
        dailyHour: settings.daily_hour || '07:30',
        mondayHour: settings.monday_hour || '07:30',
        strictManualLock: true,
      },
    });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/ai/generate') {
    const { user } = requireAuth(db, req);
    if (!isLeaderOrAdmin(user)) {
      throw new HttpError(403, 'Refresh manual Daily Advisor dikunci untuk hemat token. Briefing diperbarui otomatis setiap hari kerja pukul 07:30 WIB (hanya Leader Team / Administrator yang dapat paksa refresh darurat).');
    }
    const body = await readJsonBody(req);
    const kind = String(body.kind || 'daily_personal');
    if (!['daily_personal', 'daily_manager', 'monday_weekly'].includes(kind)) {
      throw new HttpError(400, 'Jenis briefing AI tidak valid.');
    }
    const result = await generateBriefing(db, {
      kind,
      user,
      pushWebhook: Boolean(body.pushWebhook),
      force: true,
    });
    sendJson(res, 200, result);
    return true;
  }

  const itemMatch = pathname.match(/^\/api\/ai\/briefings\/([^/]+)\/items\/([^/]+)$/);
  if (req.method === 'PATCH' && itemMatch) {
    const { user } = requireAuth(db, req);
    const briefingId = decodeURIComponent(itemMatch[1]);
    const itemId = decodeURIComponent(itemMatch[2]);
    const row = db.prepare('SELECT * FROM ai_briefings WHERE id = ?').get(briefingId);
    if (!row) throw new HttpError(404, 'Briefing AI tidak ditemukan.');
    if (row.kind === 'daily_personal' && row.scope_key !== user.id && !isLeaderOrAdmin(user)) {
      throw new HttpError(403, 'Tidak diizinkan mengubah checklist user lain.');
    }
    if (row.kind === 'daily_manager' && !isLeaderOrAdmin(user)) {
      throw new HttpError(403, 'Checklist ini khusus Administrator atau Leader Team.');
    }

    const body = await readJsonBody(req);
    const items = JSON.parse(row.items_json || '[]');
    let found = false;
    for (const item of items) {
      if (item.id === itemId) {
        item.done = Boolean(body.done);
        found = true;
      }
    }
    if (!found) throw new HttpError(404, 'Item checklist tidak ditemukan.');
    db.prepare('UPDATE ai_briefings SET items_json = ? WHERE id = ?').run(JSON.stringify(items), briefingId);
    const updated = db.prepare('SELECT * FROM ai_briefings WHERE id = ?').get(briefingId);
    sendJson(res, 200, { briefing: formatBriefingRow(updated) });
    return true;
  }

  if (req.method === 'GET' && pathname === '/api/settings') {
    const { user } = requireAuth(db, req);
    requireLeaderOrAdmin(user);
    const settings = getSettingMap(db);
    sendJson(res, 200, sanitizeSettingsResponse(db, settings));
    return true;
  }

  if (req.method === 'PUT' && pathname === '/api/settings') {
    const { user } = requireAuth(db, req);
    requireLeaderOrAdmin(user);
    const body = await readJsonBody(req);

    if (body.aiProvider !== undefined) {
      if (!AI_PROVIDERS.includes(body.aiProvider)) {
        throw new HttpError(400, 'Provider AI tidak valid.');
      }
      setSetting(db, 'ai_provider', body.aiProvider);
    }
    if (body.cfAccountId !== undefined) {
      setSetting(db, 'cf_account_id', String(body.cfAccountId).trim());
    }
    if (body.clearCfApiToken) {
      setSetting(db, 'cf_api_token', '');
    } else if (typeof body.cfApiToken === 'string' && body.cfApiToken.trim()) {
      setSetting(db, 'cf_api_token', body.cfApiToken.trim());
    }
    if (body.cfModel !== undefined) {
      setSetting(db, 'cf_model', String(body.cfModel).trim() || config.defaultCfModel);
    }
    if (body.customAiUrl !== undefined) {
      const trimmed = String(body.customAiUrl).trim();
      if (trimmed) {
        const provider = body.aiProvider || getSettingMap(db).ai_provider || 'cloudflare';
        const safe = await validateExternalUrl(trimmed, { allowLoopback: provider === 'ollama' });
        setSetting(db, 'custom_ai_url', safe);
      } else {
        setSetting(db, 'custom_ai_url', '');
      }
    }
    if (body.clearCustomAiKey) {
      setSetting(db, 'custom_ai_key', '');
    } else if (typeof body.customAiKey === 'string' && body.customAiKey.trim()) {
      setSetting(db, 'custom_ai_key', body.customAiKey.trim());
    }
    if (body.customAiModel !== undefined) {
      setSetting(db, 'custom_ai_model', String(body.customAiModel).trim());
    }
    if (body.scheduleTimezone !== undefined) {
      const tz = String(body.scheduleTimezone).trim() || config.defaultTimezone;
      try {
        Intl.DateTimeFormat('en-CA', { timeZone: tz });
      } catch {
        throw new HttpError(400, 'Timezone tidak valid (contoh: Asia/Jakarta).');
      }
      setSetting(db, 'schedule_timezone', tz);
    }
    if (body.dailyHour !== undefined) {
      if (!isIsoTimeHHMM(body.dailyHour)) throw new HttpError(400, 'Format jam harian harus HH:MM.');
      setSetting(db, 'daily_hour', body.dailyHour);
    }
    if (body.mondayHour !== undefined) {
      if (!isIsoTimeHHMM(body.mondayHour)) throw new HttpError(400, 'Format jam Senin harus HH:MM.');
      setSetting(db, 'monday_hour', body.mondayHour);
    }
    if (body.webhookType !== undefined) {
      if (!WEBHOOK_TYPES.includes(body.webhookType)) throw new HttpError(400, 'Tipe webhook tidak valid.');
      setSetting(db, 'webhook_type', body.webhookType);
    }
    if (body.webhookChatId !== undefined) {
      setSetting(db, 'webhook_chat_id', String(body.webhookChatId).trim());
    }
    if (body.clearWebhookUrl) {
      setSetting(db, 'webhook_url', '');
    } else if (typeof body.webhookUrl === 'string' && body.webhookUrl.trim()) {
      const safeWebhook = await validateExternalUrl(body.webhookUrl.trim(), { allowLoopback: false });
      setSetting(db, 'webhook_url', safeWebhook);
    }
    if (body.webhookEnabled !== undefined) {
      setSetting(db, 'webhook_enabled', body.webhookEnabled ? '1' : '0');
    }
    if (body.waEnabled !== undefined) {
      setSetting(db, 'wa_enabled', body.waEnabled ? '1' : '0');
    }
    if (body.waProvider !== undefined) {
      if (!WA_PROVIDERS.includes(body.waProvider)) {
        throw new HttpError(400, 'Provider WhatsApp tidak valid.');
      }
      setSetting(db, 'wa_provider', body.waProvider);
    }
    if (body.waApiUrl !== undefined) {
      const trimmed = String(body.waApiUrl || '').trim();
      if (trimmed) {
        const provider = body.waProvider || getSettingMap(db).wa_provider || 'waha';
        const safe = await validateExternalUrl(trimmed, { allowLoopback: provider === 'waha' });
        setSetting(db, 'wa_api_url', safe);
      } else {
        setSetting(db, 'wa_api_url', '');
      }
    }
    if (body.clearWaApiToken) {
      setSetting(db, 'wa_api_token', '');
    } else if (typeof body.waApiToken === 'string' && body.waApiToken.trim()) {
      setSetting(db, 'wa_api_token', body.waApiToken.trim());
    }
    if (body.waSession !== undefined) {
      setSetting(db, 'wa_session', String(body.waSession || 'default').trim() || 'default');
    }
    if (body.waPhoneNumberId !== undefined) {
      setSetting(db, 'wa_phone_number_id', String(body.waPhoneNumberId || '').trim());
    }
    if (body.waGroupId !== undefined) {
      setSetting(db, 'wa_group_id', String(body.waGroupId || '').trim());
    }
    if (body.waLeaderPhone !== undefined) {
      const raw = String(body.waLeaderPhone || '').trim();
      setSetting(db, 'wa_leader_phone', raw ? (normalizeWaTarget(raw) || raw) : '');
    }
    if (body.waNotifyDaily !== undefined) {
      setSetting(db, 'wa_notify_daily', body.waNotifyDaily ? '1' : '0');
    }
    if (body.waNotifyMonday !== undefined) {
      setSetting(db, 'wa_notify_monday', body.waNotifyMonday ? '1' : '0');
    }
    if (body.waNotifyRequests !== undefined) {
      setSetting(db, 'wa_notify_requests', body.waNotifyRequests ? '1' : '0');
    }

    sendJson(res, 200, sanitizeSettingsResponse(db, getSettingMap(db)));
    return true;
  }

  if (req.method === 'GET' && pathname === '/api/settings/waha-status') {
    const { user } = requireAuth(db, req);
    requireLeaderOrAdmin(user);
    const settings = getSettingMap(db);
    const urlObj = new URL(req.url, 'http://localhost');
    const autoStart = urlObj.searchParams.get('start') === '1';
    try {
      const status = await getWahaStatus(settings, { autoStart });
      sendJson(res, 200, status);
    } catch (err) {
      throw new HttpError(502, `Gagal menghubungi WAHA: ${err.message}`);
    }
    return true;
  }

  if (req.method === 'GET' && pathname === '/api/settings/waha-groups') {
    const { user } = requireAuth(db, req);
    requireLeaderOrAdmin(user);
    const settings = getSettingMap(db);
    try {
      const out = await listWahaGroups(settings);
      sendJson(res, 200, out);
    } catch (err) {
      throw new HttpError(502, `Gagal mengambil daftar grup WAHA: ${err.message}`);
    }
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/settings/test-whatsapp') {
    const { user } = requireAuth(db, req);
    requireLeaderOrAdmin(user);
    const body = await readJsonBody(req);
    const settings = getSettingMap(db);
    const target = String(body.target || settings.wa_group_id || user.whatsappPhone || settings.wa_leader_phone || '').trim();
    if (!target) {
      throw new HttpError(400, 'Masukkan nomor WA / Grup ID tujuan untuk pengetesan.');
    }
    const result = await sendWhatsAppMessage(db, { ...settings, wa_enabled: '1' }, {
      target,
      text: `Tes koneksi WhatsApp dari *Virtus SE Hub* berhasil.\nProvider: ${settings.wa_provider || 'waha'}\nWaktu: ${new Date().toISOString()}`,
      actor: user,
      contextLabel: 'Tes WhatsApp',
    });
    if (!result.ok) {
      throw new HttpError(502, `Gagal mengirim pesan tes WA: ${result.error || result.reason}`);
    }
    sendJson(res, 200, result);
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/settings/test-webhook') {
    const { user } = requireAuth(db, req);
    requireLeaderOrAdmin(user);
    const settings = getSettingMap(db);
    if (!settings.webhook_url) {
      throw new HttpError(400, 'URL Webhook belum dikonfigurasi.');
    }
    await sendWebhookMessage(settings, 'Tes koneksi Webhook dari IT Project Tracker berhasil.');
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/settings/test-ai') {
    const { user } = requireAuth(db, req);
    requireLeaderOrAdmin(user);
    const settings = getSettingMap(db);
    const aiOut = await callConfiguredAi(
      settings,
      'Balas dalam 1 kalimat singkat Bahasa Indonesia: koneksi AI IT Project Tracker aktif.'
    );
    sendJson(res, 200, {
      ok: Boolean(aiOut.text) || aiOut.providerUsed === 'local_summary',
      providerUsed: aiOut.providerUsed,
      sample: aiOut.text ? aiOut.text.slice(0, 200) : 'Menggunakan ringkasan lokal (belum ada API key/token).',
      warning: aiOut.warning,
    });
    return true;
  }

  return false;
}

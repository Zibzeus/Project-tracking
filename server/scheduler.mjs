import { generateBriefing, getLocalDateParts } from './ai.mjs';
import { config } from './config.mjs';
import { getSettingMap } from './db.mjs';
import { notifyLeaderUrgentRequest } from './whatsapp.mjs';

let timer = null;
let runningTick = false;

function daysUntil(dateStr, todayKey) {
  if (!dateStr) return null;
  const a = new Date(`${todayKey}T00:00:00Z`).getTime();
  const b = new Date(`${dateStr.slice(0, 10)}T00:00:00Z`).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / 86400000);
}

async function checkUrgentRequestReminders(db, settings, dateKey) {
  if (settings.wa_enabled !== '1' || settings.wa_notify_requests !== '1') return;
  const rows = db.prepare(`
    SELECT tr.*, req.name AS requester_name
    FROM team_requests tr
    JOIN users req ON req.id = tr.requester_id
    WHERE tr.status IN ('open','in_progress','delegated')
      AND tr.urgency = 'high'
      AND tr.due_date IS NOT NULL
      AND tr.wa_urgent_notified_date != ?
  `).all(dateKey);

  for (const r of rows) {
    const diff = daysUntil(r.due_date, dateKey);
    if (diff === null || diff > 1) continue;
    const reason = diff < 0
      ? `OVERDUE (${Math.abs(diff)} hari lewat jadwal)!`
      : diff === 0
        ? 'Jatuh tempo HARI INI!'
        : 'Mendekati jadwal (H-1)!';
    const quadrant = r.impact === 'high' ? 'Q1' : 'Q3';
    await notifyLeaderUrgentRequest(db, {
      code: r.code,
      title: r.title,
      description: r.description,
      urgency: r.urgency,
      impact: r.impact,
      quadrant,
      requesterName: r.requester_name,
      dueDate: r.due_date,
    }, reason);
    db.prepare('UPDATE team_requests SET wa_urgent_notified_date = ? WHERE id = ?').run(dateKey, r.id);
  }
}

async function runScheduledTick(db) {
  if (runningTick) return;
  runningTick = true;
  try {
    const settings = getSettingMap(db);
    const tz = settings.schedule_timezone || config.defaultTimezone;
    const { dateKey, timeKey, weekday, weekKey } = getLocalDateParts(tz);
    const dailyHour = settings.daily_hour || '07:30';
    const mondayHour = settings.monday_hour || '07:30';
    const isWeekday = !['Sat', 'Sun'].includes(weekday);

    if (isWeekday && timeKey >= dailyHour) {
      const users = db.prepare('SELECT id, name, email, role, secondary_role FROM users WHERE is_active = 1').all();
      for (const u of users) {
        await generateBriefing(db, { kind: 'daily_personal', user: u, periodKey: dateKey, pushWebhook: false, pushWhatsApp: true, force: false });
      }
      const hasLead = users.some((u) => u.role === 'administrator' || u.role === 'leader_team' || u.secondary_role === 'administrator' || u.secondary_role === 'leader_team');
      if (hasLead) {
        await generateBriefing(db, { kind: 'daily_manager', periodKey: dateKey, pushWebhook: true, pushWhatsApp: true, force: false });
      }
    }

    if (weekday === 'Mon' && timeKey >= mondayHour) {
      await generateBriefing(db, { kind: 'monday_weekly', periodKey: weekKey, pushWebhook: true, pushWhatsApp: true, force: false });
    }

    await checkUrgentRequestReminders(db, settings, dateKey);
  } catch (err) {
    process.stderr.write(`[scheduler] error: ${err.message}\n`);
  } finally {
    runningTick = false;
  }
}

export function startScheduler(db) {
  if (timer) return;
  setTimeout(() => {
    void runScheduledTick(db);
  }, 5000).unref();
  timer = setInterval(() => {
    void runScheduledTick(db);
  }, 60 * 1000);
  timer.unref();
}

export function stopScheduler() {
  if (!timer) return;
  clearInterval(timer);
  timer = null;
}

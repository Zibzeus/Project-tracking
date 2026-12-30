import { generateBriefing, getLocalDateParts } from './ai.mjs';
import { config } from './config.mjs';
import { getSettingMap } from './db.mjs';

let timer = null;
let runningTick = false;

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

    if (isWeekday && timeKey === dailyHour) {
      const users = db.prepare('SELECT id, name, email, role FROM users WHERE is_active = 1').all();
      for (const u of users) {
        await generateBriefing(db, { kind: 'daily_personal', user: u, periodKey: dateKey, pushWebhook: false, force: false });
      }
      const hasLead = users.some((u) => u.role === 'administrator' || u.role === 'leader_team');
      if (hasLead) {
        await generateBriefing(db, { kind: 'daily_manager', periodKey: dateKey, pushWebhook: true, force: false });
      }
    }

    if (weekday === 'Mon' && timeKey === mondayHour) {
      await generateBriefing(db, { kind: 'monday_weekly', periodKey: weekKey, pushWebhook: true, force: false });
    }
  } catch (err) {
    process.stderr.write(`[scheduler] error: ${err.message}\n`);
  } finally {
    runningTick = false;
  }
}

export function startScheduler(db) {
  if (timer) return;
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

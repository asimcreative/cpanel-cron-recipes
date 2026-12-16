// Next run times for a parsed cron expression.
//
// Follows Vixie cron / cronie rules, including the one that surprises
// everybody: when BOTH day of month and day of week are restricted (neither
// starts with "*"), the job runs when EITHER of them matches.

import { parse } from './parse.js';

// Long enough to find a 29 February that is also a given weekday.
const SEARCH_YEARS = 28;

function clock(utc) {
  return utc
    ? {
      year: (d) => d.getUTCFullYear(),
      month: (d) => d.getUTCMonth(),
      date: (d) => d.getUTCDate(),
      day: (d) => d.getUTCDay(),
      hours: (d) => d.getUTCHours(),
      minutes: (d) => d.getUTCMinutes(),
      nextMonth: (d) => { d.setUTCMonth(d.getUTCMonth() + 1, 1); d.setUTCHours(0, 0, 0, 0); },
      nextDay: (d) => { d.setUTCDate(d.getUTCDate() + 1); d.setUTCHours(0, 0, 0, 0); },
      nextHour: (d) => { d.setUTCHours(d.getUTCHours() + 1, 0, 0, 0); },
      setMinutes: (d, m) => { d.setUTCMinutes(m, 0, 0); },
    }
    : {
      year: (d) => d.getFullYear(),
      month: (d) => d.getMonth(),
      date: (d) => d.getDate(),
      day: (d) => d.getDay(),
      hours: (d) => d.getHours(),
      minutes: (d) => d.getMinutes(),
      nextMonth: (d) => { d.setMonth(d.getMonth() + 1, 1); d.setHours(0, 0, 0, 0); },
      nextDay: (d) => { d.setDate(d.getDate() + 1); d.setHours(0, 0, 0, 0); },
      nextHour: (d) => { d.setHours(d.getHours() + 1, 0, 0, 0); },
      setMinutes: (d, m) => { d.setMinutes(m, 0, 0); },
    };
}

function sets(cron) {
  return {
    minute: new Set(cron.minute.values),
    hour: new Set(cron.hour.values),
    dayOfMonth: new Set(cron.dayOfMonth.values),
    month: new Set(cron.month.values),
    dayOfWeek: new Set(cron.dayOfWeek.values),
    // AND when either field starts with "*", OR when both are restricted.
    dayOr: !cron.dayOfMonth.star && !cron.dayOfWeek.star,
  };
}

function dayMatches(s, c, d) {
  const domOk = s.dayOfMonth.has(c.date(d));
  const dowOk = s.dayOfWeek.has(c.day(d));
  return s.dayOr ? domOk || dowOk : domOk && dowOk;
}

function toCron(expression) {
  return typeof expression === 'string' ? parse(expression) : expression;
}

/** Does the schedule fire at this minute? */
export function matches(expression, date, { utc = false } = {}) {
  const cron = toCron(expression);
  if (cron.reboot) return false;
  const s = sets(cron);
  const c = clock(utc);
  return s.month.has(c.month(date) + 1)
    && dayMatches(s, c, date)
    && s.hour.has(c.hours(date))
    && s.minute.has(c.minutes(date));
}

/**
 * The next `count` run times strictly after `from`, as Date objects.
 * Returns an empty array for @reboot and for schedules that can never run
 * (such as 30 February).
 */
export function nextRuns(expression, { from = new Date(), count = 5, utc = false, until = null } = {}) {
  const cron = toCron(expression);
  if (cron.reboot || count <= 0) return [];
  const s = sets(cron);
  const c = clock(utc);
  const minutes = cron.minute.values;

  const d = new Date(from.getTime());
  d.setUTCSeconds(0, 0);
  d.setTime(d.getTime() + 60_000);
  const lastYear = c.year(d) + SEARCH_YEARS;
  const stop = until ? until.getTime() : Infinity;
  const runs = [];

  while (runs.length < count && c.year(d) <= lastYear && d.getTime() <= stop) {
    if (!s.month.has(c.month(d) + 1)) { c.nextMonth(d); continue; }
    if (!dayMatches(s, c, d)) { c.nextDay(d); continue; }
    if (!s.hour.has(c.hours(d))) { c.nextHour(d); continue; }
    const minute = minutes.find((m) => m >= c.minutes(d));
    if (minute === undefined) { c.nextHour(d); continue; }
    c.setMinutes(d, minute);
    if (d.getTime() > stop) break;
    runs.push(new Date(d.getTime()));
    d.setTime(d.getTime() + 60_000);
  }
  return runs;
}

/** Average number of runs per day over the next 28 days, rounded. */
export function runsPerDay(expression, { from = new Date(), utc = true } = {}) {
  const cron = toCron(expression);
  if (cron.reboot) return 0;
  const days = 28;
  const until = new Date(from.getTime() + days * 86_400_000);
  const runs = nextRuns(cron, { from, count: 1440 * days, utc, until });
  return Math.round((runs.length / days) * 100) / 100;
}

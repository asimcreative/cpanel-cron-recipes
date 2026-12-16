// Turn a parsed cron expression into plain English.
//
//   */5 * * * *    -> Every 5 minutes
//   0 2 * * *      -> At 02:00, every day
//   30 9 * * 1-5   -> At 09:30, Monday through Friday
//   0 0 1,15 * *   -> At 00:00, on day 1 and 15 of the month

import { parse, DAY_NAMES, MONTH_NAMES } from './parse.js';

const MAX_LISTED_TIMES = 6;

export function joinList(items, word = 'and') {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} ${word} ${items[items.length - 1]}`;
}

export function ordinal(n) {
  const rem100 = n % 100;
  if (rem100 >= 11 && rem100 <= 13) return `${n}th`;
  return `${n}${{ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th'}`;
}

const pad = (n) => String(n).padStart(2, '0');

export function formatTime(hour, minute, { hour12 = false } = {}) {
  if (!hour12) return `${pad(hour)}:${pad(minute)}`;
  const suffix = hour < 12 ? 'AM' : 'PM';
  const h = hour % 12 === 0 ? 12 : hour % 12;
  return `${h}:${pad(minute)} ${suffix}`;
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// Field shape helpers -------------------------------------------------------

const isAll = (f) => f.parts.length === 1 && f.parts[0].type === 'all' && f.parts[0].step === 1;
const isSingle = (f) => f.values.length === 1;
const allSingles = (f) => f.parts.every((p) => p.type === 'value');
// "*/n" or "a/n": one stepped part that runs to the end of the range.
const stepOnly = (f) => f.parts.length === 1 && f.parts[0].step > 1 && (f.parts[0].type === 'all' || f.parts[0].open)
  ? f.parts[0] : null;
const simpleRange = (f) => f.parts.length === 1 && f.parts[0].type === 'range' && f.parts[0].step === 1 ? f.parts[0] : null;

function partText(part, name = String, unit = 'value') {
  if (part.type === 'value') return name(part.from);
  const every = part.step === 1 ? '' : `every ${plural(part.step, unit)}`;
  if (part.type === 'all') return every || `every ${unit}`;
  if (part.open) return `${every} from ${name(part.from)}`;
  const range = `${name(part.from)} through ${name(part.to)}`;
  return every ? `${every} from ${range}` : range;
}

function fieldText(field, name = String, unit = 'value') {
  return joinList(field.parts.map((p) => partText(p, name, unit)));
}

// Short lists read better than "every 5 minutes from 0 through 10".
function valuesText(field, unit) {
  return field.values.length <= 12 ? joinList(field.values.map(String)) : fieldText(field, String, unit);
}

// Minutes and hours ---------------------------------------------------------

function minutePhrase(f) {
  if (isAll(f)) return 'every minute';
  const step = stepOnly(f);
  if (step) {
    return step.from === 0 ? `every ${step.step} minutes` : `every ${step.step} minutes, starting at minute ${step.from}`;
  }
  const range = simpleRange(f);
  if (range) return `every minute from minute ${range.from} through ${range.to}`;
  if (isSingle(f)) return `at minute ${f.values[0]}`;
  return `at minutes ${valuesText(f, 'minute')}`;
}

function hourWindow(from, to, opts) {
  return `between ${formatTime(from, 0, opts)} and ${formatTime(to, 59, opts)}`;
}

function timePhrase(minute, hour, opts) {
  // A handful of exact times reads best as a list: "At 09:00 and 18:00".
  if (allSingles(minute) || isSingle(minute)) {
    const total = minute.values.length * hour.values.length;
    if (total <= MAX_LISTED_TIMES && !isAll(hour)) {
      const times = [];
      for (const h of hour.values) for (const m of minute.values) times.push(formatTime(h, m, opts));
      return `at ${joinList(times)}`;
    }
  }

  if (isAll(hour)) {
    if (isSingle(minute)) {
      const m = minute.values[0];
      return m === 0 ? 'every hour, on the hour' : `at ${plural(m, 'minute')} past every hour`;
    }
    return minutePhrase(minute);
  }

  const hStep = stepOnly(hour);
  const hRange = simpleRange(hour);

  if (isSingle(minute)) {
    const m = minute.values[0];
    const at = m === 0 ? 'on the hour' : `at ${plural(m, 'minute')} past the hour`;
    if (hStep) {
      const start = hStep.from === 0 ? '' : `, starting at ${formatTime(hStep.from, m, opts)}`;
      return `every ${hStep.step} hours, ${at}${start}`;
    }
    if (hRange) {
      return `every hour from ${formatTime(hRange.from, m, opts)} through ${formatTime(hRange.to, m, opts)}`;
    }
    return `${at}, during hours ${valuesText(hour, 'hour')}`;
  }

  const minutes = minutePhrase(minute);
  if (isSingle(hour)) return `${minutes}, ${hourWindow(hour.values[0], hour.values[0], opts)}`;
  if (hRange) return `${minutes}, ${hourWindow(hRange.from, hRange.to, opts)}`;
  if (hStep && hStep.from === 0) return `${minutes}, every ${ordinal(hStep.step)} hour`;
  return `${minutes}, during hours ${valuesText(hour, 'hour')}`;
}

// Days and months -----------------------------------------------------------

const dayName = (d) => DAY_NAMES[d % 7];
const monthName = (m) => MONTH_NAMES[m - 1];

function dayOfMonthPhrase(f) {
  const step = stepOnly(f);
  if (step) {
    return step.from === 1 ? `every ${ordinal(step.step)} day of the month` : `every ${ordinal(step.step)} day of the month from day ${step.from}`;
  }
  const range = simpleRange(f);
  if (range) return `on days ${range.from} through ${range.to} of the month`;
  if (isSingle(f)) return `on day ${f.values[0]} of the month`;
  if (f.values.length <= 6) return `on days ${joinList(f.values.map(String))} of the month`;
  return `on days ${fieldText(f)} of the month`;
}

function dayOfWeekPhrase(f) {
  const range = simpleRange(f);
  if (range) return `${dayName(range.from)} through ${dayName(range.to)}`;
  // values already maps 7 to 0; list each weekday once, Monday first.
  const days = [...f.values].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
  return `on ${joinList(days.map(dayName))}`;
}

function monthPhrase(f) {
  const range = simpleRange(f);
  if (range) return `from ${monthName(range.from)} through ${monthName(range.to)}`;
  if (f.values.length <= 6) return `in ${joinList(f.values.map(monthName))}`;
  const step = stepOnly(f);
  if (step) return `every ${ordinal(step.step)} month`;
  return `in ${fieldText(f, monthName)}`;
}

function dayPhrase(cron) {
  const dom = cron.dayOfMonth;
  const dow = cron.dayOfWeek;
  const domAll = isAll(dom);
  const dowAll = dow.values.length === 7;
  if (domAll && dowAll) return '';
  if (dowAll) return dayOfMonthPhrase(dom);
  if (domAll) return dayOfWeekPhrase(dow);
  if (!dom.star && !dow.star) {
    // Both restricted: cron runs when either one matches.
    return `${dayOfMonthPhrase(dom)}, and also ${dayOfWeekPhrase(dow)}`;
  }
  if (dom.star) return `${dayOfMonthPhrase(dom)}, but only ${dayOfWeekPhrase(dow).replace(/^on /, 'on a ')}`;
  return `${dayOfMonthPhrase(dom)}, ${dayOfWeekPhrase(dow)}`;
}

/**
 * Describe a cron expression (string or parsed) in plain English.
 * Options: { hour12: boolean } for 2:30 PM style times.
 */
export function describe(expression, opts = {}) {
  const cron = typeof expression === 'string' ? parse(expression) : expression;
  if (cron.reboot) return 'Once, every time the cron service starts (usually after a server reboot)';

  const time = timePhrase(cron.minute, cron.hour, opts);
  const day = dayPhrase(cron);
  const month = isAll(cron.month) ? '' : monthPhrase(cron.month);

  let text = time;
  if (day) text += `, ${day}`;
  else if (time.startsWith('at ') && !isAll(cron.hour)) text += ', every day';
  if (month) text += `, ${month}`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Short per-field explanations, as shown in cPanel's five boxes. */
export function explainFields(expression) {
  const cron = typeof expression === 'string' ? parse(expression) : expression;
  if (cron.reboot) return [];
  const all = (f) => (f.key === 'dayOfWeek' ? cron.dayOfWeek.values.length === 7 : isAll(cron[f.key]));
  const name = { month: monthName, dayOfWeek: dayName };
  return [
    { key: 'minute', label: 'Minute', unit: 'minute' },
    { key: 'hour', label: 'Hour', unit: 'hour' },
    { key: 'dayOfMonth', label: 'Day', unit: 'day' },
    { key: 'month', label: 'Month', unit: 'month' },
    { key: 'dayOfWeek', label: 'Weekday', unit: 'day' },
  ].map(({ unit, ...f }) => {
    const field = cron[f.key];
    let meaning = all(f) ? 'any' : fieldText(field, name[f.key], unit);
    if (f.key === 'dayOfWeek' && !all(f)) meaning = dayOfWeekPhrase(field).replace(/^on /, '');
    return { ...f, text: field.text, meaning, values: field.values };
  });
}

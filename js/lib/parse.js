// Cron expression parser for the classic five-field syntax used by
// Vixie cron and cronie, which is what cPanel writes into your crontab.
//
//   ┌──────── minute        0-59
//   │ ┌────── hour          0-23
//   │ │ ┌──── day of month  1-31
//   │ │ │ ┌── month         1-12 or JAN-DEC
//   │ │ │ │ ┌ day of week   0-7 or SUN-SAT (0 and 7 are both Sunday)
//   * * * * *  command
//
// Pure functions, no DOM: used by the browser page and by the tests.

export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];
export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const MONTH_ALIASES = Object.fromEntries(MONTH_NAMES.map((n, i) => [n.slice(0, 3).toLowerCase(), i + 1]));
const DAY_ALIASES = Object.fromEntries(DAY_NAMES.map((n, i) => [n.slice(0, 3).toLowerCase(), i]));

export const FIELDS = [
  { key: 'minute', label: 'Minute', min: 0, max: 59 },
  { key: 'hour', label: 'Hour', min: 0, max: 23 },
  { key: 'dayOfMonth', label: 'Day of month', min: 1, max: 31 },
  { key: 'month', label: 'Month', min: 1, max: 12, aliases: MONTH_ALIASES },
  { key: 'dayOfWeek', label: 'Day of week', min: 0, max: 7, aliases: DAY_ALIASES },
];

export const MACROS = {
  '@yearly': '0 0 1 1 *',
  '@annually': '0 0 1 1 *',
  '@monthly': '0 0 1 * *',
  '@weekly': '0 0 * * 0',
  '@daily': '0 0 * * *',
  '@midnight': '0 0 * * *',
  '@hourly': '0 * * * *',
};

export class CronError extends Error {
  constructor(message, field = null) {
    super(field ? `${field.label}: ${message}` : message);
    this.name = 'CronError';
    this.field = field ? field.key : null;
  }
}

function parseValue(token, field) {
  let value;
  if (/^\d+$/.test(token)) {
    value = Number(token);
  } else if (field.aliases && Object.hasOwn(field.aliases, token.toLowerCase())) {
    value = field.aliases[token.toLowerCase()];
  } else if (/^[?LW#]|[LW#]$|#/.test(token)) {
    throw new CronError(`"${token}" uses Quartz syntax (? L W #), which standard cron does not support`, field);
  } else {
    const hint = field.aliases ? ` (use a number or a three letter name such as ${Object.keys(field.aliases)[1].toUpperCase()})` : '';
    throw new CronError(`"${token}" is not a valid value${hint}`, field);
  }
  if (value < field.min || value > field.max) {
    throw new CronError(`${value} is out of range (${field.min}-${field.max})`, field);
  }
  return value;
}

/**
 * Parse one field into its parts and the sorted list of values it allows.
 * Each part is { type: 'all' | 'value' | 'range', from, to, step }.
 */
export function parseField(text, field) {
  if (text === '') throw new CronError('is empty', field);
  const parts = [];
  const values = new Set();

  for (const item of text.split(',')) {
    if (item === '') throw new CronError(`"${text}" has an empty list item`, field);
    const pieces = item.split('/');
    if (pieces.length > 2) throw new CronError(`"${item}" has more than one "/"`, field);
    const [rangeText, stepText] = pieces;

    let step = 1;
    if (stepText !== undefined) {
      if (!/^\d+$/.test(stepText) || Number(stepText) === 0) {
        throw new CronError(`step "/${stepText}" must be a positive whole number`, field);
      }
      step = Number(stepText);
      if (step > field.max - field.min + 1) {
        throw new CronError(`step /${step} is larger than the whole range (${field.min}-${field.max})`, field);
      }
    }

    let part;
    if (rangeText === '*') {
      // A star in the day-of-week field means 0-6: 7 would repeat Sunday.
      const to = field.key === 'dayOfWeek' ? 6 : field.max;
      part = { type: 'all', from: field.min, to, step };
    } else if (rangeText.includes('-')) {
      const bounds = rangeText.split('-');
      if (bounds.length !== 2 || bounds[0] === '' || bounds[1] === '') {
        throw new CronError(`"${rangeText}" is not a valid range`, field);
      }
      const from = parseValue(bounds[0], field);
      const to = parseValue(bounds[1], field);
      if (from > to) {
        throw new CronError(`range ${rangeText} goes backwards; cron ranges cannot wrap around (use a list such as 22-23,0-2)`, field);
      }
      part = { type: 'range', from, to, step };
    } else {
      const from = parseValue(rangeText, field);
      // "5/15" means "from 5 to the end, every 15", as in cronie.
      part = stepText === undefined
        ? { type: 'value', from, to: from, step: 1 }
        : { type: 'range', from, to: field.key === 'dayOfWeek' ? 6 : field.max, step, open: true };
    }

    for (let v = part.from; v <= part.to; v += part.step) {
      values.add(field.key === 'dayOfWeek' && v === 7 ? 0 : v);
    }
    parts.push(part);
  }

  return {
    text,
    parts,
    values: [...values].sort((a, b) => a - b),
    // Vixie cron decides how day of month and day of week combine by
    // looking only at whether the field starts with "*".
    star: text.startsWith('*'),
  };
}

const FIELD_LIKE = /^[\d*,/\-?LW#A-Za-z]+$/;

/**
 * Parse a cron expression, a macro such as @daily, or a full crontab line
 * ("*\/5 * * * * /usr/local/bin/php artisan schedule:run").
 */
export function parse(input) {
  const source = String(input ?? '').trim();
  if (source === '') throw new CronError('Enter a cron expression, for example */5 * * * *');

  if (source.startsWith('@')) {
    const [word, ...rest] = source.split(/\s+/);
    const macro = word.toLowerCase();
    const command = rest.length ? source.slice(word.length).trim() : '';
    if (macro === '@reboot') {
      return { source, macro, reboot: true, expression: '@reboot', command };
    }
    if (!Object.hasOwn(MACROS, macro)) {
      throw new CronError(`Unknown macro "${word}". Known macros: @reboot, ${Object.keys(MACROS).join(', ')}`);
    }
    return { ...parseFields(MACROS[macro].split(' ')), source, macro, reboot: false, expression: MACROS[macro], command };
  }

  const tokens = source.split(/\s+/);
  if (tokens.length < 5) {
    throw new CronError(`Expected 5 fields (minute hour day-of-month month day-of-week), got ${tokens.length}`);
  }

  let command = '';
  if (tokens.length > 5) {
    const looksLikeSeconds = tokens.length <= 7 && tokens.every((t) => FIELD_LIKE.test(t) && !/^[A-Za-z]{4,}$/.test(t))
      && /^[\d*,/\-?]+$/.test(tokens[5]);
    if (looksLikeSeconds) {
      throw new CronError(`This looks like a ${tokens.length} field expression with seconds (Quartz or Spring). cron and cPanel use exactly 5 fields: minute hour day-of-month month day-of-week`);
    }
    // Everything after the fifth field is the command, spacing kept as typed.
    const match = source.match(/^(?:\S+\s+){5}([\s\S]*)$/);
    command = match ? match[1] : tokens.slice(5).join(' ');
  }

  const fields = tokens.slice(0, 5);
  return { ...parseFields(fields), source, macro: null, reboot: false, expression: fields.join(' '), command };
}

function parseFields(tokens) {
  const result = {};
  FIELDS.forEach((field, i) => {
    result[field.key] = parseField(tokens[i], field);
  });
  return result;
}

/** Parse without throwing: { ok: true, cron } or { ok: false, error, field }. */
export function tryParse(input) {
  try {
    return { ok: true, cron: parse(input) };
  } catch (error) {
    if (!(error instanceof CronError)) throw error;
    return { ok: false, error: error.message, field: error.field };
  }
}

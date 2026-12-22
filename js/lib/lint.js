// Warnings for cron schedules and crontab commands that are valid but
// probably not what you meant. Each finding is { level, code, message }
// where level is "error", "warning" or "info".

import { parse } from './parse.js';
import { nextRuns } from './schedule.js';

const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function finding(level, code, message) {
  return { level, code, message };
}

function checkSchedule(cron, from) {
  const out = [];
  if (cron.reboot) {
    out.push(finding('info', 'reboot', '@reboot runs only when the cron service starts. On shared hosting you do not control reboots, so do not rely on it: use a schedule that runs every few minutes and a lock file instead.'));
    return out;
  }

  const minute = cron.minute;
  const hour = cron.hour;
  const restrictedHour = hour.values.length < 24;

  if (minute.text === '*' && restrictedHour) {
    const example = `0 ${hour.text} ${cron.dayOfMonth.text} ${cron.month.text} ${cron.dayOfWeek.text}`;
    out.push(finding('warning', 'every-minute-in-hour', `The minute field is "*", so this runs every minute during the chosen hours (${minute.values.length * hour.values.length} times a day), not once. For a single run use ${example}`));
  } else if (minute.values.length === 60 && hour.values.length === 24) {
    out.push(finding('info', 'every-minute', 'Runs every minute. That is right for the Laravel scheduler and queue worker, but some shared hosts only allow cron jobs every 5 or 15 minutes. Check your plan.'));
  } else {
    const gaps = minute.values.map((m, i, all) => (i === 0 ? m + 60 - all[all.length - 1] : m - all[i - 1]));
    if (minute.values.length > 1 && Math.min(...gaps) < 5 && minute.values.length < 60) {
      out.push(finding('info', 'frequent', 'Runs more often than every 5 minutes. Some shared hosts limit how often cron jobs may run.'));
    }
  }

  const domRestricted = !cron.dayOfMonth.star;
  const dowRestricted = !cron.dayOfWeek.star;
  if (domRestricted && dowRestricted) {
    out.push(finding('warning', 'day-or', `Both day of month (${cron.dayOfMonth.text}) and day of week (${cron.dayOfWeek.text}) are set, so cron runs when EITHER matches, not only when both do. To run on, say, the first Monday, use day 1-7 here and check the weekday in the command: [ "$(date +\\%u)" = 1 ] && your-command`));
  }

  if (cron.dayOfWeek.text.split(',').some((part) => part.split('/')[0].split('-').includes('7'))) {
    out.push(finding('info', 'sunday-7', '0 and 7 both mean Sunday.'));
  }

  if (domRestricted && !dowRestricted) {
    const days = cron.month.values.map((m) => DAYS_IN_MONTH[m - 1]);
    const firstDay = cron.dayOfMonth.values[0];
    // Every chosen day is missing from some chosen month (but not from all).
    if (firstDay > Math.min(...days) && firstDay <= Math.max(...days)) {
      out.push(finding('info', 'short-months', `Day ${firstDay} does not exist in every month, and cron does not move the job to the last day: those months are skipped. For "last day of the month" run on days 28-31 and test in the command: [ "$(date -d tomorrow +\\%d)" = 01 ] && your-command`));
    }
  }

  if (nextRuns(cron, { from, count: 1, utc: true }).length === 0) {
    out.push(finding('error', 'never', 'This schedule never runs: the chosen days do not exist in the chosen months.'));
  }
  return out;
}

function checkCommand(command) {
  const out = [];
  if (!command) return out;

  if (/(^|[^\\])%/.test(command)) {
    out.push(finding('warning', 'percent', 'cron turns an unescaped % into a new line, which cuts the command short. Escape it as \\% (for example date +\\%Y-\\%m-\\%d), or move the command into a script.'));
  }
  if (!/>\s*\/dev\/null|>>?\s*\S|\|\s*\S/.test(command)) {
    out.push(finding('info', 'output', 'All output of this command is emailed to the cron email address. Append >> /home/USER/logs/job.log 2>&1 to keep a log, or >/dev/null 2>&1 to stay quiet.'));
  } else if (/>\s*\/dev\/null(?!\s*2>&1)/.test(command) && !/2>/.test(command)) {
    out.push(finding('info', 'stderr', 'Only standard output is discarded; errors (stderr) are still emailed. Add 2>&1 to send both to the same place.'));
  }
  // Redirections apply from left to right, so 2>&1 before the file still
  // points at the old stdout, which is the email.
  if (/2>&1\s+(1?>>?)\s*[^\s&]/.test(command)) {
    out.push(finding('warning', 'redirect-order', '2>&1 comes before the output redirection, so errors still go to the email instead of the file. Put it last: > /dev/null 2>&1 or >> /home/USER/logs/job.log 2>&1.'));
  }
  if (/(^|[\s;&|])php\s/.test(command) && !/\/php\S*\s/.test(command)) {
    out.push(finding('info', 'php-path', 'Use the full PHP path. cron runs with a minimal PATH, and plain "php" may be a different (older) version: try /usr/local/bin/php on cPanel, or /opt/cpanel/ea-php83/root/usr/bin/php for a specific version.'));
  }
  if (/(^|\s)(~|\.\/|\.\.\/)/.test(command) && !/(^|\s)cd\s/.test(command)) {
    out.push(finding('info', 'relative-path', 'cron starts in your home directory. Use absolute paths, or cd into the project first: cd /home/USER/app && ...'));
  }
  if (/\bartisan\s+queue:(work|listen)\b/.test(command) && !/--stop-when-empty|--max-time|--max-jobs/.test(command)) {
    out.push(finding('warning', 'queue-forever', 'queue:work without --stop-when-empty or --max-time never exits, so every cron run starts another worker. Use scripts/laravel-queue-worker.sh, which keeps exactly one worker alive with a lock file.'));
  }
  // Any -O (also combined, as in -qO- or -qO /dev/null) or --output-document
  // writes to one fixed name, so only a wget without them leaves numbered copies.
  if (/\bwget\b/.test(command) && !/(^|\s)-[a-zA-Z]*O|--output-document\b|--spider|--delete-after/.test(command)) {
    out.push(finding('warning', 'wget-files', 'wget saves every response as a new file in your home directory (wp-cron.php.1, .2, ...). Add -q -O /dev/null, or use curl -fsS -o /dev/null.'));
  }
  return out;
}

/** Lint a cron line (schedule and optional command). */
export function lint(input, { from = new Date() } = {}) {
  const cron = typeof input === 'string' ? parse(input) : input;
  return [...checkSchedule(cron, from), ...checkCommand(cron.command)];
}

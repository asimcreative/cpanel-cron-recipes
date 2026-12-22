import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lint } from '../js/lib/lint.js';

const from = new Date(Date.UTC(2026, 11, 16));
const codes = (line) => lint(line, { from }).map((f) => f.code);

test('a clean daily job with a logged command has no findings', () => {
  assert.deepEqual(codes('0 2 * * * /home/user/bin/backup.sh >> /home/user/logs/backup.log 2>&1'), []);
});

test('"*" in the minute field with a fixed hour runs 60 times', () => {
  const [finding] = lint('* 2 * * *', { from });
  assert.equal(finding.code, 'every-minute-in-hour');
  assert.equal(finding.level, 'warning');
  assert.match(finding.message, /60 times a day/);
  assert.match(finding.message, /0 2 \* \* \*/);
});

test('every minute is fine but noted', () => {
  assert.deepEqual(codes('* * * * *'), ['every-minute']);
  assert.deepEqual(codes('*/2 * * * *'), ['frequent']);
  assert.deepEqual(codes('*/5 * * * *'), []);
});

test('day of month and day of week together warn about OR', () => {
  assert.ok(codes('0 0 1-7 * 1').includes('day-or'));
  assert.ok(!codes('0 0 */2 * 1').includes('day-or'));
});

test('7 as Sunday is explained', () => {
  assert.ok(codes('0 0 * * 7').includes('sunday-7'));
  assert.ok(codes('0 0 * * 5-7').includes('sunday-7'));
  assert.ok(!codes('0 0 * * 1-5').includes('sunday-7'));
  // A step of 7 is not the day 7.
  assert.ok(!codes('0 0 * * */7').includes('sunday-7'));
  assert.ok(!codes('0 0 * * 1-5/7').includes('sunday-7'));
  assert.ok(codes('0 0 * * 1,7').includes('sunday-7'));
});

test('days missing from some months, and schedules that never run', () => {
  assert.deepEqual(codes('0 0 31 * *'), ['short-months']);
  assert.deepEqual(codes('0 0 30 2 *'), ['never']);
  assert.deepEqual(codes('0 0 28-31 * *'), []);
});

test('@reboot is not reliable on shared hosting', () => {
  assert.deepEqual(codes('@reboot /home/user/start.sh >/dev/null 2>&1'), ['reboot']);
});

test('unescaped percent signs are caught', () => {
  assert.ok(codes('0 2 * * * mysqldump db > /home/u/db-$(date +%F).sql').includes('percent'));
  assert.ok(!codes('0 2 * * * mysqldump db > /home/u/db-$(date +\\%F).sql').includes('percent'));
});

test('output handling', () => {
  assert.ok(codes('0 2 * * * /home/u/job.sh').includes('output'));
  assert.ok(codes('0 2 * * * /home/u/job.sh > /dev/null').includes('stderr'));
  assert.deepEqual(codes('0 2 * * * /home/u/job.sh > /dev/null 2>&1'), []);
});

test('2>&1 before the output redirection', () => {
  assert.deepEqual(codes('0 2 * * * /home/u/job.sh 2>&1 > /dev/null'), ['redirect-order']);
  assert.deepEqual(codes('0 2 * * * /home/u/job.sh 2>&1 >> /home/u/logs/job.log'), ['redirect-order']);
  assert.deepEqual(codes('0 2 * * * /home/u/job.sh 2>&1 1>/dev/null'), ['redirect-order']);
  for (const fine of ['> /dev/null 2>&1', '>> /home/u/logs/job.log 2>&1', '2>&1 | tee -a /home/u/logs/job.log', '2>&1 | grep error > /home/u/errors.txt', '> /dev/null 2>&1; echo done >> /home/u/logs/done.log']) {
    assert.ok(!codes(`0 2 * * * /home/u/job.sh ${fine}`).includes('redirect-order'), fine);
  }
});

test('plain php and relative paths', () => {
  assert.ok(codes('0 2 * * * php /home/u/app/artisan inspire >/dev/null 2>&1').includes('php-path'));
  assert.ok(!codes('0 2 * * * /usr/local/bin/php /home/u/app/artisan inspire >/dev/null 2>&1').includes('php-path'));
  assert.ok(codes('0 2 * * * ./job.sh >/dev/null 2>&1').includes('relative-path'));
  assert.ok(!codes('0 2 * * * cd /home/u && ./job.sh >/dev/null 2>&1').includes('relative-path'));
});

test('a queue worker that never exits', () => {
  assert.ok(codes('* * * * * /usr/local/bin/php /home/u/app/artisan queue:work >/dev/null 2>&1').includes('queue-forever'));
  assert.ok(!codes('* * * * * /usr/local/bin/php /home/u/app/artisan queue:work --stop-when-empty >/dev/null 2>&1').includes('queue-forever'));
});

test('wget that litters the home directory', () => {
  assert.ok(codes('*/15 * * * * wget https://example.com/wp-cron.php >/dev/null 2>&1').includes('wget-files'));
  assert.ok(!codes('*/15 * * * * wget -q -O /dev/null https://example.com/wp-cron.php >/dev/null 2>&1').includes('wget-files'));
  for (const quiet of ['wget -qO- https://example.com/wp-cron.php', 'wget -qO /dev/null https://example.com/wp-cron.php', 'wget -O- https://example.com/wp-cron.php', 'wget --output-document=/dev/null https://example.com/wp-cron.php', 'wget -q --spider https://example.com/wp-cron.php']) {
    assert.ok(!codes(`*/15 * * * * ${quiet} >/dev/null 2>&1`).includes('wget-files'), quiet);
  }
  assert.ok(codes('*/15 * * * * wget -q https://example.com/wp-cron.php >/dev/null 2>&1').includes('wget-files'));
});

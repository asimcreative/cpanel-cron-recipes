import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse, tryParse, CronError, MACROS } from '../js/lib/parse.js';

test('parses the five fields into sorted values', () => {
  const cron = parse('*/15 9-17 1,15 JAN-MAR mon-fri');
  assert.deepEqual(cron.minute.values, [0, 15, 30, 45]);
  assert.deepEqual(cron.hour.values, [9, 10, 11, 12, 13, 14, 15, 16, 17]);
  assert.deepEqual(cron.dayOfMonth.values, [1, 15]);
  assert.deepEqual(cron.month.values, [1, 2, 3]);
  assert.deepEqual(cron.dayOfWeek.values, [1, 2, 3, 4, 5]);
  assert.equal(cron.expression, '*/15 9-17 1,15 JAN-MAR mon-fri');
  assert.equal(cron.command, '');
});

test('star in day of week means Sunday to Saturday once', () => {
  assert.deepEqual(parse('* * * * *').dayOfWeek.values, [0, 1, 2, 3, 4, 5, 6]);
});

test('7 is Sunday and is folded into 0', () => {
  assert.deepEqual(parse('0 0 * * 7').dayOfWeek.values, [0]);
  assert.deepEqual(parse('0 0 * * 5-7').dayOfWeek.values, [0, 5, 6]);
});

test('a value with a step runs to the end of the range, as in cronie', () => {
  assert.deepEqual(parse('5/20 * * * *').minute.values, [5, 25, 45]);
  assert.deepEqual(parse('0 0 * * 1/2').dayOfWeek.values, [1, 3, 5]);
});

test('ranges with steps', () => {
  assert.deepEqual(parse('0-30/10 * * * *').minute.values, [0, 10, 20, 30]);
  assert.deepEqual(parse('0 1-23/2 * * *').hour.values, [1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 23]);
});

test('the star flag follows Vixie cron: any field starting with *', () => {
  assert.equal(parse('* * */2 * *').dayOfMonth.star, true);
  assert.equal(parse('* * 1-31 * *').dayOfMonth.star, false);
});

test('macros expand to their five field schedule', () => {
  for (const [macro, expression] of Object.entries(MACROS)) {
    const cron = parse(macro);
    assert.equal(cron.expression, expression);
    assert.equal(cron.macro, macro);
  }
  assert.equal(parse('@DAILY').expression, '0 0 * * *');
});

test('@reboot is recognised and has no fields', () => {
  const cron = parse('@reboot /home/user/start.sh');
  assert.equal(cron.reboot, true);
  assert.equal(cron.command, '/home/user/start.sh');
  assert.equal(cron.minute, undefined);
});

test('a full crontab line keeps the command as typed', () => {
  const cron = parse('* * * * *  cd /home/user/app && /usr/local/bin/php artisan schedule:run >> /dev/null 2>&1');
  assert.equal(cron.expression, '* * * * *');
  assert.equal(cron.command, 'cd /home/user/app && /usr/local/bin/php artisan schedule:run >> /dev/null 2>&1');
});

test('leading and trailing spaces and tabs are ignored', () => {
  assert.equal(parse('  0\t2 * * *  ').expression, '0 2 * * *');
});

const errors = [
  ['', /Enter a cron expression/],
  ['* * *', /Expected 5 fields.*got 3/],
  ['60 * * * *', /^Minute: 60 is out of range \(0-59\)/],
  ['* 24 * * *', /^Hour: 24 is out of range/],
  ['* * 0 * *', /^Day of month: 0 is out of range \(1-31\)/],
  ['* * * 13 *', /^Month: 13 is out of range/],
  ['* * * * 8', /^Day of week: 8 is out of range \(0-7\)/],
  ['*/0 * * * *', /step "\/0" must be a positive whole number/],
  ['*/x * * * *', /step "\/x"/],
  ['*/90 * * * *', /step \/90 is larger than the whole range/],
  ['1/2/3 * * * *', /more than one "\/"/],
  ['5-1 * * * *', /goes backwards/],
  ['1- * * * *', /not a valid range/],
  ['1,,2 * * * *', /empty list item/],
  ['* * * FOO *', /^Month: "FOO" is not a valid value/],
  ['0 0 L * *', /Quartz syntax/],
  ['0 0 ? * MON', /Quartz syntax/],
  ['0 0 * * 1#2', /Quartz syntax/],
  ['0 */5 * * * *', /6 field expression with seconds/],
  ['0 0 12 * * ? 2026', /7 field expression with seconds/],
  ['@every 5m', /Unknown macro "@every"/],
];

for (const [input, pattern] of errors) {
  test(`rejects ${JSON.stringify(input)}`, () => {
    assert.throws(() => parse(input), (error) => error instanceof CronError && pattern.test(error.message));
  });
}

test('errors name the field they belong to', () => {
  const result = tryParse('0 25 * * *');
  assert.equal(result.ok, false);
  assert.equal(result.field, 'hour');
  assert.equal(tryParse('0 2 * * *').ok, true);
});

test('a six token line whose last token is a word is a command, not seconds', () => {
  const cron = parse('0 2 * * * backup');
  assert.equal(cron.command, 'backup');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describe, explainFields, formatTime, joinList, ordinal } from '../js/lib/describe.js';

const cases = [
  ['* * * * *', 'Every minute'],
  ['*/5 * * * *', 'Every 5 minutes'],
  ['5/15 * * * *', 'Every 15 minutes, starting at minute 5'],
  ['0,30 * * * *', 'At minutes 0 and 30'],
  ['0 * * * *', 'Every hour, on the hour'],
  ['15 * * * *', 'At 15 minutes past every hour'],
  ['0 2 * * *', 'At 02:00, every day'],
  ['0 0,12 * * *', 'At 00:00 and 12:00, every day'],
  ['0 */6 * * *', 'At 00:00, 06:00, 12:00 and 18:00, every day'],
  ['0 */2 * * *', 'Every 2 hours, on the hour'],
  ['30 */2 * * *', 'Every 2 hours, at 30 minutes past the hour'],
  ['0 9-17 * * *', 'Every hour from 09:00 through 17:00'],
  ['* 2 * * *', 'Every minute, between 02:00 and 02:59'],
  ['*/10 9-17 * * 1-5', 'Every 10 minutes, between 09:00 and 17:59, Monday through Friday'],
  ['30 9 * * 1-5', 'At 09:30, Monday through Friday'],
  ['0 0 * * 0', 'At 00:00, on Sunday'],
  ['0 3 * * 7', 'At 03:00, on Sunday'],
  ['0 3 * * 6,0', 'At 03:00, on Saturday and Sunday'],
  ['0 0 1 * *', 'At 00:00, on day 1 of the month'],
  ['0 0 1,15 * *', 'At 00:00, on days 1 and 15 of the month'],
  ['0 1 1-7 * *', 'At 01:00, on days 1 through 7 of the month'],
  ['0 0 1 1 *', 'At 00:00, on day 1 of the month, in January'],
  ['0 0 * 1-3 *', 'At 00:00, every day, from January through March'],
  ['0 0 1 */3 *', 'At 00:00, on day 1 of the month, in January, April, July and October'],
  ['0 0 1 * 1', 'At 00:00, on day 1 of the month, and also on Monday'],
  ['0 0 */2 * 1', 'At 00:00, every 2nd day of the month, but only on a Monday'],
  ['@daily', 'At 00:00, every day'],
  ['@hourly', 'Every hour, on the hour'],
  ['@reboot', 'Once, every time the cron service starts (usually after a server reboot)'],
];

for (const [expression, text] of cases) {
  test(`describes ${expression}`, () => {
    assert.equal(describe(expression), text);
  });
}

test('12-hour clock option', () => {
  assert.equal(describe('30 14 * * *', { hour12: true }), 'At 2:30 PM, every day');
  assert.equal(formatTime(0, 5, { hour12: true }), '12:05 AM');
  assert.equal(formatTime(12, 0, { hour12: true }), '12:00 PM');
});

test('helpers', () => {
  assert.equal(joinList(['a']), 'a');
  assert.equal(joinList(['a', 'b', 'c']), 'a, b and c');
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 101].map(ordinal),
    ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '101st']);
});

test('explains each field the way cPanel labels them', () => {
  const fields = explainFields('*/5 9-17 * JAN-MAR */2');
  assert.deepEqual(fields.map((f) => [f.label, f.text, f.meaning]), [
    ['Minute', '*/5', 'every 5 minutes'],
    ['Hour', '9-17', '9 through 17'],
    ['Day', '*', 'any'],
    ['Month', 'JAN-MAR', 'January through March'],
    ['Weekday', '*/2', 'Tuesday, Thursday, Saturday and Sunday'],
  ]);
  assert.deepEqual(explainFields('@reboot'), []);
});

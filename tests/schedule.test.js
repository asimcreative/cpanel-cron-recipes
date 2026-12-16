import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextRuns, matches, runsPerDay } from '../js/lib/schedule.js';

// Wednesday 16 December 2026, 10:07:30 UTC
const from = new Date(Date.UTC(2026, 11, 16, 10, 7, 30));
const iso = (dates) => dates.map((d) => d.toISOString().slice(0, 16));
const runs = (expression, count = 3) => iso(nextRuns(expression, { from, count, utc: true }));

test('every 5 minutes starts at the next multiple of 5', () => {
  assert.deepEqual(runs('*/5 * * * *'), ['2026-12-16T10:10', '2026-12-16T10:15', '2026-12-16T10:20']);
});

test('runs are strictly after the start time', () => {
  const exact = new Date(Date.UTC(2026, 11, 16, 10, 10, 0));
  assert.deepEqual(iso(nextRuns('*/5 * * * *', { from: exact, count: 1, utc: true })), ['2026-12-16T10:15']);
});

test('daily at 02:00 rolls over to tomorrow', () => {
  assert.deepEqual(runs('0 2 * * *'), ['2026-12-17T02:00', '2026-12-18T02:00', '2026-12-19T02:00']);
});

test('weekdays skip the weekend', () => {
  assert.deepEqual(runs('30 9 * * 1-5', 4), ['2026-12-17T09:30', '2026-12-18T09:30', '2026-12-21T09:30', '2026-12-22T09:30']);
});

test('monthly crosses the year boundary', () => {
  assert.deepEqual(runs('0 0 1 * *'), ['2027-01-01T00:00', '2027-02-01T00:00', '2027-03-01T00:00']);
});

test('day 31 skips months that do not have it', () => {
  assert.deepEqual(runs('0 0 31 * *'), ['2026-12-31T00:00', '2027-01-31T00:00', '2027-03-31T00:00']);
});

test('29 February waits for a leap year', () => {
  assert.deepEqual(runs('0 0 29 2 *', 2), ['2028-02-29T00:00', '2032-02-29T00:00']);
});

test('a schedule that can never run returns no times', () => {
  assert.deepEqual(runs('0 0 30 2 *'), []);
  assert.deepEqual(runs('0 0 31 4,6,9,11 *'), []);
});

test('both day fields restricted: runs when EITHER matches', () => {
  // The 1st and 15th of the month, plus every Monday.
  assert.deepEqual(runs('0 0 1,15 * 1', 4), ['2026-12-21T00:00', '2026-12-28T00:00', '2027-01-01T00:00', '2027-01-04T00:00']);
});

test('day of month starting with * combines with day of week using AND', () => {
  // Odd days of the month that are also Mondays.
  assert.deepEqual(runs('0 0 */2 * 1', 3), ['2026-12-21T00:00', '2027-01-11T00:00', '2027-01-25T00:00']);
});

test('day of week starting with * combines with day of month using AND', () => {
  // 1-7 restricted, weekday */1 means every weekday: plain first week of the month.
  assert.deepEqual(runs('0 0 1-3 * */1', 3), ['2027-01-01T00:00', '2027-01-02T00:00', '2027-01-03T00:00']);
});

test('macros and names work', () => {
  assert.deepEqual(runs('@weekly', 2), ['2026-12-20T00:00', '2026-12-27T00:00']);
  assert.deepEqual(runs('0 12 * jan sat', 2), ['2027-01-02T12:00', '2027-01-09T12:00']);
});

test('@reboot has no next run times', () => {
  assert.deepEqual(runs('@reboot'), []);
});

test('until stops the search', () => {
  const until = new Date(Date.UTC(2026, 11, 16, 10, 30));
  assert.equal(nextRuns('*/5 * * * *', { from, count: 100, utc: true, until }).length, 5);
});

test('matches checks a single minute', () => {
  assert.equal(matches('30 9 * * 1-5', new Date(Date.UTC(2026, 11, 16, 9, 30)), { utc: true }), true);
  assert.equal(matches('30 9 * * 1-5', new Date(Date.UTC(2026, 11, 19, 9, 30)), { utc: true }), false);
  assert.equal(matches('@reboot', from, { utc: true }), false);
});

test('local time mode uses the machine clock fields', () => {
  const [first] = nextRuns('15 3 * * *', { from, count: 1 });
  assert.equal(first.getHours(), 3);
  assert.equal(first.getMinutes(), 15);
});

test('runs per day', () => {
  assert.equal(runsPerDay('* * * * *', { from }), 1440);
  assert.equal(runsPerDay('*/5 * * * *', { from }), 288);
  assert.equal(runsPerDay('0 2 * * *', { from }), 1);
  assert.equal(runsPerDay('@reboot', { from }), 0);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { run, stub, tempDir, posix, skipWithoutBash, waitFor } from './helpers.js';

const opts = { skip: skipWithoutBash };

// A fake Laravel app and a PHP stub that records how it was called.
function setup(t) {
  const dir = tempDir(t);
  const app = path.join(dir, 'my-app');
  fs.mkdirSync(app);
  fs.writeFileSync(path.join(app, 'artisan'), '<?php\n');
  const php = stub(path.join(dir, 'bin', 'php'), [
    'echo "php $* in $(basename "$PWD") pid $$"',
    'echo "$*" >> "$STUB_LOG"',
    'sleep "${STUB_SLEEP:-0}"',
    'exit "${STUB_EXIT:-0}"',
  ].join('\n'));
  const env = {
    PHP_BIN: php,
    LOCK_DIR: posix(path.join(dir, 'locks')),
    STUB_LOG: posix(path.join(dir, 'calls.log')),
  };
  const calls = () => (fs.existsSync(path.join(dir, 'calls.log'))
    ? fs.readFileSync(path.join(dir, 'calls.log'), 'utf8').trim().split('\n') : []);
  const locks = () => (fs.existsSync(path.join(dir, 'locks')) ? fs.readdirSync(path.join(dir, 'locks')) : []);
  return { dir, app: posix(app), env, calls, locks, home: dir };
}

test('schedule: runs schedule:run from the app folder', opts, async (t) => {
  const s = setup(t);
  const r = await run('laravel-schedule.sh', [s.app], { env: s.env, home: s.home });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /php artisan schedule:run --no-interaction in my-app/);
  assert.match(r.stdout, /schedule:run finished/);
  assert.match(r.stdout, /^\[\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\] /);
});

test('schedule: QUIET=1 prints nothing on success', opts, async (t) => {
  const s = setup(t);
  const r = await run('laravel-schedule.sh', [s.app], { env: { ...s.env, QUIET: '1' }, home: s.home });
  assert.equal(r.code, 0);
  assert.equal(r.stdout, '');
});

test('schedule: a failing scheduler returns its exit code and output on stderr', opts, async (t) => {
  const s = setup(t);
  const r = await run('laravel-schedule.sh', [s.app], { env: { ...s.env, STUB_EXIT: '3', QUIET: '1' }, home: s.home });
  assert.equal(r.code, 3);
  assert.match(r.stderr, /schedule:run failed with exit code 3/);
  assert.match(r.stderr, /php artisan schedule:run/);
});

test('schedule: usage errors', opts, async (t) => {
  const s = setup(t);
  let r = await run('laravel-schedule.sh', [], { env: { ...s.env, APP_DIR: '' }, home: s.home });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /usage:/);
  r = await run('laravel-schedule.sh', [posix(s.dir)], { env: s.env, home: s.home });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /no artisan file/);
});

test('schedule: LOCK=1 skips while the previous run is going, then releases the lock', opts, async (t) => {
  const s = setup(t);
  const env = { ...s.env, LOCK: '1' };
  const slow = run('laravel-schedule.sh', [s.app], { env: { ...env, STUB_SLEEP: '2' }, home: s.home });
  await waitFor(() => s.calls().length === 1);
  const second = await run('laravel-schedule.sh', [s.app], { env, home: s.home });
  assert.equal(second.code, 0);
  assert.match(second.stderr, /still running, skipping this minute/);
  assert.equal(s.calls().length, 1);
  assert.equal((await slow).code, 0);
  assert.deepEqual(s.locks(), []);
});

test('schedule: a stale lock from a killed run is taken over', opts, async (t) => {
  const s = setup(t);
  // Learn the lock name from a real run, then leave it behind with a dead PID.
  const slow = run('laravel-schedule.sh', [s.app], { env: { ...s.env, LOCK: '1', STUB_SLEEP: '1' }, home: s.home });
  await waitFor(() => s.locks().length === 1);
  const [name] = s.locks();
  await slow;
  const lock = path.join(s.dir, 'locks', name);
  fs.mkdirSync(lock);
  fs.writeFileSync(path.join(lock, 'pid'), '999999\n');

  const r = await run('laravel-schedule.sh', [s.app], { env: { ...s.env, LOCK: '1' }, home: s.home });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(s.calls().length, 2);
  assert.ok(!fs.existsSync(lock));
});

test('queue: starts one worker with safe defaults and keeps the lock while it runs', opts, async (t) => {
  const s = setup(t);
  const env = { ...s.env, STUB_SLEEP: '6' };
  const first = run('laravel-queue-worker.sh', [s.app], { env, home: s.home });
  await waitFor(() => s.calls().length === 1);
  assert.equal(s.calls()[0],
    'artisan queue:work --tries=3 --timeout=60 --memory=128 --sleep=3 --max-time=3300 --no-interaction');
  assert.equal(s.locks().length, 1);
  assert.match(s.locks()[0], /^queue-my-app-\d+-1\.lock$/);

  const second = await run('laravel-queue-worker.sh', [s.app], { env, home: s.home });
  assert.equal(second.code, 0);
  assert.equal(second.stdout, '', 'a busy slot is silent so cron sends no email');
  assert.equal(s.calls().length, 1);
  await first;
});

test('queue: WORKERS=2 fills a second slot, and a dead worker is replaced', opts, async (t) => {
  const s = setup(t);
  const env = { ...s.env, WORKERS: '2', STUB_SLEEP: '6' };
  const first = run('laravel-queue-worker.sh', [s.app], { env, home: s.home });
  await waitFor(() => s.calls().length === 1);
  const second = run('laravel-queue-worker.sh', [s.app], { env, home: s.home });
  await waitFor(() => s.calls().length === 2);
  assert.equal(s.locks().length, 2);
  const third = await run('laravel-queue-worker.sh', [s.app], { env, home: s.home });
  assert.equal(third.stdout, '');
  await Promise.all([first, second]);

  // Both workers have exited; their locks remain but point at dead PIDs.
  const again = await run('laravel-queue-worker.sh', [s.app], { env: { ...env, STUB_SLEEP: '0' }, home: s.home });
  assert.match(again.stdout, /worker slot 1 \(pid \d+\) is gone, starting a new one/);
  assert.match(again.stdout, /starting worker 1\/2/);
});

test('queue: options and drain mode', opts, async (t) => {
  const s = setup(t);
  const env = {
    ...s.env, MODE: 'drain', CONNECTION: 'database', QUEUE: 'high,default', TRIES: '5', TIMEOUT: '90', MEMORY: '256', SLEEP: '1',
  };
  const r = await run('laravel-queue-worker.sh', [s.app + '/'], { env, home: s.home });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(s.calls()[0],
    'artisan queue:work database --queue=high,default --tries=5 --timeout=90 --memory=256 --sleep=1 --stop-when-empty --no-interaction');
});

test('queue: invalid settings are rejected', opts, async (t) => {
  const s = setup(t);
  let r = await run('laravel-queue-worker.sh', [s.app], { env: { ...s.env, MODE: 'forever' }, home: s.home });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /MODE must be keepalive or drain/);
  r = await run('laravel-queue-worker.sh', [s.app], { env: { ...s.env, WORKERS: '0' }, home: s.home });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /WORKERS must be a positive number/);
});

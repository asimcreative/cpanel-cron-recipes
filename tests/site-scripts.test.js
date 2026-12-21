// Tests for wp-cron.sh, db-backup.sh, log-cleanup.sh, cache-warmer.sh and
// ssl-expiry-check.sh. Network tests use servers on 127.0.0.1 only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import tls from 'node:tls';
import path from 'node:path';
import zlib from 'node:zlib';
import { run, stub, tempDir, posix, skipWithoutBash, hasCommand, bash } from './helpers.js';

const opts = { skip: skipWithoutBash };

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

// wp-cron.sh -----------------------------------------------------------------

function wordpress(t, config = "define( 'DISABLE_WP_CRON', true );") {
  const dir = tempDir(t);
  const site = path.join(dir, 'public_html');
  fs.mkdirSync(site);
  fs.writeFileSync(path.join(site, 'wp-load.php'), '<?php\n');
  fs.writeFileSync(path.join(site, 'wp-config.php'), `<?php\n${config}\n`);
  const log = posix(path.join(dir, 'calls.log'));
  const wp = stub(path.join(dir, 'bin', 'wp'), `echo "wp $*" >> "${log}"\n[[ "$*" == *"site list"* ]] && printf 'https://a.example/\\nhttps://b.example/\\n'\nexit 0`);
  const php = stub(path.join(dir, 'bin', 'php'), `echo "php $* in $(basename "$PWD")" >> "${log}"`);
  const calls = () => fs.readFileSync(path.join(dir, 'calls.log'), 'utf8').trim().split('\n');
  return { dir, site: posix(site), wp, php, calls, env: { LOCK_DIR: posix(path.join(dir, 'locks')), WP_CLI: wp, PHP_BIN: php } };
}

test('wp-cron: --check reports DISABLE_WP_CRON', opts, async (t) => {
  const on = wordpress(t);
  let r = await run('wp-cron.sh', ['--check', on.site], { env: on.env, home: on.dir });
  assert.equal(r.code, 0);
  assert.match(r.stdout, /method: wp-cli/);
  assert.match(r.stdout, /DISABLE_WP_CRON: true/);

  const off = wordpress(t, "define( 'WP_DEBUG', false );");
  r = await run('wp-cron.sh', ['--check', off.site], { env: off.env, home: off.dir });
  assert.equal(r.code, 1);
  assert.match(r.stdout, /DISABLE_WP_CRON: not set/);
});

test('wp-cron: prefers WP-CLI and runs due events', opts, async (t) => {
  const s = wordpress(t);
  const r = await run('wp-cron.sh', [s.site], { env: s.env, home: s.dir });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(s.calls(), [`wp --path=${s.site} cron event run --due-now --quiet`]);
  assert.match(r.stdout, /wp-cron via wp-cli finished/);
});

test('wp-cron: MULTISITE=1 runs every site of the network', opts, async (t) => {
  const s = wordpress(t);
  const r = await run('wp-cron.sh', [s.site], { env: { ...s.env, MULTISITE: '1', QUIET: '1' }, home: s.dir });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout, '');
  assert.deepEqual(s.calls().slice(1), [
    `wp --path=${s.site} --url=https://a.example/ cron event run --due-now --quiet`,
    `wp --path=${s.site} --url=https://b.example/ cron event run --due-now --quiet`,
  ]);
});

test('wp-cron: MULTISITE=1 does not take PHP notices for site URLs', opts, async (t) => {
  const s = wordpress(t);
  const noisy = stub(path.join(s.dir, 'bin', 'wp-noisy'), [
    `echo "wp $*" >> "${posix(path.join(s.dir, 'calls.log'))}"`,
    'if [[ "$*" == *"site list"* ]]; then',
    '  echo "PHP Deprecated:  Optional parameter in plugin.php on line 3" >&2',
    "  printf '\\nWarning: something on stdout\\nhttps://a.example/\\n'",
    'fi',
  ].join('\n'));
  let r = await run('wp-cron.sh', [s.site], { env: { ...s.env, WP_CLI: noisy, MULTISITE: '1' }, home: s.dir });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(s.calls().slice(1), [`wp --path=${s.site} --url=https://a.example/ cron event run --due-now --quiet`]);
  assert.match(r.stderr, /PHP Deprecated/);

  const broken = stub(path.join(s.dir, 'bin', 'wp-broken'), 'echo "Error: This is not a multisite installation." >&2\nexit 1');
  r = await run('wp-cron.sh', [s.site], { env: { ...s.env, WP_CLI: broken, MULTISITE: '1' }, home: s.dir });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /not a multisite installation[\s\S]*could not list sites/);
});

test('wp-cron: METHOD=php runs wp-cron.php from the WordPress folder', opts, async (t) => {
  const s = wordpress(t);
  const r = await run('wp-cron.sh', [s.site], { env: { ...s.env, METHOD: 'php' }, home: s.dir });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(s.calls(), ['php -q wp-cron.php in public_html']);
});

test('wp-cron: HTTP mode calls wp-cron.php and reports server errors', opts, async (t) => {
  const s = wordpress(t);
  const hits = [];
  let status = 200;
  const server = http.createServer((req, res) => { hits.push(req.url); res.statusCode = status; res.end(); });
  const port = await listen(server);
  t.after(() => server.close());

  let r = await run('wp-cron.sh', [`http://127.0.0.1:${port}/`], { env: s.env, home: s.dir });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(hits, ['/wp-cron.php?doing_wp_cron']);

  status = 500;
  r = await run('wp-cron.sh', [`http://127.0.0.1:${port}`], { env: s.env, home: s.dir });
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /wp-cron via http failed/);
});

test('wp-cron: refuses a folder without WordPress', opts, async (t) => {
  const s = wordpress(t);
  const r = await run('wp-cron.sh', [posix(s.dir)], { env: s.env, home: s.dir });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /no WordPress/);
});

// db-backup.sh ---------------------------------------------------------------

function database(t) {
  const dir = tempDir(t);
  const cnf = path.join(dir, '.my.cnf');
  fs.writeFileSync(cnf, '[client]\nuser=example_user\npassword="secret"\n');
  const mysqldump = stub(path.join(dir, 'bin', 'mysqldump'), [
    'db="${@: -1}"',
    'if [[ "$db" == denied ]]; then echo "mysqldump: Got error: 1045: Access denied" >&2; exit 2; fi',
    'echo "-- MySQL dump of $db"',
    'echo "-- options: $*"',
    'echo "CREATE TABLE t (id int);"',
    '[[ "$db" == cut ]] && exit 0',
    'echo "-- Dump completed on 2026-12-16 02:30:00"',
  ].join('\n'));
  const backups = path.join(dir, 'backups');
  return {
    dir, backups, env: { MYSQL_CNF: posix(cnf), BACKUP_DIR: posix(backups), MYSQLDUMP: mysqldump },
    files: (db) => (fs.existsSync(path.join(backups, db)) ? fs.readdirSync(path.join(backups, db)).sort() : []),
  };
}

test('db-backup: writes a verified, compressed dump readable only by the owner', opts, async (t) => {
  const s = database(t);
  const r = await run('db-backup.sh', ['example_shop'], { env: s.env, home: s.dir });
  assert.equal(r.code, 0, r.stderr);
  const [file] = s.files('example_shop');
  assert.match(file, /^example_shop-\d{8}-\d{6}\.sql\.gz$/);
  const sql = zlib.gunzipSync(fs.readFileSync(path.join(s.backups, 'example_shop', file))).toString();
  assert.match(sql, /CREATE TABLE t/);
  assert.match(sql, /--defaults-extra-file=\S+\.my\.cnf --single-transaction --quick --routines --triggers --no-tablespaces/);
  assert.match(r.stdout, /all 1 database backup\(s\) done/);
});

test('db-backup: keeps the newest KEEP backups per database', opts, async (t) => {
  const s = database(t);
  const dir = path.join(s.backups, 'example_shop');
  fs.mkdirSync(dir, { recursive: true });
  for (const stamp of ['20261201-023000', '20261202-023000', '20261203-023000']) {
    fs.writeFileSync(path.join(dir, `example_shop-${stamp}.sql.gz`), zlib.gzipSync('old'));
  }
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'not a backup');
  const r = await run('db-backup.sh', ['example_shop'], { env: { ...s.env, KEEP: '2' }, home: s.dir });
  assert.equal(r.code, 0, r.stderr);
  const files = s.files('example_shop');
  assert.equal(files.length, 3);
  assert.ok(files.includes('example_shop-20261203-023000.sql.gz'));
  assert.ok(files.includes('notes.txt'));
  assert.match(r.stdout, /removed 2 old backup\(s\)/);
});

test('db-backup: KEEP_DAYS removes backups older than that', opts, async (t) => {
  const s = database(t);
  const dir = path.join(s.backups, 'example_shop');
  fs.mkdirSync(dir, { recursive: true });
  const old = path.join(dir, 'example_shop-20260101-023000.sql.gz');
  fs.writeFileSync(old, zlib.gzipSync('old'));
  const longAgo = new Date(Date.now() - 40 * 86_400_000);
  fs.utimesSync(old, longAgo, longAgo);
  const r = await run('db-backup.sh', ['example_shop'], { env: { ...s.env, KEEP: '10', KEEP_DAYS: '30' }, home: s.dir });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(fs.existsSync(old), false);
  assert.equal(s.files('example_shop').length, 1);
});

test('db-backup: failed and incomplete dumps are not kept and never rotate old backups away', opts, async (t) => {
  const s = database(t);
  const dir = path.join(s.backups, 'cut');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'cut-20261201-023000.sql.gz'), zlib.gzipSync('good old backup'));
  const r = await run('db-backup.sh', ['denied', 'cut', 'example_ok'], { env: { ...s.env, KEEP: '1' }, home: s.dir });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /denied: mysqldump failed: mysqldump: Got error: 1045: Access denied/);
  assert.match(r.stderr, /cut: the dump is incomplete/);
  assert.match(r.stderr, /2 of 3 database backup\(s\) failed/);
  assert.deepEqual(s.files('denied'), []);
  assert.deepEqual(s.files('cut'), ['cut-20261201-023000.sql.gz']);
  assert.equal(s.files('example_ok').length, 1);
});

test('db-backup: setup errors exit with 2', opts, async (t) => {
  const s = database(t);
  let r = await run('db-backup.sh', [], { env: s.env, home: s.dir });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /usage:/);
  r = await run('db-backup.sh', ['x'], { env: { ...s.env, MYSQL_CNF: posix(path.join(s.dir, 'missing.cnf')) }, home: s.dir });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /credentials file .* not found/);
  r = await run('db-backup.sh', ['x'], { env: { ...s.env, KEEP: '0' }, home: s.dir });
  assert.equal(r.code, 2);
});

test('db-backup: DATABASES lists databases without arguments', opts, async (t) => {
  const s = database(t);
  const r = await run('db-backup.sh', [], { env: { ...s.env, DATABASES: 'one two', QUIET: '1' }, home: s.dir });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout, '');
  assert.equal(s.files('one').length, 1);
  assert.equal(s.files('two').length, 1);
});

// log-cleanup.sh -------------------------------------------------------------

function logs(t) {
  const dir = tempDir(t);
  const root = path.join(dir, 'public_html');
  const old = new Date(Date.now() - 30 * 86_400_000);
  const make = (rel, content, aged = false) => {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
    if (aged) fs.utimesSync(file, old, old);
    return file;
  };
  const files = {
    oldLog: make('storage/logs/laravel-2026-11-01.log', 'old\n', true),
    rotated: make('logs/access.log.3', 'old\n', true),
    freshLog: make('storage/logs/laravel.log', 'fresh\n'),
    oldText: make('readme.txt', 'keep me\n', true),
    vendorLog: make('vendor/package/debug.log', 'vendor\n', true),
    errorLog: make('blog/error_log', Array.from({ length: 200_000 }, (_, i) => `PHP Warning ${i + 1}`).join('\n') + '\n'),
  };
  return { dir, root: posix(root), files };
}

test('log-cleanup: deletes old logs, keeps fresh logs, other files and vendor', opts, async (t) => {
  const s = logs(t);
  const r = await run('log-cleanup.sh', [s.root], { env: { DAYS: '14', MAX_SIZE_MB: '0' }, home: s.dir });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(fs.existsSync(s.files.oldLog), false);
  assert.equal(fs.existsSync(s.files.rotated), false);
  assert.equal(fs.existsSync(s.files.freshLog), true);
  assert.equal(fs.existsSync(s.files.oldText), true);
  assert.equal(fs.existsSync(s.files.vendorLog), true);
  assert.match(r.stdout, /deleted 2 file\(s\)/);
});

test('log-cleanup: shrinks a huge error_log to its last lines in place', opts, async (t) => {
  const s = logs(t);
  const before = fs.statSync(s.files.errorLog);
  assert.ok(before.size > 3 * 1024 * 1024);
  const r = await run('log-cleanup.sh', [s.root], { env: { MAX_SIZE_MB: '1', KEEP_LINES: '3' }, home: s.dir });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(fs.readFileSync(s.files.errorLog, 'utf8'), 'PHP Warning 199998\nPHP Warning 199999\nPHP Warning 200000\n');
  assert.match(r.stdout, /shrank 1 file\(s\)/);
});

test('log-cleanup: DRY_RUN=1 changes nothing', opts, async (t) => {
  const s = logs(t);
  const size = fs.statSync(s.files.errorLog).size;
  const r = await run('log-cleanup.sh', [s.root], { env: { DRY_RUN: '1', MAX_SIZE_MB: '1' }, home: s.dir });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /would delete .*laravel-2026-11-01\.log/);
  assert.match(r.stdout, /would shrink .*error_log/);
  assert.match(r.stdout, /dry run: deleted 2 file\(s\)/);
  assert.equal(fs.existsSync(s.files.oldLog), true);
  assert.equal(fs.statSync(s.files.errorLog).size, size);
});

test('log-cleanup: a missing folder is reported', opts, async (t) => {
  const s = logs(t);
  const r = await run('log-cleanup.sh', [posix(path.join(s.dir, 'nope'))], { home: s.dir });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /is not a folder/);
});

// cache-warmer.sh ------------------------------------------------------------

async function sitemapServer(t) {
  const hits = [];
  const server = http.createServer((req, res) => {
    const base = `http://127.0.0.1:${server.address().port}`;
    if (req.url === '/sitemap.xml') {
      res.end(`<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <sitemap><loc>${base}/pages.xml</loc></sitemap>\n  <sitemap><loc>${base}/posts.xml.gz</loc></sitemap>\n</sitemapindex>\n`);
    } else if (req.url === '/pages.xml') {
      res.end(`<urlset>\n  <url>\n    <loc>\n      ${base}/\n    </loc>\n  </url>\n  <url><loc>${base}/shop?page=2&amp;sort=price</loc></url>\n</urlset>`);
    } else if (req.url === '/posts.xml.gz') {
      res.end(zlib.gzipSync(`<urlset><url><loc><![CDATA[${base}/blog/hello]]></loc></url><url><loc>${base}/</loc></url></urlset>`));
    } else if (req.url === '/broken.xml') {
      res.end(`<urlset><url><loc>${base}/gone</loc></url><url><loc>${base}/</loc></url></urlset>`);
    } else if (req.url === '/not-a-sitemap.xml') {
      res.end('<html>hello</html>');
    } else {
      hits.push({ url: req.url, agent: req.headers['user-agent'] });
      res.statusCode = req.url === '/gone' ? 404 : 200;
      res.end('page');
    }
  });
  const port = await listen(server);
  t.after(() => server.close());
  return { base: `http://127.0.0.1:${port}`, hits };
}

test('cache-warmer: follows a sitemap index, gzip child sitemaps and CDATA, without duplicates', opts, async (t) => {
  const dir = tempDir(t);
  const s = await sitemapServer(t);
  const r = await run('cache-warmer.sh', [`${s.base}/sitemap.xml`], { env: { DELAY: '0' }, home: dir });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(s.hits.map((h) => h.url), ['/', '/shop?page=2&sort=price', '/blog/hello']);
  assert.equal(s.hits[0].agent, 'cpanel-cron-recipes cache-warmer');
  assert.match(r.stdout, /warmed 3 URL\(s\) in \d+s: 3 ok, 0 failed/);
});

test('cache-warmer: MAX_URLS, EXTRA_URLS and USER_AGENT', opts, async (t) => {
  const dir = tempDir(t);
  const s = await sitemapServer(t);
  const env = { DELAY: '0', MAX_URLS: '2', EXTRA_URLS: `${s.base}/contact`, USER_AGENT: 'Mozilla/5.0 warm-up' };
  const r = await run('cache-warmer.sh', [`${s.base}/sitemap.xml`], { env, home: dir });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(s.hits.map((h) => h.url), ['/contact', '/']);
  assert.equal(s.hits[0].agent, 'Mozilla/5.0 warm-up');
});

test('cache-warmer: failed pages make the job fail', opts, async (t) => {
  const dir = tempDir(t);
  const s = await sitemapServer(t);
  const r = await run('cache-warmer.sh', [`${s.base}/broken.xml`], { env: { DELAY: '0', QUIET: '1' }, home: dir });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /FAIL .*\/gone \(HTTP 404\)/);
  assert.match(r.stderr, /1 ok, 1 failed/);
});

test('cache-warmer: a page that is not a sitemap is an error', opts, async (t) => {
  const dir = tempDir(t);
  const s = await sitemapServer(t);
  const r = await run('cache-warmer.sh', [`${s.base}/not-a-sitemap.xml`], { home: dir });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /is not a sitemap/);
});

// ssl-expiry-check.sh --------------------------------------------------------

test('ssl-expiry-check: date and target helpers', opts, () => {
  const r = bash([
    'source scripts/ssl-expiry-check.sh',
    'now=$(date -u -d "2026-12-16 00:00:00" +%s)',
    'days_until "Jan  1 00:00:00 2027 GMT" "$now"',
    'days_until "Dec 16 23:59:59 2026 GMT" "$now"',
    'days_until "Dec 15 12:00:00 2026 GMT" "$now"',
    'parse_target example.com',
    'parse_target https://Shop.Example.com:8443/path',
    'parse_target mail.example.com:993',
  ].join('\n'));
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split('\n'), ['16', '0', '-1', 'example.com 443', 'shop.example.com 8443', 'mail.example.com 993']);
});

const canMakeCerts = hasCommand('openssl');

function makeCertificate(dir, days) {
  // MSYS_NO_PATHCONV stops Git for Windows from rewriting "/CN=localhost".
  const r = bash(`MSYS_NO_PATHCONV=1 openssl req -x509 -newkey rsa:2048 -nodes -keyout "${posix(dir)}/key.pem" -out "${posix(dir)}/cert.pem" -days ${days} -subj "/CN=localhost" 2>&1`);
  assert.equal(r.status, 0, r.stdout);
  return { key: fs.readFileSync(path.join(dir, 'key.pem')), cert: fs.readFileSync(path.join(dir, 'cert.pem')) };
}

test('ssl-expiry-check: warns about a certificate close to expiry and stays quiet otherwise', { skip: skipWithoutBash || (!canMakeCerts && 'openssl is not available') }, async (t) => {
  const dir = tempDir(t);
  const server = tls.createServer(makeCertificate(dir, 5), (socket) => socket.end());
  const port = await listen(server);
  t.after(() => server.close());

  let r = await run('ssl-expiry-check.sh', [`localhost:${port}`], { home: dir });
  assert.equal(r.code, 1);
  assert.match(r.stdout, /1 of 1 need attention \(warning at 14 days\)/);
  assert.match(r.stdout, new RegExp(`WARNING  localhost:${port}  expires in [45] day\\(s\\)`));

  r = await run('ssl-expiry-check.sh', [`localhost:${port}`], { env: { WARN_DAYS: '2' }, home: dir });
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.equal(r.stdout, '', 'nothing printed means no cron email');

  const list = path.join(dir, 'domains.txt');
  fs.writeFileSync(list, `# client sites\nlocalhost:${port}   # staging\n\n`);
  r = await run('ssl-expiry-check.sh', [], { env: { WARN_DAYS: '2', VERBOSE: '1', DOMAINS_FILE: posix(list) }, home: dir });
  assert.equal(r.code, 0);
  assert.match(r.stdout, new RegExp(`OK       localhost:${port}  [45] day\\(s\\) left`));
});

test('ssl-expiry-check: a port without TLS is an error', opts, async (t) => {
  const dir = tempDir(t);
  const server = net.createServer((socket) => socket.end('220 not tls\r\n'));
  const port = await listen(server);
  t.after(() => server.close());
  const r = await run('ssl-expiry-check.sh', [`127.0.0.1:${port}`], { home: dir });
  assert.equal(r.code, 1);
  assert.match(r.stdout, new RegExp(`ERROR    127\\.0\\.0\\.1:${port}  could not read a certificate`));
});

test('ssl-expiry-check: usage error without hosts', opts, async (t) => {
  const r = await run('ssl-expiry-check.sh', [], { home: tempDir(t) });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /usage:/);
});

test('no script ends a pipeline in grep -q (SIGPIPE under pipefail)', () => {
  // With `set -o pipefail`, `producer | grep -q x` can fail although x was
  // found: grep exits on the first match and the producer dies of SIGPIPE.
  const dir = path.join(import.meta.dirname, '..', 'scripts');
  for (const file of fs.readdirSync(dir)) {
    const lines = fs.readFileSync(path.join(dir, file), 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (/^\s*#/.test(line)) return;
      assert.doesNotMatch(line, /\|\s*grep\s+(-\w*q|--quiet)/, `${file}:${i + 1}: ${line.trim()}`);
    });
  }
});

test('every script passes bash -n', opts, () => {
  for (const file of fs.readdirSync(path.join(import.meta.dirname, '..', 'scripts'))) {
    const r = bash(`bash -n "scripts/${file}"`);
    assert.equal(r.status, 0, `${file}: ${r.stderr}`);
  }
});

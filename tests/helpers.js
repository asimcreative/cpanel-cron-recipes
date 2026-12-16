// Helpers for running the shell scripts under test with stub binaries in a
// throwaway folder. Nothing here touches the real home folder or network.

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASH = process.env.BASH_BIN || 'bash';

// Git for Windows' bash understands C:/x/y paths; convert backslashes.
export const posix = (p) => p.replace(/\\/g, '/');

function probeBash() {
  const result = spawnSync(BASH, ['-c', 'echo "$BASH_VERSINFO" && uname -s'], { encoding: 'utf8' });
  if (result.status !== 0) return null;
  const [major, system] = result.stdout.trim().split('\n');
  // WSL's bash.exe cannot see Windows temp paths the same way: skip it.
  if (process.platform === 'win32' && /linux/i.test(system)) return null;
  return Number(major) >= 4 ? major : null;
}

export const bashAvailable = probeBash() !== null;
export const skipWithoutBash = bashAvailable ? false : 'bash 4+ is not available';

export function hasCommand(name) {
  if (!bashAvailable) return false;
  return spawnSync(BASH, ['-c', `command -v ${name}`], { encoding: 'utf8' }).status === 0;
}

export function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cron-recipes-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Write an executable bash stub. */
export function stub(file, body) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
  return posix(file);
}

/** Run scripts/<name> with bash. Resolves { code, stdout, stderr }. */
export function run(script, args = [], { env = {}, home, input = '' } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(BASH, [posix(path.join(ROOT, 'scripts', script)), ...args], {
      env: { ...process.env, HOME: home ? posix(home) : process.env.HOME, ...env },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(input);
  });
}

/** Run a bash snippet (after sourcing a script, for its functions). */
export function bash(snippet, { env = {} } = {}) {
  return spawnSync(BASH, ['-c', snippet], { encoding: 'utf8', cwd: ROOT, env: { ...process.env, ...env } });
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function waitFor(check, { timeout = 10_000, every = 50 } = {}) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (check()) return true;
    await sleep(every);
  }
  throw new Error('timed out waiting for condition');
}

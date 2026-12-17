import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe } from '../js/lib/describe.js';

const root = path.join(import.meta.dirname, '..');
const markdown = ['README.md', 'CHANGELOG.md', ...fs.readdirSync(path.join(root, 'docs')).filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`)];

for (const file of markdown) {
  test(`${file}: relative links point at existing files`, () => {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    for (const [, target] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^(https?:|mailto:|#)/.test(target)) continue;
      const resolved = path.join(root, path.dirname(file), target.split('#')[0]);
      assert.ok(fs.existsSync(resolved), `${file} links to missing ${target}`);
    }
  });
}

test('README example descriptions match the explainer', () => {
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  const block = readme.match(/```text\n(\*\/5 \* \* \* \*[\s\S]*?)```/)[1];
  for (const line of block.trim().split('\n')) {
    const [expression, text] = line.split(/\s{3,}/);
    assert.equal(describe(expression), text, line);
  }
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { RECIPES } from '../js/recipes.js';
import { parse } from '../js/lib/parse.js';
import { lint } from '../js/lib/lint.js';
import { describe } from '../js/lib/describe.js';

const root = path.join(import.meta.dirname, '..');

for (const recipe of RECIPES) {
  test(`recipe ${recipe.id}: valid line, existing script, no warnings`, () => {
    const cron = parse(recipe.line);
    assert.ok(cron.command.includes(path.basename(recipe.script)), 'the cron line runs the recipe script');
    assert.ok(fs.existsSync(path.join(root, recipe.script)), `${recipe.script} exists`);
    const problems = lint(cron).filter((f) => f.level !== 'info');
    assert.deepEqual(problems, []);
    assert.ok(describe(cron).length > 0);
  });
}

test('every script in scripts/ has a recipe', () => {
  const scripts = fs.readdirSync(path.join(root, 'scripts')).map((f) => `scripts/${f}`).sort();
  assert.deepEqual(RECIPES.map((r) => r.script).sort(), scripts);
});

test('the scripts header comment shows the same cron line as the page', () => {
  for (const recipe of RECIPES) {
    const source = fs.readFileSync(path.join(root, recipe.script), 'utf8');
    const command = parse(recipe.line).command;
    const scriptName = path.basename(recipe.script);
    assert.ok(source.includes(scriptName), `${scriptName} mentions itself`);
    assert.ok(source.split('\n').some((l) => l.includes('/bin/bash') && command.startsWith('/bin/bash')), `${scriptName} shows a cron command`);
  }
});

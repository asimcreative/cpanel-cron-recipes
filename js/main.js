// Page wiring for the cron explainer. All logic lives in js/lib.

import { tryParse } from './lib/parse.js';
import { nextRuns } from './lib/schedule.js';
import { describe, explainFields } from './lib/describe.js';
import { lint } from './lib/lint.js';
import { RECIPES, REPO } from './recipes.js';

const $ = (id) => document.getElementById(id);
const input = $('expression');
const resultText = $('result-text');
const errorText = $('error-text');
const fieldsList = $('fields');
const runsList = $('runs');
const runsNote = $('runs-note');
const findingsList = $('findings');
const utcBox = $('utc');
const hour12Box = $('hour12');

const RUN_COUNT = 8;
const FIELD_LABELS = ['Minute', 'Hour', 'Day', 'Month', 'Weekday'];
const FIELD_KEYS = ['minute', 'hour', 'dayOfMonth', 'month', 'dayOfWeek'];

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else node.setAttribute(key, value);
  }
  for (const child of children) node.append(child);
  return node;
}

function relative(date, now) {
  const minutes = Math.max(1, Math.ceil((date - now) / 60000));
  if (minutes < 60) return `in ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `in ${hours} h`;
  const days = Math.round(hours / 24);
  if (days < 60) return `in ${days} days`;
  const months = Math.round(days / 30.4);
  if (months < 24) return `in ${months} months`;
  return `in ${Math.round(days / 365)} years`;
}

function formatRun(date, utc, hour12) {
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12,
    timeZone: utc ? 'UTC' : undefined,
  }).format(date);
}

function zoneName(utc) {
  if (utc) return 'UTC';
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'your local time';
  } catch {
    return 'your local time';
  }
}

function renderFields(cron, errorField) {
  fieldsList.replaceChildren();
  const tokens = input.value.trim().split(/\s+/);
  const explained = cron && !cron.reboot ? explainFields(cron) : null;
  FIELD_KEYS.forEach((key, i) => {
    let value = '';
    let meaning = '';
    if (explained) {
      value = explained[i].text;
      meaning = explained[i].meaning;
    } else if (!input.value.trim().startsWith('@')) {
      value = tokens[i] ?? '';
      meaning = errorField === key ? 'invalid' : '';
    }
    const item = el('li', {},
      el('span', { class: 'field-label', text: FIELD_LABELS[i] }),
      el('span', { class: 'field-value', text: value || '–' }),
      el('span', { class: 'field-meaning', text: meaning }));
    if (errorField === key) item.dataset.error = 'true';
    fieldsList.append(item);
  });
  fieldsList.hidden = Boolean(cron && cron.reboot);
}

function renderRuns(cron) {
  runsList.replaceChildren();
  runsNote.textContent = '';
  if (!cron) return;
  if (cron.reboot) {
    runsNote.textContent = '@reboot has no clock time: it runs when the cron service starts.';
    return;
  }
  const utc = utcBox.checked;
  const now = new Date();
  const runs = nextRuns(cron, { from: now, count: RUN_COUNT, utc });
  if (runs.length === 0) {
    runsNote.textContent = 'This schedule never runs.';
    return;
  }
  for (const run of runs) {
    runsList.append(el('li', {},
      el('time', { datetime: run.toISOString(), text: formatRun(run, utc, hour12Box.checked) }),
      el('span', { class: 'relative', text: relative(run, now) })));
  }
  runsNote.textContent = `Times in ${zoneName(utc)}. cron uses the server's time zone; ask your host or run "date" in cPanel's Terminal.`;
}

function renderFindings(cron) {
  findingsList.replaceChildren();
  if (!cron) return;
  const findings = lint(cron);
  if (findings.length === 0) {
    findingsList.append(el('li', { 'data-level': 'ok' },
      el('strong', { text: 'Looks good' }), 'No common crontab mistakes found.'));
    return;
  }
  for (const f of findings) {
    findingsList.append(el('li', { 'data-level': f.level },
      el('strong', { text: f.level === 'info' ? 'Note' : f.level }), f.message));
  }
}

function update({ pushHash = true } = {}) {
  const value = input.value;
  const result = tryParse(value);

  if (result.ok) {
    const cron = result.cron;
    input.removeAttribute('aria-invalid');
    errorText.hidden = true;
    resultText.hidden = false;
    resultText.replaceChildren(describe(cron, { hour12: hour12Box.checked }));
    if (cron.command) resultText.append(el('span', { class: 'command', text: `runs: ${cron.command}` }));
    renderFields(cron, null);
    renderRuns(cron);
    renderFindings(cron);
  } else {
    input.setAttribute('aria-invalid', 'true');
    resultText.hidden = true;
    errorText.hidden = false;
    errorText.textContent = result.error;
    renderFields(null, result.field);
    renderRuns(null);
    renderFindings(null);
  }

  for (const button of document.querySelectorAll('[data-preset]')) {
    button.setAttribute('aria-pressed', String(button.dataset.preset === value.trim()));
  }
  if (pushHash) {
    const hash = `#e=${encodeURIComponent(value.trim())}`;
    history.replaceState(null, '', value.trim() ? hash : location.pathname);
  }
}

function toast(message) {
  const node = el('div', { class: 'toast', role: 'status', text: message });
  document.body.append(node);
  setTimeout(() => node.remove(), 1800);
}

async function copy(text, message) {
  try {
    await navigator.clipboard.writeText(text);
    toast(message);
  } catch {
    toast('Copy failed: select the text and copy it by hand');
  }
}

function renderRecipes() {
  const template = $('recipe-template');
  const list = $('recipe-list');
  for (const recipe of RECIPES) {
    const card = template.content.firstElementChild.cloneNode(true);
    card.id = `recipe-${recipe.id}`;
    card.querySelector('.recipe-title').textContent = recipe.title;
    card.querySelector('.recipe-text').textContent = recipe.text;
    const parsed = tryParse(recipe.line);
    card.querySelector('.recipe-when').textContent = parsed.ok ? describe(parsed.cron) : '';
    card.querySelector('.recipe-line code').textContent = recipe.line;
    card.querySelector('[data-action="explain"]').addEventListener('click', () => {
      input.value = recipe.line;
      update();
      document.getElementById('explainer').scrollIntoView();
      input.focus();
    });
    card.querySelector('[data-action="copy"]').addEventListener('click', () => copy(recipe.line, 'Cron line copied'));
    const source = card.querySelector('[data-action="source"]');
    source.href = `${REPO}/blob/main/${recipe.script}`;
    list.append(card);
  }
}

function setupTheme() {
  const toggle = $('theme-toggle');
  const sync = () => {
    const theme = document.documentElement.dataset.theme;
    toggle.setAttribute('aria-label', theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
  };
  toggle.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('ccr-theme', next); } catch { /* private mode */ }
    sync();
  });
  sync();
}

function readHash() {
  const match = location.hash.match(/^#e=(.*)$/);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

function init() {
  setupTheme();
  renderRecipes();

  const fromHash = readHash();
  if (fromHash) input.value = fromHash;
  try {
    hour12Box.checked = localStorage.getItem('ccr-hour12') === '1';
    utcBox.checked = localStorage.getItem('ccr-utc') === '1';
  } catch { /* storage blocked */ }

  input.addEventListener('input', () => update());
  for (const box of [utcBox, hour12Box]) {
    box.addEventListener('change', () => {
      try {
        localStorage.setItem('ccr-utc', utcBox.checked ? '1' : '0');
        localStorage.setItem('ccr-hour12', hour12Box.checked ? '1' : '0');
      } catch { /* storage blocked */ }
      update({ pushHash: false });
    });
  }
  for (const button of document.querySelectorAll('[data-preset]')) {
    button.addEventListener('click', () => {
      input.value = button.dataset.preset;
      update();
      input.focus();
    });
  }
  $('copy-link').addEventListener('click', () => {
    update();
    copy(location.href, 'Link copied');
  });
  window.addEventListener('hashchange', () => {
    const value = readHash();
    if (value !== null && value !== input.value) {
      input.value = value;
      update({ pushHash: false });
    }
  });

  update({ pushHash: Boolean(fromHash) });
  // Keep "in N min" fresh when the page stays open.
  setInterval(() => update({ pushHash: false }), 60_000);
}

init();

const DEFAULTS = [
  { id: 'd1', name: 'Email', emoji: '📧', bg: '', always: false, scope: 'page', mode: 'replace' },
  { id: 'd2', name: 'Calendar', emoji: '📅', bg: '', always: false, scope: 'page', mode: 'replace' },
  { id: 'd3', name: 'Work', emoji: '💼', bg: '', always: false, scope: 'page', mode: 'replace' },
  { id: 'd4', name: 'Research', emoji: '🔎', bg: '', always: false, scope: 'page', mode: 'replace' }
];
const HEX = /^#[0-9a-f]{6}$/i;
const SCOPES = ['page', 'site', 'domain'];
const MODES = ['replace', 'prefix', 'suffix'];
const listEl = document.getElementById('list');
const rulesEl = document.getElementById('rules');
const excludedEl = document.getElementById('excluded');
const statusEl = document.getElementById('status');
let favs = [];

const seg = Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
function firstGrapheme(s) {
  s = String(s || '').trim();
  if (!s) return '';
  if (seg) for (const x of seg.segment(s)) return x.segment;
  return Array.from(s)[0];
}

const save = () => chrome.storage.sync.set({ favorites: favs });
const say = (t) => { statusEl.textContent = t; };

function mk(tag, props = {}) {
  const e = document.createElement(tag);
  Object.assign(e, props);
  return e;
}

// ---------- favorites ----------
const REMEMBER = [
  ['off', 'One-off rename'],
  ['page', 'Always: this page'],
  ['site', 'Always: whole site'],
  ['domain', 'Always: whole domain']
];

function render() {
  listEl.replaceChildren();
  if (!favs.length) listEl.append(mk('p', { className: 'empty', textContent: 'No favorites yet.' }));
  favs.forEach((f, i) => {
    const dot = mk('span', { className: 'dot', title: f.bg ? 'Icon background ' + f.bg : 'No icon background' });
    if (f.bg && HEX.test(f.bg)) dot.style.background = f.bg;
    const emoji = mk('input', { className: 'e', type: 'text', value: f.emoji || '', placeholder: '🙂' });
    const name = mk('input', { className: 'n', type: 'text', value: f.name });
    emoji.addEventListener('change', () => { f.emoji = firstGrapheme(emoji.value); emoji.value = f.emoji; save(); });
    name.addEventListener('change', () => { f.name = name.value.trim() || f.name; name.value = f.name; save(); });
    const remember = mk('select', { className: 'rem', title: 'What happens when this favorite is applied from the right-click menu' });
    REMEMBER.forEach(([v, label]) => remember.append(mk('option', { value: v, textContent: label })));
    remember.value = f.always ? (SCOPES.includes(f.scope) ? f.scope : 'page') : 'off';
    remember.addEventListener('change', () => {
      f.always = remember.value !== 'off';
      if (f.always) f.scope = remember.value;
      save();
    });
    const up = mk('button', { textContent: '↑', title: 'Move up', disabled: i === 0 });
    const down = mk('button', { textContent: '↓', title: 'Move down', disabled: i === favs.length - 1 });
    const del = mk('button', { textContent: '✕', title: 'Delete' });
    up.onclick = () => { [favs[i - 1], favs[i]] = [favs[i], favs[i - 1]]; save(); render(); };
    down.onclick = () => { [favs[i + 1], favs[i]] = [favs[i], favs[i + 1]]; save(); render(); };
    del.onclick = () => { favs.splice(i, 1); save(); render(); };
    const row = mk('div', { className: 'row' });
    row.append(dot, emoji, name, remember, up, down, del);
    listEl.append(row);
  });
}

function add() {
  const nameIn = document.getElementById('newName');
  const emojiIn = document.getElementById('newEmoji');
  const name = nameIn.value.trim();
  if (!name) { nameIn.focus(); return; }
  favs.push({ id: crypto.randomUUID(), name, emoji: firstGrapheme(emojiIn.value), bg: '', always: false, scope: 'page', mode: 'replace' });
  nameIn.value = ''; emojiIn.value = '';
  save(); render(); nameIn.focus();
}

document.getElementById('addBtn').onclick = add;
document.getElementById('newName').addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });
document.getElementById('defaults').onclick = () => { favs = DEFAULTS.map((d) => ({ ...d })); save(); render(); say('Defaults restored.'); };

// ---------- export / import ----------
document.getElementById('export').onclick = () => {
  const data = {
    app: 'tab-rename',
    version: 2,
    favorites: favs.map(({ name, emoji, bg, always, scope, mode, matchQuery, matchAnchor }) => ({
      name, emoji: emoji || '', bg: bg || '', always: !!always, scope: scope || 'page', mode: mode || 'replace',
      matchQuery: !!matchQuery, matchAnchor: !!matchAnchor
    }))
  };
  const a = mk('a', {
    href: URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })),
    download: 'tab-rename-favorites.json'
  });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  say(`Exported ${favs.length} favorite${favs.length === 1 ? '' : 's'}.`);
};

const fileIn = document.getElementById('importFile');
document.getElementById('importBtn').onclick = () => fileIn.click();
fileIn.addEventListener('change', async () => {
  const file = fileIn.files[0];
  fileIn.value = '';
  if (!file) return;
  try {
    const obj = JSON.parse(await file.text());
    const incoming = Array.isArray(obj) ? obj : obj.favorites;
    if (!Array.isArray(incoming)) throw new Error('no favorites list');
    let added = 0, skipped = 0;
    for (const raw of incoming) {
      const name = String((raw && raw.name) || '').trim().slice(0, 80);
      if (!name) { skipped++; continue; }
      if (favs.some((f) => f.name === name)) { skipped++; continue; } // same name = already have it
      favs.push({
        id: crypto.randomUUID(),
        name,
        emoji: firstGrapheme(raw.emoji),
        bg: HEX.test(raw.bg) ? raw.bg : '',
        always: raw.always === true,
        scope: SCOPES.includes(raw.scope) ? raw.scope : 'page',
        mode: MODES.includes(raw.mode) ? raw.mode : 'replace',
        matchQuery: raw.matchQuery === true,
        matchAnchor: raw.matchAnchor === true
      });
      added++;
    }
    await save();
    render();
    say(`Imported ${added} new favorite${added === 1 ? '' : 's'}` + (skipped ? `, skipped ${skipped} (duplicate or invalid).` : '.'));
  } catch {
    say('That file isn’t a valid Tab Rename export.');
  }
});

// ---------- always-renamed pages and sites ----------
const MODE_NOTE = { prefix: ' (before page title)', suffix: ' (after page title)' };
async function renderRules() {
  const { rules = {} } = await chrome.storage.local.get('rules');
  rulesEl.replaceChildren();
  const keys = Object.keys(rules).sort((a, b) => Number(a.startsWith('site:')) - Number(b.startsWith('site:')) || a.localeCompare(b));
  if (!keys.length) rulesEl.append(mk('p', { className: 'empty', textContent: 'None yet.' }));
  keys.forEach((k) => {
    const r = rules[k];
    const isSite = k.startsWith('site:');
    const del = mk('button', { textContent: '✕', title: 'Stop renaming' });
    del.onclick = async () => {
      const cur = (await chrome.storage.local.get('rules')).rules || {};
      delete cur[k];
      await chrome.storage.local.set({ rules: cur });
    };
    const row = mk('div', { className: 'rule' });
    row.append(
      mk('span', { className: 't', textContent: `${r.emoji || ''} ${r.title || '(icon only)'}${MODE_NOTE[r.mode] || ''}`.trim() }),
      mk('span', { className: 'u', textContent: isSite ? `🌐 ${k.slice(5)} and its subpages / subdomains` : k, title: k }),
      del
    );
    rulesEl.append(row);
  });
}

// ---------- never-touch sites ----------
function normHost(s) {
  s = String(s || '').trim().toLowerCase().replace(/^\*\./, '');
  if (!s) return '';
  try { return new URL(s.includes('://') ? s : 'https://' + s).hostname; } catch { return ''; }
}
async function loadExcluded() {
  return (await chrome.storage.sync.get('excludedSites')).excludedSites || [];
}
async function renderExcluded() {
  const list = await loadExcluded();
  excludedEl.replaceChildren();
  if (!list.length) excludedEl.append(mk('p', { className: 'empty', textContent: 'None. Tab Rename can act on every site.' }));
  list.forEach((host) => {
    const del = mk('button', { textContent: '✕', title: 'Allow this site again' });
    del.onclick = async () => chrome.storage.sync.set({ excludedSites: (await loadExcluded()).filter((x) => x !== host) });
    const row = mk('div', { className: 'rule' });
    row.append(mk('span', { className: 't', textContent: host }), mk('span', { className: 'u', textContent: 'and its subdomains' }), del);
    excludedEl.append(row);
  });
}
async function addExcluded() {
  const input = document.getElementById('newSite');
  const host = normHost(input.value);
  if (!host) { input.focus(); return; }
  const list = await loadExcluded();
  if (!list.includes(host)) await chrome.storage.sync.set({ excludedSites: [...list, host] });
  input.value = '';
}
document.getElementById('addSite').onclick = addExcluded;
document.getElementById('newSite').addEventListener('keydown', (e) => { if (e.key === 'Enter') addExcluded(); });

// ---------- keyboard shortcuts ----------
const SHORTCUT_LABELS = { _execute_action: 'Search and switch tabs', 'rename-tab': 'Rename the current tab' };
chrome.commands.getAll().then((cmds) => {
  const box = document.getElementById('shortcuts');
  cmds.forEach((c) => {
    const row = mk('div', { className: 'sc' });
    row.append(
      mk('span', { textContent: SHORTCUT_LABELS[c.name] || c.description || c.name }),
      c.shortcut ? mk('kbd', { textContent: c.shortcut }) : mk('span', { className: 'none', textContent: 'Not set' })
    );
    box.append(row);
  });
});
document.getElementById('shortcutsBtn').onclick = () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });

chrome.storage.sync.get('favorites').then((r) => { favs = r.favorites || []; render(); });
renderRules();
renderExcluded();
chrome.storage.onChanged.addListener((c, area) => {
  if (area === 'sync' && c.favorites) { favs = c.favorites.newValue || []; render(); }
  if (area === 'sync' && c.excludedSites) renderExcluded();
  if (area === 'local' && c.rules) renderRules();
});

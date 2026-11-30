// Switcher popup: search open tabs first; bookmarks & history appear below a divider.
// Enter switches to a tab (or opens a bookmark/history page); the trash icon closes an open tab.
const listEl = document.getElementById('list');
const q = document.getElementById('q');
const countEl = document.getElementById('count');

const MAX_BOOKMARKS = 5;
const MAX_HISTORY = 8;

let all = [];      // open tabs: [{ kind:'tab', t, r }] most-recently-used first (current tab last)
let tabHits = [];  // open tabs matching the search
let extras = [];   // bookmark / history results (only while searching)
let shown = [];    // tabHits + extras, in display order
let sel = 0;
let currentId = null;
let currentWin = null;
let extraToken = 0;
let extraTimer = null;

const TRASH = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg>';

async function load() {
  const [tabs, cur, { mru = [] }] = await Promise.all([
    chrome.tabs.query({}),
    chrome.tabs.query({ active: true, currentWindow: true }),
    chrome.storage.session.get('mru')
  ]);
  currentId = cur[0] ? cur[0].id : null;
  currentWin = cur[0] ? cur[0].windowId : null;
  const pos = new Map(mru.map((id, i) => [id, i]));
  all = tabs
    .map((t) => ({ kind: 'tab', t, r: t.id === currentId ? 1e9 : pos.has(t.id) ? pos.get(t.id) : 1e6 + t.windowId * 1000 + t.index }))
    .sort((a, b) => a.r - b.r);
  render();
}

function filterTabs() {
  const words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return all.slice();
  const out = [];
  for (const item of all) {
    const title = (item.t.title || '').toLowerCase();
    const url = (item.t.url || '').toLowerCase();
    if (!words.every((w) => (title + ' ' + url).includes(w))) continue;
    const w0 = words[0];
    const score = title.startsWith(w0) ? 0
      : title.split(/[\s\-–—|:/._]+/).some((p) => p.startsWith(w0)) ? 1
      : title.includes(w0) ? 2 : 3;
    out.push({ ...item, score });
  }
  return out.sort((a, b) => a.score - b.score || a.r - b.r);
}

// ---------- bookmarks & history ----------
const norm = (u) => (u || '').replace(/#.*$/, '').replace(/\/+$/, '');
const openable = (u) => /^(https?|file|ftp):/i.test(u || '');

async function loadExtras() {
  const text = q.value.trim();
  const token = ++extraToken;
  if (!text) { extras = []; render(); return; }
  const [bm, hist] = await Promise.all([
    chrome.bookmarks.search(text).catch(() => []),
    chrome.history.search({ text, maxResults: 40, startTime: 0 }).catch(() => [])
  ]);
  if (token !== extraToken) return; // a newer search replaced this one
  const seen = new Set(all.map((i) => norm(i.t.url))); // anything already open is shown above
  const out = [];
  let nb = 0;
  for (const b of bm) {
    if (!b.url || !openable(b.url) || seen.has(norm(b.url))) continue;
    seen.add(norm(b.url));
    out.push({ kind: 'bookmark', title: b.title, url: b.url });
    if (++nb >= MAX_BOOKMARKS) break;
  }
  let nh = 0;
  for (const h of hist) {
    if (!h.url || !openable(h.url) || seen.has(norm(h.url))) continue;
    seen.add(norm(h.url));
    out.push({ kind: 'history', title: h.title, url: h.url });
    if (++nh >= MAX_HISTORY) break;
  }
  extras = out;
  render();
}

// ---------- rendering ----------
function subline(url) {
  try {
    const u = new URL(url);
    return u.host + (u.pathname !== '/' ? u.pathname : '');
  } catch { return url || ''; }
}

function el(tag, props = {}) {
  return Object.assign(document.createElement(tag), props);
}

function favicon(item) {
  const glyph = (g) => el('span', { className: 'fav fallback', textContent: g });
  if (item.kind === 'bookmark') return glyph('⭐');
  if (item.kind === 'history') return glyph('🕘');
  const t = item.t;
  if (!t.favIconUrl || t.favIconUrl.startsWith('chrome://')) return glyph('🌐');
  const img = el('img', { className: 'fav', src: t.favIconUrl, alt: '' });
  img.addEventListener('error', () => img.replaceWith(glyph('🌐')));
  return img;
}

function render() {
  tabHits = filterTabs();
  shown = [...tabHits, ...extras];
  if (sel >= shown.length) sel = shown.length - 1;
  if (sel < 0) sel = 0;
  const searching = !!q.value.trim();

  listEl.replaceChildren();
  if (!shown.length) listEl.append(el('div', { className: 'empty', textContent: 'No matches' }));
  if (searching && !tabHits.length && extras.length) listEl.append(el('div', { className: 'empty', textContent: 'No open tab matches' }));

  shown.forEach((item, i) => {
    if (i === tabHits.length && extras.length) listEl.append(el('div', { className: 'sep', textContent: 'Bookmarks & history' }));
    const isTab = item.kind === 'tab';
    const title = isTab ? item.t.title : item.title;
    const url = isTab ? item.t.url : item.url;

    const txt = el('div', { className: 'txt' });
    txt.append(el('div', { className: 'ti', textContent: title || url || 'Untitled', title: title || '' }),
      el('div', { className: 'su', textContent: subline(url) }));
    const row = el('div', { className: 'row' + (i === sel ? ' sel' : '') });
    row.setAttribute('role', 'option');
    row.append(favicon(item), txt);

    if (isTab) {
      if (item.t.id === currentId) row.append(el('span', { className: 'tag', textContent: 'current' }));
      else if (item.t.windowId !== currentWin) row.append(el('span', { className: 'tag', textContent: 'other window' }));
      const close = el('button', { className: 'close', title: 'Close this tab', tabIndex: -1, innerHTML: TRASH });
      close.setAttribute('aria-label', 'Close tab');
      close.addEventListener('mousedown', (e) => e.preventDefault()); // keep focus in the search box
      close.addEventListener('click', (e) => {
        e.stopPropagation();
        chrome.tabs.remove(item.t.id).catch(() => {});
        all = all.filter((x) => x.t.id !== item.t.id);
        render();
        q.focus();
      });
      row.append(close);
    } else {
      row.append(el('span', { className: 'tag', textContent: item.kind }));
    }

    row.addEventListener('mousemove', () => { if (sel !== i) setSel(i, false); });
    row.addEventListener('click', () => activate(i));
    listEl.append(row);
  });

  const n = tabHits.length;
  countEl.textContent = searching
    ? `${n} open tab${n === 1 ? '' : 's'}` + (extras.length ? ` · ${extras.length} more` : '')
    : `${all.length} open tab${all.length === 1 ? '' : 's'}`;
}

function setSel(i, scroll = true) {
  const rows = listEl.querySelectorAll('.row');
  if (!rows.length) return;
  sel = (i + rows.length) % rows.length;
  rows.forEach((r, n) => r.classList.toggle('sel', n === sel));
  if (scroll) rows[sel].scrollIntoView({ block: 'nearest' });
}

async function activate(i) {
  const item = shown[i];
  if (!item) return;
  if (item.kind === 'tab') {
    await chrome.tabs.update(item.t.id, { active: true });
    await chrome.windows.update(item.t.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url: item.url });
  }
  window.close();
}

q.addEventListener('input', () => {
  sel = 0;
  extras = [];
  extraToken++;
  render();
  clearTimeout(extraTimer);
  extraTimer = setTimeout(loadExtras, 120);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') { e.preventDefault(); setSel(sel + 1); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); setSel(sel - 1); }
  else if (e.key === 'Enter') { e.preventDefault(); activate(sel); }
  else if (e.key === 'Escape') { window.close(); }
});

load().then(() => q.focus());

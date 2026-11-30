// Tab Rename - background service worker
const DEFAULT_FAVS = [
  { id: 'd1', name: 'Email', emoji: '📧' },
  { id: 'd2', name: 'Calendar', emoji: '📅' },
  { id: 'd3', name: 'Work', emoji: '💼' },
  { id: 'd4', name: 'Research', emoji: '🔎' }
];

async function getFavs() {
  const { favorites } = await chrome.storage.sync.get('favorites');
  return favorites || [];
}

// ---------- context menus ----------
let building = Promise.resolve();
function buildMenus() {
  building = building.then(doBuild).catch((e) => console.error('menu build failed', e));
}

async function doBuild() {
  await chrome.contextMenus.removeAll();
  const favs = await getFavs();
  const c = ['all'];
  chrome.contextMenus.create({ id: 'root', title: 'Tab Rename', contexts: c });
  // Note: "&" in a menu title is a mnemonic marker, so literal ampersands are doubled.
  for (const f of favs) {
    chrome.contextMenus.create({
      id: 'fav:' + f.id,
      parentId: 'root',
      title: `${f.emoji || '🏷️'} ${f.name}`.replace(/&/g, '&&'),
      contexts: c
    });
  }
  if (favs.length) chrome.contextMenus.create({ id: 'sep1', parentId: 'root', type: 'separator', contexts: c });
  chrome.contextMenus.create({ id: 'rename', parentId: 'root', title: '✏️ Rename this tab', contexts: c });
  chrome.contextMenus.create({ id: 'sep2', parentId: 'root', type: 'separator', contexts: c });
  chrome.contextMenus.create({ id: 'reset', parentId: 'root', title: '↩️ Reset tab name and icon', contexts: c });
  chrome.contextMenus.create({ id: 'options', parentId: 'root', title: '⚙️ Manage favorites', contexts: c });
}

chrome.runtime.onInstalled.addListener(async () => {
  const { favorites } = await chrome.storage.sync.get('favorites');
  if (!favorites) await chrome.storage.sync.set({ favorites: DEFAULT_FAVS });
  buildMenus();
});
chrome.runtime.onStartup.addListener(buildMenus);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'sync' && changes.favorites) buildMenus();
});

// ---------- talking to tabs ----------
async function send(tabId, msg) {
  try {
    await chrome.tabs.sendMessage(tabId, msg);
  } catch {
    // Content script not present (tab opened before install). Inject it and retry.
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
      await chrome.tabs.sendMessage(tabId, msg);
    } catch {
      // Restricted page (chrome://, Web Store, PDF viewer, ...)
      chrome.action.setBadgeBackgroundColor({ color: '#c0392b' });
      chrome.action.setBadgeText({ tabId, text: 'N/A' });
      setTimeout(() => chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {}), 2500);
    }
  }
}

async function setState(tabId, state) {
  const key = 'tab' + tabId;
  if (state) await chrome.storage.session.set({ [key]: state });
  else await chrome.storage.session.remove(key);
  await send(tabId, { type: 'apply', state });
}

const openDialog = (tabId) => send(tabId, { type: 'openDialog' });

// "Always rename" rules (same key logic as content.js):
//   page rule  = "https://host/path"
//   site rule  = "site:host" (matches that host and its subdomains)
// Shared hosting / multi-part suffixes: a "whole domain" rule must never cover everyone's sites on these.
const PUBLIC_SUFFIXES = new Set(['co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'com.au', 'net.au', 'org.au', 'co.in', 'co.jp', 'co.nz', 'co.za', 'com.br', 'com.cn', 'com.mx',
  'github.io', 'gitlab.io', 'vercel.app', 'netlify.app', 'pages.dev', 'workers.dev', 'herokuapp.com', 'azurewebsites.net', 'web.app', 'firebaseapp.com',
  'blogspot.com', 'appspot.com', 'cloudfront.net', 'amazonaws.com', 'onrender.com', 'fly.dev', 'glitch.me', 'repl.co']);
function ruleKeys(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:' && u.protocol !== 'file:') return [];
    const keys = [u.protocol + '//' + u.host + u.pathname.replace(/\/+$/, '')];
    if (u.protocol !== 'file:' && !/^[\d.:[\]]+$/.test(u.hostname)) {
      let h = u.hostname;
      keys.push('site:' + h);
      while (h.split('.').length > 2) {
        h = h.slice(h.indexOf('.') + 1);
        if (PUBLIC_SUFFIXES.has(h)) break;
        keys.push('site:' + h);
      }
    }
    return keys;
  } catch { return []; }
}
// key for a favorite's scope: 'page' | 'site' | 'domain'
function scopeKey(url, scope) {
  const keys = ruleKeys(url);
  if (!keys.length) return null;
  if (scope === 'site') return keys[1] || keys[0];
  if (scope === 'domain') return keys.length > 2 ? keys[2] : keys[1] || keys[0];
  return keys[0];
}
async function saveRule(key, state) {
  if (!key) return false;
  const { rules = {} } = await chrome.storage.local.get('rules');
  rules[key] = state;
  await chrome.storage.local.set({ rules });
  return true;
}
// removes whichever rule currently applies to this url
async function deleteMatchingRule(url) {
  const { rules = {} } = await chrome.storage.local.get('rules');
  const key = ruleKeys(url).find((k) => rules[k]);
  if (!key) return;
  delete rules[key];
  await chrome.storage.local.set({ rules });
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab || tab.id == null) return;
  const id = String(info.menuItemId);
  const url = tab.url || info.pageUrl;
  if (id === 'rename') return openDialog(tab.id);
  if (id === 'reset') { await deleteMatchingRule(url); return setState(tab.id, null); }
  if (id === 'options') return chrome.runtime.openOptionsPage();
  if (id.startsWith('fav:')) {
    const fav = (await getFavs()).find((f) => f.id === id.slice(4));
    if (!fav) return;
    const state = { title: fav.name, emoji: fav.emoji || '', bg: fav.bg || '', favicon: !!fav.emoji, inTitle: false, mode: fav.mode || 'replace' };
    if (fav.always && (await saveRule(scopeKey(url, fav.scope || 'page'), state))) {
      // the saved rule re-applies by itself, so no per-tab state is needed
      await chrome.storage.session.remove('tab' + tab.id);
      await send(tab.id, { type: 'apply', state });
    } else {
      await setState(tab.id, state);
    }
  }
});

// ---------- most-recently-used tab order (for the switcher popup) ----------
let mruChain = Promise.resolve();
function touchMru(tabId) {
  mruChain = mruChain.then(async () => {
    const { mru = [] } = await chrome.storage.session.get('mru');
    await chrome.storage.session.set({ mru: [tabId, ...mru.filter((i) => i !== tabId)].slice(0, 300) });
  }).catch(() => {});
}
chrome.tabs.onActivated.addListener(({ tabId }) => touchMru(tabId));
chrome.windows.onFocusChanged.addListener(async (winId) => {
  if (winId === chrome.windows.WINDOW_ID_NONE) return;
  const [t] = await chrome.tabs.query({ active: true, windowId: winId });
  if (t) touchMru(t.id);
});

chrome.commands.onCommand.addListener((cmd, tab) => {
  if (cmd === 'rename-tab' && tab && tab.id != null) openDialog(tab.id);
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const tabId = sender.tab && sender.tab.id;
  if (tabId == null) return;
  if (msg.type === 'get') {
    chrome.storage.session.get('tab' + tabId).then((r) => sendResponse({ state: r['tab' + tabId] || null }));
    return true; // async response
  }
  if (msg.type === 'set') {
    const key = 'tab' + tabId;
    (msg.state ? chrome.storage.session.set({ [key]: msg.state }) : chrome.storage.session.remove(key));
  }
});

chrome.tabs.onRemoved.addListener((tabId) => chrome.storage.session.remove('tab' + tabId));

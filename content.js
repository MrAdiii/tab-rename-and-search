// Tab Rename - content script: applies title/emoji favicon and shows the rename dialog.
(() => {
  if (window.__tabRenameLoaded) return;
  window.__tabRenameLoaded = true;

  const ICON_ID = '__tab-rename-icon';
  const HOST_ID = '__tab-rename-host';
  const RECENT_MAX = 12;
  const SEP = ' – ';
  const HEX = /^#[0-9a-f]{6}$/i;
  const SWATCHES = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#06b6d4', '#3b82f6', '#8b5cf6', '#ec4899', '#374151', '#ffffff'];

  // state = { title, emoji, bg, favicon, inTitle, mode: 'replace' | 'prefix' | 'suffix' }
  let state = null;
  let pageTitle = null; // the page's own latest title while we are overriding it
  let lastSet = null;   // the title string we last wrote
  let origIcons = null;
  let observer = null;
  let watchingHead = false;
  let blocked = false;  // this site is on the "never touch" list

  const seg = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
  function firstGrapheme(s) {
    s = (s || '').trim();
    if (!s) return '';
    if (seg) for (const x of seg.segment(s)) return x.segment;
    return Array.from(s)[0];
  }

  // Shared hosting / multi-part suffixes: a "whole domain" rule must never cover everyone's sites on these.
  const PUBLIC_SUFFIXES = new Set(['co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'com.au', 'net.au', 'org.au', 'co.in', 'co.jp', 'co.nz', 'co.za', 'com.br', 'com.cn', 'com.mx',
    'github.io', 'gitlab.io', 'vercel.app', 'netlify.app', 'pages.dev', 'workers.dev', 'herokuapp.com', 'azurewebsites.net', 'web.app', 'firebaseapp.com',
    'blogspot.com', 'appspot.com', 'cloudfront.net', 'amazonaws.com', 'onrender.com', 'fly.dev', 'glitch.me', 'repl.co']);

  // ---------- rule keys ----------
  // Page rule key = the path, plus optional parts:
  //   "#/route" or "#!/route" hash (single-page apps)  always included
  //   "?query"                                          only if matchQuery
  //   plain "#anchor"                                   only if matchAnchor
  // Site/domain rule: "site:host" (matches host and its subdomains).
  const ROUTE_HASH = /^#!?\//;
  function pageKey(url, matchQuery, matchAnchor) {
    try {
      const u = new URL(url);
      if (u.protocol !== 'http:' && u.protocol !== 'https:' && u.protocol !== 'file:') return null;
      const route = ROUTE_HASH.test(u.hash) ? u.hash : '';
      const anchor = !route && matchAnchor ? u.hash : '';
      const query = matchQuery ? u.search : '';
      return u.protocol + '//' + u.host + u.pathname.replace(/\/+$/, '') + query + route + anchor;
    } catch { return null; }
  }
  // Candidate page keys, most specific first. Each reports only the optional parts it actually uses.
  function pageCandidates(url) {
    let u;
    try { u = new URL(url); } catch { return []; }
    const hasQuery = !!u.search;
    const hasAnchor = !!u.hash && !ROUTE_HASH.test(u.hash);
    const out = [];
    for (const [mq, ma] of [[true, true], [true, false], [false, true], [false, false]]) {
      const q = mq && hasQuery;
      const a = ma && hasAnchor;
      const key = pageKey(url, q, a);
      if (key && !out.some((c) => c.key === key)) out.push({ key, mq: q, ma: a });
    }
    return out;
  }
  // Most specific first: exact host, then parent domains (never a bare TLD).
  function siteKeys(url) {
    try {
      const u = new URL(url);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return [];
      if (/^[\d.:[\]]+$/.test(u.hostname)) return [];
      const keys = [];
      let h = u.hostname;
      keys.push('site:' + h);
      while (h.split('.').length > 2) {
        h = h.slice(h.indexOf('.') + 1);
        if (PUBLIC_SUFFIXES.has(h)) break;
        keys.push('site:' + h);
      }
      return keys;
    } catch { return []; }
  }
  const canRule = () => pageCandidates(location.href).length > 0;
  // page rules first (most specific), then site/domain rules
  function findRule(rules, url) {
    for (const c of pageCandidates(url)) if (rules[c.key]) return { kind: 'page', key: c.key, mq: c.mq, ma: c.ma, state: rules[c.key] };
    for (const key of siteKeys(url)) if (rules[key]) return { kind: 'site', key, state: rules[key] };
    return null;
  }
  const hostMatches = (list, host) => !!host && (list || []).some((e) => host === e || host.endsWith('.' + e));

  // ---------- applying the rename ----------
  function composeTitle(st, live) {
    if (!st || !st.title) return null;
    const emoji = st.inTitle && st.emoji ? st.emoji + ' ' : '';
    let body;
    if (st.mode === 'prefix') body = [st.title, live].filter(Boolean).join(SEP);
    else if (st.mode === 'suffix') body = [live, st.title].filter(Boolean).join(SEP);
    else body = st.title;
    // document.title collapses whitespace, so normalise to avoid a never-equal loop
    return (emoji + body).replace(/\s+/g, ' ').trim();
  }

  function emojiHref(e, bg) {
    const safe = e.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const rect = bg && HEX.test(bg) ? `<rect width="100" height="100" rx="24" fill="${bg}"/>` : '';
    const size = rect ? 62 : 82;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${rect}<text x="50" y="52" font-size="${size}" text-anchor="middle" dominant-baseline="central">${safe}</text></svg>`;
    return 'data:image/svg+xml,' + encodeURIComponent(svg);
  }

  const ownIcon = () => document.getElementById(ICON_ID);
  const pageIcons = () => [...document.querySelectorAll('link[rel~="icon" i]')].filter((l) => l.id !== ICON_ID);

  function restoreIcons() {
    const own = ownIcon();
    if (own) own.remove();
    if (origIcons) {
      const icons = origIcons;
      origIcons = null;
      icons.forEach((l) => document.head && document.head.appendChild(l));
    }
  }

  function enforce() {
    if (!state || blocked) return;
    if (state.title && (document.querySelector('title') || document.readyState !== 'loading')) {
      const cur = document.title;
      if (cur !== lastSet) pageTitle = cur; // not what we wrote, so the page changed it
      const t = composeTitle(state, pageTitle || '');
      if (cur !== t) document.title = t;
      lastSet = t;
    }

    if (state.favicon && state.emoji && document.head) {
      const others = pageIcons();
      if (others.length) origIcons = others.map((l) => l.cloneNode());
      others.forEach((l) => l.remove());
      const href = emojiHref(state.emoji, state.bg);
      let own = ownIcon();
      if (!own) {
        own = document.createElement('link');
        own.id = ICON_ID;
        own.rel = 'icon';
        own.type = 'image/svg+xml';
        document.head.appendChild(own);
      }
      if (own.href !== href) own.href = href;
    } else {
      restoreIcons();
    }
  }

  // Before <head> exists we only watch <html>'s children; once it exists we switch to watching <head>.
  function watch() {
    if (observer && (watchingHead || !document.head)) return;
    if (observer) observer.disconnect();
    observer = new MutationObserver(() => {
      if (!watchingHead && document.head) watch();
      enforce();
    });
    const head = document.head;
    watchingHead = !!head;
    observer.observe(head || document.documentElement || document, { childList: true, subtree: !!head, characterData: !!head });
  }
  document.addEventListener('readystatechange', enforce);

  function setState(s) {
    // undo our own title override first so the page's latest title is what we fall back to
    if (state && lastSet !== null && pageTitle !== null && document.title === lastSet) document.title = pageTitle;
    pageTitle = null;
    lastSet = null;
    if (s && !blocked) {
      state = s;
      watch();
      enforce();
    } else {
      state = null;
      if (observer) { observer.disconnect(); observer = null; }
      restoreIcons();
    }
  }

  // ---------- storage ----------
  async function loadFavs() {
    try { return (await chrome.storage.sync.get('favorites')).favorites || []; } catch { return []; }
  }
  async function saveFavs(favs) {
    try { await chrome.storage.sync.set({ favorites: favs }); } catch { /* extension reloaded */ }
  }
  async function loadRules() {
    try { return (await chrome.storage.local.get('rules')).rules || {}; } catch { return {}; }
  }
  async function saveRule(key, st) {
    try { const rules = await loadRules(); rules[key] = st; await chrome.storage.local.set({ rules }); } catch { /* ignore */ }
  }
  async function deleteRule(key) {
    try { const rules = await loadRules(); delete rules[key]; await chrome.storage.local.set({ rules }); } catch { /* ignore */ }
  }
  async function loadExcluded() {
    try { return (await chrome.storage.sync.get('excludedSites')).excludedSites || []; } catch { return []; }
  }
  async function saveExcluded(list) {
    try { await chrome.storage.sync.set({ excludedSites: list }); } catch { /* ignore */ }
  }
  async function loadRecent() {
    try { return (await chrome.storage.local.get('recentEmojis')).recentEmojis || []; } catch { return []; }
  }
  async function pushRecent(emoji) {
    if (!emoji) return;
    try {
      const cur = await loadRecent();
      const next = [emoji, ...cur.filter((e) => e !== emoji)].slice(0, RECENT_MAX);
      await chrome.storage.local.set({ recentEmojis: next });
    } catch { /* extension reloaded */ }
  }

  // ---------- dialog ----------
  const h = (tag, props = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k in e) e[k] = v;
      else e.setAttribute(k, v);
    }
    for (const kid of kids.flat()) if (kid != null) e.append(kid);
    return e;
  };

  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    .backdrop { position: fixed; inset: 0; background: rgba(0,0,0,.45); display: flex; align-items: center; justify-content: center;
      font: 14px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif;
      --bg:#fff; --alt:#f4f5f8; --fg:#1d1f27; --muted:#6b7080; --line:#dfe2ea; --accent:#5b5bd6; --accent-fg:#fff; --hover:#e9eaf6; }
    @media (prefers-color-scheme: dark) { .backdrop { --bg:#23252e; --alt:#1b1d24; --fg:#eceef5; --muted:#98a0b3; --line:#383b48; --accent:#8b8bf0; --accent-fg:#14151b; --hover:#2f3140; } }
    .modal { display: flex; width: min(700px, 94vw); max-height: 90vh; background: var(--bg); color: var(--fg); border-radius: 14px;
      box-shadow: 0 20px 60px rgba(0,0,0,.4); overflow: hidden; }
    .modal.small { width: min(420px, 94vw); }
    .main { flex: 1; padding: 20px; display: flex; flex-direction: column; gap: 12px; min-width: 0; overflow-y: auto; }
    .side { width: 230px; background: var(--alt); border-left: 1px solid var(--line); padding: 16px 12px; display: flex; flex-direction: column; gap: 8px; }
    h2 { margin: 0; font-size: 17px; }
    h3 { margin: 0 0 2px 4px; font-size: 13px; color: var(--muted); font-weight: 600; text-transform: uppercase; letter-spacing: .04em; }
    p { margin: 0; }
    .f { display: flex; flex-direction: column; gap: 6px; font-weight: 600; font-size: 13px; }
    input[type=text], select { font: inherit; padding: 8px 10px; border: 1px solid var(--line); border-radius: 8px; background: var(--bg); color: var(--fg); width: 100%; }
    select { padding: 7px 8px; font-weight: 400; }
    select:disabled { opacity: .5; }
    input[type=text]:focus, select:focus { outline: 2px solid var(--accent); outline-offset: -1px; }
    .row { display: flex; gap: 8px; }
    .emoji-in { width: 90px !important; text-align: center; font-size: 18px !important; }
    button { font: inherit; cursor: pointer; border-radius: 8px; border: 1px solid var(--line); background: var(--bg); color: var(--fg); padding: 7px 12px; }
    button:hover { background: var(--hover); }
    button.primary { background: var(--accent); color: var(--accent-fg); border-color: var(--accent); font-weight: 600; }
    button.primary:hover { filter: brightness(1.08); }
    button.link { border: 0; background: none; color: var(--muted); font-size: 12px; padding: 4px 0; text-align: left; }
    button.link:hover { color: var(--fg); background: none; text-decoration: underline; }
    .recent { display: flex; flex-wrap: wrap; align-items: center; gap: 2px; }
    .recent.hidden { display: none; }
    .recent .lbl { font-size: 12px; color: var(--muted); margin-right: 6px; }
    .em { border: 0; background: transparent; font-size: 19px; padding: 3px 5px; }
    .swatches { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-weight: 400; }
    .sw { width: 22px; height: 22px; border-radius: 50%; padding: 0; border: 2px solid transparent; box-shadow: inset 0 0 0 1px var(--line); }
    .sw.sel { border-color: var(--accent); }
    .sw.none { background: var(--bg); color: var(--muted); font-size: 13px; line-height: 1; }
    .sw-custom { width: 26px; height: 26px; padding: 0; border: 0; background: none; cursor: pointer; }
    .chk { display: flex; align-items: center; gap: 8px; font-size: 13px; }
    .chk.disabled { opacity: .5; }
    .opts { display: flex; flex-wrap: wrap; gap: 6px 18px; padding-left: 4px; }
    .opts .chk { font-size: 12px; color: var(--muted); }
    .chk select { width: auto; flex: 1; min-width: 0; }
    .preview { display: flex; align-items: center; gap: 8px; padding: 8px 12px; background: var(--alt); border: 1px solid var(--line); border-radius: 8px 8px 0 0; font-size: 13px; }
    .preview .pf { font-size: 14px; width: 20px; height: 20px; line-height: 20px; text-align: center; border-radius: 5px; flex: none; }
    .preview .pt { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .actions { display: flex; gap: 8px; margin-top: 4px; }
    .actions .spacer { flex: 1; }
    .list { display: flex; flex-direction: column; gap: 2px; overflow-y: auto; min-height: 60px; flex: 1; }
    .fav { display: flex; align-items: center; border-radius: 8px; }
    .fav:hover { background: var(--hover); }
    .fav-main { flex: 1; display: flex; gap: 8px; align-items: center; text-align: left; border: 0; background: transparent; padding: 7px 8px; min-width: 0; }
    .fav-main .nm { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .fe { width: 20px; height: 20px; line-height: 20px; text-align: center; border-radius: 5px; flex: none; }
    .tag { color: var(--muted); font-size: 12px; }
    .x { border: 0; background: transparent; color: var(--muted); padding: 4px 8px; font-size: 16px; }
    .empty { color: var(--muted); font-size: 12px; padding: 6px 8px; }
    .hint { color: var(--muted); font-size: 11px; margin: 0 4px; }
    .shake { animation: shake .3s; }
    @keyframes shake { 25% { transform: translateX(-4px);} 75% { transform: translateX(4px);} }
    @media (max-width: 560px) { .modal { flex-direction: column; } .side { width: auto; border-left: 0; border-top: 1px solid var(--line); max-height: 220px; } }
  `;

  function mountDialog(modal, onClose) {
    const host = document.createElement('div');
    host.id = HOST_ID;
    host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;';
    const root = host.attachShadow({ mode: 'closed' }); // closed: page scripts can't reach into the dialog
    const close = () => host.remove();
    const backdrop = h('div', { class: 'backdrop', onmousedown: (e) => { if (e.target === backdrop) close(); } }, modal);
    root.append(h('style', { text: CSS }), backdrop);
    // keep keystrokes away from the page's own shortcuts
    ['keydown', 'keyup', 'keypress'].forEach((t) => host.addEventListener(t, (e) => {
      e.stopPropagation();
      if (t === 'keydown' && e.key === 'Escape') close();
    }));
    document.documentElement.appendChild(host);
    return { host, close };
  }

  // Shown instead of the rename dialog on sites in the "never touch" list.
  function openBlockedDialog() {
    const old = document.getElementById(HOST_ID);
    if (old) old.remove();
    let ui;
    const modal = h('div', { class: 'modal small' },
      h('div', { class: 'main' },
        h('h2', { text: 'Tab Rename is off here' }),
        h('p', { text: `${location.hostname} is on your “never touch” list, so its tabs are left alone.` }),
        h('div', { class: 'actions' },
          h('span', { class: 'spacer' }),
          h('button', { type: 'button', text: 'Close', onclick: () => ui.close() }),
          h('button', { type: 'button', class: 'primary', text: 'Turn on for this site', onclick: async () => {
            const list = (await loadExcluded()).filter((e) => !(location.hostname === e || location.hostname.endsWith('.' + e)));
            await saveExcluded(list);
            blocked = false;
            ui.close();
          } }))));
    ui = mountDialog(modal);
  }

  async function openDialog() {
    const old = document.getElementById(HOST_ID);
    if (old) old.remove();

    const key = canRule(); // true when a page rule can be made on this address
    const hostname = location.hostname;
    const favs0 = await loadFavs();
    let favs = favs0;
    const recent = await loadRecent();
    const matched = findRule(await loadRules(), location.href);
    let bg = (state && state.bg) || '';

    // where an "always" rule can apply (the "this page" key depends on the ?query / #anchor boxes)
    const siteCapable = !!key && /^https?:$/.test(location.protocol) && !/^[\d.:[\]]+$/.test(hostname);
    const scopes = [{ v: 'page', label: 'This page', key: null }];
    if (siteCapable) {
      scopes.push({ v: 'site', label: `Whole site (${hostname})`, key: 'site:' + hostname });
      const parent = hostname.split('.').slice(1).join('.');
      if (hostname.split('.').length > 2 && !PUBLIC_SUFFIXES.has(parent)) {
        scopes.push({ v: 'domain', label: `Whole domain (${parent})`, key: 'site:' + parent });
      }
    }
    let initialScope = 'page';
    if (matched && matched.kind === 'site') {
      const hit = scopes.find((s) => s.key === matched.key);
      if (hit) initialScope = hit.v;
      else { scopes.push({ v: 'matched', label: `Whole domain (${matched.key.slice(5)})`, key: matched.key }); initialScope = 'matched'; }
    }

    const nameIn = h('input', { type: 'text', placeholder: 'e.g. Project Alpha', value: (state && state.title) || document.title || '' });
    const modeSel = h('select', {},
      h('option', { value: 'replace', text: 'Replace the page’s tab name' }),
      h('option', { value: 'prefix', text: 'Put it before the page’s title' }),
      h('option', { value: 'suffix', text: 'Put it after the page’s title' }));
    modeSel.value = (state && state.mode) || 'replace';
    const emojiIn = h('input', { type: 'text', class: 'emoji-in', placeholder: '🙂', value: (state && state.emoji) || '' });
    const favChk = h('input', { type: 'checkbox', checked: state ? !!state.favicon : true });
    const titleChk = h('input', { type: 'checkbox', checked: state ? !!state.inTitle : false });
    const alwaysChk = h('input', { type: 'checkbox', checked: !!matched, disabled: !key });
    const scopeSel = h('select', { disabled: !matched }, scopes.map((s) => h('option', { value: s.v, text: s.label })));
    scopeSel.value = initialScope;
    // optional parts of a "this page" rule; off by default (a saved rule's own flags win)
    const pageRule = matched && matched.kind === 'page' ? matched : null;
    const mqChk = h('input', { type: 'checkbox', checked: !!(pageRule && pageRule.mq) });
    const maChk = h('input', { type: 'checkbox', checked: !!(pageRule && pageRule.ma) });
    const optsEl = h('div', { class: 'opts' },
      h('label', { class: 'chk', title: 'On: the rule applies only to this exact ?query. Off: any query matches.' }, mqChk, 'Match ?query'),
      h('label', { class: 'chk', title: 'On: the #section must match too. Off: any plain #section matches. #/route hashes are always matched.' }, maChk, 'Match #anchor'));
    // the key for the chosen "this page" flags
    const pageRuleKey = () => pageKey(location.href, mqChk.checked, maChk.checked);
    const pf = h('span', { class: 'pf' });
    const pt = h('span', { class: 'pt' });
    const recentEl = h('div', { class: 'recent hidden' });
    const swatchEl = h('div', { class: 'swatches' });
    const list = h('div', { class: 'list' });
    const saveBtn = h('button', { type: 'button', text: '＋ Save as favorite' });
    let ui;

    function update() {
      const e = firstGrapheme(emojiIn.value);
      const live = state && pageTitle !== null ? pageTitle : document.title;
      const showIcon = e && favChk.checked;
      pf.textContent = showIcon ? e : '🌐';
      pf.style.background = showIcon && bg ? bg : 'transparent';
      pt.textContent = composeTitle({ title: nameIn.value.trim(), emoji: e, inTitle: titleChk.checked, mode: modeSel.value }, live) || live;
      scopeSel.disabled = !alwaysChk.checked;
      const pageScope = scopeSel.value === 'page';
      mqChk.disabled = maChk.disabled = !alwaysChk.checked || !pageScope;
      optsEl.style.display = alwaysChk.checked && pageScope ? '' : 'none';
    }

    // recent emojis
    if (recent.length) {
      recentEl.classList.remove('hidden');
      recentEl.append(h('span', { class: 'lbl', text: 'Recent' }));
      recent.forEach((e) => recentEl.append(h('button', { type: 'button', class: 'em', text: e, title: 'Use ' + e, onclick: () => {
        emojiIn.value = e; favChk.checked = true; update(); nameIn.focus();
      } })));
    }

    // icon background swatches
    const swBtns = [];
    const customIn = h('input', { type: 'color', class: 'sw-custom', title: 'Custom color', value: HEX.test(bg) ? bg : '#5b5bd6',
      oninput: (e) => { bg = e.target.value; markSel(); update(); } });
    function markSel() { swBtns.forEach(({ el, color }) => el.classList.toggle('sel', color === bg)); }
    function pickBg(color) { bg = color; if (color) customIn.value = color; markSel(); update(); }
    swBtns.push({ color: '', el: h('button', { type: 'button', class: 'sw none', text: '∅', title: 'No background', onclick: () => pickBg('') }) });
    SWATCHES.forEach((c) => swBtns.push({ color: c, el: h('button', { type: 'button', class: 'sw', title: c, style: 'background:' + c, onclick: () => pickBg(c) }) }));
    swBtns.forEach(({ el }) => swatchEl.append(el));
    swatchEl.append(customIn);
    markSel();

    function fill(f) {
      nameIn.value = f.name;
      emojiIn.value = f.emoji || '';
      favChk.checked = !!f.emoji;
      modeSel.value = f.mode || 'replace';
      alwaysChk.checked = !!f.always && !alwaysChk.disabled;
      if (scopes.some((s) => s.v === f.scope)) scopeSel.value = f.scope;
      mqChk.checked = !!f.matchQuery;
      maChk.checked = !!f.matchAnchor;
      pickBg(f.bg || '');
      update();
    }

    const currentRuleKey = () => {
      const s = scopes.find((x) => x.v === scopeSel.value) || scopes[0];
      return s.v === 'page' ? pageRuleKey() : s.key;
    };

    async function applyNow() {
      const title = nameIn.value.trim();
      const emoji = firstGrapheme(emojiIn.value);
      const st = { title, emoji, bg: emoji && HEX.test(bg) ? bg : '', favicon: !!emoji && favChk.checked, inTitle: !!emoji && titleChk.checked, mode: modeSel.value };
      if (!title && !st.favicon) return resetNow();
      pushRecent(emoji);
      const always = alwaysChk.checked && !!key;
      if (always) {
        const target = currentRuleKey();
        // the page rule moved to a wider scope or different ?query/#anchor flags: drop the old key
        if (pageRule && target !== pageRule.key) await deleteRule(pageRule.key);
        await saveRule(target, st);
      } else if (matched) {
        await deleteRule(matched.key);
      }
      setState(st);
      // a saved rule re-applies by itself, so only keep per-tab state for one-off renames
      chrome.runtime.sendMessage({ type: 'set', state: always ? null : st }).catch(() => {});
      ui.close();
    }
    async function resetNow() {
      if (matched) await deleteRule(matched.key);
      setState(null);
      chrome.runtime.sendMessage({ type: 'set', state: null }).catch(() => {});
      ui.close();
    }

    function renderFavs() {
      list.replaceChildren();
      if (!favs.length) list.append(h('div', { class: 'empty', text: 'No favorites yet. Type a name, then click “Save as favorite”.' }));
      favs.forEach((f) => {
        const fe = h('span', { class: 'fe', text: f.emoji || '🏷️' });
        if (f.bg && HEX.test(f.bg)) fe.style.background = f.bg;
        list.append(h('div', { class: 'fav' },
          h('button', { class: 'fav-main', type: 'button', title: 'Click to use · double-click to apply', onclick: () => fill(f), ondblclick: () => { fill(f); applyNow(); } },
            fe, h('span', { class: 'nm', text: f.name }),
            f.always ? h('span', { class: 'tag', text: '↻', title: 'Always renames the page it is applied on' }) : null),
          h('button', { class: 'x', type: 'button', title: 'Remove favorite', text: '×', onclick: async () => {
            favs = favs.filter((x) => x.id !== f.id); await saveFavs(favs); renderFavs();
          } })));
      });
    }

    saveBtn.addEventListener('click', async () => {
      const name = nameIn.value.trim();
      if (!name) { nameIn.classList.add('shake'); nameIn.focus(); setTimeout(() => nameIn.classList.remove('shake'), 400); return; }
      const emoji = firstGrapheme(emojiIn.value);
      pushRecent(emoji);
      const scope = scopeSel.value === 'matched' ? 'domain' : scopeSel.value;
      const entry = { name, emoji, bg: emoji && HEX.test(bg) ? bg : '', always: alwaysChk.checked && !!key, scope, mode: modeSel.value,
        matchQuery: mqChk.checked, matchAnchor: maChk.checked };
      const idx = favs.findIndex((f) => f.name === name); // same name = update
      if (idx >= 0) favs = favs.map((f, i) => (i === idx ? { ...f, ...entry } : f));
      else favs = [...favs, { id: (crypto.randomUUID && crypto.randomUUID()) || String(Date.now()), ...entry }];
      await saveFavs(favs);
      renderFavs();
      saveBtn.textContent = '✓ Saved';
      setTimeout(() => { saveBtn.textContent = '＋ Save as favorite'; }, 1200);
    });

    [nameIn, emojiIn, favChk, titleChk, alwaysChk].forEach((el) => el.addEventListener('input', update));
    [favChk, titleChk, alwaysChk, modeSel, scopeSel, mqChk, maChk].forEach((el) => el.addEventListener('change', update));
    nameIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') applyNow(); });
    emojiIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') applyNow(); });

    const neverBtn = /^https?:$/.test(location.protocol) && hostname
      ? h('button', { type: 'button', class: 'link', text: `🚫 Never rename on ${hostname}`, title: 'Add this site to the “never touch” list', onclick: async () => {
        const list2 = await loadExcluded();
        if (!list2.includes(hostname)) await saveExcluded([...list2, hostname]);
        setState(null);
        chrome.runtime.sendMessage({ type: 'set', state: null }).catch(() => {});
        ui.close();
      } })
      : null;

    const modal = h('div', { class: 'modal' },
      h('div', { class: 'main' },
        h('h2', { text: 'Rename tab' }),
        h('label', { class: 'f' }, 'Name', nameIn),
        h('label', { class: 'f' }, 'How to use this name', modeSel),
        h('label', { class: 'f' }, 'Emoji (optional) — type or paste any emoji', h('div', { class: 'row' }, emojiIn)),
        recentEl,
        h('div', { class: 'f' }, 'Icon background', swatchEl),
        h('label', { class: 'chk' }, favChk, 'Use emoji as the tab icon (favicon)'),
        h('label', { class: 'chk' }, titleChk, 'Also show emoji in the tab name'),
        h('div', { class: 'chk' + (key ? '' : ' disabled'), title: key ? 'Apply this rename automatically every time you open it' : 'Not available on this kind of page' },
          h('label', { class: 'chk' }, alwaysChk, 'Always rename'), scopeSel),
        optsEl,
        h('div', {}, h('div', { class: 'preview' }, pf, pt), h('p', { class: 'hint', text: 'Preview of how the tab will look. Tip: Win + . opens the full emoji keyboard.' })),
        neverBtn,
        h('div', { class: 'actions' },
          h('button', { type: 'button', text: 'Reset', onclick: resetNow }),
          h('span', { class: 'spacer' }),
          h('button', { type: 'button', text: 'Cancel', onclick: () => ui.close() }),
          h('button', { type: 'button', class: 'primary', text: 'Apply', onclick: applyNow }))),
      h('div', { class: 'side' },
        h('h3', { text: '⭐ Favorites' }),
        list,
        saveBtn));

    ui = mountDialog(modal);
    renderFavs();
    update();
    nameIn.focus();
    nameIn.select();
  }

  // ---------- messaging & startup ----------
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'apply') {
      if (blocked && msg.state) openBlockedDialog();
      else setState(msg.state);
    } else if (msg.type === 'openDialog') {
      if (blocked) openBlockedDialog(); else openDialog();
    }
  });

  // keep the "never touch" list live
  try {
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area === 'sync' && ch.excludedSites) {
        blocked = hostMatches(ch.excludedSites.newValue, location.hostname);
        if (blocked) setState(null);
      }
    });
  } catch { /* ignore */ }

  const exclusionReady = chrome.storage.sync.get('excludedSites')
    .then((r) => { blocked = hostMatches(r.excludedSites, location.hostname); })
    .catch(() => {});

  // Per-tab state (from the background) wins over a saved "always" rule for this page.
  let sessionApplied = false;
  chrome.runtime.sendMessage({ type: 'get' })
    .then(async (r) => {
      await exclusionReady;
      if (blocked) return;
      if (r && r.state) { sessionApplied = true; setState(r.state); }
    })
    .catch(() => {});

  // Rules are read straight from storage so there's no wait on the background worker.
  if (canRule()) {
    chrome.storage.local.get('rules')
      .then(async (r) => {
        await exclusionReady;
        if (blocked || sessionApplied || state) return;
        const m = findRule(r.rules || {}, location.href);
        if (m) setState(m.state);
      })
      .catch(() => {});
  }
})();

// Mintcode website. One small script, no libraries. Every piece of text goes in with textContent (never innerHTML), so nothing typed by a user can run as code.
(() => {
  'use strict';
  const app = document.getElementById('app');
  const show = (...kids) => app.replaceChildren(...kids.flat(9).filter(Boolean));
  let me = null;
  let tick = 0;

  // ---------- tiny helpers ----------
  const h = (tag, attrs, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'selected') e[k] = v;
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat(9)) {
      if (kid == null || kid === false) continue;
      e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return e;
  };
  const enc = encodeURIComponent;
  async function api(path, opts = {}) {
    const res = await fetch('/api' + path, {
      method: opts.method || 'GET',
      headers: opts.body ? { 'content-type': 'application/json' } : {},
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      credentials: 'same-origin',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || 'Something went wrong! (the server said ' + res.status + ' for ' + path.split('?')[0] + ')');
      err.status = res.status;
      throw err;
    }
    return data;
  }
  let toastTimer;
  const toast = (msg) => {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
  };
  const ago = (t) => {
    const s = Math.max(1, Math.round((Date.now() - t) / 1000));
    if (s < 60) return 'just now';
    const units = [['minute', 60], ['hour', 3600], ['day', 86400], ['month', 2592000], ['year', 31536000]];
    let out = 'just now';
    for (const [n, sec] of units) if (s >= sec) out = Math.floor(s / sec) + ' ' + n + (Math.floor(s / sec) > 1 ? 's' : '') + ' ago';
    return out;
  };
  const bytes = (n) => (n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB');
  const go = (url, replace) => {
    history[replace ? 'replaceState' : 'pushState'](null, '', url);
    render();
  };
  const link = (href, ...kids) => h('a', { href, 'data-link': true }, ...kids);
  const q = () => new URLSearchParams(location.search);
  const qs = (o) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(o)) if (v) p.set(k, v);
    const s = p.toString();
    return s ? '?' + s : '';
  };
  const copy = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      toast('Copied.');
    } catch (e) {
      toast('Select it and copy it by hand.');
    }
  };
  const errBox = () => h('div', { class: 'err', role: 'alert' });
  const guard = (box, fn) => async (e) => {
    e && e.preventDefault && e.preventDefault();
    box.textContent = '';
    try {
      await fn();
    } catch (err) {
      box.textContent = err.message;
    }
  };

  // ---------- little drawings (made with the DOM, no HTML strings) ----------
  // icons come from Vadivam (MIT, https://github.com/praveenjuge/vadivam) in vadivam-icons.js; add the class "solid" for the filled version
  const NS = 'http://www.w3.org/2000/svg';
  const icon = (name, cls) => {
    const spec = (window.__VADIVAM || {})[name];
    const filled = !!(spec && spec.s && cls && /(^| )solid( |$)/.test(cls));
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('class', ('ic' + (cls ? ' ' + cls : '')).split(' ').filter((c) => c !== 'solid' || filled).join(' '));
    s.setAttribute('aria-hidden', 'true');
    if (!spec) return s;
    for (const [tag, attrs] of filled ? spec.s : spec.o) {
      const el = document.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
      s.append(el);
    }
    return s;
  };
  const initial = (n) => (n || '?')[0].toUpperCase();
  const avatarBust = {}; // a name -> a number that changes when their picture changes
  function avatar(name, cls) {
    const el = h('span', { class: 'avatar' + (cls ? ' ' + cls : '') }, initial(name));
    const img = h('img', { class: 'avimg', src: '/api/avatar/' + enc(name) + (avatarBust[name] ? '?v=' + avatarBust[name] : ''), alt: '', loading: 'lazy' });
    img.addEventListener('error', () => img.remove());
    el.append(img);
    return el;
  }
  const readDataUrl = (file) => new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => ok(''); r.readAsDataURL(file); });
  // a small, square copy of the chosen picture
  async function avatarBlob(file) {
    const url = await readDataUrl(file);
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; });
    const side = Math.min(img.width, img.height);
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    c.getContext('2d').drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 256, 256);
    const toBlob = (type, q2) => new Promise((ok) => c.toBlob(ok, type, q2));
    let b = await toBlob('image/webp', 0.85);
    if (!b || b.type !== 'image/webp') b = await toBlob('image/jpeg', 0.85);
    return b;
  }
  function pickPicture(after) {
    const inp = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: safe(async () => {
      const f = inp.files[0];
      inp.remove();
      if (!f) return;
      const blob = await avatarBlob(f);
      const res = await fetch('/api/me/avatar', { method: 'POST', body: blob, headers: { 'content-type': 'application/octet-stream' }, credentials: 'same-origin' });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'That did not work.');
      avatarBust[me.username] = Date.now();
      toast('Profile picture saved.');
      drawNav();
      if (after) after();
    }) });
    document.body.append(inp);
    inp.click();
  }
  const setTitle = (t) => (document.title = t ? t + ' · Mintcode' : 'Mintcode');
  const when = (t) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

  // ---------- the top bar ----------

  // ---------- light and dark: a button in the top bar (Settings also has "match my device") ----------
  const THEME_KEY = 'mint_theme';
  const themeStore = {
    get: () => { try { return localStorage.getItem(THEME_KEY) || ''; } catch (e) { return ''; } },
    set: (v) => { try { v ? localStorage.setItem(THEME_KEY, v) : localStorage.removeItem(THEME_KEY); } catch (e) {} },
  };
  const isDark = () => { const t = document.documentElement.getAttribute('data-theme'); return t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches; };
  function setTheme(t) {
    themeStore.set(t === 'auto' ? '' : t);
    if (t === 'auto') document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme', t);
    window.dispatchEvent(new Event('kd-recolor'));
    document.querySelectorAll('.themebtn').forEach((b) => b.replaceWith(themeBtn()));
  }
  function themeBtn() {
    const dark = isDark();
    return h('button', { class: 'themebtn', type: 'button', title: dark ? 'Switch to light mode' : 'Switch to dark mode', 'aria-label': dark ? 'Switch to light mode' : 'Switch to dark mode', onclick: () => setTheme(isDark() ? 'light' : 'dark') }, icon(dark ? 'sun' : 'moon'));
  }
  try { matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (!themeStore.get()) document.querySelectorAll('.themebtn').forEach((b) => b.replaceWith(themeBtn())); }); } catch (e) {}

  function drawNav() {
    const nav = document.getElementById('nav');
    nav.replaceChildren();
    nav.append(themeBtn());
    if (me) {
      nav.append(
        h('a', { class: 'bell', href: '/notifications', 'data-link': true, title: 'Notifications (g then n)', 'aria-label': 'Notifications' }, icon('bell'), me.unread ? h('span', { class: 'bdg' }, me.unread > 99 ? '99+' : me.unread) : null),
        h('a', { class: 'hbtn', href: '/new', 'data-link': true, title: 'Make a new repo' }, '+ New'),
        ...(me.admin ? [h('a', { href: '/admin', 'data-link': true }, 'Admin')] : []),
        h('a', { href: '/settings', 'data-link': true }, 'Settings'),
        h('a', { href: '/' + me.username, 'data-link': true, title: 'Your profile' }, avatar(me.username))
      );
    } else nav.append(h('a', { href: '/login', 'data-link': true }, 'Sign in'), h('a', { class: 'hbtn', href: '/register', 'data-link': true }, 'Get started'));
  }

  // ---------- pieces used by several pages ----------
  const repoItem = (r, owner) =>
    h('div', { class: 'item' },
      h('div', { class: 'nm' }, icon('repo'), h('a', { href: '/' + (r.owner || owner) + '/' + r.name, 'data-link': true }, (r.owner || owner) + ' / ' + r.name), h('span', { class: 'badge' }, r.private ? 'Private' : 'Public')),
      r.description ? h('div', { class: 'ds' }, r.description) : null,
      h('div', { class: 'meta' }, h('span', null, icon('star'), r.stars || 0), h('span', null, 'Updated ' + ago(r.updated))));
  const box = (...kids) => h('div', { class: 'box' }, ...kids);
  const put = (el, ...kids) => el.replaceChildren(...kids.flat(9).filter(Boolean));
  const safe = (fn) => (...a) => Promise.resolve(fn(...a)).catch((e) => toast(e.message));
  // ---------- reactions, labels and notifications ----------
  const EMOJI = { '+1': '👍', '-1': '👎', laugh: '😄', heart: '❤️', tada: '🎉', eyes: '👀', rocket: '🚀', confused: '😕' };
  function reactionBar(owner, name, kind, id, initial) {
    let rx = initial || {};
    const bar = h('div', { class: 'rxbar' });
    const toggle = (k) => safe(async (e) => {
      const d = e && e.currentTarget && e.currentTarget.closest && e.currentTarget.closest('details');
      if (d) d.removeAttribute('open');
      if (!me) return go('/login');
      rx = (await api('/r/' + enc(owner) + '/' + enc(name) + '/react', { method: 'POST', body: { kind, id, emoji: k } })).reactions;
      draw();
    });
    const draw = () => put(bar,
      Object.keys(EMOJI).filter((k) => rx[k] && rx[k].n).map((k) => h('button', { type: 'button', class: 'rx' + (rx[k].mine ? ' mine' : ''), 'aria-pressed': String(rx[k].mine), title: k, onclick: toggle(k) }, EMOJI[k] + ' ' + rx[k].n)),
      h('details', { class: 'menu rxadd' }, h('summary', { class: 'rx', 'aria-label': 'Add a reaction', title: 'Add a reaction' }, '+ 🙂'), h('div', { class: 'pop' }, Object.keys(EMOJI).map((k) => h('button', { type: 'button', title: k, onclick: toggle(k) }, EMOJI[k])))));
    draw();
    return bar;
  }
  const hexLum = (hex) => { const n = parseInt(String(hex).replace('#', ''), 16) || 0; const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f((n >> 16) & 255) + 0.7152 * f((n >> 8) & 255) + 0.0722 * f(n & 255); };
  const labelChip = (l) => { const s = h('span', { class: 'label', title: l.description || '' }, l.name); s.style.background = l.color; s.style.color = hexLum(l.color) > 0.4 ? '#14201b' : '#ffffff'; return s; };

  const NOTE_TEXT = { issue: 'opened an issue', issue_comment: 'commented on', assigned: 'assigned you to', issue_closed: 'closed', issue_reopened: 'reopened', pr: 'opened a pull request', pr_comment: 'commented on the pull request', pr_review: 'reviewed the pull request', pr_merged: 'merged the pull request', pr_closed: 'closed the pull request', pr_reopened: 'reopened the pull request', follow: 'started following you' };
  async function refreshUnread() {
    if (!me) return;
    try {
      const r = await api('/notifications/count');
      if (r.unread !== me.unread) { me.unread = r.unread; drawNav(); }
    } catch (e) {}
  }
  async function notificationsPage() {
    if (!me) return go('/login', true);
    setTitle('Notifications');
    const r = await api('/notifications');
    const href = (n) => (n.kind === 'follow' ? '/' + n.actor : n.owner ? '/' + n.owner + '/' + n.repo + (n.ref.startsWith('pr:') ? '/pulls/' : '/issues/') + n.ref.split(':')[1] : '/');
    show(h('div', { class: 'formpage wide' }, h('h1', null, 'Notifications'),
      h('div', { class: 'box' }, r.items.length ? r.items.map((n) => h('a', { class: 'row note' + (n.read ? '' : ' unread'), href: href(n), 'data-link': true },
        avatar(n.actor), h('div', { class: 'markinfo' }, h('div', null, h('b', null, n.actor), ' ' + (NOTE_TEXT[n.kind] || 'did something') + (n.title ? ' ' : ''), n.title ? h('b', null, n.title) : null), h('div', { class: 'muted small' }, (n.owner ? n.owner + '/' + n.repo + ' ' + (n.ref ? '#' + n.ref.split(':')[1] + ' ' : '') : '') + '· ' + ago(n.created))))) : h('div', { class: 'empty' }, 'All caught up. New issues, pull requests, mentions and followers show up here.'))));
    if (me.unread) { await api('/notifications/read', { method: 'POST' }).catch(() => {}); me.unread = 0; drawNav(); }
  }
  // ---------- licenses: the templates come from /licenses.json, loaded only when needed ----------
  let licPromise = null;
  const loadLicenses = () => licPromise || (licPromise = fetch('/licenses.json').then((r) => r.json()).catch((e) => { licPromise = null; throw e; }));
  const fillLicense = (lic, year, holder) => {
    let t = lic.text.replace(/<year>/g, year).replace(/<copyright holders>|<owner>|<holder>/g, holder);
    if (lic.id === '0BSD') t = t.replace(/\bYEAR\b/g, year).replace(/AUTHOR EMAIL/g, holder);
    return t;
  };
  const LIC_ORDER = ['MIT-Unlicense-CC0', 'AGPL-3.0', 'LGPL-3.0', 'GPL-3.0', 'Apache-2.0', 'MPL-2.0', 'BSL-1.0', 'BSD-3-Clause', 'BSD-2-Clause', 'ISC', '0BSD', 'Zlib', 'MIT', 'CC0-1.0', 'Unlicense', 'All-rights-reserved'];
  const detectLicense = (text, lics) => {
    const t = text.toLowerCase().replace(/\s+/g, ' ');
    for (const id of LIC_ORDER) {
      const l = lics.find((x) => x.id === id);
      if (l && new RegExp(l.sig, 'i').test(t)) return l;
    }
    return null;
  };
  // the License templates window (used when a file name has "license" in it)
  async function licenseDialog(onPick) {
    const lics = await loadLicenses();
    const year = h('input', { value: String(new Date().getFullYear()), size: 5, 'aria-label': 'Year' });
    const holder = h('input', { value: me ? me.username : '', 'aria-label': 'Your name' });
    const preview = h('pre', { class: 'licpreview' });
    const summary = h('p', { class: 'muted' });
    const useBtn = h('button', { class: 'btn primary', type: 'button' }, 'Use this license');
    let cur = lics.find((l) => l.id === 'MIT') || lics[0];
    const listBox = h('div', { class: 'liclist' });
    const draw = () => {
      summary.textContent = cur.summary;
      preview.textContent = fillLicense(cur, year.value, holder.value).slice(0, 3000) + (cur.text.length > 3000 ? '\n...' : '');
      listBox.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.id === cur.id)));
      year.parentElement.hidden = !cur.fill.length;
    };
    let lastKind = '';
    lics.forEach((l) => {
      if (l.kind !== lastKind) { lastKind = l.kind; listBox.append(h('div', { class: 'likind' }, l.kind)); }
      listBox.append(h('button', { type: 'button', 'data-id': l.id, onclick: () => { cur = l; draw(); } }, l.name));
    });
    year.addEventListener('input', draw);
    holder.addEventListener('input', draw);
    useBtn.addEventListener('click', () => { onPick(fillLicense(cur, year.value, holder.value), cur); box.remove(); });
    const box = h('div', { class: 'modal', role: 'dialog', 'aria-label': 'License templates', onclick: (e) => { if (e.target === box) box.remove(); } },
      h('div', { class: 'sheet' }, h('div', { class: 'row' }, h('h2', null, 'License templates'), h('button', { class: 'btn small', type: 'button', onclick: () => box.remove() }, 'Close')),
        h('div', { class: 'licgrid' }, listBox, h('div', null, summary, h('div', { class: 'row2' }, h('label', { class: 'small' }, 'Year ', year, ' Name ', holder)), preview, h('p', null, useBtn))),
        h('p', { class: 'muted small' }, 'Not sure which one? MIT is a good simple pick. These are the standard texts, but this is not legal advice.')));
    document.body.append(box);
    draw();
  }

  // ---------- files in the browser: bytes out of a blob, saving a file, and a ZIP maker ----------
  const blobBytes = (b) => {
    if (b.enc === 'utf8') return new TextEncoder().encode(b.content);
    const bin = atob(b.content);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  };
  const saveBytes = (name, bytes, type) => {
    const url = URL.createObjectURL(new Blob([bytes], { type: type || 'application/octet-stream' }));
    const a = h('a', { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = (buf) => { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  function makeZip(entries) {
    const enc = new TextEncoder();
    const parts = [];
    const central = [];
    let offset = 0;
    const d = new Date();
    const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    for (const e of entries) {
      const name = enc.encode(e.name);
      const crc = crc32(e.bytes);
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
      lh.setUint16(10, dosTime, true); lh.setUint16(12, dosDate, true); lh.setUint32(14, crc, true);
      lh.setUint32(18, e.bytes.length, true); lh.setUint32(22, e.bytes.length, true); lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
      parts.push(new Uint8Array(lh.buffer), name, e.bytes);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true);
      ch.setUint16(12, dosTime, true); ch.setUint16(14, dosDate, true); ch.setUint32(16, crc, true);
      ch.setUint32(20, e.bytes.length, true); ch.setUint32(24, e.bytes.length, true); ch.setUint16(28, name.length, true); ch.setUint32(42, offset, true);
      central.push(new Uint8Array(ch.buffer), name);
      offset += 30 + name.length + e.bytes.length;
    }
    const csize = central.reduce((n, p) => n + p.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true); end.setUint32(12, csize, true); end.setUint32(16, offset, true);
    return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/zip' });
  }
  // every file of one save, packed in a ZIP
  async function downloadZip(owner, name, saveId, label) {
    toast('Packing the files...');
    const { save } = await api('/r/' + enc(owner) + '/' + enc(name) + '/saves/' + saveId);
    const paths = Object.keys(save.tree);
    if (paths.length > 400) throw new Error('That is more than 400 files. Use the mint tool to get big repos.');
    const entries = [];
    let total = 0;
    let i = 0;
    const worker = async () => {
      while (i < paths.length) {
        const p = paths[i++];
        const b = await api('/r/' + enc(owner) + '/' + enc(name) + '/blob/' + save.tree[p]);
        const bytes = blobBytes(b);
        total += bytes.length;
        if (total > 30 * 1048576) throw new Error('That is over 30 MB. Use the mint tool to get it.');
        entries.push({ name: name + '/' + p, bytes });
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    entries.sort((a, b) => a.name.localeCompare(b.name));
    const blob = makeZip(entries);
    saveBytes(name + (label ? '-' + label : '') + '.zip', blob, 'application/zip');
    toast('Done.');
  }

  // ---------- real line-by-line differences: one viewer for saves, pull requests and whisks ----------
  function diffLines(a, b) {
    let s = 0;
    while (s < a.length && s < b.length && a[s] === b[s]) s++;
    let ea = a.length, eb = b.length;
    while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) { ea--; eb--; }
    const A = a.slice(s, ea), B = b.slice(s, eb);
    if (A.length * B.length > 2500000) return null;
    const n = A.length, m = B.length;
    const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    const ops = [];
    for (let i = 0; i < s; i++) ops.push(['=', a[i]]);
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (A[i] === B[j]) { ops.push(['=', A[i]]); i++; j++; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) ops.push(['-', A[i++]]);
      else ops.push(['+', B[j++]]);
    }
    while (i < n) ops.push(['-', A[i++]]);
    while (j < m) ops.push(['+', B[j++]]);
    for (let k = ea; k < a.length; k++) ops.push(['=', a[k]]);
    return ops;
  }
  const linesOf = (t) => { const l = t.split('\n'); if (l.length > 1 && l[l.length - 1] === '') l.pop(); return t === '' ? [] : l; };
  // word-level marks: for a removed line and the added line that replaces it, find the middle part that really changed
  const tokensOf = (t) => t.match(/\s+|[A-Za-z0-9_]+|[^\sA-Za-z0-9_]/g) || [];
  function wordMarks(a, b) {
    if (a.length > 600 || b.length > 600) return null;
    const A = tokensOf(a), B = tokensOf(b);
    let st = 0;
    while (st < A.length && st < B.length && A[st] === B[st]) st++;
    let ea = A.length, eb = B.length;
    while (ea > st && eb > st && A[ea - 1] === B[eb - 1]) { ea--; eb--; }
    const same = st + (A.length - ea);
    if (same / Math.max(1, Math.min(A.length, B.length)) < 0.3) return null; // too different: the whole line is the change
    const cut = (T, from, to) => [T.slice(0, from).join(''), T.slice(from, to).join(''), T.slice(to).join('')];
    return [cut(A, st, ea), cut(B, st, eb)];
  }
  const cellText = (it) => (it.marks ? [it.marks[0], it.marks[1] ? h('mark', { class: it.k === 'del' ? 'wd-del' : 'wd-add' }, it.marks[1]) : null, it.marks[2]] : it.text === '' ? ' ' : it.text);
  // mode 'unified' = one column, 'split' = old on the left and new on the right
  const ln = (v) => (v === '' || v == null ? '' : String(v).padStart(2, '0'));   // line numbers read 01, 02, 03...
  function diffView(ops, mode) {
    const keep = new Array(ops.length).fill(false);
    ops.forEach((o, i) => { if (o[0] !== '=') for (let k = Math.max(0, i - 3); k <= Math.min(ops.length - 1, i + 3); k++) keep[k] = true; });
    const items = [];
    let l1 = 0, l2 = 0, skipped = 0;
    ops.forEach((o, i) => {
      if (o[0] !== '+') l1++;
      if (o[0] !== '-') l2++;
      if (!keep[i]) { skipped++; return; }
      if (skipped) { items.push({ k: 'skip', n: skipped }); skipped = 0; }
      items.push({ k: o[0] === '=' ? 'ctx' : o[0] === '+' ? 'add' : 'del', a: o[0] === '+' ? '' : l1, b: o[0] === '-' ? '' : l2, text: o[1] });
    });
    if (skipped) items.push({ k: 'skip', n: skipped });
    const skipRow = (n, cols) => h('tr', { class: 'dskip' }, h('td', { colspan: cols }, '... ' + n + ' unchanged line' + (n === 1 ? '' : 's') + ' ...'));
    // pair each block of removed lines with the added lines that follow it
    const blocks = [];
    for (let i = 0; i < items.length;) {
      if (items[i].k !== 'del' && items[i].k !== 'add') { blocks.push({ ctx: items[i] }); i++; continue; }
      let j = i;
      const dels = [], adds = [];
      while (j < items.length && items[j].k === 'del') dels.push(items[j++]);
      while (j < items.length && items[j].k === 'add') adds.push(items[j++]);
      if (j === i) { j++; }
      for (let k = 0; k < Math.min(dels.length, adds.length); k++) { const m = wordMarks(dels[k].text, adds[k].text); if (m) { dels[k].marks = m[0]; adds[k].marks = m[1]; } }
      blocks.push({ dels, adds });
      i = j;
    }
    const rows = [];
    if (mode === 'split') {
      blocks.forEach((b) => {
        if (b.ctx) { const c = b.ctx; rows.push(c.k === 'skip' ? skipRow(c.n, 4) : h('tr', { class: 'dctx' }, h('td', { class: 'n' }, ln(c.a)), h('td', { class: 'tx' }, c.text === '' ? ' ' : c.text), h('td', { class: 'n' }, ln(c.b)), h('td', { class: 'tx' }, c.text === '' ? ' ' : c.text))); return; }
        const n = Math.max(b.dels.length, b.adds.length);
        for (let k = 0; k < n; k++) {
          const d = b.dels[k], a = b.adds[k];
          rows.push(h('tr', null, h('td', { class: 'n' + (d ? ' ddel' : '') }, d ? ln(d.a) : ''), h('td', { class: 'tx' + (d ? ' ddel' : ' dnone') }, d ? cellText(d) : ''), h('td', { class: 'n' + (a ? ' dadd' : '') }, a ? ln(a.b) : ''), h('td', { class: 'tx' + (a ? ' dadd' : ' dnone') }, a ? cellText(a) : '')));
        }
      });
      return h('div', { class: 'code diff split' }, h('table', null, rows));
    }
    blocks.forEach((b) => {
      if (b.ctx) { const c = b.ctx; rows.push(c.k === 'skip' ? skipRow(c.n, 4) : h('tr', { class: 'dctx' }, h('td', { class: 'n' }, ln(c.a)), h('td', { class: 'n' }, ln(c.b)), h('td', { class: 'sg' }, ''), h('td', { class: 'tx' }, c.text === '' ? ' ' : c.text))); return; }
      [...b.dels, ...b.adds].forEach((c) => rows.push(h('tr', { class: 'd' + c.k }, h('td', { class: 'n' }, ln(c.a)), h('td', { class: 'n' }, ln(c.b)), h('td', { class: 'sg' }, c.k === 'add' ? '+' : '-'), h('td', { class: 'tx' }, cellText(c)))));
    });
    return h('div', { class: 'code diff' }, h('table', null, rows));
  }
  async function textOf(owner, name, hash, pr) {
    if (!hash) return '';
    const b = await api('/r/' + enc(owner) + '/' + enc(name) + (pr ? '/prs/' + pr : '') + '/blob/' + hash);
    return b.enc === 'utf8' ? b.content : null;
  }
  // The viewer. files: [{ kind, path, oldHash, newHash, href }], getText(hash) gives the file's text (null = binary, '' = nothing)
  function diffPanel(o) {
    const files = o.files;
    let mode = 'unified';
    try { mode = localStorage.getItem('mint_diffview') === 'split' ? 'split' : 'unified'; } catch (e) {}
    if (window.matchMedia && matchMedia('(max-width: 700px)').matches) mode = 'unified';
    const entries = files.map((f) => {
      const stat = h('span', { class: 'dstat muted small' });
      const body = h('div', { class: 'diffbody' }, h('p', { class: 'muted pad16' }, 'Loading...'));
      const d = h('details', { class: 'diffentry', id: null }, h('summary', { class: 'chg' }, h('span', { class: 't ' + f.kind }, f.kind), h('span', { class: 'dpath' }, f.path), stat), body);
      return { f, stat, body, d, ops: undefined, note: null, promise: null };
    });
    const listStat = entries.map(() => h('span', { class: 'dstat muted small' }));
    const draw = (e) => {
      if (e.note) return put(e.body, h('p', { class: 'muted pad16' }, e.note));
      put(e.body, e.f.href ? h('div', { class: 'pad16' }, link(e.f.href, 'View the whole file')) : null, diffView(e.ops, mode));
    };
    const load = (e) => {
      if (e.promise) return e.promise;
      e.promise = (async () => {
        try {
          const [a, b] = await Promise.all([o.getText(e.f.oldHash), o.getText(e.f.newHash)]);
          if (a === null || b === null) e.note = 'This is a binary file, so there is no line comparison.';
          else {
            const la = linesOf(a), lb = linesOf(b);
            if (la.length > 3000 || lb.length > 3000) e.note = 'This file is too long to compare here. Use "mint diff" on your computer.';
            else { e.ops = diffLines(la, lb); if (!e.ops) e.note = 'Too many changes to show here.'; }
          }
        } catch (err) { e.note = err.message; }
        if (e.ops) { const add = e.ops.filter((x) => x[0] === '+').length, del = e.ops.filter((x) => x[0] === '-').length; e.add = add; e.del = del; e.stat.textContent = '+' + add + ' −' + del; }
        return e;
      })();
      return e.promise;
    };
    const total = h('span', { class: 'muted small' });
    const updateTotal = () => {
      const done = entries.filter((e) => e.ops);
      const add = done.reduce((n, e) => n + e.add, 0), del = done.reduce((n, e) => n + e.del, 0);
      total.textContent = done.length ? '+' + add + ' −' + del + (done.length < entries.length ? ' so far' : '') : '';
      entries.forEach((e, i) => { listStat[i].textContent = e.ops ? '+' + e.add + ' −' + e.del : ''; });
    };
    entries.forEach((e) => e.d.addEventListener('toggle', async () => { if (e.d.open) { await load(e); draw(e); updateTotal(); } }));
    const redraw = () => entries.forEach((e) => { if (e.d.open && (e.ops || e.note)) draw(e); });
    const bU = h('button', { type: 'button', 'aria-pressed': String(mode === 'unified'), onclick: () => setMode('unified') }, 'Unified');
    const bS = h('button', { type: 'button', 'aria-pressed': String(mode === 'split'), onclick: () => setMode('split') }, 'Split');
    function setMode(m) {
      mode = m;
      try { localStorage.setItem('mint_diffview', m); } catch (e) {}
      bU.setAttribute('aria-pressed', String(m === 'unified'));
      bS.setAttribute('aria-pressed', String(m === 'split'));
      redraw();
    }
    const shown = entries.slice(0, o.limit || 40);
    const toggleAll = (open) => shown.forEach((e) => { e.d.open = open; });
    const list = shown.length > 1 ? h('div', { class: 'dfiles' }, shown.map((e, i) => h('a', { href: '#', class: 'dfile', onclick: (ev) => { ev.preventDefault(); e.d.open = true; e.d.scrollIntoView({ block: 'start', behavior: 'smooth' }); } }, h('span', { class: 't ' + e.f.kind }, e.f.kind), h('span', { class: 'dpath' }, e.f.path), listStat[i]))) : null;
    const panel = box(
      h('div', { class: 'hd diffhd' }, h('b', null, o.title || 'Showing ' + files.length + ' changed file' + (files.length === 1 ? '' : 's')), total, h('span', { class: 'grow' }),
        h('span', { class: 'fview' }, bU, bS),
        h('button', { class: 'btn small', type: 'button', onclick: () => toggleAll(true) }, 'Open all'), h('button', { class: 'btn small', type: 'button', onclick: () => toggleAll(false) }, 'Close all')),
      list, shown.map((e) => e.d),
      files.length > shown.length ? h('div', { class: 'pad16 muted small' }, '...and ' + (files.length - shown.length) + ' more files. Use "mint diff" on your computer to see them all.') : null);
    // open the first few files, and count the changes in every file in the background
    shown.slice(0, files.length <= 3 ? 3 : 2).forEach((e) => { e.d.open = true; });
    (async () => {
      let next = 0;
      const worker = async () => { while (next < shown.length) { const e = shown[next++]; await load(e); if (e.d.open) draw(e); updateTotal(); } };
      await Promise.all([worker(), worker(), worker()]);
    })();
    return panel;
  }
  const LANG_COLORS = ['#2fc596', '#3b82f6', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#14b8a6', '#84cc16'];
  // plain text with web links and #12 issue numbers made clickable
  function issueText(text, base) {
    const out = [];
    let last = 0;
    for (const m of text.matchAll(/(https?:\/\/[^\s<>"']+)|(?<![\w&])#(\d{1,6})\b/g)) {
      out.push(text.slice(last, m.index));
      if (m[1]) { const u = m[1].replace(/[.,;:!?)\]}]+$/, ''); out.push(h('a', { href: u, target: '_blank', rel: 'noopener noreferrer nofollow ugc' }, u)); last = m.index + u.length; }
      else { out.push(link(base + '/issues/' + m[2], '#' + m[2])); last = m.index + m[0].length; }
    }
    out.push(text.slice(last));
    return out;
  }


  // ---------- pages ----------
  // "Build, review, and ship": a real diff, drawn by the same code the review pages use
  function reviewShowcase() {
    const before = ['import { backoff } from "./backoff.js";', '', 'export class Lattice {', '  constructor({ workers = 2 } = {}) {', '    this.workers = workers;', '    this.queue = [];', '  }', '', '  async run(job) {', '    try { await job.fn(); }', '    catch (err) { this.queue.push(job); }', '  }', '}'];
    const after = ['import { backoff } from "./backoff.js";', '', 'export class Lattice {', '  constructor({ workers = 2, retries = 3 } = {}) {', '    this.workers = workers;', '    this.retries = retries;', '    this.queue = [];', '  }', '', '  async run(job) {', '    try { await job.fn(); }', '    catch (err) { await this.retry(job, err); }', '  }', '}'];
    return h('section', { class: 'review' }, h('div', { class: 'wrap' },
      h('div', { class: 'rhead' }, h('h2', null, 'Build, review, and ship'),
        h('div', null, h('p', null, 'Review every change with clear diffs, full context and fewer round trips. Keep pull requests moving without giving up quality.'), h('a', { class: 'learn', href: '/docs', 'data-link': true }, 'Learn more →'))),
      h('div', { class: 'rcard' }, h('div', { class: 'rbar' }, icon('file'), h('span', { class: 'dpath' }, 'src/lattice.js'), h('span', { class: 'rmode' }, 'Split', h('i', { class: 'chev' }))), diffView(diffLines(before, after), 'split'))));
  }
  async function home() {
    setTitle('');
    const search = q().get('q') || '';
    document.getElementById('q').value = search;
    // the list of everyone's repos must load; if only YOUR list fails, the page still opens and says why
    const topic = q().get('topic') || '';
    const [exR, mineR, topicsR] = await Promise.allSettled([api('/explore' + qs({ q: search, topic })), me && !search && !topic ? api('/users/' + enc(me.username)) : Promise.resolve(null), api('/topics')]);
    const topicRow = topicsR.status === 'fulfilled' && topicsR.value.topics.length ? h('div', { class: 'topics' }, h('span', { class: 'muted small' }, 'Topics: '), topicsR.value.topics.slice(0, 14).map((t) => h('a', { class: 'topic' + (t.topic === topic ? ' on' : ''), href: '/explore?topic=' + enc(t.topic), 'data-link': true }, t.topic))) : null;
    if (exR.status === 'rejected') throw exR.reason;
    const ex = exR.value;
    const mine = mineR.status === 'fulfilled' ? mineR.value : null;
    const mineProblem = mineR.status === 'rejected' ? h('p', { class: 'muted small' }, 'Your own repos could not be loaded right now (' + mineR.reason.message + ').') : null;
    const feat = !search && !topic ? await api('/featured').catch(() => ({ repos: [] })) : { repos: [] };
    const featRow = feat.repos.length ? h('div', { class: 'featbox' }, h('h3', null, 'Featured'), h('div', { class: 'rlist' }, feat.repos.map((r) => repoItem(r)))) : null;
    const exList = ex.repos.length ? h('div', { class: 'rlist' }, ex.repos.map((r) => repoItem(r))) : h('div', { class: 'empty' }, search ? 'Nothing matched that search.' : 'No public repos yet. Be the first.');
    if (mine) {
      const list = h('div');
      const draw = (f) => {
        const items = mine.repos.filter((r) => r.name.toLowerCase().includes(f.toLowerCase()));
        list.replaceChildren(...(items.length ? items.map((r) => h('a', { class: 'item', href: '/' + me.username + '/' + r.name, 'data-link': true }, icon(r.private ? 'lock' : 'repo', 'muted'), me.username + '/' + r.name)) : [h('p', { class: 'muted small' }, mine.repos.length ? 'No repos match.' : 'You have no repos yet.')]));
      };
      const find = h('input', { placeholder: 'Find a repo...', 'aria-label': 'Find a repo', oninput: () => draw(find.value) });
      draw('');
      show(h('div', { class: 'wrap' }, h('div', { class: 'dash' },
        h('aside', { class: 'sidelist' }, h('h3', null, 'Your repos ', h('a', { class: 'btn primary small', href: '/new', 'data-link': true }, icon('plus'), 'New')), find, list),
        h('section', null, featRow, h('h2', null, 'Explore'), topicRow, exList))));
      return;
    }
    show(
      !me && !search ? h('section', { class: 'hero' }, h('div', { class: 'in' },
        h('h1', null, 'A code forge built for the agentic era'),
        h('p', null, 'Mintcode is the cloud platform where teams and AI agents host repositories, review changes and ship software together. Every change is versioned with Mint, a simple and scriptable version control system, on globally distributed infrastructure.'),
        h('div', { class: 'row2' }, h('a', { class: 'btn primary', href: '/register', 'data-link': true }, 'Get started'), h('a', { class: 'btn', href: '/docs', 'data-link': true }, 'Read the documentation')))) : null,
      !me && !search ? reviewShowcase() : null,
      !me && !search ? h('section', { class: 'platform' }, h('div', { class: 'wrap' },
        h('h2', { class: 'ptitle' }, 'One platform for the whole software lifecycle'),
        h('p', { class: 'psub' }, 'From the first commit to production, Mintcode gives people and automated agents a shared, secure place to build.'),
        h('div', { class: 'pgrid' }, [
          ['repo', 'Repositories', 'Host public and private repositories with lines, file history, blame and code search, all in one place.'],
          ['pr', 'Pull requests and review', 'Propose changes from a fork or a line, review them with comments and reactions, and merge with guided conflict resolution.'],
          ['code', 'Built for agents and automation', 'A scriptable command line tool, access tokens and a plain JSON API let people and agents work in the same repository.'],
          ['lock', 'Secure by design', 'Private repositories, collaborator roles, hashed credentials, a strict content security policy and an audit log for administrators.'],
          ['insights', 'Cloud-native infrastructure', 'Runs on Cloudflare Workers and D1, close to your users, with no servers to provision or manage.'],
          ['archive', 'Open and portable', 'Download any repository as a ZIP, work offline with the Mint tool, and use any project as a template or a fork.'],
        ].map(([ic, t, d]) => h('div', { class: 'pcard' }, h('div', { class: 'pic' }, icon(ic)), h('h3', null, t), h('p', null, d)))))) : null,
      h('div', { class: 'wrap' }, mineProblem, featRow, h('h2', null, topic ? 'Repositories about "' + topic + '"' : search ? 'Results for "' + search + '"' : 'Explore repositories'), topicRow, exList));
  }

  function authPage(mode) {
    setTitle(mode === 'login' ? 'Sign in' : 'Sign up');
    const err = errBox();
    const user = h('input', { id: 'u', autocomplete: 'username', maxlength: 20, required: true });
    const pw = h('input', { id: 'p', type: 'password', autocomplete: mode === 'login' ? 'current-password' : 'new-password', required: true });
    show(h('div', { class: 'authwrap' },
      h('img', { src: '/logo.png', alt: '', width: 52, height: 56 }),
      h('h1', null, mode === 'login' ? 'Sign in to Mintcode' : 'Create your account'),
      h('form', { onsubmit: guard(err, async () => {
        const r = await api('/' + mode, { method: 'POST', body: { username: user.value, password: pw.value } });
        me = r.user;
        drawNav();
        go('/', true);
        toast(mode === 'login' ? 'Welcome back.' : 'Welcome to Mintcode.');
      }) },
        h('label', { for: 'u', class: 'first' }, 'Username'), user,
        h('label', { for: 'p' }, mode === 'login' ? 'Password' : 'Password (8 or more characters)'), pw,
        err,
        h('p', null, h('button', { class: 'btn primary', type: 'submit' }, mode === 'login' ? 'Sign in' : 'Sign up'))),
      h('div', { class: 'alt' }, mode === 'login' ? 'New to Mintcode? ' : 'Have an account? ', link(mode === 'login' ? '/register' : '/login', mode === 'login' ? 'Create an account' : 'Sign in'))));
    user.focus();
  }

  function newRepo() {
    if (!me) return go('/login', true);
    setTitle('New repo');
    const err = errBox();
    const name = h('input', { id: 'n', maxlength: 60, required: true, placeholder: 'my-project', autocomplete: 'off' });
    const desc = h('input', { id: 'd', maxlength: 200, autocomplete: 'off' });
    const pub = h('input', { type: 'radio', name: 'vis', id: 'v1', checked: true });
    const priv = h('input', { type: 'radio', name: 'vis', id: 'v2' });
    const readme = h('input', { type: 'checkbox', id: 'rd', checked: true });
    const readmeKd = h('input', { type: 'checkbox', id: 'rk', checked: true });
    const licSel = h('select', { id: 'lic', 'aria-label': 'License', required: true }, h('option', { value: '' }, 'Choose a license (required)'));
    const licHint = h('p', { class: 'muted small' }, 'Every Mintcode repo is public domain: pick CC0 1.0 or the Unlicense. We add the LICENSE file for you.');
    let lics = [];
    loadLicenses().then((l) => {
      lics = l;
      lics = l.filter((x) => x.id === 'CC0-1.0' || x.id === 'Unlicense');
      lics.forEach((x) => licSel.append(h('option', { value: x.id }, x.name)));
    }).catch(() => {});
    licSel.addEventListener('change', () => { const x = lics.find((y) => y.id === licSel.value); licHint.textContent = x ? x.summary : 'Every Mintcode repo is public domain: pick CC0 1.0 or the Unlicense. We add the LICENSE file for you.'; });
    show(h('form', { class: 'formpage', onsubmit: guard(err, async () => {
      const chosen = lics.find((x) => x.id === licSel.value);
      if (!chosen) throw new Error('Pick a license first: CC0 1.0 or the Unlicense.');
      const r = await api('/repos', { method: 'POST', body: { name: name.value, description: desc.value, private: priv.checked, license: chosen.id } });
      const first = [];
      if (chosen) first.push({ path: chosen.file, content: fillLicense(chosen, String(new Date().getFullYear()), me.username) });
      if (readme.checked) first.push({ path: readmeKd.checked ? 'README.kd' : 'README.md', content: '# ' + r.name + '\n\n' + (desc.value || 'A new Mint repo.') + '\n' });
      if (first.length) await api('/r/' + enc(r.owner) + '/' + enc(r.name) + '/edit', { method: 'POST', body: { files: first, message: 'Start the repo' } });
      go('/' + r.owner + '/' + r.name);
    }) },
      h('h1', null, 'Create a new repo'),
      h('p', { class: 'intro' }, 'A repo holds your project\'s files and every save you make. It starts on the line "main".'),
      h('label', { for: 'n' }, 'Repo name'), name,
      h('label', { for: 'd' }, 'Description (optional)'), desc,
      h('label', { for: 'lic' }, 'License'), licSel, licHint,
      h('div', { class: 'pad' }),
      h('label', { class: 'opt', for: 'v1' }, pub, icon('repo'), h('span', null, h('b', null, 'Public'), h('span', { class: 'muted' }, 'Anyone can see this repo. Only you and your collaborators can send saves to it.'))),
      h('label', { class: 'opt', for: 'v2' }, priv, icon('lock'), h('span', null, h('b', null, 'Private'), h('span', { class: 'muted' }, 'Only you and your collaborators can see this repo.'))),
      h('hr', { class: 'rule' }),
      h('label', { class: 'check', for: 'rd' }, readme, h('span', null, h('b', null, 'Add a README'), h('span', { class: 'muted' }, 'A place to tell people what your project is.'))),
      h('label', { class: 'check', for: 'rk' }, readmeKd, h('span', null, h('b', null, 'Write the README in Keydown'), h('span', { class: 'muted' }, 'Makes README.kd, which shows chips, quotes and more. Untick it for a plain README.md.'))),
      err,
      h('p', null, h('button', { class: 'btn primary', type: 'submit' }, 'Create repo'))));
    name.focus();
  }
  async function settings() {
    if (!me) return go('/login', true);
    setTitle('Settings');
    const [{ tokens }, prof] = await Promise.all([api('/tokens'), api('/users/' + enc(me.username))]);
    const err = errBox();
    const shown = h('div');
    const bio = h('input', { id: 'pbio', value: prof.user.bio || '', maxlength: 160, placeholder: 'A few words about you', autocomplete: 'off' });
    const web = h('input', { id: 'pweb', value: prof.user.website || '', maxlength: 200, placeholder: 'https://', autocomplete: 'off' });
    const loc = h('input', { id: 'ploc', value: prof.user.location || '', maxlength: 60, autocomplete: 'off' });
    const pinned = new Set(prof.pinned.map((p) => p.name));
    const pickRepos = prof.repos.filter((r) => !r.private);
    const pinBox = h('div', null, pickRepos.length ? pickRepos.map((r) => h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: pinned.has(r.name), onchange: (e) => { if (e.target.checked) { if (pinned.size >= 6) { e.target.checked = false; return toast('You can pin up to 6 repos.'); } pinned.add(r.name); } else pinned.delete(r.name); } }), ' ' + r.name)) : h('p', { class: 'muted small' }, 'Make a public repo first, then pin it here.'));
    const nameIn = h('input', { id: 'tn', maxlength: 40, placeholder: 'my laptop' });
    const list = box(h('div', { class: 'hd' }, h('b', null, 'Your tokens')), tokens.length ? tokens.map((t) =>
      h('div', { class: 'row' }, h('b', null, t.name || 'token'), h('span', { class: 'muted small' }, 'made ' + ago(t.created)),
        h('button', { class: 'btn danger small', style: null, onclick: guard(err, async () => { await api('/tokens/' + t.id, { method: 'DELETE' }); settings(); }) }, 'Delete'))) : h('div', { class: 'empty' }, 'No tokens yet.'));
    show(h('div', { class: 'formpage wide' },
      h('h1', null, 'Settings'),
      h('p', { class: 'intro' }, 'Signed in as ', h('b', null, me.username), '. ', h('button', { class: 'btn small', onclick: async () => { await api('/logout', { method: 'POST' }); me = null; drawNav(); go('/'); } }, 'Sign out')),
      h('h2', null, 'Your profile'),
      h('div', { class: 'avrow' }, avatar(me.username, 'big'), h('div', null, h('button', { class: 'btn small', type: 'button', onclick: () => pickPicture(() => settings()) }, 'Change picture'), ' ',
        h('button', { class: 'btn small', type: 'button', onclick: safe(async () => { await api('/me/avatar', { method: 'DELETE' }); avatarBust[me.username] = Date.now(); toast('Picture removed.'); drawNav(); settings(); }) }, 'Remove'),
        h('div', { class: 'muted small' }, 'It is cropped to a square. Without one, you get a colored circle with your first letter.'))),
      h('label', { for: 'pbio' }, 'Bio'), bio, h('label', { for: 'pweb' }, 'Website'), web, h('label', { for: 'ploc' }, 'Location'), loc,
      h('label', null, 'Pinned repos (shown at the top of your profile, up to 6)'), pinBox,
      h('p', { class: 'muted small' }, 'Tip: a public repo named exactly like you (' + me.username + '/' + me.username + ') shows its README on your profile.'),
      h('p', null, h('button', { class: 'btn primary', type: 'button', onclick: guard(err, async () => { await api('/me/profile', { method: 'PATCH', body: { bio: bio.value, website: web.value, location: loc.value } }); await api('/me/pins', { method: 'PUT', body: { repos: [...pinned] } }); toast('Saved.'); }) }, 'Save profile')),
      h('h2', null, 'How Mintcode looks'),
      h('label', { for: 'thm' }, 'Theme'),
      h('select', { id: 'thm', onchange: (e) => setTheme(e.target.value) }, [['auto', 'Match my device'], ['light', 'Light'], ['dark', 'Dark']].map(([v, l]) => h('option', { value: v, selected: (themeStore.get() || 'auto') === v }, l))),
      h('h2', null, 'Tokens for the mint tool'),
      h('p', { class: 'muted' }, 'A token lets the mint tool on your computer send saves as you. Treat it like a password.'),
      h('label', { for: 'tn' }, 'Name for the new token'), nameIn,
      h('p', null, h('button', { class: 'btn primary', onclick: guard(err, async () => {
        const r = await api('/tokens', { method: 'POST', body: { name: nameIn.value || 'my computer' } });
        shown.replaceChildren(h('div', { class: 'tokenbox' }, h('p', null, 'Copy this now. It is only shown once.'), h('code', null, 'mint login ' + r.token)), h('button', { class: 'btn small', onclick: () => copy('mint login ' + r.token) }, 'Copy the command'));
        nameIn.value = '';
      }) }, 'Make a token')),
      shown, err, h('div', { class: 'pad' }), list));
  }

  // ---------- profiles: PROFILE.kd, pinned repos, and a year of contributions ----------
  const LANG_DOT = { JavaScript: '#f1e05a', TypeScript: '#3178c6', Python: '#3572a5', Rust: '#dea584', Go: '#00add8', Java: '#b07219', C: '#999999', 'C++': '#f34b7d', 'C#': '#178600', Ruby: '#701516', PHP: '#4f5d95', Swift: '#f05138', HTML: '#e34c26', CSS: '#563d7c', Svelte: '#ff3e00', Shell: '#89e051', Julia: '#a270ba', Keydown: '#2fc596', Lua: '#000080', Kotlin: '#a97bff', Dart: '#00b4ab', Elm: '#60b5cc', Zig: '#ec915c' };
  const pinCard = (x, owner) => {
    const dot = h('i', { class: 'ldot' });
    if (x.language) dot.style.background = LANG_DOT[x.language] || '#8b949e';
    return h('div', { class: 'pincard' },
      h('div', { class: 'nm' }, icon(x.private ? 'lock' : 'repo'), h('a', { href: '/' + owner + '/' + x.name, 'data-link': true }, x.name), h('span', { class: 'badge' }, x.private ? 'Private' : 'Public')),
      h('div', { class: 'ds' }, x.description || 'No description yet'),
      h('div', { class: 'meta' }, x.language ? h('span', null, dot, x.language) : null, h('span', null, icon('star'), x.stars || 0), x.forks ? h('span', null, icon('fork'), x.forks) : null));
  };
  async function pinsDialog(repos, pinned, onSave) {
    const chosen = new Set(pinned);
    const list = h('div', { class: 'liclist pinlist' }, repos.length ? repos.map((r) => h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: chosen.has(r.name), onchange: (e) => { if (e.target.checked) { if (chosen.size >= 6) { e.target.checked = false; return toast('You can pin up to 6 repos.'); } chosen.add(r.name); } else chosen.delete(r.name); } }), ' ' + r.name)) : h('p', { class: 'muted' }, 'Make a public repo first, then pin it here.'));
    const box2 = h('div', { class: 'modal', role: 'dialog', 'aria-label': 'Choose your pinned repos', onclick: (e) => { if (e.target === box2) box2.remove(); } },
      h('div', { class: 'sheet small' }, h('div', { class: 'row' }, h('h2', null, 'Pinned repos'), h('button', { class: 'btn small', type: 'button', onclick: () => box2.remove() }, 'Close')), h('p', { class: 'muted' }, 'Pick up to 6 public repos to show at the top of your profile.'), list,
        h('p', null, h('button', { class: 'btn primary', type: 'button', onclick: safe(async () => { await api('/me/pins', { method: 'PUT', body: { repos: [...chosen] } }); box2.remove(); toast('Saved.'); onSave(); }) }, 'Save pins'))));
    document.body.append(box2);
  }
  // the grid: a square for every day of the last year, darker for busier days
  function contributionGrid(act) {
    const DAY = 864e5;
    const today = new Date(); today.setUTCHours(0, 0, 0, 0);
    const start = new Date(today.getTime() - 364 * DAY);
    start.setTime(start.getTime() - start.getUTCDay() * DAY); // back to the Sunday
    const weeks = Math.ceil((today.getTime() - start.getTime()) / DAY / 7) + 1;
    const max = Math.max(1, ...Object.values(act.days));
    const level = (n) => (!n ? 0 : n <= Math.ceil(max / 4) ? 1 : n <= Math.ceil(max / 2) ? 2 : n <= Math.ceil((max * 3) / 4) ? 3 : 4);
    const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const grid = h('div', { class: 'cgrid', role: 'img', 'aria-label': act.total + ' contributions in the last year' });
    const months = h('div', { class: 'cmonths' });
    let lastMonth = -1;
    for (let w = 0; w < weeks; w++) {
      const first = new Date(start.getTime() + w * 7 * DAY);
      const m = first.getUTCMonth();
      const label = h('span', null, m !== lastMonth && w < weeks - 1 ? MONTHS[m] : '');
      months.append(label);
      lastMonth = m;
      for (let d = 0; d < 7; d++) {
        const day = new Date(first.getTime() + d * DAY);
        if (day > today) { grid.append(h('span', { class: 'cell none' })); continue; }
        const key = day.toISOString().slice(0, 10);
        const n = act.days[key] || 0;
        grid.append(h('span', { class: 'cell l' + level(n), title: (n ? n + (n === 1 ? ' contribution' : ' contributions') : 'No contributions') + ' on ' + day.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) }));
      }
    }
    months.style.setProperty('--weeks', weeks);
    grid.style.setProperty('--weeks', weeks);
    return h('div', { class: 'cwrap' }, h('div', { class: 'cscroll' }, months, h('div', { class: 'cbody' }, h('div', { class: 'cdays' }, h('span', null), h('span', null, 'Mon'), h('span', null), h('span', null, 'Wed'), h('span', null), h('span', null, 'Fri'), h('span', null)), grid)),
      h('div', { class: 'clegend' }, h('span', { class: 'muted small' }, 'Less'), [0, 1, 2, 3, 4].map((l) => h('span', { class: 'cell l' + l })), h('span', { class: 'muted small' }, 'More')));
  }
  async function makeProfilePage() {
    try { await api('/repos', { method: 'POST', body: { name: me.username, description: 'My profile page', license: 'CC0-1.0' } }); } catch (e) { if (e.status !== 409) throw e; }
    const base = '/r/' + enc(me.username) + '/' + enc(me.username);
    await api(base + '/edit', { method: 'POST', body: { path: 'PROFILE.kd', content: "# Hi, I'm " + me.username + "!\n\nTell people about yourself here. This page is written in Keydown, so **bold**, *italics*, #G#chips# and > quotes all work!\n\n## What I'm making\n\n- Something fun\n- Something useful\n", message: 'Add my profile page' } });
    toast('Profile page made. Now make it yours.');
    go('/' + me.username + '/' + me.username + '/edit?path=PROFILE.kd');
  }

  async function profile(name, tab) {
    const [r, act] = await Promise.all([api('/users/' + enc(name)), api('/users/' + enc(name) + '/activity').catch(() => null)]);
    const u = r.user;
    setTitle(u.username);
    const mineP = me && me.username.toLowerCase() === u.username.toLowerCase();
    if (tab === 'followers' || tab === 'following') {
      const list = await api('/users/' + enc(u.username) + '/' + tab);
      return show(h('div', { class: 'wrap' }, h('h2', null, link('/' + u.username, u.username), ' ', h('span', { class: 'muted' }, tab === 'followers' ? 'Followers' : 'Following')), list.users.length ? h('div', { class: 'box' }, list.users.map((x) => h('div', { class: 'row' }, avatar(x.username), h('div', { class: 'markinfo' }, h('b', null, link('/' + x.username, x.username)), x.bio ? h('div', { class: 'muted small' }, x.bio) : null)))) : h('div', { class: 'empty' }, 'Nobody here yet.')));
    }
    const fbtn = h('button', { class: 'btn' });
    const paintF = () => { fbtn.textContent = u.isFollowing ? 'Following' : 'Follow'; fbtn.className = 'btn' + (u.isFollowing ? '' : ' primary'); };
    fbtn.addEventListener('click', safe(async () => { if (!me) return go('/login'); const f = await api('/users/' + enc(u.username) + '/follow', { method: 'POST' }); u.isFollowing = f.following; u.followers += f.following ? 1 : -1; paintF(); countsEl.replaceWith((countsEl = counts())); }));
    paintF();
    const counts = () => h('p', { class: 'small' }, link('/' + u.username + '?tab=followers', h('b', null, u.followers), ' followers'), ' · ', link('/' + u.username + '?tab=following', h('b', null, u.following), ' following'));
    let countsEl = counts();
    // PROFILE.kd (or README.kd / README.md) from the repo named like the person
    const pageBox = h('div', { class: 'box readme', hidden: true }, h('div', { class: 'hd' }, icon('repo'), h('b', null, 'PROFILE.kd'), h('span', { class: 'grow' }), mineP ? h('a', { class: 'btn small', href: '/' + u.username + '/' + u.username + '/edit?path=PROFILE.kd', 'data-link': true }, 'Edit') : null));
    const pageBody = h('div');
    pageBox.append(pageBody);
    const makeCard = mineP && !u.hasProfileRepo ? h('div', { class: 'box pad16 profilehint' }, h('b', null, 'Make your own profile page.'), h('p', { class: 'muted' }, 'A file called PROFILE.kd in a public repo named ', h('code', null, u.username + '/' + u.username), ' shows up right here, written in Keydown.'), h('button', { class: 'btn primary', type: 'button', onclick: safe(makeProfilePage) }, 'Make my profile page')) : null;
    if (u.hasProfileRepo) {
      (async () => {
        const info = await api('/r/' + enc(u.username) + '/' + enc(u.username));
        const head = info.lines.find((l) => l.name === (info.settings.defaultLine || 'main')) || info.lines[0];
        if (!head) return;
        const { save } = await api('/r/' + enc(u.username) + '/' + enc(u.username) + '/saves/' + head.head);
        const keys = Object.keys(save.tree);
        const file = keys.find((k) => /^profile\.kd$/i.test(k)) || keys.find((k) => /^readme\.kd$/i.test(k)) || keys.find((k) => /^readme(\.md|\.txt)?$/i.test(k));
        if (!file) {
          if (mineP) pageBody.append(h('div', { class: 'pad16' }, h('p', { class: 'muted' }, 'Add a file called PROFILE.kd to ' + u.username + '/' + u.username + ' and it shows here.'), h('a', { class: 'btn primary small', href: '/' + u.username + '/' + u.username + '/edit?path=PROFILE.kd', 'data-link': true }, 'Write PROFILE.kd')));
          pageBox.hidden = !mineP;
          return;
        }
        const b = await api('/r/' + enc(u.username) + '/' + enc(u.username) + '/blob/' + save.tree[file]);
        if (b.enc !== 'utf8') return;
        pageBox.querySelector('b').textContent = file;
        if (/\.kd$/i.test(file)) pageBody.append(await window.KdLite.render(b.content)); else pageBody.append(h('pre', null, b.content));
        pageBox.hidden = false;
      })().catch(() => {});
    }
    const pins = h('div');
    const drawPins = () => put(pins, r.pinned.length ? [h('div', { class: 'pinhead' }, h('h2', null, 'Pinned'), h('span', { class: 'grow' }), mineP ? h('button', { class: 'btn small', type: 'button', onclick: safe(() => pinsDialog(r.repos.filter((x) => !x.private), r.pinned.map((p) => p.name), () => render())) }, 'Customize your pins') : null), h('div', { class: 'pins' }, r.pinned.map((x) => pinCard(x, u.username))), h('div', { class: 'pad' })]
      : mineP && r.repos.some((x) => !x.private) ? h('p', { class: 'muted small' }, 'Show off your best work: ', h('button', { class: 'linkbtn', type: 'button', onclick: safe(() => pinsDialog(r.repos.filter((x) => !x.private), [], () => render())) }, 'pin some repos'), '.') : null);
    drawPins();
    const grid = act ? h('div', { class: 'box cbox' }, h('div', { class: 'hd' }, h('b', null, act.total + (act.total === 1 ? ' contribution' : ' contributions') + ' in the last year'), h('span', { class: 'grow' }), h('span', { class: 'muted small' }, 'Current streak ' + act.current + ' · longest ' + act.longest + (act.private ? ' · includes your private repos' : ''))),
      h('div', { class: 'pad16' }, contributionGrid(act), h('p', { class: 'muted small' }, 'Saves, issues, pull requests and reviews. ' + (act.kinds.saves) + ' saves · ' + act.kinds.issues + ' issues · ' + act.kinds.prs + ' pull requests · ' + act.kinds.reviews + ' reviews'))) : null;
    show(h('div', { class: 'wrap' }, h('div', { class: 'prof' },
      h('aside', null, h('div', { class: 'avwrap' }, avatar(u.username, 'big'), mineP ? h('button', { class: 'btn small avedit', type: 'button', onclick: () => pickPicture(() => render()) }, 'Change picture') : null),
        h('div', { class: 'nm' }, u.username), u.bio ? h('p', null, u.bio) : null,
        mineP ? h('p', null, h('a', { class: 'btn small', href: '/settings', 'data-link': true }, 'Edit profile')) : h('p', null, fbtn), countsEl,
        u.location ? h('p', { class: 'small' }, '📍 ' + u.location) : null, u.website ? h('p', { class: 'small' }, h('a', { href: u.website, target: '_blank', rel: 'noopener noreferrer nofollow ugc' }, u.website.replace(/^https?:\/\//, ''))) : null,
        h('p', { class: 'muted small' }, 'Joined ' + when(u.created)), h('p', null, link('/' + u.username + '?tab=starred', icon('star'), ' Starred repos'))),
      h('section', null, makeCard, pageBox, pins, grid, h('div', { class: 'pad' }),
        h('h2', null, 'Repos ', h('span', { class: 'badge' }, r.repos.length)), r.repos.length ? h('div', { class: 'rlist' }, r.repos.map((x) => repoItem(x, u.username))) : h('div', { class: 'empty' }, 'No public repos yet.')))));
  }

  // ----- one repo
  const treeLevel = (tree, dir) => {
    const prefix = dir ? dir + '/' : '';
    const dirs = new Set();
    const files = [];
    for (const k of Object.keys(tree)) {
      if (!k.startsWith(prefix)) continue;
      const rest = k.slice(prefix.length);
      const i = rest.indexOf('/');
      if (i < 0) files.push({ name: rest, path: k, hash: tree[k] });
      else dirs.add(rest.slice(0, i));
    }
    return { dirs: [...dirs].sort(), files: files.sort((a, b) => a.name.localeCompare(b.name)) };
  };

  async function loadRepo(owner, name) {
    const info = await api('/r/' + enc(owner) + '/' + enc(name));
    const params = q();
    const wanted = (info.settings && info.settings.defaultLine) || 'main';
    const lineName = params.get('line') || (info.lines.find((l) => l.name === wanted) ? wanted : info.lines.find((l) => l.name === 'main') ? 'main' : info.lines[0] ? info.lines[0].name : 'main');
    const lineRow = info.lines.find((l) => l.name === lineName);
    const at = params.get('at') || (lineRow ? lineRow.head : null);
    return { info, lineName, at, base: '/' + owner + '/' + name };
  }

  // the band at the top of every repo page: its name, Star, and the tabs
  function repoHeader(ctx, tab) {
    const { info, lineName, base } = ctx;
    const r = info.repo;
    const count = h('span', { class: 'btn small' }, String(info.stars));
    const starLabel = h('span');
    const starHolder = h('span', { class: 'ico' }, icon('star'));
    const star = h('button', { class: 'btn small', onclick: async () => {
      if (!me) return go('/login');
      const s = await api(base.replace(/^\//, '/r/') + '/star', { method: 'POST' }).catch((e) => toast(e.message));
      if (!s) return;
      info.starred = s.starred;
      info.stars += s.starred ? 1 : -1;
      paint();
    } }, starHolder, starLabel);
    const paint = () => {
      put(starHolder, icon('star', info.starred ? 'solid' : ''));
      starLabel.textContent = info.starred ? ' Starred' : ' Star';
      count.textContent = String(info.stars);
    };
    paint();
    const watchLabel = h('span');
    const watchBtn = h('button', { class: 'btn small', type: 'button', title: 'Get a notification for new issues and pull requests', onclick: safe(async () => {
      if (!me) return go('/login');
      const w = await api(base.replace(/^\//, '/r/') + '/watch', { method: 'POST' });
      info.watching = w.watching; info.watchers += w.watching ? 1 : -1; paintW();
    }) }, icon('eye'), watchLabel);
    const paintW = () => { watchLabel.textContent = (info.watching ? ' Watching ' : ' Watch ') + (info.watchers || 0); };
    paintW();
    const tabLink = (id, label, ic, href) => h('a', { href, 'data-link': true, class: tab === id ? 'on' : '' }, icon(ic), label);
    return h('div', { class: 'rtop' }, h('div', { class: 'in' },
      h('div', { class: 'rtitle' }, icon('repo'), link('/' + r.owner, r.owner), h('span', { class: 'sl' }, '/'), link(base, r.name), h('span', { class: 'badge' }, r.private ? 'Private' : 'Public'),
        h('div', { class: 'acts' }, watchBtn, info.isOwner ? null : h('button', { class: 'btn small', type: 'button', title: 'Tell the admins about a problem with this repo', onclick: safe(async () => { if (!me) return go('/login'); const reason = prompt('What is wrong with this repo? (a few words)'); if (!reason) return; await api('/reports', { method: 'POST', body: { owner: r.owner, repo: r.name, reason } }); toast('Thank you. The admins will take a look.'); }) }, 'Report'), h('span', { class: 'btn-group' }, h('button', { class: 'btn small', type: 'button', title: 'Make your own copy', onclick: safe(() => forkRepo(info)) }, icon('fork'), ' Fork'), h('span', { class: 'btn small' }, String(info.forks || 0))), h('span', { class: 'btn-group' }, star, count))),
      info.forkedFrom ? h('div', { class: 'muted small forkline' }, 'forked from ', link('/' + info.forkedFrom.owner + '/' + info.forkedFrom.name, info.forkedFrom.owner + '/' + info.forkedFrom.name)) : null,
      h('nav', { class: 'utabs' },
        tabLink('files', 'Files', 'code', base + qs({ line: lineName })),
        h('a', { href: base + '/pulls', 'data-link': true, class: tab === 'pulls' ? 'on' : '' }, icon('pr'), 'Pull requests', info.openPulls ? h('span', { class: 'badge' }, info.openPulls) : null),
        h('a', { href: base + '/issues', 'data-link': true, class: tab === 'issues' ? 'on' : '' }, icon('issue'), 'Issues', info.openIssues ? h('span', { class: 'badge' }, info.openIssues) : null),
        tabLink('saves', 'Saves', 'history', base + '/saves' + qs({ line: lineName })),
        tabLink('marks', 'Marks', 'tag', base + '/marks' + qs({ line: lineName })),
        tabLink('insights', 'Insights', 'insights', base + '/insights' + qs({ line: lineName })),
        info.isOwner ? tabLink('settings', 'Settings', 'gear', base + '/settings') : null)));
  }
  const repoPage = (ctx, tab, ...content) => show(repoHeader(ctx, tab), h('div', { class: 'wrap' }, ...content));

  function lineSelect(ctx, tab) {
    const { info, lineName, base } = ctx;
    const sel = h('select', { 'aria-label': 'Line', onchange: () => go(base + (tab === 'saves' ? '/saves' : '') + qs({ line: sel.value })) }, (info.lines.length ? info.lines : [{ name: 'main' }]).map((l) => h('option', { value: l.name, selected: l.name === lineName }, l.name)));
    return h('span', { class: 'linebtn' }, icon('branch'), sel);
  }
  function codeMenu(ctx) {
    const cmd = 'mint get ' + ctx.info.repo.owner + '/' + ctx.info.repo.name;
    return h('details', { class: 'dd' }, h('summary', { class: 'btn primary small' }, icon('code'), 'Get this repo'),
      h('div', { class: 'pop' }, h('h3', null, 'Copy it with Mint'),
        h('div', { class: 'copyrow' }, h('input', { readonly: true, value: cmd, 'aria-label': 'Command' }), h('button', { class: 'btn small', onclick: () => copy(cmd) }, icon('copy'), 'Copy')),
        h('p', { class: 'muted small' }, 'Get the mint tool from the Learn Mint page, then run this in a terminal.'),
        h('button', { class: 'btn small', type: 'button', onclick: safe(() => downloadZip(ctx.info.repo.owner, ctx.info.repo.name, ctx.at, '')) }, 'Download ZIP')));
  }

  async function repoFiles(owner, name) {
    const ctx = await loadRepo(owner, name);
    setTitle(owner + '/' + name);
    const { info, lineName, at, base } = ctx;
    const dir = (q().get('dir') || '').replace(/^\/|\/$/g, '');
    const about = h('aside', { class: 'about' },
      h('div', { class: 'sec' }, h('h3', null, 'About'), h('p', { class: info.repo.description ? '' : 'muted' }, info.repo.description || 'No description yet.'),
        h('ul', null, h('li', null, icon('star'), info.stars + (info.stars === 1 ? ' star' : ' stars')), h('li', null, icon('branch'), info.lines.length + (info.lines.length === 1 ? ' line' : ' lines')), h('li', null, icon('history'), 'Made ' + when(info.repo.created))),
        info.isOwner ? h('p', null, h('a', { href: base + '/settings', 'data-link': true }, 'Edit details')) : null),
      info.repo && (info.topics.length || info.settings.website) ? h('div', { class: 'sec' }, info.settings.website ? h('p', null, h('a', { href: info.settings.website, target: '_blank', rel: 'noopener noreferrer nofollow ugc' }, info.settings.website.replace(/^https?:\/\//, ''))) : null, info.topics.length ? h('div', null, info.topics.map((t) => h('a', { class: 'topic', href: '/explore?topic=' + enc(t), 'data-link': true }, t))) : null) : null,
      info.lines.length > 1 ? h('div', { class: 'sec' }, h('h3', null, 'Lines'), h('ul', null, info.lines.map((l) => h('li', null, icon('branch'), link(base + qs({ line: l.name }), l.name))))) : null);
    if (!at) {
      repoPage(ctx, 'files', h('div', { class: 'rbody' }, h('div', null, box(h('div', { class: 'empty' },
        h('h2', null, 'This repo is empty.'),
        info.isWriter ? h('p', null, h('a', { class: 'btn primary', href: base + '/edit' + qs({ line: lineName, path: 'README.md' }), 'data-link': true }, icon('plus'), 'Add a file here')) : null,
        info.isWriter ? h('p', { class: 'muted' }, 'or send your first save from your computer:') : null,
        info.isWriter ? h('pre', { class: 'box pad16' }, 'mint init ' + owner + '/' + name + '\nmint save "first save"\nmint send') : null)), ), about));
      return;
    }
    const { save } = await api('/r/' + enc(owner) + '/' + enc(name) + '/saves/' + at);
    const { dirs, files } = treeLevel(save.tree, dir);
    // the license (found by reading the LICENSE file) and what the files are made of
    const aboutList = about.querySelector('ul');
    if (info.forks) aboutList.append(h('li', null, icon('fork'), info.forks + (info.forks === 1 ? ' fork' : ' forks')));
    const licFile = Object.keys(save.tree).find((k) => /^(license|licence|copying)(\.[a-z]+)?$/i.test(k));
    if (licFile) {
      const li = h('li', null, icon('law'), link(base + '/file' + qs({ line: lineName, at: q().get('at'), path: licFile }), 'License'));
      aboutList.append(li);
      Promise.all([api('/r/' + enc(owner) + '/' + enc(name) + '/blob/' + save.tree[licFile]), loadLicenses()]).then(([b, lics]) => {
        const l = b.enc === 'utf8' ? detectLicense(b.content, lics) : null;
        if (l) li.replaceChildren(icon('law'), link(base + '/file' + qs({ line: lineName, at: q().get('at'), path: licFile }), l.name));
      }).catch(() => {});
    }
    const langSec = h('div', { class: 'sec', hidden: true }, h('h3', null, 'Made with'));
    about.append(langSec);
    api('/r/' + enc(owner) + '/' + enc(name) + '/stats?at=' + at).then((st) => {
      if (!st.languages.length) return;
      const bar = h('div', { class: 'langbar', role: 'img', 'aria-label': st.languages.map((x) => x.name + ' ' + x.pct + '%').join(', ') }, st.languages.map((x, i) => { const seg = h('span'); seg.style.width = x.pct + '%'; seg.style.background = LANG_COLORS[i % LANG_COLORS.length]; return seg; }));
      langSec.append(bar, h('ul', { class: 'langlist' }, st.languages.map((x, i) => { const dot = h('i'); dot.style.background = LANG_COLORS[i % LANG_COLORS.length]; return h('li', null, dot, h('b', null, x.name), h('span', { class: 'muted' }, ' ' + x.pct + '%')); })));
      langSec.hidden = false;
    }).catch(() => {});
    const keep = { line: lineName, at: q().get('at') };
    const banner = info.settings.archived ? h('div', { class: 'notice' }, icon('archive'), ' This repo is archived. It is read-only now: no new saves, but you can still read, fork and star it.')
      : !info.settings.license ? h('div', { class: 'notice' }, icon('lock'), ' Every repo needs a license (CC0-1.0 or Unlicense) and this one has none yet, so no new saves can be added. ', info.isOwner ? link(base + '/settings', 'Pick a license in the settings.') : 'Only the owner can pick one.') : null;
    const crumbs = h('div', { class: 'crumbs' }, link(base + qs(keep), name));
    let acc = '';
    dir.split('/').filter(Boolean).forEach((part, i, all) => {
      acc += (acc ? '/' : '') + part;
      crumbs.append(h('span', { class: 'sep' }, '/'), i === all.length - 1 ? h('b', null, part) : link(base + qs({ ...keep, dir: acc }), part));
    });
    const rows = [];
    if (dir) rows.push(h('tr', null, h('td', { class: 'ico' }), h('td', null, link(base + qs({ ...keep, dir: dir.split('/').slice(0, -1).join('/') }), '..'))));
    dirs.forEach((d) => rows.push(h('tr', null, h('td', { class: 'ico' }, icon('folder', 'fold')), h('td', null, link(base + qs({ ...keep, dir: (dir ? dir + '/' : '') + d }), d)))));
    files.forEach((f) => rows.push(h('tr', null, h('td', { class: 'ico' }, icon('file')), h('td', null, link(base + '/file' + qs({ ...keep, path: f.path }), f.name)))));
    const readme = files.find((f) => /^readme\.kd$/i.test(f.name)) || files.find((f) => /^readme(\.md|\.txt)?$/i.test(f.name));
    const readmeBody = h('div');
    const readmeBox = h('div', { class: 'box readme', hidden: true, style: null }, h('div', { class: 'hd' }, icon('repo'), h('b', null, readme ? readme.name : 'README')), readmeBody);
    if (readme) {
      api('/r/' + enc(owner) + '/' + enc(name) + '/blob/' + readme.hash).then((b) => {
        if (b.enc !== 'utf8') return;
        if (/\.kd$/i.test(readme.name)) {
          return window.KdLite.render(b.content).then((out) => {
            readmeBody.replaceChildren(out);
            readmeBox.hidden = false;
          });
        }
        readmeBody.append(h('pre', null, b.content));
        readmeBox.hidden = false;
      }).catch(() => {});
    }
    const originalTable = rows.length ? h('table', { class: 'files' }, rows) : h('div', { class: 'empty' }, 'This folder is empty.');
    const tableHolder = h('div', null, originalTable);
    const gof = h('input', { class: 'gof', type: 'search', placeholder: 'Go to file...', 'aria-label': 'Go to file', autocomplete: 'off' });
    gof.addEventListener('input', () => {
      const v = gof.value.trim().toLowerCase();
      if (!v) return put(tableHolder, originalTable);
      const hits = Object.keys(save.tree).filter((p) => p.toLowerCase().includes(v)).sort().slice(0, 60);
      put(tableHolder, hits.length ? h('table', { class: 'files' }, hits.map((p) => h('tr', null, h('td', { class: 'ico' }, icon('file')), h('td', null, link(base + '/file' + qs({ ...keep, path: p }), p))))) : h('div', { class: 'empty' }, 'No file matches that.'));
    });
    repoPage(ctx, 'files', h('div', { class: 'rbody' },
      h('div', null,
        banner,
        h('div', { class: 'toolbar' }, lineSelect(ctx, 'files'), h('a', { class: 'meta', href: base + '/saves' + qs({ line: lineName }), 'data-link': true }, icon('history'), 'Saves'), gof, h('a', { class: 'btn small', href: base + '/search' + qs({ line: lineName }), 'data-link': true, title: 'Search inside the files' }, icon('search'), 'Search code'), h('span', { class: 'grow' }), info.settings.template ? h('button', { class: 'btn small', type: 'button', onclick: safe(async () => { if (!me) return go('/login'); const n = prompt('Name for your new repo (made from this template):', name); if (!n) return; const g = await api('/r/' + enc(owner) + '/' + enc(name) + '/generate', { method: 'POST', body: { name: n } }); toast('Made it.'); go('/' + g.owner + '/' + g.name); }) }, 'Use this template') : null,
          info.isWriter && !q().get('at') ? h('a', { class: 'btn small', href: base + '/edit' + qs({ line: lineName, path: dir ? dir + '/' : '' }), 'data-link': true }, icon('plus'), 'Add file') : null, codeMenu(ctx)),
        crumbs,
        box(
          h('div', { class: 'hd' }, h('div', { class: 'latest', style: null },
            avatar(save.author), h('b', null, link('/' + save.author, save.author)),
            h('span', { class: 'msg' }, save.message),
            h('span', { class: 'rt' }, h('a', { class: 'sha', href: base + '/save/' + save.id + qs({ line: lineName }), 'data-link': true }, save.id.slice(0, 8)), h('span', { class: 'muted small' }, ago(save.time))))),
          tableHolder),
        h('div', { class: 'pad' }), readmeBox),
      about));
  }

  async function repoFile(owner, name) {
    const ctx = await loadRepo(owner, name);
    const { info, lineName, at, base } = ctx;
    const path = q().get('path') || '';
    if (!at) return go(base, true);
    const { save } = await api('/r/' + enc(owner) + '/' + enc(name) + '/saves/' + at);
    const hash = save.tree[path];
    setTitle(path + ' · ' + owner + '/' + name);
    const keep = { line: lineName, at: q().get('at') };
    const parts = path.split('/');
    const crumbs = h('div', { class: 'crumbs' }, link(base + qs(keep), name));
    let acc = '';
    parts.forEach((p, i) => {
      acc += (acc ? '/' : '') + p;
      crumbs.append(h('span', { class: 'sep' }, '/'), i < parts.length - 1 ? link(base + qs({ ...keep, dir: acc }), p) : h('b', null, p));
    });
    if (!hash) return repoPage(ctx, 'files', crumbs, box(h('div', { class: 'empty' }, 'That file is not in this save.')));
    const b = await api('/r/' + enc(owner) + '/' + enc(name) + '/blob/' + hash);
    const tools = h('div', { class: 'fhead' });
    let body;
    const ext = (path.split('.').pop() || '').toLowerCase();
    const mime = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }[ext];
    let info2 = bytes(b.size);
    let viewSwitch = null;
    if (b.enc === 'utf8') {
      const lines = b.content.split('\n');
      if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
      info2 = lines.length + ' lines · ' + bytes(b.size);
      const source = h('div', { class: 'code' }, h('table', null, lines.map((t, i) => h('tr', { id: 'L' + (i + 1) }, h('td', { class: 'n' }, h('a', { href: '#L' + (i + 1) }, i + 1)), h('td', null, t)))));
      body = source;
      setTimeout(() => { const t2 = document.getElementById(location.hash.slice(1)); if (t2 && /^L\d+$/.test(t2.id)) t2.scrollIntoView({ block: 'center' }); }, 60);
      if (/\.kd$/i.test(path)) {
        const rendered = h('div', { class: 'kd-body' }, h('p', { class: 'muted' }, 'Drawing it...'));
        window.KdLite.render(b.content).then((out) => rendered.replaceChildren(out)).catch((e) => rendered.replaceChildren(h('p', { class: 'muted' }, e.message)));
        source.hidden = true;
        const bR = h('button', { type: 'button', 'aria-pressed': 'true' }, 'Rendered');
        const bS = h('button', { type: 'button', 'aria-pressed': 'false' }, 'Source');
        const flip = (r) => {
          rendered.hidden = !r;
          source.hidden = r;
          bR.setAttribute('aria-pressed', String(r));
          bS.setAttribute('aria-pressed', String(!r));
        };
        bR.addEventListener('click', () => flip(true));
        bS.addEventListener('click', () => flip(false));
        viewSwitch = h('span', { class: 'fview' }, bR, bS);
        body = h('div', null, rendered, source);
      }
    } else if (mime) body = h('img', { class: 'pic', alt: path, src: 'data:' + mime + ';base64,' + b.content });
    else body = h('div', { class: 'empty' }, 'This is a binary file, so there is nothing to show. Get it with the mint tool.');
    tools.append(h('b', null, parts[parts.length - 1]), h('span', { class: 'muted small' }, info2), h('span', { class: 'grow' }), ...(viewSwitch ? [viewSwitch] : []), h('a', { class: 'btn small', href: base + '/history' + qs({ line: lineName, path }), 'data-link': true }, icon('history'), 'History'), h('a', { class: 'btn small', href: base + '/record' + qs({ line: lineName, at: q().get('at'), path }), 'data-link': true, title: 'Which save wrote each line' }, icon('history'), 'Record'), h('button', { class: 'btn small', type: 'button', onclick: () => saveBytes(parts[parts.length - 1], blobBytes(b), b.enc === 'utf8' ? 'text/plain' : mime || 'application/octet-stream') }, 'Download'));
    if (info.isWriter && !q().get('at') && b.enc === 'utf8') {
      tools.append(h('a', { class: 'btn small', href: base + '/edit' + qs({ line: lineName, path }), 'data-link': true }, 'Edit'));
      let sure = false;
      const del = h('button', { class: 'btn danger small', onclick: async () => {
        if (!sure) { sure = true; del.textContent = 'Click again to delete'; return; }
        await api('/r/' + enc(owner) + '/' + enc(name) + '/edit', { method: 'POST', body: { line: lineName, path, remove: true } }).catch((e) => toast(e.message));
        toast('Deleted.');
        go(base + qs({ line: lineName }));
      } }, 'Delete');
      tools.append(del);
    }
    repoPage(ctx, 'files', h('div', { class: 'toolbar' }, lineSelect(ctx, 'files')), crumbs, box(h('div', { class: 'hd' }, tools), body));
  }

  async function repoEdit(owner, name) {
    const ctx = await loadRepo(owner, name);
    const { info, lineName, base } = ctx;
    if (!info.isWriter) return go(base, true);
    const startPath = q().get('path') || '';
    const isNew = !startPath || startPath.endsWith('/') || !ctx.at;
    let text = '';
    if (!isNew && ctx.at) {
      const { save } = await api('/r/' + enc(owner) + '/' + enc(name) + '/saves/' + ctx.at);
      if (save.tree[startPath]) {
        const b = await api('/r/' + enc(owner) + '/' + enc(name) + '/blob/' + save.tree[startPath]);
        if (b.enc !== 'utf8') return go(base, true);
        text = b.content;
      }
    }
    setTitle('Edit · ' + owner + '/' + name);
    const err = errBox();
    const pathIn = h('input', { id: 'pa', value: startPath, placeholder: 'folder/file.txt', maxlength: 300, required: true, autocomplete: 'off' });
    const area = h('textarea', { id: 'tx', spellcheck: 'false', value: text });
    area.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        area.setRangeText('  ', area.selectionStart, area.selectionEnd, 'end');
      }
    });
    const msg = h('input', { id: 'ms', maxlength: 200, placeholder: isNew ? 'Add a file' : 'Update ' + startPath, autocomplete: 'off' });

    // the Keydown editor: shows up when the file name ends in .kd (Source / View / Visual)
    let kdOn = false;
    let mode = 'source';
    let ed = null;
    const view = h('div', { class: 'box kdview', hidden: true });
    const visual = h('div', { class: 'box kdvisual', contenteditable: 'true', role: 'textbox', 'aria-multiline': 'true', 'aria-label': 'Keydown visual editor', hidden: true });
    const modeBtns = {};
    const bar = h('div', { class: 'kdbar', role: 'group', 'aria-label': 'Editing mode', hidden: true }, ['view', 'visual', 'source'].map((m) =>
      (modeBtns[m] = h('button', { type: 'button', 'aria-pressed': 'false', onclick: () => setMode(m).catch((e) => toast(e.message)) }, { view: 'View', visual: 'Visual', source: 'Source' }[m]))));
    const hint = h('p', { class: 'muted small kdhint', hidden: true }, 'Source is the plain Keydown text, View shows it finished, and Visual lets you type on the finished page.');
    const startBtn = h('button', { class: 'btn small', type: 'button', hidden: true, onclick: () => startKd().catch((e) => toast(e.message)) }, '\u2728 Start the Keydown editor');
    const licBtn = h('button', { class: 'btn small', type: 'button', hidden: true, onclick: safe(() => licenseDialog((text) => { if (area.value.trim() && !confirm('Replace what is in the box with the license?')) return; area.value = text; toast('License added.'); })) }, icon('file'), 'License templates');
    const isKdPath = () => /\.kd$/i.test(pathIn.value.trim());
    const paintKd = () => {
      licBtn.hidden = !/licen[sc]e/i.test(pathIn.value);
      startBtn.hidden = kdOn || !isKdPath();
      if (kdOn && !isKdPath()) stopKd();
    };
    async function setMode(m) {
      if (mode === 'visual' && ed) area.value = ed.getText();
      mode = m;
      area.hidden = m !== 'source';
      view.hidden = m !== 'view';
      visual.hidden = m !== 'visual';
      Object.keys(modeBtns).forEach((k) => modeBtns[k].setAttribute('aria-pressed', String(k === m)));
      if (m === 'view') view.replaceChildren(await window.KdLite.render(area.value));
      if (m === 'visual') {
        const K = await window.KdLite.load();
        if (ed) ed.destroy();
        visual.replaceChildren();
        ed = K.editor(visual);
        if (!visual.dataset.watched) { visual.dataset.watched = '1'; window.KdLite.watch(visual); }
        ed.setText(area.value);
        visual.focus();
      }
    }
    async function startKd() {
      await window.KdLite.load();
      kdOn = true;
      bar.hidden = false;
      hint.hidden = false;
      startBtn.hidden = true;
      await setMode('visual');
    }
    function stopKd() {
      if (mode === 'visual' && ed) area.value = ed.getText();
      kdOn = false;
      bar.hidden = true;
      hint.hidden = true;
      mode = 'source';
      area.hidden = false;
      view.hidden = true;
      visual.hidden = true;
      if (ed) { ed.destroy(); ed = null; }
      paintKd();
    }
    pathIn.addEventListener('input', paintKd);
    paintKd();

    repoPage(ctx, 'files', h('form', { class: 'formpage wide', onsubmit: guard(err, async () => {
      if (mode === 'visual' && ed) area.value = ed.getText();
      const path = pathIn.value.trim();
      await api('/r/' + enc(owner) + '/' + enc(name) + '/edit', { method: 'POST', body: { line: lineName, path, content: area.value, message: msg.value || (isNew ? 'Add ' + path : 'Update ' + path) } });
      toast('Saved.');
      go(base + '/file' + qs({ line: lineName, path }));
    }) },
      h('h2', null, isNew ? 'Add a new file' : 'Edit file'),
      h('label', { for: 'pa' }, 'File path'), pathIn,
      h('p', { class: 'muted small kdhint' }, 'Tips: a name ending in .kd (like README.kd) is a Keydown file, and a name with "license" in it gets a License templates button.'),
      h('label', { for: 'tx' }, 'Contents'), h('div', { class: 'tools' }, startBtn, licBtn), bar, hint, area, view, visual,
      h('label', { for: 'ms' }, 'Save message'), msg,
      err,
      h('p', null, h('button', { class: 'btn primary', type: 'submit' }, 'Save to line "' + lineName + '"'), ' ', h('a', { class: 'btn', href: base + qs({ line: lineName }), 'data-link': true }, 'Cancel'))));
    (isNew ? pathIn : area).focus();
  }

  async function repoSaves(owner, name) {
    const ctx = await loadRepo(owner, name);
    const { lineName, base } = ctx;
    setTitle('Saves · ' + owner + '/' + name);
    const r = await api('/r/' + enc(owner) + '/' + enc(name) + '/saves' + qs({ line: lineName, limit: 100 }));
    const out = [];
    let day = '';
    r.saves.forEach((s) => {
      const d = when(s.time);
      if (d !== day) {
        day = d;
        out.push(h('div', { class: 'day' }, 'Saves on ' + d));
      }
      out.push(h('div', { class: 'row' },
        h('div', null, h('a', { class: 'msg', href: base + '/save/' + s.id + qs({ line: lineName }), 'data-link': true }, s.message), h('span', { class: 'meta' }, h('b', null, s.author), ' saved ' + ago(s.time))),
        h('div', { class: 'meta' }, h('a', { class: 'btn small', href: base + '/save/' + s.id + qs({ line: lineName }), 'data-link': true }, h('span', { class: 'sha' }, s.id.slice(0, 8))), h('a', { class: 'btn small', href: base + qs({ line: lineName, at: s.id }), 'data-link': true, title: 'Browse the files at this save' }, icon('code')))));
    });
    repoPage(ctx, 'saves', h('div', { class: 'toolbar' }, lineSelect(ctx, 'saves')), r.saves.length ? box(h('div', { class: 'saves' }, out)) : box(h('div', { class: 'empty' }, 'No saves on this line yet.')));
  }

  async function repoSave(owner, name, id) {
    const ctx = await loadRepo(owner, name);
    const { lineName, base } = ctx;
    const r = await api('/r/' + enc(owner) + '/' + enc(name) + '/saves/' + enc(id));
    const s = r.save;
    const before = s.parent ? (await api('/r/' + enc(owner) + '/' + enc(name) + '/saves/' + s.parent)).save.tree : {};
    const rows = [];
    Object.keys(s.tree).sort().forEach((k) => {
      if (!(k in before)) rows.push(['new', k]);
      else if (before[k] !== s.tree[k]) rows.push(['changed', k]);
    });
    Object.keys(before).sort().forEach((k) => { if (!(k in s.tree)) rows.push(['removed', k]); });
    setTitle(s.message);
    repoPage(ctx, 'saves',
      box(h('div', { class: 'hd' }, h('h2', { style: null }, s.message)), h('div', { class: 'row' }, avatar(s.author), h('b', null, link('/' + s.author, s.author)), h('span', { class: 'muted' }, 'saved ' + ago(s.time)), h('span', { class: 'grow' }),
        s.parent ? h('span', { class: 'muted small' }, 'after ', link(base + '/save/' + s.parent + qs({ line: lineName }), s.parent.slice(0, 8))) : h('span', { class: 'muted small' }, 'the very first save'),
        h('code', { class: 'sha' }, s.id.slice(0, 12)), h('a', { class: 'btn small', href: base + qs({ line: lineName, at: s.id }), 'data-link': true }, icon('code'), 'Browse files'))),
      h('div', { class: 'pad' }),
      rows.length ? diffPanel({ files: rows.map(([t, k]) => ({ kind: t, path: k, oldHash: before[k], newHash: s.tree[k], href: t === 'removed' ? null : base + '/file' + qs({ line: lineName, at: s.id, path: k }) })), getText: (hash) => textOf(owner, name, hash) }) : box(h('div', { class: 'empty' }, 'No file changes in this save.')));
  }

  // ---------- forking, marks, issues, history ----------
  async function forkRepo(info) {
    if (!me) return go('/login');
    const owner = info.repo.owner, name = info.repo.name;
    let target = name;
    for (;;) {
      try {
        let pick = '';
        if (!info.settings.license) { pick = (prompt('This repo has no license yet. Pick one for your copy: CC0-1.0 or Unlicense', 'CC0-1.0') || '').trim(); if (!pick) return; }
        const r = await api('/r/' + enc(owner) + '/' + enc(name) + '/fork', { method: 'POST', body: { name: target, license: pick } });
        toast('Forked.');
        return go('/' + r.owner + '/' + r.name);
      } catch (e) {
        if (e.status === 409) {
          const n = prompt('You already have a repo with that name. Pick a different name for your fork:', target + '-2');
          if (!n) return;
          target = n.trim();
          continue;
        }
        return toast(e.message);
      }
    }
  }

  async function repoMarks(owner, name) {
    const ctx = await loadRepo(owner, name);
    const { info, lineName, base } = ctx;
    setTitle('Marks · ' + owner + '/' + name);
    const r = await api('/r/' + enc(owner) + '/' + enc(name) + '/marks');
    const err = errBox();
    const nameIn = h('input', { id: 'mn', maxlength: 40, placeholder: 'v1.0', autocomplete: 'off', 'aria-label': 'Mark name' });
    const msgIn = h('input', { id: 'mm', maxlength: 200, placeholder: 'What is this version? (optional)', autocomplete: 'off', 'aria-label': 'Mark message' });
    repoPage(ctx, 'marks',
      info.isWriter ? h('form', { class: 'box pad16 markform', onsubmit: guard(err, async () => {
        await api('/r/' + enc(owner) + '/' + enc(name) + '/marks', { method: 'POST', body: { name: nameIn.value, message: msgIn.value, line: lineName } });
        toast('Marked.');
        render();
      }) }, h('b', null, 'Put a mark on the newest save of "' + lineName + '"'), h('div', { class: 'row2' }, nameIn, msgIn, h('button', { class: 'btn primary small', type: 'submit' }, icon('tag'), 'Make mark')), h('p', { class: 'muted small' }, 'A mark is a name for one save, like a version number. It never moves.'), err) : null,
      h('div', { class: 'pad' }),
      r.marks.length ? box(h('div', { class: 'hd' }, h('b', null, r.marks.length + (r.marks.length === 1 ? ' mark' : ' marks'))), r.marks.map((m) =>
        h('div', { class: 'row' }, icon('tag'), h('div', { style: null, class: 'markinfo' }, h('b', null, m.name), h('div', { class: 'muted small' }, (m.message ? m.message + ' · ' : '') + 'save ' + m.save_id.slice(0, 8) + (m.save_message ? ' "' + m.save_message + '"' : '') + ' · ' + ago(m.created))),
          h('span', { class: 'grow' }), h('a', { class: 'btn small', href: base + qs({ line: lineName, at: m.save_id }), 'data-link': true }, icon('code'), 'Browse'),
          h('button', { class: 'btn small', type: 'button', onclick: safe(() => downloadZip(owner, name, m.save_id, m.name)) }, 'ZIP'),
          info.isWriter ? h('button', { class: 'btn danger small', type: 'button', onclick: safe(async () => { if (!confirm('Remove the mark ' + m.name + '? The save stays.')) return; await api('/r/' + enc(owner) + '/' + enc(name) + '/marks/' + enc(m.name), { method: 'DELETE' }); render(); }) }, 'Remove') : null)))
        : box(h('div', { class: 'empty' }, h('h2', null, 'No marks yet'), h('p', null, 'Marks name special saves, like releases.'))));
  }

  async function repoIssues(owner, name) {
    const ctx = await loadRepo(owner, name);
    const { base } = ctx;
    const sp = q();
    const state = sp.get('state') === 'closed' ? 'closed' : 'open';
    const filters = { label: sp.get('label'), assignee: sp.get('assignee'), q: sp.get('q') };
    setTitle('Issues · ' + owner + '/' + name);
    const [r, lb] = await Promise.all([api('/r/' + enc(owner) + '/' + enc(name) + '/issues' + qs({ state, ...filters })), api('/r/' + enc(owner) + '/' + enc(name) + '/labels')]);
    const labelSel = h('select', { 'aria-label': 'Filter by label', onchange: () => go(base + '/issues' + qs({ state, label: labelSel.value, q: filters.q })) }, h('option', { value: '' }, 'All labels'), lb.labels.map((l) => h('option', { value: l.name, selected: l.name === filters.label }, l.name)));
    const search = h('input', { type: 'search', placeholder: 'Search issues', value: filters.q || '', 'aria-label': 'Search issues' });
    repoPage(ctx, 'issues',
      h('div', { class: 'toolbar' }, h('span', { class: 'fview' }, h('button', { type: 'button', 'aria-pressed': String(state === 'open'), onclick: () => go(base + '/issues' + qs({ ...filters })) }, r.open + ' open'), h('button', { type: 'button', 'aria-pressed': String(state === 'closed'), onclick: () => go(base + '/issues' + qs({ ...filters, state: 'closed' })) }, r.closed + ' closed')),
        h('form', { class: 'toolbar', onsubmit: (e) => { e.preventDefault(); go(base + '/issues' + qs({ state, label: filters.label, q: search.value.trim() })); } }, search), labelSel, h('span', { class: 'grow' }),
        h('a', { class: 'btn small', href: base + '/labels', 'data-link': true }, icon('tag'), 'Labels'), h('a', { class: 'btn primary small', href: base + '/issues/new', 'data-link': true }, icon('plus'), 'New issue')),
      filters.label || filters.assignee || filters.q ? h('p', { class: 'muted small' }, 'Filtering. ', link(base + '/issues', 'Clear filters')) : null,
      r.issues.length ? box(r.issues.map((i) => h('div', { class: 'row' }, icon('issue', i.state === 'open' ? 'open' : 'closed'), h('div', { class: 'markinfo' }, h('a', { class: 'ititle', href: base + '/issues/' + i.number, 'data-link': true }, i.title), i.labels.map(labelChip), h('div', { class: 'muted small' }, '#' + i.number + ' opened ' + ago(i.created) + ' by ' + i.author)),
        h('span', { class: 'grow' }), i.assignees.map((a) => Object.assign(avatar(a, 'small'), { title: 'Assigned to ' + a })), i.comments ? h('span', { class: 'meta' }, icon('comment'), i.comments) : null)))
        : box(h('div', { class: 'empty' }, h('h2', null, state === 'open' ? 'No open issues' : 'No closed issues'), h('p', null, 'Found a bug or have an idea? Tell the owner.'))));
  }

  async function repoIssueNew(owner, name) {
    const ctx = await loadRepo(owner, name);
    const { base } = ctx;
    if (!me) return go('/login', true);
    setTitle('New issue · ' + owner + '/' + name);
    const err = errBox();
    const title = h('input', { id: 'it', maxlength: 120, required: true, autocomplete: 'off', placeholder: 'A short title' });
    const body = h('textarea', { id: 'ib', maxlength: 5000, 'aria-label': 'Details', placeholder: 'What happened? What did you expect? (plain text)' });
    repoPage(ctx, 'issues', h('form', { class: 'formpage wide', onsubmit: guard(err, async () => {
      const r = await api('/r/' + enc(owner) + '/' + enc(name) + '/issues', { method: 'POST', body: { title: title.value, body: body.value } });
      go(base + '/issues/' + r.number);
    }) }, h('h2', null, 'New issue'), h('label', { for: 'it' }, 'Title'), title, h('label', { for: 'ib' }, 'Details'), body, err, h('p', null, h('button', { class: 'btn primary', type: 'submit' }, 'Make issue'), ' ', h('a', { class: 'btn', href: base + '/issues', 'data-link': true }, 'Cancel'))));
    title.focus();
  }
  async function repoIssue(owner, name, num) {
    const ctx = await loadRepo(owner, name);
    const { base } = ctx;
    const apiBase = '/r/' + enc(owner) + '/' + enc(name);
    const r = await api(apiBase + '/issues/' + enc(num));
    const i = r.issue;
    setTitle(i.title + ' · ' + owner + '/' + name);
    const err = errBox();
    const text = h('textarea', { id: 'ic', maxlength: 3000, 'aria-label': 'Write a comment', placeholder: 'Write a comment...' });
    const card = (who, when2, content, rx) => h('div', { class: 'box icard' }, h('div', { class: 'hd' }, avatar(who), h('b', null, link('/' + who, who)), h('span', { class: 'muted small' }, when2)), h('div', { class: 'ibody' }, content), rx ? h('div', { class: 'pad16nb' }, rx) : null);
    // labels and assignees (for people who can triage)
    const side = h('aside', { class: 'about' });
    const drawSide = async () => {
      const [lb, co] = r.canTriage ? await Promise.all([api(apiBase + '/labels'), api(apiBase + '/collaborators')]) : [null, null];
      put(side,
        h('div', { class: 'sec' }, h('h3', null, 'Labels'), i.labels.length ? h('div', null, i.labels.map(labelChip)) : h('p', { class: 'muted small' }, 'None yet'),
          r.canTriage && lb ? h('details', { class: 'menu' }, h('summary', { class: 'btn small' }, 'Edit labels'), h('div', { class: 'pop' }, lb.labels.map((l) => h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: i.labels.some((x) => x.name === l.name), onchange: safe(async () => { const now = i.labels.some((x) => x.name === l.name) ? i.labels.filter((x) => x.name !== l.name) : [...i.labels, l]; await api(apiBase + '/issues/' + i.number, { method: 'PATCH', body: { labels: now.map((x) => x.name) } }); i.labels = now; drawSide(); }) }), ' ', labelChip(l))))) : null),
        h('div', { class: 'sec' }, h('h3', null, 'Assignees'), i.assignees.length ? h('ul', { class: 'plain' }, i.assignees.map((a) => h('li', null, avatar(a, 'small'), ' ', link('/' + a, a)))) : h('p', { class: 'muted small' }, 'Nobody yet'),
          r.canTriage && co ? h('details', { class: 'menu' }, h('summary', { class: 'btn small' }, 'Assign'), h('div', { class: 'pop' }, [owner, ...co.users.map((u) => u.username)].map((u) => h('label', { class: 'check small' }, h('input', { type: 'checkbox', checked: i.assignees.includes(u), onchange: safe(async () => { const now = i.assignees.includes(u) ? i.assignees.filter((x) => x !== u) : [...i.assignees, u]; await api(apiBase + '/issues/' + i.number, { method: 'PATCH', body: { assignees: now } }); i.assignees = now; drawSide(); }) }), ' ' + u)))) : null));
    };
    drawSide().catch(() => {});
    repoPage(ctx, 'issues', h('div', { class: 'rbody' }, h('div', null,
      h('div', { class: 'ihead' }, h('h1', null, i.title, ' ', h('span', { class: 'muted' }, '#' + i.number)), h('span', { class: 'badge istate ' + i.state }, i.state === 'open' ? 'Open' : 'Closed')),
      card(i.author, 'opened ' + ago(i.created), i.body ? issueText(i.body, base) : h('span', { class: 'muted' }, 'No details given.'), reactionBar(owner, name, 'issue', i.id, i.reactions)),
      r.comments.map((c) => card(c.author, ago(c.created), issueText(c.body, base), reactionBar(owner, name, 'issue_comment', c.id, c.reactions))),
      me ? h('div', { class: 'box pad16 icard' }, text, err, h('div', { class: 'row2' },
        h('button', { class: 'btn primary', type: 'button', onclick: guard(err, async () => { if (!text.value.trim()) throw new Error('Write something first.'); await api(apiBase + '/issues/' + i.number + '/comments', { method: 'POST', body: { body: text.value } }); render(); }) }, 'Comment'),
        r.canManage ? h('button', { class: 'btn', type: 'button', onclick: guard(err, async () => { await api(apiBase + '/issues/' + i.number, { method: 'PATCH', body: { state: i.state === 'open' ? 'closed' : 'open' } }); render(); }) }, i.state === 'open' ? 'Close issue' : 'Reopen issue') : null))
        : h('p', { class: 'muted' }, link('/login', 'Sign in'), ' to comment.')), side));
  }

  async function repoLabels(owner, name) {
    const ctx = await loadRepo(owner, name);
    const { info, base } = ctx;
    setTitle('Labels · ' + owner + '/' + name);
    const apiBase = '/r/' + enc(owner) + '/' + enc(name);
    const r = await api(apiBase + '/labels');
    const err = errBox();
    const nm = h('input', { placeholder: 'Label name', maxlength: 30, 'aria-label': 'Label name' });
    const colorIn = h('input', { type: 'color', value: '#2fc596', 'aria-label': 'Color' });
    const desc = h('input', { placeholder: 'What it means (optional)', maxlength: 100, 'aria-label': 'Description' });
    repoPage(ctx, 'issues',
      h('div', { class: 'toolbar' }, link(base + '/issues', '← Back to issues')),
      info.isWriter ? h('div', { class: 'box pad16' }, h('b', null, 'New label'), h('div', { class: 'row2' }, nm, colorIn, desc, h('button', { class: 'btn primary small', type: 'button', onclick: guard(err, async () => { await api(apiBase + '/labels', { method: 'POST', body: { name: nm.value, color: colorIn.value, description: desc.value } }); render(); }) }, 'Add label')), err,
        !r.labels.length ? h('p', null, h('button', { class: 'btn small', type: 'button', onclick: safe(async () => { await api(apiBase + '/labels/defaults', { method: 'POST' }); render(); }) }, 'Add the usual labels')) : null) : null,
      h('div', { class: 'pad' }),
      r.labels.length ? box(h('div', { class: 'hd' }, h('b', null, r.labels.length + ' labels')), r.labels.map((l) => h('div', { class: 'row' }, labelChip(l), h('span', { class: 'muted small markinfo' }, l.description || ''), h('span', { class: 'grow' }), h('a', { class: 'meta', href: base + '/issues' + qs({ label: l.name }), 'data-link': true }, l.open + ' open'),
        info.isWriter ? [h('button', { class: 'btn small', type: 'button', onclick: safe(async () => { const c = prompt('New color (like #ff8800) for ' + l.name + ':', l.color); if (!c) return; await api(apiBase + '/labels/' + enc(l.name), { method: 'PATCH', body: { color: c } }); render(); }) }, 'Color'), h('button', { class: 'btn danger small', type: 'button', onclick: safe(async () => { if (!confirm('Delete the label ' + l.name + '?')) return; await api(apiBase + '/labels/' + enc(l.name), { method: 'DELETE' }); render(); }) }, 'Delete')] : null)))
        : box(h('div', { class: 'empty' }, 'No labels yet.')));
  }

  // ---------- pull requests ----------
  const prIcon = (state) => icon(state === 'merged' ? 'merge' : 'pr', state === 'open' ? 'open' : state === 'merged' ? 'merged' : 'closed');
  async function repoPulls(owner, name) {
    const ctx = await loadRepo(owner, name);
    const { base } = ctx;
    const state = ['closed', 'merged'].includes(q().get('state')) ? q().get('state') : 'open';
    setTitle('Pull requests · ' + owner + '/' + name);
    const r = await api('/r/' + enc(owner) + '/' + enc(name) + '/prs?state=' + state);
    const tab = (k, n) => h('button', { type: 'button', 'aria-pressed': String(state === k), onclick: () => go(base + '/pulls' + (k === 'open' ? '' : '?state=' + k)) }, n + ' ' + k);
    repoPage(ctx, 'pulls',
      h('div', { class: 'toolbar' }, h('span', { class: 'fview' }, tab('open', r.open), tab('merged', r.merged), tab('closed', r.closed)), h('span', { class: 'grow' }), ctx.info.isWriter ? [h('a', { class: 'btn small', href: base + '/pulls/whisk', 'data-link': true, title: 'Combine several pull requests into one' }, 'Whisk'), ' ', h('a', { class: 'btn small', href: base + '/knife', 'data-link': true, title: 'Merge one line into another line' }, 'Knife a line'), ' '] : null, h('a', { class: 'btn primary small', href: base + '/pulls/new', 'data-link': true }, icon('plus'), 'New pull request')),
      r.prs.length ? box(r.prs.map((p) => h('div', { class: 'row' }, prIcon(p.state), h('div', { class: 'markinfo' }, h('a', { class: 'ititle', href: base + '/pulls/' + p.number, 'data-link': true }, p.title, p.whisked ? h('span', { class: 'badge wst included' }, 'whisk') : null), h('div', { class: 'muted small' }, '#' + p.number + ' by ' + p.author + ' ' + ago(p.created) + ' · ' + (p.source_repo === name && p.source_owner === owner ? '' : p.source_owner + '/' + p.source_repo + ':') + p.source_line + ' → ' + p.target_line)), h('span', { class: 'grow' }), p.comments ? h('span', { class: 'meta' }, icon('comment'), p.comments) : null)))
        : box(h('div', { class: 'empty' }, h('h2', null, 'No ' + state + ' pull requests'), h('p', null, 'A pull request asks to merge the changes on one line into another. Fork the repo, make changes, then open one.'))));
  }

  async function repoPullNew(owner, name) {
    if (!me) return go('/login', true);
    const ctx = await loadRepo(owner, name);
    const { info, base } = ctx;
    setTitle('New pull request · ' + owner + '/' + name);
    const apiBase = '/r/' + enc(owner) + '/' + enc(name);
    // where the changes can come from: this repo (if you can write to it), or your fork of it
    const sources = [];
    if (info.isWriter) sources.push({ owner, name, lines: info.lines.map((l) => l.name), label: 'This repo (' + owner + '/' + name + ')' });
    try {
      const mine = await api('/r/' + enc(me.username) + '/' + enc(name));
      if (mine.forkedFrom && mine.forkedFrom.owner === owner && mine.forkedFrom.name === name) sources.push({ owner: me.username, name, lines: mine.lines.map((l) => l.name), label: 'Your fork (' + me.username + '/' + name + ')' });
    } catch (e) {}
    const err = errBox();
    const params = q();
    const target = h('select', { id: 'pt', 'aria-label': 'Merge into', onchange: () => compare() }, (info.lines.length ? info.lines : [{ name: 'main' }]).map((l) => h('option', { value: l.name, selected: l.name === (params.get('target') || info.settings.defaultLine) }, l.name)));
    const srcSel = h('select', { id: 'ps', 'aria-label': 'Changes from', onchange: () => { fillLines(); compare(); } }, sources.map((s, i) => h('option', { value: String(i) }, s.label)));
    const lineSel = h('select', { id: 'pl', 'aria-label': 'Changes line', onchange: () => compare() });
    const fillLines = () => { const s = sources[+srcSel.value]; put(lineSel, s ? s.lines.map((l) => h('option', { value: l }, l)) : null); };
    const title = h('input', { id: 'ptt', maxlength: 120, placeholder: 'A short title', autocomplete: 'off' });
    const body = h('textarea', { id: 'pb', maxlength: 5000, 'aria-label': 'Details', placeholder: 'What does this change? (say "fixes #3" to close an issue when it is merged)' });
    const preview = h('div', { class: 'box pad16' }, h('span', { class: 'muted' }, 'Pick two lines to compare...'));
    const create = h('button', { class: 'btn primary', type: 'button', disabled: true }, 'Create pull request');
    let seq = 0;
    async function compare() {
      const s = sources[+srcSel.value];
      if (!s) return put(preview, h('span', { class: 'muted' }, 'You need a fork of this repo to send changes. Fork it first.'));
      const my = ++seq;
      put(preview, h('span', { class: 'muted' }, 'Comparing...'));
      create.disabled = true;
      let r;
      try { r = await api(apiBase + '/compare' + qs({ base: target.value, head: lineSel.value, sourceOwner: s.owner, sourceRepo: s.name })); } catch (e) { if (my === seq) put(preview, h('span', { class: 'err' }, e.message)); return; }
      if (my !== seq) return;
      if (!r.ok) return put(preview, h('span', { class: 'err' }, r.error));
      if (r.upToDate) return put(preview, h('span', { class: 'muted' }, 'Everything on that line is already in "' + target.value + '", so there is nothing to merge.'));
      create.disabled = false;
      put(preview, h('b', null, r.ahead + (r.ahead === 1 ? ' save' : ' saves') + ' ahead, ' + r.files.length + ' changed file' + (r.files.length === 1 ? '' : 's')), h('div', { class: 'muted small' }, r.fastForward ? 'It can be merged without a merge save (a fast-forward).' : r.conflicts.length ? r.conflicts.length + ' file(s) changed on both sides, so someone will need to choose a version: ' + r.conflicts.join(', ') : 'It merges cleanly.'),
        r.files.slice(0, 30).map((f) => h('div', { class: 'chg' }, h('span', { class: 't ' + f.kind }, f.kind), h('span', { class: 'dpath' }, f.path))));
    }
    create.addEventListener('click', guard(err, async () => {
      const s = sources[+srcSel.value];
      const r = await api(apiBase + '/prs', { method: 'POST', body: { title: title.value, body: body.value, sourceOwner: s.owner, sourceRepo: s.name, source: lineSel.value, target: target.value } });
      toast('Pull request opened.');
      go(base + '/pulls/' + r.number);
    }));
    repoPage(ctx, 'pulls', h('div', { class: 'formpage wide' }, h('h2', null, 'Open a pull request'),
      h('div', { class: 'row2' }, h('label', { class: 'small' }, 'Merge into ', target), h('label', { class: 'small' }, ' from ', srcSel, ' line ', lineSel)), preview,
      h('label', { for: 'ptt' }, 'Title'), title, h('label', { for: 'pb' }, 'Details'), body, err, h('p', null, create)));
    fillLines();
    if (sources.length) { if (params.get('source')) lineSel.value = params.get('source'); compare(); } else compare();
  }

  async function repoPull(owner, name, num) {
    const ctx = await loadRepo(owner, name);
    const { base } = ctx;
    const apiBase = '/r/' + enc(owner) + '/' + enc(name);
    const r = await api(apiBase + '/prs/' + enc(num));
    const pr = r.pr;
    const tab = q().get('tab') === 'files' ? 'files' : 'chat';
    setTitle(pr.title + ' · ' + owner + '/' + name);
    const err = errBox();
    const text = h('textarea', { id: 'pc', maxlength: 3000, 'aria-label': 'Write a comment', placeholder: 'Leave a comment...' });
    const card = (who, when2, content, rx, extra) => h('div', { class: 'box icard' }, h('div', { class: 'hd' }, avatar(who), h('b', null, link('/' + who, who)), extra || null, h('span', { class: 'muted small' }, when2)), h('div', { class: 'ibody' }, content), rx ? h('div', { class: 'pad16nb' }, rx) : null);
    const stateBadge = h('span', { class: 'badge istate ' + (pr.state === 'merged' ? 'merged' : pr.state) }, pr.state === 'open' ? 'Open' : pr.state === 'merged' ? 'Merged' : 'Closed');
    const tabs = h('div', { class: 'tabs2' }, h('a', { href: base + '/pulls/' + pr.number, 'data-link': true, class: tab === 'chat' ? 'on' : '' }, icon('comment'), 'Conversation'), h('a', { href: base + '/pulls/' + pr.number + '?tab=files', 'data-link': true, class: tab === 'files' ? 'on' : '' }, icon('code'), 'Files changed ', h('span', { class: 'badge' }, r.files.length)));
    const head = h('div', null,
      h('div', { class: 'ihead' }, h('h1', null, pr.title, ' ', h('span', { class: 'muted' }, '#' + pr.number)), stateBadge),
      h('p', { class: 'muted' }, h('b', null, link('/' + pr.author, pr.author)), pr.state === 'merged' ? ' merged ' : ' wants to merge ', h('code', null, pr.sourceLabel), ' into ', h('code', null, pr.targetLine), pr.mergedBy ? ' (merged by ' + pr.mergedBy + ')' : ''), tabs);
    if (tab === 'files') {
      const keepLine = pr.targetLine;
      return repoPage(ctx, 'pulls', head, r.files.length ? diffPanel({ files: r.files, getText: (hash) => textOf(owner, name, hash, pr.number) }) : box(h('div', { class: 'empty' }, 'No file changes.')));
    }
    // reviews and merge
    const resolutions = {};
    const mergeBox = (() => {
      if (pr.state === 'merged') {
        const how = r.how || { kind: 'merge', line: pr.targetLine };
        const verb = how.kind === 'spoon' ? ' Spooned' : how.kind === 'knife' ? ' Knifed' : how.kind === 'whisk' ? ' Merged through a whisk' : ' Merged';
        return h('div', { class: 'box pad16 mergebox merged' }, icon('merge'), h('b', null, verb), h('span', { class: 'muted' }, ' into ' + how.line + (pr.mergedSave ? ' as ' + pr.mergedSave.slice(0, 8) : '') + '.'));
      }
      if (pr.state === 'closed') return h('div', { class: 'box pad16 mergebox' }, icon('pr', 'closed'), h('b', null, ' Closed'), h('span', { class: 'muted' }, ' without merging.'));
      if (r.error) return h('div', { class: 'box pad16 mergebox' }, h('span', { class: 'err' }, r.error));
      const sp = r.spoon;
      if (!sp || sp.error) return h('div', { class: 'box pad16 mergebox' }, h('span', { class: 'err' }, sp ? sp.error : r.error || 'This cannot be merged right now.'));
      const rv = r.reviews;
      const confBox = h('div');
      const knifeSel = h('select', { id: 'kn', 'aria-label': 'Knife into', onchange: () => showKnife() }, (r.knifeLines || []).map((l) => h('option', { value: l }, l)));
      let mode = 'spoon', knifeInfo = null;
      const conflictsFor = () => (mode === 'spoon' ? sp.conflicts : knifeInfo ? knifeInfo.conflicts : []);
      const drawConf = () => {
        const list = conflictsFor();
        put(confBox, list.length ? h('div', null, h('p', null, h('b', null, list.length + ' file(s) changed on both sides.'), ' Choose which version to keep:'), list.map((f) => h('div', { class: 'row2 conf' }, h('code', null, f), h('label', { class: 'small' }, h('input', { type: 'radio', name: 'cf-' + mode + f, value: 'ours', onchange: () => (resolutions[f] = 'ours') }), ' keep ' + (mode === 'spoon' ? sp.line : knifeSel.value)), h('label', { class: 'small' }, h('input', { type: 'radio', name: 'cf-' + mode + f, value: 'theirs', onchange: () => (resolutions[f] = 'theirs') }), ' use the pull request')))) : null);
      };
      const knifeNote = h('span', { class: 'muted small' });
      async function showKnife() {
        mode = 'knife';
        Object.keys(resolutions).forEach((k) => delete resolutions[k]);
        if (!knifeSel.value) return;
        put(knifeNote, 'Checking...');
        try { knifeInfo = await api(apiBase + '/prs/' + pr.number + '/preview?into=' + enc(knifeSel.value)); } catch (e) { put(knifeNote, h('span', { class: 'err' }, e.message)); return; }
        put(knifeNote, knifeInfo.error ? h('span', { class: 'err' }, knifeInfo.error) : knifeInfo.upToDate ? 'Everything is already in "' + knifeSel.value + '".' : knifeInfo.conflicts.length ? knifeInfo.conflicts.length + ' file(s) need a decision.' : knifeInfo.fastForward ? 'It slides in without a merge save (a fast-forward).' : 'It merges cleanly.');
        drawConf();
      }
      const go2 = (kind, into) => guard(err, async () => {
        if (conflictsFor().some((f) => !resolutions[f])) throw new Error('Choose a version for every file that conflicts.');
        await api(apiBase + '/prs/' + pr.number + '/' + kind, { method: 'POST', body: kind === 'knife' ? { into, resolutions } : { resolutions } });
        toast(kind === 'spoon' ? 'Spooned into ' + sp.line + '.' : 'Knifed into ' + into + '.');
        render();
      });
      drawConf();
      const spoonBtn = h('button', { class: 'btn primary', type: 'button', title: 'Merge this pull request into ' + sp.line, onclick: (e) => { mode = 'spoon'; Object.keys(resolutions).forEach((k) => delete resolutions[k]); drawConf(); go2('spoon')(e); } }, icon('merge'), 'Spoon into ' + sp.line);
      const knifeBtn = h('button', { class: 'btn', type: 'button', title: 'Merge this pull request into another line', disabled: !(r.knifeLines || []).length, onclick: (e) => { if (mode !== 'knife') { showKnife().then(() => { if (!(knifeInfo && knifeInfo.conflicts && knifeInfo.conflicts.length)) go2('knife', knifeSel.value)(e); }); return; } go2('knife', knifeSel.value)(e); } }, 'Knife into');
      const status = sp.upToDate ? ' Nothing left to spoon' : sp.conflicts.length ? ' Needs a decision' : sp.fastForward ? ' Ready to spoon (fast-forward)' : ' Ready to spoon';
      return h('div', { class: 'box pad16 mergebox ' + (sp.conflicts.length ? 'warn' : 'good') },
        h('div', null, icon(sp.conflicts.length ? 'issue' : 'check'), h('b', null, status), rv.approved || rv.changes ? h('span', { class: 'muted' }, ' · ' + (rv.approved ? rv.approved + ' approved' : '') + (rv.approved && rv.changes ? ', ' : '') + (rv.changes ? rv.changes + ' asking for changes' : '')) : null),
        h('p', { class: 'muted small' }, 'Spoon merges this pull request into ' + sp.line + ' so the repo is up to date with it. Knife merges it into another line instead.'),
        confBox,
        r.canMerge ? h('div', { class: 'row2 spoonrow' }, spoonBtn, h('span', { class: 'knifegrp' }, knifeBtn, knifeSel), knifeNote) : h('p', { class: 'muted small' }, 'Only the owner and collaborators can spoon or knife.'), err);
    })();
    const whiskBox = (() => {
      const parts = [];
      if (r.whisk) {
        const lab = { included: 'in the whisk', partial: 'partly in the whisk', skipped: 'left out' };
        parts.push(h('div', { class: 'box pad16 whiskbox' }, h('div', null, icon('merge'), h('b', null, ' A whisk (' + r.whisk.label + ')'), h('span', { class: 'muted' }, ' of ' + r.whisk.sources.length + ' pull requests. Spooning or knifing it merges the ones that are in it too.')),
          r.whisk.sources.map((x) => h('div', { class: 'row wsrc' }, prIcon(x.state), h('div', { class: 'markinfo' }, h('a', { class: 'ititle', href: base + '/pulls/' + x.number, 'data-link': true }, x.title), h('div', { class: 'muted small' }, '#' + x.number + ' by ' + x.author + (x.note ? ' · ' + x.note : ''))), h('span', { class: 'grow' }), h('span', { class: 'badge wst ' + x.status }, lab[x.status] || x.status)))));
      }
      if (r.whiskedInto && r.whiskedInto.length) parts.push(h('div', { class: 'box pad16 whiskbox' }, icon('merge'), h('b', null, ' Whisked'), h('span', { class: 'muted' }, ' into '), r.whiskedInto.map((x, i) => [i ? ', ' : '', link(base + '/pulls/' + x.number, '#' + x.number + ' ' + x.title)])));
      return parts;
    })();
    const typeOf = (c) => (c.kind === 'approve' ? h('span', { class: 'badge istate open' }, 'approved') : c.kind === 'changes' ? h('span', { class: 'badge istate closed' }, 'asked for changes') : null);
    const reviewButtons = me && me.username !== pr.author && r.canMerge ? h('div', { class: 'row2' },
      h('button', { class: 'btn small', type: 'button', onclick: guard(err, async () => { await api(apiBase + '/prs/' + pr.number + '/comments', { method: 'POST', body: { kind: 'approve', body: text.value } }); render(); }) }, icon('check'), 'Approve'),
      h('button', { class: 'btn small', type: 'button', onclick: guard(err, async () => { await api(apiBase + '/prs/' + pr.number + '/comments', { method: 'POST', body: { kind: 'changes', body: text.value } }); render(); }) }, 'Ask for changes')) : null;
    repoPage(ctx, 'pulls', head,
      card(pr.author, 'opened ' + ago(pr.created), pr.body ? issueText(pr.body, base) : h('span', { class: 'muted' }, 'No details given.'), reactionBar(owner, name, 'pr', pr.id, pr.reactions)),
      r.comments.map((c) => card(c.author, ago(c.created), c.body ? issueText(c.body, base) : h('span', { class: 'muted' }, '(no comment)'), reactionBar(owner, name, 'pr_comment', c.id, c.reactions), typeOf(c))),
      whiskBox, mergeBox,
      me ? h('div', { class: 'box pad16 icard' }, text, h('div', { class: 'row2' },
        h('button', { class: 'btn primary', type: 'button', onclick: guard(err, async () => { if (!text.value.trim()) throw new Error('Write something first.'); await api(apiBase + '/prs/' + pr.number + '/comments', { method: 'POST', body: { body: text.value } }); render(); }) }, 'Comment'),
        r.canManage && pr.state !== 'merged' ? h('button', { class: 'btn', type: 'button', onclick: guard(err, async () => { await api(apiBase + '/prs/' + pr.number, { method: 'PATCH', body: { state: pr.state === 'open' ? 'closed' : 'open' } }); render(); }) }, pr.state === 'open' ? 'Close pull request' : 'Reopen') : null),
        reviewButtons) : h('p', { class: 'muted' }, link('/login', 'Sign in'), ' to comment.'));
  }


  // ---------- Whisk: combine several pull requests into one ----------
  const WHISKS = [
    ['fold', 'Fold', 'Adds each pull request on top of the last, in your order, one merge save each. If two of them change the same file differently, it stops and tells you which.'],
    ['stack', 'Stack', 'Same as Fold, but when one conflicts it stops there. Everything before it is kept, and the rest are left out.'],
    ['squash', 'Squash', 'Combines everything into a single save. A tidy history, with the details in the whisk.'],
    ['cherry', 'Cherry', 'Picks the saves of each pull request one by one, keeping their messages and authors. A save that conflicts is left out on its own.'],
    ['foldskip', 'Fold, skip conflicts', 'Like Fold, but a pull request that conflicts is left out (and listed) instead of stopping everything.'],
  ];
  async function repoWhisk(owner, name) {
    if (!me) return go('/login', true);
    const ctx = await loadRepo(owner, name);
    const { info, base } = ctx;
    setTitle('Whisk · ' + owner + '/' + name);
    const apiBase = '/r/' + enc(owner) + '/' + enc(name);
    if (!info.isWriter) return repoPage(ctx, 'pulls', h('div', { class: 'box' }, h('div', { class: 'empty' }, h('h2', null, 'Only the owner and collaborators can whisk'), h('p', null, 'A whisk makes a new line and a new pull request, so it needs write access.'))));
    const list = (await api(apiBase + '/prs?state=open')).prs.filter((x) => !x.whisked).sort((x, y) => x.number - y.number); // oldest first, so picking them in order whisks them in order
    const err = errBox();
    const picked = (q().get('prs') || '').split(',').map((x) => parseInt(x, 10)).filter((x) => list.some((p) => p.number === x));
    let variation = 'fold';
    const target = h('select', { id: 'wt', 'aria-label': 'Whisk into', onchange: () => preview() }, (info.lines.length ? info.lines : [{ name: 'main' }]).map((l) => h('option', { value: l.name, selected: l.name === info.settings.defaultLine }, l.name)));
    const title = h('input', { id: 'wtt', maxlength: 120, placeholder: 'A title (or leave it and we will write one)', autocomplete: 'off' });
    const body = h('textarea', { id: 'wb', maxlength: 4000, 'aria-label': 'Details', placeholder: 'Anything to add? (optional)' });
    const pickBox = h('div'), orderBox = h('div'), varBox = h('div', { class: 'whiskvars' }), result = h('div', { class: 'whiskprev' });
    const create = h('button', { class: 'btn primary', type: 'button', disabled: true }, 'Whisk them.');
    const drawPicks = () => {
      put(pickBox, list.length ? list.map((p) => h('label', { class: 'row wpick' }, h('input', { type: 'checkbox', checked: picked.includes(p.number), onchange: (e) => { if (e.target.checked) picked.push(p.number); else picked.splice(picked.indexOf(p.number), 1); drawPicks(); preview(); } }), h('div', { class: 'markinfo' }, h('b', null, p.title), h('div', { class: 'muted small' }, '#' + p.number + ' by ' + p.author + ' · ' + p.source_line + ' → ' + p.target_line)))) : h('div', { class: 'empty' }, 'There are no open pull requests to whisk. Whisks need at least two.'));
      put(orderBox, picked.length > 1 ? [h('div', { class: 'muted small' }, 'Whisk order (the first goes in first):'), picked.map((n, i) => { const p = list.find((x) => x.number === n); return h('div', { class: 'row wsrc' }, h('span', { class: 'muted' }, (i + 1) + '.'), h('span', { class: 'grow' }, '#' + n + ' ' + p.title), h('button', { class: 'btn small', type: 'button', disabled: i === 0, 'aria-label': 'Move up', onclick: () => { picked.splice(i - 1, 0, picked.splice(i, 1)[0]); drawPicks(); preview(); } }, '↑'), h('button', { class: 'btn small', type: 'button', disabled: i === picked.length - 1, 'aria-label': 'Move down', onclick: () => { picked.splice(i + 1, 0, picked.splice(i, 1)[0]); drawPicks(); preview(); } }, '↓')); })] : null);
    };
    const drawVars = () => put(varBox, WHISKS.map(([k, label, desc]) => h('label', { class: 'wvar' + (variation === k ? ' on' : '') }, h('input', { type: 'radio', name: 'wv', value: k, checked: variation === k, onchange: () => { variation = k; drawVars(); preview(); } }), h('div', null, h('b', null, label), h('div', { class: 'muted small' }, desc)))));
    let seq = 0, timer = null;
    function preview() {
      clearTimeout(timer);
      create.disabled = true;
      if (picked.length < 2) return put(result, h('span', { class: 'muted' }, 'Pick at least two pull requests to see what the whisk would make...'));
      put(result, h('span', { class: 'muted' }, 'Whisking a preview...'));
      timer = setTimeout(async () => {
        const my = ++seq;
        let r;
        try { r = await api(apiBase + '/whisk/preview', { method: 'POST', body: { prs: picked, variation, target: target.value } }); } catch (e) { if (my === seq) put(result, h('span', { class: 'err' }, e.message)); return; }
        if (my !== seq) return;
        if (!r.ok) return put(result, h('div', { class: 'whiskerr' }, h('span', { class: 'err' }, r.error), r.skipped && r.skipped.length ? r.skipped.map((x) => h('div', { class: 'muted small' }, '#' + x.number + ': ' + x.reason)) : null));
        create.disabled = false;
        put(result, h('div', null, h('b', null, r.label + ': ' + r.included.length + ' pull request' + (r.included.length === 1 ? '' : 's') + ' mixed into ' + r.saves + ' save' + (r.saves === 1 ? '' : 's') + ', ' + r.files.length + ' changed file' + (r.files.length === 1 ? '' : 's') + ' in "' + r.target + '"')),
          r.included.map((x) => h('div', { class: 'muted small' }, '✓ #' + x.number + ' ' + x.title + (x.status === 'partial' ? ' (partly: ' + x.note + ')' : ''))),
          r.skipped.length ? h('div', { class: 'whiskskip' }, h('b', { class: 'small' }, 'Left out:'), r.skipped.map((x) => h('div', { class: 'muted small' }, '#' + x.number + ' ' + x.title + ' — ' + x.reason))) : null,
          r.files.length ? diffPanel({ files: r.files, title: 'The combined changes', getText: async (hash) => { if (!hash) return ''; const b = await api(apiBase + '/whisk/blob/' + hash + '?prs=' + picked.join(',')); return b.enc === 'utf8' ? b.content : null; } }) : null);
      }, 250);
    }
    create.addEventListener('click', guard(err, async () => {
      const r = await api(apiBase + '/whisk', { method: 'POST', body: { prs: picked, variation, target: target.value, title: title.value, body: body.value } });
      toast('Whisked! ' + r.included + ' in' + (r.skipped ? ', ' + r.skipped + ' left out' : '') + '.');
      go(base + '/pulls/' + r.number);
    }));
    repoPage(ctx, 'pulls', h('div', { class: 'formpage wide' }, h('h2', null, 'Whisk pull requests together'),
      h('p', { class: 'muted' }, 'A whisk mixes several open pull requests into one new pull request. Pick them, choose a variation, and look at the combined changes before you make it. When the whisked pull request is spooned or knifed, the ones inside it are merged too.'),
      h('h3', null, '1. Pick the pull requests'), box(pickBox), orderBox,
      h('h3', null, '2. Pick a variation'), varBox,
      h('h3', null, '3. Whisk into'), h('div', { class: 'row2' }, h('label', { class: 'small' }, 'The new pull request goes into ', target)),
      h('h3', null, 'Preview'), result,
      h('label', { for: 'wtt' }, 'Title'), title, h('label', { for: 'wb' }, 'Details'), body, err, h('p', null, create)));
    drawPicks(); drawVars(); preview();
  }

  // ---------- Knife a line: merge one line into another line, no pull request needed ----------
  async function repoKnife(owner, name) {
    if (!me) return go('/login', true);
    const ctx = await loadRepo(owner, name);
    const { info, base } = ctx;
    setTitle('Knife · ' + owner + '/' + name);
    const apiBase = '/r/' + enc(owner) + '/' + enc(name);
    if (!info.isWriter) return repoPage(ctx, 'pulls', h('div', { class: 'box' }, h('div', { class: 'empty' }, h('h2', null, 'Only the owner and collaborators can knife'), h('p', null, 'A knife merges one line into another, so it needs write access.'))));
    const def = info.settings.defaultLine;
    const lines = info.lines.map((l) => l.name);
    const targets = lines.filter((l) => l !== def);
    const err = errBox();
    const resolutions = {};
    const src = h('select', { id: 'ks', 'aria-label': 'Merge this line', onchange: () => compare() }, lines.map((l) => h('option', { value: l }, l)));
    const tgt = h('select', { id: 'kt', 'aria-label': 'into this line', onchange: () => compare() }, targets.map((l) => h('option', { value: l }, l)));
    if (targets.length && lines.length > 1) src.value = lines.find((l) => l !== targets[0]) || lines[0];
    const preview = h('div', { class: 'box pad16' }, h('span', { class: 'muted' }, 'Pick two lines to compare...'));
    const msg = h('input', { id: 'km', maxlength: 200, placeholder: 'A message for the merge save (optional)', autocomplete: 'off' });
    const go3 = h('button', { class: 'btn primary', type: 'button', disabled: true }, 'Knife it.');
    let seq = 0, conflicts = [];
    async function compare() {
      Object.keys(resolutions).forEach((k) => delete resolutions[k]);
      conflicts = [];
      go3.disabled = true;
      if (!targets.length) return put(preview, h('span', { class: 'muted' }, 'A knife goes into a line other than "' + def + '", and this repo only has that one line so far. Make another line first.'));
      if (src.value === tgt.value) return put(preview, h('span', { class: 'muted' }, 'Pick two different lines.'));
      const my = ++seq;
      put(preview, h('span', { class: 'muted' }, 'Comparing...'));
      let r;
      try { r = await api(apiBase + '/compare' + qs({ base: tgt.value, head: src.value })); } catch (e) { if (my === seq) put(preview, h('span', { class: 'err' }, e.message)); return; }
      if (my !== seq) return;
      if (!r.ok) return put(preview, h('span', { class: 'err' }, r.error));
      if (r.upToDate) return put(preview, h('span', { class: 'muted' }, 'Everything on "' + src.value + '" is already in "' + tgt.value + '", so there is nothing to merge.'));
      conflicts = r.conflicts;
      go3.disabled = false;
      put(preview, h('b', null, r.ahead + (r.ahead === 1 ? ' save' : ' saves') + ' ahead, ' + r.files.length + ' changed file' + (r.files.length === 1 ? '' : 's')), h('div', { class: 'muted small' }, r.fastForward ? 'It slides in without a merge save (a fast-forward).' : conflicts.length ? conflicts.length + ' file(s) changed on both sides, so choose a version for each below.' : 'It merges cleanly.'),
        conflicts.map((f) => h('div', { class: 'row2 conf' }, h('code', null, f), h('label', { class: 'small' }, h('input', { type: 'radio', name: 'kc-' + f, onchange: () => (resolutions[f] = 'ours') }), ' keep ' + tgt.value), h('label', { class: 'small' }, h('input', { type: 'radio', name: 'kc-' + f, onchange: () => (resolutions[f] = 'theirs') }), ' use ' + src.value))),
        r.files.length ? diffPanel({ files: r.files, title: 'What the knife brings in', limit: 20, getText: async (hash) => { if (!hash) return ''; const b = await api(apiBase + '/blob/' + hash); return b.enc === 'utf8' ? b.content : null; } }) : null);
    }
    go3.addEventListener('click', guard(err, async () => {
      if (conflicts.some((f) => !resolutions[f])) throw new Error('Choose a version for every file that conflicts.');
      await api(apiBase + '/knife', { method: 'POST', body: { source: src.value, target: tgt.value, message: msg.value, resolutions } });
      toast('Knifed "' + src.value + '" into "' + tgt.value + '".');
      go(base + qs({ line: tgt.value }));
    }));
    repoPage(ctx, 'pulls', h('div', { class: 'formpage wide' }, h('h2', null, 'Knife a line'),
      h('p', { class: 'muted' }, 'A knife merges one line into another line, without a pull request. It never goes into "' + def + '": that is what Spoon is for.'),
      h('div', { class: 'row2' }, h('label', { class: 'small' }, 'Merge ', src), h('label', { class: 'small' }, ' into ', tgt)), preview,
      h('label', { for: 'km' }, 'Message'), msg, err, h('p', null, go3)));
    compare();
  }

  // ---------- searching the code, Record (who wrote each line), insights ----------
  async function repoSearch(owner, name) {
    const ctx = await loadRepo(owner, name);
    const { lineName, base } = ctx;
    const qv = (q().get('q') || '').trim();
    setTitle('Search · ' + owner + '/' + name);
    const input = h('input', { type: 'search', value: qv, placeholder: 'Search the code in this repo', 'aria-label': 'Search the code', style: null });
    const r = qv.length >= 2 ? await api('/r/' + enc(owner) + '/' + enc(name) + '/search' + qs({ q: qv, line: lineName })) : { results: [] };
    const mark = (t) => { const i = t.toLowerCase().indexOf(qv.toLowerCase()); return i < 0 ? t : [t.slice(0, i), h('mark', null, t.slice(i, i + qv.length)), t.slice(i + qv.length)]; };
    repoPage(ctx, 'files',
      h('form', { class: 'toolbar', onsubmit: (e) => { e.preventDefault(); go(base + '/search' + qs({ q: input.value.trim(), line: lineName })); } }, input, h('button', { class: 'btn primary small', type: 'submit' }, icon('search'), 'Search')),
      !qv ? h('p', { class: 'muted' }, 'Type at least 2 letters to look inside every file of the line "' + lineName + '".')
        : r.results.length ? [h('p', { class: 'muted small' }, r.results.length + ' file' + (r.results.length === 1 ? '' : 's') + ' matched "' + qv + '"'), ...r.results.map((x) => box(h('div', { class: 'hd' }, icon('file'), h('a', { href: base + '/file' + qs({ line: lineName, path: x.path }), 'data-link': true }, x.path)),
          x.matches.length ? h('div', { class: 'code' }, h('table', null, x.matches.map((m) => h('tr', null, h('td', { class: 'n' }, h('a', { href: base + '/file' + qs({ line: lineName, path: x.path }) + '#L' + m.line, 'data-link': true }, m.line)), h('td', null, ...[].concat(mark(m.text))))))) : h('div', { class: 'pad16nb muted small' }, 'The file name matches.')), h('div', { class: 'pad' }))]
          : h('div', { class: 'box' }, h('div', { class: 'empty' }, 'Nothing matched "' + qv + '".')));
    input.focus();
  }

  async function repoRecord(owner, name) {
    const ctx = await loadRepo(owner, name);
    const { lineName, base } = ctx;
    const path = q().get('path') || '';
    setTitle('Record · ' + path);
    const r = await api('/r/' + enc(owner) + '/' + enc(name) + '/record' + qs({ path, line: lineName, at: q().get('at') }));
    const hue = (id) => parseInt(id.slice(0, 6), 16) % 360;
    const full = (t) => new Date(t).toLocaleString();
    const rows = [];
    let prev = -1;
    const table = h('table', null);
    const closeCards = () => table.querySelectorAll('tr.bcard').forEach((x) => x.remove());
    r.lines.forEach((l, i) => {
      const sv = r.saves[l.save];
      const first = l.save !== prev;
      prev = l.save;
      const bar = h('td', { class: 'bbar' });
      bar.style.background = 'hsl(' + hue(sv.id) + ', 60%, 55%)';
      const meta = h('td', { class: 'bmeta' });
      if (first) {
        const more = h('button', { class: 'bmore', type: 'button', 'aria-label': 'Details of this save', 'aria-expanded': 'false' }, icon('history'));
        put(meta, h('div', { class: 'bline1' }, h('a', { href: base + '/save/' + sv.id + qs({ line: lineName }), 'data-link': true, title: sv.message }, sv.message.slice(0, 38) || '(no message)'), more), h('div', { class: 'muted small' }, h('code', { class: 'sha' }, sv.id.slice(0, 7)), ' ' + sv.author + ' · ', h('span', { title: full(sv.time) }, ago(sv.time))));
        more.addEventListener('click', () => {
          const row = rowsEls[i];
          const open = row.nextSibling && row.nextSibling.classList && row.nextSibling.classList.contains('bcard');
          closeCards();
          more.setAttribute('aria-expanded', 'false');
          if (open) return;
          more.setAttribute('aria-expanded', 'true');
          const card = h('tr', { class: 'bcard' }, h('td', { colspan: 4 }, h('div', { class: 'bcardin' }, h('b', null, sv.message || '(no message)'), h('div', { class: 'muted small' }, 'Saved by ', link('/' + sv.author, sv.author), ' on ' + full(sv.time) + ' (' + ago(sv.time) + ')'), h('div', { class: 'small' }, h('code', { class: 'sha' }, sv.id.slice(0, 12)), ' ', link(base + '/save/' + sv.id + qs({ line: lineName }), 'See what changed in this save'), ' · ', link(base + qs({ line: lineName, at: sv.id }), 'Browse the files as they were then')))));
          row.after(card);
        });
      }
      const tr = h('tr', { id: 'L' + (i + 1), class: first ? 'bfirst' : '', 'data-s': String(l.save) }, bar, meta, h('td', { class: 'n' }, h('a', { href: '#L' + (i + 1) }, i + 1)), h('td', { class: 'tx' }, l.text === '' ? ' ' : l.text));
      rows.push(tr);
    });
    const rowsEls = rows;
    table.append(...rows);
    // hovering a line lights up every line from the same save
    let lit = null;
    table.addEventListener('mouseover', (e) => {
      const tr = e.target.closest('tr[data-s]');
      const s2 = tr ? tr.dataset.s : null;
      if (s2 === lit) return;
      lit = s2;
      rows.forEach((x) => x.classList.toggle('blit', s2 !== null && x.dataset.s === s2));
    });
    table.addEventListener('mouseleave', () => { lit = null; rows.forEach((x) => x.classList.remove('blit')); });
    const lim = r.limits || { saves: 160, lines: 3000 };
    repoPage(ctx, 'files', h('div', { class: 'crumbs' }, link(base + qs({ line: lineName }), name), h('span', { class: 'sep' }, '/'), link(base + '/file' + qs({ line: lineName, path }), path), h('span', { class: 'sep' }, '/'), h('b', null, 'Record')),
      box(h('div', { class: 'hd' }, h('b', null, 'Record'), h('span', { class: 'muted small' }, r.lines.length + ' line' + (r.lines.length === 1 ? '' : 's') + ', written in ' + r.saves.length + ' save' + (r.saves.length === 1 ? '' : 's')), h('span', { class: 'grow' }),
        h('a', { class: 'btn small', href: base + '/history' + qs({ line: lineName, path }), 'data-link': true }, icon('history'), 'History'), h('a', { class: 'btn small', href: base + '/file' + qs({ line: lineName, at: q().get('at'), path }), 'data-link': true }, 'Back to the file')),
        h('div', { class: 'pad16nb muted small recnote' }, 'Record shows which save last changed each line. It looks back through the newest ' + lim.saves + ' saves of this line and works for files up to ' + lim.lines.toLocaleString() + ' lines.' + (r.truncated ? ' This line has more saves than that, so lines older than the ones we looked at are shown with the oldest save we could see.' : '')),
        h('div', { class: 'code blame' }, table)));
    const t = document.getElementById(location.hash.slice(1));
    if (t) t.scrollIntoView({ block: 'center' });
  }

  async function repoInsights(owner, name) {
    const ctx = await loadRepo(owner, name);
    setTitle('Insights · ' + owner + '/' + name);
    const r = await api('/r/' + enc(owner) + '/' + enc(name) + '/insights' + qs({ line: ctx.lineName }));
    const max = Math.max(1, ...r.weeks);
    const bars = h('div', { class: 'weeks', role: 'img', 'aria-label': 'Saves per week for the last 12 weeks: ' + r.weeks.join(', ') }, r.weeks.map((n, i) => { const b = h('div', { class: 'wk', title: n + ' saves, ' + (11 - i) + ' weeks ago' }, h('i')); b.querySelector('i').style.height = Math.max(3, (n * 100) / max) + '%'; return b; }));
    const top = r.contributors[0] ? r.contributors[0].saves : 1;
    repoPage(ctx, 'insights', h('div', { class: 'statrow' },
      h('div', { class: 'box stat' }, h('b', null, r.total), h('span', { class: 'muted' }, 'saves')),
      h('div', { class: 'box stat' }, h('b', null, r.contributors.length), h('span', { class: 'muted' }, r.contributors.length === 1 ? 'contributor' : 'contributors')),
      h('div', { class: 'box stat' }, h('b', null, r.pulls.merged), h('span', { class: 'muted' }, 'pull requests merged')),
      h('div', { class: 'box stat' }, h('b', null, r.issues.closed + '/' + (r.issues.open + r.issues.closed)), h('span', { class: 'muted' }, 'issues closed'))),
      box(h('div', { class: 'hd' }, h('b', null, 'Saves in the last 12 weeks')), h('div', { class: 'pad16' }, bars)),
      h('div', { class: 'pad' }),
      box(h('div', { class: 'hd' }, h('b', null, 'Contributors')), r.contributors.map((c) => { const bar = h('div', { class: 'cbar' }, h('i')); bar.querySelector('i').style.width = (c.saves * 100) / top + '%'; return h('div', { class: 'row' }, avatar(c.author), h('div', { class: 'markinfo' }, h('b', null, link('/' + c.author, c.author)), h('div', { class: 'muted small' }, c.saves + (c.saves === 1 ? ' save' : ' saves') + ' · since ' + when(c.first))), bar); })));
  }


  async function repoHistory(owner, name) {
    const ctx = await loadRepo(owner, name);
    const { lineName, base } = ctx;
    const path = q().get('path') || '';
    setTitle('History of ' + path);
    const r = await api('/r/' + enc(owner) + '/' + enc(name) + '/history' + qs({ path, line: lineName }));
    repoPage(ctx, 'files', h('div', { class: 'crumbs' }, link(base + qs({ line: lineName }), name), h('span', { class: 'sep' }, '/'), link(base + '/file' + qs({ line: lineName, path }), path), h('span', { class: 'sep' }, '/'), h('b', null, 'History')),
      r.history.length ? box(h('div', { class: 'saves' }, r.history.map((x) => h('div', { class: 'row' }, h('div', null, h('a', { class: 'msg', href: base + '/save/' + x.id + qs({ line: lineName }), 'data-link': true }, x.message), h('span', { class: 'meta' }, h('span', { class: 'badge' }, x.change), h('b', null, x.author), ' ' + ago(x.time))),
        h('div', { class: 'meta' }, x.hash ? h('a', { class: 'btn small', href: base + '/file' + qs({ line: lineName, at: x.id, path }), 'data-link': true }, 'View this version') : null, h('a', { class: 'btn small', href: base + '/save/' + x.id + qs({ line: lineName }), 'data-link': true }, h('span', { class: 'sha' }, x.id.slice(0, 8)))))))) : box(h('div', { class: 'empty' }, 'No history for that file on this line.')));
  }

  async function starredPage(name) {
    const r = await api('/users/' + enc(name) + '/starred');
    setTitle('Starred by ' + name);
    show(h('div', { class: 'wrap' }, h('h2', null, 'Repos starred by ', link('/' + name, name)), r.repos.length ? h('div', { class: 'rlist' }, r.repos.map((x) => repoItem(x))) : h('div', { class: 'empty' }, 'Nothing starred yet.')));
  }

  async function repoSettings(owner, name) {
    const ctx = await loadRepo(owner, name);
    const { info, base } = ctx;
    if (!info.isOwner) return go(base, true);
    setTitle('Settings · ' + owner + '/' + name);
    const err = errBox();
    const desc = h('input', { id: 'sd', value: info.repo.description, maxlength: 200 });
    const priv = h('input', { type: 'checkbox', id: 'sp', checked: info.repo.private });
    const confirm = h('input', { id: 'cf', placeholder: name, autocomplete: 'off' });
    const rename = h('input', { id: 'rn', value: name, maxlength: 60, autocomplete: 'off' });
    const topicsIn = h('input', { id: 'tp', value: (info.topics || []).join(', '), placeholder: 'javascript, cli-tool', maxlength: 200, autocomplete: 'off' });
    const lineSelS = h('select', { id: 'dl' }, (info.lines.length ? info.lines : [{ name: 'main' }]).map((l) => h('option', { value: l.name, selected: l.name === info.settings.defaultLine }, l.name)));
    const webIn = h('input', { id: 'wb', value: info.settings.website || '', placeholder: 'https://', maxlength: 200, autocomplete: 'off' });
    const archivedIn = h('input', { type: 'checkbox', id: 'ar', checked: info.settings.archived });
    const templateIn = h('input', { type: 'checkbox', id: 'tm', checked: info.settings.template });
    const issuesIn = h('input', { type: 'checkbox', id: 'is', checked: info.settings.issues });
    const licIn = h('select', { id: 'rl', required: true }, h('option', { value: '' }, 'Choose a license (required)'), h('option', { value: 'CC0-1.0', selected: info.settings.license === 'CC0-1.0' }, 'CC0 1.0 (public domain dedication)'), h('option', { value: 'Unlicense', selected: info.settings.license === 'Unlicense' }, 'The Unlicense (public domain)'));
    const collabBox = h('div');
    const addC = h('input', { id: 'ac', placeholder: 'Username', maxlength: 20, autocomplete: 'off', 'aria-label': 'Username to add' });
    const drawCollabs = async () => {
      const c = await api('/r/' + enc(owner) + '/' + enc(name) + '/collaborators');
      put(collabBox, c.users.length ? c.users.map((u) => h('div', { class: 'row' }, link('/' + u.username, '@' + u.username), h('span', { class: 'grow' }), h('button', { class: 'btn small', type: 'button', onclick: safe(async () => { await api('/r/' + enc(owner) + '/' + enc(name) + '/collaborators/' + enc(u.username), { method: 'DELETE' }); drawCollabs(); }) }, 'Remove'))) : h('div', { class: 'empty' }, 'Nobody else can send saves to this repo.'));
    };
    drawCollabs().catch(() => {});
    repoPage(ctx, 'settings', h('div', { class: 'formpage wide' },
      h('h2', null, 'General'),
      h('label', { for: 'rn' }, 'Repo name'), rename,
      h('label', { for: 'sd' }, 'Description'), desc,
      h('label', { class: 'check', for: 'sp' }, priv, h('span', null, h('b', null, 'Private'), h('span', { class: 'muted' }, 'Only you can see this repo.'))),
      h('label', { for: 'rl' }, 'License (required)'), licIn,
      h('p', { class: 'muted small' }, 'Every Mintcode repo uses CC0 1.0 or the Unlicense. Changing this does not edit your LICENSE file, so update that file too.'),
      h('label', { for: 'wb' }, 'Website'), webIn,
      h('label', { for: 'tp' }, 'Topics (separate with commas, up to 8)'), topicsIn,
      h('label', { for: 'dl' }, 'Default line'), lineSelS,
      h('label', { class: 'check', for: 'is' }, issuesIn, h('span', null, h('b', null, 'Issues'), h('span', { class: 'muted' }, 'Let people report bugs and ask questions.'))),
      h('label', { class: 'check', for: 'tm' }, templateIn, h('span', null, h('b', null, 'Template repo'), h('span', { class: 'muted' }, 'Shows a "Use this template" button that makes a fresh copy with a clean history.'))),
      h('label', { class: 'check', for: 'ar' }, archivedIn, h('span', null, h('b', null, 'Archived'), h('span', { class: 'muted' }, 'Makes the repo read-only. People can still read, fork and star it.'))),
      h('p', null, h('button', { class: 'btn primary', onclick: guard(err, async () => {
        if (!licIn.value) throw new Error('Pick a license first: CC0 1.0 or the Unlicense.');
        const r = await api('/r/' + enc(owner) + '/' + enc(name), { method: 'PATCH', body: { license: licIn.value, name: rename.value, description: desc.value, private: priv.checked, website: webIn.value, defaultLine: lineSelS.value, archived: archivedIn.checked, template: templateIn.checked, issues: issuesIn.checked } });
        await api('/r/' + enc(owner) + '/' + enc(rename.value.trim() || name) + '/topics', { method: 'PUT', body: { topics: topicsIn.value.split(',').map((t) => t.trim()).filter(Boolean) } });
        toast('Saved.');
        if (r.name !== name) go('/' + owner + '/' + r.name + '/settings', true);
      }) }, 'Save changes')),
      err,
      h('h2', null, 'Collaborators'),
      h('p', { class: 'muted' }, 'Collaborators can see this repo even if it is private, and send saves to it. Only you can change its settings.'),
      h('div', { class: 'row2' }, addC, h('button', { class: 'btn primary small', type: 'button', onclick: guard(err, async () => { await api('/r/' + enc(owner) + '/' + enc(name) + '/collaborators', { method: 'POST', body: { username: addC.value } }); addC.value = ''; await drawCollabs(); toast('Added.'); }) }, 'Add')),
      box(collabBox),
      h('div', { class: 'pad' }),
      box(h('div', { class: 'hd' }, h('b', null, 'Danger zone')), h('div', { class: 'row' }, h('div', null, h('b', null, 'Delete this repo'), h('p', { class: 'muted' }, 'This removes every save and file for good. Type the repo name to confirm.'), confirm, ' ',
        h('button', { class: 'btn danger', onclick: guard(err, async () => {
          if (confirm.value !== name) throw new Error('Type ' + name + ' exactly to confirm.');
          await api('/r/' + enc(owner) + '/' + enc(name), { method: 'DELETE' });
          toast('Deleted.');
          go('/');
        }) }, 'Delete this repo'))))));
  }

  function docs() {
    setTitle('Learn Mint');
    const cmd = (c, d) => h('tr', null, h('td', null, c), h('td', null, d));
    show(h('article', { class: 'doc' },
      h('h1', null, 'Learn Mint'),
      h('p', null, 'Mint is a small, friendly way to keep every version of your project. Mintcode is where those versions live online. Mint is its own tool, written from scratch and free to use under the MIT License, the Unlicense or CC0, whichever you like.'),
      h('h2', null, 'Three ideas'),
      h('p', null, h('b', null, 'A save'), ' is a snapshot of your whole folder with a message, like "add the menu". There is no staging area, so you never have to pick which changes go in.'),
      h('p', null, h('b', null, 'A line'), ' is a name that points at your newest save. Every repo starts with the line "main". Start a new line to try an idea without touching main.'),
      h('p', null, h('b', null, 'Fingerprints'), ' are how Mint checks that nothing got changed or broken on the way. Every file and every save has one, and Mintcode checks them all when you send.'),
      h('h2', null, 'Get started'),
      h('p', null, 'Download the tool (it needs Node 18 or newer), then make a token under ', link('/settings', 'Settings'), '.'),
      h('pre', null, 'curl -O https://mintcode.radii-office.com/mint.mjs\nalias mint="node $PWD/mint.mjs"\nmint login <your token>\n\nmkdir my-project && cd my-project\nmint init my-name/my-project\necho "hello" > hello.txt\nmint save "my first save"\nmint send'),
      h('p', null, 'First make the repo on the website with "New repo". Then anyone can copy it with ', h('code', null, 'mint get my-name/my-project'), '.'),
      h('h2', null, 'Every command'),
      h('div', { class: 'card' }, h('table', null,
        cmd('mint login <token>', 'Sign in on this computer.'),
        cmd('mint get owner/name', 'Copy a repo into a new folder.'),
        cmd('mint get', 'Bring newer saves from the website into this folder.'),
        cmd('mint init [owner/name]', 'Turn this folder into a Mint folder.'),
        cmd('mint link owner/name', 'Connect this folder to a repo.'),
        cmd('mint status', 'See what changed since the last save.'),
        cmd('mint save "message"', 'Save everything that changed.'),
        cmd('mint log [count]', 'List the saves, newest first.'),
        cmd('mint send', 'Send your new saves to Mintcode.'),
        cmd('mint line [name]', 'List lines, or switch to one (it is made if it is new).'),
        cmd('mint restore <file>', 'Put a file back the way the last save had it.'),
        cmd('mint restore --all', 'Put every file back (throws away unsaved changes).'),
        cmd('mint diff [file]', 'See what changed since the last save, line by line.'),
        cmd('mint show [save]', 'See one save: its message and what it changed.'),
        cmd('mint undo', 'Take back the last save you have not sent yet. Your files stay as they are.'),
        cmd('mint mark <name> [message]', 'Give the newest sent save a name, like v1.0.'),
        cmd('mint marks', 'List the marks.'),
        cmd('mint fork owner/name', 'Make your own copy of a repo on the website.'),
        cmd('mint create <name>', 'Make a new repo. Options: --private, --description "...", --license MIT.'),
        cmd('mint license [id]', 'List the license templates, or write one into this folder.'),
        cmd('mint issues / mint issue "title"', 'List open issues, or make one.'),
        cmd('mint whoami / mint logout', 'See who you are logged in as, or log out.'))),
      h('h2', null, 'Skipping files'),
      h('p', null, 'Make a file called ', h('code', null, '.mintignore'), ' and list names to skip, one per line, like ', h('code', null, 'dist/'), ' or ', h('code', null, '*.log'), '. Mint always skips .mint, .git, node_modules and .DS_Store. Files over 1 MB are skipped for now.'),
      h('h2', null, 'Licenses'),
      h('p', null, 'A license tells people what they may do with your code. When you make a repo, pick one from the License list and it is added as a file called LICENSE. For a repo you already have, add a file with "license" in its name and press the License templates button. In a terminal, ', h('code', null, 'mint license MIT'), ' writes one into your folder.'),
      h('h2', null, 'Forks, marks, issues and friends'),
      h('p', null, h('b', null, 'Fork'), ' makes your own copy of a repo with all its saves, in a moment. ', h('b', null, 'Marks'), ' give a save a name like v1.0, and every mark has a ZIP download. ', h('b', null, 'Issues'), ' are for bugs and ideas. ', h('b', null, 'Collaborators'), ' are people you let send saves to your repo (add them in its Settings). Open any save to see what changed in each file, line by line, and use "History" on a file to see every save that touched it.'),
      h('h2', null, 'Pull requests'),
      h('p', null, 'A pull request asks to merge the changes on one line into another, even from your own fork. Fork the repo, save and send your changes, then press New pull request on the original. The owner can read every changed line, review, and merge. If both sides changed the same file, they pick which version to keep. Say "fixes #3" in a save message or a pull request and issue 3 closes when it lands on the default line.'),
      h('h2', null, 'Also in Mintcode'),
      h('p', null, 'Labels and assignees on issues, reactions, notifications and Watch, following people, a profile with pinned repos (and a README if you make a repo named like you), repo topics you can browse from Explore, code search, Record (which save wrote each line), Insights, Spoons, Knives and Whisks for merging pull requests, an archive switch, a default line, template repos with a Use this template button, and keyboard shortcuts (press ? to see them).'),
      h('h2', null, 'Keydown files'),
      h('p', null, 'A file whose name ends in ', h('code', null, '.kd'), ' is a Keydown file. On the website it is drawn finished, with a switch to see its source. A README.kd shows up on the front page of its repo, just like a README.md. When you add or edit a .kd file, a button opens the Keydown editor with Source, View and Visual modes.'),
      h('h2', null, 'Good to know'),
      h('p', null, 'Mint does not merge two sets of changes on one line yet. If you and the website both changed a line, start a new line for one of them. Only you and the collaborators you add can send saves to a repo.')));
  }

  // ---------- the router ----------
  // ---------- admins ----------
  async function adminPage() {
    if (!me || !me.admin) return show(h('div', { class: 'wrap' }, h('div', { class: 'box inpad' }, h('h2', null, 'Admins only'), link('/', 'Back to Mintcode'))));
    setTitle('Admin');
    const TABS = [['overview', 'Overview'], ['people', 'People'], ['repos', 'Repos'], ['reports', 'Reports'], ['site', 'Site'], ['audit', 'Activity log']];
    const tab = TABS.some((t) => t[0] === q().get('tab')) ? q().get('tab') : 'overview';
    const tabs = h('nav', { class: 'utabs' }, TABS.map(([k, l]) => h('a', { href: '/admin' + (k === 'overview' ? '' : '?tab=' + k), 'data-link': true, class: tab === k ? 'on' : '' }, l)));
    const body = tab === 'people' ? adminPeople() : tab === 'repos' ? adminRepos() : tab === 'reports' ? await adminReports() : tab === 'site' ? await adminSite() : tab === 'audit' ? await adminAudit() : await adminOverview();
    show(h('div', { class: 'wrap' }, h('h1', null, 'Admin'), tabs, h('div', { class: 'adminbody' }, body)));
  }
  async function adminOverview() {
    const s = await api('/admin/stats');
    const set = await api('/admin/settings');
    const days = (rows) => { const out = []; for (let i = 13; i >= 0; i--) { const k = new Date(Date.now() - i * 864e5).toISOString().slice(0, 10); out.push({ k, n: (rows.find((x) => x.d === k) || {}).n || 0 }); } return out; };
    const chart = (title, rows) => { const d = days(rows); const max = Math.max(1, ...d.map((x) => x.n)); return box(h('div', { class: 'inpad' }, h('h3', null, title), h('div', { class: 'bars', role: 'img', 'aria-label': title }, d.map((x) => h('div', { class: 'bar', title: x.k + ': ' + x.n }, h('i', { style: 'height:' + Math.round((x.n / max) * 100) + '%' }), h('span', null, x.k.slice(8))))))); };
    const tile = (n, l, to) => h(to ? 'a' : 'div', to ? { class: 'tile', href: to, 'data-link': true } : { class: 'tile' }, h('b', null, n), h('span', null, l));
    return h('div', null,
      !set.reg_open || set.readonly ? h('div', { class: 'announce' }, h('span', null, (set.readonly ? 'Read-only mode is ON. ' : '') + (!set.reg_open ? 'New sign-ups are paused.' : '')), h('a', { class: 'btn small', href: '/admin?tab=site', 'data-link': true }, 'Change')) : null,
      h('div', { class: 'tiles' }, tile(s.users, 'people', '/admin?tab=people'), tile(s.repos, 'public repos', '/admin?tab=repos'), tile(s.privateRepos, 'private repos'), tile(s.saves, 'saves'), tile(s.issues, 'issues'), tile(s.prs, 'pull requests'), tile(s.reports, 'open reports', '/admin?tab=reports'), tile(s.bans, 'suspended')),
      chart('New people, last 14 days', s.signupDays), chart('New repos, last 14 days', s.repoDays),
      box(h('div', { class: 'inpad' }, h('h3', null, 'Newest people'), s.newest.map((u) => h('div', { class: 'arow' }, link('/' + u.username, '@' + u.username), h('span', { class: 'muted small' }, ago(u.created)))))));
  }
  function adminPeople() {
    const wrap = h('div');
    const list = box();
    const more = h('div', { class: 'more' });
    const find = h('input', { type: 'search', placeholder: 'Find a person', 'aria-label': 'Find a person', maxlength: 30 });
    let cursor = null, term = '', tm = 0;
    const row = (u) => {
      const post = (suffix, body) => api('/admin/users/' + enc(u.username) + '/' + suffix, { method: 'POST', body });
      const act = (label, fn, cls) => h('button', { type: 'button', class: cls || '', onclick: safe(async (e) => { const d = e.currentTarget.closest('details'); if (d) d.removeAttribute('open'); await fn(); }) }, label);
      const menu = u.admin ? null : h('details', { class: 'menu' }, h('summary', { class: 'btn small' }, 'Actions'), h('div', { class: 'pop right' },
        act(u.banned ? 'Lift suspension' : 'Suspend', async () => { if (u.banned) await post('unban'); else { const why = prompt('Why? (shown to them)'); if (why === null) return; await post('ban', { reason: why }); } toast('Done.'); load(true); }),
        act('Sign out everywhere', async () => { await post('signout'); toast('Signed out everywhere.'); }),
        act('Set a new password', async () => { const pw = prompt('New password for @' + u.username + ' (8 or more characters):'); if (!pw) return; await post('password', { password: pw }); toast('Password changed, and they were signed out.'); }),
        act('Delete the account and its repos', async () => { if (prompt('Type ' + u.username + ' to delete the account and everything in it for good:') !== u.username) return toast('Cancelled.'); await post('delete'); toast('Deleted.'); load(true); }, 'danger')));
      return h('div', { class: 'arow inpad' }, h('div', null, link('/' + u.username, '@' + u.username), u.admin ? h('span', { class: 'badge' }, 'Admin') : null, u.banned ? h('span', { class: 'badge bad' }, 'Suspended' + (u.banned_reason ? ': ' + u.banned_reason : '')) : null,
        h('div', { class: 'muted small' }, 'Joined ' + ago(u.created) + ' · ' + u.repos + ' repos · ' + u.followers + ' followers · ' + (u.last_login ? 'signed in ' + ago(u.last_login) : 'never signed in'))), menu);
    };
    const load = safe(async (fresh) => {
      if (fresh === true) { cursor = null; list.replaceChildren(); }
      more.replaceChildren();
      const r = await api('/admin/users?q=' + enc(term) + (cursor ? '&before=' + cursor : ''));
      if (!r.users.length && !list.children.length) list.append(h('div', { class: 'empty' }, 'Nobody found.'));
      r.users.forEach((u) => list.append(row(u)));
      cursor = r.cursor;
      if (cursor) more.append(h('button', { class: 'btn', type: 'button', onclick: load }, 'Load more'));
    });
    find.addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(() => { term = find.value.trim(); load(true); }, 250); });
    put(wrap, h('div', { class: 'row2' }, find), list, more);
    load(true);
    return wrap;
  }
  function adminRepos() {
    const wrap = h('div');
    const list = box();
    const find = h('input', { type: 'search', placeholder: 'Find a repo or an owner', 'aria-label': 'Find a repo', maxlength: 60 });
    let tm = 0, term = '';
    const load = safe(async () => {
      const r = await api('/admin/repos?q=' + enc(term));
      const post = (x, suffix) => api('/admin/repos/' + enc(x.owner) + '/' + enc(x.name) + '/' + suffix, { method: 'POST' });
      put(list, r.repos.length ? r.repos.map((x) => h('div', { class: 'arow inpad' }, h('div', null, link('/' + x.owner + '/' + x.name, x.owner + ' / ' + x.name), h('span', { class: 'badge' }, x.private ? 'Private' : 'Public'), x.featured ? h('span', { class: 'badge good' }, 'Featured') : null,
        h('div', { class: 'muted small' }, x.saves + ' saves · ' + x.stars + ' stars · updated ' + ago(x.updated) + (x.description ? ' · ' + x.description : ''))),
        h('details', { class: 'menu' }, h('summary', { class: 'btn small' }, 'Actions'), h('div', { class: 'pop right' },
          x.private ? null : h('button', { type: 'button', onclick: safe(async (e) => { e.currentTarget.closest('details').removeAttribute('open'); await post(x, x.featured ? 'unfeature' : 'feature'); toast(x.featured ? 'No longer featured.' : 'Featured on the front page.'); load(); }) }, x.featured ? 'Stop featuring' : 'Feature on the front page'),
          h('button', { type: 'button', class: 'danger', onclick: safe(async (e) => { e.currentTarget.closest('details').removeAttribute('open'); if (!confirm('Delete ' + x.owner + '/' + x.name + ' and all its saves, issues and pull requests?')) return; await post(x, 'delete'); toast('Deleted.'); load(); }) }, 'Delete the repo'))))) : h('div', { class: 'empty' }, 'No repos found.'));
    });
    find.addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(() => { term = find.value.trim(); load(); }, 250); });
    put(wrap, h('div', { class: 'row2' }, find), list);
    load();
    return wrap;
  }
  async function adminReports() {
    const r = await api('/admin/reports');
    const list = box();
    const draw = (items) => put(list, items.length ? items.map((it) => h('div', { class: 'arow inpad' }, h('div', null, h('div', { class: 'muted small' }, 'Reported by @' + it.reporter + ' ' + ago(it.created)), h('b', null, it.reason), h('div', null, link('/' + it.owner + '/' + it.repo, it.owner + ' / ' + it.repo))),
      h('button', { class: 'btn small', type: 'button', onclick: safe(async () => { await api('/admin/reports/' + it.id + '/dismiss', { method: 'POST' }); items = items.filter((x) => x !== it); draw(items); }) }, 'Dismiss'))) : h('div', { class: 'empty' }, 'No reports. All calm.'));
    draw(r.items);
    return list;
  }
  async function adminSite() {
    const set = await api('/admin/settings');
    const save = (patch) => api('/admin/settings', { method: 'POST', body: patch });
    const toggle = (label, hint, on, key) => { const cb = h('input', { type: 'checkbox', checked: on, onchange: safe(async () => { await save({ [key]: cb.checked }); toast('Saved.'); }) }); return h('label', { class: 'checkrow' }, cb, h('span', null, h('b', null, label), h('div', { class: 'muted small' }, hint))); };
    const err = errBox();
    const text = h('input', { placeholder: 'Announcement for everyone', maxlength: 280, 'aria-label': 'Announcement' });
    const days = h('select', { 'aria-label': 'How long' }, [['1', '1 day'], ['7', '7 days'], ['30', '30 days'], ['0', 'Until removed']].map(([v, l]) => h('option', { value: v }, l)));
    const list = h('div');
    const draw = async () => {
      const r = await api('/admin/announcements');
      put(list, r.items.map((a) => h('div', { class: 'arow' }, h('span', null, a.text, h('div', { class: 'muted small' }, ago(a.created) + (a.ends ? ', ends ' + new Date(a.ends).toLocaleDateString() : ''))), h('button', { class: 'btn small', type: 'button', onclick: safe(async () => { await api('/admin/announcements/' + a.id, { method: 'DELETE' }); draw(); }) }, 'Remove'))));
    };
    await draw();
    return h('div', null,
      box(h('div', { class: 'inpad' }, h('h3', null, 'Site controls'),
        toggle('New sign-ups are open', 'Turn off to pause registrations.', set.reg_open, 'reg_open'),
        toggle('Read-only mode', 'Nobody but admins can save, edit or post anything. Handy while you fix something.', set.readonly, 'readonly'))),
      box(h('div', { class: 'inpad' }, h('h3', null, 'Announcements'), h('div', { class: 'row2' }, text, days, h('button', { class: 'btn primary', type: 'button', onclick: guard(err, async () => { await api('/admin/announcements', { method: 'POST', body: { text: text.value, days: parseInt(days.value, 10) } }); text.value = ''; draw(); toast('Posted.'); }) }, 'Post')), err, list)));
  }
  async function adminAudit() {
    const r = await api('/admin/audit');
    return box(r.items.length ? r.items.map((a) => h('div', { class: 'arow inpad' }, h('span', null, h('b', null, '@' + a.admin), ' ', h('code', null, a.action)), h('span', { class: 'muted small' }, new Date(a.created).toLocaleString()))) : h('div', { class: 'empty' }, 'Nothing yet.'));
  }
  async function showAnnouncements() {
    try {
      const { items, readonly } = await api('/announcements');
      let seen = [];
      try { seen = (localStorage.getItem('mint_ann_seen') || '').split(',').filter(Boolean); } catch (e) {}
      const fresh = items.filter((a) => !seen.includes(String(a.id)));
      let bar = document.getElementById('banner');
      if (!bar) { bar = h('div', { id: 'banner' }); app.parentNode.insertBefore(bar, app); }
      put(bar, readonly ? h('div', { class: 'announce', role: 'status' }, h('span', null, 'Mintcode is read-only for a moment while we fix something. You can still read everything.')) : null,
        fresh.map((a) => h('div', { class: 'announce', role: 'status' }, h('span', null, a.text), h('button', { type: 'button', class: 'btn small', onclick: () => { seen.push(String(a.id)); try { localStorage.setItem('mint_ann_seen', seen.slice(-30).join(',')); } catch (e) {} showAnnouncements(); } }, 'Got it'))));
    } catch (e) {}
  }

  async function render() {
    const my = ++tick;
    window.scrollTo(0, 0);
    const seg = location.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    try {
      const [a, b, c, d] = seg;
      if (!seg.length || a === 'explore') await home();
      else if (a === 'login' && !b) authPage('login');
      else if (a === 'register' && !b) authPage('register');
      else if (a === 'new' && !b) newRepo();
      else if (a === 'settings' && !b) await settings();
      else if (a === 'admin' && !b) await adminPage();
      else if (a === 'docs' && !b) docs();
      else if (a === 'notifications' && !b) await notificationsPage();
      else if (!b && q().get('tab') === 'starred') await starredPage(a);
      else if (!b) await profile(a, q().get('tab'));
      else if (!c) await repoFiles(a, b);
      else if (c === 'file') await repoFile(a, b);
      else if (c === 'edit') await repoEdit(a, b);
      else if (c === 'saves') await repoSaves(a, b);
      else if (c === 'marks') await repoMarks(a, b);
      else if (c === 'history') await repoHistory(a, b);
      else if (c === 'pulls' && d === 'new') await repoPullNew(a, b);
      else if (c === 'pulls' && d === 'whisk') await repoWhisk(a, b);
      else if (c === 'knife') await repoKnife(a, b);
      else if (c === 'pulls' && d) await repoPull(a, b, d);
      else if (c === 'pulls') await repoPulls(a, b);
      else if (c === 'labels') await repoLabels(a, b);
      else if (c === 'search') await repoSearch(a, b);
      else if (c === 'record' || c === 'blame') await repoRecord(a, b);
      else if (c === 'insights') await repoInsights(a, b);
      else if (c === 'issues' && d === 'new') await repoIssueNew(a, b);
      else if (c === 'issues' && d) await repoIssue(a, b, d);
      else if (c === 'issues') await repoIssues(a, b);
      else if (c === 'save' && d) await repoSave(a, b, d);
      else if (c === 'settings') await repoSettings(a, b);
      else throw Object.assign(new Error('There is nothing here.'), { status: 404 });
    } catch (e) {
      if (my !== tick) return;
      show(h('div', { class: 'card empty' }, h('h2', null, e.status === 404 ? 'Not found' : 'Oops'), h('p', null, e.message), link('/', 'Back to the front page')));
    }
  }

  // ---------- keyboard shortcuts ----------
  function shortcutsDialog() {
    const rows = [['/', 'Search repos and people'], ['t', 'Jump to "Go to file" in a repo'], ['g then n', 'Notifications'], ['g then c', 'Code (the files of the repo you are in)'], ['g then p', 'Pull requests of this repo'], ['g then i', 'Issues of this repo'], ['?', 'Show this list'], ['Esc', 'Close a window']];
    const box2 = h('div', { class: 'modal', role: 'dialog', 'aria-label': 'Keyboard shortcuts', onclick: (e) => { if (e.target === box2) box2.remove(); } },
      h('div', { class: 'sheet' }, h('div', { class: 'row' }, h('h2', null, 'Keyboard shortcuts'), h('button', { class: 'btn small', type: 'button', onclick: () => box2.remove() }, 'Close')), h('table', { class: 'keys' }, rows.map(([k, d]) => h('tr', null, h('td', null, h('kbd', null, k)), h('td', null, d))))));
    document.body.append(box2);
  }
  let gPending = 0;
  document.addEventListener('keydown', (e) => {
    const t = e.target;
    if (e.metaKey || e.ctrlKey || e.altKey || (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)))) return;
    if (e.key === 'Escape') { document.querySelectorAll('.modal').forEach((m) => m.remove()); return; }
    const repoBase = (() => { const m = location.pathname.match(/^\/([^/]+)\/([^/]+)/); return m && !['settings', 'docs', 'new', 'login', 'register', 'notifications', 'explore'].includes(m[1]) ? '/' + m[1] + '/' + m[2] : null; })();
    if (gPending && Date.now() - gPending < 1500) {
      gPending = 0;
      const to = { n: '/notifications', c: repoBase, p: repoBase && repoBase + '/pulls', i: repoBase && repoBase + '/issues' }[e.key];
      if (to) { e.preventDefault(); go(to); }
      return;
    }
    if (e.key === 'g') gPending = Date.now();
    else if (e.key === '/') { e.preventDefault(); document.getElementById('q').focus(); }
    else if (e.key === 't') { const g = document.querySelector('.gof'); if (g) { e.preventDefault(); g.focus(); } }
    else if (e.key === '?') shortcutsDialog();
  });
  // a menu closes when you click somewhere else
  document.addEventListener('click', (e) => document.querySelectorAll('details.menu[open]').forEach((d) => { if (!d.contains(e.target)) d.removeAttribute('open'); }));

  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || a.hasAttribute('download') || a.target) return;
    if ((a.getAttribute('href') || '').startsWith('#')) return;
    const u = new URL(a.href, location.href);
    if (u.origin !== location.origin || u.pathname === '/mint.mjs') return;
    e.preventDefault();
    go(u.pathname + u.search);
  });
  window.addEventListener('popstate', render);
  document.getElementById('search').addEventListener('submit', (e) => {
    e.preventDefault();
    go('/' + qs({ q: document.getElementById('q').value.trim() }));
  });

  api('/me').then((r) => { me = r.user; }).catch(() => {}).then(() => {
    showAnnouncements();
    drawNav();
    refreshUnread();
    setInterval(refreshUnread, 60000);
    render();
  });
})();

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
      const err = new Error(data.error || 'Something went wrong!');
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
      toast('Copied!');
    } catch (e) {
      toast('Select it and copy it by hand!');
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
  const PATHS = {
    repo: 'M3 2.5A1.5 1.5 0 0 1 4.5 1H13v11H4.5a.5.5 0 0 0 0 1H13v2H4.5A1.5 1.5 0 0 1 3 13.5z',
    folder: 'M1 3.5A1.5 1.5 0 0 1 2.5 2h3.3l1.5 1.5h6.2A1.5 1.5 0 0 1 15 5v7.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 1 12.5z',
    file: 'M3 2.5A1.5 1.5 0 0 1 4.5 1H9l4 4v8.5A1.5 1.5 0 0 1 11.5 15h-7A1.5 1.5 0 0 1 3 13.5z',
    star: 'M8 1.2 10 5.8 15 6.3 11.2 9.6 12.4 14.6 8 12 3.6 14.6 4.8 9.6 1 6.3 6 5.8z',
    branch: 'M4 2a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM4 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM12 2a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM3.4 5.5h1.2v5H3.4zM4 8.6c3 0 7.200-.4 7.400-3.100h1.200C12.200 9.300 8 10 4 10z',
    history: 'M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1zm0 1.5a5.500 5.500 0 1 1 0 11 5.500 5.500 0 0 1 0-11zM7.300 4h1.400v4.200l2.400 1.400-.7 1.200L7.300 9z',
    code: 'M5.700 4.300 2 8l3.700 3.700 1-1L4 8l2.700-2.700zM10.300 4.300l-1 1L12 8l-2.700 2.700 1 1L14 8z',
    plus: 'M7.250 2h1.500v5.250H14v1.500H8.750V14h-1.500V8.750H2v-1.500h5.250z',
    lock: 'M4 7V5a4 4 0 1 1 8 0v2h.500A1.500 1.500 0 0 1 14 8.500v5a1.500 1.500 0 0 1-1.500 1.500h-9A1.500 1.500 0 0 1 2 13.500v-5A1.500 1.500 0 0 1 3.500 7zm1.500 0h5V5a2.500 2.500 0 0 0-5 0z',
    gear: 'M7 1h2l.4 1.900 1.400.6 1.600-1.100 1.400 1.400-1.100 1.600.6 1.400L15 7v2l-1.900.4-.6 1.400 1.100 1.600-1.400 1.400-1.600-1.100-1.400.6L9 15H7l-.4-1.900-1.400-.6-1.600 1.100-1.400-1.400 1.100-1.600-.6-1.400L1 9V7l1.900-.4.6-1.400-1.100-1.600 1.400-1.400 1.600 1.100 1.400-.6zM8 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
    fork: 'M4 2a1.500 1.500 0 1 0 0 3 1.500 1.500 0 0 0 0-3zM12 2a1.500 1.500 0 1 0 0 3 1.500 1.500 0 0 0 0-3zM8 11a1.500 1.500 0 1 0 0 3 1.500 1.500 0 0 0 0-3zM3.400 4.500h1.200v1.300c0 .8.600 1.400 1.400 1.400h4c.8 0 1.400-.6 1.400-1.400V4.500h1.200v1.300c0 1.500-1.200 2.600-2.600 2.600H8.600v2.700H7.400V8.400H6c-1.500 0-2.600-1.200-2.600-2.600z',
    issue: 'M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1zm0 1.500a5.500 5.500 0 1 1 0 11 5.500 5.500 0 0 1 0-11zM8 5a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
    tag: 'M1 2h6.500L15 9.500 9.500 15 1 6.500zm3 1.500a1 1 0 1 0 0 2 1 1 0 0 0 0-2z',
    copy: 'M5 1.500h8A1.500 1.500 0 0 1 14.500 3v8A1.500 1.500 0 0 1 13 12.500H5A1.500 1.500 0 0 1 3.500 11V3A1.500 1.500 0 0 1 5 1.500zM1.500 5v8A1.500 1.500 0 0 0 3 14.500h8V13H3V5z',
  };
  const NS = 'http://www.w3.org/2000/svg';
  const icon = (name, cls) => {
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', '0 0 16 16');
    s.setAttribute('class', 'ic' + (cls ? ' ' + cls : ''));
    s.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', PATHS[name]);
    p.setAttribute('fill-rule', 'evenodd');
    s.append(p);
    return s;
  };
  const initial = (n) => (n || '?')[0].toUpperCase();
  const setTitle = (t) => (document.title = t ? t + ' · Mintcode' : 'Mintcode');
  const when = (t) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

  // ---------- the top bar ----------
  function drawNav() {
    const nav = document.getElementById('nav');
    nav.replaceChildren();
    if (me) {
      nav.append(
        h('a', { class: 'hbtn', href: '/new', 'data-link': true, title: 'Make a new repo' }, '+ New'),
        h('a', { href: '/settings', 'data-link': true }, 'Settings'),
        h('a', { href: '/' + me.username, 'data-link': true, title: 'Your profile' }, h('span', { class: 'avatar' }, initial(me.username)))
      );
    } else nav.append(h('a', { href: '/login', 'data-link': true }, 'Sign in'), h('a', { class: 'hbtn', href: '/register', 'data-link': true }, 'Sign up'));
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
        h('p', { class: 'muted small' }, 'Not sure which one? MIT is a good simple pick. These are the standard texts, but this is not legal advice!')));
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
    if (paths.length > 400) throw new Error('That is more than 400 files. Use the mint tool to get big repos!');
    const entries = [];
    let total = 0;
    let i = 0;
    const worker = async () => {
      while (i < paths.length) {
        const p = paths[i++];
        const b = await api('/r/' + enc(owner) + '/' + enc(name) + '/blob/' + save.tree[p]);
        const bytes = blobBytes(b);
        total += bytes.length;
        if (total > 30 * 1048576) throw new Error('That is over 30 MB. Use the mint tool to get it!');
        entries.push({ name: name + '/' + p, bytes });
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    entries.sort((a, b) => a.name.localeCompare(b.name));
    const blob = makeZip(entries);
    saveBytes(name + (label ? '-' + label : '') + '.zip', blob, 'application/zip');
    toast('Done!');
  }

  // ---------- real line-by-line differences ----------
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
  function diffView(ops) {
    const keep = new Array(ops.length).fill(false);
    ops.forEach((o, i) => { if (o[0] !== '=') for (let k = Math.max(0, i - 3); k <= Math.min(ops.length - 1, i + 3); k++) keep[k] = true; });
    const rows = [];
    let l1 = 0, l2 = 0, skipped = 0;
    ops.forEach((o, i) => {
      if (o[0] !== '+') l1++;
      if (o[0] !== '-') l2++;
      if (!keep[i]) { skipped++; return; }
      if (skipped) { rows.push(h('tr', { class: 'dskip' }, h('td', { colspan: 4 }, '... ' + skipped + ' unchanged line' + (skipped === 1 ? '' : 's') + ' ...'))); skipped = 0; }
      rows.push(h('tr', { class: 'd' + (o[0] === '+' ? 'add' : o[0] === '-' ? 'del' : 'ctx') }, h('td', { class: 'n' }, o[0] === '+' ? '' : l1), h('td', { class: 'n' }, o[0] === '-' ? '' : l2), h('td', { class: 'sg' }, o[0] === '=' ? '' : o[0]), h('td', null, o[1])));
    });
    if (skipped) rows.push(h('tr', { class: 'dskip' }, h('td', { colspan: 4 }, '... ' + skipped + ' unchanged line' + (skipped === 1 ? '' : 's') + ' ...')));
    return h('div', { class: 'code diff' }, h('table', null, rows));
  }
  async function textOf(owner, name, hash) {
    if (!hash) return '';
    const b = await api('/r/' + enc(owner) + '/' + enc(name) + '/blob/' + hash);
    return b.enc === 'utf8' ? b.content : null;
  }
  function diffEntry(owner, name, kind, path, oldHash, newHash, linkHref) {
    const body = h('div', { class: 'diffbody' }, h('p', { class: 'muted pad16' }, 'Loading...'));
    const stat = h('span', { class: 'dstat muted small' });
    const d = h('details', { class: 'diffentry' }, h('summary', { class: 'chg' }, h('span', { class: 't ' + kind }, kind), h('span', { class: 'dpath' }, path), stat), body);
    let done = false;
    d.addEventListener('toggle', async () => {
      if (!d.open || done) return;
      done = true;
      try {
        const [a, b] = await Promise.all([textOf(owner, name, oldHash), textOf(owner, name, newHash)]);
        if (a === null || b === null) return put(body, h('p', { class: 'muted pad16' }, 'This is a binary file, so there is no line comparison.'));
        const la = linesOf(a), lb = linesOf(b);
        if (la.length > 3000 || lb.length > 3000) return put(body, h('p', { class: 'muted pad16' }, 'This file is too long to compare here. Use "mint diff" on your computer!'));
        const ops = diffLines(la, lb);
        if (!ops) return put(body, h('p', { class: 'muted pad16' }, 'Too many changes to show here!'));
        stat.textContent = '+' + ops.filter((o) => o[0] === '+').length + ' −' + ops.filter((o) => o[0] === '-').length;
        put(body, linkHref ? h('div', { class: 'pad16' }, link(linkHref, 'View the whole file')) : null, diffView(ops));
      } catch (e) {
        put(body, h('p', { class: 'err pad16' }, e.message));
      }
    });
    return d;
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
  async function home() {
    setTitle('');
    const search = q().get('q') || '';
    document.getElementById('q').value = search;
    const [ex, mine] = await Promise.all([api('/explore' + qs({ q: search })), me && !search ? api('/users/' + enc(me.username)) : null]);
    const exList = ex.repos.length ? h('div', { class: 'rlist' }, ex.repos.map((r) => repoItem(r))) : h('div', { class: 'empty' }, search ? 'Nothing matched that search!' : 'No public repos yet. Be the first!');
    if (mine) {
      const list = h('div');
      const draw = (f) => {
        const items = mine.repos.filter((r) => r.name.toLowerCase().includes(f.toLowerCase()));
        list.replaceChildren(...(items.length ? items.map((r) => h('a', { class: 'item', href: '/' + me.username + '/' + r.name, 'data-link': true }, icon(r.private ? 'lock' : 'repo', 'muted'), me.username + '/' + r.name)) : [h('p', { class: 'muted small' }, mine.repos.length ? 'No repos match!' : 'You have no repos yet.')]));
      };
      const find = h('input', { placeholder: 'Find a repo...', 'aria-label': 'Find a repo', oninput: () => draw(find.value) });
      draw('');
      show(h('div', { class: 'wrap' }, h('div', { class: 'dash' },
        h('aside', { class: 'sidelist' }, h('h3', null, 'Your repos ', h('a', { class: 'btn primary small', href: '/new', 'data-link': true }, icon('plus'), 'New')), find, list),
        h('section', null, h('h2', null, 'Explore'), exList))));
      return;
    }
    show(
      !me && !search ? h('section', { class: 'hero' }, h('div', { class: 'in' },
        h('h1', null, 'Where your code lives, kept simple!'),
        h('p', null, 'Mintcode keeps every version of your project safe with Mint, a friendly way to save your work. One command saves everything that changed, with no staging step and no scary words!'),
        h('div', { class: 'row2' }, h('a', { class: 'btn primary', href: '/register', 'data-link': true }, 'Sign up for free'), h('a', { class: 'btn', href: '/docs', 'data-link': true }, 'How Mint works')))) : null,
      h('div', { class: 'wrap' }, h('h2', null, search ? 'Results for "' + search + '"' : 'Explore repos'), exList));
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
        toast(mode === 'login' ? 'Welcome back!' : 'Welcome to Mintcode!');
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
    const licSel = h('select', { id: 'lic', 'aria-label': 'License' }, h('option', { value: '' }, 'None (you can add one later)'));
    const licHint = h('p', { class: 'muted small' }, 'A license tells people what they may do with your code. Without one, nobody may use it!');
    let lics = [];
    loadLicenses().then((l) => {
      lics = l;
      let kind = '';
      let grp = null;
      l.forEach((x) => { if (x.kind !== kind) { kind = x.kind; grp = h('optgroup', { label: kind }); licSel.append(grp); } grp.append(h('option', { value: x.id }, x.name)); });
      licSel.value = 'MIT';
      licSel.dispatchEvent(new Event('change'));
    }).catch(() => {});
    licSel.addEventListener('change', () => { const x = lics.find((y) => y.id === licSel.value); licHint.textContent = x ? x.summary : 'A license tells people what they may do with your code. Without one, nobody may use it!'; });
    show(h('form', { class: 'formpage', onsubmit: guard(err, async () => {
      const r = await api('/repos', { method: 'POST', body: { name: name.value, description: desc.value, private: priv.checked } });
      const first = [];
      const chosen = lics.find((x) => x.id === licSel.value);
      if (chosen) first.push({ path: chosen.file, content: fillLicense(chosen, String(new Date().getFullYear()), me.username) });
      if (readme.checked) first.push({ path: readmeKd.checked ? 'README.kd' : 'README.md', content: '# ' + r.name + '\n\n' + (desc.value || 'A new Mint repo!') + '\n' });
      if (first.length) await api('/r/' + enc(r.owner) + '/' + enc(r.name) + '/edit', { method: 'POST', body: { files: first, message: 'Start the repo' } });
      go('/' + r.owner + '/' + r.name);
    }) },
      h('h1', null, 'Create a new repo'),
      h('p', { class: 'intro' }, 'A repo holds your project\'s files and every save you make. It starts on the line "main"!'),
      h('label', { for: 'n' }, 'Repo name'), name,
      h('label', { for: 'd' }, 'Description (optional)'), desc,
      h('label', { for: 'lic' }, 'License'), licSel, licHint,
      h('div', { class: 'pad' }),
      h('label', { class: 'opt', for: 'v1' }, pub, icon('repo'), h('span', null, h('b', null, 'Public'), h('span', { class: 'muted' }, 'Anyone can see this repo. Only you and your collaborators can send saves to it!'))),
      h('label', { class: 'opt', for: 'v2' }, priv, icon('lock'), h('span', null, h('b', null, 'Private'), h('span', { class: 'muted' }, 'Only you and your collaborators can see this repo!'))),
      h('hr', { class: 'rule' }),
      h('label', { class: 'check', for: 'rd' }, readme, h('span', null, h('b', null, 'Add a README'), h('span', { class: 'muted' }, 'A place to tell people what your project is!'))),
      h('label', { class: 'check', for: 'rk' }, readmeKd, h('span', null, h('b', null, 'Write the README in Keydown'), h('span', { class: 'muted' }, 'Makes README.kd, which shows chips, quotes and more. Untick it for a plain README.md!'))),
      err,
      h('p', null, h('button', { class: 'btn primary', type: 'submit' }, 'Create repo'))));
    name.focus();
  }
  async function settings() {
    if (!me) return go('/login', true);
    setTitle('Settings');
    const { tokens } = await api('/tokens');
    const err = errBox();
    const shown = h('div');
    const nameIn = h('input', { id: 'tn', maxlength: 40, placeholder: 'my laptop' });
    const list = box(h('div', { class: 'hd' }, h('b', null, 'Your tokens')), tokens.length ? tokens.map((t) =>
      h('div', { class: 'row' }, h('b', null, t.name || 'token'), h('span', { class: 'muted small' }, 'made ' + ago(t.created)),
        h('button', { class: 'btn danger small', style: null, onclick: guard(err, async () => { await api('/tokens/' + t.id, { method: 'DELETE' }); settings(); }) }, 'Delete'))) : h('div', { class: 'empty' }, 'No tokens yet!'));
    show(h('div', { class: 'formpage wide' },
      h('h1', null, 'Settings'),
      h('p', { class: 'intro' }, 'Signed in as ', h('b', null, me.username), '. ', h('button', { class: 'btn small', onclick: async () => { await api('/logout', { method: 'POST' }); me = null; drawNav(); go('/'); } }, 'Sign out')),
      h('h2', null, 'Tokens for the mint tool'),
      h('p', { class: 'muted' }, 'A token lets the mint tool on your computer send saves as you. Treat it like a password!'),
      h('label', { for: 'tn' }, 'Name for the new token'), nameIn,
      h('p', null, h('button', { class: 'btn primary', onclick: guard(err, async () => {
        const r = await api('/tokens', { method: 'POST', body: { name: nameIn.value || 'my computer' } });
        shown.replaceChildren(h('div', { class: 'tokenbox' }, h('p', null, 'Copy this now. It is only shown once!'), h('code', null, 'mint login ' + r.token)), h('button', { class: 'btn small', onclick: () => copy('mint login ' + r.token) }, 'Copy the command'));
        nameIn.value = '';
      }) }, 'Make a token')),
      shown, err, h('div', { class: 'pad' }), list));
  }

  async function profile(name) {
    const r = await api('/users/' + enc(name));
    setTitle(r.user.username);
    show(h('div', { class: 'wrap' }, h('div', { class: 'prof' },
      h('aside', null, h('div', { class: 'avatar big' }, initial(r.user.username)), h('div', { class: 'nm' }, r.user.username), h('p', { class: 'muted' }, 'Joined ' + when(r.user.created)), h('p', null, link('/' + r.user.username + '?tab=starred', icon('star'), ' Starred repos'))),
      h('section', null, h('h2', null, 'Repos ', h('span', { class: 'badge' }, r.repos.length)), r.repos.length ? h('div', { class: 'rlist' }, r.repos.map((x) => repoItem(x, r.user.username))) : h('div', { class: 'empty' }, 'No public repos yet!')))));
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
    const lineName = params.get('line') || (info.lines.find((l) => l.name === 'main') ? 'main' : info.lines[0] ? info.lines[0].name : 'main');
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
    const star = h('button', { class: 'btn small', onclick: async () => {
      if (!me) return go('/login');
      const s = await api(base.replace(/^\//, '/r/') + '/star', { method: 'POST' }).catch((e) => toast(e.message));
      if (!s) return;
      info.starred = s.starred;
      info.stars += s.starred ? 1 : -1;
      paint();
    } }, icon('star'), starLabel);
    const paint = () => {
      starLabel.textContent = info.starred ? ' Starred' : ' Star';
      count.textContent = String(info.stars);
    };
    paint();
    const tabLink = (id, label, ic, href) => h('a', { href, 'data-link': true, class: tab === id ? 'on' : '' }, icon(ic), label);
    return h('div', { class: 'rtop' }, h('div', { class: 'in' },
      h('div', { class: 'rtitle' }, icon('repo'), link('/' + r.owner, r.owner), h('span', { class: 'sl' }, '/'), link(base, r.name), h('span', { class: 'badge' }, r.private ? 'Private' : 'Public'),
        h('div', { class: 'acts' }, h('span', { class: 'btn-group' }, h('button', { class: 'btn small', type: 'button', title: 'Make your own copy', onclick: safe(() => forkRepo(info)) }, icon('fork'), ' Fork'), h('span', { class: 'btn small' }, String(info.forks || 0))), h('span', { class: 'btn-group' }, star, count))),
      info.forkedFrom ? h('div', { class: 'muted small forkline' }, 'forked from ', link('/' + info.forkedFrom.owner + '/' + info.forkedFrom.name, info.forkedFrom.owner + '/' + info.forkedFrom.name)) : null,
      h('nav', { class: 'utabs' },
        tabLink('files', 'Files', 'code', base + qs({ line: lineName })),
        tabLink('saves', 'Saves', 'history', base + '/saves' + qs({ line: lineName })),
        tabLink('marks', 'Marks', 'tag', base + '/marks' + qs({ line: lineName })),
        h('a', { href: base + '/issues', 'data-link': true, class: tab === 'issues' ? 'on' : '' }, icon('issue'), 'Issues', info.openIssues ? h('span', { class: 'badge' }, info.openIssues) : null),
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
        h('p', { class: 'muted small' }, 'Get the mint tool from the Learn Mint page, then run this in a terminal!'),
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
      info.lines.length > 1 ? h('div', { class: 'sec' }, h('h3', null, 'Lines'), h('ul', null, info.lines.map((l) => h('li', null, icon('branch'), link(base + qs({ line: l.name }), l.name))))) : null);
    if (!at) {
      repoPage(ctx, 'files', h('div', { class: 'rbody' }, h('div', null, box(h('div', { class: 'empty' },
        h('h2', null, 'This repo is empty!'),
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
      const li = h('li', null, icon('file'), link(base + '/file' + qs({ line: lineName, at: q().get('at'), path: licFile }), 'License'));
      aboutList.append(li);
      Promise.all([api('/r/' + enc(owner) + '/' + enc(name) + '/blob/' + save.tree[licFile]), loadLicenses()]).then(([b, lics]) => {
        const l = b.enc === 'utf8' ? detectLicense(b.content, lics) : null;
        if (l) li.replaceChildren(icon('file'), link(base + '/file' + qs({ line: lineName, at: q().get('at'), path: licFile }), l.name));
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
    const originalTable = rows.length ? h('table', { class: 'files' }, rows) : h('div', { class: 'empty' }, 'This folder is empty!');
    const tableHolder = h('div', null, originalTable);
    const gof = h('input', { class: 'gof', type: 'search', placeholder: 'Go to file...', 'aria-label': 'Go to file', autocomplete: 'off' });
    gof.addEventListener('input', () => {
      const v = gof.value.trim().toLowerCase();
      if (!v) return put(tableHolder, originalTable);
      const hits = Object.keys(save.tree).filter((p) => p.toLowerCase().includes(v)).sort().slice(0, 60);
      put(tableHolder, hits.length ? h('table', { class: 'files' }, hits.map((p) => h('tr', null, h('td', { class: 'ico' }, icon('file')), h('td', null, link(base + '/file' + qs({ ...keep, path: p }), p))))) : h('div', { class: 'empty' }, 'No file matches that!'));
    });
    repoPage(ctx, 'files', h('div', { class: 'rbody' },
      h('div', null,
        h('div', { class: 'toolbar' }, lineSelect(ctx, 'files'), h('a', { class: 'meta', href: base + '/saves' + qs({ line: lineName }), 'data-link': true }, icon('history'), 'Saves'), gof, h('span', { class: 'grow' }),
          info.isWriter && !q().get('at') ? h('a', { class: 'btn small', href: base + '/edit' + qs({ line: lineName, path: dir ? dir + '/' : '' }), 'data-link': true }, icon('plus'), 'Add file') : null, codeMenu(ctx)),
        crumbs,
        box(
          h('div', { class: 'hd' }, h('div', { class: 'latest', style: null },
            h('span', { class: 'avatar', style: null }, initial(save.author)), h('b', null, link('/' + save.author, save.author)),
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
    if (!hash) return repoPage(ctx, 'files', crumbs, box(h('div', { class: 'empty' }, 'That file is not in this save!')));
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
      const source = h('div', { class: 'code' }, h('table', null, lines.map((t, i) => h('tr', null, h('td', { class: 'n' }, i + 1), h('td', null, t)))));
      body = source;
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
    else body = h('div', { class: 'empty' }, 'This is a binary file, so there is nothing to show. Get it with the mint tool!');
    tools.append(h('b', null, parts[parts.length - 1]), h('span', { class: 'muted small' }, info2), h('span', { class: 'grow' }), viewSwitch, h('a', { class: 'btn small', href: base + '/history' + qs({ line: lineName, path }), 'data-link': true }, icon('history'), 'History'), h('button', { class: 'btn small', type: 'button', onclick: () => saveBytes(parts[parts.length - 1], blobBytes(b), b.enc === 'utf8' ? 'text/plain' : mime || 'application/octet-stream') }, 'Download'));
    if (info.isWriter && !q().get('at') && b.enc === 'utf8') {
      tools.append(h('a', { class: 'btn small', href: base + '/edit' + qs({ line: lineName, path }), 'data-link': true }, 'Edit'));
      let sure = false;
      const del = h('button', { class: 'btn danger small', onclick: async () => {
        if (!sure) { sure = true; del.textContent = 'Click again to delete'; return; }
        await api('/r/' + enc(owner) + '/' + enc(name) + '/edit', { method: 'POST', body: { line: lineName, path, remove: true } }).catch((e) => toast(e.message));
        toast('Deleted!');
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
    const hint = h('p', { class: 'muted small kdhint', hidden: true }, 'Source is the plain Keydown text, View shows it finished, and Visual lets you type on the finished page!');
    const startBtn = h('button', { class: 'btn small', type: 'button', hidden: true, onclick: () => startKd().catch((e) => toast(e.message)) }, '\u2728 Start the Keydown editor');
    const licBtn = h('button', { class: 'btn small', type: 'button', hidden: true, onclick: safe(() => licenseDialog((text) => { if (area.value.trim() && !confirm('Replace what is in the box with the license?')) return; area.value = text; toast('License added!'); })) }, icon('file'), 'License templates');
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
      toast('Saved!');
      go(base + '/file' + qs({ line: lineName, path }));
    }) },
      h('h2', null, isNew ? 'Add a new file' : 'Edit file'),
      h('label', { for: 'pa' }, 'File path'), pathIn,
      h('p', { class: 'muted small kdhint' }, 'Tips: a name ending in .kd (like README.kd) is a Keydown file, and a name with "license" in it gets a License templates button!'),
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
    repoPage(ctx, 'saves', h('div', { class: 'toolbar' }, lineSelect(ctx, 'saves')), r.saves.length ? box(h('div', { class: 'saves' }, out)) : box(h('div', { class: 'empty' }, 'No saves on this line yet!')));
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
      box(h('div', { class: 'hd' }, h('h2', { style: null }, s.message)), h('div', { class: 'row' }, h('span', { class: 'avatar' }, initial(s.author)), h('b', null, link('/' + s.author, s.author)), h('span', { class: 'muted' }, 'saved ' + ago(s.time)), h('span', { class: 'grow' }),
        s.parent ? h('span', { class: 'muted small' }, 'after ', link(base + '/save/' + s.parent + qs({ line: lineName }), s.parent.slice(0, 8))) : h('span', { class: 'muted small' }, 'the very first save'),
        h('code', { class: 'sha' }, s.id.slice(0, 12)), h('a', { class: 'btn small', href: base + qs({ line: lineName, at: s.id }), 'data-link': true }, icon('code'), 'Browse files'))),
      h('div', { class: 'pad' }),
      box(h('div', { class: 'hd' }, h('b', null, 'Showing ' + rows.length + ' changed file' + (rows.length === 1 ? '' : 's')), h('span', { class: 'muted small' }, 'Open a file to see what changed')),
        rows.length ? rows.slice(0, 40).map(([t, k]) => diffEntry(owner, name, t, k, before[k], s.tree[k], t === 'removed' ? null : base + '/file' + qs({ line: lineName, at: s.id, path: k }))) : h('div', { class: 'empty' }, 'No file changes in this save!'),
        rows.length > 40 ? h('div', { class: 'pad16 muted small' }, '...and ' + (rows.length - 40) + ' more files. Use "mint diff" on your computer to see them all!') : null));
  }

  // ---------- forking, marks, issues, history ----------
  async function forkRepo(info) {
    if (!me) return go('/login');
    const owner = info.repo.owner, name = info.repo.name;
    let target = name;
    for (;;) {
      try {
        const r = await api('/r/' + enc(owner) + '/' + enc(name) + '/fork', { method: 'POST', body: { name: target } });
        toast('Forked!');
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
        toast('Marked!');
        render();
      }) }, h('b', null, 'Put a mark on the newest save of "' + lineName + '"'), h('div', { class: 'row2' }, nameIn, msgIn, h('button', { class: 'btn primary small', type: 'submit' }, icon('tag'), 'Make mark')), h('p', { class: 'muted small' }, 'A mark is a name for one save, like a version number. It never moves!'), err) : null,
      h('div', { class: 'pad' }),
      r.marks.length ? box(h('div', { class: 'hd' }, h('b', null, r.marks.length + (r.marks.length === 1 ? ' mark' : ' marks'))), r.marks.map((m) =>
        h('div', { class: 'row' }, icon('tag'), h('div', { style: null, class: 'markinfo' }, h('b', null, m.name), h('div', { class: 'muted small' }, (m.message ? m.message + ' · ' : '') + 'save ' + m.save_id.slice(0, 8) + (m.save_message ? ' "' + m.save_message + '"' : '') + ' · ' + ago(m.created))),
          h('span', { class: 'grow' }), h('a', { class: 'btn small', href: base + qs({ line: lineName, at: m.save_id }), 'data-link': true }, icon('code'), 'Browse'),
          h('button', { class: 'btn small', type: 'button', onclick: safe(() => downloadZip(owner, name, m.save_id, m.name)) }, 'ZIP'),
          info.isWriter ? h('button', { class: 'btn danger small', type: 'button', onclick: safe(async () => { if (!confirm('Remove the mark ' + m.name + '? The save stays.')) return; await api('/r/' + enc(owner) + '/' + enc(name) + '/marks/' + enc(m.name), { method: 'DELETE' }); render(); }) }, 'Remove') : null)))
        : box(h('div', { class: 'empty' }, h('h2', null, 'No marks yet'), h('p', null, 'Marks name special saves, like releases!'))));
  }

  async function repoIssues(owner, name) {
    const ctx = await loadRepo(owner, name);
    const { base } = ctx;
    const state = q().get('state') === 'closed' ? 'closed' : 'open';
    setTitle('Issues · ' + owner + '/' + name);
    const r = await api('/r/' + enc(owner) + '/' + enc(name) + '/issues?state=' + state);
    repoPage(ctx, 'issues',
      h('div', { class: 'toolbar' }, h('span', { class: 'fview' }, h('button', { type: 'button', 'aria-pressed': String(state === 'open'), onclick: () => go(base + '/issues') }, r.open + ' open'), h('button', { type: 'button', 'aria-pressed': String(state === 'closed'), onclick: () => go(base + '/issues?state=closed') }, r.closed + ' closed')), h('span', { class: 'grow' }),
        h('a', { class: 'btn primary small', href: base + '/issues/new', 'data-link': true }, icon('plus'), 'New issue')),
      r.issues.length ? box(r.issues.map((i) => h('div', { class: 'row' }, icon('issue', i.state === 'open' ? 'open' : 'closed'), h('div', { class: 'markinfo' }, h('a', { class: 'ititle', href: base + '/issues/' + i.number, 'data-link': true }, i.title), h('div', { class: 'muted small' }, '#' + i.number + ' opened ' + ago(i.created) + ' by ' + i.author)), h('span', { class: 'grow' }), i.comments ? h('span', { class: 'meta' }, icon('comment'), i.comments) : null)))
        : box(h('div', { class: 'empty' }, h('h2', null, state === 'open' ? 'No open issues' : 'No closed issues'), h('p', null, state === 'open' ? 'Found a bug or have an idea? Tell the owner!' : '')))); 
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
    const r = await api('/r/' + enc(owner) + '/' + enc(name) + '/issues/' + enc(num));
    const i = r.issue;
    setTitle(i.title + ' · ' + owner + '/' + name);
    const err = errBox();
    const text = h('textarea', { id: 'ic', maxlength: 3000, 'aria-label': 'Write a comment', placeholder: 'Write a comment...' });
    const card = (who, when2, content) => h('div', { class: 'box icard' }, h('div', { class: 'hd' }, h('span', { class: 'avatar' }, initial(who)), h('b', null, link('/' + who, who)), h('span', { class: 'muted small' }, when2)), h('div', { class: 'ibody' }, content));
    repoPage(ctx, 'issues',
      h('div', { class: 'ihead' }, h('h1', null, i.title, ' ', h('span', { class: 'muted' }, '#' + i.number)), h('span', { class: 'badge istate ' + i.state }, i.state === 'open' ? 'Open' : 'Closed')),
      card(i.author, 'opened ' + ago(i.created), i.body ? issueText(i.body, base) : h('span', { class: 'muted' }, 'No details given.')),
      r.comments.map((c) => card(c.author, ago(c.created), issueText(c.body, base))),
      me ? h('div', { class: 'box pad16 icard' }, text, err, h('div', { class: 'row2' },
        h('button', { class: 'btn primary', type: 'button', onclick: guard(err, async () => { if (!text.value.trim()) throw new Error('Write something first!'); await api('/r/' + enc(owner) + '/' + enc(name) + '/issues/' + i.number + '/comments', { method: 'POST', body: { body: text.value } }); render(); }) }, 'Comment'),
        r.canManage ? h('button', { class: 'btn', type: 'button', onclick: guard(err, async () => { await api('/r/' + enc(owner) + '/' + enc(name) + '/issues/' + i.number, { method: 'PATCH', body: { state: i.state === 'open' ? 'closed' : 'open' } }); render(); }) }, i.state === 'open' ? 'Close issue' : 'Reopen issue') : null))
        : h('p', { class: 'muted' }, link('/login', 'Sign in'), ' to comment.'));
  }

  async function repoHistory(owner, name) {
    const ctx = await loadRepo(owner, name);
    const { lineName, base } = ctx;
    const path = q().get('path') || '';
    setTitle('History of ' + path);
    const r = await api('/r/' + enc(owner) + '/' + enc(name) + '/history' + qs({ path, line: lineName }));
    repoPage(ctx, 'files', h('div', { class: 'crumbs' }, link(base + qs({ line: lineName }), name), h('span', { class: 'sep' }, '/'), link(base + '/file' + qs({ line: lineName, path }), path), h('span', { class: 'sep' }, '/'), h('b', null, 'History')),
      r.history.length ? box(h('div', { class: 'saves' }, r.history.map((x) => h('div', { class: 'row' }, h('div', null, h('a', { class: 'msg', href: base + '/save/' + x.id + qs({ line: lineName }), 'data-link': true }, x.message), h('span', { class: 'meta' }, h('span', { class: 'badge' }, x.change), h('b', null, x.author), ' ' + ago(x.time))),
        h('div', { class: 'meta' }, x.hash ? h('a', { class: 'btn small', href: base + '/file' + qs({ line: lineName, at: x.id, path }), 'data-link': true }, 'View this version') : null, h('a', { class: 'btn small', href: base + '/save/' + x.id + qs({ line: lineName }), 'data-link': true }, h('span', { class: 'sha' }, x.id.slice(0, 8)))))))) : box(h('div', { class: 'empty' }, 'No history for that file on this line!')));
  }

  async function starredPage(name) {
    const r = await api('/users/' + enc(name) + '/starred');
    setTitle('Starred by ' + name);
    show(h('div', { class: 'wrap' }, h('h2', null, 'Repos starred by ', link('/' + name, name)), r.repos.length ? h('div', { class: 'rlist' }, r.repos.map((x) => repoItem(x))) : h('div', { class: 'empty' }, 'Nothing starred yet!')));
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
      h('label', { class: 'check', for: 'sp' }, priv, h('span', null, h('b', null, 'Private'), h('span', { class: 'muted' }, 'Only you can see this repo!'))),
      h('p', null, h('button', { class: 'btn primary', onclick: guard(err, async () => {
        const r = await api('/r/' + enc(owner) + '/' + enc(name), { method: 'PATCH', body: { name: rename.value, description: desc.value, private: priv.checked } });
        toast('Saved!');
        if (r.name !== name) go('/' + owner + '/' + r.name + '/settings', true);
      }) }, 'Save changes')),
      err,
      h('h2', null, 'Collaborators'),
      h('p', { class: 'muted' }, 'Collaborators can see this repo even if it is private, and send saves to it. Only you can change its settings!'),
      h('div', { class: 'row2' }, addC, h('button', { class: 'btn primary small', type: 'button', onclick: guard(err, async () => { await api('/r/' + enc(owner) + '/' + enc(name) + '/collaborators', { method: 'POST', body: { username: addC.value } }); addC.value = ''; await drawCollabs(); toast('Added!'); }) }, 'Add')),
      box(collabBox),
      h('div', { class: 'pad' }),
      box(h('div', { class: 'hd' }, h('b', null, 'Danger zone')), h('div', { class: 'row' }, h('div', null, h('b', null, 'Delete this repo'), h('p', { class: 'muted' }, 'This removes every save and file for good. Type the repo name to confirm.'), confirm, ' ',
        h('button', { class: 'btn danger', onclick: guard(err, async () => {
          if (confirm.value !== name) throw new Error('Type ' + name + ' exactly to confirm!');
          await api('/r/' + enc(owner) + '/' + enc(name), { method: 'DELETE' });
          toast('Deleted!');
          go('/');
        }) }, 'Delete this repo'))))));
  }

  function docs() {
    setTitle('Learn Mint');
    const cmd = (c, d) => h('tr', null, h('td', null, c), h('td', null, d));
    show(h('article', { class: 'doc' },
      h('h1', null, 'Learn Mint'),
      h('p', null, 'Mint is a small, friendly way to keep every version of your project. Mintcode is where those versions live online. Mint is its own tool, written from scratch and free to use under the MIT License, the Unlicense or CC0, whichever you like!'),
      h('h2', null, 'Three ideas'),
      h('p', null, h('b', null, 'A save'), ' is a snapshot of your whole folder with a message, like "add the menu". There is no staging area, so you never have to pick which changes go in!'),
      h('p', null, h('b', null, 'A line'), ' is a name that points at your newest save. Every repo starts with the line "main". Start a new line to try an idea without touching main!'),
      h('p', null, h('b', null, 'Fingerprints'), ' are how Mint checks that nothing got changed or broken on the way. Every file and every save has one, and Mintcode checks them all when you send!'),
      h('h2', null, 'Get started'),
      h('p', null, 'Download the tool (it needs Node 18 or newer), then make a token under ', link('/settings', 'Settings'), '.'),
      h('pre', null, 'curl -O https://mintcode.radii-office.com/mint.mjs\nalias mint="node $PWD/mint.mjs"\nmint login <your token>\n\nmkdir my-project && cd my-project\nmint init my-name/my-project\necho "hello" > hello.txt\nmint save "my first save"\nmint send'),
      h('p', null, 'First make the repo on the website with "New repo". Then anyone can copy it with ', h('code', null, 'mint get my-name/my-project'), '!'),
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
      h('p', null, 'Make a file called ', h('code', null, '.mintignore'), ' and list names to skip, one per line, like ', h('code', null, 'dist/'), ' or ', h('code', null, '*.log'), '. Mint always skips .mint, .git, node_modules and .DS_Store. Files over 1 MB are skipped for now!'),
      h('h2', null, 'Licenses'),
      h('p', null, 'A license tells people what they may do with your code. When you make a repo, pick one from the License list and it is added as a file called LICENSE. For a repo you already have, add a file with "license" in its name and press the License templates button. In a terminal, ', h('code', null, 'mint license MIT'), ' writes one into your folder!'),
      h('h2', null, 'Forks, marks, issues and friends'),
      h('p', null, h('b', null, 'Fork'), ' makes your own copy of a repo with all its saves, in a moment. ', h('b', null, 'Marks'), ' give a save a name like v1.0, and every mark has a ZIP download. ', h('b', null, 'Issues'), ' are for bugs and ideas. ', h('b', null, 'Collaborators'), ' are people you let send saves to your repo (add them in its Settings). Open any save to see what changed in each file, line by line, and use "History" on a file to see every save that touched it!'),
      h('h2', null, 'Keydown files'),
      h('p', null, 'A file whose name ends in ', h('code', null, '.kd'), ' is a Keydown file. On the website it is drawn finished, with a switch to see its source. A README.kd shows up on the front page of its repo, just like a README.md. When you add or edit a .kd file, a button opens the Keydown editor with Source, View and Visual modes!'),
      h('h2', null, 'Good to know'),
      h('p', null, 'Mint does not merge two sets of changes on one line yet. If you and the website both changed a line, start a new line for one of them. Only you and the collaborators you add can send saves to a repo!')));
  }

  // ---------- the router ----------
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
      else if (a === 'docs' && !b) docs();
      else if (!b && q().get('tab') === 'starred') await starredPage(a);
      else if (!b) await profile(a);
      else if (!c) await repoFiles(a, b);
      else if (c === 'file') await repoFile(a, b);
      else if (c === 'edit') await repoEdit(a, b);
      else if (c === 'saves') await repoSaves(a, b);
      else if (c === 'marks') await repoMarks(a, b);
      else if (c === 'history') await repoHistory(a, b);
      else if (c === 'issues' && d === 'new') await repoIssueNew(a, b);
      else if (c === 'issues' && d) await repoIssue(a, b, d);
      else if (c === 'issues') await repoIssues(a, b);
      else if (c === 'save' && d) await repoSave(a, b, d);
      else if (c === 'settings') await repoSettings(a, b);
      else throw Object.assign(new Error('There is nothing here!'), { status: 404 });
    } catch (e) {
      if (my !== tick) return;
      show(h('div', { class: 'card empty' }, h('h2', null, e.status === 404 ? 'Not found' : 'Oops'), h('p', null, e.message), link('/', 'Back to the front page')));
    }
  }

  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || a.hasAttribute('download') || a.target) return;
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
    drawNav();
    render();
  });
})();

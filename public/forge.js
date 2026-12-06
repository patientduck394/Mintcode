// Mintcode Forge: the motion and the small helpers on top of the page (Unlicense / CC0). It never touches app.js: it watches #app and dresses up what appears.
// Loading bar, light that follows the pointer, button ripples, the sliding tab underline, staggered entrances, the home page terminal, code colors,
// a rendered README, copy buttons, the star burst, count-up numbers and the Cmd/Ctrl+K command palette. Everything is built with textContent (no innerHTML).
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const app = document.getElementById('app'), root = document.documentElement;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const h = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const NS = 'http://www.w3.org/2000/svg';
  const ic = (name) => { const s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'ic'); const spec = window.__VADIVAM && window.__VADIVAM[name]; if (spec) for (const [tag, attrs] of spec.o) { const p = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) p.setAttribute(k, v); s.appendChild(p); } return s; };

  // ---------- the loading bar ----------
  const bar = h('div'); bar.id = 'forge-bar'; document.body.appendChild(bar); let barT = 0, barW = 0;
  const barStart = () => { clearInterval(barT); bar.classList.add('on'); barW = 14; bar.style.width = barW + '%'; barT = setInterval(() => { barW += (88 - barW) * 0.12; bar.style.width = barW + '%'; }, 160); };
  const barDone = () => { if (!bar.classList.contains('on')) return; clearInterval(barT); bar.style.width = '100%'; setTimeout(() => { bar.classList.remove('on'); bar.style.width = '0'; }, 380); };
  document.addEventListener('click', (e) => { const a = e.target.closest && e.target.closest('a[data-link]'); if (a && !e.defaultPrevented && !e.metaKey && !e.ctrlKey && !e.shiftKey && a.getAttribute('href') !== location.pathname + location.search) barStart(); }, true);
  addEventListener('popstate', barStart);

  // ---------- light that follows the pointer, and button ripples ----------
  const CARD = '.box, .featbox, .pincard, .tile, .icard, .rlist .item';
  let raf = 0, last = null;
  addEventListener('pointermove', (e) => { last = e; if (raf) return; raf = requestAnimationFrame(() => { raf = 0; root.style.setProperty('--mx', last.clientX + 'px'); root.style.setProperty('--my', last.clientY + 'px'); const c = last.target.closest && last.target.closest(CARD); if (c) { const r = c.getBoundingClientRect(); c.style.setProperty('--sx', last.clientX - r.left + 'px'); c.style.setProperty('--sy', last.clientY - r.top + 'px'); } }); }, { passive: true });
  document.addEventListener('pointerdown', (e) => { const b = e.target.closest && e.target.closest('.btn'); if (!b || calm) return; const r = b.getBoundingClientRect(), s = Math.max(r.width, r.height) * 2, p = h('span', 'rip'); p.style.cssText = 'width:' + s + 'px;height:' + s + 'px;left:' + (e.clientX - r.left - s / 2) + 'px;top:' + (e.clientY - r.top - s / 2) + 'px'; b.appendChild(p); setTimeout(() => p.remove(), 700); }, true);

  // ---------- the tab underline slides from the old tab to the new one ----------
  let lastTab = null;
  const placeTabs = () => $$('.utabs').forEach((t) => {
    const on = t.querySelector('a.on'); if (!on) return; let ind = t.querySelector('.tabind'), first = !ind; if (!ind) { ind = h('div', 'tabind'); t.appendChild(ind); }
    const L = on.offsetLeft, W = on.offsetWidth; if (first && lastTab && Date.now() - lastTab.t < 20000 && !calm) { ind.style.transition = 'none'; ind.style.left = lastTab.l + 'px'; ind.style.width = lastTab.w + 'px'; ind.getBoundingClientRect(); ind.style.transition = ''; }
    ind.style.left = L + 'px'; ind.style.width = W + 'px'; lastTab = { l: L, w: W, t: Date.now() };
  });
  addEventListener('resize', placeTabs);

  // ---------- staggered entrances ----------
  const stagger = (sel, max) => $$(sel).forEach((e, i) => { if (e.dataset.fi) return; e.dataset.fi = '1'; e.style.setProperty('--i', Math.min(i, max)); });

  // ---------- the terminal on the front page ----------
  const LINES = [['p', '$ ', 'mint init', 0.5, 8], ['ok', '\u2713 ', 'Made the repo "lattice" on the line main', 1.5], ['p', '$ ', 'mint save "Add retries with backoff"', 2.4, 33], ['ok', '\u2713 ', 'Saved 2 files as 238ad9d3', 3.9], ['p', '$ ', 'mint send', 4.7, 9], ['hl', '\u2191 ', 'Sent 3 saves to mintcode.radii-office.com/you/lattice', 5.4], ['ok', '\u2713 ', 'Done in 0.4 s', 6.1]];
  const terminal = () => {
    const t = h('div', 'forgeterm'), b = h('div', 'bar'); b.append(h('i'), h('i'), h('i'), h('span', '', '~/lattice \u2014 mint')); const pre = h('pre');
    for (const [cls, mark, text, at, n] of LINES) { const l = h('span', 'l'); l.style.setProperty('--d', at + 's'); l.appendChild(h('span', cls === 'p' ? 'p' : cls, mark)); if (n) { const ty = h('span', 'ty', text); ty.style.setProperty('--n', text.length); ty.style.setProperty('--d', at + 's'); ty.style.setProperty('--dur', Math.max(0.5, text.length * 0.045) + 's'); l.appendChild(ty); } else l.appendChild(h('span', cls === 'ok' ? 'ok' : 'hl', text)); pre.appendChild(l); }
    const cur = h('span', 'l'); cur.style.setProperty('--d', '6.3s'); cur.append(h('span', 'p', '$ '), h('span', 'cur')); pre.appendChild(cur); t.append(b, pre); return t;
  };

  // ---------- code colors ----------
  const KW = {
    js: 'async await break case catch class const continue debugger default delete do else export extends finally for from function if import in instanceof let new of return static super switch this throw try typeof var void while with yield interface type enum implements public private protected readonly abstract as',
    py: 'and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case',
    rs: 'as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait type unsafe use where while',
    go: 'break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var',
    c: 'auto break case char class const continue default do double else enum extern float for goto if inline int long namespace new operator private protected public register return short signed sizeof static struct switch template this throw try typedef union unsigned using virtual void volatile while catch final abstract implements interface package import extends synchronized boolean byte null override fun val var when object',
    sh: 'if then else elif fi for while do done case esac in function return export local alias echo cd exit source',
    sql: 'select from where insert into values update set delete create table drop alter join left right inner outer on group by order limit having and or not null as distinct union primary key foreign references index',
    css: '',
  };
  const LANG = { js: 'js', mjs: 'js', cjs: 'js', jsx: 'js', ts: 'js', tsx: 'js', py: 'py', rs: 'rs', go: 'go', c: 'c', h: 'c', cc: 'c', cpp: 'c', hpp: 'c', java: 'c', cs: 'c', kt: 'c', swift: 'c', php: 'js', sh: 'sh', bash: 'sh', zsh: 'sh', zshrc: 'sh', sql: 'sql', css: 'css', scss: 'css', html: 'html', htm: 'html', xml: 'html', svg: 'html', json: 'json', toml: 'cfg', yml: 'cfg', yaml: 'cfg', ini: 'cfg', rb: 'py', lua: 'py' };
  const langOf = (name) => { const m = /\.([A-Za-z0-9]+)$/.exec(name || ''); return LANG[(m ? m[1] : (name || '').replace(/^\./, '')).toLowerCase()] || ''; };
  // split source text into [class, text] pieces: comments, strings, numbers, keywords, types, calls
  function tokenize(src, lang) {
    const out = [], set = new Set((KW[lang] || KW.js).split(' ')), hash = lang === 'py' || lang === 'sh' || lang === 'cfg', dash = lang === 'sql', slash = !hash && !dash && lang !== 'html' && lang !== 'json', block = ['js', 'c', 'rs', 'go', 'css', 'sql'].includes(lang);
    let i = 0, buf = ''; const flush = () => { if (buf) { out.push(['', buf]); buf = ''; } };
    const n = src.length;
    while (i < n) {
      const c = src[i], two = src.substr(i, 2);
      if ((slash && two === '//') || (hash && c === '#') || (dash && two === '--')) { flush(); let j = src.indexOf('\n', i); if (j < 0) j = n; out.push(['tk-c', src.slice(i, j)]); i = j; continue; }
      if (block && two === '/*') { flush(); let j = src.indexOf('*/', i + 2); j = j < 0 ? n : j + 2; out.push(['tk-c', src.slice(i, j)]); i = j; continue; }
      if (lang === 'html' && src.substr(i, 4) === '<!--') { flush(); let j = src.indexOf('-->', i); j = j < 0 ? n : j + 3; out.push(['tk-c', src.slice(i, j)]); i = j; continue; }
      if (lang === 'py' && (src.substr(i, 3) === '"""' || src.substr(i, 3) === "'''")) { flush(); const q = src.substr(i, 3); let j = src.indexOf(q, i + 3); j = j < 0 ? n : j + 3; out.push(['tk-s', src.slice(i, j)]); i = j; continue; }
      if (c === '"' || c === "'" || (c === '`' && (lang === 'js' || lang === 'go'))) {
        if (lang === 'rs' && c === "'" && !/^'(\\.|[^'\\])'/.test(src.slice(i, i + 5))) { buf += c; i++; continue; }
        flush(); let j = i + 1; while (j < n && src[j] !== c && (src[j] !== '\n' || c === '`')) { if (src[j] === '\\') j++; j++; } j = Math.min(n, j + 1); const key = lang === 'json' && /^\s*:/.test(src.slice(j, j + 4)); out.push([key ? 'tk-f' : 'tk-s', src.slice(i, j)]); i = j; continue;
      }
      if (/[0-9]/.test(c) && !/[A-Za-z0-9_$]/.test(src[i - 1] || ' ')) { flush(); const m = /^(0[xXbBoO][0-9a-fA-F_]+|\d[\d_]*\.?\d*(?:[eE][+-]?\d+)?)/.exec(src.slice(i, i + 40)); out.push(['tk-n', m[0]]); i += m[0].length; continue; }
      if (lang === 'html' && c === '<') { flush(); const m = /^<\/?[A-Za-z][\w:-]*/.exec(src.slice(i, i + 60)); if (m) { out.push(['tk-p', m[0].startsWith('</') ? '</' : '<']); out.push(['tk-k', m[0].replace(/^<\/?/, '')]); i += m[0].length; continue; } }
      if (/[A-Za-z_$]/.test(c) && !/[A-Za-z0-9_$]/.test(src[i - 1] || ' ')) {
        flush(); const m = /^[A-Za-z_$][\w$-]*/.exec(src.slice(i, i + 80)); let w = m[0]; if (lang !== 'css' && lang !== 'html' && lang !== 'sh') w = /^[A-Za-z_$][\w$]*/.exec(w)[0]; const nx = src[i + w.length];
        let cls = ''; if (set.has(w) && lang !== 'css') cls = 'tk-k'; else if (/^(true|false|null|nil|None|True|False|undefined|NaN|Infinity)$/.test(w)) cls = 'tk-n'; else if (lang === 'css' && nx === ':') cls = 'tk-f'; else if (nx === '(' && lang !== 'json') cls = 'tk-f'; else if (/^[A-Z][A-Za-z0-9]+$/.test(w) && lang !== 'sql') cls = 'tk-t'; else if (lang === 'html' && nx === '=') cls = 'tk-f';
        if (cls) { out.push([cls, w]); i += w.length; continue; }
        buf += w; i += w.length; continue;
      }
      buf += c; i++;
    }
    flush(); return out;
  }
  const lineSpans = (src, lang) => { const lines = [[]]; for (const [cls, text] of tokenize(src, lang)) { const parts = text.split('\n'); parts.forEach((p, k) => { if (k) lines.push([]); if (p) lines[lines.length - 1].push([cls, p]); }); } return lines; };
  const paint = (td, toks) => { td.textContent = ''; for (const [cls, text] of toks) { if (cls) td.appendChild(h('span', cls, text)); else td.appendChild(document.createTextNode(text)); } };
  const highlightFile = () => {
    if (!/\/file$/.test(location.pathname)) return; const lang = langOf(new URLSearchParams(location.search).get('path') || ''); if (!lang) return;
    $$('.code:not(.diff):not(.blame):not([data-hl])').forEach((box) => {
      box.dataset.hl = '1'; const rows = $$('tr', box); if (!rows.length || rows.length > 4000) return; const cells = rows.map((r) => r.children[1]); if (cells.some((c) => !c)) return;
      const src = cells.map((c) => c.textContent).join('\n'); const lines = lineSpans(src, lang); if (lines.length !== cells.length) return; cells.forEach((c, i) => paint(c, lines[i]));
    });
  };

  // ---------- colors inside diffs (the word-level marks stay) ----------
  const highlightDiffs = () => $$('.diffentry:not([data-hl]), .rcard:not([data-hl])').forEach((box) => {
    const path = ($('.dpath', box) || {}).textContent || ''; const lang = langOf(path); box.dataset.hl = '1'; if (!lang) return;
    $$('td.tx', box).forEach((td) => {
      const text = td.textContent; if (!text.trim() || text.length > 400) return;
      const marks = []; let off = 0; td.childNodes.forEach((n) => { const len = n.textContent.length; if (n.nodeType === 1 && n.tagName === 'MARK') marks.push([off, off + len, n.className]); off += len; });
      const toks = tokenize(text, lang); td.textContent = ''; let pos = 0;
      const put = (from, to, cls) => { if (to <= from) return; let seg = text.slice(from, to); const m = marks.find((x) => from >= x[0] && to <= x[1]); let node = cls ? h('span', cls, seg) : document.createTextNode(seg); if (m) { const mk = h('mark', m[2]); mk.appendChild(node); node = mk; } td.appendChild(node); };
      for (const [cls, t] of toks) { const end = pos + t.length; const cuts = [pos, end]; for (const m of marks) for (const c of [m[0], m[1]]) if (c > pos && c < end) cuts.push(c); cuts.sort((x, y) => x - y); for (let i = 0; i < cuts.length - 1; i++) put(cuts[i], cuts[i + 1], cls); pos = end; }
    });
  });

  // ---------- a README as a real page ----------
  const SAFE = /^(https?:|mailto:|#|\/)/i;
  function inline(text, into) {
    const re = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(~~[^~\n]+~~)|(\*[^*\n]+\*)|(!?\[[^\]\n]*\]\([^)\s]+\))/g; let i = 0, m;
    while ((m = re.exec(text))) {
      if (m.index > i) into.appendChild(document.createTextNode(text.slice(i, m.index))); const t = m[0];
      if (m[1]) into.appendChild(h('code', '', t.slice(1, -1))); else if (m[2]) into.appendChild(h('strong', '', t.slice(2, -2))); else if (m[3]) into.appendChild(h('s', '', t.slice(2, -2))); else if (m[4]) into.appendChild(h('em', '', t.slice(1, -1)));
      else { const k = /^(!?)\[([^\]]*)\]\(([^)\s]+)\)$/.exec(t); if (k && SAFE.test(k[3])) { if (k[1]) { const im = h('img'); im.src = k[3]; im.alt = k[2]; into.appendChild(im); } else { const a = h('a', '', k[2]); a.href = k[3]; if (/^https?:/i.test(k[3])) { a.target = '_blank'; a.rel = 'noopener noreferrer'; } into.appendChild(a); } } else into.appendChild(document.createTextNode(t)); }
      i = m.index + t.length;
    }
    if (i < text.length) into.appendChild(document.createTextNode(text.slice(i)));
  }
  function markdown(text) {
    const out = h('div', 'md-body'), L = text.replace(/\r/g, '').split('\n'); let i = 0;
    while (i < L.length) {
      const ln = L[i];
      if (!ln.trim()) { i++; continue; }
      const fence = /^```\s*([\w+-]*)/.exec(ln); if (fence) { const body = []; i++; while (i < L.length && !/^```/.test(L[i])) body.push(L[i++]); i++; const pre = h('pre'), code = h('code'); const lang = LANG[(fence[1] || '').toLowerCase()] || (KW[(fence[1] || '').toLowerCase()] !== undefined ? fence[1].toLowerCase() : ''); const src = body.join('\n'); if (lang) { const ls = lineSpans(src, lang); ls.forEach((toks, k) => { if (k) code.appendChild(document.createTextNode('\n')); for (const [cls, t] of toks) code.appendChild(cls ? h('span', cls, t) : document.createTextNode(t)); }); } else code.textContent = src; pre.appendChild(code); const cp = h('button', 'copy', 'Copy'); cp.type = 'button'; cp.onclick = () => { try { navigator.clipboard.writeText(src); cp.textContent = 'Copied!'; cp.classList.add('done'); setTimeout(() => { cp.textContent = 'Copy'; cp.classList.remove('done'); }, 1400); } catch (e) { /* no clipboard */ } }; pre.appendChild(cp); out.appendChild(pre); continue; }
      const hd = /^(#{1,6})\s+(.*)$/.exec(ln); if (hd) { const e = h('h' + hd[1].length); inline(hd[2], e); out.appendChild(e); i++; continue; }
      if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(ln)) { out.appendChild(h('hr')); i++; continue; }
      if (/^>\s?/.test(ln)) { const b = []; while (i < L.length && /^>\s?/.test(L[i])) b.push(L[i++].replace(/^>\s?/, '')); const q = h('blockquote'), p = h('p'); inline(b.join(' '), p); q.appendChild(p); out.appendChild(q); continue; }
      if (/^\s*([-*+]|\d+\.)\s+/.test(ln)) { const ord = /^\s*\d+\./.test(ln), ul = h(ord ? 'ol' : 'ul'); while (i < L.length && /^\s*([-*+]|\d+\.)\s+/.test(L[i])) { const li = h('li'); inline(L[i].replace(/^\s*([-*+]|\d+\.)\s+/, ''), li); ul.appendChild(li); i++; } out.appendChild(ul); continue; }
      if (/^\|.*\|\s*$/.test(ln) && /^\|?\s*:?-{2,}/.test(L[i + 1] || '')) { const cells = (r) => r.replace(/^\||\|\s*$/g, '').split('|').map((x) => x.trim()), tb = h('table'), hr = h('tr'); cells(ln).forEach((c) => { const th = h('th'); inline(c, th); hr.appendChild(th); }); tb.appendChild(hr); i += 2; while (i < L.length && /^\|.*\|\s*$/.test(L[i])) { const tr = h('tr'); cells(L[i]).forEach((c) => { const td = h('td'); inline(c, td); tr.appendChild(td); }); tb.appendChild(tr); i++; } out.appendChild(tb); continue; }
      const para = []; while (i < L.length && L[i].trim() && !/^(#{1,6}\s|```|>\s?|\s*([-*+]|\d+\.)\s+|(-{3,}|\*{3,})\s*$)/.test(L[i])) para.push(L[i++]); const p = h('p'); inline(para.join(' '), p); out.appendChild(p);
    }
    return out;
  }
  const renderReadme = () => $$('.readme:not([data-md])').forEach((box) => { const pre = $('pre', box), hd = $('.hd', box); if (!pre || !hd) return; box.dataset.md = '1'; if (!/\.md\b/i.test(hd.textContent) || pre.textContent.length > 120000) return; pre.replaceWith(markdown(pre.textContent)); });

  // ---------- the star burst and count-up numbers ----------
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('button.btn'); if (!b || calm || !/\bStar(red)?\b/.test(b.textContent)) return; const r = b.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2, cols = ['#ffb454', '#2fe0a8', '#38d6e8', '#ffffff'];
    for (let k = 0; k < 16; k++) { const s = h('i', 'spark'), a = (k / 16) * 6.2832 + Math.random() * 0.4, d = 34 + Math.random() * 38; s.style.cssText = 'left:' + cx + 'px;top:' + cy + 'px;--x:' + Math.cos(a) * d + 'px;--y:' + Math.sin(a) * d + 'px;--c:' + cols[k % 4]; document.body.appendChild(s); setTimeout(() => s.remove(), 900); }
  }, true);
  const countUp = () => $$('.tile b, .stat b').forEach((b) => { if (b.dataset.cu || calm) return; b.dataset.cu = '1'; const n = parseInt(b.textContent.replace(/,/g, ''), 10); if (!Number.isFinite(n) || n < 2 || n > 1e7 || String(n) !== b.textContent.replace(/,/g, '').trim()) return; const t0 = performance.now(); const step = (t) => { const k = Math.min(1, (t - t0) / 900); b.textContent = String(Math.round(n * (1 - Math.pow(1 - k, 3)))); if (k < 1) requestAnimationFrame(step); }; requestAnimationFrame(step); });

  // ---------- the command palette ----------
  let pal = null, meName, meLoaded = false;
  const go = (url) => { const a = document.createElement('a'); a.href = url; a.setAttribute('data-link', ''); document.body.appendChild(a); a.click(); a.remove(); };
  async function loadMe() { if (meLoaded) return; meLoaded = true; try { const r = await fetch('/api/me'); const j = await r.json(); meName = j.user && j.user.username; } catch (e) { /* offline */ } }
  function palette() {
    if (pal) return pal; const ov = h('div'); ov.id = 'cmdk'; const panel = h('div', 'panel'), field = h('div', 'field'), inp = h('input'); inp.type = 'text'; inp.placeholder = 'Jump to a repo, a person or a page...'; inp.setAttribute('aria-label', 'Command palette'); inp.autocomplete = 'off'; inp.spellcheck = false; field.append(ic('search'), inp); const list = h('div', 'list'), foot = h('div', 'foot2'); foot.append(h('span', '', '\u2191\u2193 move'), h('span', '', 'Enter open'), h('span', '', 'Esc close')); panel.append(field, list, foot); ov.appendChild(panel); document.body.appendChild(ov);
    let items = [], at = 0, seq = 0, timer = 0;
    const close = () => { ov.classList.remove('open'); };
    const run = (it) => { close(); if (it.act) it.act(); else if (it.go) go(it.go); };
    const draw = () => { list.textContent = ''; if (!items.length) { list.appendChild(h('div', 'none', 'Nothing matches yet')); return; } let grp = ''; items.forEach((it, i) => { if (it.grp !== grp) { grp = it.grp; list.appendChild(h('div', 'grp', grp)); } const row = h('div', 'it' + (i === at ? ' on' : '')); row.style.setProperty('--i', Math.min(i, 12)); const t = h('div', 't'); t.append(h('b', '', it.t)); if (it.s) t.append(h('span', '', it.s)); row.append(ic(it.i || 'repo'), t, h('kbd', '', '\u21b5')); row.onmousemove = () => { if (at !== i) { at = i; $$('.it', list).forEach((x, k) => x.classList.toggle('on', k === i)); } }; row.onclick = () => run(it); list.appendChild(row); }); const on = $('.it.on', list); if (on) on.scrollIntoView({ block: 'nearest' }); };
    const base = () => { const m = /^\/([^/]+)\/([^/]+)/.exec(location.pathname), RES = new Set(['explore', 'login', 'register', 'new', 'settings', 'docs', 'admin', 'notifications']), b = [];
      if (m && !RES.has(m[1])) { const p = '/' + m[1] + '/' + m[2]; [['Files', '', 'code'], ['Saves', '/saves', 'history'], ['Issues', '/issues', 'issue'], ['Pull requests', '/pulls', 'pr'], ['Marks', '/marks', 'tag'], ['Search code', '/search', 'search'], ['Insights', '/insights', 'insights'], ['Settings', '/settings', 'gear']].forEach(([t, s, i]) => b.push({ grp: m[1] + '/' + m[2], t, s: 'This repo', i, go: p + s })); }
      b.push({ grp: 'Go to', t: 'Home', i: 'repo', go: '/' }, { grp: 'Go to', t: 'Explore repositories', i: 'search', go: '/explore' }, { grp: 'Go to', t: 'Documentation', s: 'How Mint works', i: 'file', go: '/docs' });
      if (meName) b.push({ grp: 'You', t: 'New repo', i: 'plus', go: '/new' }, { grp: 'You', t: 'Your profile', s: '@' + meName, i: 'users', go: '/' + meName }, { grp: 'You', t: 'Starred repos', i: 'star', go: '/' + meName + '?tab=starred' }, { grp: 'You', t: 'Notifications', i: 'bell', go: '/notifications' }, { grp: 'You', t: 'Settings', i: 'gear', go: '/settings' });
      else b.push({ grp: 'Account', t: 'Sign in', i: 'users', go: '/login' }, { grp: 'Account', t: 'Sign up', i: 'plus', go: '/register' });
      b.push({ grp: 'Look', t: 'Switch light and dark', i: 'sun', act: () => { const t = $('.themebtn'); if (t) t.click(); } }); return b; };
    const refresh = (q) => {
      const low = q.trim().toLowerCase(), mine = ++seq; const b = base().filter((x) => !low || (x.t + ' ' + (x.s || '')).toLowerCase().includes(low)); items = b.slice(0, 12); at = 0; draw(); clearTimeout(timer);
      if (low.length < 2) return; timer = setTimeout(async () => {
        try { const r = await fetch('/api/explore?q=' + encodeURIComponent(low)), j = await r.json(); if (mine !== seq) return; const repos = (j.repos || []).slice(0, 7).map((x) => ({ grp: 'Repos', t: x.owner + ' / ' + x.name, s: x.description || '', i: x.private ? 'lock' : 'repo', go: '/' + x.owner + '/' + x.name })); const extra = [{ grp: 'Search', t: 'Search everything for \u201c' + q.trim() + '\u201d', i: 'search', go: '/?q=' + encodeURIComponent(q.trim()) }]; if (/^[A-Za-z0-9_-]{2,40}$/.test(q.trim())) extra.unshift({ grp: 'People', t: 'Go to @' + q.trim(), s: 'A profile page', i: 'users', go: '/' + q.trim() }); items = repos.concat(extra, b).slice(0, 14); at = 0; draw(); } catch (e) { /* keep what is shown */ }
      }, 170);
    };
    inp.addEventListener('input', () => refresh(inp.value));
    inp.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown') { e.preventDefault(); at = (at + 1) % Math.max(1, items.length); draw(); } else if (e.key === 'ArrowUp') { e.preventDefault(); at = (at - 1 + items.length) % Math.max(1, items.length); draw(); } else if (e.key === 'Enter') { e.preventDefault(); if (items[at]) run(items[at]); } else if (e.key === 'Escape') { e.preventDefault(); close(); } });
    ov.addEventListener('pointerdown', (e) => { if (e.target === ov) close(); });
    pal = { open: async () => { await loadMe(); ov.classList.add('open'); inp.value = ''; refresh(''); setTimeout(() => inp.focus(), 20); }, close, isOpen: () => ov.classList.contains('open') }; return pal;
  }
  addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); const p = palette(); p.isOpen() ? p.close() : p.open(); } });

  // ---------- the pieces that need the page to exist ----------
  const hint = () => { const s = $('#search'); if (s && !$('.kbdhint', s)) s.appendChild(h('span', 'kbdhint', /Mac|iPhone|iPad/.test(navigator.platform) ? '\u2318K' : 'Ctrl K')); const i = $('#q'); if (i && !i.dataset.pal) { i.dataset.pal = '1'; i.placeholder = 'Search repositories and people'; } };
  let tm = 0;
  const dress = () => {
    hint(); stagger('.rlist .item', 14); stagger('.pincard', 8); stagger('.tile', 8); stagger('.saves .row', 14); stagger('table.files tr', 16); stagger('.icard', 8); stagger('.note', 10); stagger('.cgrid .cell', 120); stagger('.diff tr.dadd, .diff tr.ddel', 40); stagger('.code:not(.diff):not(.blame) tr', 30);
    const hero = $('.hero .in'); if (hero && !$('.forgeterm', hero)) { const left = h('div', 'heroleft'); while (hero.firstChild) left.appendChild(hero.firstChild); hero.append(left, terminal()); }
    placeTabs(); highlightFile(); highlightDiffs(); renderReadme(); countUp(); if (!$('main > p.muted.pad')) barDone();
  };
  new MutationObserver(() => { clearTimeout(tm); tm = setTimeout(dress, 30); }).observe(app, { childList: true, subtree: true });
  new MutationObserver(() => { hint(); }).observe(document.body, { childList: true });
  dress();
})();

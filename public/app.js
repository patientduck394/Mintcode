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
    show(h('form', { class: 'formpage', onsubmit: guard(err, async () => {
      const r = await api('/repos', { method: 'POST', body: { name: name.value, description: desc.value, private: priv.checked } });
      if (readme.checked) await api('/r/' + enc(r.owner) + '/' + enc(r.name) + '/edit', { method: 'POST', body: { path: readmeKd.checked ? 'README.kd' : 'README.md', content: '# ' + r.name + '\n\n' + (desc.value || 'A new Mint repo!') + '\n', message: 'Start the repo' } });
      go('/' + r.owner + '/' + r.name);
    }) },
      h('h1', null, 'Create a new repo'),
      h('p', { class: 'intro' }, 'A repo holds your project\'s files and every save you make. It starts on the line "main"!'),
      h('label', { for: 'n' }, 'Repo name'), name,
      h('label', { for: 'd' }, 'Description (optional)'), desc,
      h('div', { class: 'pad' }),
      h('label', { class: 'opt', for: 'v1' }, pub, icon('repo'), h('span', null, h('b', null, 'Public'), h('span', { class: 'muted' }, 'Anyone can see this repo. Only you can send saves to it!'))),
      h('label', { class: 'opt', for: 'v2' }, priv, icon('lock'), h('span', null, h('b', null, 'Private'), h('span', { class: 'muted' }, 'Only you can see this repo!'))),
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
      h('aside', null, h('div', { class: 'avatar big' }, initial(r.user.username)), h('div', { class: 'nm' }, r.user.username), h('p', { class: 'muted' }, 'Joined ' + when(r.user.created))),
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
        h('div', { class: 'acts' }, h('span', { class: 'btn-group' }, star, count))),
      h('nav', { class: 'utabs' },
        tabLink('files', 'Files', 'code', base + qs({ line: lineName })),
        tabLink('saves', 'Saves', 'history', base + '/saves' + qs({ line: lineName })),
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
        h('p', { class: 'muted small' }, 'Get the mint tool from the Learn Mint page, then run this in a terminal!')));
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
        info.isOwner ? h('p', null, h('a', { class: 'btn primary', href: base + '/edit' + qs({ line: lineName, path: 'README.md' }), 'data-link': true }, icon('plus'), 'Add a file here')) : null,
        info.isOwner ? h('p', { class: 'muted' }, 'or send your first save from your computer:') : null,
        info.isOwner ? h('pre', { class: 'box pad16' }, 'mint init ' + owner + '/' + name + '\nmint save "first save"\nmint send') : null)), ), about));
      return;
    }
    const { save } = await api('/r/' + enc(owner) + '/' + enc(name) + '/saves/' + at);
    const { dirs, files } = treeLevel(save.tree, dir);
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
    repoPage(ctx, 'files', h('div', { class: 'rbody' },
      h('div', null,
        h('div', { class: 'toolbar' }, lineSelect(ctx, 'files'), h('a', { class: 'meta', href: base + '/saves' + qs({ line: lineName }), 'data-link': true }, icon('history'), 'Saves'), h('span', { class: 'grow' }),
          info.isOwner && !q().get('at') ? h('a', { class: 'btn small', href: base + '/edit' + qs({ line: lineName, path: dir ? dir + '/' : '' }), 'data-link': true }, icon('plus'), 'Add file') : null, codeMenu(ctx)),
        crumbs,
        box(
          h('div', { class: 'hd' }, h('div', { class: 'latest', style: null },
            h('span', { class: 'avatar', style: null }, initial(save.author)), h('b', null, link('/' + save.author, save.author)),
            h('span', { class: 'msg' }, save.message),
            h('span', { class: 'rt' }, h('a', { class: 'sha', href: base + '/save/' + save.id + qs({ line: lineName }), 'data-link': true }, save.id.slice(0, 8)), h('span', { class: 'muted small' }, ago(save.time))))),
          rows.length ? h('table', { class: 'files' }, rows) : h('div', { class: 'empty' }, 'This folder is empty!')),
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
    tools.append(h('b', null, parts[parts.length - 1]), h('span', { class: 'muted small' }, info2), h('span', { class: 'grow' }), viewSwitch);
    if (info.isOwner && !q().get('at') && b.enc === 'utf8') {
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
    if (!info.isOwner) return go(base, true);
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
    const isKdPath = () => /\.kd$/i.test(pathIn.value.trim());
    const paintKd = () => {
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
      h('p', { class: 'muted small kdhint' }, 'Tip: a name ending in .kd (like README.kd) is a Keydown file, and a button shows up to open the Keydown editor!'),
      h('label', { for: 'tx' }, 'Contents'), h('div', null, startBtn), bar, hint, area, view, visual,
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
      box(h('div', { class: 'hd' }, h('b', null, 'Showing ' + rows.length + ' changed file' + (rows.length === 1 ? '' : 's'))), rows.length ? rows.map(([t, k]) => h('div', { class: 'chg' }, h('span', { class: 't ' + t }, t), t === 'removed' ? h('span', null, k) : link(base + '/file' + qs({ line: lineName, at: s.id, path: k }), k))) : h('div', { class: 'empty' }, 'No file changes in this save!')));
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
    repoPage(ctx, 'settings', h('div', { class: 'formpage wide' },
      h('h2', null, 'General'),
      h('label', { for: 'sd' }, 'Description'), desc,
      h('label', { class: 'check', for: 'sp' }, priv, h('span', null, h('b', null, 'Private'), h('span', { class: 'muted' }, 'Only you can see this repo!'))),
      h('p', null, h('button', { class: 'btn primary', onclick: guard(err, async () => {
        await api('/r/' + enc(owner) + '/' + enc(name), { method: 'PATCH', body: { description: desc.value, private: priv.checked } });
        toast('Saved!');
      }) }, 'Save changes')),
      err,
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
        cmd('mint restore --all', 'Put every file back (throws away unsaved changes).'))),
      h('h2', null, 'Skipping files'),
      h('p', null, 'Make a file called ', h('code', null, '.mintignore'), ' and list names to skip, one per line, like ', h('code', null, 'dist/'), ' or ', h('code', null, '*.log'), '. Mint always skips .mint, .git, node_modules and .DS_Store. Files over 1 MB are skipped for now!'),
      h('h2', null, 'Keydown files'),
      h('p', null, 'A file whose name ends in ', h('code', null, '.kd'), ' is a Keydown file. On the website it is drawn finished, with a switch to see its source. A README.kd shows up on the front page of its repo, just like a README.md. When you add or edit a .kd file, a button opens the Keydown editor with Source, View and Visual modes!'),
      h('h2', null, 'Good to know'),
      h('p', null, 'Mint does not merge two sets of changes on one line yet. If you and the website both changed a line, start a new line for one of them. Only you can send to your own repos for now!')));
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
      else if (!b) await profile(a);
      else if (!c) await repoFiles(a, b);
      else if (c === 'file') await repoFile(a, b);
      else if (c === 'edit') await repoEdit(a, b);
      else if (c === 'saves') await repoSaves(a, b);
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

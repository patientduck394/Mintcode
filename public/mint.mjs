#!/usr/bin/env node
// mint: the small, friendly version tool for Mintcode. Free under the MIT License, the Unlicense or CC0 (your choice), written from scratch (no Git code inside).
// Needs Node 18 or newer. Run it with:  node mint.mjs help
//
// How it thinks: a SAVE is a whole snapshot of your folder with a message. A LINE is a name that points at your
// newest save (like a branch). There is no staging area: "mint save" saves everything that changed!

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const DEFAULT_SITE = process.env.MINT_SITE || 'https://mintcode.radii-office.com';
const RC = path.join(os.homedir(), '.mintrc');
const MAX_FILE = 1024 * 1024;
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const say = (...a) => console.log(...a);
const die = (msg) => {
  console.error('mint: ' + msg);
  process.exit(1);
};

// ---------- settings ----------
const readJson = (f, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch (e) {
    return fallback;
  }
};
const writeJson = (f, v, mode) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(v, null, 1), mode ? { mode } : undefined);
};
const rc = () => readJson(RC, {});

function findRoot() {
  let d = process.cwd();
  for (;;) {
    if (fs.existsSync(path.join(d, '.mint', 'config.json'))) return d;
    const up = path.dirname(d);
    if (up === d) return null;
    d = up;
  }
}
function repoState() {
  const root = findRoot();
  if (!root) die('this is not a Mint folder. Run "mint init" or "mint get owner/name" first!');
  const M = path.join(root, '.mint');
  const st = {
    root,
    M,
    config: readJson(path.join(M, 'config.json'), {}),
    lines: readJson(path.join(M, 'lines.json'), {}), // line name -> newest local save
    remote: readJson(path.join(M, 'remote.json'), {}), // line name -> newest save the website had when we last talked
  };
  st.save = () => {
    writeJson(path.join(M, 'config.json'), st.config);
    writeJson(path.join(M, 'lines.json'), st.lines);
    writeJson(path.join(M, 'remote.json'), st.remote);
  };
  st.head = () => st.lines[st.config.line] || null;
  return st;
}
const saveFile = (st, id) => path.join(st.M, 'saves', id + '.json');
const readSave = (st, id) => readJson(saveFile(st, id), null);
const writeSave = (st, s) => writeJson(saveFile(st, s.id), s);
const blobFile = (st, h) => path.join(st.M, 'blobs', h);

// ---------- talking to the website ----------
async function api(site, p, opts = {}) {
  const token = rc().token;
  const res = await fetch(site + '/api' + p, {
    method: opts.method || 'GET',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) die(data.error || 'the website said ' + res.status);
  return data;
}

// ---------- looking at the folder ----------
function ignoreMatcher(root) {
  const lines = ['.mint/', '.git/', 'node_modules/', '.DS_Store'];
  try {
    lines.push(...fs.readFileSync(path.join(root, '.mintignore'), 'utf8').split('\n'));
  } catch (e) {}
  const res = lines
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => {
      const dir = l.endsWith('/');
      const body = l.replace(/\/$/, '').replace(/^\//, '');
      const re = body.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]');
      return { dir, re: new RegExp('(^|/)' + re + '$') };
    });
  return (rel, isDir) => {
    const parts = rel.split('/');
    for (const r of res) {
      for (let i = 0; i < parts.length; i++) {
        if (r.dir && i === parts.length - 1 && !isDir) continue;
        if (r.re.test(parts.slice(0, i + 1).join('/'))) return true;
      }
    }
    return false;
  };
}
function scan(root) {
  const skip = ignoreMatcher(root);
  const files = {};
  const warn = [];
  const walk = (dir, prefix) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = prefix ? prefix + '/' + e.name : e.name;
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) {
        if (!skip(rel, true)) walk(path.join(dir, e.name), rel);
      } else if (e.isFile() && !skip(rel, false)) {
        const buf = fs.readFileSync(path.join(dir, e.name));
        if (buf.length > MAX_FILE) warn.push(rel);
        else files[rel] = { hash: sha(buf), buf };
      }
    }
  };
  walk(root, '');
  return { files, warn };
}
const canon = (s) => JSON.stringify([s.parent || '', s.message, s.author, s.time, Object.keys(s.tree).sort().map((k) => [k, s.tree[k]])]);
const treeOf = (st, id) => (id ? readSave(st, id).tree : {});
function diff(oldTree, files) {
  const out = { added: [], changed: [], removed: [] };
  for (const k of Object.keys(files)) {
    if (!(k in oldTree)) out.added.push(k);
    else if (oldTree[k] !== files[k].hash) out.changed.push(k);
  }
  for (const k of Object.keys(oldTree)) if (!(k in files)) out.removed.push(k);
  return out;
}
const dirty = (d) => d.added.length + d.changed.length + d.removed.length > 0;
function printDiff(d) {
  d.added.sort().forEach((f) => say('  new       ' + f));
  d.changed.sort().forEach((f) => say('  changed   ' + f));
  d.removed.sort().forEach((f) => say('  removed   ' + f));
}

function safeJoin(root, rel) {
  const full = path.resolve(root, rel);
  if (!full.startsWith(path.resolve(root) + path.sep)) die('refusing to touch a file outside this folder: ' + rel);
  return full;
}
// put the working folder exactly at a save
async function checkout(st, tree, oldTree) {
  for (const k of Object.keys(oldTree)) if (!(k in tree)) fs.rmSync(safeJoin(st.root, k), { force: true });
  for (const [k, h] of Object.entries(tree)) {
    if (oldTree[k] === h && fs.existsSync(safeJoin(st.root, k))) continue;
    let buf;
    if (fs.existsSync(blobFile(st, h))) buf = fs.readFileSync(blobFile(st, h));
    else {
      const b = await api(st.config.site, `/r/${st.config.repo}/blob/${h}`);
      buf = b.enc === 'b64' ? Buffer.from(b.content, 'base64') : Buffer.from(b.content, 'utf8');
      fs.mkdirSync(path.dirname(blobFile(st, h)), { recursive: true });
      fs.writeFileSync(blobFile(st, h), buf);
    }
    const f = safeJoin(st.root, k);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, buf);
  }
  // clean up folders that went empty
  const prune = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory() && e.name !== '.mint' && e.name !== '.git' && e.name !== 'node_modules') {
        prune(path.join(dir, e.name));
        if (!fs.readdirSync(path.join(dir, e.name)).length) fs.rmdirSync(path.join(dir, e.name));
      }
    }
  };
  prune(st.root);
}
const when = (t) => new Date(t).toLocaleString();


// ---------- line-by-line differences ----------
function diffLines(a, b) {
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let ea = a.length, eb = b.length;
  while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) { ea--; eb--; }
  const A = a.slice(s, ea), B = b.slice(s, eb);
  if (A.length * B.length > 4000000) return null;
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
const splitLines = (t) => { if (t === '') return []; const l = t.split('\n'); if (l[l.length - 1] === '') l.pop(); return l; };
const paint = (code, t) => (process.stdout.isTTY ? `\x1b[${code}m${t}\x1b[0m` : t);
function showDiff(path, kind, oldText, newText) {
  say(paint('1', '--- ' + path + '  (' + kind + ')'));
  if (oldText === null || newText === null) return say('  binary file, no line comparison');
  const ops = diffLines(splitLines(oldText), splitLines(newText));
  if (!ops) return say('  too many changes to compare here');
  const keep = new Array(ops.length).fill(false);
  ops.forEach((o, i) => { if (o[0] !== '=') for (let k = Math.max(0, i - 3); k <= Math.min(ops.length - 1, i + 3); k++) keep[k] = true; });
  let skipped = 0;
  ops.forEach((o, i) => {
    if (!keep[i]) { skipped++; return; }
    if (skipped) { say(paint('36', '  ... ' + skipped + ' unchanged line' + (skipped === 1 ? '' : 's') + ' ...')); skipped = 0; }
    say(o[0] === '+' ? paint('32', '+ ' + o[1]) : o[0] === '-' ? paint('31', '- ' + o[1]) : '  ' + o[1]);
  });
  if (skipped) say(paint('36', '  ... ' + skipped + ' unchanged line' + (skipped === 1 ? '' : 's') + ' ...'));
}
// the text of a saved file (from this folder if it is here, otherwise from the website); null for a binary file
async function savedText(st, hash) {
  if (!hash) return '';
  let buf;
  if (fs.existsSync(blobFile(st, hash))) buf = fs.readFileSync(blobFile(st, hash));
  else {
    const b = await api(st.config.site, `/r/${st.config.repo}/blob/${hash}`);
    buf = b.enc === 'b64' ? Buffer.from(b.content, 'base64') : Buffer.from(b.content, 'utf8');
  }
  return buf.includes(0) ? null : buf.toString('utf8');
}
const flagsOf = (args) => {
  const out = { _: [] };
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith('--')) {
      const k = args[i].slice(2);
      if (['private', 'force'].includes(k)) out[k] = true;
      else out[k] = args[++i];
    } else out._.push(args[i]);
  }
  return out;
};
const fillLicense = (lic, year, holder) => {
  let t = lic.text.replace(/<year>/g, year).replace(/<copyright holders>|<owner>|<holder>/g, holder);
  if (lic.id === '0BSD') t = t.replace(/\bYEAR\b/g, year).replace(/AUTHOR EMAIL/g, holder);
  return t;
};
async function licenseList(site) {
  const res = await fetch(site + '/licenses.json');
  if (!res.ok) die('could not get the license list from ' + site);
  return res.json();
}

// ---------- the commands ----------
const commands = {
  async login(args) {
    const token = args[0];
    if (!token) die('usage: mint login <token> [site]   (make a token on the website under Settings)');
    const site = (args[1] || DEFAULT_SITE).replace(/\/$/, '');
    fs.writeFileSync(RC, JSON.stringify({ token }), { mode: 0o600 });
    const me = await api(site, '/me');
    if (!me.user) {
      fs.rmSync(RC, { force: true });
      die('that token did not work. Make a new one under Settings on the website!');
    }
    writeJson(RC, { token, username: me.user.username, site }, 0o600);
    say('Logged in as ' + me.user.username + '!');
  },

  async init(args) {
    if (findRoot() && fs.existsSync(path.join(process.cwd(), '.mint'))) die('this folder already uses Mint!');
    const r = rc();
    const st = { M: path.join(process.cwd(), '.mint') };
    writeJson(path.join(st.M, 'config.json'), { site: r.site || DEFAULT_SITE, repo: args[0] || '', line: 'main' });
    writeJson(path.join(st.M, 'lines.json'), {});
    writeJson(path.join(st.M, 'remote.json'), {});
    say('Started a Mint folder here!');
    say(args[0] ? 'Linked to ' + args[0] + '. Next: mint save "first save", then mint send' : 'Next: make a repo on the website, then run  mint init owner/name  in a fresh folder (or mint link owner/name here).');
  },

  link(args) {
    const st = repoState();
    if (!/^[^/]+\/[^/]+$/.test(args[0] || '')) die('usage: mint link owner/name');
    st.config.repo = args[0];
    st.save();
    say('Linked to ' + args[0] + '!');
  },

  async get(args) {
    // "mint get owner/name [folder]" makes a copy; plain "mint get" brings in newer saves
    if (args[0] && args[0].includes('/')) {
      const site = (rc().site || DEFAULT_SITE).replace(/\/$/, '');
      const dir = path.resolve(args[1] || args[0].split('/')[1]);
      if (fs.existsSync(dir) && fs.readdirSync(dir).length) die(dir + ' is not empty!');
      const info = await api(site, '/r/' + args[0]);
      fs.mkdirSync(dir, { recursive: true });
      process.chdir(dir);
      writeJson(path.join(dir, '.mint', 'config.json'), { site, repo: args[0], line: 'main' });
      writeJson(path.join(dir, '.mint', 'lines.json'), {});
      writeJson(path.join(dir, '.mint', 'remote.json'), {});
      const st = repoState();
      const line = info.lines.find((l) => l.name === 'main') ? 'main' : info.lines[0] && info.lines[0].name;
      if (!line) {
        say('Copied ' + args[0] + ' into ' + dir + '. It has no saves yet!');
        return;
      }
      st.config.line = line;
      await pullLine(st, line, true);
      st.save();
      say('Copied ' + args[0] + ' into ' + dir + '!');
      return;
    }
    const st = repoState();
    if (!st.config.repo) die('this folder is not linked yet. Run: mint link owner/name');
    const files = scan(st.root).files;
    const d = diff(treeOf(st, st.head()), files);
    if (dirty(d)) {
      say('You have changes that are not saved yet:');
      printDiff(d);
      die('save them first with: mint save "what you did"');
    }
    await pullLine(st, st.config.line, false);
    st.save();
  },

  status() {
    const st = repoState();
    const { files, warn } = scan(st.root);
    say('Line: ' + st.config.line + (st.config.repo ? '   Repo: ' + st.config.repo : '   (not linked yet)'));
    const d = diff(treeOf(st, st.head()), files);
    if (dirty(d)) {
      say('Not saved yet:');
      printDiff(d);
    } else say('Everything is saved!');
    const ahead = unsent(st);
    if (ahead.length) say(ahead.length + ' save' + (ahead.length > 1 ? 's' : '') + ' not sent yet. Run: mint send');
    warn.forEach((w) => say('  skipped (over 1 MB): ' + w));
  },

  save(args) {
    const st = repoState();
    const r = rc();
    if (!r.username) die('log in first so your saves carry your name: mint login <token>');
    const message = args.join(' ').trim();
    if (!message) die('add a short message: mint save "what you did"');
    const { files, warn } = scan(st.root);
    const old = treeOf(st, st.head());
    const d = diff(old, files);
    if (!dirty(d)) return say('Nothing changed, so there is nothing to save!');
    const tree = {};
    for (const [k, f] of Object.entries(files)) {
      tree[k] = f.hash;
      const bf = blobFile(st, f.hash);
      if (!fs.existsSync(bf)) {
        fs.mkdirSync(path.dirname(bf), { recursive: true });
        fs.writeFileSync(bf, f.buf);
      }
    }
    const s = { parent: st.head() || '', message, author: r.username, time: Date.now(), tree };
    s.id = sha(canon(s));
    writeSave(st, s);
    st.lines[st.config.line] = s.id;
    st.save();
    printDiff(d);
    warn.forEach((w) => say('  skipped (over 1 MB): ' + w));
    say('Saved ' + s.id.slice(0, 8) + ' on line "' + st.config.line + '"!');
  },

  log(args) {
    const st = repoState();
    let id = st.head();
    let n = parseInt(args[0] || '20', 10) || 20;
    if (!id) return say('No saves yet!');
    while (id && n-- > 0) {
      const s = readSave(st, id);
      if (!s) {
        say('(older saves are on the website)');
        break;
      }
      say(s.id.slice(0, 8) + '  ' + when(s.time) + '  ' + s.author + '  ' + s.message);
      id = s.parent || null;
    }
  },

  async send() {
    const st = repoState();
    if (!st.config.repo) die('this folder is not linked yet. Run: mint link owner/name');
    if (!rc().token) die('log in first: mint login <token>');
    const line = st.config.line;
    const list = unsent(st);
    if (!list.length) return say('Everything is already on the website!');
    const site = st.config.site;
    const repo = st.config.repo;
    // upload only the files the website does not have yet
    const need = new Set();
    for (const s of list) Object.values(s.tree).forEach((h) => need.add(h));
    const { missing } = await api(site, `/r/${repo}/missing`, { method: 'POST', body: { hashes: [...need] } });
    let batch = {};
    let size = 0;
    const flush = async () => {
      if (Object.keys(batch).length) await api(site, `/r/${repo}/blobs`, { method: 'POST', body: { blobs: batch } });
      batch = {};
      size = 0;
    };
    for (const h of missing) {
      const bf = blobFile(st, h);
      if (!fs.existsSync(bf)) die('a file from an older save is missing here. Run "mint get" in a fresh copy, or save again!');
      const buf = fs.readFileSync(bf);
      const utf8 = !buf.includes(0) && Buffer.from(buf.toString('utf8')).equals(buf);
      const blob = utf8 ? { enc: 'utf8', content: buf.toString('utf8') } : { enc: 'b64', content: buf.toString('base64') };
      if (size + blob.content.length > 2.5 * 1024 * 1024 || Object.keys(batch).length >= 150) await flush();
      batch[h] = blob;
      size += blob.content.length;
    }
    await flush();
    const res = await api(site, `/r/${repo}/send`, { method: 'POST', body: { line, expect: st.remote[line] || null, saves: list } });
    st.remote[line] = res.head;
    st.save();
    say('Sent ' + res.saved + ' save' + (res.saved > 1 ? 's' : '') + ' to ' + repo + '!');
  },

  line(args) {
    const st = repoState();
    if (!args[0]) {
      for (const name of Object.keys({ ...st.lines, [st.config.line]: 1 }).sort()) say((name === st.config.line ? '* ' : '  ') + name);
      return;
    }
    const name = args[0];
    if (!/^[A-Za-z0-9][A-Za-z0-9._\/-]{0,49}$/.test(name) || name.includes('..') || name.endsWith('/')) die('line names are letters, numbers, . - _ and /');
    const d = diff(treeOf(st, st.head()), scan(st.root).files);
    if (dirty(d)) {
      printDiff(d);
      die('save your changes before changing lines: mint save "message"');
    }
    const oldTree = treeOf(st, st.head());
    if (!(name in st.lines)) {
      st.lines[name] = st.head();
      say('Made a new line "' + name + '" starting here!');
      say('It reaches the website after its first save and a send.');
    }
    st.config.line = name;
    st.save();
    return checkout(st, treeOf(st, st.head()), oldTree).then(() => say('Now on line "' + name + '"!'));
  },

  async restore(args) {
    const st = repoState();
    const tree = treeOf(st, st.head());
    const targets = args.filter((a) => a !== '--all');
    if (!targets.length && !args.includes('--all')) die('this throws away unsaved changes. Name a file (mint restore app.js) or use: mint restore --all');
    const pick = Object.fromEntries(Object.entries(tree).filter(([k]) => !targets.length || targets.some((t) => k === t || k.startsWith(t.replace(/\/$/, '') + '/'))));
    const current = scan(st.root).files;
    const cur = Object.fromEntries(Object.keys(current).filter((k) => !targets.length || targets.some((t) => k === t || k.startsWith(t.replace(/\/$/, '') + '/'))).map((k) => [k, current[k].hash]));
    await checkout(st, { ...pick }, { ...cur, ...Object.fromEntries(Object.keys(pick).map((k) => [k, '#'])) });
    say('Put ' + (targets.length ? targets.join(', ') : 'everything') + ' back the way the last save had it!');
  },

  async diff(args) {
    const st = repoState();
    const old = treeOf(st, st.head());
    const { files } = scan(st.root);
    const d = diff(old, files);
    if (!dirty(d)) return say('Nothing changed since the last save!');
    const want = (k) => !args.length || args.some((a) => k === a || k.startsWith(a.replace(/\/$/, '') + '/'));
    for (const k of d.added.sort().filter(want)) showDiff(k, 'new', '', files[k].buf.includes(0) ? null : files[k].buf.toString('utf8'));
    for (const k of d.changed.sort().filter(want)) showDiff(k, 'changed', await savedText(st, old[k]), files[k].buf.includes(0) ? null : files[k].buf.toString('utf8'));
    for (const k of d.removed.sort().filter(want)) showDiff(k, 'removed', await savedText(st, old[k]), '');
  },

  async show(args) {
    const st = repoState();
    let id = args[0] ? null : st.head();
    if (args[0]) {
      const dir = path.join(st.M, 'saves');
      const hit = fs.existsSync(dir) ? fs.readdirSync(dir).map((f) => f.replace(/\.json$/, '')).filter((f) => f.startsWith(args[0])) : [];
      if (hit.length !== 1) die(hit.length ? 'that matches more than one save, type a few more letters' : 'no save here starts with "' + args[0] + '"');
      id = hit[0];
    }
    if (!id) return say('No saves yet!');
    const s = readSave(st, id);
    say(paint('33', 'save ' + s.id) + '\n' + s.author + '  ' + when(s.time) + '\n\n    ' + s.message + '\n');
    const before = s.parent ? treeOf(st, s.parent) : {};
    for (const k of Object.keys(s.tree).sort()) {
      if (!(k in before)) showDiff(k, 'new', '', await savedText(st, s.tree[k]));
      else if (before[k] !== s.tree[k]) showDiff(k, 'changed', await savedText(st, before[k]), await savedText(st, s.tree[k]));
    }
    for (const k of Object.keys(before).sort()) if (!(k in s.tree)) showDiff(k, 'removed', await savedText(st, before[k]), '');
  },

  undo() {
    const st = repoState();
    const list = unsent(st);
    if (!list.length) die('there is nothing to undo: every save is already on the website!');
    const last = list[list.length - 1];
    st.lines[st.config.line] = last.parent || null;
    fs.rmSync(saveFile(st, last.id), { force: true });
    st.save();
    say('Took back the save "' + last.message + '"! Your files were not touched, so mint save will save them again.');
  },

  async mark(args) {
    const st = repoState();
    if (!st.config.repo) die('this folder is not linked yet. Run: mint link owner/name');
    if (!rc().token) die('log in first: mint login <token>');
    const [name, ...rest] = args;
    if (!name) die('usage: mint mark <name> [message]   (for example: mint mark v1.0 "first release")');
    if (unsent(st).length) die('send your saves first (mint send), so the website has the save you are marking!');
    if (!st.head()) die('there are no saves to mark yet!');
    await api(st.config.site, `/r/${st.config.repo}/marks`, { method: 'POST', body: { name, save: st.head(), message: rest.join(' '), line: st.config.line } });
    say('Marked ' + st.head().slice(0, 8) + ' as "' + name + '"!');
  },

  async marks() {
    const st = repoState();
    if (!st.config.repo) die('this folder is not linked yet. Run: mint link owner/name');
    const r = await api(st.config.site, `/r/${st.config.repo}/marks`);
    if (!r.marks.length) return say('No marks yet! Make one with: mint mark v1.0');
    r.marks.forEach((m) => say(m.name.padEnd(14) + (m.save_id || '').slice(0, 8) + '  ' + when(m.created) + (m.message ? '  ' + m.message : '')));
  },

  async fork(args) {
    if (!/^[^/]+\/[^/]+$/.test(args[0] || '')) die('usage: mint fork owner/name');
    if (!rc().token) die('log in first: mint login <token>');
    const site = (rc().site || DEFAULT_SITE).replace(/\/$/, '');
    const r = await api(site, `/r/${args[0]}/fork`, { method: 'POST', body: args[1] ? { name: args[1] } : {} });
    say('Forked! Your copy is ' + r.owner + '/' + r.name + '. Get it with: mint get ' + r.owner + '/' + r.name);
  },

  async create(args) {
    const f = flagsOf(args);
    const name = f._[0];
    if (!name) die('usage: mint create <name> --license CC0-1.0|Unlicense [--private] [--description "..."]   (a license is required: every Mintcode repo is public domain)');
    const licId = ['CC0-1.0', 'Unlicense'].find((l) => l.toLowerCase() === String(f.license || '').toLowerCase());
    if (!licId) die('a license is required: add  --license CC0-1.0  or  --license Unlicense');
    const r = rc();
    if (!r.token) die('log in first: mint login <token>');
    const site = (r.site || DEFAULT_SITE).replace(/\/$/, '');
    const made = await api(site, '/repos', { method: 'POST', body: { name, description: f.description || '', private: !!f.private, license: licId } });
    say('Made ' + made.owner + '/' + made.name + ' on the website!');
    {
      const lic = (await licenseList(site)).find((l) => l.id.toLowerCase() === licId.toLowerCase());
      if (!lic) say('There is no license called "' + f.license + '". Run "mint license" to see the list!');
      else if (fs.existsSync(path.join(process.cwd(), lic.file))) say(lic.file + ' is already here, so I left it alone!');
      else { fs.writeFileSync(path.join(process.cwd(), lic.file), fillLicense(lic, String(new Date().getFullYear()), f.name || r.username || made.owner)); say('Wrote ' + lic.file + ' (' + lic.name + ')!'); }
    }
    if (!findRoot()) await commands.init([made.owner + '/' + made.name]);
    else await commands.link([made.owner + '/' + made.name]);
    say('Next: mint save "first save", then mint send');
  },

  async license(args) {
    const f = flagsOf(args);
    const r = rc();
    const site = (r.site || DEFAULT_SITE).replace(/\/$/, '');
    const list = await licenseList(site);
    if (!f._[0]) {
      list.forEach((l) => say(l.id.padEnd(20) + l.name + '  (' + l.kind + ')'));
      return say('\nWrite one into this folder with: mint license MIT');
    }
    const lic = list.find((l) => l.id.toLowerCase() === f._[0].toLowerCase());
    if (!lic) die('there is no license called "' + f._[0] + '". Run "mint license" to see the list!');
    const file = path.join(process.cwd(), lic.file);
    if (fs.existsSync(file) && !f.force) die(lic.file + ' is already here. Add --force to replace it!');
    fs.writeFileSync(file, fillLicense(lic, f.year || String(new Date().getFullYear()), f.name || r.username || 'the authors'));
    say('Wrote ' + lic.file + ' (' + lic.name + ')! Now: mint save "add a license"');
  },

  whoami() {
    const r = rc();
    say(r.username ? 'You are ' + r.username + ' on ' + (r.site || DEFAULT_SITE) + '!' : 'You are not logged in. Make a token on the website under Settings, then: mint login <token>');
  },
  logout() {
    fs.rmSync(RC, { force: true });
    say('Logged out of this computer!');
  },

  async issues() {
    const st = repoState();
    if (!st.config.repo) die('this folder is not linked yet. Run: mint link owner/name');
    const r = await api(st.config.site, `/r/${st.config.repo}/issues?state=open`);
    if (!r.issues.length) return say('No open issues!');
    r.issues.forEach((i) => say('#' + String(i.number).padEnd(4) + i.title + paint('2', '  (' + i.author + ', ' + i.comments + ' comment' + (i.comments === 1 ? '' : 's') + ')')));
  },
  async issue(args) {
    const st = repoState();
    if (!st.config.repo) die('this folder is not linked yet. Run: mint link owner/name');
    if (!rc().token) die('log in first: mint login <token>');
    const [title, ...rest] = args;
    if (!title) die('usage: mint issue "title" ["details"]');
    const r = await api(st.config.site, `/r/${st.config.repo}/issues`, { method: 'POST', body: { title, body: rest.join(' ') } });
    say('Made issue #' + r.number + '!');
  },

  help() {
    say(`mint: the friendly version tool for Mintcode

  mint login <token>        sign in (make a token on the website under Settings)
  mint get owner/name       copy a repo to this computer
  mint get                  bring in newer saves for this folder
  mint init                 turn this folder into a Mint folder
  mint link owner/name      connect this folder to a repo on the website
  mint status               what changed since the last save
  mint save "message"       save everything that changed (no staging step!)
  mint log [count]          the list of saves
  mint send                 send your saves to the website
  mint line [name]          list lines, or switch to / start one
  mint restore <file>       put a file back the way the last save had it
  mint restore --all        put every file back (throws away unsaved changes)

  mint diff [file]          see what changed since the last save, line by line
  mint show [save]          see one save: its message and what it changed
  mint undo                 take back the last save you have not sent yet (your files stay)
  mint mark <name> [msg]    give the newest sent save a name, like v1.0
  mint marks                list the marks
  mint fork owner/name      make your own copy of a repo on the website
  mint create <name>        make a new repo (--private, --description "...", --license MIT)
  mint license [id]         list license templates, or write one into this folder
  mint issues               list open issues       mint issue "title"  make one
  mint whoami / mint logout

Put names you want skipped in a file called .mintignore, one per line (for example  dist/  or  *.log ).`);
  },
};

// saves that exist here but not on the website yet, oldest first
function unsent(st) {
  const known = new Set(Object.values(st.remote).filter(Boolean)); // saves the website already has
  const out = [];
  let id = st.head();
  while (id && !known.has(id)) {
    const s = readSave(st, id);
    if (!s) break;
    out.push(s);
    id = s.parent || null;
  }
  return out.reverse();
}

async function pullLine(st, line, first) {
  const site = st.config.site;
  const repo = st.config.repo;
  const have = st.lines[line] || null;
  const res = await api(site, `/r/${repo}/saves?line=${encodeURIComponent(line)}&trees=1&limit=2000${have ? '&until=' + have : ''}`);
  if (!res.head) return say('The website has no saves on "' + line + '" yet!');
  if (!first) {
    if (res.head === have || res.head === (st.remote[line] || null)) return say('You are up to date!');
    if (unsent(st).length) die('you and the website both have new saves on this line. Merging is not in Mint yet, so start a new line for one of them: mint line my-idea');
  }
  for (const s of res.saves) writeSave(st, s);
  const oldTree = treeOf(st, have);
  const newTree = res.saves[0].tree;
  await checkout(st, newTree, oldTree);
  st.lines[line] = res.head;
  st.remote[line] = res.head;
  say('Brought in ' + res.saves.length + ' new save' + (res.saves.length > 1 ? 's' : '') + '!');
}

const [cmd, ...rest] = process.argv.slice(2);
const fn = commands[cmd || 'help'];
if (!fn) die('I do not know "' + cmd + '". Try: mint help');
Promise.resolve(fn(rest)).catch((e) => die(e.message));

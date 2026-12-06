// Mintcode: code hosting for the Mint version tool. A Cloudflare Worker + D1 database.
// Everything under /api is handled here; the pages themselves come from /public.

const enc = new TextEncoder();
const dec = new TextDecoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (s) => new Uint8Array(s.match(/../g).map((h) => parseInt(h, 16)));
const sha256 = async (data) => hex(await crypto.subtle.digest('SHA-256', typeof data === 'string' ? enc.encode(data) : data));

class HttpError extends Error {
  constructor(status, msg) {
    super(msg);
    this.status = status;
  }
}
const bad = (msg, status = 400) => {
  throw new HttpError(status, msg);
};
const json = (obj, status = 200, headers = {}) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers },
  });

const MAX_BLOB = 1024 * 1024; // 1 MB per file
const MAX_FILES = 5000;
const RESERVED = new Set(['api', 'explore', 'login', 'register', 'new', 'settings', 'docs', 'admin', 'static', 'assets', 'mint', 'mintcode', 'help', 'about', 'search', 'logout', 'u', 'www']);

// ---------- small database helpers ----------
const db = (env) => ({
  first: (sql, ...p) => env.DB.prepare(sql).bind(...p).first(),
  all: async (sql, ...p) => (await env.DB.prepare(sql).bind(...p).all()).results,
  run: (sql, ...p) => env.DB.prepare(sql).bind(...p).run(),
  stmt: (sql, ...p) => env.DB.prepare(sql).bind(...p),
  batch: async (list) => {
    for (let i = 0; i < list.length; i += 40) await env.DB.batch(list.slice(i, i + 40));
  },
});

async function rate(D, key, limit, windowSec) {
  const now = Math.floor(Date.now() / 1000);
  const w = Math.floor(now / windowSec) * windowSec;
  const r = await D.first('INSERT INTO hits(key,window,n) VALUES(?,?,1) ON CONFLICT(key,window) DO UPDATE SET n=n+1 RETURNING n', key, w);
  if (r.n > limit) bad('Whoa, that is a lot. Wait a little and try again.', 429);
  if (Math.random() < 0.02) await D.run('DELETE FROM hits WHERE window < ?', now - 86400);
}

// ---------- passwords and sessions ----------
async function hashPw(pw, saltHex) {
  const salt = saltHex ? unhex(saltHex) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100000 }, key, 256);
  return hex(salt) + ':' + hex(bits);
}
async function checkPw(pw, stored) {
  const got = await hashPw(pw, stored.split(':')[0]);
  let diff = got.length ^ stored.length;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ (stored.charCodeAt(i) || 0);
  return diff === 0;
}
async function newSession(D, userId, kind, name) {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  const now = Date.now();
  await D.run('INSERT INTO sessions(hash,user_id,kind,name,created,expires) VALUES(?,?,?,?,?,?)', await sha256(token), userId, kind, name || null, now, kind === 'web' ? now + 30 * 864e5 : null);
  return token;
}
async function authUser(D, req) {
  let token, kind;
  const a = req.headers.get('authorization') || '';
  if (a.startsWith('Bearer ')) {
    token = a.slice(7).trim();
    kind = 'api';
  } else {
    const m = /(?:^|;\s*)sid=([a-f0-9]{64})/.exec(req.headers.get('cookie') || '');
    if (m) {
      token = m[1];
      kind = 'web';
    }
  }
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const row = await D.first('SELECT u.id, u.username FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.hash=? AND s.kind=? AND (s.expires IS NULL OR s.expires>?)', await sha256(token), kind, Date.now());
  return row ? { id: row.id, username: row.username, kind } : null;
}
const cookie = (req, token, maxAge) => `sid=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}` + (new URL(req.url).protocol === 'https:' ? '; Secure' : '');

async function readJson(req, limit = 4 * 1024 * 1024) {
  const text = await req.text();
  if (text.length > limit) bad('That is too big to send at once.', 413);
  try {
    const v = JSON.parse(text || '{}');
    if (!v || typeof v !== 'object') bad('Send a JSON object.');
    return v;
  } catch (e) {
    if (e instanceof HttpError) throw e;
    bad('That was not valid JSON.');
  }
}

// ---------- what a save looks like ----------
const validPath = (p) => typeof p === 'string' && p.length > 0 && p.length <= 300 && !p.startsWith('/') && !p.endsWith('/') && p.split('/').every((s) => s && s !== '.' && s !== '..' && s !== '.mint') && !/[\u0000-\u001f\\]/.test(p);
const validLine = (l) => typeof l === 'string' && /^[A-Za-z0-9][A-Za-z0-9._\/-]{0,49}$/.test(l) && !l.includes('..') && !l.endsWith('/');
const canonSave = (s) => JSON.stringify([s.parent || '', s.message, s.author, s.time, Object.keys(s.tree).sort().map((k) => [k, s.tree[k]])]);
const checkTree = (tree) => {
  if (!tree || typeof tree !== 'object' || Array.isArray(tree)) bad('A save needs a file list.');
  const keys = Object.keys(tree);
  if (keys.length > MAX_FILES) bad('That is more than ' + MAX_FILES + ' files in one save.');
  for (const k of keys) {
    if (!validPath(k)) bad('Bad file path: ' + k.slice(0, 60));
    if (typeof tree[k] !== 'string' || !/^[a-f0-9]{64}$/.test(tree[k])) bad('Bad file fingerprint for ' + k.slice(0, 60));
  }
};

function blobBytes(b) {
  if (!b || (b.enc !== 'utf8' && b.enc !== 'b64') || typeof b.content !== 'string') bad('Bad file contents.');
  if (b.enc === 'utf8') return enc.encode(b.content);
  try {
    const bin = atob(b.content);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch (e) {
    bad('Bad file contents.');
  }
}

async function getRepo(D, ownerName, repoName, user, needWrite) {
  const row = await D.first('SELECT r.*, u.username AS owner FROM repos r JOIN users u ON u.id=r.owner_id WHERE u.username=? AND r.name=?', ownerName, repoName);
  const isOwner = !!(user && row && user.id === row.owner_id);
  const collab = !!(user && row && !isOwner && (await D.first('SELECT 1 AS x FROM collaborators WHERE repo_id=? AND user_id=?', row.id, user.id)));
  if (!row || (row.private && !isOwner && !collab)) bad('We could not find that repo.', 404);
  if (needWrite && !isOwner && !collab) bad(user ? 'Only the owner can change this repo.' : 'Log in first.', user ? 403 : 401);
  row.isOwner = isOwner;
  row.isWriter = isOwner || collab;
  row.archived = !!(await D.first("SELECT 1 AS x FROM repo_settings WHERE repo_id=? AND k='archived' AND v='1'", row.id));
  return row;
}

// newest-first chain of saves from a head
async function chain(D, repoId, head, limit, withTree) {
  if (!head) return [];
  const cols = withTree ? ', tree' : '';
  return D.all(
    `WITH RECURSIVE c(id,parent,message,author,time${cols ? ',tree' : ''},n) AS (
       SELECT id,parent,message,author,time${cols},1 FROM saves WHERE repo_id=? AND id=?
       UNION ALL
       SELECT s.id,s.parent,s.message,s.author,s.time${cols ? ',s.tree' : ''},c.n+1 FROM saves s JOIN c ON s.repo_id=? AND s.id=c.parent WHERE c.n<?
     ) SELECT id,parent,message,author,time${cols} FROM c ORDER BY n`,
    repoId,
    head,
    repoId,
    limit
  );
}

async function lineHead(D, repoId, line) {
  const r = await D.first('SELECT head FROM refs WHERE repo_id=? AND name=?', repoId, line);
  return r ? r.head : null;
}

// move a line forward only if nobody else moved it first
async function moveLine(D, repoId, line, oldHead, newHead) {
  let r;
  if (oldHead) r = await D.run('UPDATE refs SET head=? WHERE repo_id=? AND name=? AND head=?', newHead, repoId, line, oldHead);
  else r = await D.run('INSERT INTO refs(repo_id,name,head) VALUES(?,?,?) ON CONFLICT(repo_id,name) DO UPDATE SET head=excluded.head WHERE refs.head IS NULL', repoId, line, newHead);
  if (r.meta.changes !== 1) bad('Someone changed this line a moment ago. Get the newest saves and try again.', 409);
  await D.run('UPDATE repos SET updated=? WHERE id=?', Date.now(), repoId);
}

// ---------- profile pictures ----------
function toB64(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(out);
}
function fromB64(str) {
  const bin = atob(str);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function sniffImage(b) {
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  return null;
}

// ---------- helpers for the GitHub-style extras ----------
const REACTIONS = ['+1', '-1', 'laugh', 'heart', 'tada', 'eyes', 'rocket', 'confused'];
const MENTION_RE = /(?<![A-Za-z0-9_@])@([A-Za-z0-9][A-Za-z0-9_-]{2,19})(?![A-Za-z0-9_-])/g;
const DEFAULT_LABELS = [['bug', '#e5534b', "Something is not working"], ['enhancement', '#2fc596', 'A new idea or improvement'], ['question', '#8b5cf6', 'Someone needs an answer'], ['documentation', '#3b82f6', 'Words need work'], ['help wanted', '#f59e0b', 'Extra hands are welcome']];
const TOPIC_RE = /^[a-z0-9][a-z0-9-]{1,23}$/;
// every repo needs a license, and only two are allowed: CC0 1.0 or the Unlicense (both public domain)
const REPO_LICENSES = ['CC0-1.0', 'Unlicense'];
const licenseOf = (v) => REPO_LICENSES.find((l) => l.toLowerCase() === String(v || '').trim().toLowerCase()) || '';
const NEED_LICENSE = 'Pick a license: CC0-1.0 or Unlicense (both are public domain).';
async function repoSettingsOf(D, repoId) {
  const out = { defaultLine: 'main', archived: false, template: false, issues: true, website: '', license: '' };
  (await D.all('SELECT k, v FROM repo_settings WHERE repo_id=?', repoId)).forEach((r) => {
    if (r.k === 'defaultLine') out.defaultLine = r.v;
    else if (r.k === 'website') out.website = r.v;
    else if (r.k === 'license') out.license = licenseOf(r.v);
    else out[r.k] = r.v === '1';
  });
  return out;
}
const setSetting = (D, repoId, k, v) => D.run('INSERT INTO repo_settings(repo_id,k,v) VALUES(?,?,?) ON CONFLICT(repo_id,k) DO UPDATE SET v=excluded.v', repoId, k, v);
// people who care about a repo: the owner, collaborators and anyone watching
async function audience(D, repo) {
  const ids = new Set([repo.owner_id]);
  (await D.all('SELECT user_id FROM collaborators WHERE repo_id=?', repo.id)).forEach((r) => ids.add(r.user_id));
  (await D.all('SELECT user_id FROM watchers WHERE repo_id=?', repo.id)).forEach((r) => ids.add(r.user_id));
  return ids;
}
async function mentionedIds(D, text) {
  const names = [...new Set([...String(text).matchAll(MENTION_RE)].map((m) => m[1].toLowerCase()))].slice(0, 5);
  if (!names.length) return [];
  return (await D.all(`SELECT id FROM users WHERE username IN (${names.map(() => '?').join(',')})`, ...names)).map((r) => r.id);
}
async function notify(D, userIds, actorId, kind, repoId, ref, title) {
  const list = [...new Set(userIds)].filter((id) => id && id !== actorId).slice(0, 60);
  if (!list.length) return;
  const now = Date.now();
  await D.batch(list.map((uid) => D.stmt('INSERT INTO notifications(user_id,actor_id,kind,repo_id,ref,title,created) VALUES(?,?,?,?,?,?,?)', uid, actorId, kind, repoId, ref, String(title || '').slice(0, 120), now)));
}
async function reactionsFor(D, kind, ids, userId) {
  const out = {};
  ids.forEach((id) => (out[id] = {}));
  if (!ids.length) return out;
  const rows = await D.all(`SELECT target_id, emoji, COUNT(*) AS n, SUM(CASE WHEN user_id=? THEN 1 ELSE 0 END) AS mine FROM reactions WHERE kind=? AND target_id IN (${ids.map(() => '?').join(',')}) GROUP BY target_id, emoji`, userId || 0, kind, ...ids);
  rows.forEach((r) => (out[r.target_id][r.emoji] = { n: r.n, mine: r.mine > 0 }));
  return out;
}
// a save closes an issue when its message says "fixes #3", "closes #3" or "resolves #3"
async function closeIssuesFrom(D, repoId, texts) {
  const nums = new Set();
  for (const t of texts) for (const m of String(t).matchAll(/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d{1,6})\b/gi)) nums.add(parseInt(m[1], 10));
  if (!nums.size) return;
  const now = Date.now();
  await D.batch([...nums].slice(0, 20).map((n) => D.stmt("UPDATE issues SET state='closed', updated=? WHERE repo_id=? AND number=? AND state='open'", now, repoId, n)));
}
// ---- line differences (for blame)
function diffOps(a, b) {
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let ea = a.length, eb = b.length;
  while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) { ea--; eb--; }
  const A = a.slice(s, ea), B = b.slice(s, eb);
  if (A.length * B.length > 1500000) return null;
  const n = A.length, m = B.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const ops = [];
  for (let i = 0; i < s; i++) ops.push('=');
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (A[i] === B[j]) { ops.push('='); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { ops.push('-'); i++; }
    else { ops.push('+'); j++; }
  }
  while (i < n) { ops.push('-'); i++; }
  while (j < m) { ops.push('+'); j++; }
  for (let k = ea; k < a.length; k++) ops.push('=');
  return ops;
}
const textLines = (t) => { if (t === '') return []; const l = t.split('\n'); if (l[l.length - 1] === '') l.pop(); return l; };

// ---------- pull requests: working out what two lines have in common, and merging them ----------
async function ancestorIds(D, repoId, head, limit = 5000) {
  if (!head) return [];
  const rows = await D.all(
    `WITH RECURSIVE c(id,parent,n) AS (
       SELECT id,parent,1 FROM saves WHERE repo_id=? AND id=?
       UNION ALL SELECT s.id,s.parent,c.n+1 FROM saves s JOIN c ON s.repo_id=? AND s.id=c.parent WHERE c.n<?
     ) SELECT id FROM c ORDER BY n`, repoId, head, repoId, limit);
  return rows.map((r) => r.id);
}
async function treeAt(D, repoId, id) {
  if (!id) return {};
  const r = await D.first('SELECT tree FROM saves WHERE repo_id=? AND id=?', repoId, id);
  return r ? JSON.parse(r.tree) : {};
}
// target = the repo a pull request goes into, source = where its changes live
async function analyze(D, target, targetLine, source, sourceLine) {
  const T = await lineHead(D, target.id, targetLine);
  const S = await lineHead(D, source.id, sourceLine);
  if (!T) return { error: 'The line "' + targetLine + '" has no saves yet, so nothing can be merged into it.' };
  if (!S) return { error: 'The line "' + sourceLine + '" has no saves yet.' };
  const tAnc = new Set(await ancestorIds(D, target.id, T));
  const sAnc = await ancestorIds(D, source.id, S);
  let base = null;
  let ahead = 0;
  for (const id of sAnc) { if (tAnc.has(id)) { base = id; break; } ahead++; }
  if (!base) return { error: 'These two lines share no history, so they cannot be compared.' };
  return { T, S, base, ahead, aheadIds: sAnc.slice(0, ahead), upToDate: base === S, fastForward: base === T };
}
function changedFiles(tb, ts) {
  const out = [];
  for (const p of Object.keys(ts).sort()) { if (!(p in tb)) out.push({ path: p, kind: 'new', oldHash: null, newHash: ts[p] }); else if (tb[p] !== ts[p]) out.push({ path: p, kind: 'changed', oldHash: tb[p], newHash: ts[p] }); }
  for (const p of Object.keys(tb).sort()) if (!(p in ts)) out.push({ path: p, kind: 'removed', oldHash: tb[p], newHash: null });
  return out;
}
// file-by-file three-way merge: a file changed on one side only is easy; changed differently on both sides is a conflict
function mergeTrees(tb, tt, ts, resolutions) {
  const tree = {};
  const conflicts = [];
  for (const p of new Set([...Object.keys(tb), ...Object.keys(tt), ...Object.keys(ts)])) {
    const b = tb[p], t = tt[p], s = ts[p];
    let v;
    if (t === s) v = t;
    else if (b === t) v = s;
    else if (b === s) v = t;
    else if (resolutions && resolutions[p] === 'ours') v = t;
    else if (resolutions && resolutions[p] === 'theirs') v = s;
    else { conflicts.push(p); continue; }
    if (v) tree[p] = v;
  }
  return { tree, conflicts: conflicts.sort() };
}

// ---------- Spoons (merge into the main line), Knives (merge into another line) and Whisks (many pull requests into one) ----------
const WHISK_VARIATIONS = { fold: 'Fold', stack: 'Stack', squash: 'Squash', cherry: 'Cherry', foldskip: 'Fold, skip conflicts' };
const treesEqual = (a, b) => { const ka = Object.keys(a); return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k]); };
// merge the changes on one line (maybe in a fork) into a line of this repo; returns { conflicts } when someone must choose, or the new head
async function mergeLines(D, repo, srcRow, sourceLine, targetLine, user, o) {
  const a = await analyze(D, repo, targetLine, srcRow, sourceLine);
  if (a.error) bad(a.error);
  if (a.upToDate) bad('Everything on "' + sourceLine + '" is already in "' + targetLine + '".');
  if (srcRow.id !== repo.id) {
    // bring the saves over (files are shared by their fingerprints, so only links are added)
    for (let i = 0; i < a.aheadIds.length; i += 40) {
      const part = a.aheadIds.slice(i, i + 40);
      await D.run(`INSERT OR IGNORE INTO saves(repo_id,id,parent,message,author,time,tree) SELECT ?,id,parent,message,author,time,tree FROM saves WHERE repo_id=? AND id IN (${part.map(() => '?').join(',')})`, repo.id, srcRow.id, ...part);
    }
    await D.run('INSERT OR IGNORE INTO repo_blobs(repo_id,hash) SELECT ?, hash FROM repo_blobs WHERE repo_id=?', repo.id, srcRow.id);
  }
  let newHead = a.S;
  if (!a.fastForward) {
    const merged = mergeTrees(await treeAt(D, repo.id, a.base), await treeAt(D, repo.id, a.T), await treeAt(D, srcRow.id, a.S), o.resolutions || {});
    if (merged.conflicts.length) return { conflicts: merged.conflicts };
    const save = { parent: a.T, message: o.message, author: user.username, time: Date.now(), tree: merged.tree };
    save.id = await sha256(canonSave(save));
    await D.run('INSERT OR IGNORE INTO saves(repo_id,id,parent,message,author,time,tree) VALUES(?,?,?,?,?,?,?)', repo.id, save.id, a.T, save.message, user.username, save.time, JSON.stringify(merged.tree));
    newHead = save.id;
  }
  await moveLine(D, repo.id, targetLine, a.T, newHead);
  return { newHead, fastForward: a.fastForward, from: a.T };
}
// merge a pull request: kind 'spoon' = into the main line, 'knife' = into another line, 'merge' = into the line it was opened against
async function mergePr(D, repo, pr, srcRow, user, b, kind, targetLine) {
  if (pr.state !== 'open') bad('That pull request is not open.');
  if (!srcRow) bad('The repo this came from is gone.');
  const message = cleanLine(b.message, 200) || (kind === 'merge' ? 'Merge pull request #' + pr.number + ': ' + pr.title : (kind === 'spoon' ? 'Spoon' : 'Knife') + ' pull request #' + pr.number + (kind === 'knife' ? ' into ' + targetLine : '') + ': ' + pr.title);
  const r = await mergeLines(D, repo, srcRow, pr.source_line, targetLine, user, { message, resolutions: b.resolutions });
  if (r.conflicts) return json({ error: 'Some files changed on both sides. Choose which version to keep for each.', conflicts: r.conflicts }, 409);
  const now = Date.now();
  await D.batch([
    D.stmt("UPDATE prs SET state='merged', merged_save=?, merged_by=?, target_line=?, updated=? WHERE id=?", r.newHead, user.id, targetLine, now, pr.id),
    D.stmt('INSERT INTO pr_actions(pr_id,kind,target_line,save_id,user_id,created) VALUES(?,?,?,?,?,?)', pr.id, kind, targetLine, r.newHead, user.id, now),
  ]);
  await closeIssuesFrom(D, repo.id, [pr.title, pr.body]);
  await notify(D, [pr.user_id], user.id, 'pr_merged', repo.id, 'pr:' + pr.number, pr.title);
  // a whisked pull request carries its source pull requests along
  const carried = await D.all("SELECT p.id, p.number, p.title, p.body, p.user_id FROM whisk_sources ws JOIN prs p ON p.id=ws.source_pr_id WHERE ws.whisk_pr_id=? AND ws.status IN ('included','partial') AND p.state='open'", pr.id);
  for (const c of carried) {
    await D.batch([
      D.stmt("UPDATE prs SET state='merged', merged_save=?, merged_by=?, updated=? WHERE id=?", r.newHead, user.id, now, c.id),
      D.stmt('INSERT INTO pr_actions(pr_id,kind,target_line,save_id,user_id,created) VALUES(?,?,?,?,?,?)', c.id, 'whisk', targetLine, r.newHead, user.id, now),
      D.stmt("INSERT INTO pr_comments(pr_id,user_id,body,kind,created) VALUES(?,?,?,'comment',?)", c.id, user.id, 'Merged into "' + targetLine + '" through the whisked pull request #' + pr.number + '.', now),
    ]);
    await closeIssuesFrom(D, repo.id, [c.title, c.body]);
    await notify(D, [c.user_id], user.id, 'pr_merged', repo.id, 'pr:' + c.number, c.title);
  }
  return json({ merged: r.newHead, fastForward: r.fastForward, kind, into: targetLine, carried: carried.map((c) => c.number) });
}
// work out what a whisk would make, without writing anything
async function planWhisk(D, repo, prs, variation, target, user) {
  const T = await lineHead(D, repo.id, target);
  if (!T) return { ok: false, error: 'The line "' + target + '" has no saves yet.' };
  const tT = await treeAt(D, repo.id, T);
  let cur = tT;
  const included = [], skipped = [], steps = [];
  let stopped = false;
  for (const pr of prs) {
    const item = { number: pr.number, title: pr.title, author: pr.author };
    if (stopped) { skipped.push({ ...item, reason: 'Not added, because an earlier pull request stopped the stack.', conflicts: [] }); continue; }
    const srcRow = await D.first('SELECT id FROM repos WHERE id=?', pr.source_repo_id);
    if (!srcRow) { skipped.push({ ...item, reason: 'The repo this came from is gone.', conflicts: [] }); continue; }
    const a = await analyze(D, repo, target, srcRow, pr.source_line);
    if (a.error) { skipped.push({ ...item, reason: a.error, conflicts: [] }); continue; }
    if (a.upToDate) { skipped.push({ ...item, reason: 'Everything in it is already in "' + target + '".', conflicts: [] }); continue; }
    if (variation === 'cherry') {
      const ids = a.aheadIds.slice().reverse();
      let applied = 0;
      const notes = [];
      for (const sid of ids) {
        const sv = await D.first('SELECT parent, message, author, tree FROM saves WHERE repo_id=? AND id=?', srcRow.id, sid);
        if (!sv) continue;
        const pt = sv.parent ? await treeAt(D, srcRow.id, sv.parent) : {};
        const res = mergeTrees(pt, cur, JSON.parse(sv.tree), {});
        if (res.conflicts.length) { notes.push('Left out "' + sv.message.slice(0, 40) + '" (it conflicts in ' + res.conflicts.slice(0, 3).join(', ') + ').'); continue; }
        if (treesEqual(res.tree, cur)) continue;
        cur = res.tree;
        steps.push({ message: sv.message, author: sv.author, tree: cur });
        applied++;
      }
      if (!applied) skipped.push({ ...item, reason: notes[0] || 'Nothing new to add.', conflicts: [] });
      else included.push({ ...item, status: notes.length ? 'partial' : 'included', note: notes.join(' ') });
      continue;
    }
    const res = mergeTrees(await treeAt(D, repo.id, a.base), cur, await treeAt(D, srcRow.id, a.S), {});
    if (res.conflicts.length) {
      const why = 'It changes the same files as the pull requests before it: ' + res.conflicts.slice(0, 5).join(', ') + '.';
      if (variation === 'foldskip') { skipped.push({ ...item, reason: why, conflicts: res.conflicts }); continue; }
      if (variation === 'stack') { skipped.push({ ...item, reason: why, conflicts: res.conflicts }); stopped = true; continue; }
      return { ok: false, error: '#' + pr.number + ' changes the same files as the pull requests before it (' + res.conflicts.slice(0, 5).join(', ') + '). Try "Fold, skip conflicts" to leave it out, or "Stack" to stop there.', conflicts: { [pr.number]: res.conflicts } };
    }
    cur = res.tree;
    included.push({ ...item, status: 'included', note: '' });
    if (variation !== 'squash') steps.push({ message: 'Whisk #' + pr.number + ': ' + pr.title, author: user.username, tree: cur });
  }
  if (!included.length) return { ok: false, error: 'Nothing could be whisked from those pull requests.', skipped };
  if (variation === 'squash') steps.push({ message: 'Whisk ' + included.map((i) => '#' + i.number).join(', '), author: user.username, tree: cur });
  if (steps.length > 100) return { ok: false, error: 'That whisk would make more than 100 saves. Pick fewer pull requests or use Squash.' };
  return { ok: true, T, tree: cur, steps, included, skipped, files: changedFiles(tT, cur) };
}
// make the whisk: a new line holding the combined saves, and one pull request that points at the source pull requests
async function createWhisk(D, repo, user, plan, prs, variation, target, title, body) {
  for (const id of new Set(prs.map((p) => p.source_repo_id))) if (id !== repo.id) await D.run('INSERT OR IGNORE INTO repo_blobs(repo_id,hash) SELECT ?, hash FROM repo_blobs WHERE repo_id=?', repo.id, id);
  let parent = plan.T;
  const now = Date.now();
  const rows = [];
  for (let i = 0; i < plan.steps.length; i++) {
    const st = plan.steps[i];
    const sv = { parent, message: st.message, author: st.author, time: now + i, tree: st.tree };
    sv.id = await sha256(canonSave(sv));
    rows.push(sv);
    parent = sv.id;
  }
  await D.batch(rows.map((sv) => D.stmt('INSERT OR IGNORE INTO saves(repo_id,id,parent,message,author,time,tree) VALUES(?,?,?,?,?,?,?)', repo.id, sv.id, sv.parent, sv.message, sv.author, sv.time, JSON.stringify(sv.tree))));
  const head = parent;
  const nextNum = (await D.first('SELECT COALESCE(MAX(number),0)+1 AS n FROM prs WHERE repo_id=?', repo.id)).n;
  let line = 'whisk-' + nextNum;
  for (let k = 2; await lineHead(D, repo.id, line); k++) line = 'whisk-' + nextNum + '-' + k;
  await moveLine(D, repo.id, line, null, head);
  const numbers = plan.included.map((i) => '#' + i.number).join(', ');
  const ptitle = cleanLine(title, 120) || 'Whisk of ' + numbers;
  const pbody = cleanText(body, 4000) || 'A whisk (' + WHISK_VARIATIONS[variation] + ') of ' + numbers + '.';
  await D.run("INSERT INTO prs(repo_id,number,user_id,title,body,state,source_repo_id,source_line,target_line,head_save,base_save,created,updated) SELECT ?, COALESCE(MAX(number),0)+1, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ? FROM prs WHERE repo_id=?", repo.id, user.id, ptitle, pbody, repo.id, line, target, head, plan.T, now, now, repo.id);
  const w = await D.first('SELECT id, number FROM prs WHERE repo_id=? AND source_line=? ORDER BY number DESC LIMIT 1', repo.id, line);
  const byNum = new Map(prs.map((p) => [p.number, p]));
  const sources = [...plan.included.map((i) => ({ number: i.number, status: i.status, note: i.note })), ...plan.skipped.map((i) => ({ number: i.number, status: 'skipped', note: i.reason }))];
  await D.batch([
    D.stmt('INSERT INTO whisks(pr_id,variation,created) VALUES(?,?,?)', w.id, variation, now),
    ...sources.map((s, i) => D.stmt('INSERT INTO whisk_sources(whisk_pr_id,source_pr_id,position,status,note) VALUES(?,?,?,?,?)', w.id, byNum.get(s.number).id, i, s.status, String(s.note || '').slice(0, 300))),
    ...sources.map((s) => D.stmt("INSERT INTO pr_comments(pr_id,user_id,body,kind,created) VALUES(?,?,?,'comment',?)", byNum.get(s.number).id, user.id, s.status === 'skipped' ? 'Left out of the whisked pull request #' + w.number + '.' : 'Whisked into the pull request #' + w.number + ' (' + WHISK_VARIATIONS[variation] + ').', now)),
  ]);
  await notify(D, [...prs.map((p) => p.user_id), ...(await audience(D, repo))], user.id, 'pr', repo.id, 'pr:' + w.number, ptitle);
  return { number: w.number, line };
}

// ---------- newer tables: made automatically the first time the Worker runs after a deploy (schema.sql lists them too) ----------
const SCHEMA_VERSION = 6;
const DDL = [
  'CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)',
  'CREATE TABLE IF NOT EXISTS marks (repo_id INTEGER NOT NULL, name TEXT NOT NULL, save_id TEXT NOT NULL, message TEXT NOT NULL DEFAULT \'\', created INTEGER NOT NULL, PRIMARY KEY (repo_id, name))',
  'CREATE TABLE IF NOT EXISTS issues (id INTEGER PRIMARY KEY AUTOINCREMENT, repo_id INTEGER NOT NULL, number INTEGER NOT NULL, user_id INTEGER NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT \'\', state TEXT NOT NULL DEFAULT \'open\', created INTEGER NOT NULL, updated INTEGER NOT NULL, UNIQUE (repo_id, number))',
  'CREATE INDEX IF NOT EXISTS issues_repo ON issues(repo_id, state, number)',
  'CREATE TABLE IF NOT EXISTS issue_comments (id INTEGER PRIMARY KEY AUTOINCREMENT, issue_id INTEGER NOT NULL, user_id INTEGER NOT NULL, body TEXT NOT NULL, created INTEGER NOT NULL)',
  'CREATE INDEX IF NOT EXISTS issue_comments_issue ON issue_comments(issue_id, id)',
  'CREATE TABLE IF NOT EXISTS collaborators (repo_id INTEGER NOT NULL, user_id INTEGER NOT NULL, PRIMARY KEY (repo_id, user_id))',
  'CREATE INDEX IF NOT EXISTS collaborators_user ON collaborators(user_id)',
  'CREATE TABLE IF NOT EXISTS forks (repo_id INTEGER PRIMARY KEY, parent_id INTEGER NOT NULL)',
  'CREATE INDEX IF NOT EXISTS forks_parent ON forks(parent_id)',
  // version 3: labels, assignees, pull requests, reactions, notifications, following, profiles, topics, settings
  "CREATE TABLE IF NOT EXISTS labels (id INTEGER PRIMARY KEY AUTOINCREMENT, repo_id INTEGER NOT NULL, name TEXT NOT NULL COLLATE NOCASE, color TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', UNIQUE (repo_id, name))",
  'CREATE TABLE IF NOT EXISTS issue_labels (issue_id INTEGER NOT NULL, label_id INTEGER NOT NULL, PRIMARY KEY (issue_id, label_id))',
  'CREATE TABLE IF NOT EXISTS issue_assignees (issue_id INTEGER NOT NULL, user_id INTEGER NOT NULL, PRIMARY KEY (issue_id, user_id))',
  "CREATE TABLE IF NOT EXISTS prs (id INTEGER PRIMARY KEY AUTOINCREMENT, repo_id INTEGER NOT NULL, number INTEGER NOT NULL, user_id INTEGER NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT 'open', source_repo_id INTEGER NOT NULL, source_line TEXT NOT NULL, target_line TEXT NOT NULL, head_save TEXT NOT NULL, base_save TEXT, merged_save TEXT, merged_by INTEGER, created INTEGER NOT NULL, updated INTEGER NOT NULL, UNIQUE (repo_id, number))",
  'CREATE INDEX IF NOT EXISTS prs_repo ON prs(repo_id, state, number)',
  "CREATE TABLE IF NOT EXISTS pr_comments (id INTEGER PRIMARY KEY AUTOINCREMENT, pr_id INTEGER NOT NULL, user_id INTEGER NOT NULL, body TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'comment', created INTEGER NOT NULL)",
  'CREATE INDEX IF NOT EXISTS pr_comments_pr ON pr_comments(pr_id, id)',
  'CREATE TABLE IF NOT EXISTS reactions (kind TEXT NOT NULL, target_id INTEGER NOT NULL, user_id INTEGER NOT NULL, emoji TEXT NOT NULL, PRIMARY KEY (kind, target_id, user_id, emoji))',
  "CREATE TABLE IF NOT EXISTS notifications (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, actor_id INTEGER NOT NULL, kind TEXT NOT NULL, repo_id INTEGER, ref TEXT NOT NULL DEFAULT '', title TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL, read INTEGER NOT NULL DEFAULT 0)",
  'CREATE INDEX IF NOT EXISTS notifications_user ON notifications(user_id, id)',
  'CREATE TABLE IF NOT EXISTS watchers (repo_id INTEGER NOT NULL, user_id INTEGER NOT NULL, PRIMARY KEY (repo_id, user_id))',
  'CREATE TABLE IF NOT EXISTS follows (follower INTEGER NOT NULL, followee INTEGER NOT NULL, PRIMARY KEY (follower, followee))',
  'CREATE INDEX IF NOT EXISTS follows_followee ON follows(followee)',
  "CREATE TABLE IF NOT EXISTS profiles (user_id INTEGER PRIMARY KEY, bio TEXT NOT NULL DEFAULT '', website TEXT NOT NULL DEFAULT '', location TEXT NOT NULL DEFAULT '')",
  'CREATE TABLE IF NOT EXISTS pins (user_id INTEGER NOT NULL, repo_id INTEGER NOT NULL, position INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, repo_id))',
  'CREATE TABLE IF NOT EXISTS repo_topics (repo_id INTEGER NOT NULL, topic TEXT NOT NULL, PRIMARY KEY (repo_id, topic))',
  'CREATE INDEX IF NOT EXISTS repo_topics_topic ON repo_topics(topic)',
  'CREATE TABLE IF NOT EXISTS repo_settings (repo_id INTEGER NOT NULL, k TEXT NOT NULL, v TEXT NOT NULL, PRIMARY KEY (repo_id, k))',
  // version 4: profile pictures (small, so each is one row)
  'CREATE TABLE IF NOT EXISTS avatars (user_id INTEGER PRIMARY KEY, mime TEXT NOT NULL, data TEXT NOT NULL, updated INTEGER NOT NULL)',
  // version 5: admins (suspensions, reports, announcements, featured repos, the activity log)
  "CREATE TABLE IF NOT EXISTS bans (user_id INTEGER PRIMARY KEY, reason TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS announcements (id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT NOT NULL, created INTEGER NOT NULL, ends INTEGER)",
  "CREATE TABLE IF NOT EXISTS repo_reports (id INTEGER PRIMARY KEY AUTOINCREMENT, reporter_id INTEGER NOT NULL, repo_id INTEGER NOT NULL, reason TEXT NOT NULL, created INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY AUTOINCREMENT, admin TEXT NOT NULL, action TEXT NOT NULL, created INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS featured (repo_id INTEGER PRIMARY KEY, created INTEGER NOT NULL)",
  // version 6: spoons, knives and whisks (how a pull request was merged, and which pull requests a whisk combined)
  "CREATE TABLE IF NOT EXISTS pr_actions (id INTEGER PRIMARY KEY AUTOINCREMENT, pr_id INTEGER NOT NULL, kind TEXT NOT NULL, target_line TEXT NOT NULL, save_id TEXT, user_id INTEGER NOT NULL, created INTEGER NOT NULL)",
  "CREATE INDEX IF NOT EXISTS pr_actions_pr ON pr_actions(pr_id)",
  "CREATE TABLE IF NOT EXISTS whisks (pr_id INTEGER PRIMARY KEY, variation TEXT NOT NULL, created INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS whisk_sources (whisk_pr_id INTEGER NOT NULL, source_pr_id INTEGER NOT NULL, position INTEGER NOT NULL, status TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', PRIMARY KEY (whisk_pr_id, source_pr_id))",
  "CREATE INDEX IF NOT EXISTS whisk_sources_src ON whisk_sources(source_pr_id)",
];
let schemaReady = null;
function ensureSchema(env) {
  if (!schemaReady) {
    schemaReady = (async () => {
      let v = 0;
      try {
        const r = await env.DB.prepare("SELECT v FROM meta WHERE k='schema'").first();
        v = r ? parseInt(r.v, 10) || 0 : 0;
      } catch (e) {
        v = 0;
      }
      if (v >= SCHEMA_VERSION) return;
      await env.DB.batch(DDL.map((q) => env.DB.prepare(q)));
      await env.DB.prepare("INSERT INTO meta(k,v) VALUES('schema',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(String(SCHEMA_VERSION)).run();
    })().catch((e) => {
      schemaReady = null;
      throw e;
    });
  }
  return schemaReady;
}

const cleanLine = (v, n) => String(v || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const cleanText = (v, n) => String(v || '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, n);
const MARK_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;
const LANGS = { js: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript', jsx: 'JavaScript', ts: 'TypeScript', tsx: 'TypeScript', py: 'Python', rs: 'Rust', go: 'Go', java: 'Java', kt: 'Kotlin', c: 'C', h: 'C', cpp: 'C++', cc: 'C++', hpp: 'C++', cs: 'C#', rb: 'Ruby', php: 'PHP', swift: 'Swift', html: 'HTML', htm: 'HTML', css: 'CSS', scss: 'SCSS', svelte: 'Svelte', vue: 'Vue', sh: 'Shell', bash: 'Shell', sql: 'SQL', lua: 'Lua', jl: 'Julia', zig: 'Zig', elm: 'Elm', dart: 'Dart', ex: 'Elixir', exs: 'Elixir', hs: 'Haskell', kd: 'Keydown', pas: 'Pascal', gd: 'GDScript', glsl: 'GLSL', wgsl: 'WGSL' };

// a repo and everything inside it, gone
async function purgeRepo(D, repoId) {
  await D.batch([
        D.stmt('DELETE FROM refs WHERE repo_id=?', repoId),
        D.stmt('DELETE FROM saves WHERE repo_id=?', repoId),
        D.stmt('DELETE FROM repo_blobs WHERE repo_id=?', repoId),
        D.stmt('DELETE FROM stars WHERE repo_id=?', repoId),
        D.stmt('DELETE FROM marks WHERE repo_id=?', repoId),
        D.stmt('DELETE FROM issue_comments WHERE issue_id IN (SELECT id FROM issues WHERE repo_id=?)', repoId),
        D.stmt('DELETE FROM issues WHERE repo_id=?', repoId),
        D.stmt('DELETE FROM collaborators WHERE repo_id=?', repoId),
        D.stmt('DELETE FROM pr_comments WHERE pr_id IN (SELECT id FROM prs WHERE repo_id=?)', repoId),
        D.stmt('DELETE FROM pr_actions WHERE pr_id IN (SELECT id FROM prs WHERE repo_id=?)', repoId),
        D.stmt('DELETE FROM whisk_sources WHERE whisk_pr_id IN (SELECT id FROM prs WHERE repo_id=?) OR source_pr_id IN (SELECT id FROM prs WHERE repo_id=?)', repoId, repoId),
        D.stmt('DELETE FROM whisks WHERE pr_id IN (SELECT id FROM prs WHERE repo_id=?)', repoId),
        D.stmt('DELETE FROM prs WHERE repo_id=?', repoId),
        D.stmt('DELETE FROM issue_labels WHERE issue_id IN (SELECT id FROM issues WHERE repo_id=?)', repoId),
        D.stmt('DELETE FROM issue_assignees WHERE issue_id IN (SELECT id FROM issues WHERE repo_id=?)', repoId),
        D.stmt('DELETE FROM labels WHERE repo_id=?', repoId),
        D.stmt('DELETE FROM watchers WHERE repo_id=?', repoId),
        D.stmt('DELETE FROM repo_topics WHERE repo_id=?', repoId),
        D.stmt('DELETE FROM repo_settings WHERE repo_id=?', repoId),
        D.stmt('DELETE FROM pins WHERE repo_id=?', repoId),
        D.stmt('DELETE FROM forks WHERE repo_id=? OR parent_id=?', repoId, repoId),
        D.stmt('DELETE FROM featured WHERE repo_id=?', repoId),
        D.stmt('DELETE FROM repo_reports WHERE repo_id=?', repoId),
        D.stmt('DELETE FROM repos WHERE id=?', repoId),
        D.stmt('DELETE FROM blobs WHERE hash NOT IN (SELECT hash FROM repo_blobs)'),
  ]);
}
// a person and everything they made (their repos, issues, pull requests and comments)
async function purgeUser(D, u) {
  for (const r of await D.all('SELECT id FROM repos WHERE owner_id=?', u)) await purgeRepo(D, r.id);
  await D.batch([
    D.stmt('DELETE FROM issue_comments WHERE user_id=? OR issue_id IN (SELECT id FROM issues WHERE user_id=?)', u, u),
    D.stmt('DELETE FROM issue_labels WHERE issue_id IN (SELECT id FROM issues WHERE user_id=?)', u),
    D.stmt('DELETE FROM issue_assignees WHERE user_id=? OR issue_id IN (SELECT id FROM issues WHERE user_id=?)', u, u),
    D.stmt('DELETE FROM issues WHERE user_id=?', u),
    D.stmt('DELETE FROM pr_comments WHERE user_id=? OR pr_id IN (SELECT id FROM prs WHERE user_id=?)', u, u),
    D.stmt('DELETE FROM prs WHERE user_id=?', u),
    D.stmt('DELETE FROM collaborators WHERE user_id=?', u), D.stmt('DELETE FROM stars WHERE user_id=?', u), D.stmt('DELETE FROM watchers WHERE user_id=?', u),
    D.stmt('DELETE FROM follows WHERE follower=? OR followee=?', u, u), D.stmt('DELETE FROM notifications WHERE user_id=? OR actor_id=?', u, u),
    D.stmt('DELETE FROM reactions WHERE user_id=?', u), D.stmt('DELETE FROM pins WHERE user_id=?', u), D.stmt('DELETE FROM profiles WHERE user_id=?', u),
    D.stmt('DELETE FROM avatars WHERE user_id=?', u), D.stmt('DELETE FROM bans WHERE user_id=?', u), D.stmt('DELETE FROM repo_reports WHERE reporter_id=?', u),
    D.stmt('DELETE FROM sessions WHERE user_id=?', u), D.stmt('DELETE FROM users WHERE id=?', u),
  ]);
}
const intParam = (v) => (/^\d{1,15}$/.test(String(v ?? '')) ? parseInt(v, 10) : null);
const isAdmin = (env, user) => !!user && String(env.ADMINS || '').toLowerCase().split(/[\s,]+/).filter(Boolean).includes(user.username.toLowerCase());
async function siteGet(D, k, def) {
  const r = await D.first('SELECT v FROM meta WHERE k=?', k);
  return r ? r.v : def;
}

// ---------- the routes ----------
async function route(req, env, url) {
  const D = db(env);
  const method = req.method;
  const seg = url.pathname.split('/').filter(Boolean).slice(1).map(decodeURIComponent); // after "api"
  const ip = req.headers.get('cf-connecting-ip') || 'local';
  const user = await authUser(D, req);

  if (method !== 'GET' && method !== 'HEAD' && user && user.kind === 'web') {
    const origin = req.headers.get('origin');
    if (!origin || origin !== url.origin) bad('That request did not come from this site.', 403);
  }
  const need = () => user || bad('Log in first.', 401);
  if (method !== 'GET' && method !== 'HEAD' && !['login', 'logout', 'admin'].includes(seg[0]) && !isAdmin(env, user) && (await siteGet(D, 'readonly', '0')) === '1') bad('Mintcode is read-only for a moment while we fix something. Try again soon.', 503);

  // ---------- admins ----------
  if (seg[0] === 'announcements' && method === 'GET') {
    return json({ items: await D.all('SELECT id, text, created FROM announcements WHERE ends IS NULL OR ends>? ORDER BY id DESC LIMIT 3', Date.now()), readonly: (await siteGet(D, 'readonly', '0')) === '1' });
  }
  if (seg[0] === 'featured' && method === 'GET') {
    return json({ repos: await D.all('SELECT r.name, r.description, r.updated, u.username AS owner, (SELECT COUNT(*) FROM stars s WHERE s.repo_id=r.id) AS stars FROM featured f JOIN repos r ON r.id=f.repo_id JOIN users u ON u.id=r.owner_id WHERE r.private=0 ORDER BY f.created DESC LIMIT 6') });
  }
  if (seg[0] === 'reports' && method === 'POST') {
    need();
    await rate(D, 'report:' + user.id, 10, 3600);
    const b = await readJson(req, 3000);
    const repo = await getRepo(D, String(b.owner || ''), String(b.repo || ''), user, false);
    const reason = cleanLine(b.reason, 200);
    if (!reason) bad('Tell us what is wrong in a few words.');
    await D.run('INSERT INTO repo_reports(reporter_id,repo_id,reason,created) VALUES(?,?,?,?)', user.id, repo.id, reason, Date.now());
    return json({ ok: true });
  }
  if (seg[0] === 'admin') {
    need();
    if (!isAdmin(env, user)) bad('Admins only.', 403);
    if (method !== 'GET') await D.run('INSERT INTO audit(admin,action,created) VALUES(?,?,?)', user.username, method + ' ' + seg.slice(1).join('/'), Date.now());
    const n = async (sql, ...a) => (await D.first(sql, ...a)).n;
    if (seg[1] === 'stats' && method === 'GET') {
      const since = Date.now() - 14 * 864e5;
      const day = "strftime('%Y-%m-%d', created/1000, 'unixepoch')";
      return json({
        users: await n('SELECT COUNT(*) AS n FROM users'), repos: await n('SELECT COUNT(*) AS n FROM repos WHERE private=0'), privateRepos: await n('SELECT COUNT(*) AS n FROM repos WHERE private=1'),
        saves: await n('SELECT COUNT(*) AS n FROM saves'), issues: await n('SELECT COUNT(*) AS n FROM issues'), prs: await n('SELECT COUNT(*) AS n FROM prs'),
        reports: await n('SELECT COUNT(*) AS n FROM repo_reports'), bans: await n('SELECT COUNT(*) AS n FROM bans'),
        signupDays: await D.all(`SELECT ${day} AS d, COUNT(*) AS n FROM users WHERE created>? GROUP BY d`, since),
        repoDays: await D.all(`SELECT ${day} AS d, COUNT(*) AS n FROM repos WHERE created>? GROUP BY d`, since),
        newest: await D.all('SELECT username, created FROM users ORDER BY id DESC LIMIT 6'),
      });
    }
    if (seg[1] === 'users' && !seg[2] && method === 'GET') {
      const q = String(url.searchParams.get('q') || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 30);
      const before = intParam(url.searchParams.get('before'));
      const rows = await D.all(`SELECT u.id, u.username, u.created, (SELECT COUNT(*) FROM repos WHERE owner_id=u.id) AS repos, (SELECT COUNT(*) FROM follows WHERE followee=u.id) AS followers,
        (SELECT reason FROM bans WHERE user_id=u.id) AS banned_reason, (SELECT COUNT(*) FROM bans WHERE user_id=u.id) AS banned, (SELECT MAX(created) FROM sessions WHERE user_id=u.id) AS last_login
        FROM users u WHERE u.username LIKE ? ESCAPE '\\' ${before ? 'AND u.id < ?' : ''} ORDER BY u.id DESC LIMIT 30`, '%' + q.replace(/[%_\\]/g, '\\$&') + '%', ...(before ? [before] : []));
      return json({ users: rows.map((r) => ({ ...r, banned: !!r.banned, admin: isAdmin(env, r) })), cursor: rows.length === 30 ? rows[rows.length - 1].id : null });
    }
    if (seg[1] === 'users' && seg[2] && ['ban', 'unban', 'signout', 'password', 'delete'].includes(seg[3]) && method === 'POST') {
      const u = await D.first('SELECT id, username FROM users WHERE username=?', seg[2]);
      if (!u) bad('We could not find that person.', 404);
      if (isAdmin(env, u)) bad('You cannot do that to an admin.', 403);
      if (seg[3] === 'ban') {
        const b = await readJson(req, 1000);
        await D.batch([D.stmt('INSERT INTO bans(user_id,reason,created) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET reason=excluded.reason', u.id, cleanLine(b.reason, 100), Date.now()), D.stmt('DELETE FROM sessions WHERE user_id=?', u.id)]);
      } else if (seg[3] === 'unban') await D.run('DELETE FROM bans WHERE user_id=?', u.id);
      else if (seg[3] === 'signout') await D.run('DELETE FROM sessions WHERE user_id=?', u.id);
      else if (seg[3] === 'password') {
        const b = await readJson(req, 1000);
        const pw = String(b.password || '');
        if (pw.length < 8 || pw.length > 200) bad('Passwords need at least 8 characters.');
        await D.batch([D.stmt('UPDATE users SET pw=? WHERE id=?', await hashPw(pw), u.id), D.stmt('DELETE FROM sessions WHERE user_id=?', u.id)]);
      } else await purgeUser(D, u.id);
      return json({ ok: true });
    }
    if (seg[1] === 'repos' && !seg[2] && method === 'GET') {
      const q = String(url.searchParams.get('q') || '').replace(/[^A-Za-z0-9_.\/-]/g, '').slice(0, 60);
      const like = '%' + q.replace(/[%_\\]/g, '\\$&') + '%';
      const rows = await D.all(`SELECT r.name, r.description, r.private, r.updated, r.created, u.username AS owner, (SELECT COUNT(*) FROM saves s WHERE s.repo_id=r.id) AS saves, (SELECT COUNT(*) FROM stars s WHERE s.repo_id=r.id) AS stars,
        (SELECT COUNT(*) FROM featured f WHERE f.repo_id=r.id) AS featured FROM repos r JOIN users u ON u.id=r.owner_id WHERE r.name LIKE ? ESCAPE '\\' OR u.username LIKE ? ESCAPE '\\' ORDER BY r.updated DESC LIMIT 40`, like, like);
      return json({ repos: rows.map((r) => ({ ...r, private: !!r.private, featured: !!r.featured })) });
    }
    if (seg[1] === 'repos' && seg[2] && seg[3] && ['feature', 'unfeature', 'delete'].includes(seg[4]) && method === 'POST') {
      const r = await D.first('SELECT r.id, r.private FROM repos r JOIN users u ON u.id=r.owner_id WHERE u.username=? AND r.name=?', seg[2], seg[3]);
      if (!r) bad('We could not find that repo.', 404);
      if (seg[4] === 'feature') { if (r.private) bad('Only public repos can be featured.'); await D.run('INSERT OR IGNORE INTO featured(repo_id,created) VALUES(?,?)', r.id, Date.now()); }
      else if (seg[4] === 'unfeature') await D.run('DELETE FROM featured WHERE repo_id=?', r.id);
      else await purgeRepo(D, r.id);
      return json({ ok: true });
    }
    if (seg[1] === 'reports' && !seg[2] && method === 'GET') {
      return json({ items: await D.all('SELECT rp.id, rp.reason, rp.created, ru.username AS reporter, u.username AS owner, r.name AS repo FROM repo_reports rp JOIN users ru ON ru.id=rp.reporter_id JOIN repos r ON r.id=rp.repo_id JOIN users u ON u.id=r.owner_id ORDER BY rp.id DESC LIMIT 50') });
    }
    if (seg[1] === 'reports' && seg[2] && seg[3] === 'dismiss' && method === 'POST') { await D.run('DELETE FROM repo_reports WHERE id=?', intParam(seg[2])); return json({ ok: true }); }
    if (seg[1] === 'settings' && method === 'GET') return json({ reg_open: (await siteGet(D, 'reg_open', '1')) !== '0', readonly: (await siteGet(D, 'readonly', '0')) === '1' });
    if (seg[1] === 'settings' && method === 'POST') {
      const b = await readJson(req, 2000);
      const put = (k, v) => D.stmt('INSERT INTO meta(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', k, v);
      const list = [];
      if (b.reg_open !== undefined) list.push(put('reg_open', b.reg_open ? '1' : '0'));
      if (b.readonly !== undefined) list.push(put('readonly', b.readonly ? '1' : '0'));
      if (list.length) await D.batch(list);
      return json({ ok: true });
    }
    if (seg[1] === 'announcements' && method === 'GET') return json({ items: await D.all('SELECT id, text, created, ends FROM announcements ORDER BY id DESC LIMIT 20') });
    if (seg[1] === 'announcements' && !seg[2] && method === 'POST') {
      const b = await readJson(req, 1500);
      const text = cleanLine(b.text, 280);
      if (!text) bad('Write the announcement first.');
      const days = Math.min(90, Math.max(0, parseInt(b.days, 10) || 0));
      const r = await D.run('INSERT INTO announcements(text,created,ends) VALUES(?,?,?)', text, Date.now(), days ? Date.now() + days * 864e5 : null);
      return json({ ok: true, id: r.meta.last_row_id });
    }
    if (seg[1] === 'announcements' && seg[2] && method === 'DELETE') { await D.run('DELETE FROM announcements WHERE id=?', intParam(seg[2])); return json({ ok: true }); }
    if (seg[1] === 'audit' && method === 'GET') return json({ items: await D.all('SELECT admin, action, created FROM audit ORDER BY id DESC LIMIT 100') });
  }

  // --- accounts
  if (seg[0] === 'register' && method === 'POST') {
    await rate(D, 'reg:' + ip, 6, 3600);
    if ((await siteGet(D, 'reg_open', '1')) === '0') bad('New sign-ups are paused for a little while. Please come back soon.', 403);
    const b = await readJson(req, 10000);
    const name = String(b.username || '').trim();
    if (!/^[a-z0-9][a-z0-9_-]{2,19}$/i.test(name)) bad('Usernames are 3 to 20 letters, numbers, - or _!');
    if (RESERVED.has(name.toLowerCase())) bad('That name is saved for the site. Pick another.');
    const pw = String(b.password || '');
    if (pw.length < 8 || pw.length > 200) bad('Passwords need at least 8 characters.');
    if (await D.first('SELECT 1 AS x FROM users WHERE username=?', name)) bad('That username is taken.', 409);
    const r = await D.run('INSERT INTO users(username,pw,created) VALUES(?,?,?)', name, await hashPw(pw), Date.now());
    const token = await newSession(D, r.meta.last_row_id, 'web');
    return json({ user: { username: name } }, 200, { 'set-cookie': cookie(req, token, 2592000) });
  }
  if (seg[0] === 'login' && method === 'POST') {
    await rate(D, 'login:' + ip, 20, 600);
    const b = await readJson(req, 10000);
    const name = String(b.username || '').trim();
    await rate(D, 'loginu:' + name.toLowerCase(), 10, 600);
    const row = await D.first('SELECT id, username, pw FROM users WHERE username=?', name);
    const ok = row ? await checkPw(String(b.password || ''), row.pw) : (await hashPw('x'), false);
    if (!ok) bad('That username or password is not right.', 401);
    const ban = await D.first('SELECT reason FROM bans WHERE user_id=?', row.id);
    if (ban) bad('This account is suspended' + (ban.reason ? ': ' + ban.reason : '') + '.', 403);
    const token = await newSession(D, row.id, 'web');
    return json({ user: { username: row.username } }, 200, { 'set-cookie': cookie(req, token, 2592000) });
  }
  if (seg[0] === 'logout' && method === 'POST') {
    const m = /(?:^|;\s*)sid=([a-f0-9]{64})/.exec(req.headers.get('cookie') || '');
    if (m) await D.run("DELETE FROM sessions WHERE hash=? AND kind='web'", await sha256(m[1]));
    return json({ ok: true }, 200, { 'set-cookie': cookie(req, '', 0) });
  }
  if (seg[0] === 'me' && !seg[1] && method === 'GET') return json({ user: user ? { username: user.username, admin: isAdmin(env, user) } : null });

  // --- tokens for the mint tool
  if (seg[0] === 'tokens') {
    need();
    if (user.kind !== 'web') bad('Make tokens from the website.', 403);
    if (method === 'GET') return json({ tokens: await D.all("SELECT substr(hash,1,12) AS id, name, created FROM sessions WHERE user_id=? AND kind='api' ORDER BY created DESC", user.id) });
    if (method === 'POST') {
      const b = await readJson(req, 2000);
      const n = (await D.first("SELECT COUNT(*) AS n FROM sessions WHERE user_id=? AND kind='api'", user.id)).n;
      if (n >= 10) bad('You have 10 tokens already. Delete one first.');
      const token = await newSession(D, user.id, 'api', String(b.name || 'my computer').slice(0, 40));
      return json({ token });
    }
    if (method === 'DELETE' && seg[1]) {
      await D.run("DELETE FROM sessions WHERE user_id=? AND kind='api' AND substr(hash,1,12)=?", user.id, seg[1]);
      return json({ ok: true });
    }
  }

  // --- finding things
  if (seg[0] === 'explore' && method === 'GET') {
    const q = (url.searchParams.get('q') || '').trim().slice(0, 60).replace(/[\\%_]/g, '\\$&');
    const like = '%' + q + '%';
    const topic = (url.searchParams.get('topic') || '').toLowerCase().slice(0, 24);
    const rows = await D.all(
      `SELECT r.name, r.description, r.updated, u.username AS owner, (SELECT COUNT(*) FROM stars s WHERE s.repo_id=r.id) AS stars
       FROM repos r JOIN users u ON u.id=r.owner_id
       WHERE r.private=0 AND EXISTS(SELECT 1 FROM saves s WHERE s.repo_id=r.id) AND (?='%%' OR r.name LIKE ? ESCAPE '\\' OR r.description LIKE ? ESCAPE '\\' OR u.username LIKE ? ESCAPE '\\')
       ${topic ? 'AND r.id IN (SELECT repo_id FROM repo_topics WHERE topic=?)' : ''}
       ORDER BY r.updated DESC LIMIT 40`,
      like, like, like, like, ...(topic ? [topic] : [])
    );
    return json({ repos: rows });
  }
  if (seg[0] === 'users' && seg[1] && !seg[2] && method === 'GET') {
    const u = await D.first('SELECT id, username, created FROM users WHERE username=?', seg[1]);
    if (!u) bad('We could not find that person.', 404);
    const mine = user && user.id === u.id;
    const repos = await D.all(
      `SELECT r.name, r.description, r.updated, r.private, (SELECT COUNT(*) FROM stars s WHERE s.repo_id=r.id) AS stars
       FROM repos r WHERE r.owner_id=? ${mine ? '' : 'AND r.private=0'} ORDER BY r.updated DESC`,
      u.id
    );
    const pr = (await D.first('SELECT bio, website, location FROM profiles WHERE user_id=?', u.id)) || { bio: '', website: '', location: '' };
    const pinned = await D.all(`SELECT r.id, r.name, r.description, r.updated, r.private, (SELECT COUNT(*) FROM stars s WHERE s.repo_id=r.id) AS stars FROM pins p JOIN repos r ON r.id=p.repo_id WHERE p.user_id=? ${mine ? '' : 'AND r.private=0'} ORDER BY p.position`, u.id);
    // the language a pinned repo is mostly written in, from the file endings of its newest save
    for (const p of pinned) {
      p.forks = (await D.first('SELECT COUNT(*) AS n FROM forks WHERE parent_id=?', p.id)).n;
      p.language = null;
      try {
        const st = await repoSettingsOf(D, p.id);
        const head = await lineHead(D, p.id, st.defaultLine);
        if (head) {
          const tree = JSON.parse((await D.first('SELECT tree FROM saves WHERE repo_id=? AND id=?', p.id, head)).tree);
          const count = {};
          Object.keys(tree).forEach((path) => { const l = LANGS[(path.split('.').pop() || '').toLowerCase()]; if (l) count[l] = (count[l] || 0) + 1; });
          p.language = Object.entries(count).sort((x, y) => y[1] - x[1])[0]?.[0] || null;
        }
      } catch (e) {}
      delete p.id;
    }
    const cnt = async (sql) => (await D.first(sql, u.id)).n;
    return json({
      user: {
        username: u.username, created: u.created, bio: pr.bio, website: pr.website, location: pr.location,
        followers: await cnt('SELECT COUNT(*) AS n FROM follows WHERE followee=?'), following: await cnt('SELECT COUNT(*) AS n FROM follows WHERE follower=?'),
        isFollowing: user ? !!(await D.first('SELECT 1 AS x FROM follows WHERE follower=? AND followee=?', user.id, u.id)) : false,
        hasProfileRepo: repos.some((r) => r.name.toLowerCase() === u.username.toLowerCase() && !r.private),
      },
      repos, pinned,
    });
  }
  if (seg[0] === 'users' && seg[1] && (seg[2] === 'followers' || seg[2] === 'following') && method === 'GET') {
    const u = await D.first('SELECT id FROM users WHERE username=?', seg[1]);
    if (!u) bad('We could not find that person.', 404);
    const [me, other] = seg[2] === 'followers' ? ['followee', 'follower'] : ['follower', 'followee'];
    return json({ users: await D.all(`SELECT x.username, COALESCE(p.bio,'') AS bio FROM follows f JOIN users x ON x.id=f.${other} LEFT JOIN profiles p ON p.user_id=x.id WHERE f.${me}=? ORDER BY x.username LIMIT 200`, u.id) });
  }
  if (seg[0] === 'users' && seg[1] && seg[2] === 'follow' && method === 'POST') {
    need();
    await rate(D, 'follow:' + user.id, 60, 60);
    const u = await D.first('SELECT id FROM users WHERE username=?', seg[1]);
    if (!u) bad('We could not find that person.', 404);
    if (u.id === user.id) bad('You cannot follow yourself.');
    const had = await D.first('SELECT 1 AS x FROM follows WHERE follower=? AND followee=?', user.id, u.id);
    if (had) await D.run('DELETE FROM follows WHERE follower=? AND followee=?', user.id, u.id);
    else { await D.run('INSERT INTO follows(follower,followee) VALUES(?,?)', user.id, u.id); await notify(D, [u.id], user.id, 'follow', null, '', ''); }
    return json({ following: !had });
  }
  // --- contributions: a year of what a person did, for the grid on their profile
  if (seg[0] === 'users' && seg[1] && seg[2] === 'activity' && method === 'GET') {
    const u = await D.first('SELECT id, username FROM users WHERE username=?', seg[1]);
    if (!u) bad('We could not find that person.', 404);
    const self = user && user.id === u.id ? 1 : 0; // private repos only count for you
    const since = Date.now() - 366 * 864e5;
    const rows = await D.all(
      `SELECT d, SUM(n) AS n, kind FROM (
         SELECT date(s.time/1000,'unixepoch') AS d, COUNT(DISTINCT s.id) AS n, 'saves' AS kind FROM saves s JOIN repos r ON r.id=s.repo_id WHERE s.author=? AND s.time>=? AND (r.private=0 OR ?) GROUP BY d
         UNION ALL SELECT date(i.created/1000,'unixepoch'), COUNT(*), 'issues' FROM issues i JOIN repos r ON r.id=i.repo_id WHERE i.user_id=? AND i.created>=? AND (r.private=0 OR ?) GROUP BY 1
         UNION ALL SELECT date(p.created/1000,'unixepoch'), COUNT(*), 'prs' FROM prs p JOIN repos r ON r.id=p.repo_id WHERE p.user_id=? AND p.created>=? AND (r.private=0 OR ?) GROUP BY 1
         UNION ALL SELECT date(c.created/1000,'unixepoch'), COUNT(*), 'reviews' FROM pr_comments c JOIN prs p ON p.id=c.pr_id JOIN repos r ON r.id=p.repo_id WHERE c.user_id=? AND c.kind!='comment' AND c.created>=? AND (r.private=0 OR ?) GROUP BY 1
       ) GROUP BY d, kind`, u.username, since, self, u.id, since, self, u.id, since, self, u.id, since, self);
    const days = {};
    const kinds = { saves: 0, issues: 0, prs: 0, reviews: 0 };
    rows.forEach((r) => { days[r.d] = (days[r.d] || 0) + r.n; kinds[r.kind] += r.n; });
    // streaks, counting back from today
    const iso = (t) => new Date(t).toISOString().slice(0, 10);
    let longest = 0, run = 0, current = 0, counting = true;
    for (let i = 365; i >= 0; i--) {
      const n = days[iso(Date.now() - i * 864e5)] || 0;
      run = n ? run + 1 : 0;
      longest = Math.max(longest, run);
    }
    for (let i = 0; i <= 365; i++) {
      const n = days[iso(Date.now() - i * 864e5)] || 0;
      if (n) current++;
      else if (i > 0) break; // today may still be empty
    }
    return json({ days, total: Object.values(kinds).reduce((a, b) => a + b, 0), kinds, longest, current, private: !!self });
  }

  // --- profile pictures
  if (seg[0] === 'avatar' && seg[1] && method === 'GET') {
    const row = await D.first('SELECT a.mime, a.data FROM avatars a JOIN users u ON u.id=a.user_id WHERE u.username=?', seg[1]);
    if (!row) return new Response(JSON.stringify({ error: 'No picture' }), { status: 404, headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=300' } });
    return new Response(fromB64(row.data), { headers: { 'content-type': row.mime, 'cache-control': 'public, max-age=300', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" } });
  }
  if (seg[0] === 'me' && seg[1] === 'avatar' && method === 'POST') {
    need();
    await rate(D, 'avatar:' + user.id, 10, 3600);
    const bytes = new Uint8Array(await req.arrayBuffer());
    const mime = sniffImage(bytes);
    if (!mime) bad('Use a PNG, JPEG or WebP picture.');
    if (bytes.length > 400 * 1024) bad('That picture is too big. It needs to be under 400 KB.', 413);
    await D.run('INSERT INTO avatars(user_id,mime,data,updated) VALUES(?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET mime=excluded.mime, data=excluded.data, updated=excluded.updated', user.id, mime, toB64(bytes), Date.now());
    return json({ ok: true });
  }
  if (seg[0] === 'me' && seg[1] === 'avatar' && method === 'DELETE') {
    need();
    await D.run('DELETE FROM avatars WHERE user_id=?', user.id);
    return json({ ok: true });
  }
  if (seg[0] === 'me' && seg[1] === 'profile' && method === 'PATCH') {
    need();
    const b = await readJson(req, 3000);
    const website = String(b.website || '').trim();
    if (website && !/^https?:\/\/[^\s<>"']{3,200}$/i.test(website)) bad('The website needs to start with http:// or https://!');
    await D.run('INSERT INTO profiles(user_id,bio,website,location) VALUES(?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET bio=excluded.bio, website=excluded.website, location=excluded.location', user.id, cleanLine(b.bio, 160), website, cleanLine(b.location, 60));
    return json({ ok: true });
  }
  if (seg[0] === 'me' && seg[1] === 'pins' && method === 'PUT') {
    need();
    const b = await readJson(req, 2000);
    const names = (Array.isArray(b.repos) ? b.repos : []).map(String).slice(0, 6);
    const rows = names.length ? await D.all(`SELECT id, name FROM repos WHERE owner_id=? AND private=0 AND name IN (${names.map(() => '?').join(',')})`, user.id, ...names) : [];
    const byName = new Map(rows.map((r) => [r.name.toLowerCase(), r.id]));
    await D.batch([D.stmt('DELETE FROM pins WHERE user_id=?', user.id), ...names.map((n, i) => byName.has(n.toLowerCase()) ? D.stmt('INSERT OR IGNORE INTO pins(user_id,repo_id,position) VALUES(?,?,?)', user.id, byName.get(n.toLowerCase()), i) : null).filter(Boolean)]);
    return json({ ok: true });
  }
  if (seg[0] === 'notifications' && !seg[1] && method === 'GET') {
    need();
    const rows = await D.all(
      `SELECT n.id, n.kind, n.ref, n.title, n.created, n.read, a.username AS actor, r.name AS repo, o.username AS owner
       FROM notifications n JOIN users a ON a.id=n.actor_id LEFT JOIN repos r ON r.id=n.repo_id LEFT JOIN users o ON o.id=r.owner_id
       WHERE n.user_id=? ORDER BY n.id DESC LIMIT 60`, user.id);
    return json({ items: rows.map((r) => ({ ...r, read: !!r.read })) });
  }
  if (seg[0] === 'notifications' && seg[1] === 'count' && method === 'GET') {
    if (!user) return json({ unread: 0 });
    return json({ unread: (await D.first('SELECT COUNT(*) AS n FROM notifications WHERE user_id=? AND read=0', user.id)).n });
  }
  if (seg[0] === 'notifications' && seg[1] === 'read' && method === 'POST') {
    need();
    await D.run('UPDATE notifications SET read=1 WHERE user_id=? AND read=0', user.id);
    if (Math.random() < 0.02) await D.run('DELETE FROM notifications WHERE created < ?', Date.now() - 90 * 864e5);
    return json({ ok: true });
  }
  if (seg[0] === 'topics' && method === 'GET') {
    return json({ topics: await D.all('SELECT t.topic, COUNT(*) AS n FROM repo_topics t JOIN repos r ON r.id=t.repo_id WHERE r.private=0 GROUP BY t.topic ORDER BY n DESC, t.topic LIMIT 24') });
  }

  if (seg[0] === 'users' && seg[1] && seg[2] === 'starred' && method === 'GET') {
    const u = await D.first('SELECT id, username FROM users WHERE username=?', seg[1]);
    if (!u) bad('We could not find that person.', 404);
    const rows = await D.all(
      `SELECT r.name, r.description, r.updated, o.username AS owner, (SELECT COUNT(*) FROM stars x WHERE x.repo_id=r.id) AS stars
       FROM stars s JOIN repos r ON r.id=s.repo_id JOIN users o ON o.id=r.owner_id WHERE s.user_id=? AND r.private=0 ORDER BY r.updated DESC LIMIT 100`, u.id);
    return json({ user: { username: u.username }, repos: rows });
  }

  // --- making a repo
  if (seg[0] === 'repos' && method === 'POST') {
    need();
    await rate(D, 'repo:' + user.id, 30, 3600);
    const b = await readJson(req, 5000);
    const name = String(b.name || '').trim();
    if (!/^[A-Za-z0-9_][A-Za-z0-9._-]{0,59}$/.test(name) || name.endsWith('.git')) bad('Repo names are letters, numbers, . - or _ (up to 60).');
    const license = licenseOf(b.license);
    if (!license) bad(NEED_LICENSE);
    const count = (await D.first('SELECT COUNT(*) AS n FROM repos WHERE owner_id=?', user.id)).n;
    if (count >= 50) bad('That is 50 repos already, which is the limit for now.');
    if (await D.first('SELECT 1 AS x FROM repos WHERE owner_id=? AND name=?', user.id, name)) bad('You already have a repo with that name.', 409);
    const now = Date.now();
    const made = await D.run('INSERT INTO repos(owner_id,name,description,private,created,updated) VALUES(?,?,?,?,?,?)', user.id, name, String(b.description || '').slice(0, 200), b.private ? 1 : 0, now, now);
    await D.batch(DEFAULT_LABELS.map(([n, c, d]) => D.stmt('INSERT OR IGNORE INTO labels(repo_id,name,color,description) VALUES(?,?,?,?)', made.meta.last_row_id, n, c, d)));
    await setSetting(D, made.meta.last_row_id, 'license', license);
    return json({ owner: user.username, name, license });
  }

  // --- one repo
  if (seg[0] === 'r' && seg[1] && seg[2]) {
    const repo = await getRepo(D, seg[1], seg[2], user, false);
    const action = seg[3] || '';
    const asOwner = () => {
      if (!repo.isOwner) bad(user ? 'Only the owner can change this repo.' : 'Log in first.', user ? 403 : 401);
    };
    const asWriter = () => {
      if (!repo.isWriter) bad(user ? 'Only the owner and collaborators can change this repo.' : 'Log in first.', user ? 403 : 401);
      if (repo.archived) bad('This repo is archived, so it is read-only.', 403);
    };

    if (!action && method === 'GET') {
      const lines = await D.all('SELECT name, head FROM refs WHERE repo_id=? ORDER BY name', repo.id);
      const stars = (await D.first('SELECT COUNT(*) AS n FROM stars WHERE repo_id=?', repo.id)).n;
      const starred = user ? !!(await D.first('SELECT 1 AS x FROM stars WHERE repo_id=? AND user_id=?', repo.id, user.id)) : false;
      const fk = await D.first('SELECT r.name, u.username AS owner FROM forks f JOIN repos r ON r.id=f.parent_id JOIN users u ON u.id=r.owner_id WHERE f.repo_id=?', repo.id);
      const forks = (await D.first('SELECT COUNT(*) AS n FROM forks WHERE parent_id=?', repo.id)).n;
      const openIssues = (await D.first("SELECT COUNT(*) AS n FROM issues WHERE repo_id=? AND state='open'", repo.id)).n;
      const st = await repoSettingsOf(D, repo.id);
      const topics = (await D.all('SELECT topic FROM repo_topics WHERE repo_id=? ORDER BY topic', repo.id)).map((r) => r.topic);
      const watching = user ? !!(await D.first('SELECT 1 AS x FROM watchers WHERE repo_id=? AND user_id=?', repo.id, user.id)) : false;
      const watchers = (await D.first('SELECT COUNT(*) AS n FROM watchers WHERE repo_id=?', repo.id)).n;
      const openPulls = (await D.first("SELECT COUNT(*) AS n FROM prs WHERE repo_id=? AND state='open'", repo.id)).n;
      return json({ repo: { owner: repo.owner, name: repo.name, description: repo.description, private: !!repo.private, created: repo.created, updated: repo.updated }, lines, stars, starred, isOwner: repo.isOwner, isWriter: repo.isWriter, forkedFrom: fk || null, forks, openIssues, openPulls, topics, settings: st, watching, watchers });
    }
    if (!action && method === 'PATCH') {
      asOwner();
      const b = await readJson(req, 5000);
      let newName = repo.name;
      if (b.name !== undefined && String(b.name).trim() !== repo.name) {
        newName = String(b.name).trim();
        if (!/^[A-Za-z0-9_][A-Za-z0-9._-]{0,59}$/.test(newName) || newName.endsWith('.git')) bad('Repo names are letters, numbers, . - or _ (up to 60).');
        if (await D.first('SELECT 1 AS x FROM repos WHERE owner_id=? AND name=? AND id != ?', repo.owner_id, newName, repo.id)) bad('You already have a repo with that name.', 409);
      }
      await D.run('UPDATE repos SET name=?, description=?, private=? WHERE id=?', newName, String(b.description ?? repo.description).slice(0, 200), b.private === undefined ? repo.private : b.private ? 1 : 0, repo.id);
      if (b.defaultLine !== undefined) {
        if (!(await lineHead(D, repo.id, String(b.defaultLine)))) bad('That line does not exist yet.');
        await setSetting(D, repo.id, 'defaultLine', String(b.defaultLine));
      }
      for (const k of ['archived', 'template', 'issues']) if (b[k] !== undefined) await setSetting(D, repo.id, k, b[k] ? '1' : '0');
      if (b.license !== undefined) { const lic = licenseOf(b.license); if (!lic) bad(NEED_LICENSE); await setSetting(D, repo.id, 'license', lic); }
      if (b.website !== undefined) {
        const w = String(b.website || '').trim();
        if (w && !/^https?:\/\/[^\s<>"']{3,200}$/i.test(w)) bad('The website needs to start with http:// or https://!');
        await setSetting(D, repo.id, 'website', w);
      }
      return json({ ok: true, name: newName });
    }
    if (!action && method === 'DELETE') {
      asOwner();
      await purgeRepo(D, repo.id);
      return json({ ok: true });
    }
    if (action === 'star' && method === 'POST') {
      need();
      const had = await D.first('SELECT 1 AS x FROM stars WHERE repo_id=? AND user_id=?', repo.id, user.id);
      if (had) await D.run('DELETE FROM stars WHERE repo_id=? AND user_id=?', repo.id, user.id);
      else await D.run('INSERT INTO stars(repo_id,user_id) VALUES(?,?)', repo.id, user.id);
      return json({ starred: !had });
    }

    if (action === 'saves' && !seg[4] && method === 'GET') {
      const line = url.searchParams.get('line') || 'main';
      const head = await lineHead(D, repo.id, line);
      const withTree = url.searchParams.get('trees') === '1';
      const until = url.searchParams.get('until') || '';
      let list = await chain(D, repo.id, head, Math.min(parseInt(url.searchParams.get('limit') || '50', 10) || 50, withTree ? 2000 : 200), withTree);
      if (until) {
        const i = list.findIndex((s) => s.id === until);
        if (i >= 0) list = list.slice(0, i);
      }
      return json({ line, head, saves: list.map((s) => ({ ...s, tree: s.tree ? JSON.parse(s.tree) : undefined })) });
    }
    if (action === 'saves' && seg[4] && method === 'GET') {
      const s = await D.first('SELECT id,parent,message,author,time,tree FROM saves WHERE repo_id=? AND id=?', repo.id, seg[4]);
      if (!s) bad('We could not find that save.', 404);
      return json({ save: { ...s, tree: JSON.parse(s.tree) } });
    }
    if (action === 'blob' && seg[4] && method === 'GET') {
      if (!/^[a-f0-9]{64}$/.test(seg[4])) bad('Bad fingerprint.');
      const b = await D.first('SELECT b.enc, b.content, b.size FROM blobs b JOIN repo_blobs rb ON rb.hash=b.hash WHERE rb.repo_id=? AND b.hash=?', repo.id, seg[4]);
      if (!b) bad('We could not find that file.', 404);
      return json(b);
    }

    // everything below changes the repo
    if (action === 'missing' && method === 'POST') {
      asWriter();
      const b = await readJson(req, 500000);
      const hashes = [...new Set(Array.isArray(b.hashes) ? b.hashes : [])].filter((h) => /^[a-f0-9]{64}$/.test(h)).slice(0, MAX_FILES);
      const have = new Set();
      for (let i = 0; i < hashes.length; i += 90) {
        const part = hashes.slice(i, i + 90);
        const rows = await D.all(`SELECT hash FROM repo_blobs WHERE repo_id=? AND hash IN (${part.map(() => '?').join(',')})`, repo.id, ...part);
        rows.forEach((r) => have.add(r.hash));
      }
      return json({ missing: hashes.filter((h) => !have.has(h)) });
    }
    if (action === 'blobs' && method === 'POST') {
      asWriter();
      await rate(D, 'write:' + user.id, 600, 3600);
      const b = await readJson(req, 5 * 1024 * 1024);
      const entries = Object.entries(b.blobs && typeof b.blobs === 'object' ? b.blobs : {});
      if (entries.length > 200) bad('Send files in smaller groups.');
      const list = [];
      for (const [hash, blob] of entries) {
        if (!/^[a-f0-9]{64}$/.test(hash)) bad('Bad fingerprint.');
        const bytes = blobBytes(blob);
        if (bytes.length > MAX_BLOB) bad('One of those files is over 1 MB, which is the limit for now.', 413);
        if ((await sha256(bytes)) !== hash) bad('A file did not match its fingerprint.');
        list.push(D.stmt('INSERT OR IGNORE INTO blobs(hash,enc,content,size) VALUES(?,?,?,?)', hash, blob.enc, blob.content, bytes.length));
        list.push(D.stmt('INSERT OR IGNORE INTO repo_blobs(repo_id,hash) VALUES(?,?)', repo.id, hash));
      }
      await D.batch(list);
      return json({ stored: entries.length });
    }
    // a repo without a license cannot take new saves until its owner picks one
    const requireLicense = async () => { if (!(await repoSettingsOf(D, repo.id)).license) bad('This repo has no license yet. The owner needs to pick CC0-1.0 or Unlicense in the repo settings before new saves can be added.', 403); };
    if (action === 'send' && method === 'POST') {
      asWriter();
      await requireLicense();
      await rate(D, 'write:' + user.id, 600, 3600);
      const b = await readJson(req, 4 * 1024 * 1024);
      const line = b.line || 'main';
      if (!validLine(line)) bad('Line names are letters, numbers, . - _ and / (up to 50).');
      const saves = Array.isArray(b.saves) ? b.saves : [];
      if (!saves.length || saves.length > 300) bad('Send between 1 and 300 saves at a time.');
      const head = await lineHead(D, repo.id, line);
      if ((b.expect || null) !== (head || null)) bad('This line has newer saves than you know about. Run "mint get" first.', 409);
      const stmts = [];
      const known = new Set();
      let prev = null;
      for (let i = 0; i < saves.length; i++) {
        const s = saves[i];
        if (!s || typeof s !== 'object') bad('Bad save.');
        if (typeof s.message !== 'string' || !s.message.trim() || s.message.length > 500) bad('Every save needs a short message.');
        if (s.author !== user.username) bad('Saves must carry your own username (' + user.username + ').');
        if (!Number.isInteger(s.time) || s.time > Date.now() + 864e5 || s.time < 0) bad('That save has a strange time on it.');
        checkTree(s.tree);
        if ((await sha256(canonSave(s))) !== s.id) bad('A save did not match its fingerprint.');
        if (i === 0) {
          if (head) {
            if (s.parent !== head) bad('The first save must come right after the newest one on this line.', 409);
          } else if (s.parent) {
            if (!(await D.first('SELECT 1 AS x FROM saves WHERE repo_id=? AND id=?', repo.id, s.parent))) bad('That save starts from one this repo does not have.');
          }
        } else if (s.parent !== prev) bad('Saves must come in order, each one after the last.');
        prev = s.id;
        known.add(s.id);
        stmts.push(D.stmt('INSERT OR IGNORE INTO saves(repo_id,id,parent,message,author,time,tree) VALUES(?,?,?,?,?,?,?)', repo.id, s.id, s.parent || null, s.message, s.author, s.time, JSON.stringify(s.tree)));
      }
      // every file in the newest save has to be here already
      const wanted = [...new Set(Object.values(saves[saves.length - 1].tree))];
      for (let i = 0; i < wanted.length; i += 90) {
        const part = wanted.slice(i, i + 90);
        const rows = await D.all(`SELECT hash FROM repo_blobs WHERE repo_id=? AND hash IN (${part.map(() => '?').join(',')})`, repo.id, ...part);
        if (rows.length !== part.length) bad('Some files have not been uploaded yet.');
      }
      await D.batch(stmts);
      await moveLine(D, repo.id, line, head, prev);
      if (line === (await repoSettingsOf(D, repo.id)).defaultLine) await closeIssuesFrom(D, repo.id, saves.map((x) => x.message));
      return json({ head: prev, saved: saves.length });
    }
    if (action === 'edit' && method === 'POST') {
      asWriter();
      await requireLicense();
      await rate(D, 'write:' + user.id, 600, 3600);
      const b = await readJson(req, 3 * 1024 * 1024);
      const line = b.line || 'main';
      if (!validLine(line)) bad('Bad line name.');
      // one file (path + content, or path + remove) or several (files: [{ path, content }])
      const changes = Array.isArray(b.files) ? b.files.slice(0, 20) : [{ path: b.path, content: b.content, remove: b.remove }];
      const head = await lineHead(D, repo.id, line);
      let tree = {};
      if (head) {
        const cur = await D.first('SELECT tree FROM saves WHERE repo_id=? AND id=?', repo.id, head);
        tree = JSON.parse(cur.tree);
      }
      const stmts = [];
      for (const c of changes) {
        if (!c || !validPath(c.path)) bad('That is not a good file path.');
        if (c.remove) {
          if (!(c.path in tree)) bad('That file is not in this save.', 404);
          delete tree[c.path];
        } else {
          if (typeof c.content !== 'string') bad('Send the file text.');
          const bytes = enc.encode(c.content);
          if (bytes.length > MAX_BLOB) bad('Files over 1 MB are not allowed for now.', 413);
          const hash = await sha256(bytes);
          tree[c.path] = hash;
          stmts.push(D.stmt('INSERT OR IGNORE INTO blobs(hash,enc,content,size) VALUES(?,?,?,?)', hash, 'utf8', c.content, bytes.length));
          stmts.push(D.stmt('INSERT OR IGNORE INTO repo_blobs(repo_id,hash) VALUES(?,?)', repo.id, hash));
        }
      }
      if (Object.keys(tree).length > MAX_FILES) bad('Too many files.');
      const first = changes[0];
      const message = String(b.message || (changes.length > 1 ? 'Update ' + changes.length + ' files' : first.remove ? 'Remove ' + first.path : 'Update ' + first.path)).trim().slice(0, 500) || 'Update';
      const save = { parent: head || '', message, author: user.username, time: Date.now(), tree };
      save.id = await sha256(canonSave(save));
      stmts.push(D.stmt('INSERT OR IGNORE INTO saves(repo_id,id,parent,message,author,time,tree) VALUES(?,?,?,?,?,?,?)', repo.id, save.id, head || null, message, user.username, save.time, JSON.stringify(tree)));
      await D.batch(stmts);
      await moveLine(D, repo.id, line, head, save.id);
      if (line === (await repoSettingsOf(D, repo.id)).defaultLine) await closeIssuesFrom(D, repo.id, [message]);
      return json({ id: save.id });
    }

    // --- fork: a copy of every save and file, owned by you (files are shared, so it is quick)
    if (action === 'fork' && method === 'POST') {
      need();
      await rate(D, 'fork:' + user.id, 10, 3600);
      const b = await readJson(req, 1000);
      const name = String(b.name || repo.name).trim();
      if (!/^[A-Za-z0-9_][A-Za-z0-9._-]{0,59}$/.test(name) || name.endsWith('.git')) bad('Repo names are letters, numbers, . - or _ (up to 60).');
      if (!(await D.first('SELECT 1 AS x FROM saves WHERE repo_id=?', repo.id))) bad('That repo is empty, so there is nothing to fork.');
      if ((await D.first('SELECT COUNT(*) AS n FROM saves WHERE repo_id=?', repo.id)).n > 20000) bad('That repo is too big to fork for now.');
      // a fork keeps the license of the repo it came from (an old repo with none needs one chosen now)
      const forkLicense = (await repoSettingsOf(D, repo.id)).license || licenseOf(b.license);
      if (!forkLicense) bad(NEED_LICENSE);
      if ((await D.first('SELECT COUNT(*) AS n FROM repos WHERE owner_id=?', user.id)).n >= 50) bad('That is 50 repos already, which is the limit for now.');
      if (await D.first('SELECT 1 AS x FROM repos WHERE owner_id=? AND name=?', user.id, name)) bad('You already have a repo called ' + name + '. Pick another name.', 409);
      const now = Date.now();
      const r = await D.run('INSERT INTO repos(owner_id,name,description,private,created,updated) VALUES(?,?,?,?,?,?)', user.id, name, repo.description, repo.private, now, now);
      const nid = r.meta.last_row_id;
      await setSetting(D, nid, 'license', forkLicense);
      await D.batch([
        D.stmt('INSERT INTO saves(repo_id,id,parent,message,author,time,tree) SELECT ?,id,parent,message,author,time,tree FROM saves WHERE repo_id=?', nid, repo.id),
        D.stmt('INSERT INTO refs(repo_id,name,head) SELECT ?,name,head FROM refs WHERE repo_id=?', nid, repo.id),
        D.stmt('INSERT INTO repo_blobs(repo_id,hash) SELECT ?,hash FROM repo_blobs WHERE repo_id=?', nid, repo.id),
        D.stmt('INSERT INTO marks(repo_id,name,save_id,message,created) SELECT ?,name,save_id,message,created FROM marks WHERE repo_id=?', nid, repo.id),
        D.stmt('INSERT INTO forks(repo_id,parent_id) VALUES(?,?)', nid, repo.id),
      ]);
      return json({ owner: user.username, name });
    }

    // --- marks: a name for one special save, like a version number
    if (action === 'marks' && !seg[4] && method === 'GET') {
      const rows = await D.all('SELECT m.name, m.save_id, m.message, m.created, s.author, s.time, s.message AS save_message FROM marks m LEFT JOIN saves s ON s.repo_id=m.repo_id AND s.id=m.save_id WHERE m.repo_id=? ORDER BY m.created DESC', repo.id);
      return json({ marks: rows });
    }
    if (action === 'marks' && !seg[4] && method === 'POST') {
      asWriter();
      const b = await readJson(req, 2000);
      const mname = String(b.name || '').trim();
      if (!MARK_RE.test(mname)) bad('Mark names are letters, numbers, . - and _ (up to 40), like v1.0.');
      const line = b.line || 'main';
      const target = b.save || (await lineHead(D, repo.id, line));
      if (!target || !(await D.first('SELECT 1 AS x FROM saves WHERE repo_id=? AND id=?', repo.id, target))) bad('That save is not in this repo.', 404);
      if (await D.first('SELECT 1 AS x FROM marks WHERE repo_id=? AND name=?', repo.id, mname)) bad('There is already a mark called ' + mname + '!', 409);
      await D.run('INSERT INTO marks(repo_id,name,save_id,message,created) VALUES(?,?,?,?,?)', repo.id, mname, target, cleanLine(b.message, 200), Date.now());
      return json({ ok: true, save: target });
    }
    if (action === 'marks' && seg[4] && method === 'DELETE') {
      asWriter();
      await D.run('DELETE FROM marks WHERE repo_id=? AND name=?', repo.id, seg[4]);
      return json({ ok: true });
    }

    // --- issues, with labels, assignees and reactions
    const issueExtras = async (ids) => {
      const out = {};
      ids.forEach((id) => (out[id] = { labels: [], assignees: [] }));
      if (!ids.length) return out;
      const P = ids.map(() => '?').join(',');
      (await D.all(`SELECT il.issue_id, l.name, l.color FROM issue_labels il JOIN labels l ON l.id=il.label_id WHERE il.issue_id IN (${P}) ORDER BY l.name`, ...ids)).forEach((r) => out[r.issue_id].labels.push({ name: r.name, color: r.color }));
      (await D.all(`SELECT ia.issue_id, u.username FROM issue_assignees ia JOIN users u ON u.id=ia.user_id WHERE ia.issue_id IN (${P}) ORDER BY u.username`, ...ids)).forEach((r) => out[r.issue_id].assignees.push(r.username));
      return out;
    };
    const setIssueLabels = async (issueId, names) => {
      const want = [...new Set((Array.isArray(names) ? names : []).map(String))].slice(0, 12);
      const rows = want.length ? await D.all(`SELECT id FROM labels WHERE repo_id=? AND name IN (${want.map(() => '?').join(',')})`, repo.id, ...want) : [];
      await D.batch([D.stmt('DELETE FROM issue_labels WHERE issue_id=?', issueId), ...rows.map((r) => D.stmt('INSERT OR IGNORE INTO issue_labels(issue_id,label_id) VALUES(?,?)', issueId, r.id))]);
    };
    const setIssueAssignees = async (issueId, names) => {
      const want = [...new Set((Array.isArray(names) ? names : []).map(String))].slice(0, 5);
      const rows = want.length ? await D.all(`SELECT id FROM users WHERE username IN (${want.map(() => '?').join(',')})`, ...want) : [];
      await D.batch([D.stmt('DELETE FROM issue_assignees WHERE issue_id=?', issueId), ...rows.map((r) => D.stmt('INSERT OR IGNORE INTO issue_assignees(issue_id,user_id) VALUES(?,?)', issueId, r.id))]);
      return rows.map((r) => r.id);
    };
    if (action === 'issues' && !seg[4] && method === 'GET') {
      const sp = url.searchParams;
      const st = sp.get('state');
      let where = st === 'closed' ? "AND i.state='closed'" : st === 'all' ? '' : "AND i.state='open'";
      const params = [];
      if (sp.get('label')) { where += ' AND i.id IN (SELECT il.issue_id FROM issue_labels il JOIN labels l ON l.id=il.label_id WHERE l.repo_id=? AND l.name=?)'; params.push(repo.id, sp.get('label')); }
      if (sp.get('assignee')) { where += ' AND i.id IN (SELECT ia.issue_id FROM issue_assignees ia JOIN users x ON x.id=ia.user_id WHERE x.username=?)'; params.push(sp.get('assignee')); }
      if (sp.get('author')) { where += ' AND u.username=?'; params.push(sp.get('author')); }
      const word = cleanLine(sp.get('q'), 60).replace(/[\\%_]/g, '\\$&');
      if (word) { where += " AND i.title LIKE ? ESCAPE '\\'"; params.push('%' + word + '%'); }
      const rows = await D.all(`SELECT i.id, i.number, i.title, i.state, i.created, i.updated, u.username AS author, (SELECT COUNT(*) FROM issue_comments c WHERE c.issue_id=i.id) AS comments FROM issues i JOIN users u ON u.id=i.user_id WHERE i.repo_id=? ${where} ORDER BY i.number DESC LIMIT 100`, repo.id, ...params);
      const ex = await issueExtras(rows.map((r) => r.id));
      const counts = await D.first("SELECT SUM(CASE WHEN state='open' THEN 1 ELSE 0 END) AS open, SUM(CASE WHEN state='closed' THEN 1 ELSE 0 END) AS closed FROM issues WHERE repo_id=?", repo.id);
      return json({ issues: rows.map((r) => ({ number: r.number, title: r.title, state: r.state, created: r.created, updated: r.updated, author: r.author, comments: r.comments, labels: ex[r.id].labels, assignees: ex[r.id].assignees })), open: counts.open || 0, closed: counts.closed || 0 });
    }
    if (action === 'issues' && !seg[4] && method === 'POST') {
      need();
      await rate(D, 'issue:' + user.id, 20, 3600);
      if (!(await repoSettingsOf(D, repo.id)).issues) bad('Issues are turned off for this repo.', 403);
      const b = await readJson(req, 12000);
      const title = cleanLine(b.title, 120);
      if (!title) bad('Give the issue a title.');
      const body = cleanText(b.body, 5000);
      const now = Date.now();
      await D.run('INSERT INTO issues(repo_id,number,user_id,title,body,state,created,updated) SELECT ?, COALESCE(MAX(number),0)+1, ?, ?, ?, \'open\', ?, ? FROM issues WHERE repo_id=?', repo.id, user.id, title, body, now, now, repo.id);
      const row = await D.first('SELECT id, number FROM issues WHERE repo_id=? AND user_id=? ORDER BY number DESC LIMIT 1', repo.id, user.id);
      let assigned = [];
      if (repo.isWriter) { if (b.labels) await setIssueLabels(row.id, b.labels); if (b.assignees) assigned = await setIssueAssignees(row.id, b.assignees); }
      await notify(D, [...(await audience(D, repo)), ...(await mentionedIds(D, title + ' ' + body))], user.id, 'issue', repo.id, 'issue:' + row.number, title);
      if (assigned.length) await notify(D, assigned, user.id, 'assigned', repo.id, 'issue:' + row.number, title);
      return json({ number: row.number });
    }
    if (action === 'issues' && seg[4]) {
      const num = parseInt(seg[4], 10);
      const iss = Number.isInteger(num) && (await D.first('SELECT i.id, i.number, i.title, i.body, i.state, i.created, i.updated, i.user_id, u.username AS author FROM issues i JOIN users u ON u.id=i.user_id WHERE i.repo_id=? AND i.number=?', repo.id, num));
      if (!iss) bad('We could not find that issue.', 404);
      const canManage = !!user && (repo.isWriter || user.id === iss.user_id);
      if (!seg[5] && method === 'GET') {
        const comments = await D.all('SELECT c.id, c.body, c.created, u.username AS author FROM issue_comments c JOIN users u ON u.id=c.user_id WHERE c.issue_id=? ORDER BY c.id', iss.id);
        const ex = (await issueExtras([iss.id]))[iss.id];
        const rx = await reactionsFor(D, 'issue', [iss.id], user && user.id);
        const crx = await reactionsFor(D, 'issue_comment', comments.map((c) => c.id), user && user.id);
        return json({ issue: { id: iss.id, number: iss.number, title: iss.title, body: iss.body, state: iss.state, created: iss.created, updated: iss.updated, author: iss.author, labels: ex.labels, assignees: ex.assignees, reactions: rx[iss.id] }, comments: comments.map((c) => ({ ...c, reactions: crx[c.id] })), canManage, canTriage: repo.isWriter });
      }
      if (seg[5] === 'comments' && method === 'POST') {
        need();
        await rate(D, 'comment:' + user.id, 60, 3600);
        const b = await readJson(req, 8000);
        const body = cleanText(b.body, 3000);
        if (!body) bad('Write something first.');
        const now = Date.now();
        await D.batch([D.stmt('INSERT INTO issue_comments(issue_id,user_id,body,created) VALUES(?,?,?,?)', iss.id, user.id, body, now), D.stmt('UPDATE issues SET updated=? WHERE id=?', now, iss.id)]);
        const aud = await audience(D, repo);
        aud.add(iss.user_id);
        (await D.all('SELECT user_id FROM issue_assignees WHERE issue_id=?', iss.id)).forEach((r) => aud.add(r.user_id));
        await notify(D, [...aud, ...(await mentionedIds(D, body))], user.id, 'issue_comment', repo.id, 'issue:' + iss.number, iss.title);
        return json({ ok: true });
      }
      if (!seg[5] && method === 'PATCH') {
        need();
        if (!canManage) bad('Only the author, the owner and collaborators can change this issue.', 403);
        const b = await readJson(req, 12000);
        const state = b.state === undefined ? iss.state : b.state === 'closed' ? 'closed' : 'open';
        const title = b.title === undefined ? iss.title : cleanLine(b.title, 120) || iss.title;
        const body = b.body === undefined ? iss.body : cleanText(b.body, 5000);
        await D.run('UPDATE issues SET state=?, title=?, body=?, updated=? WHERE id=?', state, title, body, Date.now(), iss.id);
        if (repo.isWriter && b.labels !== undefined) await setIssueLabels(iss.id, b.labels);
        if (repo.isWriter && b.assignees !== undefined) {
          const before = new Set((await D.all('SELECT user_id FROM issue_assignees WHERE issue_id=?', iss.id)).map((r) => r.user_id));
          const now2 = await setIssueAssignees(iss.id, b.assignees);
          await notify(D, now2.filter((id) => !before.has(id)), user.id, 'assigned', repo.id, 'issue:' + iss.number, title);
        }
        if (state !== iss.state) await notify(D, [iss.user_id], user.id, state === 'closed' ? 'issue_closed' : 'issue_reopened', repo.id, 'issue:' + iss.number, title);
        return json({ ok: true });
      }
    }

    // --- labels
    if (action === 'labels' && !seg[4] && method === 'GET') {
      return json({ labels: await D.all('SELECT l.name, l.color, l.description, (SELECT COUNT(*) FROM issue_labels il JOIN issues i ON i.id=il.issue_id WHERE il.label_id=l.id AND i.state=\'open\') AS open FROM labels l WHERE l.repo_id=? ORDER BY l.name', repo.id) });
    }
    if (action === 'labels' && seg[4] === 'defaults' && method === 'POST') {
      need();
      if (!repo.isWriter) bad('Only the owner and collaborators can change labels.', 403);
      await D.batch(DEFAULT_LABELS.map(([n, c, d]) => D.stmt('INSERT OR IGNORE INTO labels(repo_id,name,color,description) VALUES(?,?,?,?)', repo.id, n, c, d)));
      return json({ ok: true });
    }
    if (action === 'labels' && !seg[4] && method === 'POST') {
      need();
      if (!repo.isWriter) bad('Only the owner and collaborators can change labels.', 403);
      const b = await readJson(req, 1000);
      const name = cleanLine(b.name, 30);
      if (!name) bad('Give the label a name.');
      if (!/^#[0-9a-fA-F]{6}$/.test(b.color || '')) bad('Pick a color like #2fc596.');
      if ((await D.first('SELECT COUNT(*) AS n FROM labels WHERE repo_id=?', repo.id)).n >= 40) bad('A repo can have 40 labels.');
      if (await D.first('SELECT 1 AS x FROM labels WHERE repo_id=? AND name=?', repo.id, name)) bad('That label already exists.', 409);
      await D.run('INSERT INTO labels(repo_id,name,color,description) VALUES(?,?,?,?)', repo.id, name, b.color, cleanLine(b.description, 100));
      return json({ ok: true });
    }
    if (action === 'labels' && seg[4] && (method === 'PATCH' || method === 'DELETE')) {
      need();
      if (!repo.isWriter) bad('Only the owner and collaborators can change labels.', 403);
      const l = await D.first('SELECT id, name, color, description FROM labels WHERE repo_id=? AND name=?', repo.id, seg[4]);
      if (!l) bad('We could not find that label.', 404);
      if (method === 'DELETE') { await D.batch([D.stmt('DELETE FROM issue_labels WHERE label_id=?', l.id), D.stmt('DELETE FROM labels WHERE id=?', l.id)]); return json({ ok: true }); }
      const b = await readJson(req, 1000);
      const color = b.color === undefined ? l.color : /^#[0-9a-fA-F]{6}$/.test(b.color) ? b.color : bad('Pick a color like #2fc596.');
      await D.run('UPDATE labels SET name=?, color=?, description=? WHERE id=?', cleanLine(b.name ?? l.name, 30) || l.name, color, cleanLine(b.description ?? l.description, 100), l.id);
      return json({ ok: true });
    }

    // --- reactions on issues, comments and pull requests
    if (action === 'react' && method === 'POST') {
      need();
      await rate(D, 'react:' + user.id, 120, 3600);
      const b = await readJson(req, 500);
      const kind = b.kind, id = parseInt(b.id, 10);
      if (!['issue', 'issue_comment', 'pr', 'pr_comment'].includes(kind) || !Number.isInteger(id)) bad('That cannot be reacted to.');
      if (!REACTIONS.includes(b.emoji)) bad('Pick one of the reactions.');
      const owns = {
        issue: 'SELECT 1 AS x FROM issues WHERE id=? AND repo_id=?',
        issue_comment: 'SELECT 1 AS x FROM issue_comments c JOIN issues i ON i.id=c.issue_id WHERE c.id=? AND i.repo_id=?',
        pr: 'SELECT 1 AS x FROM prs WHERE id=? AND repo_id=?',
        pr_comment: 'SELECT 1 AS x FROM pr_comments c JOIN prs p ON p.id=c.pr_id WHERE c.id=? AND p.repo_id=?',
      }[kind];
      if (!(await D.first(owns, id, repo.id))) bad('We could not find that.', 404);
      const had = await D.first('SELECT 1 AS x FROM reactions WHERE kind=? AND target_id=? AND user_id=? AND emoji=?', kind, id, user.id, b.emoji);
      if (had) await D.run('DELETE FROM reactions WHERE kind=? AND target_id=? AND user_id=? AND emoji=?', kind, id, user.id, b.emoji);
      else await D.run('INSERT INTO reactions(kind,target_id,user_id,emoji) VALUES(?,?,?,?)', kind, id, user.id, b.emoji);
      return json({ reactions: (await reactionsFor(D, kind, [id], user.id))[id] });
    }

    // --- watching a repo
    if (action === 'watch' && method === 'POST') {
      need();
      const had = await D.first('SELECT 1 AS x FROM watchers WHERE repo_id=? AND user_id=?', repo.id, user.id);
      if (had) await D.run('DELETE FROM watchers WHERE repo_id=? AND user_id=?', repo.id, user.id);
      else await D.run('INSERT INTO watchers(repo_id,user_id) VALUES(?,?)', repo.id, user.id);
      return json({ watching: !had });
    }

    // --- topics, and repos made from a template
    if (action === 'topics' && method === 'PUT') {
      asOwner();
      const b = await readJson(req, 1000);
      const list = [...new Set((Array.isArray(b.topics) ? b.topics : []).map((t) => String(t).toLowerCase().trim().replace(/\s+/g, '-')))].slice(0, 8);
      if (list.some((t) => !TOPIC_RE.test(t))) bad('Topics are 2 to 24 letters, numbers and dashes.');
      await D.batch([D.stmt('DELETE FROM repo_topics WHERE repo_id=?', repo.id), ...list.map((t) => D.stmt('INSERT INTO repo_topics(repo_id,topic) VALUES(?,?)', repo.id, t))]);
      return json({ topics: list });
    }
    if (action === 'generate' && method === 'POST') {
      need();
      await rate(D, 'fork:' + user.id, 10, 3600);
      const st = await repoSettingsOf(D, repo.id);
      if (!st.template && !repo.isOwner) bad('That repo is not a template.', 403);
      const b = await readJson(req, 1500);
      const name = String(b.name || '').trim();
      if (!/^[A-Za-z0-9_][A-Za-z0-9._-]{0,59}$/.test(name) || name.endsWith('.git')) bad('Repo names are letters, numbers, . - or _ (up to 60).');
      if (await D.first('SELECT 1 AS x FROM repos WHERE owner_id=? AND name=?', user.id, name)) bad('You already have a repo with that name.', 409);
      if ((await D.first('SELECT COUNT(*) AS n FROM repos WHERE owner_id=?', user.id)).n >= 50) bad('That is 50 repos already, which is the limit for now.');
      const tplLicense = licenseOf(b.license) || st.license;
      if (!tplLicense) bad(NEED_LICENSE);
      const head = await lineHead(D, repo.id, st.defaultLine);
      if (!head) bad('That template has no files yet.');
      const tree = JSON.parse((await D.first('SELECT tree FROM saves WHERE repo_id=? AND id=?', repo.id, head)).tree);
      const now = Date.now();
      const r = await D.run('INSERT INTO repos(owner_id,name,description,private,created,updated) VALUES(?,?,?,?,?,?)', user.id, name, cleanLine(b.description ?? repo.description, 200), b.private ? 1 : 0, now, now);
      const nid = r.meta.last_row_id;
      await setSetting(D, nid, 'license', tplLicense);
      const hashes = [...new Set(Object.values(tree))];
      for (let i = 0; i < hashes.length; i += 80) {
        const part = hashes.slice(i, i + 80);
        await D.run(`INSERT OR IGNORE INTO repo_blobs(repo_id,hash) SELECT ?, hash FROM repo_blobs WHERE repo_id=? AND hash IN (${part.map(() => '?').join(',')})`, nid, repo.id, ...part);
      }
      const message = 'Start from the template ' + repo.owner + '/' + repo.name;
      const save = { parent: '', message, author: user.username, time: now, tree };
      save.id = await sha256(canonSave(save));
      await D.batch([D.stmt('INSERT INTO saves(repo_id,id,parent,message,author,time,tree) VALUES(?,?,?,?,?,?,?)', nid, save.id, null, message, user.username, now, JSON.stringify(tree)), D.stmt('INSERT INTO refs(repo_id,name,head) VALUES(?,?,?)', nid, 'main', save.id), ...DEFAULT_LABELS.map(([n, c, d]) => D.stmt('INSERT OR IGNORE INTO labels(repo_id,name,color,description) VALUES(?,?,?,?)', nid, n, c, d))]);
      return json({ owner: user.username, name });
    }

    // --- search the code in a repo
    if (action === 'search' && method === 'GET') {
      const qv = cleanLine(url.searchParams.get('q'), 80);
      if (qv.length < 2) return json({ results: [] });
      await rate(D, 'search:' + (user ? user.id : url.hostname + (req.headers.get('cf-connecting-ip') || '')), 60, 600);
      const head = url.searchParams.get('at') || (await lineHead(D, repo.id, url.searchParams.get('line') || 'main'));
      if (!head) return json({ results: [] });
      const tree = JSON.parse((await D.first('SELECT tree FROM saves WHERE repo_id=? AND id=?', repo.id, head)).tree);
      const paths = Object.keys(tree).slice(0, 600);
      const byHash = new Map();
      paths.forEach((p) => { (byHash.get(tree[p]) || byHash.set(tree[p], []).get(tree[p])).push(p); });
      const needle = qv.toLowerCase();
      const hashes = [...byHash.keys()];
      const results = [];
      for (let i = 0; i < hashes.length && results.length < 40; i += 60) {
        const part = hashes.slice(i, i + 60);
        const rows = await D.all(`SELECT hash, content FROM blobs WHERE hash IN (${part.map(() => '?').join(',')}) AND enc='utf8' AND instr(lower(content), ?) > 0`, ...part, needle);
        for (const row of rows) {
          const lines = row.content.split('\n');
          const hits = [];
          lines.forEach((t, n) => { if (hits.length < 4 && t.toLowerCase().includes(needle)) hits.push({ line: n + 1, text: t.slice(0, 200) }); });
          for (const p of byHash.get(row.hash)) results.push({ path: p, matches: hits });
        }
      }
      // file names count too
      paths.filter((p) => p.toLowerCase().includes(needle) && !results.some((r) => r.path === p)).slice(0, 10).forEach((p) => results.push({ path: p, matches: [] }));
      return json({ results: results.slice(0, 40), query: qv });
    }

    // --- blame: which save wrote each line
    if ((action === 'blame' || action === 'record') && method === 'GET') {
      const path = url.searchParams.get('path') || '';
      if (!validPath(path)) bad('That is not a good file path.');
      await rate(D, 'blame:' + (user ? user.id : req.headers.get('cf-connecting-ip') || 'x'), 30, 600);
      const head = url.searchParams.get('at') || (await lineHead(D, repo.id, url.searchParams.get('line') || 'main'));
      const list = (await chain(D, repo.id, head, 160, true)).map((x) => ({ ...x, tree: JSON.parse(x.tree) }));
      const versions = []; // oldest first: the saves where this file changed
      for (let i = list.length - 1; i >= 0; i--) {
        const now = list[i].tree[path];
        const before = list[i + 1] ? list[i + 1].tree[path] : undefined;
        if (now !== before && now) versions.push({ save: list[i], hash: now });
      }
      if (!versions.length) bad('That file is not in this save.', 404);
      const texts = new Map();
      const need2 = [...new Set(versions.map((v) => v.hash))];
      for (let i = 0; i < need2.length; i += 60) {
        const part = need2.slice(i, i + 60);
        (await D.all(`SELECT hash, content, enc FROM blobs WHERE hash IN (${part.map(() => '?').join(',')})`, ...part)).forEach((r) => texts.set(r.hash, r.enc === 'utf8' ? r.content : null));
      }
      let owners = []; // for each line: index into versions
      let prev = [];
      versions.forEach((v, vi) => {
        const t = texts.get(v.hash);
        if (t === null || t === undefined) return;
        const cur = textLines(t);
        if (cur.length > 3000) bad('That file is too long for blame.');
        const ops = diffOps(prev, cur);
        const next = [];
        if (!ops) cur.forEach(() => next.push(vi));
        else { let pi = 0; ops.forEach((o) => { if (o === '=') next.push(owners[pi++]); else if (o === '-') pi++; else next.push(vi); }); }
        owners = next; prev = cur;
      });
      const saves = versions.map((v) => ({ id: v.save.id, author: v.save.author, time: v.save.time, message: v.save.message }));
      return json({ lines: prev.map((t, i) => ({ text: t, save: owners[i] })), saves, limits: { saves: 160, lines: 3000 }, scanned: list.length, truncated: list.length >= 160 });
    }

    // --- insights: who saved how much, and when
    if (action === 'insights' && method === 'GET') {
      const head = await lineHead(D, repo.id, url.searchParams.get('line') || 'main');
      const list = await chain(D, repo.id, head, 2000, false);
      const by = {};
      const weeks = new Array(12).fill(0);
      const now = Date.now();
      list.forEach((s) => {
        by[s.author] = by[s.author] || { author: s.author, saves: 0, first: s.time, last: s.time };
        by[s.author].saves++;
        by[s.author].first = Math.min(by[s.author].first, s.time);
        by[s.author].last = Math.max(by[s.author].last, s.time);
        const w = Math.floor((now - s.time) / (7 * 864e5));
        if (w >= 0 && w < 12) weeks[11 - w]++;
      });
      const pulls = await D.first("SELECT SUM(CASE WHEN state='open' THEN 1 ELSE 0 END) AS open, SUM(CASE WHEN state='merged' THEN 1 ELSE 0 END) AS merged FROM prs WHERE repo_id=?", repo.id);
      const issues = await D.first("SELECT SUM(CASE WHEN state='open' THEN 1 ELSE 0 END) AS open, SUM(CASE WHEN state='closed' THEN 1 ELSE 0 END) AS closed FROM issues WHERE repo_id=?", repo.id);
      return json({ total: list.length, contributors: Object.values(by).sort((a, b) => b.saves - a.saves), weeks, pulls: { open: pulls.open || 0, merged: pulls.merged || 0 }, issues: { open: issues.open || 0, closed: issues.closed || 0 } });
    }

    // --- pull requests: ask for the changes on one line (maybe in a fork) to be merged into another line
    const resolveSource = async (b) => {
      if (!b.sourceOwner || (b.sourceOwner === repo.owner && b.sourceRepo === repo.name)) return repo;
      const src = await getRepo(D, String(b.sourceOwner), String(b.sourceRepo || ''), user, false);
      if (src.id !== repo.id && !(await D.first('SELECT 1 AS x FROM forks WHERE repo_id=? AND parent_id=?', src.id, repo.id))) bad('Pull requests can come from this repo or from a fork of it.');
      return src;
    };
    if (action === 'compare' && method === 'GET') {
      const sp = url.searchParams;
      const src = await resolveSource({ sourceOwner: sp.get('sourceOwner'), sourceRepo: sp.get('sourceRepo') });
      const a = await analyze(D, repo, sp.get('base') || 'main', src, sp.get('head') || 'main');
      if (a.error) return json({ error: a.error, ok: false });
      const tb = await treeAt(D, repo.id, a.base), ts = await treeAt(D, src.id, a.S);
      let conflicts = [];
      if (!a.fastForward && !a.upToDate) conflicts = mergeTrees(tb, await treeAt(D, repo.id, a.T), ts, {}).conflicts;
      return json({ ok: true, ahead: a.ahead, upToDate: a.upToDate, fastForward: a.fastForward, files: changedFiles(tb, ts), conflicts });
    }
    if (action === 'prs' && !seg[4] && method === 'GET') {
      const st = url.searchParams.get('state');
      const where = st === 'merged' ? "AND p.state='merged'" : st === 'closed' ? "AND p.state='closed'" : st === 'all' ? '' : "AND p.state='open'";
      const rows = await D.all(`SELECT p.number, p.title, p.state, p.created, p.updated, p.source_line, p.target_line, u.username AS author, sr.name AS source_repo, so.username AS source_owner,
         (SELECT COUNT(*) FROM pr_comments c WHERE c.pr_id=p.id) AS comments, (SELECT 1 FROM whisks w WHERE w.pr_id=p.id) AS whisked FROM prs p JOIN users u ON u.id=p.user_id JOIN repos sr ON sr.id=p.source_repo_id JOIN users so ON so.id=sr.owner_id WHERE p.repo_id=? ${where} ORDER BY p.number DESC LIMIT 100`, repo.id);
      const c = await D.first("SELECT SUM(CASE WHEN state='open' THEN 1 ELSE 0 END) AS open, SUM(CASE WHEN state='closed' THEN 1 ELSE 0 END) AS closed, SUM(CASE WHEN state='merged' THEN 1 ELSE 0 END) AS merged FROM prs WHERE repo_id=?", repo.id);
      return json({ prs: rows, open: c.open || 0, closed: c.closed || 0, merged: c.merged || 0 });
    }
    if (action === 'prs' && !seg[4] && method === 'POST') {
      need();
      await rate(D, 'pr:' + user.id, 20, 3600);
      const b = await readJson(req, 12000);
      const title = cleanLine(b.title, 120);
      if (!title) bad('Give the pull request a title.');
      const src = await resolveSource(b);
      if (src.id === repo.id && !repo.isWriter) bad('Only the owner and collaborators can open a pull request inside this repo. Fork it first.', 403);
      if (src.id !== repo.id && src.owner_id !== user.id && !src.isWriter) bad('You can only open a pull request from a repo you can write to.', 403);
      const targetLine = String(b.target || 'main'), sourceLine = String(b.source || 'main');
      if (!validLine(targetLine) || !validLine(sourceLine)) bad('Bad line name.');
      if (src.id === repo.id && sourceLine === targetLine) bad('Pick two different lines.');
      const a = await analyze(D, repo, targetLine, src, sourceLine);
      if (a.error) bad(a.error);
      if (a.upToDate) bad('Everything on that line is already in "' + targetLine + '", so there is nothing to merge.');
      if ((await D.first("SELECT COUNT(*) AS n FROM prs WHERE repo_id=? AND user_id=? AND state='open'", repo.id, user.id)).n >= 20) bad('You already have 20 open pull requests here.');
      const body = cleanText(b.body, 5000);
      const now = Date.now();
      await D.run("INSERT INTO prs(repo_id,number,user_id,title,body,state,source_repo_id,source_line,target_line,head_save,base_save,created,updated) SELECT ?, COALESCE(MAX(number),0)+1, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ? FROM prs WHERE repo_id=?", repo.id, user.id, title, body, src.id, sourceLine, targetLine, a.S, a.base, now, now, repo.id);
      const row = await D.first('SELECT number FROM prs WHERE repo_id=? AND user_id=? ORDER BY number DESC LIMIT 1', repo.id, user.id);
      await notify(D, [...(await audience(D, repo)), ...(await mentionedIds(D, title + ' ' + body))], user.id, 'pr', repo.id, 'pr:' + row.number, title);
      return json({ number: row.number });
    }
    if (action === 'prs' && seg[4]) {
      const num = parseInt(seg[4], 10);
      const pr = Number.isInteger(num) && (await D.first('SELECT p.*, u.username AS author FROM prs p JOIN users u ON u.id=p.user_id WHERE p.repo_id=? AND p.number=?', repo.id, num));
      if (!pr) bad('We could not find that pull request.', 404);
      const srcRow = await D.first('SELECT r.id, r.name, r.owner_id, u.username AS owner FROM repos r JOIN users u ON u.id=r.owner_id WHERE r.id=?', pr.source_repo_id);
      const canManage = !!user && (repo.isWriter || user.id === pr.user_id);
      const sourceLabel = srcRow ? (srcRow.id === repo.id ? '' : srcRow.owner + '/' + srcRow.name + ':') + pr.source_line : 'a deleted repo';
      if (!seg[5] && method === 'GET') {
        let a = null;
        if (pr.state === 'open' && srcRow) {
          a = await analyze(D, repo, pr.target_line, srcRow, pr.source_line);
          if (!a.error && a.S !== pr.head_save) { pr.head_save = a.S; pr.base_save = a.base; await D.run('UPDATE prs SET head_save=?, base_save=?, updated=? WHERE id=?', a.S, a.base, Date.now(), pr.id); }
        }
        const tb = await treeAt(D, repo.id, pr.base_save);
        const ts = srcRow ? await treeAt(D, srcRow.id, pr.head_save) : {};
        const files = changedFiles(tb, ts);
        let mergeable = false, conflicts = [], fastForward = false, upToDate = false, error = null;
        if (a && a.error) error = a.error;
        else if (a) { upToDate = a.upToDate; fastForward = a.fastForward; conflicts = a.fastForward || a.upToDate ? [] : mergeTrees(await treeAt(D, repo.id, a.base), await treeAt(D, repo.id, a.T), ts, {}).conflicts; mergeable = !upToDate && conflicts.length === 0; }
        const comments = await D.all('SELECT c.id, c.body, c.kind, c.created, u.username AS author FROM pr_comments c JOIN users u ON u.id=c.user_id WHERE c.pr_id=? ORDER BY c.id', pr.id);
        const rx = await reactionsFor(D, 'pr', [pr.id], user && user.id);
        const crx = await reactionsFor(D, 'pr_comment', comments.map((c) => c.id), user && user.id);
        const latest = {};
        comments.forEach((c) => { if (c.kind !== 'comment') latest[c.author] = c.kind; });
        const reviews = { approved: Object.values(latest).filter((k) => k === 'approve').length, changes: Object.values(latest).filter((k) => k === 'changes').length };
        const mergedBy = pr.merged_by ? (await D.first('SELECT username FROM users WHERE id=?', pr.merged_by)).username : null;
        const st = await repoSettingsOf(D, repo.id);
        let spoon = null;
        if (pr.state === 'open' && srcRow) {
          const as = await analyze(D, repo, st.defaultLine, srcRow, pr.source_line);
          if (as.error) spoon = { line: st.defaultLine, error: as.error, conflicts: [], mergeable: false };
          else { const cf = as.fastForward || as.upToDate ? [] : mergeTrees(await treeAt(D, repo.id, as.base), await treeAt(D, repo.id, as.T), ts, {}).conflicts; spoon = { line: st.defaultLine, upToDate: as.upToDate, fastForward: as.fastForward, conflicts: cf, mergeable: !as.upToDate && !cf.length }; }
        }
        const knifeLines = (await D.all('SELECT name FROM refs WHERE repo_id=? ORDER BY name', repo.id)).map((x) => x.name).filter((n) => n !== st.defaultLine && !(srcRow && srcRow.id === repo.id && n === pr.source_line));
        const act = await D.first('SELECT kind, target_line FROM pr_actions WHERE pr_id=? ORDER BY id DESC LIMIT 1', pr.id);
        const wk = await D.first('SELECT variation FROM whisks WHERE pr_id=?', pr.id);
        const whisk = wk ? { variation: wk.variation, label: WHISK_VARIATIONS[wk.variation] || wk.variation, sources: await D.all('SELECT p.number, p.title, p.state, ws.status, ws.note, u.username AS author FROM whisk_sources ws JOIN prs p ON p.id=ws.source_pr_id JOIN users u ON u.id=p.user_id WHERE ws.whisk_pr_id=? ORDER BY ws.position', pr.id) } : null;
        const whiskedInto = await D.all("SELECT p.number, p.title, p.state FROM whisk_sources ws JOIN prs p ON p.id=ws.whisk_pr_id WHERE ws.source_pr_id=? AND ws.status != 'skipped' ORDER BY p.number", pr.id);
        return json({
          pr: { id: pr.id, number: pr.number, title: pr.title, body: pr.body, state: pr.state, created: pr.created, updated: pr.updated, author: pr.author, sourceLabel, sourceLine: pr.source_line, targetLine: pr.target_line, mergedSave: pr.merged_save, mergedBy, reactions: rx[pr.id], base: pr.base_save, head: pr.head_save },
          files, comments: comments.map((c) => ({ ...c, reactions: crx[c.id] })), reviews, mergeable, conflicts, fastForward, upToDate, error, canManage, spoon, knifeLines, defaultLine: st.defaultLine, how: act ? { kind: act.kind, line: act.target_line } : null, whisk, whiskedInto, canMerge: repo.isWriter && !repo.archived && pr.state === 'open',
        });
      }
      if (seg[5] === 'blob' && seg[6] && method === 'GET') {
        // a file named in this pull request, even when it lives in the fork
        const tb = await treeAt(D, repo.id, pr.base_save);
        const ts = srcRow ? await treeAt(D, srcRow.id, pr.head_save) : {};
        const hash = seg[6];
        if (!Object.values(tb).includes(hash) && !Object.values(ts).includes(hash)) bad('That file is not in this pull request.', 404);
        const bl = await D.first('SELECT enc, content, size FROM blobs WHERE hash=?', hash);
        if (!bl) bad('We could not find that file.', 404);
        return json(bl);
      }
      if (seg[5] === 'comments' && method === 'POST') {
        need();
        await rate(D, 'comment:' + user.id, 60, 3600);
        const b = await readJson(req, 8000);
        const kind = ['comment', 'approve', 'changes'].includes(b.kind) ? b.kind : 'comment';
        const body = cleanText(b.body, 3000);
        if (kind !== 'approve' && !body) bad('Write something first.');
        if (kind !== 'comment' && user.id === pr.user_id) bad('You cannot review your own pull request.');
        if (kind !== 'comment' && !repo.isWriter) bad('Only the owner and collaborators can approve or ask for changes.', 403);
        await D.run('INSERT INTO pr_comments(pr_id,user_id,body,kind,created) VALUES(?,?,?,?,?)', pr.id, user.id, body, kind, Date.now());
        await D.run('UPDATE prs SET updated=? WHERE id=?', Date.now(), pr.id);
        const aud = await audience(D, repo);
        aud.add(pr.user_id);
        await notify(D, [...aud, ...(await mentionedIds(D, body))], user.id, kind === 'comment' ? 'pr_comment' : 'pr_review', repo.id, 'pr:' + pr.number, pr.title);
        return json({ ok: true });
      }
      if (!seg[5] && method === 'PATCH') {
        need();
        if (!canManage) bad('Only the author, the owner and collaborators can change this pull request.', 403);
        if (pr.state === 'merged') bad('That pull request is already merged.');
        const b = await readJson(req, 12000);
        const state = b.state === undefined ? pr.state : b.state === 'closed' ? 'closed' : 'open';
        await D.run('UPDATE prs SET state=?, title=?, body=?, updated=? WHERE id=?', state, b.title === undefined ? pr.title : cleanLine(b.title, 120) || pr.title, b.body === undefined ? pr.body : cleanText(b.body, 5000), Date.now(), pr.id);
        if (state !== pr.state) await notify(D, [pr.user_id], user.id, state === 'closed' ? 'pr_closed' : 'pr_reopened', repo.id, 'pr:' + pr.number, pr.title);
        return json({ ok: true });
      }
      if (seg[5] === 'merge' && method === 'POST') {
        need();
        asWriter();
        return await mergePr(D, repo, pr, srcRow, user, await readJson(req, 4000), 'merge', pr.target_line);
      }
      // Spoon: merge the pull request into the main line, so the repo is up to date with it
      if (seg[5] === 'spoon' && method === 'POST') {
        need();
        asWriter();
        return await mergePr(D, repo, pr, srcRow, user, await readJson(req, 4000), 'spoon', (await repoSettingsOf(D, repo.id)).defaultLine);
      }
      // Knife: merge the pull request into a line that is not the main line
      if (seg[5] === 'knife' && method === 'POST') {
        need();
        asWriter();
        const b = await readJson(req, 4000);
        const into = String(b.into || '');
        if (!validLine(into)) bad('Pick a line to knife it into.');
        if (into === (await repoSettingsOf(D, repo.id)).defaultLine) bad('A knife goes into a line other than the main line. Use Spoon for the main line.');
        if (!(await lineHead(D, repo.id, into))) bad('That line does not exist yet.');
        if (srcRow && srcRow.id === repo.id && into === pr.source_line) bad('A pull request cannot be knifed into its own line.');
        return await mergePr(D, repo, pr, srcRow, user, b, 'knife', into);
      }
      // what a Spoon or a Knife into a line would do, before anyone presses the button
      if (seg[5] === 'preview' && method === 'GET') {
        const into = url.searchParams.get('into') || (await repoSettingsOf(D, repo.id)).defaultLine;
        if (!validLine(into)) bad('Bad line name.');
        if (!srcRow) return json({ error: 'The repo this came from is gone.' });
        const a = await analyze(D, repo, into, srcRow, pr.source_line);
        if (a.error) return json({ error: a.error });
        const conflicts = a.fastForward || a.upToDate ? [] : mergeTrees(await treeAt(D, repo.id, a.base), await treeAt(D, repo.id, a.T), await treeAt(D, srcRow.id, a.S), {}).conflicts;
        return json({ line: into, upToDate: a.upToDate, fastForward: a.fastForward, conflicts, mergeable: !a.upToDate && !conflicts.length });
      }
    }

    // --- Knife a line: merge one line into another line (not the main line) without a pull request
    if (action === 'knife' && method === 'POST') {
      need();
      asWriter();
      await rate(D, 'knife:' + user.id, 60, 3600);
      const b = await readJson(req, 4000);
      const src = await resolveSource(b);
      if (src.id !== repo.id && src.owner_id !== user.id && !src.isWriter) bad('You can only knife from a repo you can write to.', 403);
      const sourceLine = String(b.source || ''), into = String(b.target || '');
      if (!validLine(sourceLine) || !validLine(into)) bad('Pick the two lines.');
      if (into === (await repoSettingsOf(D, repo.id)).defaultLine) bad('A knife goes into a line other than the main line.');
      if (src.id === repo.id && sourceLine === into) bad('Pick two different lines.');
      if (!(await lineHead(D, repo.id, into))) bad('That target line does not exist yet.');
      const message = cleanLine(b.message, 200) || 'Knife "' + sourceLine + '" into "' + into + '"';
      const r = await mergeLines(D, repo, src, sourceLine, into, user, { message, resolutions: b.resolutions });
      if (r.conflicts) return json({ error: 'Some files changed on both sides. Choose which version to keep for each.', conflicts: r.conflicts }, 409);
      await closeIssuesFrom(D, repo.id, [message]);
      return json({ merged: r.newHead, fastForward: r.fastForward, into });
    }

    // --- Whisk: combine several pull requests into one new pull request
    if (action === 'whisk') {
      if (seg[4] === 'blob' && seg[5] && method === 'GET') {
        if (!/^[a-f0-9]{64}$/.test(seg[5])) bad('Bad fingerprint.');
        const nums = String(url.searchParams.get('prs') || '').split(',').map((x) => parseInt(x, 10)).filter((x) => Number.isInteger(x)).slice(0, 10);
        const ids = [repo.id];
        if (nums.length) (await D.all(`SELECT DISTINCT source_repo_id FROM prs WHERE repo_id=? AND number IN (${nums.map(() => '?').join(',')})`, repo.id, ...nums)).forEach((r) => ids.push(r.source_repo_id));
        const bl = await D.first(`SELECT b.enc, b.content, b.size FROM blobs b JOIN repo_blobs rb ON rb.hash=b.hash WHERE b.hash=? AND rb.repo_id IN (${ids.map(() => '?').join(',')}) LIMIT 1`, seg[5], ...ids);
        if (!bl) bad('We could not find that file.', 404);
        return json(bl);
      }
      if ((seg[4] === 'preview' || !seg[4]) && method === 'POST') {
        need();
        asWriter();
        await rate(D, 'whisk:' + user.id, seg[4] ? 120 : 30, 3600);
        const b = await readJson(req, 8000);
        const variation = String(b.variation || 'fold');
        if (!WHISK_VARIATIONS[variation]) bad('Pick one of the whisk variations.');
        const order = [...new Set((Array.isArray(b.prs) ? b.prs : []).map((n) => parseInt(n, 10)))].filter((n) => Number.isInteger(n));
        if (order.length < 2) bad('Pick at least two pull requests to whisk.');
        if (order.length > 10) bad('A whisk can mix up to 10 pull requests.');
        const target = String(b.target || (await repoSettingsOf(D, repo.id)).defaultLine);
        if (!validLine(target)) bad('Bad line name.');
        const rows = await D.all(`SELECT p.*, u.username AS author FROM prs p JOIN users u ON u.id=p.user_id WHERE p.repo_id=? AND p.number IN (${order.map(() => '?').join(',')})`, repo.id, ...order);
        const byNum = new Map(rows.map((r) => [r.number, r]));
        const prs = order.map((n) => byNum.get(n));
        if (prs.some((x) => !x)) bad('We could not find one of those pull requests.', 404);
        if (prs.some((x) => x.state !== 'open')) bad('Only open pull requests can be whisked.');
        if (await D.first(`SELECT 1 AS x FROM whisks WHERE pr_id IN (${prs.map(() => '?').join(',')})`, ...prs.map((x) => x.id))) bad('A whisked pull request cannot be whisked again.');
        const plan = await planWhisk(D, repo, prs, variation, target, user);
        if (seg[4] === 'preview') {
          if (!plan.ok) return json({ ok: false, error: plan.error, conflicts: plan.conflicts || {}, skipped: plan.skipped || [] });
          return json({ ok: true, variation, label: WHISK_VARIATIONS[variation], target, saves: plan.steps.length, included: plan.included, skipped: plan.skipped, files: plan.files });
        }
        if (!plan.ok) bad(plan.error);
        const made = await createWhisk(D, repo, user, plan, prs, variation, target, b.title, b.body);
        return json({ number: made.number, line: made.line, included: plan.included.length, skipped: plan.skipped.length });
      }
    }

    // --- collaborators: people besides the owner who can send saves
    if (action === 'collaborators' && !seg[4] && method === 'GET') {
      return json({ users: await D.all('SELECT u.username FROM collaborators c JOIN users u ON u.id=c.user_id WHERE c.repo_id=? ORDER BY u.username', repo.id) });
    }
    if (action === 'collaborators' && !seg[4] && method === 'POST') {
      asOwner();
      const b = await readJson(req, 1000);
      const u = await D.first('SELECT id, username FROM users WHERE username=?', String(b.username || '').trim());
      if (!u) bad('We could not find that person.', 404);
      if (u.id === user.id) bad('You already own this repo.');
      if ((await D.first('SELECT COUNT(*) AS n FROM collaborators WHERE repo_id=?', repo.id)).n >= 20) bad('A repo can have 20 collaborators.');
      await D.run('INSERT OR IGNORE INTO collaborators(repo_id,user_id) VALUES(?,?)', repo.id, u.id);
      return json({ ok: true });
    }
    if (action === 'collaborators' && seg[4] && method === 'DELETE') {
      need();
      if (!repo.isOwner && user.username.toLowerCase() !== String(seg[4]).toLowerCase()) bad('Only the owner can remove other people.', 403);
      await D.run('DELETE FROM collaborators WHERE repo_id=? AND user_id=(SELECT id FROM users WHERE username=?)', repo.id, seg[4]);
      return json({ ok: true });
    }

    // --- every save that changed one file
    if (action === 'history' && method === 'GET') {
      const path = url.searchParams.get('path') || '';
      if (!validPath(path)) bad('That is not a good file path.');
      const head = await lineHead(D, repo.id, url.searchParams.get('line') || 'main');
      const list = (await chain(D, repo.id, head, 300, true)).map((x) => ({ ...x, tree: JSON.parse(x.tree) }));
      const out = [];
      list.forEach((sv, i) => {
        const now = sv.tree[path];
        const before = list[i + 1] ? list[i + 1].tree[path] : undefined;
        if (now !== before) out.push({ id: sv.id, message: sv.message, author: sv.author, time: sv.time, change: !before ? 'added' : !now ? 'removed' : 'changed', hash: now || null });
      });
      return json({ history: out });
    }

    // --- what the files are made of (counted by file ending)
    if (action === 'stats' && method === 'GET') {
      const at = url.searchParams.get('at') || (await lineHead(D, repo.id, url.searchParams.get('line') || 'main'));
      if (!at) return json({ files: 0, bytes: 0, languages: [] });
      const sv = await D.first('SELECT tree FROM saves WHERE repo_id=? AND id=?', repo.id, at);
      if (!sv) bad('We could not find that save.', 404);
      const tree = JSON.parse(sv.tree);
      const paths = Object.keys(tree).slice(0, 2000);
      const sizes = new Map();
      const hashes = [...new Set(paths.map((p) => tree[p]))];
      for (let i = 0; i < hashes.length; i += 90) {
        const part = hashes.slice(i, i + 90);
        (await D.all(`SELECT hash, size FROM blobs WHERE hash IN (${part.map(() => '?').join(',')})`, ...part)).forEach((r) => sizes.set(r.hash, r.size));
      }
      const by = {};
      let total = 0;
      for (const p of paths) {
        const ext = (p.split('.').pop() || '').toLowerCase();
        const lang = LANGS[ext];
        const size = sizes.get(tree[p]) || 0;
        total += size;
        if (lang) by[lang] = (by[lang] || 0) + size;
      }
      const sum = Object.values(by).reduce((a, b) => a + b, 0) || 1;
      const languages = Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([name, bytes]) => ({ name, bytes, pct: Math.round((bytes * 1000) / sum) / 10 }));
      return json({ files: Object.keys(tree).length, bytes: total, languages });
    }
    if (action === 'line' && seg[4] && method === 'DELETE') {
      asWriter();
      if (seg[4] === 'main') bad('The main line stays.');
      await D.run('DELETE FROM refs WHERE repo_id=? AND name=?', repo.id, seg[4]);
      return json({ ok: true });
    }
  }

  return json({ error: 'There is nothing at that address.' }, 404);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    // other web pages (like the Tiv editor) may call the API with a token in the Authorization header; no cookies travel cross-site, so this only ever works for people who hold a token
    if (req.method === 'OPTIONS' && url.pathname.startsWith('/api/')) return new Response(null, { status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS', 'access-control-allow-headers': 'authorization, content-type', 'access-control-max-age': '86400' } });
    try {
      await ensureSchema(env);
      const res = await route(req, env, url);
      if (url.pathname.startsWith('/api/') && (req.headers.get('authorization') || '').startsWith('Bearer ') && !res.headers.get('access-control-allow-origin')) { const h = new Headers(res.headers); h.set('access-control-allow-origin', '*'); return new Response(res.body, { status: res.status, headers: h }); }
      // anyone's web page may READ public repo data (for example Suave's sound.mint); no cookies are sent cross-site, so private repos stay private
      if (req.method === 'GET' && url.pathname.startsWith('/api/r/')) { const h = new Headers(res.headers); h.set('access-control-allow-origin', '*'); return new Response(res.body, { status: res.status, headers: h }); }
      return res;
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: 'Something went wrong on our side. Try again.' }, 500);
    }
  },
};

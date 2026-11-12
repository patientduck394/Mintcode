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
  if (r.n > limit) bad('Whoa, that is a lot! Wait a little and try again!', 429);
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
  if (text.length > limit) bad('That is too big to send at once!', 413);
  try {
    const v = JSON.parse(text || '{}');
    if (!v || typeof v !== 'object') bad('Send a JSON object!');
    return v;
  } catch (e) {
    if (e instanceof HttpError) throw e;
    bad('That was not valid JSON!');
  }
}

// ---------- what a save looks like ----------
const validPath = (p) => typeof p === 'string' && p.length > 0 && p.length <= 300 && !p.startsWith('/') && !p.endsWith('/') && p.split('/').every((s) => s && s !== '.' && s !== '..' && s !== '.mint') && !/[\u0000-\u001f\\]/.test(p);
const validLine = (l) => typeof l === 'string' && /^[A-Za-z0-9][A-Za-z0-9._\/-]{0,49}$/.test(l) && !l.includes('..') && !l.endsWith('/');
const canonSave = (s) => JSON.stringify([s.parent || '', s.message, s.author, s.time, Object.keys(s.tree).sort().map((k) => [k, s.tree[k]])]);
const checkTree = (tree) => {
  if (!tree || typeof tree !== 'object' || Array.isArray(tree)) bad('A save needs a file list!');
  const keys = Object.keys(tree);
  if (keys.length > MAX_FILES) bad('That is more than ' + MAX_FILES + ' files in one save!');
  for (const k of keys) {
    if (!validPath(k)) bad('Bad file path: ' + k.slice(0, 60));
    if (typeof tree[k] !== 'string' || !/^[a-f0-9]{64}$/.test(tree[k])) bad('Bad file fingerprint for ' + k.slice(0, 60));
  }
};

function blobBytes(b) {
  if (!b || (b.enc !== 'utf8' && b.enc !== 'b64') || typeof b.content !== 'string') bad('Bad file contents!');
  if (b.enc === 'utf8') return enc.encode(b.content);
  try {
    const bin = atob(b.content);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch (e) {
    bad('Bad file contents!');
  }
}

async function getRepo(D, ownerName, repoName, user, needWrite) {
  const row = await D.first('SELECT r.*, u.username AS owner FROM repos r JOIN users u ON u.id=r.owner_id WHERE u.username=? AND r.name=?', ownerName, repoName);
  const isOwner = !!(user && row && user.id === row.owner_id);
  const collab = !!(user && row && !isOwner && (await D.first('SELECT 1 AS x FROM collaborators WHERE repo_id=? AND user_id=?', row.id, user.id)));
  if (!row || (row.private && !isOwner && !collab)) bad('We could not find that repo!', 404);
  if (needWrite && !isOwner && !collab) bad(user ? 'Only the owner can change this repo!' : 'Log in first!', user ? 403 : 401);
  row.isOwner = isOwner;
  row.isWriter = isOwner || collab;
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
  if (r.meta.changes !== 1) bad('Someone changed this line a moment ago. Get the newest saves and try again!', 409);
  await D.run('UPDATE repos SET updated=? WHERE id=?', Date.now(), repoId);
}

// ---------- newer tables: made automatically the first time the Worker runs after a deploy (schema.sql lists them too) ----------
const SCHEMA_VERSION = 2;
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

// ---------- the routes ----------
async function route(req, env, url) {
  const D = db(env);
  const method = req.method;
  const seg = url.pathname.split('/').filter(Boolean).slice(1).map(decodeURIComponent); // after "api"
  const ip = req.headers.get('cf-connecting-ip') || 'local';
  const user = await authUser(D, req);

  if (method !== 'GET' && method !== 'HEAD' && user && user.kind === 'web') {
    const origin = req.headers.get('origin');
    if (!origin || origin !== url.origin) bad('That request did not come from this site!', 403);
  }
  const need = () => user || bad('Log in first!', 401);

  // --- accounts
  if (seg[0] === 'register' && method === 'POST') {
    await rate(D, 'reg:' + ip, 6, 3600);
    const b = await readJson(req, 10000);
    const name = String(b.username || '').trim();
    if (!/^[a-z0-9][a-z0-9_-]{2,19}$/i.test(name)) bad('Usernames are 3 to 20 letters, numbers, - or _!');
    if (RESERVED.has(name.toLowerCase())) bad('That name is saved for the site. Pick another!');
    const pw = String(b.password || '');
    if (pw.length < 8 || pw.length > 200) bad('Passwords need at least 8 characters!');
    if (await D.first('SELECT 1 AS x FROM users WHERE username=?', name)) bad('That username is taken!', 409);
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
    if (!ok) bad('That username or password is not right!', 401);
    const token = await newSession(D, row.id, 'web');
    return json({ user: { username: row.username } }, 200, { 'set-cookie': cookie(req, token, 2592000) });
  }
  if (seg[0] === 'logout' && method === 'POST') {
    const m = /(?:^|;\s*)sid=([a-f0-9]{64})/.exec(req.headers.get('cookie') || '');
    if (m) await D.run("DELETE FROM sessions WHERE hash=? AND kind='web'", await sha256(m[1]));
    return json({ ok: true }, 200, { 'set-cookie': cookie(req, '', 0) });
  }
  if (seg[0] === 'me' && method === 'GET') return json({ user: user ? { username: user.username } : null });

  // --- tokens for the mint tool
  if (seg[0] === 'tokens') {
    need();
    if (user.kind !== 'web') bad('Make tokens from the website!', 403);
    if (method === 'GET') return json({ tokens: await D.all("SELECT substr(hash,1,12) AS id, name, created FROM sessions WHERE user_id=? AND kind='api' ORDER BY created DESC", user.id) });
    if (method === 'POST') {
      const b = await readJson(req, 2000);
      const n = (await D.first("SELECT COUNT(*) AS n FROM sessions WHERE user_id=? AND kind='api'", user.id)).n;
      if (n >= 10) bad('You have 10 tokens already. Delete one first!');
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
    const rows = await D.all(
      `SELECT r.name, r.description, r.updated, u.username AS owner, (SELECT COUNT(*) FROM stars s WHERE s.repo_id=r.id) AS stars
       FROM repos r JOIN users u ON u.id=r.owner_id
       WHERE r.private=0 AND EXISTS(SELECT 1 FROM saves s WHERE s.repo_id=r.id) AND (?='%%' OR r.name LIKE ? ESCAPE '\\' OR r.description LIKE ? ESCAPE '\\' OR u.username LIKE ? ESCAPE '\\')
       ORDER BY r.updated DESC LIMIT 40`,
      like, like, like, like
    );
    return json({ repos: rows });
  }
  if (seg[0] === 'users' && seg[1] && !seg[2] && method === 'GET') {
    const u = await D.first('SELECT id, username, created FROM users WHERE username=?', seg[1]);
    if (!u) bad('We could not find that person!', 404);
    const mine = user && user.id === u.id;
    const repos = await D.all(
      `SELECT r.name, r.description, r.updated, r.private, (SELECT COUNT(*) FROM stars s WHERE s.repo_id=r.id) AS stars
       FROM repos r WHERE r.owner_id=? ${mine ? '' : 'AND r.private=0'} ORDER BY r.updated DESC`,
      u.id
    );
    return json({ user: { username: u.username, created: u.created }, repos });
  }

  if (seg[0] === 'users' && seg[1] && seg[2] === 'starred' && method === 'GET') {
    const u = await D.first('SELECT id, username FROM users WHERE username=?', seg[1]);
    if (!u) bad('We could not find that person!', 404);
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
    if (!/^[A-Za-z0-9_][A-Za-z0-9._-]{0,59}$/.test(name) || name.endsWith('.git')) bad('Repo names are letters, numbers, . - or _ (up to 60)!');
    const count = (await D.first('SELECT COUNT(*) AS n FROM repos WHERE owner_id=?', user.id)).n;
    if (count >= 50) bad('That is 50 repos already, which is the limit for now!');
    if (await D.first('SELECT 1 AS x FROM repos WHERE owner_id=? AND name=?', user.id, name)) bad('You already have a repo with that name!', 409);
    const now = Date.now();
    await D.run('INSERT INTO repos(owner_id,name,description,private,created,updated) VALUES(?,?,?,?,?,?)', user.id, name, String(b.description || '').slice(0, 200), b.private ? 1 : 0, now, now);
    return json({ owner: user.username, name });
  }

  // --- one repo
  if (seg[0] === 'r' && seg[1] && seg[2]) {
    const repo = await getRepo(D, seg[1], seg[2], user, false);
    const action = seg[3] || '';
    const asOwner = () => {
      if (!repo.isOwner) bad(user ? 'Only the owner can change this repo!' : 'Log in first!', user ? 403 : 401);
    };
    const asWriter = () => {
      if (!repo.isWriter) bad(user ? 'Only the owner and collaborators can change this repo!' : 'Log in first!', user ? 403 : 401);
    };

    if (!action && method === 'GET') {
      const lines = await D.all('SELECT name, head FROM refs WHERE repo_id=? ORDER BY name', repo.id);
      const stars = (await D.first('SELECT COUNT(*) AS n FROM stars WHERE repo_id=?', repo.id)).n;
      const starred = user ? !!(await D.first('SELECT 1 AS x FROM stars WHERE repo_id=? AND user_id=?', repo.id, user.id)) : false;
      const fk = await D.first('SELECT r.name, u.username AS owner FROM forks f JOIN repos r ON r.id=f.parent_id JOIN users u ON u.id=r.owner_id WHERE f.repo_id=?', repo.id);
      const forks = (await D.first('SELECT COUNT(*) AS n FROM forks WHERE parent_id=?', repo.id)).n;
      const openIssues = (await D.first("SELECT COUNT(*) AS n FROM issues WHERE repo_id=? AND state='open'", repo.id)).n;
      return json({ repo: { owner: repo.owner, name: repo.name, description: repo.description, private: !!repo.private, created: repo.created, updated: repo.updated }, lines, stars, starred, isOwner: repo.isOwner, isWriter: repo.isWriter, forkedFrom: fk || null, forks, openIssues });
    }
    if (!action && method === 'PATCH') {
      asOwner();
      const b = await readJson(req, 5000);
      let newName = repo.name;
      if (b.name !== undefined && String(b.name).trim() !== repo.name) {
        newName = String(b.name).trim();
        if (!/^[A-Za-z0-9_][A-Za-z0-9._-]{0,59}$/.test(newName) || newName.endsWith('.git')) bad('Repo names are letters, numbers, . - or _ (up to 60)!');
        if (await D.first('SELECT 1 AS x FROM repos WHERE owner_id=? AND name=? AND id != ?', repo.owner_id, newName, repo.id)) bad('You already have a repo with that name!', 409);
      }
      await D.run('UPDATE repos SET name=?, description=?, private=? WHERE id=?', newName, String(b.description ?? repo.description).slice(0, 200), b.private === undefined ? repo.private : b.private ? 1 : 0, repo.id);
      return json({ ok: true, name: newName });
    }
    if (!action && method === 'DELETE') {
      asOwner();
      await D.batch([
        D.stmt('DELETE FROM refs WHERE repo_id=?', repo.id),
        D.stmt('DELETE FROM saves WHERE repo_id=?', repo.id),
        D.stmt('DELETE FROM repo_blobs WHERE repo_id=?', repo.id),
        D.stmt('DELETE FROM stars WHERE repo_id=?', repo.id),
        D.stmt('DELETE FROM marks WHERE repo_id=?', repo.id),
        D.stmt('DELETE FROM issue_comments WHERE issue_id IN (SELECT id FROM issues WHERE repo_id=?)', repo.id),
        D.stmt('DELETE FROM issues WHERE repo_id=?', repo.id),
        D.stmt('DELETE FROM collaborators WHERE repo_id=?', repo.id),
        D.stmt('DELETE FROM forks WHERE repo_id=? OR parent_id=?', repo.id, repo.id),
        D.stmt('DELETE FROM repos WHERE id=?', repo.id),
        D.stmt('DELETE FROM blobs WHERE hash NOT IN (SELECT hash FROM repo_blobs)'),
      ]);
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
      if (!s) bad('We could not find that save!', 404);
      return json({ save: { ...s, tree: JSON.parse(s.tree) } });
    }
    if (action === 'blob' && seg[4] && method === 'GET') {
      if (!/^[a-f0-9]{64}$/.test(seg[4])) bad('Bad fingerprint!');
      const b = await D.first('SELECT b.enc, b.content, b.size FROM blobs b JOIN repo_blobs rb ON rb.hash=b.hash WHERE rb.repo_id=? AND b.hash=?', repo.id, seg[4]);
      if (!b) bad('We could not find that file!', 404);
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
      if (entries.length > 200) bad('Send files in smaller groups!');
      const list = [];
      for (const [hash, blob] of entries) {
        if (!/^[a-f0-9]{64}$/.test(hash)) bad('Bad fingerprint!');
        const bytes = blobBytes(blob);
        if (bytes.length > MAX_BLOB) bad('One of those files is over 1 MB, which is the limit for now!', 413);
        if ((await sha256(bytes)) !== hash) bad('A file did not match its fingerprint!');
        list.push(D.stmt('INSERT OR IGNORE INTO blobs(hash,enc,content,size) VALUES(?,?,?,?)', hash, blob.enc, blob.content, bytes.length));
        list.push(D.stmt('INSERT OR IGNORE INTO repo_blobs(repo_id,hash) VALUES(?,?)', repo.id, hash));
      }
      await D.batch(list);
      return json({ stored: entries.length });
    }
    if (action === 'send' && method === 'POST') {
      asWriter();
      await rate(D, 'write:' + user.id, 600, 3600);
      const b = await readJson(req, 4 * 1024 * 1024);
      const line = b.line || 'main';
      if (!validLine(line)) bad('Line names are letters, numbers, . - _ and / (up to 50)!');
      const saves = Array.isArray(b.saves) ? b.saves : [];
      if (!saves.length || saves.length > 300) bad('Send between 1 and 300 saves at a time!');
      const head = await lineHead(D, repo.id, line);
      if ((b.expect || null) !== (head || null)) bad('This line has newer saves than you know about. Run "mint get" first!', 409);
      const stmts = [];
      const known = new Set();
      let prev = null;
      for (let i = 0; i < saves.length; i++) {
        const s = saves[i];
        if (!s || typeof s !== 'object') bad('Bad save!');
        if (typeof s.message !== 'string' || !s.message.trim() || s.message.length > 500) bad('Every save needs a short message!');
        if (s.author !== user.username) bad('Saves must carry your own username (' + user.username + ')!');
        if (!Number.isInteger(s.time) || s.time > Date.now() + 864e5 || s.time < 0) bad('That save has a strange time on it!');
        checkTree(s.tree);
        if ((await sha256(canonSave(s))) !== s.id) bad('A save did not match its fingerprint!');
        if (i === 0) {
          if (head) {
            if (s.parent !== head) bad('The first save must come right after the newest one on this line!', 409);
          } else if (s.parent) {
            if (!(await D.first('SELECT 1 AS x FROM saves WHERE repo_id=? AND id=?', repo.id, s.parent))) bad('That save starts from one this repo does not have!');
          }
        } else if (s.parent !== prev) bad('Saves must come in order, each one after the last!');
        prev = s.id;
        known.add(s.id);
        stmts.push(D.stmt('INSERT OR IGNORE INTO saves(repo_id,id,parent,message,author,time,tree) VALUES(?,?,?,?,?,?,?)', repo.id, s.id, s.parent || null, s.message, s.author, s.time, JSON.stringify(s.tree)));
      }
      // every file in the newest save has to be here already
      const wanted = [...new Set(Object.values(saves[saves.length - 1].tree))];
      for (let i = 0; i < wanted.length; i += 90) {
        const part = wanted.slice(i, i + 90);
        const rows = await D.all(`SELECT hash FROM repo_blobs WHERE repo_id=? AND hash IN (${part.map(() => '?').join(',')})`, repo.id, ...part);
        if (rows.length !== part.length) bad('Some files have not been uploaded yet!');
      }
      await D.batch(stmts);
      await moveLine(D, repo.id, line, head, prev);
      return json({ head: prev, saved: saves.length });
    }
    if (action === 'edit' && method === 'POST') {
      asWriter();
      await rate(D, 'write:' + user.id, 600, 3600);
      const b = await readJson(req, 3 * 1024 * 1024);
      const line = b.line || 'main';
      if (!validLine(line)) bad('Bad line name!');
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
        if (!c || !validPath(c.path)) bad('That is not a good file path!');
        if (c.remove) {
          if (!(c.path in tree)) bad('That file is not in this save!', 404);
          delete tree[c.path];
        } else {
          if (typeof c.content !== 'string') bad('Send the file text!');
          const bytes = enc.encode(c.content);
          if (bytes.length > MAX_BLOB) bad('Files over 1 MB are not allowed for now!', 413);
          const hash = await sha256(bytes);
          tree[c.path] = hash;
          stmts.push(D.stmt('INSERT OR IGNORE INTO blobs(hash,enc,content,size) VALUES(?,?,?,?)', hash, 'utf8', c.content, bytes.length));
          stmts.push(D.stmt('INSERT OR IGNORE INTO repo_blobs(repo_id,hash) VALUES(?,?)', repo.id, hash));
        }
      }
      if (Object.keys(tree).length > MAX_FILES) bad('Too many files!');
      const first = changes[0];
      const message = String(b.message || (changes.length > 1 ? 'Update ' + changes.length + ' files' : first.remove ? 'Remove ' + first.path : 'Update ' + first.path)).trim().slice(0, 500) || 'Update';
      const save = { parent: head || '', message, author: user.username, time: Date.now(), tree };
      save.id = await sha256(canonSave(save));
      stmts.push(D.stmt('INSERT OR IGNORE INTO saves(repo_id,id,parent,message,author,time,tree) VALUES(?,?,?,?,?,?,?)', repo.id, save.id, head || null, message, user.username, save.time, JSON.stringify(tree)));
      await D.batch(stmts);
      await moveLine(D, repo.id, line, head, save.id);
      return json({ id: save.id });
    }

    // --- fork: a copy of every save and file, owned by you (files are shared, so it is quick)
    if (action === 'fork' && method === 'POST') {
      need();
      await rate(D, 'fork:' + user.id, 10, 3600);
      const b = await readJson(req, 1000);
      const name = String(b.name || repo.name).trim();
      if (!/^[A-Za-z0-9_][A-Za-z0-9._-]{0,59}$/.test(name) || name.endsWith('.git')) bad('Repo names are letters, numbers, . - or _ (up to 60)!');
      if (!(await D.first('SELECT 1 AS x FROM saves WHERE repo_id=?', repo.id))) bad('That repo is empty, so there is nothing to fork!');
      if ((await D.first('SELECT COUNT(*) AS n FROM saves WHERE repo_id=?', repo.id)).n > 20000) bad('That repo is too big to fork for now!');
      if ((await D.first('SELECT COUNT(*) AS n FROM repos WHERE owner_id=?', user.id)).n >= 50) bad('That is 50 repos already, which is the limit for now!');
      if (await D.first('SELECT 1 AS x FROM repos WHERE owner_id=? AND name=?', user.id, name)) bad('You already have a repo called ' + name + '. Pick another name!', 409);
      const now = Date.now();
      const r = await D.run('INSERT INTO repos(owner_id,name,description,private,created,updated) VALUES(?,?,?,?,?,?)', user.id, name, repo.description, repo.private, now, now);
      const nid = r.meta.last_row_id;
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
      if (!MARK_RE.test(mname)) bad('Mark names are letters, numbers, . - and _ (up to 40), like v1.0!');
      const line = b.line || 'main';
      const target = b.save || (await lineHead(D, repo.id, line));
      if (!target || !(await D.first('SELECT 1 AS x FROM saves WHERE repo_id=? AND id=?', repo.id, target))) bad('That save is not in this repo!', 404);
      if (await D.first('SELECT 1 AS x FROM marks WHERE repo_id=? AND name=?', repo.id, mname)) bad('There is already a mark called ' + mname + '!', 409);
      await D.run('INSERT INTO marks(repo_id,name,save_id,message,created) VALUES(?,?,?,?,?)', repo.id, mname, target, cleanLine(b.message, 200), Date.now());
      return json({ ok: true, save: target });
    }
    if (action === 'marks' && seg[4] && method === 'DELETE') {
      asWriter();
      await D.run('DELETE FROM marks WHERE repo_id=? AND name=?', repo.id, seg[4]);
      return json({ ok: true });
    }

    // --- issues
    if (action === 'issues' && !seg[4] && method === 'GET') {
      const st = url.searchParams.get('state');
      const where = st === 'closed' ? "AND i.state='closed'" : st === 'all' ? '' : "AND i.state='open'";
      const rows = await D.all(`SELECT i.number, i.title, i.state, i.created, i.updated, u.username AS author, (SELECT COUNT(*) FROM issue_comments c WHERE c.issue_id=i.id) AS comments FROM issues i JOIN users u ON u.id=i.user_id WHERE i.repo_id=? ${where} ORDER BY i.number DESC LIMIT 100`, repo.id);
      const counts = await D.first("SELECT SUM(CASE WHEN state='open' THEN 1 ELSE 0 END) AS open, SUM(CASE WHEN state='closed' THEN 1 ELSE 0 END) AS closed FROM issues WHERE repo_id=?", repo.id);
      return json({ issues: rows, open: counts.open || 0, closed: counts.closed || 0 });
    }
    if (action === 'issues' && !seg[4] && method === 'POST') {
      need();
      await rate(D, 'issue:' + user.id, 20, 3600);
      const b = await readJson(req, 12000);
      const title = cleanLine(b.title, 120);
      if (!title) bad('Give the issue a title!');
      const body = cleanText(b.body, 5000);
      const now = Date.now();
      await D.run('INSERT INTO issues(repo_id,number,user_id,title,body,state,created,updated) SELECT ?, COALESCE(MAX(number),0)+1, ?, ?, ?, \'open\', ?, ? FROM issues WHERE repo_id=?', repo.id, user.id, title, body, now, now, repo.id);
      const n = (await D.first('SELECT MAX(number) AS n FROM issues WHERE repo_id=? AND user_id=?', repo.id, user.id)).n;
      return json({ number: n });
    }
    if (action === 'issues' && seg[4]) {
      const num = parseInt(seg[4], 10);
      const iss = Number.isInteger(num) && (await D.first('SELECT i.id, i.number, i.title, i.body, i.state, i.created, i.updated, i.user_id, u.username AS author FROM issues i JOIN users u ON u.id=i.user_id WHERE i.repo_id=? AND i.number=?', repo.id, num));
      if (!iss) bad('We could not find that issue!', 404);
      const canManage = !!user && (repo.isWriter || user.id === iss.user_id);
      if (!seg[5] && method === 'GET') {
        const comments = await D.all('SELECT c.id, c.body, c.created, u.username AS author FROM issue_comments c JOIN users u ON u.id=c.user_id WHERE c.issue_id=? ORDER BY c.id', iss.id);
        return json({ issue: { number: iss.number, title: iss.title, body: iss.body, state: iss.state, created: iss.created, updated: iss.updated, author: iss.author }, comments, canManage });
      }
      if (seg[5] === 'comments' && method === 'POST') {
        need();
        await rate(D, 'comment:' + user.id, 60, 3600);
        const b = await readJson(req, 8000);
        const body = cleanText(b.body, 3000);
        if (!body) bad('Write something first!');
        const now = Date.now();
        await D.batch([D.stmt('INSERT INTO issue_comments(issue_id,user_id,body,created) VALUES(?,?,?,?)', iss.id, user.id, body, now), D.stmt('UPDATE issues SET updated=? WHERE id=?', now, iss.id)]);
        return json({ ok: true });
      }
      if (!seg[5] && method === 'PATCH') {
        need();
        if (!canManage) bad('Only the author, the owner and collaborators can change this issue!', 403);
        const b = await readJson(req, 12000);
        const state = b.state === undefined ? iss.state : b.state === 'closed' ? 'closed' : 'open';
        const title = b.title === undefined ? iss.title : cleanLine(b.title, 120) || iss.title;
        const body = b.body === undefined ? iss.body : cleanText(b.body, 5000);
        await D.run('UPDATE issues SET state=?, title=?, body=?, updated=? WHERE id=?', state, title, body, Date.now(), iss.id);
        return json({ ok: true });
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
      if (!u) bad('We could not find that person!', 404);
      if (u.id === user.id) bad('You already own this repo!');
      if ((await D.first('SELECT COUNT(*) AS n FROM collaborators WHERE repo_id=?', repo.id)).n >= 20) bad('A repo can have 20 collaborators!');
      await D.run('INSERT OR IGNORE INTO collaborators(repo_id,user_id) VALUES(?,?)', repo.id, u.id);
      return json({ ok: true });
    }
    if (action === 'collaborators' && seg[4] && method === 'DELETE') {
      need();
      if (!repo.isOwner && user.username.toLowerCase() !== String(seg[4]).toLowerCase()) bad('Only the owner can remove other people!', 403);
      await D.run('DELETE FROM collaborators WHERE repo_id=? AND user_id=(SELECT id FROM users WHERE username=?)', repo.id, seg[4]);
      return json({ ok: true });
    }

    // --- every save that changed one file
    if (action === 'history' && method === 'GET') {
      const path = url.searchParams.get('path') || '';
      if (!validPath(path)) bad('That is not a good file path!');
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
      if (!sv) bad('We could not find that save!', 404);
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
      if (seg[4] === 'main') bad('The main line stays!');
      await D.run('DELETE FROM refs WHERE repo_id=? AND name=?', repo.id, seg[4]);
      return json({ ok: true });
    }
  }

  return json({ error: 'There is nothing at that address!' }, 404);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    try {
      await ensureSchema(env);
      return await route(req, env, url);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: 'Something went wrong on our side. Try again!' }, 500);
    }
  },
};

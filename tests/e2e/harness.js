// E2E harness: in-process fake Bitbucket (Cloud 2.0 + Data Center 1.0 route shapes), CLI runner, world builder.
// Owned by the Testing agent. Not a test file (does not match *.test.js).
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { repoIdFromParts } from '../../src/context/store.js';

export const CLI = path.resolve(import.meta.dirname, '..', '..', 'src', 'orchestration', 'cli.js');
export const FIX = path.resolve(import.meta.dirname, '..', 'fixtures');
export const fixture = (name) => fs.readFileSync(path.join(FIX, name), 'utf8');

export const SECRET = 'SECRET-TOKEN-9f8e7d6c5b4a39281706';
export const HEAD = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
export const HEAD2 = 'b2c3d4e5f60718293a4b5c6d7e8f9012345678a1';
export const DEST = '0f0e0d0c0b0a09080706050403020100ffeeddcc';

// ---------------------------------------------------------------- oracle (independent of src/)
function unq(s) {
  if (!(s.length > 1 && s.startsWith('"') && s.endsWith('"'))) return s;
  const ch = Array.from(s.slice(1, -1));
  const bytes = [];
  for (let i = 0; i < ch.length; i++) {
    if (ch[i] !== '\\') { bytes.push(...Buffer.from(ch[i])); continue; }
    const n = ch[++i];
    if (/[0-7]/.test(n)) {
      let o = n;
      while (o.length < 3 && /[0-7]/.test(ch[i + 1] || '')) o += ch[++i];
      bytes.push(parseInt(o, 8));
    } else bytes.push({ n: 10, t: 9, '"': 34, '\\': 92 }[n] ?? n.charCodeAt(0));
  }
  return Buffer.from(bytes).toString('utf8');
}

export function oracleParse(diff) {
  const L = diff.replace(/\r\n/g, '\n').split('\n');
  const files = [];
  let cur = null;
  for (let i = 0; i < L.length; i++) {
    const l = L[i];
    if (l.startsWith('diff --git ')) { cur = { src: null, dst: null, hunks: [] }; files.push(cur); continue; }
    if (!cur) continue;
    if (l.startsWith('--- ') && !cur.hunks.length) { const p = unq(l.slice(4).replace(/\t.*$/, '')); cur.src = p === '/dev/null' ? null : p.replace(/^a\//, ''); continue; }
    if (l.startsWith('+++ ') && !cur.hunks.length) { const p = unq(l.slice(4).replace(/\t.*$/, '')); cur.dst = p === '/dev/null' ? null : p.replace(/^b\//, ''); continue; }
    const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(l);
    if (!m) continue;
    let o = +m[1]; let n = +m[3];
    let ro = m[2] === undefined ? 1 : +m[2]; let rn = m[4] === undefined ? 1 : +m[4];
    const h = { os: o, ol: ro, ns: n, nl: rn, lines: [] };
    cur.hunks.push(h);
    while (i + 1 < L.length && (ro > 0 || rn > 0 || L[i + 1].startsWith('\\'))) {
      const x = L[++i];
      if (x.startsWith('\\')) continue;
      if (x[0] === '+') { h.lines.push({ t: '+', n: n++, text: x.slice(1) }); rn--; }
      else if (x[0] === '-') { h.lines.push({ t: '-', o: o++, text: x.slice(1) }); ro--; }
      else { h.lines.push({ t: ' ', o: o++, n: n++, text: x.slice(1) }); ro--; rn--; }
    }
  }
  return files;
}

/** Map<path, Map<newLine, {type:'ADDED'|'CONTEXT', text}>> */
export function oracleLines(diff) {
  const out = new Map();
  for (const f of oracleParse(diff)) {
    if (!f.dst) continue;
    const m = out.get(f.dst) ?? new Map();
    for (const h of f.hunks) for (const l of h.lines) if (l.n != null) m.set(l.n, { type: l.t === '+' ? 'ADDED' : 'CONTEXT', text: l.text });
    out.set(f.dst, m);
  }
  return out;
}

function dcJson(diff) {
  return {
    diffs: oracleParse(diff).filter((f) => f.src || f.dst).map((f) => ({
      source: f.src ? { toString: f.src } : null,
      destination: f.dst ? { toString: f.dst } : null,
      hunks: f.hunks.map((h) => {
        const segments = [];
        for (const l of h.lines) {
          const type = l.t === '+' ? 'ADDED' : l.t === '-' ? 'REMOVED' : 'CONTEXT';
          const last = segments[segments.length - 1];
          if (last && last.type === type) last.lines.push({ line: l.text });
          else segments.push({ type, lines: [{ line: l.text }] });
        }
        return { sourceLine: h.os, sourceSpan: h.ol, destinationLine: h.ns, destinationSpan: h.nl, segments };
      }),
    })),
  };
}

// ---------------------------------------------------------------- fake Bitbucket
const readBody = (req) => new Promise((resolve) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => resolve(b)); });

/**
 * state/opts are live: tests may mutate them between CLI invocations.
 * server.requests records EVERY request (method, path, query, body, auth).
 */
export async function startBitbucket({
  flavor = 'cloud', ws = 'Acme', repo = 'Widget', token = SECRET, user = null,
  diff = fixture('diffs/multihunk.diff'), head = HEAD, description = 'Adds logging and auditing.', comments = [],
} = {}) {
  const state = {
    flavor, ws, repo, diff, description,
    pr: { id: 7, title: 'Add audit logging', sourceCommit: head, destCommit: DEST },
    commits: [{ hash: head, message: 'add audit' }],
    comments: [], nextId: 100,
    opts: { pageSize: 100, maxComment: 32768, dcDotDiff: true, expectAuth: true, nextOrigin: null, diffBody: null, prBody: null },
    faults: [], requests: [], posts: [],
  };
  const addComment = (c) => { const x = { id: state.nextId++, author: 'alice', deleted: false, path: null, line: null, parent: null, created: Date.now(), ...c }; state.comments.push(x); return x; };
  for (const c of comments) addComment(c);
  const expectedAuth = user ? 'Basic ' + Buffer.from(`${user}:${token}`).toString('base64') : `Bearer ${token}`;
  let origin = '';
  const isCloud = flavor === 'cloud';
  const CP = `/2.0/repositories/${ws}/${repo}`;
  const DP = `/rest/api/1.0/projects/${ws}/repos/${repo}`;
  const J = (status, obj, headers = {}) => ({ status, text: JSON.stringify(obj), headers: { 'content-type': 'application/json', ...headers } });
  const T = (status, text) => ({ status, text, headers: { 'content-type': 'text/plain' } });
  const errObj = (m) => (isCloud ? { error: { message: m } } : { errors: [{ message: m }] });
  const ERR = (status, m) => J(status, errObj(m));

  const prObj = () => {
    const p = state.pr;
    if (state.opts.prBody) return state.opts.prBody;
    return isCloud
      ? { id: p.id, title: p.title, description: state.description, author: { display_name: 'Bob' }, state: 'OPEN',
          source: { branch: { name: 'feature/audit' }, commit: { hash: p.sourceCommit } },
          destination: { branch: { name: 'main' }, commit: { hash: p.destCommit } },
          links: { html: { href: `${origin}/${ws}/${repo}/pull-requests/${p.id}` } } }
      : { id: p.id, title: p.title, description: state.description, author: { user: { displayName: 'Bob' } }, state: 'OPEN',
          fromRef: { displayId: 'feature/audit', latestCommit: p.sourceCommit }, toRef: { displayId: 'main', latestCommit: p.destCommit },
          links: { self: [{ href: `${origin}/projects/${ws}/repos/${repo}/pull-requests/${p.id}` }] } };
  };

  function cloudPage(items, rec, mk) {
    const q = new URLSearchParams(rec.query);
    const page = Number(q.get('page') || 1);
    const size = state.opts.pageSize;
    const out = { values: items.slice((page - 1) * size, page * size).map(mk), pagelen: size, page };
    if (page * size < items.length) { q.set('page', String(page + 1)); out.next = `${state.opts.nextOrigin || origin}${rec.path}?${q}`; }
    return out;
  }
  function dcPage(items, rec, mk) {
    const q = new URLSearchParams(rec.query);
    const start = Number(q.get('start') || 0);
    const size = Math.min(Number(q.get('limit') || 25), state.opts.pageSize);
    const vals = items.slice(start, start + size).map(mk);
    const last = start + size >= items.length;
    return { values: vals, size: vals.length, isLastPage: last, start, ...(last ? {} : { nextPageStart: start + size }) };
  }

  function handlePost(rec) {
    let body;
    try { body = JSON.parse(rec.body); } catch { return ERR(400, 'bad json'); }
    const lines = oracleLines(state.diff);
    if (isCloud) {
      const raw = body?.content?.raw;
      if (typeof raw !== 'string' || !raw.trim()) return ERR(400, 'content.raw required');
      if (raw.length > state.opts.maxComment) return ERR(400, `Comment too long (${raw.length} > ${state.opts.maxComment})`);
      if (body.inline) {
        const e = lines.get(body.inline.path)?.get(body.inline.to);
        if (!e) return ERR(400, `Line ${body.inline.to} of ${body.inline.path} is not in the diff`);
        const c = addComment({ text: raw, path: body.inline.path, line: body.inline.to, author: 'prra-bot' });
        state.posts.push({ kind: 'inline', path: c.path, line: c.line, text: raw, raw: body });
        return J(201, { id: c.id });
      }
      const c = addComment({ text: raw, author: 'prra-bot' });
      state.posts.push({ kind: 'summary', text: raw, raw: body });
      return J(201, { id: c.id });
    }
    const text = body?.text;
    if (typeof text !== 'string' || !text.trim()) return ERR(400, 'text required');
    if (text.length > state.opts.maxComment) return ERR(400, `Comment too long (${text.length} > ${state.opts.maxComment})`);
    const a = body.anchor;
    if (a) {
      const e = lines.get(a.path)?.get(a.line);
      if (!e) return ERR(400, `Line ${a.line} of ${a.path} is not in the diff`);
      if (a.lineType !== e.type) return ERR(409, `lineType ${a.lineType} does not match ${e.type} at ${a.path}:${a.line}`);
      if (a.fileType !== 'TO') return ERR(400, 'fileType must be TO');
      if (!a.fromHash || !a.toHash) return ERR(400, 'fromHash/toHash required');
      const c = addComment({ text, path: a.path, line: a.line, author: 'prra-bot' });
      state.posts.push({ kind: 'inline', path: a.path, line: a.line, lineType: a.lineType, text, raw: body });
      return J(201, { id: c.id });
    }
    const c = addComment({ text, author: 'prra-bot' });
    state.posts.push({ kind: 'summary', text, raw: body });
    return J(201, { id: c.id });
  }

  function route(rec) {
    const { method, path: p } = rec;
    const id = state.pr.id;
    if (isCloud) {
      const base = `${CP}/pullrequests/${id}`;
      if (method === 'GET' && p === base) return J(200, prObj());
      if (method === 'GET' && p === `${base}/diff`) return { status: 302, text: '', headers: { location: `${origin}${CP}/diff/${state.pr.sourceCommit}..${state.pr.destCommit}` } };
      if (method === 'GET' && p.startsWith(`${CP}/diff/`)) return T(200, state.opts.diffBody ?? state.diff);
      if (method === 'GET' && p === `${base}/commits`) {
        return J(200, cloudPage(state.commits, rec, (c) => ({ hash: c.hash, message: c.message, author: { raw: 'Bob <b@x.io>' }, date: '2026-01-01T00:00:00Z' })));
      }
      if (method === 'GET' && p === `${base}/comments`) {
        return J(200, cloudPage(state.comments, rec, (c) => ({
          id: c.id, content: { raw: c.text }, ...(c.path ? { inline: { path: c.path, to: c.line, from: null } } : {}),
          user: { display_name: c.author }, created_on: new Date(c.created).toISOString(), deleted: c.deleted,
        })));
      }
      if (method === 'POST' && p === `${base}/comments`) return handlePost(rec);
      return ERR(404, `no route ${method} ${p}`);
    }
    const base = `${DP}/pull-requests/${id}`;
    if (method === 'GET' && p === base) return J(200, prObj());
    if (method === 'GET' && p === `${base}.diff`) return state.opts.dcDotDiff ? T(200, state.opts.diffBody ?? state.diff) : ERR(404, 'not found');
    if (method === 'GET' && p === `${base}/diff`) return J(200, dcJson(state.diff));
    if (method === 'GET' && p === `${base}/commits`) {
      return J(200, dcPage(state.commits, rec, (c) => ({ id: c.hash, message: c.message, author: { displayName: 'Bob' }, authorTimestamp: 1767225600000 })));
    }
    if (method === 'GET' && p === `${base}/activities`) {
      const live = state.comments.filter((c) => !c.deleted);
      const tops = live.filter((c) => !c.parent);
      const acts = [{ action: 'OPENED', user: { displayName: 'Bob' } }, ...tops.map((c) => ({
        action: 'COMMENTED',
        ...(c.path ? { commentAnchor: { path: c.path, line: c.line } } : {}),
        comment: {
          id: c.id, text: c.text, author: { displayName: c.author }, createdDate: c.created,
          comments: live.filter((r) => r.parent === c.id).map((r) => ({ id: r.id, text: r.text, author: { displayName: r.author }, createdDate: r.created, comments: [] })),
        },
      }))];
      return J(200, dcPage(acts, rec, (x) => x));
    }
    if (method === 'POST' && p === `${base}/comments`) return handlePost(rec);
    return ERR(404, `no route ${method} ${p}`);
  }

  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    const rec = { method: req.method, path: u.pathname, query: u.search, body: await readBody(req), auth: req.headers.authorization || '' };
    state.requests.push(rec);
    let out;
    const fault = state.faults.find((f) => f.times > 0 && (!f.method || f.method === rec.method) && (!f.pathRe || f.pathRe.test(rec.path)) && (!f.bodyRe || f.bodyRe.test(rec.body)));
    if (fault) {
      fault.times--;
      if (fault.storeFirst) route(rec);
      const body = typeof fault.body === 'function' ? fault.body(rec) : (fault.body ?? JSON.stringify(errObj('injected fault')));
      out = { status: fault.status, text: body, headers: { 'content-type': 'application/json', ...(fault.headers || {}) } };
    } else if (state.opts.expectAuth && rec.auth !== expectedAuth) {
      out = ERR(401, 'Authentication required');
    } else {
      out = route(rec);
    }
    res.writeHead(out.status, out.headers);
    res.end(out.text);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${server.address().port}`;

  return {
    url: origin, state, flavor, ws, repo, token, user,
    get requests() { return state.requests; },
    get posts() { return state.posts; },
    get nonGet() { return state.requests.filter((r) => r.method !== 'GET'); },
    get comments() { return state.comments; },
    addComment,
    /** simulate a new commit being pushed to the PR source branch */
    setHead(hash, newDiff) { state.pr.sourceCommit = hash; state.commits.unshift({ hash, message: `commit ${hash.slice(0, 7)}` }); state.diff = newDiff; },
    fault(f) { state.faults.push({ times: Infinity, ...f }); return f; },
    clearFaults() { state.faults.length = 0; },
    resetRequests() { state.requests.length = 0; },
    async close() { server.closeAllConnections?.(); await new Promise((r) => server.close(r)); },
  };
}

// ---------------------------------------------------------------- CLI runner + world
export function runCli(args, env, { cwd } = {}) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [CLI, ...args], { env, cwd });
    let stdout = ''; let stderr = '';
    p.stdout.on('data', (d) => { stdout += d; });
    p.stderr.on('data', (d) => { stderr += d; });
    p.on('close', (code) => {
      let json = null;
      try { json = JSON.parse(stdout); } catch { /* non-JSON stdout */ }
      resolve({ code, stdout, stderr, json, all: stdout + stderr });
    });
  });
}

export const finding = (o = {}) => ({
  file: 'src/app.js', line: 4, severity: 'P1', category: 'SECURITY', title: 'SQL built from user input',
  description: 'The id is interpolated into the SQL string.', impact: 'SQL injection and data exfiltration.',
  suggestion: 'Use a parameterised query.', confidence: 'high', ...o,
});
export const review = (findings, o = {}) => ({ pr_id: 7, commit_hash: HEAD, summary: 'Reviewed the change.', findings, ...o });

export function walk(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p)); else out.push(p);
  }
  return out;
}

/**
 * A scratch workspace wired to either a fake Bitbucket server (`server`) or a mock fixture dir (`mockDir`).
 * Only whitelisted env is passed to the CLI (no ambient secrets).
 */
export function makeWorld(t, { server = null, mockDir = null, ws, repo, token, user, env: extra = {} } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'prra-e2e-'));
  t?.after?.(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const W = ws ?? server?.ws ?? 'Acme';
  const R = repo ?? server?.repo ?? 'Widget';
  const env = {
    PATH: process.env.PATH, HOME: tmp,
    BITBUCKET_WORKSPACE: W, BITBUCKET_REPO: R,
    PRRA_BANK_ROOT: path.join(tmp, 'bank'), PRRA_RUNS_DIR: path.join(tmp, 'runs'),
    ...(server ? {
      BITBUCKET_FLAVOR: server.flavor, BITBUCKET_BASE_URL: server.url, BITBUCKET_TOKEN: token ?? server.token,
      ...((user ?? server.user) ? { BITBUCKET_USER: user ?? server.user } : {}),
    } : {}),
    ...(mockDir ? { PRRA_MOCK_DIR: mockDir } : {}),
    ...extra,
  };
  const repoId = repoIdFromParts(W, R);
  const w = {
    tmp, env, repoId, bank: env.PRRA_BANK_ROOT, runs: env.PRRA_RUNS_DIR,
    runDir: (id = 7) => path.join(env.PRRA_RUNS_DIR, repoId, `pr-${id}`),
    repoBank: () => path.join(env.PRRA_BANK_ROOT, repoId),
    run: (args, e) => runCli(args, e ?? env),
    fetch: (id = 7) => runCli(['pr', 'fetch', String(id)], env),
    async validate(rev, extraArgs = [], id = 7) {
      const f = path.join(tmp, `findings-${Math.random().toString(36).slice(2)}.json`);
      fs.writeFileSync(f, typeof rev === 'string' ? rev : JSON.stringify(rev));
      return runCli(['review', 'validate', String(id), '--findings', f, ...extraArgs], env);
    },
    publish: (post, id = 7, extraArgs = []) => runCli(['review', 'publish', String(id), ...(post === true ? ['--post'] : post === false ? ['--dry-run'] : []), ...extraArgs], env),
    validated: (id = 7) => JSON.parse(fs.readFileSync(path.join(w.runDir(id), 'validated.json'), 'utf8')),
    report: (id = 7) => JSON.parse(fs.readFileSync(path.join(w.runDir(id), 'publish-report.json'), 'utf8')),
    /** every file under tmp that contains any needle */
    leaks(needles) { return walk(tmp).filter((f) => { const s = fs.readFileSync(f, 'utf8'); return needles.some((n) => s.includes(n)); }); },
  };
  return w;
}

/** Credentials in all encodings that must never surface. */
export const secretsOf = (server) => {
  const out = [server.token];
  if (server.user) out.push(Buffer.from(`${server.user}:${server.token}`).toString('base64'));
  return out;
};

export function writeMockFixture(dir, { pr, diff, comments = [], commits } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'pr.json'), JSON.stringify({ id: 7, title: 'T', description: '', sourceCommit: HEAD, destCommit: DEST, ...pr }));
  fs.writeFileSync(path.join(dir, 'diff.patch'), diff ?? fixture('diffs/multihunk.diff'));
  fs.writeFileSync(path.join(dir, 'comments.json'), JSON.stringify(comments));
  fs.writeFileSync(path.join(dir, 'commits.json'), JSON.stringify(commits ?? [{ hash: HEAD, message: 'm' }]));
  return dir;
}

export const FLAVORS = ['cloud', 'datacenter'];

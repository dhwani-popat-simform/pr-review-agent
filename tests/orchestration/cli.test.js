import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';

const CLI = path.resolve(import.meta.dirname, '..', '..', 'src', 'orchestration', 'cli.js');
const HEAD = 'abc123';
const DIFF = `diff --git a/src/a.js b/src/a.js
index 111..222 100644
--- a/src/a.js
+++ b/src/a.js
@@ -1,3 +1,4 @@
 const a = 1;
-old();
+db.query(x + y);
+foo();
 end();
`;
const finding = (o = {}) => ({
  file: 'src/a.js', line: 2, severity: 'P1', category: 'SECURITY', title: 'SQL injection in query',
  description: 'x concatenated into SQL', impact: 'data leak', suggestion: 'use params', ...o,
});

function setup(name) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `prra-${name}-`));
  const fx = path.join(tmp, 'fx');
  fs.mkdirSync(fx);
  fs.writeFileSync(path.join(fx, 'pr.json'), JSON.stringify({ id: 7, title: 'T', sourceCommit: HEAD, destCommit: 'def' }));
  fs.writeFileSync(path.join(fx, 'diff.patch'), DIFF);
  fs.writeFileSync(path.join(fx, 'comments.json'), '[]');
  fs.writeFileSync(path.join(fx, 'commits.json'), JSON.stringify([{ hash: HEAD, message: 'm' }]));
  const findings = path.join(tmp, 'findings.json');
  fs.writeFileSync(findings, JSON.stringify({ pr_id: 7, commit_hash: HEAD, summary: 's', findings: [finding()] }));
  const env = {
    PATH: process.env.PATH, BITBUCKET_WORKSPACE: 'WS', BITBUCKET_REPO: 'Repo',
    PRRA_BANK_ROOT: path.join(tmp, 'bank'), PRRA_RUNS_DIR: path.join(tmp, 'runs'),
  };
  const run = (args, e = env) => {
    const r = spawnSync(process.execPath, [CLI, ...args], { env: e, encoding: 'utf8' });
    let json; try { json = JSON.parse(r.stdout); } catch { json = null; }
    return { code: r.status, json, stderr: r.stderr };
  };
  const mock = (args) => run([...args, '--mock-fixture', fx]);
  const writes = () => { try { return fs.readFileSync(path.join(fx, 'writes.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
  return { tmp, fx, env, findings, run, mock, writes, runDir: path.join(env.PRRA_RUNS_DIR, 'ws__repo', 'pr-7') };
}

test('pr fetch writes run dir files and changed-files.json', () => {
  const t = setup('fetch');
  const r = t.mock(['pr', 'fetch', '7']);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json.headCommit, HEAD);
  assert.equal(r.json.counts.files, 1);
  for (const f of ['pr.json', 'diff.patch', 'comments.json', 'commits.json', 'changed-files.json']) assert.ok(fs.existsSync(path.join(t.runDir, f)), f);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(t.runDir, 'changed-files.json'))).paths, ['src/a.js']);
});

test('config check: missing env exits 2 with clear message; mock ok', () => {
  const t = setup('cfg');
  const r = t.run(['config', 'check'], { PATH: process.env.PATH });
  assert.equal(r.code, 2);
  assert.match(r.json.error, /Missing required environment variables/);
  const ok = t.mock(['config', 'check', '--ping', '7']);
  assert.equal(ok.code, 0, ok.stderr);
  assert.equal(ok.json.ping.id, 7);
});

test('pr fetch with missing env (no mock) exits 2', () => {
  const t = setup('noenv');
  const r = t.run(['pr', 'fetch', '7'], { PATH: process.env.PATH, BITBUCKET_WORKSPACE: 'ws', BITBUCKET_REPO: 'r' });
  assert.equal(r.code, 2);
});

test('validate: bad findings JSON exits 3; non-object also 3', () => {
  const t = setup('bad');
  t.mock(['pr', 'fetch', '7']);
  fs.writeFileSync(t.findings, '{not json');
  assert.equal(t.mock(['review', 'validate', '7', '--findings', t.findings]).code, 3);
  fs.writeFileSync(t.findings, JSON.stringify({ commit_hash: HEAD }));
  assert.equal(t.mock(['review', 'validate', '7', '--findings', t.findings]).code, 3);
});

test('dry-run publish makes zero writes; --post writes inline+summary once; rerun posts no duplicates', () => {
  const t = setup('flow');
  t.mock(['pr', 'fetch', '7']);
  const v = t.mock(['review', 'validate', '7', '--findings', t.findings]);
  assert.equal(v.code, 0, v.stderr);
  assert.equal(v.json.accepted, 1);

  const dry = t.mock(['review', 'publish', '7']);
  assert.equal(dry.code, 0, dry.stderr);
  assert.equal(dry.json.mode, 'dry-run');
  assert.equal(t.writes().length, 0);
  assert.equal(readHist(t, 'findings').length, 0, 'dry-run must not record posted history');

  const post = t.mock(['review', 'publish', '7', '--post']);
  assert.equal(post.code, 0, post.stderr);
  const w = t.writes();
  assert.equal(w.filter((x) => x.type === 'inline').length, 1);
  assert.equal(w.filter((x) => x.type === 'summary').length, 1);
  assert.equal(w[0].lineType, 'ADDED');
  assert.ok(fs.existsSync(path.join(t.runDir, 'publish-report.json')));

  // second pass: same findings are duplicates now
  const v2 = t.mock(['review', 'validate', '7', '--findings', t.findings]);
  assert.equal(v2.json.accepted, 0);
  assert.equal(v2.json.rejectedByReason.DUPLICATE_EXISTING, 1);
  const post2 = t.mock(['review', 'publish', '7', '--post']);
  assert.equal(post2.code, 0);
  const w2 = t.writes();
  assert.equal(w2.filter((x) => x.type === 'inline').length, 1);
  assert.equal(w2.filter((x) => x.type === 'summary').length, 1, 'summary not duplicated');
});

test('publish: --post and --dry-run together exits 2', () => {
  const t = setup('both');
  assert.equal(t.mock(['review', 'publish', '7', '--post', '--dry-run']).code, 2);
});

test('context retrieve reads changed-files.json and writes context.md', () => {
  const t = setup('ctx');
  t.mock(['pr', 'fetch', '7']);
  const r = t.mock(['context', 'retrieve', '--pr', '7']);
  assert.equal(r.code, 0, r.stderr);
  assert.ok(fs.existsSync(path.join(t.runDir, 'context.md')));
  assert.ok(Array.isArray(r.json.conflicts));
});

function readHist(t, key) {
  const f = path.join(t.env.PRRA_BANK_ROOT, 'ws__repo', 'review-history', `${key}.jsonl`);
  try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean); } catch { return []; }
}

test('context init / lint / scan / stale against a temp git repo', () => {
  const t = setup('repo');
  const repo = path.join(t.tmp, 'repo');
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src', 'a.js'), 'x');
  const git = (...a) => execFileSync('git', a, { cwd: repo, stdio: 'ignore', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
  git('init', '-q'); git('add', '.'); git('commit', '-qm', 'one');

  const scan = t.run(['context', 'scan', repo]);
  assert.equal(scan.code, 0, scan.stderr);
  assert.ok(scan.json.commit);

  const init = t.run(['context', 'init', '--remote', 'https://bitbucket.org/WS/Repo.git', '--repo-path', repo]);
  assert.equal(init.code, 0, init.stderr);
  assert.equal(init.json.repoId, 'ws__repo');

  assert.equal(t.run(['context', 'lint']).code, 0);

  const fresh = t.run(['context', 'stale', '--repo-path', repo]);
  assert.equal(fresh.code, 0, fresh.stderr);
  assert.deepEqual(fresh.json.changedFiles, []);

  fs.writeFileSync(path.join(repo, 'src', 'b.js'), 'y');
  git('add', '.'); git('commit', '-qm', 'two');
  const stale = t.run(['context', 'stale', '--repo-path', repo]);
  assert.deepEqual(stale.json.changedFiles, ['src/b.js']);

  assert.equal(t.run(['context', 'stale']).code, 2);
});

test('review learn records dispositions once and surfaces human replies as unverified', () => {
  const t = setup('learn');
  t.mock(['pr', 'fetch', '7']);
  t.mock(['review', 'validate', '7', '--findings', t.findings]);
  t.mock(['review', 'publish', '7', '--post']);
  // simulate a human reply on the same line
  const cp = path.join(t.fx, 'comments.json');
  const cs = JSON.parse(fs.readFileSync(cp));
  cs.push({ id: 99, author: 'human', text: 'not an issue, x is sanitised', path: 'src/a.js', line: 2, deleted: false });
  fs.writeFileSync(cp, JSON.stringify(cs));
  t.mock(['pr', 'fetch', '7']);

  const l = t.mock(['review', 'learn', '7']);
  assert.equal(l.code, 0, l.stderr);
  assert.equal(l.json.feedbackCandidates.length, 1);
  assert.equal(l.json.feedbackCandidates[0].verdict, 'unverified');
  assert.equal(readHist(t, 'accepted-feedback').length, 0, 'no auto verdict recorded');
  assert.equal(readHist(t, 'findings').length, 1, 'posted disposition recorded once by publish; learn does not duplicate');
  const l2 = t.mock(['review', 'learn', '7']);
  assert.deepEqual(l2.json.recordedDispositions, []);
});

test('unknown command exits 2', () => {
  const t = setup('unk');
  assert.equal(t.run(['bogus']).code, 2);
});

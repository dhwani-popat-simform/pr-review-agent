// Context bank through the CLI: cross-repo isolation, path traversal, staleness flags, budget.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { makeWorld, writeMockFixture, HEAD } from './harness.js';

const diffFor = (file) => `diff --git a/${file} b/${file}\nindex 1..2 100644\n--- a/${file}\n+++ b/${file}\n@@ -1,1 +1,2 @@\n a\n+b\n`;
const meta = (commit) => `<!-- kb: category=architecture; scope=module; sources=src/x.js:1; commit=${commit}; verified=2026-01-01T00:00:00Z; confidence=high; status=confirmed -->`;

function bank(w, { marker, modules = [], commit = HEAD, docs = {} } = {}) {
  const d = w.repoBank();
  fs.mkdirSync(path.join(d, 'metadata'), { recursive: true });
  fs.mkdirSync(path.join(d, 'review-history'), { recursive: true });
  fs.writeFileSync(path.join(d, 'repository-profile.md'), `# Profile\n${marker}\n`);
  fs.writeFileSync(path.join(d, 'coding-standards.md'), `# Standards\nstandards-of-${marker}\n`);
  for (const [rel, text] of Object.entries(docs)) { fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true }); fs.writeFileSync(path.join(d, rel), text); }
  fs.writeFileSync(path.join(d, 'metadata', 'manifest.json'), JSON.stringify({
    repoId: w.repoId, remote: 'r', languages: [], frameworks: [], commit, onboardedAt: '2026-01-01T00:00:00Z', contextVersion: 1, modules, moduleDeps: {}, docs: [],
  }));
}

async function prWorld(t, { ws, repo, file = 'src/api/x.js', env } = {}) {
  const base = makeWorld(t);
  const fx = writeMockFixture(path.join(base.tmp, 'fx'), { diff: diffFor(file) });
  const w = makeWorld(t, { mockDir: fx, ws, repo, env: { PRRA_BANK_ROOT: path.join(base.tmp, 'bank'), PRRA_RUNS_DIR: path.join(base.tmp, 'runs'), ...env } });
  w.fx = fx;
  return w;
}
const retrieve = async (w, extra = []) => {
  assert.equal((await w.fetch()).code, 0);
  const r = await w.run(['context', 'retrieve', '--pr', '7', ...extra]);
  assert.equal(r.code, 0, r.all);
  return { r, md: fs.readFileSync(path.join(w.runDir(), 'context.md'), 'utf8') };
};

test('cross-repo isolation: repo A run sees only repo A knowledge, never B (shared bank root)', async (t) => {
  const A = await prWorld(t, { ws: 'acme', repo: 'alpha' });
  const B = await prWorld(t, { ws: 'acme', repo: 'beta', env: { PRRA_BANK_ROOT: A.bank, PRRA_RUNS_DIR: A.runs } });
  B.env.PRRA_MOCK_DIR = A.fx;
  const mod = (name, tag) => ({ modules: [{ name: 'api', paths: ['src/api'], doc: 'modules/api/context.md', commit: HEAD, verifiedAt: 'x', status: 'fresh' }], docs: { 'modules/api/context.md': `${meta(HEAD)}\n### Rule\nmodule-of-${tag}\n` } });
  bank(A, { marker: 'ALPHA-ONLY', ...mod('api', 'ALPHA-ONLY') });
  bank(B, { marker: 'BETA-ONLY', ...mod('api', 'BETA-ONLY') });
  fs.appendFileSync(path.join(B.repoBank(), 'review-history', 'rejected-findings.jsonl'), JSON.stringify({ file: 'src/api/x.js', title: 'BETA-FALSE-POSITIVE', reason: 'beta only', fingerprint: 'abc' }) + '\n');
  const a = await retrieve(A);
  assert.match(a.md, /ALPHA-ONLY/);
  assert.match(a.md, /module-of-ALPHA-ONLY/);
  assert.ok(!/BETA/.test(a.md), 'repo B content leaked into repo A context');
  const b = await retrieve(B);
  assert.match(b.md, /BETA-ONLY/);
  assert.match(b.md, /BETA-FALSE-POSITIVE/);
  assert.ok(!/ALPHA/.test(b.md));
  assert.ok(!a.r.json.sources.some((s) => /beta/i.test(s)));
  assert.notEqual(A.runDir(), B.runDir());
});

test('repoId traversal / injection is refused and never reads outside the bank', async (t) => {
  const w = await prWorld(t, { ws: 'acme', repo: 'alpha' });
  bank(w, { marker: 'ALPHA' });
  const outside = path.join(w.tmp, 'outside');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'repository-profile.md'), 'OUTSIDE-SECRET');
  await w.fetch();
  const bad = ['../outside', '..', 'acme__../../outside', '/etc', 'acme__alpha/../../outside', 'single', '__x', 'a__..'];
  for (const id of bad) {
    const r = await w.run(['context', 'retrieve', '--pr', '7', '--repo-id', id]);
    assert.notEqual(r.code, 0, `repo-id ${JSON.stringify(id)} should be refused`);
    assert.ok(!r.all.includes('OUTSIDE-SECRET'), id);
  }
  for (const repo of ['../outside', '..', 'a/b', 'x\\y']) {
    const r = await w.run(['pr', 'fetch', '7'], { ...w.env, BITBUCKET_REPO: repo });
    assert.notEqual(r.code, 0, `BITBUCKET_REPO=${repo}`);
  }
  assert.deepEqual(fs.readdirSync(w.runs).sort(), ['acme__alpha'], 'no run dir created for refused ids');
  for (const pr of ['7/../../x', '07x', '-1', '7 8', '']) {
    const r = await w.run(['pr', 'fetch', pr]);
    assert.equal(r.code, 2, `pr id ${JSON.stringify(pr)}`);
  }
});

test('DEFECT-8 ambiguous repoId: workspace "a__b"+repo "c" and workspace "a"+repo "b__c" share one bank/run directory', async (t) => {
  const w1 = makeWorld(t, { ws: 'a__b', repo: 'c' });
  const w2 = makeWorld(t, { ws: 'a', repo: 'b__c' });
  assert.notEqual(w1.repoId, w2.repoId, 'distinct repositories must map to distinct context-bank ids');
});

test('staleness: module flagged stale in manifest -> retrieve reports it and prefixes a STALE note', async (t) => {
  const w = await prWorld(t, { ws: 'acme', repo: 'alpha' });
  bank(w, {
    marker: 'M',
    modules: [{ name: 'api', paths: ['src/api'], doc: 'modules/api/context.md', commit: HEAD, verifiedAt: 'x', status: 'stale' },
      { name: 'ui', paths: ['src/ui'], doc: 'modules/ui/context.md', commit: HEAD, verifiedAt: 'x', status: 'stale' }],
    docs: { 'modules/api/context.md': `${meta(HEAD)}\n### R\nrule\n`, 'modules/ui/context.md': `${meta(HEAD)}\n### R\nui-rule\n` },
  });
  const { r, md } = await retrieve(w);
  assert.deepEqual(r.json.stale, ['api'], 'only modules touched by the PR are reported');
  assert.match(md, /STALE module api/);
  assert.ok(!/ui-rule/.test(md));
});

test('staleness: manifest commit != PR head is announced; doc commit != manifest commit is a conflict', async (t) => {
  const w = await prWorld(t, { ws: 'acme', repo: 'alpha' });
  bank(w, {
    marker: 'M', commit: 'deadbeef00000000',
    modules: [{ name: 'api', paths: ['src/api'], doc: 'modules/api/context.md', commit: 'deadbeef00000000', verifiedAt: 'x', status: 'fresh' }],
    docs: { 'modules/api/context.md': `${meta('0123456789abcdef')}\n### R\nrule\n` },
  });
  const { r, md } = await retrieve(w);
  assert.match(md, /Context built at deadbeef00000000; head is /);
  assert.ok(r.json.conflicts.some((c) => /doc commit 0123456789abcdef != manifest commit deadbeef00000000/.test(c)), JSON.stringify(r.json.conflicts));
  assert.match(md, /CONFLICT/);
  assert.deepEqual(r.json.stale, []);
});

test('un-onboarded repo: retrieve still works, says so, and returns no foreign content', async (t) => {
  const w = await prWorld(t, { ws: 'acme', repo: 'fresh' });
  const { r, md } = await retrieve(w);
  assert.ok(r.json.conflicts.some((c) => /manifest missing/.test(c)));
  assert.match(md, /CONFLICT: manifest missing/);
});

test('budget: hard cap respected and truncation flagged; tiny budget does not crash', async (t) => {
  const w = await prWorld(t, { ws: 'acme', repo: 'alpha' });
  bank(w, { marker: 'M'.repeat(5000), modules: [{ name: 'api', paths: ['src/api'], doc: 'modules/api/context.md', commit: HEAD, verifiedAt: 'x', status: 'fresh' }], docs: { 'modules/api/context.md': `${meta(HEAD)}\n### R\n${'z'.repeat(9000)}\n` } });
  for (const budget of [2000, 500, 50, 1, 0]) {
    const { r, md } = await retrieve(w, ['--budget', String(budget)]);
    assert.ok(r.json.chars <= budget, `budget ${budget}: got ${r.json.chars}`);
    assert.equal(r.json.truncated, true);
  }
});

test('`context stale` against a real git repo: files changed since manifest commit mark the owning module stale', async (t) => {
  const w = await prWorld(t, { ws: 'acme', repo: 'alpha' });
  const repo = path.join(w.tmp, 'src-repo');
  fs.mkdirSync(path.join(repo, 'src', 'api'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'src', 'ui'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src', 'api', 'x.js'), 'a\n');
  fs.writeFileSync(path.join(repo, 'src', 'ui', 'y.js'), 'a\n');
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { cwd: repo, encoding: 'utf8' });
  git('init', '-q'); git('add', '.'); git('commit', '-q', '-m', 'c1');
  const c1 = git('rev-parse', 'HEAD').trim();
  bank(w, { marker: 'M', commit: c1, modules: [
    { name: 'api', paths: ['src/api'], doc: 'modules/api/context.md', commit: c1, verifiedAt: 'x', status: 'fresh' },
    { name: 'ui', paths: ['src/ui'], doc: 'modules/ui/context.md', commit: c1, verifiedAt: 'x', status: 'fresh' }] });
  const none = await w.run(['context', 'stale', '--repo-path', repo]);
  assert.equal(none.code, 0, none.all);
  assert.deepEqual(none.json.staleModules, []);
  fs.writeFileSync(path.join(repo, 'src', 'api', 'x.js'), 'b\n');
  fs.writeFileSync(path.join(repo, 'README.md'), 'new\n');
  git('add', '.'); git('commit', '-q', '-m', 'c2');
  const r = await w.run(['context', 'stale', '--repo-path', repo]);
  assert.equal(r.code, 0, r.all);
  assert.deepEqual(r.json.staleModules, ['api']);
  assert.deepEqual(r.json.unknownFiles, ['README.md']);
  assert.equal(r.json.fullReanalysis, true, '1 of 2 modules stale = 50% > 40% threshold');
  assert.deepEqual(r.json.changedFiles.sort(), ['README.md', 'src/api/x.js']);
  // not a git repo / missing manifest: clean usage errors
  const nogit = await w.run(['context', 'stale', '--repo-path', w.tmp]);
  assert.equal(nogit.code, 2);
  const other = await w.run(['context', 'stale', '--repo-path', repo, '--repo-id', 'acme__unknown']);
  assert.equal(other.code, 2);
});

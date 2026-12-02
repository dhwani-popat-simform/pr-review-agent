import test from 'node:test';
import assert from 'node:assert/strict';
import { tmp, write, git } from './helpers.js';
import { initRepo, readManifest, writeManifest, readContextVersion } from '../../src/context/store.js';
import { staleness, markStale, markFresh, changedFilesSince, moduleForFile } from '../../src/context/freshness.js';

const mk = (n) => ({ repoId: 'ws__r', commit: 'c1', modules: Array.from({ length: n }, (_, i) => ({ name: `m${i}`, paths: [`d${i}`], status: 'fresh' })) });

test('staleness thresholds', () => {
  const man = mk(5);
  let r = staleness({ manifest: man, headCommit: 'c2', changedSince: ['d0/x.js', 'd1/y.js', 'other/z.js'] });
  assert.deepEqual(r.staleModules.sort(), ['m0', 'm1']);
  assert.deepEqual(r.unknownFiles, ['other/z.js']);
  assert.equal(r.fullReanalysis, false); // 2/5 = 40% not >40%
  r = staleness({ manifest: man, headCommit: 'c2', changedSince: ['d0/a', 'd1/a', 'd2/a'] });
  assert.equal(r.fullReanalysis, true);
  assert.equal(staleness({ manifest: null, headCommit: 'c2', changedSince: [] }).fullReanalysis, true);
  assert.equal(staleness({ manifest: { ...man, commit: '' }, headCommit: 'c2', changedSince: [] }).fullReanalysis, true);
});

test('longest-prefix module match', () => {
  const mods = [{ name: 'src', paths: ['src'] }, { name: 'auth', paths: ['src/auth'] }];
  assert.equal(moduleForFile(mods, 'src/auth/login.js').name, 'auth');
  assert.equal(moduleForFile(mods, 'src/authx/a.js').name, 'src');
  assert.equal(moduleForFile(mods, 'README.md'), null);
});

test('markStale / markFresh update manifest and bump version', () => {
  const root = tmp(); initRepo({ root, repoId: 'ws__r', commit: 'c1' });
  const m = readManifest(root, 'ws__r'); m.modules = mk(2).modules; writeManifest(root, 'ws__r', m);
  markStale(root, 'ws__r', ['m0']);
  assert.equal(readManifest(root, 'ws__r').modules[0].status, 'stale');
  assert.equal(readContextVersion(root, 'ws__r').version, 2);
  markFresh(root, 'ws__r', ['m0'], 'c9');
  const m0 = readManifest(root, 'ws__r').modules[0];
  assert.deepEqual([m0.status, m0.commit], ['fresh', 'c9']);
  assert.ok(m0.verifiedAt);
  assert.equal(readContextVersion(root, 'ws__r').version, 3);
  assert.equal(readManifest(root, 'ws__r').contextVersion, 3);
});

test('changedFilesSince via git', () => {
  const repo = tmp('repo-'); git(repo, 'init', '-q');
  write(repo, 'a.txt', '1'); git(repo, 'add', '.'); git(repo, 'commit', '-qm', 'one');
  const c1 = git(repo, 'rev-parse', 'HEAD');
  write(repo, 'src/b.txt', '2'); write(repo, 'a.txt', '3'); git(repo, 'add', '.'); git(repo, 'commit', '-qm', 'two');
  assert.deepEqual(changedFilesSince(repo, c1).sort(), ['a.txt', 'src/b.txt']);
});

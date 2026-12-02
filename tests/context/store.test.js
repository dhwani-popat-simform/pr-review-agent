import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmp } from './helpers.js';
import { repoIdFromParts, repoDir, initRepo, readManifest, writeManifest, repoIdFromRemote, readContextVersion } from '../../src/context/store.js';

test('repoIdFromRemote variants', () => {
  assert.equal(repoIdFromRemote('https://bitbucket.org/MyWS/My-Repo.git'), 'myws__my-repo');
  assert.equal(repoIdFromRemote('git@bitbucket.org:ws/repo.git'), 'ws__repo');
  assert.equal(repoIdFromRemote('https://bb.corp.com/scm/PROJ/Repo.git'), 'proj__repo');
  assert.equal(repoIdFromRemote('ssh://git@bb.corp.com:7999/proj/repo.git'), 'proj__repo');
  assert.equal(repoIdFromRemote('https://user@bitbucket.org/ws/repo'), 'ws__repo');
  assert.throws(() => repoIdFromRemote('nonsense'));
});

test('repoDir rejects traversal and bad ids', () => {
  const root = tmp();
  for (const bad of ['../x__y', 'a__b/../../c', 'a/b__c', 'noseparator', 'A__B', '', null, 'a__..', '..__a'])
    assert.throws(() => repoDir(root, bad), /invalid repoId/, String(bad));
  assert.equal(repoDir(root, 'ws__repo'), path.join(path.resolve(root), 'ws__repo'));
});

test('initRepo creates only manifest/version/jsonl; no md docs', () => {
  const root = tmp();
  initRepo({ root, repoId: 'ws__repo', remote: 'r', commit: 'abc' });
  const dir = repoDir(root, 'ws__repo');
  const all = [];
  (function w(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) e.isDirectory() ? w(path.join(d, e.name)) : all.push(path.relative(dir, path.join(d, e.name))); })(dir);
  assert.deepEqual(all.sort(), ['metadata/context-version.json', 'metadata/manifest.json', 'review-history/accepted-feedback.jsonl', 'review-history/findings.jsonl', 'review-history/rejected-findings.jsonl']);
  const m = readManifest(root, 'ws__repo');
  assert.equal(m.commit, 'abc');
  assert.equal(readContextVersion(root, 'ws__repo').version, 1);
  m.languages = ['js']; writeManifest(root, 'ws__repo', m);
  assert.deepEqual(readManifest(root, 'ws__repo').languages, ['js']);
  assert.equal(readManifest(root, 'ws__none'), null);
  assert.throws(() => writeManifest(root, 'ws__repo', { repoId: 'other__x' }));
});

test('repoIdFromParts is collision-free for `__` inside components', () => {
  assert.equal(repoIdFromParts('A', 'Repo'), 'a__repo');
  assert.equal(repoIdFromParts('a__b', 'c'), 'a_-_b__c');
  assert.notEqual(repoIdFromParts('a__b', 'c'), repoIdFromParts('a', 'b__c'));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmp, write, kb } from './helpers.js';
import { initRepo, repoDir, readManifest, writeManifest } from '../../src/context/store.js';
import { lintRepoContext } from '../../src/context/lint.js';

const setup = () => { const root = tmp(); initRepo({ root, repoId: 'ws__repo' }); return { root, dir: repoDir(root, 'ws__repo') }; };

test('fresh init is lint-clean; missing manifest flagged', () => {
  const { root } = setup();
  assert.equal(lintRepoContext(root, 'ws__repo').ok, true);
  const empty = tmp();
  fs.mkdirSync(path.join(empty, 'ws__x'));
  assert.match(lintRepoContext(empty, 'ws__x').problems[0], /manifest missing/);
});

test('compliant fixture passes', () => {
  const { root, dir } = setup();
  fs.copyFileSync(new URL('../fixtures/context/module-context.example.md', import.meta.url), (fs.mkdirSync(path.join(dir, 'modules/billing'), { recursive: true }), path.join(dir, 'modules/billing/context.md')));
  assert.deepEqual(lintRepoContext(root, 'ws__repo').problems, []);
});

test('flags empty docs, missing/invalid metadata, missing module doc', () => {
  const { root, dir } = setup();
  write(dir, 'repository-profile.md', '   \n');
  write(dir, 'coding-standards.md', '### No comment\ntext\n');
  write(dir, 'api-contracts.md', `${kb({ confidence: 'huge' })}\n### Bad conf\n`);
  write(dir, 'database-schema.md', '<!-- kb: category=x -->\n### Partial\n');
  const m = readManifest(root, 'ws__repo');
  m.modules = [{ name: 'a', paths: ['a'], doc: 'modules/a/context.md', status: 'fresh' }];
  writeManifest(root, 'ws__repo', m);
  const { ok, problems } = lintRepoContext(root, 'ws__repo');
  const j = problems.join('\n');
  assert.equal(ok, false);
  assert.match(j, /repository-profile\.md: empty doc/);
  assert.match(j, /coding-standards\.md.*missing kb metadata comment/);
  assert.match(j, /bad confidence huge/);
  assert.match(j, /missing field scope/);
  assert.match(j, /module a: doc missing/);
});

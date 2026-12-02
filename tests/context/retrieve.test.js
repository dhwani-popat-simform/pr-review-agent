import test from 'node:test';
import assert from 'node:assert/strict';
import { tmp, write, kb } from './helpers.js';
import { initRepo, repoDir, readManifest, writeManifest } from '../../src/context/store.js';
import { retrieveContext, FileRetriever } from '../../src/context/retrieve.js';
import { recordFeedback } from '../../src/context/history.js';

function seed(root, id, tag) {
  initRepo({ root, repoId: id, commit: 'c1' });
  const dir = repoDir(root, id);
  write(dir, 'repository-profile.md', `${kb()}\n### Profile ${tag}\nprofile-${tag}\n`);
  write(dir, 'coding-standards.md', `${kb()}\n### Std ${tag}\nstandards-${tag}\n`);
  for (const n of ['auth', 'billing', 'other']) write(dir, `modules/${n}/context.md`, `${kb({ commit: 'c1' })}\n### ${n} ${tag}\nbody-${n}-${tag}\n`);
  write(dir, 'database-schema.md', `${kb()}\n### Schema ${tag}\nschema-${tag}\n`);
  const m = readManifest(root, id);
  m.modules = [
    { name: 'auth', paths: ['src/auth'], doc: 'modules/auth/context.md', commit: 'c1', status: 'fresh' },
    { name: 'billing', paths: ['src/billing'], doc: 'modules/billing/context.md', commit: 'c1', status: 'fresh' },
    { name: 'other', paths: ['src/other'], doc: 'modules/other/context.md', commit: 'c1', status: 'fresh' },
  ];
  m.moduleDeps = { billing: ['auth'] };
  writeManifest(root, id, m);
}

test('returns only affected modules + 1-hop deps; never whole bank', () => {
  const root = tmp(); seed(root, 'ws__a', 'A');
  const r = retrieveContext({ root, repoId: 'ws__a', changedFiles: ['src/billing/x.js'] });
  assert.deepEqual(r.modules, ['billing', 'auth']);
  assert.ok(r.markdown.includes('body-billing-A') && r.markdown.includes('profile-A') && r.markdown.includes('standards-A'));
  assert.ok(!r.markdown.includes('body-other') && !r.markdown.includes('schema-A'));
  assert.equal(r.truncated, false);
  const r2 = retrieveContext({ root, repoId: 'ws__a', changedFiles: ['db/migrations/001.sql'] });
  assert.ok(r2.markdown.includes('schema-A'));
  assert.deepEqual(r2.modules, []);
});

test('repo isolation: A never returns B content', () => {
  const root = tmp(); seed(root, 'ws__a', 'AAA'); seed(root, 'ws__b', 'BBB');
  const r = retrieveContext({ root, repoId: 'ws__a', changedFiles: ['src/auth/a.js', 'src/billing/b.js', 'x.sql'] });
  assert.ok(r.markdown.includes('AAA') && !r.markdown.includes('BBB'));
  assert.ok(r.sources.every((s) => !s.includes('..')));
  assert.throws(() => retrieveContext({ root, repoId: '../ws__b', changedFiles: [] }));
  // malicious manifest doc path cannot escape
  const m = readManifest(root, 'ws__a'); m.modules[0].doc = '../ws__b/modules/auth/context.md'; writeManifest(root, 'ws__a', m);
  const r2 = retrieveContext({ root, repoId: 'ws__a', changedFiles: ['src/auth/a.js'] });
  assert.ok(!r2.markdown.includes('BBB'));
  assert.ok(r2.conflicts.some((c) => /doc missing/.test(c)));
});

test('strict budget with truncation flag', () => {
  const root = tmp(); seed(root, 'ws__a', 'A');
  write(repoDir(root, 'ws__a'), 'modules/billing/context.md', `${kb()}\n### big\n${'x'.repeat(5000)}\n`);
  for (const budget of [50, 300, 1000, 2500, 12000]) {
    const r = retrieveContext({ root, repoId: 'ws__a', changedFiles: ['src/billing/a.js'], budgetChars: budget });
    assert.ok(r.markdown.length <= budget, `budget ${budget} got ${r.markdown.length}`);
    if (budget <= 2500) assert.equal(r.truncated, true);
  }
  const big = retrieveContext({ root, repoId: 'ws__a', changedFiles: ['src/billing/a.js'], budgetChars: 12000 });
  assert.equal(big.truncated, false);
});

test('flags stale, conflicts, labels inferred-low only', () => {
  const root = tmp(); seed(root, 'ws__a', 'A');
  const dir = repoDir(root, 'ws__a');
  write(dir, 'modules/auth/context.md', `${kb({ commit: 'zzz', status: 'inferred', confidence: 'low' })}\n### Guess\ng\n\n${kb({ status: 'inferred', confidence: 'high', commit: 'zzz' })}\n### Sure-ish\ns\n\n${kb({ commit: 'zzz' })}\n### Known\nk\n`);
  const m = readManifest(root, 'ws__a'); m.modules[0].status = 'stale'; writeManifest(root, 'ws__a', m);
  const r = new FileRetriever().retrieve({ root, repoId: 'ws__a', changedFiles: ['src/auth/a.js'], headCommit: 'c2' });
  assert.deepEqual(r.stale, ['auth']);
  assert.ok(r.conflicts.some((c) => /doc commit zzz != manifest commit c1/.test(c)));
  assert.ok(r.markdown.includes('### [INFERRED] Guess'));
  assert.ok(r.markdown.includes('### Sure-ish') && r.markdown.includes('### Known'));
  assert.ok(r.markdown.includes('STALE'));
});

test('includes relevant rejected false-positive patterns (max 10)', () => {
  const root = tmp(); seed(root, 'ws__a', 'A');
  for (let i = 0; i < 12; i++) recordFeedback(root, 'ws__a', { fingerprint: `f${i}`, verdict: 'rejected', reason: `reason${i}`, source: 'h', file: 'src/auth/a.js', title: `t${i}` });
  recordFeedback(root, 'ws__a', { fingerprint: 'zz', verdict: 'rejected', reason: 'unrelated', source: 'h', file: 'lib/q.js' });
  const r = retrieveContext({ root, repoId: 'ws__a', changedFiles: ['src/auth/a.js'] });
  assert.equal((r.markdown.match(/- src\/auth\/a\.js/g) ?? []).length, 10);
  assert.ok(!r.markdown.includes('unrelated'));
});

test('missing manifest yields conflict, no throw', () => {
  const root = tmp();
  const r = retrieveContext({ root, repoId: 'ws__none', changedFiles: ['a.js'] });
  assert.ok(r.conflicts[0].includes('manifest missing'));
});

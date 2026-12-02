import test from 'node:test';
import assert from 'node:assert/strict';
import { tmp, write, git } from './helpers.js';
import { scanRepo } from '../../src/context/scaffold.js';

test('scanRepo deterministic facts', () => {
  const r = tmp('repo-'); git(r, 'init', '-q');
  write(r, 'package.json', JSON.stringify({ dependencies: { express: '4' } }));
  write(r, 'README.md', '# hi'); write(r, 'docs/arch.md', 'x');
  write(r, 'src/auth/login.js', '1'); write(r, 'src/billing/a.ts', '1'); write(r, 'src/billing/b.ts', '1');
  write(r, 'tests/a.test.js', '1'); write(r, 'node_modules/x/i.js', '1'); write(r, 'dist/o.js', '1');
  git(r, 'add', '-A'); git(r, 'commit', '-qm', 'i');
  const s = scanRepo(r);
  assert.deepEqual(s.frameworks, ['express']);
  assert.ok(s.languages.includes('javascript') && s.languages.includes('typescript'));
  assert.deepEqual(s.manifestsFound, ['package.json']);
  assert.deepEqual(s.candidateModules.map((m) => m.name).sort(), ['docs', 'src-auth', 'src-billing']);
  assert.equal(s.candidateModules.find((m) => m.name === 'src-billing').fileCount, 2);
  assert.ok(!s.topLevelDirs.includes('node_modules') && !s.topLevelDirs.includes('dist'));
  assert.deepEqual(s.testDirs, ['tests']);
  assert.deepEqual(s.docsFound, ['README.md', 'docs/arch.md']);
  assert.match(s.commit, /^[0-9a-f]{40}$/);
  assert.equal(scanRepo(tmp('plain-')).commit, null);
});

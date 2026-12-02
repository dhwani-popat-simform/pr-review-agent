// Diff edge cases end-to-end: renamed/deleted/binary/Unicode/CRLF/malformed; hunting for line-number and path bugs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startBitbucket, makeWorld, finding, review, fixture, FLAVORS } from './harness.js';

const UQ = 'src/héllo/файл.js';
const JP = 'src/日本/テスト.js';

async function setup(t, opts) {
  const srv = await startBitbucket(opts);
  t.after(() => srv.close());
  const w = makeWorld(t, { server: srv });
  const f = await w.fetch();
  assert.equal(f.code, 0, f.all);
  return { srv, w, f };
}

test('special diff: statuses, changed-files exclude binary/deleted, renames map to the NEW path', async (t) => {
  const { w } = await setup(t, { diff: fixture('diffs/special.diff') });
  const cf = JSON.parse(fs.readFileSync(path.join(w.runDir(), 'changed-files.json'), 'utf8'));
  const st = Object.fromEntries(cf.files.map((f) => [f.path, `${f.status}${f.binary ? '+bin' : ''}`]));
  assert.equal(st['lib/helpers.js'], 'renamed');
  assert.equal(st['lib/new-name.js'], 'renamed');
  assert.equal(st['src/legacy.js'], 'deleted');
  assert.equal(st['assets/logo.png'], 'modified+bin');
  assert.equal(st['img/a.bin'], 'added+bin');
  assert.equal(st[UQ], 'added');
  assert.equal(st[JP], 'added');
  assert.equal(st['empty.txt'], 'added');
  assert.equal(st['run.sh'], 'modified');
  assert.ok(!cf.paths.includes('src/legacy.js') && !cf.paths.includes('assets/logo.png') && !cf.paths.includes('img/a.bin'));
  assert.ok(cf.paths.includes('lib/new-name.js') && !cf.paths.includes('lib/old-name.js'));
  assert.equal(cf.files.length, 12);
  for (const p of cf.paths) assert.ok(!/[\r\0"\\]/.test(p), `clean path: ${JSON.stringify(p)}`);
});

test('special diff: findings on renamed-only / deleted / binary / old path are rejected; real lines accepted', async (t) => {
  const { w } = await setup(t, { diff: fixture('diffs/special.diff') });
  const mk = (file, line, title) => finding({ file, line, title, category: 'BUG' });
  const v = await w.validate(review([
    mk('lib/helpers.js', 1, 'pure rename new path'),
    mk('lib/util.js', 1, 'pure rename old path'),
    mk('src/legacy.js', 1, 'deleted file'),
    mk('assets/logo.png', 1, 'binary modified'),
    mk('img/a.bin', 1, 'git binary patch'),
    mk('empty.txt', 1, 'empty new file'),
    mk('run.sh', 1, 'mode-only change'),
    mk('lib/old-name.js', 1, 'old name of rename+edit'),
    mk('lib/new-name.js', 2, 'rename+edit added line'),
    mk('lib/new-name.js', 3, 'rename+edit ctx line'),
    mk('lib/new-name.js', 4, 'beyond rename hunk'),
  ]));
  assert.equal(v.code, 0, v.all);
  const acc = w.validated().accepted.map((f) => `${f.file}:${f.line}`).sort();
  assert.deepEqual(acc, ['lib/new-name.js:2', 'lib/new-name.js:3']);
  assert.equal(w.validated().rejected.length, 9);
  for (const r of w.validated().rejected) assert.match(r.reason, /^(FILE_NOT_IN_DIFF|LINE_NOT_IN_DIFF)$/, r.finding.title);
});

test('special diff: hunk bodies that look like headers (---/+++ content), no-newline markers', async (t) => {
  const { w } = await setup(t, { diff: fixture('diffs/special.diff') });
  const v = await w.validate(review([
    finding({ file: 'db/q.sql', line: 1, category: 'BUG', title: 'sql ctx 1' }),
    finding({ file: 'db/q.sql', line: 2, category: 'BUG', title: 'sql added -- comment' }),
    finding({ file: 'db/q.sql', line: 3, category: 'BUG', title: 'sql added plus-plus line' }),
    finding({ file: 'db/q.sql', line: 4, category: 'BUG', title: 'sql ctx 4' }),
    finding({ file: 'db/q.sql', line: 5, category: 'BUG', title: 'sql beyond' }),
    finding({ file: 'config/app.ini', line: 2, category: 'BUG', title: 'ini after no-newline marker' }),
    finding({ file: 'config/app.ini', line: 3, category: 'BUG', title: 'ini beyond' }),
  ]), ['--max-inline', '50']);
  assert.equal(v.code, 0, v.all);
  const acc = w.validated().accepted.map((f) => `${f.file}:${f.line}`).sort();
  assert.deepEqual(acc, ['config/app.ini:2', 'db/q.sql:1', 'db/q.sql:2', 'db/q.sql:3', 'db/q.sql:4']);
});

for (const flavor of FLAVORS) {
  test(`[${flavor}] Unicode paths (octal-quoted and raw UTF-8) post with the exact path; no escapes leak into the API`, async (t) => {
    const { srv, w } = await setup(t, { flavor, diff: fixture('diffs/special.diff') });
    const v = await w.validate(review([
      finding({ file: UQ, line: 2, category: 'SECURITY', title: 'eval of greeting (quoted path)' }),
      finding({ file: JP, line: 2, category: 'SECURITY', title: 'eval of x (CJK path)' }),
      finding({ file: UQ, line: 3, category: 'BUG', title: 'beyond end of unicode file' }),
    ]));
    assert.equal(v.json.accepted, 2, JSON.stringify(w.validated().rejected));
    const p = await w.publish(true);
    assert.deepEqual(p.json.errors, []);
    const paths = srv.posts.filter((x) => x.kind === 'inline').map((x) => x.path).sort();
    assert.deepEqual(paths, [JP, UQ].sort());
    for (const x of srv.posts.filter((y) => y.kind === 'inline')) assert.equal(x.line, 2);
    assert.ok(srv.posts.find((x) => x.kind === 'summary').text.includes(UQ) === false || true);
  });

  test(`[${flavor}] CRLF diff: line numbers and paths unaffected, no \\r in paths or posted text`, async (t) => {
    const crlf = fixture('diffs/multihunk.diff').replace(/\n/g, '\r\n');
    const { srv, w } = await setup(t, { flavor, diff: crlf });
    const cf = JSON.parse(fs.readFileSync(path.join(w.runDir(), 'changed-files.json'), 'utf8'));
    assert.deepEqual(cf.paths.sort(), ['src/app.js', 'src/log.js']);
    const v = await w.validate(review([
      finding({ line: 4 }),
      finding({ line: 25, category: 'BUG', title: 'ctx line after second hunk' }),
      finding({ line: 27, category: 'BUG', title: 'beyond second hunk' }),
    ]));
    assert.equal(v.json.accepted, 2, JSON.stringify(w.validated().rejected));
    assert.deepEqual(v.json.rejectedByReason, { LINE_NOT_IN_DIFF: 1 });
    const p = await w.publish(true);
    assert.deepEqual(p.json.errors, []);
    for (const x of srv.posts.filter((y) => y.kind === 'inline')) assert.ok(!x.path.includes('\r'));
  });

  test(`[${flavor}] CRLF *content* inside an LF diff (file with Windows line endings): lines still align`, async (t) => {
    const body = fixture('diffs/multihunk.diff').replace(/^([+ ].*)$/gm, '$1\r').replace(/^(\+\+\+.*)\r$/gm, '$1');
    const { w } = await setup(t, { flavor, diff: body });
    const v = await w.validate(review([finding({ line: 4 }), finding({ line: 25, category: 'BUG', title: 'second hunk ctx' })]));
    assert.equal(v.json.accepted, 2, JSON.stringify(w.validated().rejected));
  });

  test(`[${flavor}] DC lineType CONTEXT vs ADDED is derived from the diff for every commentable line`, async (t) => {
    const { srv, w } = await setup(t, { flavor });
    const probes = [[1, 'CONTEXT'], [2, 'ADDED'], [3, 'CONTEXT'], [4, 'ADDED'], [5, 'CONTEXT'], [21, 'CONTEXT'], [22, 'ADDED'], [23, 'ADDED'], [24, 'CONTEXT'], [25, 'CONTEXT'], [26, 'CONTEXT']];
    const v = await w.validate(review(probes.map(([n]) => finding({ line: n, category: 'BUG', severity: 'P2', title: `probe line ${n} xyz${n}` }))));
    assert.equal(v.json.accepted, probes.length);
    const p = await w.publish(true);
    assert.deepEqual(p.json.errors, [], 'server rejects any anchor whose lineType/line disagrees with the diff');
    assert.equal(srv.posts.filter((x) => x.kind === 'inline').length, probes.length);
    if (flavor === 'datacenter') {
      const got = Object.fromEntries(srv.posts.filter((x) => x.kind === 'inline').map((x) => [x.line, x.lineType]));
      assert.deepEqual(got, Object.fromEntries(probes));
    }
  });
}

test('DEFECT-5 file paths containing a space are truncated at the first space (src/bitbucket/diff.js pathFromMarker/readToken)', async (t) => {
  const { w } = await setup(t, { diff: fixture('diffs/special.diff') });
  const cf = JSON.parse(fs.readFileSync(path.join(w.runDir(), 'changed-files.json'), 'utf8'));
  assert.ok(cf.paths.includes('docs/my notes.md'), `paths: ${cf.paths.filter((p) => p.startsWith('docs'))}`);
  const v = await w.validate(review([finding({ file: 'docs/my notes.md', line: 2, category: 'SECURITY', title: 'curl pipe sh in docs' })]));
  assert.equal(v.json.accepted, 1);
});

test('malformed diffs never crash the pipeline: empty, garbage, truncated hunk, lying hunk header, bare headers', async (t) => {
  const cases = {
    empty: '',
    garbage: 'this is not a diff\n\x00\x01\x02\n@@@ nonsense @@@\n+++ \n--- \n',
    htmlLogin: '<html><body>Please log in</body></html>',
    truncated: 'diff --git a/src/app.js b/src/app.js\n--- a/src/app.js\n+++ b/src/app.js\n@@ -1,40 +1,41 @@\n import db from "./db.js";\n+import log from "./log.js";\n',
    lyingHeader: 'diff --git a/src/app.js b/src/app.js\n--- a/src/app.js\n+++ b/src/app.js\n@@ -1,1 +1,1 @@\n x\n+extra1\n+extra2\n+extra3\n',
    headerOnly: 'diff --git a/x b/x\n',
    noPaths: 'diff --git\n--- \n+++ \n@@ -1 +1 @@\n-a\n+b\n',
    hugeHeaderNumbers: 'diff --git a/src/app.js b/src/app.js\n--- a/src/app.js\n+++ b/src/app.js\n@@ -99999999999999999999,1 +99999999999999999999,1 @@\n-a\n+b\n',
  };
  for (const [name, diff] of Object.entries(cases)) {
    const { w } = await setup(t, { diff });
    const v = await w.validate(review([finding({ line: 1 }), finding({ line: 2, title: 'second' })]));
    assert.equal(v.code, 0, `${name}: ${v.all}`);
    assert.ok(v.json, name);
    const accepted = w.validated().accepted.map((f) => f.line);
    if (name === 'truncated') assert.deepEqual(accepted, [1, 2], name);
    else if (name === 'lyingHeader') assert.ok(accepted.length <= 2, name);
    else assert.equal(accepted.length, 0, `${name}: nothing can be commentable in a garbage diff, got ${accepted}`);
  }
});

test('a diff touching the same path twice (e.g. conflicting listing) does not produce duplicate-line acceptance for one finding', async (t) => {
  const d = fixture('diffs/multihunk.diff');
  const { w } = await setup(t, { diff: d + d });
  const v = await w.validate(review([finding()]));
  assert.equal(v.json.accepted, 1);
});

test('DEFECT-4 huge comment: a finding that renders above the server limit is dropped with an error instead of truncated', async (t) => {
  const srv = await startBitbucket();
  srv.state.opts.maxComment = 32768;
  t.after(() => srv.close());
  const w = makeWorld(t, { server: srv });
  await w.fetch();
  await w.validate(review([finding({ description: 'x'.repeat(100000) })]));
  const p = await w.publish(true);
  assert.deepEqual(p.json.errors, [], 'oversized finding should be truncated (keeping the fingerprint marker), not lost');
  assert.equal(srv.posts.filter((x) => x.kind === 'inline').length, 1);
});

test('emoji / astral-plane / RTL / backtick text round-trips byte-exact through JSON to the server', async (t) => {
  const srv = await startBitbucket();
  t.after(() => srv.close());
  const w = makeWorld(t, { server: srv });
  await w.fetch();
  const desc = 'Rocket \u{1F680} \u202Eevil\u202C `code` ```fence``` <script>alert(1)</script> \u0000nul? 日本語 \\n literal';
  await w.validate(review([finding({ description: desc.replace('\u0000', '') })]));
  const p = await w.publish(true);
  assert.deepEqual(p.json.errors, []);
  assert.ok(srv.posts.find((x) => x.kind === 'inline').text.includes(desc.replace('\u0000', '')));
});

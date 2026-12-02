// Findings validation through the real CLI + real client: wrong file/line, stale commit, duplicates, over-limit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startBitbucket, makeWorld, finding, review, oracleLines, fixture, HEAD } from './harness.js';

async function setup(t, opts = {}) {
  const srv = await startBitbucket(opts);
  t.after(() => srv.close());
  const w = makeWorld(t, { server: srv });
  const f = await w.fetch();
  assert.equal(f.code, 0, f.all);
  return { srv, w };
}
const reasons = (w) => w.validated().rejected.map((r) => [r.finding?.title ?? null, r.reason]);

test('wrong file / line outside hunks / schema violations are rejected with the exact contract reasons', async (t) => {
  const { w } = await setup(t);
  const bad = [
    finding({ file: 'src/nope.js', title: 'ghost file' }),
    finding({ file: '../../etc/passwd', title: 'traversal' }),
    finding({ file: './src/app.js', title: 'dot-slash path' }),
    finding({ file: 'a/src/app.js', title: 'git a/ prefix' }),
    finding({ file: 'SRC/APP.JS', title: 'wrong case' }),
    finding({ line: 10, title: 'between hunks' }),
    finding({ line: 999, title: 'far beyond' }),
    finding({ line: 0, title: 'line zero' }),
    finding({ line: -3, title: 'negative' }),
    finding({ line: 4.5, title: 'fractional' }),
    finding({ line: '4', title: 'string line' }),
    finding({ line: null, title: 'null line' }),
    finding({ severity: 'P9', title: 'bad severity' }),
    finding({ severity: 'p1', title: 'lowercase severity' }),
    finding({ category: 'STYLE', title: 'bad category' }),
    finding({ title: '   ' }),
    finding({ description: '' }),
    finding({ suggestion: undefined, title: 'no suggestion' }),
    finding({ confidence: 'certain', title: 'bad confidence' }),
    null, 'a string', 42, [],
  ];
  const v = await w.validate(review(bad));
  assert.equal(v.code, 0, v.all);
  assert.equal(v.json.accepted, 0, JSON.stringify(w.validated().accepted));
  const rej = Object.fromEntries(reasons(w).filter(([t]) => t));
  assert.equal(rej['ghost file'], 'FILE_NOT_IN_DIFF');
  assert.equal(rej.traversal, 'FILE_NOT_IN_DIFF');
  assert.equal(rej['dot-slash path'], 'FILE_NOT_IN_DIFF');
  assert.equal(rej['git a/ prefix'], 'FILE_NOT_IN_DIFF');
  assert.equal(rej['wrong case'], 'FILE_NOT_IN_DIFF');
  assert.equal(rej['between hunks'], 'LINE_NOT_IN_DIFF');
  assert.equal(rej['far beyond'], 'LINE_NOT_IN_DIFF');
  for (const k of ['line zero', 'negative', 'fractional', 'string line', 'null line', 'bad severity', 'lowercase severity', 'bad category', 'no suggestion', 'bad confidence']) assert.equal(rej[k], 'SCHEMA', k);
  assert.equal(w.validated().rejected.length, bad.length);
  assert.ok(w.validated().rejected.filter((r) => !r.finding || typeof r.finding !== 'object' || Array.isArray(r.finding) || !r.finding.title?.trim() || r.finding.description === '').every((r) => r.reason === 'SCHEMA'));
});

test('stale commit: a review whose commit_hash differs from PR head rejects everything as STALE_COMMIT (incl. abbreviated hash)', async (t) => {
  const { w } = await setup(t);
  for (const h of ['f'.repeat(40), HEAD.slice(0, 7), HEAD.toUpperCase()]) {
    const v = await w.validate(review([finding(), finding({ line: 25, title: 'x', category: 'BUG' })], { commit_hash: h }));
    assert.equal(v.code, 0, v.all);
    assert.deepEqual(v.json.rejectedByReason, { STALE_COMMIT: 2 }, h);
    assert.equal(v.json.accepted, 0);
  }
});

test('review JSON shape errors: exit 3 with message; nothing written', async (t) => {
  const { w, srv } = await setup(t);
  for (const body of ['{oops', '[]', '"x"', 'null', JSON.stringify({ commit_hash: HEAD }), JSON.stringify({ findings: [] }), JSON.stringify({ commit_hash: '  ', findings: [] }), JSON.stringify({ commit_hash: HEAD, findings: {} })]) {
    const v = await w.validate(body);
    assert.equal(v.code, 3, `${body} -> ${v.all}`);
    assert.ok(v.json.error);
  }
  assert.equal(srv.nonGet.length, 0);
});

test('duplicates: exact + reworded in one batch (DUPLICATE_BATCH); same text different line is allowed', async (t) => {
  const { w } = await setup(t);
  const v = await w.validate(review([
    finding({ title: 'SQL built from user input' }),
    finding({ title: 'SQL built from user input' }),
    finding({ title: 'SQL built from user input again!' }),
    finding({ line: 25, title: 'SQL built from user input', category: 'SECURITY' }), // other line/other content -> distinct
  ]));
  assert.equal(v.json.accepted, 2, JSON.stringify(v.json));
  assert.deepEqual(v.json.rejectedByReason, { DUPLICATE_BATCH: 2 });
});

test('duplicates vs existing PR comments: similar title at same line rejected; deleted comment and other-line comment ignored', async (t) => {
  const srv = await startBitbucket({
    comments: [
      { text: '**[P1] SECURITY: SQL built from user input**\nsomeone already said it', path: 'src/app.js', line: 4, author: 'carol' },
      { text: 'Race condition in audit', path: 'src/app.js', line: 23, deleted: true },
      { text: 'Unused return value from save', path: 'src/app.js', line: 5 },
    ],
  });
  t.after(() => srv.close());
  const w = makeWorld(t, { server: srv });
  await w.fetch();
  const v = await w.validate(review([
    finding({ line: 4 }),
    finding({ line: 23, title: 'Race condition in audit', category: 'RELIABILITY', severity: 'P2' }),
    finding({ line: 25, title: 'Unused return value from save', category: 'BUG', severity: 'P2' }),
  ]));
  assert.equal(v.json.accepted, 2, JSON.stringify(v.json));
  assert.deepEqual(v.json.rejectedByReason, { DUPLICATE_EXISTING: 1 });
});

test('duplicates vs history: fingerprint in rejected-findings.jsonl -> DUPLICATE_HISTORY; other repo history does not apply', async (t) => {
  const { w } = await setup(t);
  const f1 = finding();
  const v1 = await w.validate(review([f1]));
  const fp = w.validated().accepted[0].fingerprint;
  assert.match(fp, /^[0-9a-f]{16}$/);
  assert.equal(v1.json.accepted, 1);
  const hist = path.join(w.repoBank(), 'review-history');
  fs.mkdirSync(hist, { recursive: true });
  fs.writeFileSync(path.join(hist, 'rejected-findings.jsonl'), JSON.stringify({ fingerprint: fp, verdict: 'rejected', reason: 'false positive', file: 'src/app.js' }) + '\n');
  const v2 = await w.validate(review([f1]));
  assert.deepEqual(v2.json.rejectedByReason, { DUPLICATE_HISTORY: 1 });
  // a posted-history record only matches the same PR
  fs.writeFileSync(path.join(hist, 'rejected-findings.jsonl'), '');
  fs.writeFileSync(path.join(hist, 'findings.jsonl'), JSON.stringify({ prId: 999, fingerprint: fp, status: 'posted' }) + '\n');
  assert.equal((await w.validate(review([f1]))).json.accepted, 1, 'posted on a different PR must not suppress');
  fs.writeFileSync(path.join(hist, 'findings.jsonl'), JSON.stringify({ prId: 7, fingerprint: fp, status: 'posted' }) + '\n');
  assert.deepEqual((await w.validate(review([f1]))).json.rejectedByReason, { DUPLICATE_HISTORY: 1 });
  // dry-run records must NOT suppress later real posting
  fs.writeFileSync(path.join(hist, 'findings.jsonl'), JSON.stringify({ prId: 7, fingerprint: fp, status: 'dry-run' }) + '\n');
  assert.equal((await w.validate(review([f1]))).json.accepted, 1, 'a dry-run must not count as posted');
  // torn/garbage lines in history are tolerated
  fs.writeFileSync(path.join(hist, 'findings.jsonl'), '{"prId":7,"finger\n\nnot json\n');
  assert.equal((await w.validate(review([f1]))).code, 0);
});

test('over-limit: default cap 25 keeps highest severity first; --max-inline respected; posting matches the cap', async (t) => {
  const lines = Array.from({ length: 40 }, (_, i) => `+const v${i} = compute(${i});`);
  const diff = `diff --git a/src/big.js b/src/big.js\nnew file mode 100644\nindex 0000000..1111111\n--- /dev/null\n+++ b/src/big.js\n@@ -0,0 +1,40 @@\n${lines.join('\n')}\n`;
  const { srv, w } = await setup(t, { diff });
  const sev = ['P3', 'P2', 'P1', 'P0'];
  const many = Array.from({ length: 40 }, (_, i) => finding({
    file: 'src/big.js', line: i + 1, severity: sev[i % 4], category: 'BUG', title: `Issue number ${i} in handler${i}`,
  }));
  const v = await w.validate(review(many));
  assert.equal(v.json.accepted, 25);
  assert.deepEqual(v.json.rejectedByReason, { OVER_LIMIT: 15 });
  const acc = w.validated().accepted;
  // all 10 P0 + all 10 P1 + 5 of the P2
  assert.equal(acc.filter((f) => f.severity === 'P0').length, 10);
  assert.equal(acc.filter((f) => f.severity === 'P1').length, 10);
  assert.equal(acc.filter((f) => f.severity === 'P2').length, 5);
  assert.equal(acc.filter((f) => f.severity === 'P3').length, 0);
  const small = await w.validate(review(many), ['--max-inline', '3']);
  assert.equal(small.json.accepted, 3);
  assert.deepEqual(w.validated().accepted.map((f) => f.severity), ['P0', 'P0', 'P0']);
  const p = await w.publish(true);
  assert.equal(p.code, 0, p.all);
  assert.equal(srv.posts.filter((x) => x.kind === 'inline').length, 3);
  assert.equal(srv.posts.filter((x) => x.kind === 'summary').length, 1);
  assert.match(srv.posts.find((x) => x.kind === 'summary').text, /OVER_LIMIT=37/);
});

test('every commentable line (and only those) is accepted: no off-by-one across hunks, new files, ctx lines', async (t) => {
  const { w } = await setup(t);
  const oracle = oracleLines(fixture('diffs/multihunk.diff'));
  const all = [];
  for (const file of ['src/app.js', 'src/log.js']) {
    for (let n = 1; n <= 40; n++) all.push(finding({ file, line: n, category: 'BUG', title: `probe ${file} line ${n} ${'abcdefghij'[n % 10]}${n}` }));
  }
  const v = await w.validate(review(all), ['--max-inline', '500']);
  assert.equal(v.code, 0, v.all);
  const got = new Set(w.validated().accepted.map((f) => `${f.file}:${f.line}`));
  const want = new Set();
  for (const [file, m] of oracle) for (const n of m.keys()) if (n <= 40) want.add(`${file}:${n}`);
  assert.deepEqual([...got].sort(), [...want].sort());
  // hand-computed ground truth (guards the oracle itself)
  assert.deepEqual([...oracle.get('src/app.js').keys()], [1, 2, 3, 4, 5, 21, 22, 23, 24, 25, 26]);
  assert.deepEqual([...oracle.get('src/log.js').keys()], [1, 2, 3]);
});

test('fingerprint is line independent but content dependent; and repo dependent', async (t) => {
  const { w } = await setup(t);
  await w.validate(review([finding({ line: 4 })]));
  const fpA = w.validated().accepted[0].fingerprint;
  // same title at a different line with different content -> different fingerprint
  await w.validate(review([finding({ line: 25 })]));
  assert.notEqual(w.validated().accepted[0].fingerprint, fpA);
  const srv2 = await startBitbucket({ repo: 'Other' });
  t.after(() => srv2.close());
  const w2 = makeWorld(t, { server: srv2 });
  await w2.fetch();
  await w2.validate(review([finding({ line: 4 })]));
  assert.notEqual(w2.validated().accepted[0].fingerprint, fpA, 'same finding in another repo must fingerprint differently');
});

test('DEFECT-3 findings for a different PR (pr_id mismatch) are validated and postable onto this PR', async (t) => {
  const { w } = await setup(t);
  const v = await w.validate(review([finding()], { pr_id: 999 }));
  assert.ok(v.code !== 0 || v.json.accepted === 0, `pr_id 999 findings accepted for PR 7 (exit ${v.code}, accepted ${v.json?.accepted})`);
});

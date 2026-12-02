import test from 'node:test';
import assert from 'node:assert/strict';
import { validateFindings } from '../../src/review/validate.js';
import { fingerprint } from '../../src/review/schema.js';
import { finding, base } from './helpers.js';

const reasons = (r) => r.rejected.map((x) => x.reason);

test('accepts valid finding with fingerprint', () => {
  const r = validateFindings(base([finding()]));
  assert.equal(r.accepted.length, 1);
  assert.equal(r.accepted[0].fingerprint, fingerprint(finding(), { repoId: 'ws__repo', lineText: 'db.query(x + y)' }));
});
test('stale commit', () => {
  const r = validateFindings(base([finding()], { headCommit: 'zzz' }));
  assert.deepEqual(reasons(r), ['STALE_COMMIT']);
});
test('wrong file / line not in diff (deleted line, out of range)', () => {
  const r = validateFindings(base([finding({ file: 'nope.js' }), finding({ line: 50 }), finding({ line: 5 })]));
  assert.deepEqual(reasons(r), ['FILE_NOT_IN_DIFF', 'LINE_NOT_IN_DIFF', 'LINE_NOT_IN_DIFF']);
});
test('ctx lines are commentable', () => {
  assert.equal(validateFindings(base([finding({ line: 4, title: 'ctx issue' })])).accepted.length, 1);
});
test('schema isolation: bad finding does not discard others', () => {
  const r = validateFindings(base([finding({ description: '' }), finding({ impact: undefined }), finding({ suggestion: '' }), finding({ line: 3, title: 'good one' })]));
  assert.deepEqual(reasons(r), ['SCHEMA', 'SCHEMA', 'SCHEMA']);
  assert.match(r.rejected[0].detail, /description/);
  assert.equal(r.accepted.length, 1);
});
test('low confidence rejected; medium ok', () => {
  const r = validateFindings(base([finding({ confidence: 'low' }), finding({ line: 3, title: 'other', confidence: 'medium' })]));
  assert.deepEqual(reasons(r), ['LOW_CONFIDENCE']);
  assert.equal(r.accepted.length, 1);
});
test('duplicate existing by marker, even on different line', () => {
  const fp = fingerprint(finding(), { repoId: 'ws__repo', lineText: 'db.query(x + y)' });
  const r = validateFindings(base([finding()], { existingComments: [{ id: 1, text: `x\n<sub>prra:fp=${fp}</sub>`, path: 'z', line: 9, deleted: false }] }));
  assert.deepEqual(reasons(r), ['DUPLICATE_EXISTING']);
});
test('duplicate existing by same path+line+similar title; deleted ignored; other line ok', () => {
  const mk = (o) => ({ id: 1, text: '**[P1] SECURITY: SQL injection in the query**\n\nblah', path: 'src/a.js', line: 2, deleted: false, ...o });
  assert.deepEqual(reasons(validateFindings(base([finding()], { existingComments: [mk()] }))), ['DUPLICATE_EXISTING']);
  assert.equal(validateFindings(base([finding()], { existingComments: [mk({ deleted: true })] })).accepted.length, 1);
  assert.equal(validateFindings(base([finding()], { existingComments: [mk({ line: 3 })] })).accepted.length, 1);
  assert.equal(validateFindings(base([finding()], { existingComments: [mk({ text: 'unrelated nit about naming' })] })).accepted.length, 1);
});
test('duplicate history (Set, array, readHistory shape)', () => {
  const fp = fingerprint(finding(), { repoId: 'ws__repo', lineText: 'db.query(x + y)' });
  for (const h of [new Set([fp]), [fp], { findings: [{ fingerprint: fp }], rejected: [] }, { rejected: [{ fingerprint: fp }] }]) {
    assert.deepEqual(reasons(validateFindings(base([finding()], { history: h }))), ['DUPLICATE_HISTORY']);
  }
});
test('duplicate within batch (same fp and similar title same line)', () => {
  const r = validateFindings(base([finding(), finding({ line: 2 }), finding({ title: 'SQL injection in the query', category: 'BUG' })]));
  assert.equal(r.accepted.length, 1);
  assert.deepEqual(reasons(r), ['DUPLICATE_BATCH', 'DUPLICATE_BATCH']);
});
test('over limit keeps highest severity', () => {
  const fs = [
    finding({ line: 1, severity: 'P3', title: 'aaa one' }),
    finding({ line: 2, severity: 'P0', title: 'bbb two' }),
    finding({ line: 3, severity: 'P2', title: 'ccc three' }),
    finding({ line: 4, severity: 'P1', title: 'ddd four' }),
  ];
  const r = validateFindings(base(fs, { maxInline: 2 }));
  assert.deepEqual(r.accepted.map((f) => f.severity), ['P0', 'P1']);
  assert.deepEqual(r.rejected.map((x) => x.finding.severity).sort(), ['P2', 'P3']);
  assert.ok(r.rejected.every((x) => x.reason === 'OVER_LIMIT'));
});
test('malformed review', () => {
  assert.deepEqual(reasons(validateFindings({ review: {}, parsedDiff: { files: [] }, headCommit: 'a', repoId: 'r' })), ['SCHEMA']);
});

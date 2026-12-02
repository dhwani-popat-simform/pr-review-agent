import test from 'node:test';
import assert from 'node:assert/strict';
import { publishReview } from '../../src/review/publish.js';
import { formatInlineComment, formatSummary } from '../../src/review/format.js';
import { finding, review } from './helpers.js';

const acc = (o) => ({ ...finding(o), fingerprint: `fp${o?.line ?? 2}0000000000` });
function fakeClient({ comments = [], failLine } = {}) {
  const calls = [];
  return {
    calls,
    listComments: async () => { calls.push('list'); return comments; },
    postInlineComment: async (id, a) => { calls.push('inline'); if (a.line === failLine) throw new Error('boom'); return { id: 100 + a.line }; },
    postSummary: async () => { calls.push('summary'); return { id: 999 }; },
  };
}
const noHist = { appendFinding: async () => {} };

test('inline comment format ends with marker', () => {
  assert.match(formatInlineComment(acc()), /\n\n<sub>prra:fp=fp20000000000<\/sub>$/);
});
test('summary: counts, major concerns, marker, empty case', () => {
  const s = formatSummary({ review: review([]), accepted: [acc({ severity: 'P0', title: 'Boom' }), acc({ line: 3, severity: 'P3', title: 'Nit' })], rejected: [{ reason: 'OVER_LIMIT' }], dryRun: false });
  assert.match(s, /Total findings:\*\* 2/); assert.match(s, /\| P0 \| 1 \|/); assert.match(s, /Major concerns[\s\S]*Boom/);
  assert.match(s, /Observations[\s\S]*Nit/); assert.match(s, /prra:summary:abc/);
  assert.match(formatSummary({ review: review([]), accepted: [], rejected: [], dryRun: true }), /No issues found/);
});
test('dry run makes zero write calls', async () => {
  const c = fakeClient(); let hist = 0;
  const r = await publishReview({ client: c, prId: 7, review: review([]), accepted: [acc()], rejected: [], dryRun: true, repoId: 'r', historyDir: '/x' }, { appendFinding: async () => { hist++; } });
  assert.equal(r.dryRun, true);
  assert.ok(!c.calls.includes('inline') && !c.calls.includes('summary'));
  assert.equal(hist, 0); assert.equal(r.posted.length, 1); assert.equal(r.posted[0].commentId, undefined);
});
test('real run posts inline then summary and records history', async () => {
  const c = fakeClient(); const recs = [];
  const r = await publishReview({ client: c, prId: 7, review: review([]), accepted: [acc(), acc({ line: 3 })], rejected: [], dryRun: false, repoId: 'r', historyDir: '/x' }, { appendFinding: async (...a) => { recs.push(a); } });
  assert.deepEqual(c.calls.filter((x) => x !== 'list'), ['inline', 'inline', 'summary']);
  assert.equal(r.summaryCommentId, 999); assert.equal(r.posted[0].commentId, 102);
  assert.equal(recs.length, 2); assert.equal(recs[0][2].status, 'posted'); assert.deepEqual(r.errors, []);
});
test('skips summary when marker for same commit exists; different commit does not', async () => {
  let c = fakeClient({ comments: [{ id: 1, text: 'x <sub>prra:summary:abc</sub>', deleted: false }] });
  let r = await publishReview({ client: c, prId: 7, review: review([]), accepted: [], rejected: [], dryRun: false, repoId: 'r' }, noHist);
  assert.ok(!c.calls.includes('summary')); assert.equal(r.summarySkipped, true);
  c = fakeClient({ comments: [{ id: 1, text: 'prra:summary:old', deleted: false }] });
  r = await publishReview({ client: c, prId: 7, review: review([]), accepted: [], rejected: [], dryRun: false, repoId: 'r' }, noHist);
  assert.ok(c.calls.includes('summary'));
});
test('0 findings still posts summary', async () => {
  const c = fakeClient();
  const r = await publishReview({ client: c, prId: 7, review: review([]), accepted: [], rejected: [], dryRun: false, repoId: 'r' }, noHist);
  assert.equal(r.summaryCommentId, 999);
});
test('partial failure continues and reports errors', async () => {
  const c = fakeClient({ failLine: 2 });
  const r = await publishReview({ client: c, prId: 7, review: review([]), accepted: [acc(), acc({ line: 3 })], rejected: [], dryRun: false, repoId: 'r' }, noHist);
  assert.equal(r.posted.length, 1); assert.equal(r.errors.length, 1); assert.match(r.errors[0], /boom/);
  assert.equal(r.summaryCommentId, 999);
});

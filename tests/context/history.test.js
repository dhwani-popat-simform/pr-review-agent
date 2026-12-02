import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmp } from './helpers.js';
import { initRepo, repoDir } from '../../src/context/store.js';
import { appendFinding, recordFeedback, readHistory, postedFingerprints } from '../../src/context/history.js';

test('history append/read, malformed tolerance, posted set', () => {
  const root = tmp(); const id = 'ws__repo';
  initRepo({ root, repoId: id });
  appendFinding(root, id, { prId: 7, commit: 'c', fingerprint: 'f1', file: 'a.js', line: 1, severity: 'P1', category: 'bug', title: 't', status: 'posted' });
  appendFinding(root, id, { prId: 7, fingerprint: 'f2', status: 'dry-run' });
  appendFinding(root, id, { prId: 8, fingerprint: 'f3', status: 'posted' });
  fs.appendFileSync(path.join(repoDir(root, id), 'review-history', 'findings.jsonl'), '{"broken": \n');
  recordFeedback(root, id, { fingerprint: 'f1', verdict: 'rejected', reason: 'fp', source: 'human', file: 'a.js' });
  recordFeedback(root, id, { fingerprint: 'f3', verdict: 'accepted', reason: '', source: 'human' });
  assert.throws(() => recordFeedback(root, id, { fingerprint: 'x', verdict: 'maybe' }));
  const h = readHistory(root, id);
  assert.equal(h.findings.length, 3);
  assert.equal(h.rejected.length, 1);
  assert.equal(h.accepted.length, 1);
  assert.deepEqual([...postedFingerprints(root, id, 7)], ['f1']);
  assert.equal(readHistory(root, 'ws__other').findings.length, 0);
});

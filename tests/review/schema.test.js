import test from 'node:test';
import assert from 'node:assert/strict';
import { validateReviewOutput, fingerprint, SEVERITIES, CATEGORIES } from '../../src/review/schema.js';
import { finding, review } from './helpers.js';

test('valid output passes and trims', () => {
  const r = validateReviewOutput(review([finding({ title: '  t  ' })]));
  assert.ok(r.ok); assert.equal(r.value.findings[0].title, 't');
});
test('rejects bad severity, category, line, empty strings, unknown confidence', () => {
  for (const bad of [{ severity: 'P9' }, { category: 'STYLE' }, { line: 0 }, { line: 1.5 }, { title: ' ' }, { confidence: 'low' }]) {
    const r = validateReviewOutput(review([finding(bad)]));
    assert.equal(r.ok, false, JSON.stringify(bad));
  }
});
test('rejects non-object and missing header', () => {
  assert.equal(validateReviewOutput(null).ok, false);
  assert.equal(validateReviewOutput({ findings: [] }).ok, false);
});
test('enums exported', () => { assert.deepEqual(SEVERITIES, ['P0', 'P1', 'P2', 'P3']); assert.equal(CATEGORIES.length, 6); });
test('fingerprint is line independent, 16 hex, content sensitive', () => {
  const o = { repoId: 'r', lineText: 'foo(  x )' };
  const a = fingerprint(finding({ line: 2 }), o);
  assert.match(a, /^[0-9a-f]{16}$/);
  assert.equal(a, fingerprint(finding({ line: 99, title: 'SQL Injection in query!' }), { repoId: 'r', lineText: 'foo( x )' }));
  assert.notEqual(a, fingerprint(finding(), { repoId: 'other', lineText: 'foo(  x )' }));
  assert.notEqual(a, fingerprint(finding(), { repoId: 'r', lineText: 'bar()' }));
});

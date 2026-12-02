import { createHash } from 'node:crypto';

export const SEVERITIES = Object.freeze(['P0', 'P1', 'P2', 'P3']);
export const CATEGORIES = Object.freeze([
  'BUG', 'SECURITY', 'PERFORMANCE', 'RELIABILITY', 'ARCHITECTURE', 'TESTING',
]);
const CONFIDENCES = ['high', 'medium'];

const isStr = (v) => typeof v === 'string' && v.trim().length > 0;

/**
 * Validate a single finding. Returns {ok, errors, value} with trimmed strings.
 * opts.allowLow: accept confidence 'low' (validate.js turns it into LOW_CONFIDENCE).
 */
export function validateFinding(f, { allowLow = false } = {}) {
  const errors = [];
  if (f === null || typeof f !== 'object' || Array.isArray(f)) {
    return { ok: false, errors: ['finding must be an object'], value: undefined };
  }
  const v = {};
  for (const k of ['file', 'title', 'description', 'impact', 'suggestion']) {
    if (!isStr(f[k])) errors.push(`${k} must be a non-empty string`);
    else v[k] = f[k].trim();
  }
  if (!Number.isInteger(f.line) || f.line < 1) errors.push('line must be an integer >= 1');
  else v.line = f.line;
  if (!SEVERITIES.includes(f.severity)) errors.push(`severity must be one of ${SEVERITIES.join('|')}`);
  else v.severity = f.severity;
  if (!CATEGORIES.includes(f.category)) errors.push(`category must be one of ${CATEGORIES.join('|')}`);
  else v.category = f.category;
  if (f.confidence !== undefined) {
    const allowed = allowLow ? [...CONFIDENCES, 'low'] : CONFIDENCES;
    if (!allowed.includes(f.confidence)) errors.push(`confidence must be one of ${allowed.join('|')}`);
    else v.confidence = f.confidence;
  }
  if (f.evidence !== undefined) {
    if (typeof f.evidence !== 'string') errors.push('evidence must be a string');
    else v.evidence = f.evidence.trim();
  }
  return errors.length ? { ok: false, errors, value: undefined } : { ok: true, errors: [], value: v };
}

/** Strict validation of a whole ReviewOutput. */
export function validateReviewOutput(obj) {
  const errors = [];
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) {
    return { ok: false, errors: ['review must be an object'], value: undefined };
  }
  if (!Number.isInteger(obj.pr_id)) errors.push('pr_id must be an integer');
  if (!isStr(obj.commit_hash)) errors.push('commit_hash must be a non-empty string');
  if (!isStr(obj.summary)) errors.push('summary must be a non-empty string');
  const findings = [];
  if (!Array.isArray(obj.findings)) errors.push('findings must be an array');
  else {
    obj.findings.forEach((f, i) => {
      const r = validateFinding(f);
      if (r.ok) findings.push(r.value);
      else r.errors.forEach((e) => errors.push(`findings[${i}]: ${e}`));
    });
  }
  if (errors.length) return { ok: false, errors, value: undefined };
  return {
    ok: true, errors: [],
    value: { pr_id: obj.pr_id, commit_hash: obj.commit_hash.trim(), summary: obj.summary.trim(), findings },
  };
}

export const normalizeText = (s) =>
  String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();

/** Line-number independent fingerprint: 16 hex of sha1(repoId|file|category|title|lineText). */
export function fingerprint(finding, { repoId = '', lineText = '' } = {}) {
  const parts = [
    String(repoId ?? ''),
    String(finding.file ?? ''),
    String(finding.category ?? ''),
    normalizeText(finding.title),
    String(lineText ?? '').replace(/\s+/g, ' ').trim().toLowerCase(),
  ];
  return createHash('sha1').update(parts.join('|')).digest('hex').slice(0, 16);
}

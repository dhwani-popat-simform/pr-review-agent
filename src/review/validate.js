import { validateFinding, fingerprint, normalizeText } from './schema.js';
import { fingerprintOf } from './format.js';

const RANK = { P0: 0, P1: 1, P2: 2, P3: 3 };
export const SIMILARITY_THRESHOLD = 0.6;

const tokens = (s) => new Set(normalizeText(s).split(' ').filter(Boolean));

export function jaccard(a, b) {
  const A = tokens(a), B = tokens(b);
  if (!A.size && !B.size) return 1;
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  return inter / (A.size + B.size - inter);
}

/** Map<path, Map<newLine, text>> of add+ctx lines on the new side. */
function newSide(parsedDiff) {
  const out = new Map();
  for (const f of parsedDiff?.files ?? []) {
    if (f.status === 'deleted' || f.binary) { if (!out.has(f.path)) out.set(f.path, new Map()); continue; }
    const m = out.get(f.path) ?? new Map();
    for (const h of f.hunks ?? []) {
      for (const l of h.lines ?? []) {
        if ((l.type === 'add' || l.type === 'ctx') && Number.isInteger(l.newLine)) m.set(l.newLine, l.text ?? '');
      }
    }
    out.set(f.path, m);
  }
  return out;
}

/** Accepts a Set/array of fingerprints, {postedFingerprints, rejectedFingerprints}, or readHistory() output. */
function historyFingerprints(history) {
  const s = new Set();
  const add = (x) => {
    if (!x) return;
    if (typeof x === 'string') s.add(x);
    else if (x instanceof Set || Array.isArray(x)) for (const i of x) add(i);
    else if (typeof x === 'object' && typeof x.fingerprint === 'string') s.add(x.fingerprint);
  };
  if (!history) return s;
  if (history instanceof Set || Array.isArray(history)) { add(history); return s; }
  for (const k of ['postedFingerprints', 'rejectedFingerprints', 'posted', 'rejected', 'findings']) add(history[k]);
  return s;
}

function commentTitleLine(text) {
  const first = String(text ?? '').split('\n').find((l) => l.trim()) ?? '';
  return first.replace(/^\W*\[?P[0-3]\]?\W*[A-Z]*\W*/, '');
}

export function validateFindings({
  review, parsedDiff, existingComments = [], history, headCommit, repoId, maxInline = 25,
}) {
  const accepted = [];
  const rejected = [];

  if (!review || typeof review !== 'object' || !Array.isArray(review.findings)) {
    rejected.push({ finding: null, reason: 'SCHEMA', detail: 'review.findings must be an array' });
    return { accepted, rejected };
  }

  const stale = review.commit_hash !== headCommit;
  const sides = newSide(parsedDiff);
  const live = (existingComments ?? []).filter((c) => c && !c.deleted);
  const existingFps = new Set();
  for (const c of live) { const m = fingerprintOf(c.text); if (m) existingFps.add(m); }
  const histFps = historyFingerprints(history);
  const batch = []; // accepted candidates for batch dedup

  for (const raw of review.findings) {
    if (stale) {
      rejected.push({ finding: raw, reason: 'STALE_COMMIT',
        detail: `review commit ${review.commit_hash} !== head ${headCommit}` });
      continue;
    }
    const r = validateFinding(raw, { allowLow: true });
    if (!r.ok) { rejected.push({ finding: raw, reason: 'SCHEMA', detail: r.errors.join('; ') }); continue; }
    const f = r.value;
    if (f.confidence === 'low') {
      rejected.push({ finding: raw, reason: 'LOW_CONFIDENCE', detail: 'confidence is low; speculative findings are not posted' });
      continue;
    }
    const lines = sides.get(f.file);
    if (!lines) { rejected.push({ finding: raw, reason: 'FILE_NOT_IN_DIFF', detail: `${f.file} not in diff` }); continue; }
    if (!lines.has(f.line)) {
      rejected.push({ finding: raw, reason: 'LINE_NOT_IN_DIFF', detail: `${f.file}:${f.line} is not a commentable line` });
      continue;
    }
    const fp = fingerprint(f, { repoId, lineText: lines.get(f.line) });
    const withFp = { ...f, fingerprint: fp };

    if (existingFps.has(fp)) {
      rejected.push({ finding: raw, reason: 'DUPLICATE_EXISTING', detail: `fingerprint ${fp} already commented` });
      continue;
    }
    const sim = live.find((c) => c.path === f.file && c.line === f.line &&
      jaccard(f.title, commentTitleLine(c.text)) >= SIMILARITY_THRESHOLD);
    if (sim) {
      rejected.push({ finding: raw, reason: 'DUPLICATE_EXISTING', detail: `similar comment ${sim.id} at same line` });
      continue;
    }
    if (histFps.has(fp)) {
      rejected.push({ finding: raw, reason: 'DUPLICATE_HISTORY', detail: `fingerprint ${fp} in history` });
      continue;
    }
    const dup = batch.find((b) => b.fingerprint === fp ||
      (b.file === f.file && b.line === f.line && jaccard(b.title, f.title) >= SIMILARITY_THRESHOLD));
    if (dup) {
      rejected.push({ finding: raw, reason: 'DUPLICATE_BATCH', detail: `duplicate of ${dup.fingerprint} in this batch` });
      continue;
    }
    batch.push(withFp);
  }

  const ranked = batch
    .map((f, i) => ({ f, i }))
    .sort((a, b) => RANK[a.f.severity] - RANK[b.f.severity] || a.i - b.i);
  const keep = new Set(ranked.slice(0, Math.max(0, maxInline)).map((x) => x.f));
  for (const { f } of ranked) {
    if (!keep.has(f)) rejected.push({ finding: f, reason: 'OVER_LIMIT', detail: `exceeds maxInline=${maxInline}` });
  }
  accepted.push(...ranked.filter((x) => keep.has(x.f)).map((x) => x.f));
  return { accepted, rejected };
}

import { SEVERITIES } from './schema.js';

export const SUMMARY_MARKER_PREFIX = 'prra:summary:';
export const summaryMarker = (commit) => `${SUMMARY_MARKER_PREFIX}${commit}`;
export const MAX_COMMENT_CHARS = 30000;
const TRUNC_NOTE = '\u2026[truncated]';

// Marker trust model (D9): markers are only recognised as the LAST line of a comment, wrapped in <sub>, and
// model/PR-influenced text has `prra:` neutralised at format time so our own comments cannot carry a forged marker.
// RESIDUAL RISK: any PR commenter can still end their own comment with a well-formed marker, and the bot's
// Bitbucket author identity is not known, so authorship cannot be checked.
const FP_MARKER_RE = /<sub>prra:fp=([0-9a-f]+)<\/sub>\s*$/;

/** Fingerprint carried by a comment's trailing marker, or null. */
export const fingerprintOf = (text) => FP_MARKER_RE.exec(String(text ?? ''))?.[1] ?? null;

/** True when the comment's last line is exactly our summary marker for `commit`. */
export const hasSummaryMarker = (text, commit) =>
  String(text ?? '').trimEnd().endsWith(`<sub>${summaryMarker(commit)}</sub>`);

export const neutralize = (s) => String(s ?? '').replace(/prra:/gi, 'prra-');

const clip = (s, n) => (s.length <= n ? s : s.slice(0, Math.max(0, n - TRUNC_NOTE.length)) + TRUNC_NOTE);

/** Shrink the given string fields (evenly) until `render(fields)` fits `cap`. */
function fit(fields, render, cap) {
  if (render(fields).length <= cap) return fields;
  const keys = Object.keys(fields);
  const overhead = render(Object.fromEntries(keys.map((k) => [k, '']))).length;
  const per = Math.max(0, Math.floor((cap - overhead) / keys.length));
  return Object.fromEntries(keys.map((k) => [k, clip(fields[k], per)]));
}

export function formatInlineComment(f) {
  const render = (x) => {
    const lines = [`**[${f.severity}] ${f.category}: ${x.title}**`, '', x.description, '',
      `**Impact:** ${x.impact}`, '', `**Suggestion:** ${x.suggestion}`];
    if (x.evidence) lines.push('', `**Evidence:** ${x.evidence}`);
    return `${lines.join('\n')}\n\n<sub>prra:fp=${f.fingerprint}</sub>`;
  };
  const fields = { title: neutralize(f.title), description: neutralize(f.description), impact: neutralize(f.impact),
    suggestion: neutralize(f.suggestion), ...(f.evidence ? { evidence: neutralize(f.evidence) } : {}) };
  return render(fit(fields, render, MAX_COMMENT_CHARS));
}

export function formatSummary({ review, accepted = [], rejected = [], dryRun = false }) {
  const render = ({ text }) => {
    const out = [`## Automated PR review${dryRun ? ' (dry run, nothing posted inline)' : ''}`, '', text];
    out.push('', `**Total findings:** ${accepted.length}`);
    if (accepted.length === 0) {
      out.push('', 'No issues found.');
    } else {
      const item = (f) => `- [${f.severity}] ${clip(neutralize(f.title), 300)} (\`${neutralize(f.file)}:${f.line}\`)`;
      out.push('', '| Severity | Count |', '|---|---|');
      for (const s of SEVERITIES) out.push(`| ${s} | ${accepted.filter((f) => f.severity === s).length} |`);
      const major = accepted.filter((f) => f.severity === 'P0' || f.severity === 'P1');
      out.push('', '### Major concerns');
      if (major.length) for (const f of major) out.push(item(f));
      else out.push('- None');
      const obs = accepted.filter((f) => f.severity === 'P2' || f.severity === 'P3');
      if (obs.length) {
        out.push('', '### Observations');
        for (const f of obs) out.push(item(f));
      }
    }
    if (rejected.length) {
      const byReason = {};
      for (const r of rejected) byReason[r.reason] = (byReason[r.reason] ?? 0) + 1;
      out.push('', `<sub>Filtered out: ${Object.entries(byReason).map(([k, n]) => `${k}=${n}`).join(', ')}</sub>`);
    }
    out.push('', `<sub>${summaryMarker(review.commit_hash)}</sub>`);
    return out.join('\n');
  };
  return render(fit({ text: neutralize(review.summary ?? '') }, render, MAX_COMMENT_CHARS));
}

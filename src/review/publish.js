import { formatInlineComment, formatSummary, fingerprintOf, hasSummaryMarker } from './format.js';

const errMsg = (e) => (e && e.message) || String(e);

async function defaultAppendFinding(...args) {
  const mod = await import('../context/history.js');
  return mod.appendFinding(...args);
}

/**
 * Posts inline comments then the summary. dryRun performs zero client write calls
 * (listComments is a read and is still used to report whether the summary exists).
 * deps.appendFinding(root, repoId, record) is injectable; history is only recorded for real posts.
 */
export async function publishReview(
  { client, prId, review, accepted = [], rejected = [], dryRun = true, repoId, historyDir },
  { appendFinding = defaultAppendFinding } = {},
) {
  const result = { dryRun: !!dryRun, posted: [], errors: [] };

  if (dryRun) {
    result.posted = accepted.map((f) => ({ fingerprint: f.fingerprint }));
    try {
      const existing = await client.listComments(prId);
      result.summarySkipped = existing.some((c) => !c.deleted && hasSummaryMarker(c.text, review.commit_hash));
    } catch (e) { result.errors.push(`listComments: ${errMsg(e)}`); }
    return result;
  }

  // Re-dedupe against a fresh read so a repeated --post (or a post racing another run) never duplicates inline comments.
  const already = new Set();
  try {
    for (const c of await client.listComments(prId)) { const fp = !c.deleted && fingerprintOf(c.text); if (fp) already.add(fp); }
  } catch (e) {
    result.errors.push(`listComments: ${errMsg(e)}`);
    return result; // cannot prove nothing is duplicated: write nothing
  }
  result.skipped = [];

  for (const f of accepted) {
    if (already.has(f.fingerprint)) { result.skipped.push({ fingerprint: f.fingerprint, reason: 'ALREADY_POSTED' }); continue; }
    try {
      const r = await client.postInlineComment(prId, {
        path: f.file, line: f.line, text: formatInlineComment(f), commitHash: review.commit_hash,
      });
      result.posted.push({ fingerprint: f.fingerprint, commentId: r?.id });
      try {
        await appendFinding(historyDir, repoId, {
          ts: new Date().toISOString(), prId, commit: review.commit_hash, fingerprint: f.fingerprint,
          file: f.file, line: f.line, severity: f.severity, category: f.category, title: f.title, status: 'posted',
        });
      } catch (e) { result.errors.push(`history ${f.fingerprint}: ${errMsg(e)}`); }
    } catch (e) {
      result.errors.push(`inline ${f.file}:${f.line}: ${errMsg(e)}`);
    }
  }

  let skip = false;
  try {
    const existing = await client.listComments(prId);
    skip = existing.some((c) => !c.deleted && hasSummaryMarker(c.text, review.commit_hash));
  } catch (e) { result.errors.push(`listComments: ${errMsg(e)}`); }

  if (skip) {
    result.summarySkipped = true;
  } else {
    try {
      const r = await client.postSummary(prId, formatSummary({ review, accepted, rejected, dryRun: false }));
      result.summaryCommentId = r?.id;
    } catch (e) { result.errors.push(`summary: ${errMsg(e)}`); }
  }
  return result;
}

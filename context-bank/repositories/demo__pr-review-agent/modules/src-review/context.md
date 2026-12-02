# Module src-review

<!-- kb: category=module; scope=src-review; sources=src/review/schema.js:15-42,src/review/schema.js:44-65; commit=none; verified=2026-12-01T07:20:00Z; confidence=high; status=confirmed -->
### Schema validation
`validateFinding` requires non-empty strings (file,title,description,impact,suggestion), integer line >=1, valid severity/category; optional confidence (high|medium, low only with allowLow) and evidence string. `validateReviewOutput` is strict on pr_id (integer), commit_hash, summary, findings.

<!-- kb: category=module; scope=src-review; sources=src/review/schema.js:71-80; commit=none; verified=2026-12-01T07:20:00Z; confidence=high; status=confirmed -->
### Fingerprint
First 16 hex of sha1(repoId|file|category|normalizedTitle|normalizedLineText). Line-number independent so it survives rebases. Changing normalizeText or the parts invalidates all stored history/dedup markers.

<!-- kb: category=module; scope=src-review; sources=src/review/validate.js:53-120; commit=none; verified=2026-12-01T07:20:00Z; confidence=high; status=confirmed -->
### Validation and dedup order
Per finding: STALE_COMMIT (review.commit_hash !== headCommit), SCHEMA, LOW_CONFIDENCE, FILE_NOT_IN_DIFF, LINE_NOT_IN_DIFF (line must be new-side add/ctx), then DUPLICATE_EXISTING (fingerprint marker prra:fp= in live comments, or same path+line with title Jaccard >= 0.6), DUPLICATE_HISTORY, DUPLICATE_BATCH. Survivors are sorted by severity (stable) and capped by maxInline (default 25) with OVER_LIMIT.

<!-- kb: category=module; scope=src-review; sources=src/review/publish.js:15-61; commit=none; verified=2026-12-01T07:20:00Z; confidence=high; status=confirmed -->
### Publishing
`publishReview` defaults dryRun=true: zero writes, only listComments to report summarySkipped. Real posts: inline comments one by one (failure is collected, not thrown), appendFinding history for each success, then a summary unless a comment already contains the prra:summary:<commit> marker. Partial failures accumulate in `errors`.

<!-- kb: category=module; scope=src-review; sources=src/review/format.js:3-4; commit=none; verified=2026-12-01T07:20:00Z; confidence=high; status=confirmed -->
### Markers
Summary marker prefix is `prra:summary:`; inline comments end with a `prra:fp=<fingerprint>` marker (read back by validate.js MARKER_RE at line 6).

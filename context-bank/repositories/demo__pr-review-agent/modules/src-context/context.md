# Module src-context

<!-- kb: category=module; scope=src-context; sources=src/context/store.js:4-14,src/context/store.js:16-23; commit=none; verified=2026-12-01T07:20:00Z; confidence=high; status=confirmed -->
### repoId and isolation
repoId must match `<workspace>__<repo>` (lowercase, REPO_ID_RE). `repoDir` throws if the resolved dir is not a direct child of the bank root. `safeJoin` returns null for absolute or escaping paths.

<!-- kb: category=module; scope=src-context; sources=src/context/store.js:93-103,src/context/store.js:117-130; commit=none; verified=2026-12-01T07:20:00Z; confidence=high; status=confirmed -->
### Init and remote parsing
`initRepo` creates metadata/manifest.json, metadata/context-version.json and empty review-history/{findings,accepted-feedback,rejected-findings}.jsonl. `repoIdFromRemote` handles Bitbucket cloud, Data Center (scm/ and projects/.../repos/), ssh and scp-style URLs.

<!-- kb: category=module; scope=src-context; sources=src/context/lint.js:3-7,src/context/lint.js:61-74; commit=none; verified=2026-12-01T07:20:00Z; confidence=high; status=confirmed -->
### Lint rules
Every `###` heading must have a `<!-- kb: ... -->` comment directly above (blank lines ignored) with fields category, scope, sources (path or path:line list), commit, verified (ISO date), confidence (high|medium|low), status (confirmed|inferred). Also flags empty docs, missing manifest, and manifest module docs that are missing or escape the repo dir. metadata/ and review-history/ are skipped.

<!-- kb: category=module; scope=src-context; sources=src/context/retrieve.js:31-122; commit=none; verified=2026-12-01T07:20:00Z; confidence=high; status=confirmed -->
### Retrieval algorithm
Order under a hard char budget (default 12000): preamble/conflict notes, repository-profile (cap 20%), coding-standards (cap 20%), docs of modules owning changed files (longest path-prefix match), 1-hop dependency modules via manifest.moduleDeps, api-contracts / database-schema only when changed paths or module names match, then up to 10 rejected-finding patterns for the changed files/dirs. Entries that are inferred+low confidence get an [INFERRED] heading label. A module doc whose kb commit differs from the manifest module commit is reported as a CONFLICT.

<!-- kb: category=module; scope=src-context; sources=src/context/freshness.js:4,src/context/freshness.js:24-38; commit=none; verified=2026-12-01T07:20:00Z; confidence=high; status=confirmed -->
### Freshness
`staleness` returns fullReanalysis when manifest/head commit is missing or more than 40% of modules (FULL_REANALYSIS_RATIO=0.4) are stale. markStale/markFresh update module status/commit and bump contextVersion. `changedFilesSince` uses `git diff --name-only`.

<!-- kb: category=module; scope=src-context; sources=src/context/history.js:70-123; commit=none; verified=2026-12-01T07:20:00Z; confidence=high; status=confirmed -->
### Review history
JSONL append-only files; malformed lines are skipped on read. `postedFingerprints(root,repoId,prId)` only counts findings with status=posted. `recordFeedback` accepts verdict accepted|rejected.

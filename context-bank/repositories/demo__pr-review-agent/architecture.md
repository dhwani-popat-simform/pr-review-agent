# Architecture

<!-- kb: category=architecture; scope=repo; sources=engineering/INTERFACE_CONTRACTS.md:58-59; commit=none; verified=2026-12-01T07:20:00Z; confidence=high; status=confirmed -->
### Run-directory handoff pipeline
Per PR, `runs/<repoId>/pr-<id>/` carries: pr.json, diff.patch, comments.json, commits.json, changed-files.json (from `pr fetch`), context.md (`context retrieve`), findings.json (produced by the review agent), validated.json (`review validate`), publish-report.json (`review publish`). `runDir` is `<runsRoot>/<repoId>/pr-<id>`.

<!-- kb: category=architecture; scope=src/orchestration; sources=src/orchestration/cli.js:62,src/orchestration/cli.js:99-109; commit=none; verified=2026-12-01T07:20:00Z; confidence=high; status=confirmed -->
### Layering
`src/orchestration/cli.js` is the only composition root; it imports bitbucket, review, context and utils. `src/review` and `src/bitbucket` do not import each other. The only cross-module edge below the CLI is `src/review/publish.js` lazily importing `../context/history.js` (default appendFinding), injectable for tests.

<!-- kb: category=architecture; scope=src/review; sources=src/review/publish.js:5-8,src/review/publish.js:15-18; commit=none; verified=2026-12-01T07:20:00Z; confidence=high; status=confirmed -->
### Injectable seams
publishReview takes an injectable `appendFinding`; createClient takes injectable `fetch` and `sleep`; the CLI can swap in a file-backed mock Bitbucket client (`--mock-fixture` / PRRA_MOCK_DIR); FileRetriever is documented as replaceable by a semantic retriever implementing `retrieve(query)`.

<!-- kb: category=architecture; scope=src/orchestration; sources=src/review/publish.js:15-18,src/bitbucket/client.js:23,src/orchestration/cli.js:27-30,src/context/retrieve.js:29; commit=none; verified=2026-12-01T07:20:00Z; confidence=high; status=confirmed -->
### Multi-repo isolation
Bank root defaults to context-bank/repositories; every store call resolves `repoDir(root, repoId)`, validating repoId against `^[a-z0-9._-]+(__[a-z0-9._-]+)+$` and rejecting escape from root. Docs are read through `safeJoin`, which rejects absolute or escaping paths.

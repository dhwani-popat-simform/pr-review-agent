# Module src-orchestration

<!-- kb: category=module; scope=src-orchestration; sources=src/orchestration/cli.js:1-4,src/orchestration/cli.js:24-31; commit=none; verified=2026-12-01T07:20:00Z; confidence=high; status=confirmed -->
### CLI conventions
Single dispatcher with commands such as pr fetch, context scan|init|lint|stale|retrieve, review validate|publish|learn. Bank root from --bank-root or PRRA_BANK_ROOT (else default), runs root from --runs-dir or PRRA_RUNS_DIR (else <project>/runs), mock Bitbucket from --mock-fixture or PRRA_MOCK_DIR.

<!-- kb: category=module; scope=src-orchestration; sources=src/orchestration/cli.js:119-127; commit=none; verified=2026-12-01T07:20:00Z; confidence=high; status=confirmed -->
### context init needs --remote
`context init` requires both --remote and --repo-path (the remote is stored in the manifest); --repo-id overrides the id derived from the remote. For a local, non-git directory pass any placeholder remote plus --repo-id.

<!-- kb: category=module; scope=src-orchestration; sources=src/orchestration/cli.js:152-164; commit=none; verified=2026-12-01T07:20:00Z; confidence=high; status=confirmed -->
### context retrieve
Reads runs/<repoId>/pr-<id>/changed-files.json (uses its `paths` and `headCommit`), budget from --budget (default 12000), writes context.md next to it and returns {contextFile, chars, modules, sources, stale, conflicts, truncated}.

<!-- kb: category=module; scope=src-orchestration; sources=src/orchestration/cli.js:213-228; commit=none; verified=2026-12-01T07:20:00Z; confidence=high; status=confirmed -->
### Write guard
`review publish` wraps the real client so postInlineComment/postSummary throw 'write blocked: dry-run' unless --post is given.

<!-- kb: category=module; scope=src-orchestration; sources=src/orchestration/mock-client.js:1-6,src/orchestration/mock-client.js:23-34; commit=none; verified=2026-12-01T07:20:00Z; confidence=high; status=confirmed -->
### Mock client
File-backed fake client for offline runs; reads pr.json, diff.patch, comments.json, commits.json, records writes to writes.jsonl and persists them into comments.json.

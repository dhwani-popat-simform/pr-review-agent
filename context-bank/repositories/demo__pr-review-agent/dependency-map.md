# Dependency map

<!-- kb: category=dependencies; scope=repo; sources=package.json:1-9; commit=none; verified=2026-12-01T07:20:00Z; confidence=high; status=confirmed -->
### External
None. package.json has no dependencies or devDependencies; runtime is Node >=22 built-ins only (fetch via globalThis.fetch).

<!-- kb: category=dependencies; scope=repo; sources=src/orchestration/cli.js:6-22,src/review/publish.js:5-8; commit=none; verified=2026-12-01T07:20:00Z; confidence=high; status=confirmed -->
### Internal module edges
- src-orchestration -> src-bitbucket, src-review, src-context, src/utils (args.js)
- src-review -> src-context (publish.js lazily imports context/history.js only)
- src-bitbucket -> none; src-context -> none (internal only: store/lint/retrieve/freshness/history/scaffold)

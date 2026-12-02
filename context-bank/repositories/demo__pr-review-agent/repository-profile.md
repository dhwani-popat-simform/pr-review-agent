# Repository profile

<!-- kb: category=overview; scope=repo; sources=package.json:1,engineering/INTERFACE_CONTRACTS.md:3; commit=none; verified=2026-12-01T07:20:00Z; confidence=high; status=confirmed -->
### Stack
Node >=22, ESM (`"type":"module"`), plain JavaScript, no runtime dependencies (package.json declares none). Tests run with `node --test` (`npm test`). `npm run review` aliases the orchestration CLI.

<!-- kb: category=overview; scope=repo; sources=engineering/INTERFACE_CONTRACTS.md:3-4,src/orchestration/cli.js:1; commit=none; verified=2026-12-01T07:20:00Z; confidence=high; status=confirmed -->
### Purpose and shape
A Bitbucket PR review agent. Code is deterministic plumbing (fetch PR, validate/dedupe findings, publish comments, keep a per-repo Context Bank). LLM reasoning happens only in Claude Code subagents, which exchange JSON/MD files under `runs/` and `context-bank/`. The single entry point is `node src/orchestration/cli.js <cmd>`; JSON on stdout, logs on stderr.

<!-- kb: category=overview; scope=repo; sources=src/orchestration/cli.js:2-3; commit=none; verified=2026-12-01T07:20:00Z; confidence=high; status=confirmed -->
### Safety defaults
Publishing is dry-run by default; `--post` is required for writes, and `--post` with `--dry-run` is a usage error. The Bitbucket client exposes no approve/decline/merge/source-edit operation. CLI exit codes: 0 ok, 1 runtime, 2 usage/config, 3 invalid input data.

<!-- kb: category=layout; scope=repo; sources=src/orchestration/cli.js:213-214,src/bitbucket/client.js:2; commit=none; verified=2026-12-01T07:20:00Z; confidence=high; status=confirmed -->
### Layout
- `src/bitbucket` Bitbucket Cloud/Data Center client, config, diff parser
- `src/review` finding schema, validation/dedup, formatting, publishing
- `src/context` Context Bank store, scan, lint, freshness, retrieval, history
- `src/orchestration` CLI and file-backed mock client
- `src/utils/args.js` argv parser and UsageError/InputError
- `config/` agent-models.json, review-guidelines.md, severity-rules.yaml; `engineering/` specs; `tests/` per-module tests

<!-- kb: category=layout; scope=repo; sources=config/agent-models.json:13-14; commit=none; verified=2026-12-01T07:20:00Z; confidence=high; status=confirmed -->
### Configured limits
contextBudgetChars 12000, maxInlineComments 25, diffChunkLines 800 (config/agent-models.json). Note: the code defaults match 12000 (retrieve) and 25 (validate); diffChunkLines is not read by any file in src/ that was inspected.

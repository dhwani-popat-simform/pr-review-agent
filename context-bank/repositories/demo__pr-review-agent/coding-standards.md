# Coding standards

<!-- kb: category=standards; scope=repo; sources=engineering/INTERFACE_CONTRACTS.md:3-4; commit=none; verified=2026-12-01T07:20:00Z; confidence=high; status=confirmed -->
### Language rules
ESM only, zero runtime dependencies, deterministic/pure modules. Do not add dependencies; use node: built-ins (fs, path, crypto, child_process, test).

<!-- kb: category=standards; scope=src; sources=src/utils/args.js:23-28,src/orchestration/cli.js:3; commit=none; verified=2026-12-01T07:20:00Z; confidence=high; status=confirmed -->
### Error and exit-code conventions
Throw `UsageError` (exit 2) for bad CLI usage/config and `InputError` (exit 3) for bad input data; domain errors are typed (`BitbucketError`, `ConfigError`). Secrets are never logged or echoed in errors.

<!-- kb: category=standards; scope=src/bitbucket; sources=src/bitbucket/config.js:1,src/bitbucket/client.js:5-9; commit=none; verified=2026-12-01T07:20:00Z; confidence=high; status=confirmed -->
### Error classes
ConfigError carries `missing` var names; BitbucketError carries status/endpoint only (no secrets).

<!-- kb: category=standards; scope=src/review; sources=config/review-guidelines.md:3-5,config/severity-rules.yaml:13-17; commit=none; verified=2026-12-01T07:20:00Z; confidence=high; status=confirmed -->
### Review policy (what the agent should and should not flag)
Report only issues introduced or affected by the PR's changed lines with a concrete trigger. Do not report style/naming, speculation, generic advice or lint-catchable issues. P3 is never for style; missing tests are at most P2 (P1 for security/money logic); architecture findings at most P2 unless a documented invariant breaks. When in doubt choose the lower severity.

<!-- kb: category=standards; scope=repo; sources=src/review/schema.js:3-8; commit=none; verified=2026-12-01T07:20:00Z; confidence=high; status=confirmed -->
### Finding vocabulary
Severities P0-P3; categories BUG, SECURITY, PERFORMANCE, RELIABILITY, ARCHITECTURE, TESTING. Posted findings must have confidence high or medium (low is rejected as LOW_CONFIDENCE).

<!-- kb: category=standards; scope=repo; sources=src/orchestration/cli.js:5-6,src/review/validate.js:1-3; commit=none; verified=2026-12-01T07:20:00Z; confidence=medium; status=inferred -->
### Code style
Observed (not enforced by any lint config; none found): 2-space indent, single quotes, semicolons, ES module imports with explicit .js extensions, compact one-line helpers, JSDoc comments only for contracts.

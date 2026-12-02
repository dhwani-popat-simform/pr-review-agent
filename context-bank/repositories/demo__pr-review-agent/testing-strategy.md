# Testing strategy

<!-- kb: category=testing; scope=tests; sources=package.json:7-9,tests/review/validate.test.js:1-3; commit=none; verified=2026-12-01T07:20:00Z; confidence=high; status=confirmed -->
### Runner and layout
`npm test` runs `node --test "tests/**/*.test.js"` using `node:test` and `node:assert/strict`. Tests mirror src: tests/bitbucket, tests/context, tests/orchestration, tests/review; shared helpers in tests/context/helpers.js and tests/review/helpers.js; fixtures in tests/fixtures/context.

<!-- kb: category=testing; scope=tests; sources=src/bitbucket/client.js:23,src/review/publish.js:15-18; commit=none; verified=2026-12-01T07:20:00Z; confidence=high; status=confirmed -->
### Isolation by injection
No network or LLM calls in tests: Bitbucket is faked via injected fetch/sleep or the file-backed mock client; history writes via injected appendFinding. Add tests for new behavior alongside the matching tests/<module> file.

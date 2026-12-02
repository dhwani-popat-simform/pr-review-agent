# Progress

## Iteration 1 — Foundation (2026-12-01)
- COMPLETED: T0 discovery; T1 contracts/spec/strategy/decisions/architecture/registry, 8 agent defs, `/review-pr` command, config.
- LAUNCHED (parallel, sonnet): T2 bitbucket, T3 review engine, T4 context bank (disjoint file ownership).
- BLOCKERS: Bitbucket credentials + Atlassian MCP auth not available → live verification (AC7/11/12) deferred.
- NEXT: collect T2–T4 handoffs, run tests, T5 CLI integration.

## Iteration 2 — Core engine (2026-12-01)
- DONE T2 (25 tests), T3 (24), T4 (18); full `npm test` = 67 pass / 0 fail. `package.json` test script fixed to a glob (bare dir fails on Node 22.23).
- LAUNCHED T5 CLI integration (sonnet).
- UNVERIFIED Bitbucket assumptions (need live smoke test, marked `// UNVERIFIED:` in src/bitbucket/client.js): Cloud diff 302 redirect + auth header; DC `.diff` suffix (7.x+); DC JSON diff shape; DC anchor fromHash/toHash semantics; DC timestamps epoch ms; ssh remote → https base without port.
- NEXT: T6 independent e2e tests, T7 demo onboarding + dry-run, T8 README.

## Iteration 3-4 (2026-12-01)
- DONE T5 CLI (77 tests), T6 independent tests (+79), T6b 10 defects fixed, T7 demo onboarding, T8 README. `npm test` = 157 pass / 0 fail (2 runs).
- OPEN: live Bitbucket verification (credentials), UNVERIFIED API assumptions, no real LLM end-to-end review of a PR, marker forgery residual risk (D9).

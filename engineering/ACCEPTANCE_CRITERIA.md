# Acceptance Criteria & Verification Status

Legend: ✅ verified by test/run · 🟡 implemented, only verified against mock/fixtures · ⛔ not verifiable without external access · ⬜ pending

| # | Criterion | Evidence needed | Status |
|---|---|---|---|
| 1 | Repo can be onboarded into Context Bank | scan+init+lint on a real repo | ✅ scan+init+lint on demo repo (own project) |
| 2 | Context isolated per repo | isolation test | ✅ isolation + traversal tests (unit+e2e) |
| 3 | Architecture/conventions captured | onboarding output on demo repo | 🟡 demo repo only; captured by LLM agent, lint-verified |
| 4 | Retrieval selects PR-relevant knowledge | retrieve tests | ✅ retrieve tests + demo retrieval within budget |
| 5 | Incremental update | freshness tests | 🟡 freshness/staleness unit+e2e; no real multi-commit repo run |
| 6 | `/review-pr <id>` works | command file + CLI e2e on mock | 🟡 command file + CLI e2e; the LLM steps of the command not run end-to-end |
| 7 | Correct PR data retrieved | client tests (mock); live ⛔ until credentials | 🟡 fake Bitbucket (Cloud+DC); live ⛔ credentials |
| 8 | Findings use repo context | context.md injected; demo run | 🟡 context.md fed to review-engine by design; no live model review run |
| 9 | Findings structured+validated | schema tests | ✅ schema + validate tests |
| 10 | Duplicates/speculative filtered | validate tests | ✅ dupes/speculative(low-confidence) filtered; semantic quality pass is LLM, unrun |
| 11 | Inline comments posted | publish tests (mock); live ⛔ | 🟡 fake server; live ⛔ |
| 12 | Summary published | publish tests (mock); live ⛔ | 🟡 fake server; live ⛔ |
| 13 | Dry-run works | zero-write assertion | ✅ zero non-GET requests asserted |
| 14 | Tests pass | `npm test` | ✅ 157/157 (2 runs) |
| 15 | Docs explain setup/operation | README | ✅ README |

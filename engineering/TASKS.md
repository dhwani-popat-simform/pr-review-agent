# Tasks

Status: TODO · DOING · DONE · BLOCKED

| ID | Objective | Owner/Model | Depends | Files (exclusive) | Acceptance | Status |
|---|---|---|---|---|---|---|
| T0 | Discovery (env, MCP, models) | main/opus | – | engineering/PROJECT_SPEC.md | facts recorded | DONE |
| T1 | Contracts, spec, model strategy, agent defs, config | main/opus | T0 | engineering/*, .claude/agents/*, config/* | contracts reviewed by builders | DONE |
| T2 | Bitbucket client/config/diff | bitbucket-integration/sonnet | T1 | src/bitbucket/**, tests/bitbucket/** | AC7; unit tests vs mock server (cloud+DC) pass | DONE |
| T3 | Review schema/validate/format/publish | review-engine/sonnet | T1 | src/review/**, tests/review/** | AC9,10,11,12,13; tests pass | DONE |
| T4 | Context bank store/scaffold/lint/freshness/retrieve/history | repository-intelligence/sonnet | T1 | src/context/**, tests/context/** | AC1-5; tests pass | DONE |
| T5 | CLI + integration (cli.js, package.json) | integration/sonnet | T2,T3,T4 | src/orchestration/**, package.json | all CLI cmds work vs mock | DONE |
| T6 | Independent tests: e2e w/ mock Bitbucket, regression, failure handling | testing/sonnet | T5 | tests/e2e/**, tests/fixtures/** | AC14 | DONE |
| T7 | `/review-pr` command + agent prompts finalised; self-onboard demo repo | main + repository-intelligence | T5 | .claude/commands/review-pr.md | AC6,8,13 dry-run on fixture | DONE |
| T8 | README/docs | documentation/haiku | T7 | README.md, engineering/AGENT_REGISTRY.md | AC15 | DONE |
| T6b | Fix 10 defects from T6 | fixer/sonnet | T6 | src/**, tests/e2e todo flags | 0 todo, suite green | DONE |

# Agent Registry

| Agent | File | Model | Owns |
|---|---|---|---|
| architecture | .claude/agents/architecture.md | opus | engineering/*.md |
| bitbucket-integration | .claude/agents/bitbucket-integration.md | sonnet | src/bitbucket/** |
| review-engine | .claude/agents/review-engine.md | sonnet→opus | produces findings.json (runtime) |
| review-quality | .claude/agents/review-quality.md | sonnet→opus | quality.json (runtime) |
| repository-intelligence | .claude/agents/repository-intelligence.md | sonnet→opus | context-bank/repositories/<id>/** docs |
| context-retrieval | .claude/agents/context-retrieval.md | haiku→sonnet | context.compact.md (runtime) |
| testing | .claude/agents/testing.md | sonnet | tests/e2e/**, tests/fixtures/** |
| documentation | .claude/agents/documentation.md | haiku | README.md, registry |

Build-time agents (T2–T4) were spawned ad hoc as general-purpose sonnet workers with these ownership boundaries.

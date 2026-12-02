# Model Strategy

Tiers resolve to Claude Code aliases (`opus`, `sonnet`, `haiku`), which Claude Code maps to the newest model in each family for the account (this session: claude-opus-5-5, claude-sonnet-5-5, claude-haiku-5-5). Aliases are used in agent frontmatter and in `config/agent-models.json`; no silent substitution — if an alias is rejected, the command stops and reports it.

| Role | Default | Escalation |
|---|---|---|
| Orchestrator (main session) | opus (user-selected session model) | – |
| architecture | opus | – |
| bitbucket-integration, review-quality, testing | sonnet | opus on repeated failure |
| review-engine | sonnet | opus when `escalate` rules match |
| repository-intelligence | sonnet | opus for first onboarding of large/complex repos |
| context-retrieval | haiku | sonnet if package > budget or conflicts found |
| documentation | haiku | – |

Review escalation rules (`config/agent-models.json#escalation`): any changed path matching auth/security/crypto/payment/migration patterns, diff > 1500 changed lines, or Sonnet pass returned a P0/P1 SECURITY finding (Opus re-verifies only that finding, not the whole PR).

Cost levers: retrieval budget (12k chars), diff chunking per file group, one validation pass in code (not a model), Haiku for summaries/docs.

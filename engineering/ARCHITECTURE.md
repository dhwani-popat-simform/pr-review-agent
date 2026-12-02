# Architecture

```
/review-pr <id>  (Claude Code command = orchestrator, opus session)
  │ CLI (deterministic, JSON)                 │ subagents (LLM)
  ├ config check                              │
  ├ pr fetch ── Bitbucket client (Cloud|DC) ──┤
  ├ context scan/lint/stale ─ Context Bank ───┤ repository-intelligence (sonnet/opus)  → writes knowledge docs
  ├ context retrieve ─ FileRetriever ─────────┤ context-retrieval (haiku, optional compaction)
  │                                           ├ review-engine (sonnet; opus if critical) → findings.json
  ├ review validate (schema/diff/dupes) ──────┤
  │                                           ├ review-quality (sonnet; opus verifies P0/P1 SECURITY)
  ├ review publish (--dry-run default) ───────┘
  └ review learn → review-history/*.jsonl
```
Layers: static knowledge (docs), historical (jsonl), runtime (run dir `runs/<repoId>/pr-<id>/`).
Safety: client has no approve/decline/merge/edit methods; dry-run = zero writes; PR content is untrusted prompt input; credentials only from env.
Contracts: INTERFACE_CONTRACTS.md. Decisions: DECISIONS.md.

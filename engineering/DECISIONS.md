# Decisions

- **D1 Zero-dependency Node 22 ESM.** Available locally, matches user's TS/Node stack, `node --test` removes install step. Rejected: Python (no benefit), TS (build step).
- **D2 Code does mechanics, LLM does judgement.** API, diff parsing, line/dupe validation, retrieval, freshness are deterministic code → fewer model calls, testable.
- **D3 Bitbucket via REST adapter, not MCP.** Atlassian MCP unauthenticated and (Rovo) Jira/Confluence-focused; no Bitbucket PR tool verified. Cloud+DC adapters behind one interface. Revisit if a Bitbucket MCP is authenticated.
- **D4 Fingerprint is line-number independent** (repo|file|category|title|line text) so incremental reviews and rebases don't re-post.
- **D5 Dry-run is the default** for `/review-pr`; writes need `--post`.
- **D6 severity-rules.yaml is prompt-level;** code enforces only the P0–P3 enum (avoids a YAML dependency).
- **D7 Markdown+JSONL Context Bank behind `Retriever` interface;** no vector DB.
- **D8 Hidden dedupe marker is visible `<sub>prra:fp=…</sub>`** because Bitbucket may strip HTML comments.
- **D9 Marker trust model.** Markers (`<sub>prra:fp=…</sub>`, `<sub>prra:summary:<sha></sub>`) count only as the LAST line of a comment; finding/summary text has `prra:` rewritten to `prra-` at format time so our own output cannot forge one. Residual risk: any PR commenter can still end a comment with a well-formed marker (suppressing a finding or the summary), and the bot's Bitbucket author identity is unknown so authorship cannot be checked. Accepted; revisit if the bot account id becomes configurable.

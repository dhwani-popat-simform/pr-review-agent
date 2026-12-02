---
description: Review a Bitbucket PR with repository-aware context. Usage: /review-pr <PR_ID> [--post] [--onboard]
argument-hint: <PR_ID> [--post] [--onboard]
allowed-tools: Bash(PRRA_HOME=*), Bash(node:*), Read, Write, Agent
---
Arguments: `$ARGUMENTS`. First token = PR id. **Default is DRY-RUN**; only post if `--post` is present. `--onboard` forces (re)onboarding. CLI = `PRRA_HOME="${CLAUDE_PLUGIN_DATA}" node "${CLAUDE_PLUGIN_ROOT}/src/orchestration/cli.js"` (run from any directory; JSON on stdout; all state — `.env`, `runs/`, `context-bank/` — lives under `${CLAUDE_PLUGIN_DATA}`; read-only config under `${CLAUDE_PLUGIN_ROOT}/config`). Subagents are named `pr-review-agent:<agent>`. Never approve/decline/merge, never modify source, never run PR code. Do not narrate; report only the final summary.

1. `config check` — if it fails, stop, tell the user which env vars are missing, and point them to `/pr-review-agent:setup`.
2. `pr fetch <id>` → run dir `runs/<repoId>/pr-<id>/` (pr.json, diff.patch, comments.json, changed-files.json). Note `repoId` and head commit.
3. Context bank: if `context-bank/repositories/<repoId>/` is missing or `--onboard`: spawn `repository-intelligence` (model sonnet; opus if scan shows >3000 files or >6 modules) with repo checkout path (ask the user for it once if not in `config`/cwd git remote matching repoId), then `context lint`. Else `context stale --repo-path <p>`; if stale modules, spawn `repository-intelligence` in `modules:[...]` mode for only those. No checkout available → proceed with existing bank and flag staleness in the summary.
4. `context retrieve --pr <id>` → `context.md`. If it reports `truncated` or `conflicts`, optionally spawn `context-retrieval` (haiku).
5. Model choice: read `${CLAUDE_PLUGIN_ROOT}/config/agent-models.json`. Spawn `review-engine` with model `sonnet`, or `opus` if any changed path matches `criticalPathPatterns` or changed lines > `maxChangedLinesForSonnet`. Prompt it with the run-dir paths and output path `findings.json`. For diffs larger than `diffChunkLines`, split by file groups into parallel review-engine runs and merge `findings` (same pr_id/commit_hash).
6. `review validate <id> --findings runs/.../findings.json` (deterministic: schema, file/line vs diff, stale commit, duplicates). 
7. If accepted findings exist: spawn `review-quality` (sonnet); apply its `keep:false` drops/severity downgrades by editing `validated.json`. If any accepted P0/P1 SECURITY finding came from a sonnet pass, re-verify just those with an `opus` review-quality run.
8. `review publish <id> --dry-run` (or `--post` if requested). Show the user: findings table (severity, file:line, title), rejected counts by reason, summary text, and what was/wasn't posted.
9. `review learn <id>`; if it reports durable architectural changes, spawn `repository-intelligence` for those modules only.

---
description: First-time setup for the Bitbucket PR review plugin (workspace, repo, token). Usage: /pr-review-agent:setup [PR_ID]
argument-hint: [PR_ID]
allowed-tools: Bash(PRRA_HOME=*)
---
Arguments: `$ARGUMENTS` (optional PR id used to verify the token). Never ask for the token in chat and never print it or read `.env`.

Plugin data dir (state and `.env` live here): `${CLAUDE_PLUGIN_DATA}`
CLI: `PRRA_HOME="${CLAUDE_PLUGIN_DATA}" node "${CLAUDE_PLUGIN_ROOT}/src/orchestration/cli.js"`

1. Run `<CLI> config check` (add `--ping <PR_ID>` if an id was given). If it passes, report the workspace/repo/auth shown and stop.
2. If it fails, give the user these two options with the real paths filled in, exactly as below, and wait:

   **A. In a separate terminal (recommended; hidden token prompt)** — run from inside a clone of the repo you want to review so workspace/repo are pre-filled:
   `PRRA_HOME="${CLAUDE_PLUGIN_DATA}" node "${CLAUDE_PLUGIN_ROOT}/src/orchestration/cli.js" config init`
   It asks: flavor (cloud|datacenter), base URL (Data Center only), workspace / project key, repo slug, username/email (blank for an access token), and the token (hidden).

   **B. Environment variables** — export these in the shell you start Claude Code from (or in `~/.bashrc`/`~/.zshrc`), then restart Claude Code: `BITBUCKET_WORKSPACE`, `BITBUCKET_REPO`, `BITBUCKET_TOKEN`; Data Center also `BITBUCKET_FLAVOR=datacenter` and `BITBUCKET_BASE_URL`; Atlassian API tokens/app passwords also `BITBUCKET_USER`.

3. When the user says they are done, run step 1 again and report pass/fail. On failure, show the error (it names the missing variables) — never the token.

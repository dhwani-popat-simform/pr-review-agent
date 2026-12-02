---
description: First-time setup for the Bitbucket PR review plugin (workspace, repo, token). Usage: /pr-review-agent:setup
allowed-tools: Bash(PRRA_HOME=*)
---
Do not ask the user for the token in chat and never print it. Steps:

1. Run `PRRA_HOME="${CLAUDE_PLUGIN_DATA}" node "${CLAUDE_PLUGIN_ROOT}/src/orchestration/cli.js" config check`. If it succeeds, say setup is already complete and stop.
2. Otherwise tell the user to run this themselves, exactly as written (the `!` runs it in this session and the token prompt is hidden). It guesses workspace/repo from the git remote of the current directory:

   `! PRRA_HOME="${CLAUDE_PLUGIN_DATA}" node "${CLAUDE_PLUGIN_ROOT}/src/orchestration/cli.js" config init`

   Token to paste when asked: Bitbucket Cloud → Repository/Workspace settings → Access tokens (scopes: Pull requests: Read, plus Write only if they will use `--post`); Data Center → Personal settings → HTTP access tokens.
3. After they confirm, run run `config check` again and report pass/fail.

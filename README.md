# Bitbucket PR Review Agent

`/review-pr <PR_ID>` reviews a Bitbucket pull request using repository-specific knowledge (the **Context Bank**), validates every finding in code, and posts inline comments plus one summary. **Dry-run is the default.** It never approves, declines or merges, never edits source or pushes, and never executes PR code.

## How it works

Deterministic code does the mechanics; Claude subagents do the judgement.

```
/review-pr <id>
  config check → pr fetch → (onboard/refresh context) → context retrieve
  → review-engine (sonnet; opus on critical paths) → review validate (code)
  → review-quality (sonnet) → review publish (--dry-run | --post) → review learn
```

- `src/bitbucket` — REST client for Bitbucket **Cloud 2.0** and **Data Center 1.0** behind one interface, unified-diff parser. The client has no approve/decline/merge/edit methods.
- `src/review` — schema, validation (file/line vs diff, stale commit, duplicates, limits), comment formatting, publishing.
- `src/context` — Context Bank store, repo scan, lint, freshness, budgeted retrieval, review history.
- `src/orchestration/cli.js` — the CLI the command drives (JSON on stdout, logs on stderr).
- `agents/*` — eight agent definitions; `commands/review-pr.md` — the command; `config/` — models, guidelines, severity rules.
- `engineering/` — specs, contracts, decisions, progress. Start at `INTERFACE_CONTRACTS.md`; where it differs from code, the code is authoritative.

## Setup

Requires Node ≥ 22; no dependencies to install. Install as a plugin (below) or run `claude --plugin-dir .` from this directory.

Credentials come only from the environment:

| Variable | Meaning |
|---|---|
| `BITBUCKET_BASE_URL` | e.g. `https://bitbucket.org` or your Data Center URL |
| `BITBUCKET_FLAVOR` | `cloud` or `datacenter` (inferred from the host if unset) |
| `BITBUCKET_WORKSPACE` | Cloud workspace, or Data Center project key |
| `BITBUCKET_REPO` | repository slug |
| `BITBUCKET_TOKEN` | access token (bearer); with `BITBUCKET_USER` set, basic auth is used |

You can instead put them in a `.env` file in the project root (git-ignored). The CLI loads only `BITBUCKET_*`/`PRRA_*` keys from it and never overrides variables already set in the shell.

Use a least-privilege token: read for pull requests, plus comment write only if you will use `--post`.

Optional overrides: `PRRA_BANK_ROOT`, `PRRA_RUNS_DIR`, `PRRA_MOCK_DIR` (flags `--bank-root`, `--runs-dir`, `--mock-fixture`).

## Use

```
/review-pr 123              # dry-run: shows findings, posts nothing
/review-pr 123 --post       # posts inline comments + summary
/review-pr 123 --onboard    # force (re)onboarding of the repo's Context Bank first
```

CLI directly (`npm run review -- <command>`):
`config check [--ping <id>]` · `pr fetch <id>` · `context scan <path>` · `context init (--remote <url> | --repo-id <id>) --repo-path <p>` · `context lint` · `context stale --repo-path <p>` · `context retrieve --pr <id> [--budget n]` · `review validate <id> --findings <file> [--max-inline n]` · `review publish <id> [--dry-run | --post]` · `review learn <id>`.

Exit codes: 0 ok, 1 runtime error, 2 usage/config error, 3 invalid input data (bad findings, PR id mismatch, PR head moved since validation).

Offline demo/testing: `--mock-fixture <dir>` swaps the Bitbucket client for a file-backed fake (reads `pr.json`, `diff.patch`, `comments.json`, `commits.json`; records writes to `writes.jsonl`).

## Context Bank

`context-bank/repositories/<repoId>/` where `repoId` = `<workspace>__<repo>` (lowercase). Each repo is isolated; retrieval never reads another repo's directory. Knowledge docs carry a provenance comment per entry (category, scope, sources, commit, verified time, confidence, confirmed/inferred) that `context lint` enforces. Retrieval selects only affected modules plus one hop of dependencies within a character budget, and flags stale or conflicting entries. Review history lives in `review-history/*.jsonl`. A worked example is `demo__pr-review-agent`.

## Tests

`npm test` — 159 tests: unit tests per module, CLI tests, and end-to-end/adversarial tests that drive the real client against an in-process fake Bitbucket (Cloud and Data Center routes). Do not run `node --test <directory>` on Node 22.

## Known limits

- **Not verified against a live Bitbucket.** The e2e fake mirrors the client's own assumptions. Unverified (marked `// UNVERIFIED:` in `src/bitbucket/client.js`): Cloud diff redirect and auth header, the Data Center `.diff` endpoint (7.x+) and JSON diff shape, Data Center anchor `fromHash`/`toHash` semantics, epoch-millisecond timestamps, and the ssh-remote → https base URL mapping.
- **Atlassian MCP is not used.** The configured servers were unauthenticated and are Jira/Confluence oriented; no Bitbucket PR tool was verified.
- **Dedupe markers are forgeable** by any PR commenter (see `engineering/DECISIONS.md` D9); the bot's author id is not checked.
- Comment model has no reply/resolved fields, so `review learn` flags human feedback by same path and line only, as `unverified`; it never treats a resolved or rejected comment as automatically right or wrong.
- The `repoId` `__` encoding is not fully injective for names containing `_-_` or edge underscores.
- `severity-rules.yaml` and `diffChunkLines` guide the command's prompts; code enforces only the P0–P3 enum.
- LLM stages (onboarding, review, quality pass) were exercised only for onboarding the demo repo; no end-to-end model review of a real PR has been run.

## Install as a plugin

```
/plugin marketplace add /path/to/pr-review-agent     # or a git URL once pushed
/plugin install pr-review-agent@simform-tools
```

Then run `/pr-review-agent:setup` once (walks you through workspace, repo and token), then `/pr-review-agent:review-pr <id>`. Credentials, `runs/` and the Context Bank are stored in the plugin data dir (`PRRA_HOME`, set by the command to `${CLAUDE_PLUGIN_DATA}`), so plugin updates don't wipe them. Create the `.env` there with `PRRA_HOME=<data dir> node <plugin>/src/orchestration/cli.js config init`, or export `BITBUCKET_*` in your shell. Try without installing: `claude --plugin-dir .`.

# Bitbucket PR Review Agent

A Claude Code plugin that reviews Bitbucket pull requests using repository-specific knowledge (the **Context Bank**), validates every finding in code, and can post inline comments plus one summary. **Dry-run is the default.** It never approves, declines or merges, never edits source or pushes, and never executes PR code.

Supports Bitbucket **Cloud** and **Data Center**.

## Quick start

Requires [Claude Code](https://claude.com/claude-code) and Node ≥ 22. There are no dependencies to install.

**1. Install**

```
/plugin marketplace add dhwani-popat-simform/pr-review-agent
/plugin install pr-review-agent@simform-tools
```

**2. Create a Bitbucket token** (least privilege)

- Cloud: Repository or Workspace settings → Access tokens. Scope: *Pull requests: Read*, plus *Write* only if you will use `--post`.
- Data Center: Personal settings → HTTP access tokens, with the equivalent read (and optionally comment) permission.

**3. Configure, once**

```
/pr-review-agent:setup
```

It checks your configuration and, if anything is missing, tells you to run an interactive `config init` with `!`. That asks for workspace, repo and token (the token prompt is hidden) and saves them to a `.env` in the plugin's data directory with owner-only permissions. Nothing is sent to or stored in this repo.

**4. Review a PR**

```
/pr-review-agent:review-pr 123              # dry-run: shows findings, posts nothing
/pr-review-agent:review-pr 123 --post       # posts inline comments + one summary
/pr-review-agent:review-pr 123 --onboard    # force (re)building the repo's Context Bank first
```

The first review of a repo builds its Context Bank, which takes longer. Later reviews reuse and incrementally refresh it.

## What you get from a review

A table of findings (severity P0–P3, `file:line`, title), counts of findings rejected by validation and why, and the summary text. In dry-run mode nothing is posted; with `--post` the inline comments and summary are posted to the PR. Re-running on the same PR does not duplicate comments already posted.

## Where your data lives

Everything the plugin creates stays on your machine, in the plugin data directory (`~/.claude/plugins/data/<plugin-id>/`), which survives plugin updates:

| Path | Contents |
|---|---|
| `.env` | your `BITBUCKET_*` settings and token |
| `context-bank/repositories/<repoId>/` | per-repo knowledge built from your repositories |
| `runs/<repoId>/pr-<id>/` | fetched PR data and findings for each review |

Each user builds their own Context Bank; none is shipped with the plugin (apart from a demo example).

## Configuration

Credentials come from the environment or from the `.env` above. Variables already set in your shell take precedence over `.env`.

| Variable | Meaning |
|---|---|
| `BITBUCKET_BASE_URL` | e.g. `https://bitbucket.org` or your Data Center URL |
| `BITBUCKET_FLAVOR` | `cloud` or `datacenter` (inferred from the host if unset) |
| `BITBUCKET_WORKSPACE` | Cloud workspace, or Data Center project key |
| `BITBUCKET_REPO` | repository slug |
| `BITBUCKET_TOKEN` | access token (bearer); with `BITBUCKET_USER` set, basic auth is used |

Optional overrides: `PRRA_BANK_ROOT`, `PRRA_RUNS_DIR`.

Model choice, escalation rules and limits are in `config/agent-models.json`; review guidelines and severity rules are in `config/review-guidelines.md` and `config/severity-rules.yaml`.

## How it works

Deterministic code does the mechanics; Claude subagents do the judgement.

```
/review-pr <id>
  config check → pr fetch → (onboard/refresh context) → context retrieve
  → review-engine (sonnet; opus on critical paths) → review validate (code)
  → review-quality (sonnet) → review publish (--dry-run | --post) → review learn
```

- `src/bitbucket`: REST client for Bitbucket Cloud 2.0 and Data Center 1.0 behind one interface, plus a unified-diff parser. The client has no approve/decline/merge/edit methods.
- `src/review`: schema, validation (file/line vs diff, stale commit, duplicates, limits), comment formatting, publishing.
- `src/context`: Context Bank store, repo scan, lint, freshness, budgeted retrieval, review history.
- `src/orchestration/cli.js`: the CLI the commands drive (JSON on stdout, logs on stderr).
- `agents/`: agent definitions. `commands/`: the plugin's slash commands. `config/`: models, guidelines, severity rules.
- `engineering/`: specs, contracts and decisions. Start at `INTERFACE_CONTRACTS.md`; where it differs from code, the code is authoritative.

## Context Bank

`repoId` is `<workspace>__<repo>` (lowercase). Each repo is isolated; retrieval never reads another repo's directory. Knowledge docs carry a provenance comment per entry (category, scope, sources, commit, verified time, confidence, confirmed/inferred) that `context lint` enforces. Retrieval selects only affected modules plus one hop of dependencies within a character budget, and flags stale or conflicting entries. Review history is stored per repo in `review-history/*.jsonl`.

## Troubleshooting

- **"config check" fails / missing variables:** run `/pr-review-agent:setup`, or export the `BITBUCKET_*` variables in your shell before starting Claude Code.
- **401 / 403 from Bitbucket:** the token is wrong, expired, or lacks pull-request read (or comment write for `--post`).
- **"PR head moved since validation":** the PR got new commits mid-review. Re-run the review.
- **Stale or missing repo knowledge:** pass `--onboard`, or make sure a local checkout of the repo is available when asked.

## Known limits

- **Not verified against a live Bitbucket.** The e2e fake mirrors the client's own assumptions. Unverified (marked `// UNVERIFIED:` in `src/bitbucket/client.js`): Cloud diff redirect and auth header, the Data Center `.diff` endpoint (7.x+) and JSON diff shape, Data Center anchor `fromHash`/`toHash` semantics, epoch-millisecond timestamps, and the ssh-remote → https base URL mapping.
- **Atlassian MCP is not used.** No Bitbucket PR tool was verified there.
- **Dedupe markers are forgeable** by any PR commenter (see `engineering/DECISIONS.md` D9); the bot's author id is not checked.
- The comment model has no reply/resolved fields, so `review learn` flags human feedback by same path and line only, as `unverified`.
- The `repoId` `__` encoding is not fully injective for names containing `_-_` or edge underscores.
- `severity-rules.yaml` and `diffChunkLines` guide the command's prompts; code enforces only the P0–P3 enum.
- LLM stages were exercised only for onboarding the demo repo; no end-to-end model review of a real PR has been run.

## Development

Run from a clone without installing: `claude --plugin-dir .` from the repo root. Validate the manifest with `claude plugin validate .`.

Outside the plugin, the CLI can be driven directly (`npm run review -- <command>`); with `PRRA_HOME` unset, state is kept in the repo root (git-ignored):

`config init|check [--ping <id>]` · `pr fetch <id>` · `context scan <path>` · `context init (--remote <url> | --repo-id <id>) --repo-path <p>` · `context lint` · `context stale --repo-path <p>` · `context retrieve --pr <id> [--budget n]` · `review validate <id> --findings <file> [--max-inline n]` · `review publish <id> [--dry-run | --post]` · `review learn <id>`.

Exit codes: 0 ok, 1 runtime error, 2 usage/config error, 3 invalid input data (bad findings, PR id mismatch, PR head moved since validation).

Offline demo/testing: `--mock-fixture <dir>` (or `PRRA_MOCK_DIR`) swaps the Bitbucket client for a file-backed fake.

`npm test` runs 164 tests (unit, CLI, and end-to-end against an in-process fake Bitbucket). Do not run `node --test <directory>` on Node 22. A real `.env` in the repo root can make the e2e tests fail with 401s; move it aside when testing.

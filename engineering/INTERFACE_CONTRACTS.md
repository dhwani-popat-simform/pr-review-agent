# Interface Contracts (source of truth for all agents)

Stack: Node 22, ESM (`"type":"module"`), **zero runtime dependencies**, tests via `node --test`.
All modules are pure/deterministic. LLM reasoning happens only in Claude Code subagents; they exchange data with code via JSON/MD files under `runs/` and `context-bank/`.

## Types (JSDoc-level)

```
PR       {id:number,title,description,author,state,sourceBranch,destBranch,sourceCommit,destCommit,url}
Commit   {hash,message,author,date}
Comment  {id,text,path:string|null,line:number|null,author,createdOn,deleted:boolean}
Finding  {file,line:int>=1,severity:'P0'|'P1'|'P2'|'P3',category:'BUG'|'SECURITY'|'PERFORMANCE'|'RELIABILITY'|'ARCHITECTURE'|'TESTING',
          title,description,impact,suggestion, confidence?:'high'|'medium', evidence?:string}
ReviewOutput {pr_id:number,commit_hash:string,summary:string,findings:Finding[]}
ParsedDiff {files:[{path,oldPath|null,status:'added'|'modified'|'deleted'|'renamed',binary:boolean,
            hunks:[{oldStart,oldLines,newStart,newLines,lines:[{type:'add'|'del'|'ctx',oldLine|null,newLine|null,text}]}]}]}
RepoRef  {flavor:'cloud'|'datacenter',baseUrl,workspace,repoSlug}   // DC: workspace = project key
```

## src/bitbucket  (owner: Bitbucket Integration Agent)

- `config.js`: `loadConfig(env=process.env) -> {flavor,baseUrl,workspace,repoSlug,auth:{type:'bearer'|'basic',token,user?}}`. Env: `BITBUCKET_FLAVOR` (cloud|datacenter; default cloud if host is bitbucket.org), `BITBUCKET_BASE_URL`, `BITBUCKET_WORKSPACE` (DC: project key), `BITBUCKET_REPO`, `BITBUCKET_TOKEN`, optional `BITBUCKET_USER` (→ basic auth, Cloud API token). Throws `ConfigError` listing missing vars. Also `repoRefFromRemoteUrl(url)` for git remotes (ssh/https, cloud & DC). Never logs secrets.
- `client.js`: `createClient(config, {fetch=globalThis.fetch}) -> Client` with async methods
  `getPR(id)->PR`, `getDiff(id)->string` (unified diff), `getCommits(id)->Commit[]`, `listComments(id)->Comment[]` (all pages),
  `postInlineComment(id,{path,line,text,commitHash})->{id}` (new-file side), `postSummary(id,text)->{id}`.
  Cloud = REST 2.0 (`/2.0/repositories/{ws}/{repo}/pullrequests/...`), DC = REST 1.0 (`/rest/api/1.0/projects/{ws}/repos/{repo}/pull-requests/...`). DC diff comes from `.diff` endpoint as unified text (or JSON diff converted to unified text — document which). Errors: `BitbucketError{status,endpoint}` (no secrets). Retries: 429/5xx with backoff, max 3. Client has NO method that approves/declines/merges/edits source (hard requirement).
- `diff.js`: `parseDiff(text)->ParsedDiff`; `commentableLines(parsed)->Map<path,Set<number>>` (new-side add+ctx lines); `lineText(parsed,path,line)->string|null`.

## src/review  (owner: Review Engine Agent)

- `schema.js`: `validateReviewOutput(obj)->{ok,errors:string[],value}` (strict enums, types, non-empty strings, line int ≥1, trims, rejects unknown severity); `SEVERITIES`, `CATEGORIES`; `fingerprint(finding,{repoId,lineText})->string` = first 16 hex of sha1(repoId|file|category|normalizedTitle|normalizedLineText) (line-number independent so it survives rebases/commits).
- `validate.js`: `validateFindings({review,parsedDiff,existingComments,history,headCommit,repoId,maxInline=25})->{accepted:[Finding+{fingerprint}],rejected:[{finding,reason,detail}]}`.
  Reasons (exact strings): `SCHEMA`, `STALE_COMMIT`, `FILE_NOT_IN_DIFF`, `LINE_NOT_IN_DIFF`, `DUPLICATE_EXISTING` (fingerprint marker or same path+line+similar title in existing comments), `DUPLICATE_HISTORY` (same fingerprint already posted for this PR or in rejected-findings.jsonl), `DUPLICATE_BATCH`, `LOW_CONFIDENCE` (confidence==='low'), `OVER_LIMIT` (keep highest severity first). `STALE_COMMIT` if `review.commit_hash !== headCommit`.
- `format.js`: `formatInlineComment(finding)->string` (ends with marker `\n\n<sub>prra:fp=<fingerprint></sub>`; text neutralises `prra:`, rendered size capped at 30000 chars by truncating fields; markers are recognised only as a comment's last line), `formatSummary({review,accepted,rejected,dryRun})->string` (total, severity breakdown table, major concerns = P0/P1 titles, observations, marker `prra:summary:<commit>`).
- `publish.js`: `publishReview({client,prId,review,accepted,rejected,dryRun,repoId,historyDir})->{dryRun,posted:[{fingerprint,commentId?}],summaryCommentId?,errors:[]}`. Dry-run performs ZERO write calls. In post mode re-lists comments and skips findings whose fp marker already exists (`skipped`). Skips a summary already posted for the same commit marker (checked via `client.listComments`). Records posted findings via `context/history.js`. Partial failure → continues, reports errors.

## src/context  (owner: Repository Intelligence / Context Bank Agent)

Layout per `context-bank/repositories/<repoId>/` (see spec). `repoId` = `repoIdFromParts(ws,repo)` = `<workspace>__<repo>` lowercased, `__` inside a component encoded `_-_` (stable, derived from remote). Isolation: every function takes `repoId` and refuses path traversal; never reads another repo's dir.
- `store.js`: `repoDir(root,repoId)`, `initRepo({root,repoId,remote,commit})` (creates only non-empty scaffolding: `metadata/manifest.json`, `metadata/context-version.json`, `review-history/*.jsonl`), `readManifest`, `writeManifest`.
  `manifest.json`: `{repoId,remote,languages:[],frameworks:[],commit,onboardedAt,contextVersion,modules:[{name,paths:[prefix],doc,commit,verifiedAt,status:'fresh'|'stale'}],moduleDeps:{<module>:[<module>]},docs:[{file,commit,verifiedAt}]}`.
- `scaffold.js`: deterministic facts for onboarding (NO LLM): `scanRepo(repoPath)->{languages,frameworks,manifestsFound,topLevelDirs,candidateModules:[{name,paths,fileCount}],docsFound:[...],testDirs,commit}`; honors .gitignore-ish skips (node_modules, dist, .git, build, vendor), caps at 5000 files.
- `lint.js`: `lintRepoContext(root,repoId)->{ok,problems[]}` — checks entries carry metadata comment: `<!-- kb: category=<c>; scope=<s>; sources=<path:line,..>; commit=<hash>; verified=<ISO>; confidence=high|medium|low; status=confirmed|inferred -->` directly above each `###` entry; flags empty docs, missing manifest.
- `freshness.js`: `staleness({manifest,headCommit,changedSince:string[]})->{staleModules:string[],unknownFiles:string[],fullReanalysis:boolean}` (full only if >40% of modules stale or manifest/commit missing); `markStale(root,repoId,modules)`; `markFresh(root,repoId,modules,commit)`. `changedFilesSince(repoPath,fromCommit,toCommit)` via `git diff --name-only`.
- `retrieve.js`: `retrieveContext({root,repoId,changedFiles,budgetChars=12000,headCommit?})->{markdown,modules,sources:[file],stale:[module],conflicts:[string],truncated:boolean}`. Always: repository-profile + coding-standards (trimmed). Then per affected module (longest-prefix match) its `context.md`, then docs of dependency modules (1 hop via moduleDeps), api-contracts/database-schema only if changed files hit matching module/paths or filenames (`*.sql`,`migrations`,`openapi`, etc.), then up to 10 relevant `rejected-findings.jsonl` false-positive patterns for those files. Hard budget; prioritised truncation. Never loads whole bank. Behind interface `Retriever {retrieve(query)}` so semantic search can replace it later.
- `history.js`: `appendFinding(root,repoId,record)` (findings.jsonl: `{ts,prId,commit,fingerprint,file,line,severity,category,title,status:'posted'|'dry-run'}`), `recordFeedback(root,repoId,{fingerprint,verdict:'accepted'|'rejected',reason,source})` (→ accepted-feedback.jsonl / rejected-findings.jsonl), `readHistory(root,repoId)->{findings,accepted,rejected}`, `postedFingerprints(root,repoId,prId)->Set`.

## src/orchestration  (owner: Orchestration/Integration — main agent or Integration subagent)

`cli.js` (`node src/orchestration/cli.js <cmd>`), all output JSON to stdout, human logs to stderr:
- `config check` — validates env, prints flavor/repo (no secrets), tries `getPR` optional `--ping <id>`.
- `pr fetch <id>` → writes `runs/<repoId>/pr-<id>/{pr.json,diff.patch,comments.json,commits.json,changed-files.json}`; prints paths + counts + head commit.
- `context scan <repoPath>` | `context init --remote <url> --repo-path <p>` | `context lint` | `context stale --repo-path <p>` | `context retrieve --pr <id>` → writes `runs/.../context.md`.
- `review validate <id> --findings <file>` → writes `validated.json` (accepted/rejected with reasons). Exit 3 if `review.pr_id` != PR id.
- `review publish <id> [--dry-run|--post]` (default dry-run; `--post` required for writes) → writes `publish-report.json`. `--post` re-fetches the PR and exits 3 ("PR head moved; re-run pr fetch + validate") if head != validated.headCommit.
- `review learn <id>` → records outcome into history, flags durable changes for Repository Intelligence agent.

## Agent ↔ file handoffs (per PR run dir `runs/<repoId>/pr-<id>/`)
`pr.json, diff.patch, comments.json, context.md` (inputs) → `findings.json` (ReviewOutput, produced by Review Engine agent) → `validated.json` → `publish-report.json`.

## Notes
- `config/agent-models.json#limits.diffChunkLines` and `contextBudgetChars` are consumed by the `/review-pr` command prompt (chunking), not by src/. Retrieval budget is passed via `--budget`.
- `context init` accepts `--repo-id` instead of `--remote` (remote stored as null).
- Comment model lacks `parentId`/`resolved`; `review learn` uses a same path+line heuristic (known limitation).

# API contracts

<!-- kb: category=api-contract; scope=src/bitbucket; sources=engineering/INTERFACE_CONTRACTS.md:22-27,src/bitbucket/client.js:197-262; commit=none; verified=2026-12-01T07:20:00Z; confidence=high; status=confirmed -->
### Bitbucket client interface
`createClient(config,{fetch,sleep})` -> getPR, getDiff, getCommits, listComments (all pages), postInlineComment(id,{path,line,text,commitHash,lineType,fromHash}), postSummary. Cloud uses REST 2.0, Data Center REST 1.0. 429/5xx are retried with backoff (max 3); requests to foreign origins are refused. DC inline-comment hash semantics are marked UNVERIFIED in code (client.js:239).

<!-- kb: category=api-contract; scope=src/review; sources=engineering/INTERFACE_CONTRACTS.md:6-18,src/review/validate.js:53-56; commit=none; verified=2026-12-01T07:20:00Z; confidence=high; status=confirmed -->
### Finding / ReviewOutput / validation result contracts
ReviewOutput {pr_id, commit_hash, summary, findings[]}; Finding {file,line>=1,severity,category,title,description,impact,suggestion,confidence?,evidence?}. `validateFindings({review,parsedDiff,existingComments,history,headCommit,repoId,maxInline=25})` -> {accepted,rejected}; rejection reasons: SCHEMA, STALE_COMMIT, LOW_CONFIDENCE, FILE_NOT_IN_DIFF, LINE_NOT_IN_DIFF, DUPLICATE_EXISTING, DUPLICATE_HISTORY, DUPLICATE_BATCH, OVER_LIMIT.

# Module src-bitbucket

<!-- kb: category=module; scope=src-bitbucket; sources=src/bitbucket/config.js:21-45; commit=none; verified=2026-12-01T07:20:00Z; confidence=high; status=confirmed -->
### Config loading
`loadConfig(env)` reads BITBUCKET_FLAVOR/BASE_URL/WORKSPACE/REPO/TOKEN/USER. Flavor defaults to cloud (base URL https://bitbucket.org) unless a non-cloud host implies datacenter. Missing vars raise ConfigError listing them. BITBUCKET_USER switches auth from bearer to basic.

<!-- kb: category=module; scope=src-bitbucket; sources=src/bitbucket/client.js:1-9,src/bitbucket/client.js:37-41,src/bitbucket/client.js:68-70; commit=none; verified=2026-12-01T07:20:00Z; confidence=high; status=confirmed -->
### Client safety and retries
Client deliberately has no approve/decline/merge/edit operations. Requests to a foreign origin are refused; 429 and 5xx are retried (max retries, Retry-After honored); errors expose status and endpoint only.

<!-- kb: category=module; scope=src-bitbucket; sources=src/bitbucket/diff.js:75-110,src/bitbucket/diff.js:182-206; commit=none; verified=2026-12-01T07:20:00Z; confidence=high; status=confirmed -->
### Diff parsing
`parseDiff(text)` returns files with path/oldPath/status (added|modified|deleted|renamed)/binary/hunks with typed lines carrying oldLine/newLine. Helpers: commentableLines, lineText, lineTypeAt. Only new-side add and context lines are commentable.

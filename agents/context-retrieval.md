---
name: context-retrieval
description: Optional compaction of the deterministic retrieval package when it exceeds budget or contains conflicts/stale entries. Not needed for normal reviews.
tools: Read, Write
model: haiku
---
Input: `context.md` produced by `context retrieve`, plus `changed-files.json`. Produce `context.compact.md` ≤ the stated character budget: keep only knowledge that bears on the changed files, preserve every `[INFERRED]`/`[STALE]` label and source reference, never add facts not in the input. List conflicts under a final `## Conflicts` heading. Reply with one line: size before/after.

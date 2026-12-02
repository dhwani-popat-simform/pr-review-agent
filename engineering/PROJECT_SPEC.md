# Project Spec — Bitbucket PR Review Agent

Goal: `/review-pr <PR_ID>` reviews a Bitbucket PR using repository-specific knowledge (Context Bank), validates findings deterministically, and publishes inline comments + one summary (or dry-run). Never approves/declines/merges, never edits source or pushes, never executes PR code.

## Principles
- Deterministic code for everything mechanical (API, diff parsing, line validation, dedupe, retrieval, freshness); LLM only for judgement (onboarding analysis, review, optional context compaction).
- Max quality per token: retrieval-scoped context, Haiku/Sonnet by default, Opus only for escalation (P0/security/auth/payment/migration paths, or large diffs).
- Zero runtime deps; credentials only via env.

## Context Bank layers
Static (architecture/rules/APIs/conventions) · Historical (review-history/*.jsonl) · Runtime (PR diff + retrieved package). Kept in separate files, never merged.

## Environment facts (Phase 0, verified 2026-12-01)
- Claude Code 2.1.333, Node 22.23, Python 3.12, git 2.43. Dir not a git repo.
- Atlassian MCP servers (claude.ai Atlassian MCP / Rovo / Rovo 2 / plugin atlassian) are installed but **unauthenticated**: only `authenticate` tools visible. No Bitbucket PR tool verified. Atlassian Rovo MCP is Jira/Confluence oriented → Bitbucket access implemented via REST adapter (Cloud 2.0 + Data Center 1.0). MCP stays optional/unverified.
- No Bitbucket credentials in env (BITBUCKET_* unset).

## Out of scope (initial)
Webhook/CI automation, vector DB, auto-approve.

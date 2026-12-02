#!/usr/bin/env node
// PR review orchestration CLI. JSON on stdout, logs on stderr. Default is dry-run; --post required for writes.
// Exit codes: 0 ok, 1 runtime error, 2 usage/config error, 3 invalid input data.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs, UsageError, InputError } from '../utils/args.js';
import { loadDotenv } from '../utils/env.js';
import { guessFromRemote, resolveDefaults, validateSettings, writeEnvFile, createPrompter } from '../utils/init.js';
import { createMockClient } from './mock-client.js';
import { loadConfig, ConfigError } from '../bitbucket/config.js';
import { createClient, redactSecrets, secretsOf } from '../bitbucket/client.js';
import { parseDiff, lineTypeAt } from '../bitbucket/diff.js';
import { validateFindings } from '../review/validate.js';
import { publishReview } from '../review/publish.js';
import { fingerprintOf } from '../review/format.js';
import {
  DEFAULT_ROOT, repoDir, repoIdFromRemote, repoIdFromParts, initRepo, readManifest, validateRepoId,
} from '../context/store.js';
import { FileRetriever } from '../context/retrieve.js';
import { readHistory, postedFingerprints, appendFinding } from '../context/history.js';
import { scanRepo } from '../context/scaffold.js';
import { lintRepoContext } from '../context/lint.js';
import { staleness, changedFilesSince, moduleForFile } from '../context/freshness.js';

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
// Mutable state (runs, context bank, .env) lives in PRRA_HOME when set (the plugin sets it to its data dir), else in the project root.
const dataDir = (env) => (env.PRRA_HOME ? path.resolve(env.PRRA_HOME) : PROJECT_ROOT);
const log = (...a) => process.stderr.write(redactSecrets(a.join(' '), secretsOf(tokenAuth(process.env))) + '\n');
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const writeJson = (f, o) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(o, null, 2) + '\n'); };

function ctx(flags, env) {
  return {
    flags, env,
    bankRoot: flags['bank-root'] || env.PRRA_BANK_ROOT || (env.PRRA_HOME ? path.join(dataDir(env), 'context-bank', 'repositories') : DEFAULT_ROOT),
    runsRoot: flags['runs-dir'] || env.PRRA_RUNS_DIR || path.join(dataDir(env), 'runs'),
    mockDir: flags['mock-fixture'] || env.PRRA_MOCK_DIR || null,
  };
}

function resolveRepoId(c, { required = true } = {}) {
  if (c.flags['repo-id']) return validateRepoId(c.flags['repo-id']);
  const ws = (c.env.BITBUCKET_WORKSPACE || '').trim();
  const repo = (c.env.BITBUCKET_REPO || '').trim();
  if (ws && repo) return repoIdFromParts(ws, repo);
  if (!required) return null;
  throw new UsageError('Cannot determine repoId: set BITBUCKET_WORKSPACE and BITBUCKET_REPO or pass --repo-id');
}

function getClient(c) {
  if (c.mockDir) return createMockClient(path.resolve(c.mockDir));
  try { return createClient(loadConfig(c.env)); } catch (e) {
    if (e instanceof ConfigError) throw new UsageError(e.message);
    throw e;
  }
}

function prId(pos, i = 2) {
  const id = pos[i];
  if (!/^\d+$/.test(String(id ?? ''))) throw new UsageError('PR id (integer) required');
  return Number(id);
}

function runDir(c, repoId, id) { return path.join(c.runsRoot, repoId, `pr-${id}`); }
function need(file, what) {
  if (!fs.existsSync(file)) throw new UsageError(`${what} not found (${file}); run the earlier step first`);
  return file;
}
const headOf = (pr, commits) => pr.sourceCommit || commits?.[0]?.hash || null;
const changedPaths = (parsed) => parsed.files.filter((f) => !f.binary && f.status !== 'deleted').map((f) => f.path);

// ---- command handlers ----
const commands = {
  // Interactive (or --yes) setup of the Bitbucket env settings. Run it yourself: `! node src/orchestration/cli.js config init`.
  // Values: flag > current env/.env > git remote guess. The token is only ever prompted (hidden) or read from BITBUCKET_TOKEN.
  async 'config init'(c) {
    const envFile = path.resolve(c.flags['env-file'] || path.join(dataDir(c.env), '.env'));
    const guess = guessFromRemote(c.flags['repo-path'] || process.cwd());
    const v = resolveDefaults(c.flags, c.env, guess);
    const interactive = !c.flags.yes && process.stdin.isTTY;
    if (interactive) {
      const p = createPrompter();
      try {
        process.stderr.write(`Writing ${envFile}\n${guess ? 'Pre-filled from your git remote. ' : ''}Press Enter to keep the value in [brackets].\n\n`);
        v.BITBUCKET_FLAVOR = (await p.ask(`Bitbucket flavor (cloud|datacenter) [${v.BITBUCKET_FLAVOR || 'cloud'}]: `, v.BITBUCKET_FLAVOR || 'cloud')).toLowerCase();
        if (v.BITBUCKET_FLAVOR === 'datacenter') v.BITBUCKET_BASE_URL = await p.ask(`Base URL, e.g. https://bitbucket.example.com [${v.BITBUCKET_BASE_URL}]: `, v.BITBUCKET_BASE_URL);
        else v.BITBUCKET_BASE_URL = '';
        v.BITBUCKET_WORKSPACE = await p.ask(`${v.BITBUCKET_FLAVOR === 'datacenter' ? 'Project key' : 'Workspace'} [${v.BITBUCKET_WORKSPACE}]: `, v.BITBUCKET_WORKSPACE);
        v.BITBUCKET_REPO = await p.ask(`Repository slug [${v.BITBUCKET_REPO}]: `, v.BITBUCKET_REPO);
        process.stderr.write('\nToken types: a repository/workspace access token needs no user (bearer auth).\nAn Atlassian API token or app password needs your Bitbucket account email/username below (basic auth).\n');
        v.BITBUCKET_USER = await p.ask(`Username/email, blank for an access token [${v.BITBUCKET_USER}]: `, v.BITBUCKET_USER);
        const tok = await p.ask(`Token ${v.BITBUCKET_TOKEN ? '[keep existing]' : '(input hidden)'}: `, v.BITBUCKET_TOKEN, { secret: true });
        v.BITBUCKET_TOKEN = tok;
      } finally { p.close(); }
    }
    const missing = validateSettings(v);
    if (missing.length) {
      throw new UsageError(`Missing: ${missing.join(', ')}. Run /pr-review-agent:setup (plugin), run 'config init' interactively in a terminal, or pass --workspace/--repo [--flavor --base-url --user] and set BITBUCKET_TOKEN in the environment for --yes.`);
    }
    if (v.BITBUCKET_FLAVOR === 'cloud') v.BITBUCKET_BASE_URL = '';
    writeEnvFile(envFile, v);
    return {
      ok: true, envFile, written: Object.keys(v).filter((k) => v[k]), auth: v.BITBUCKET_USER ? 'basic' : 'bearer',
      next: 'Verify with: config check --ping <PR_ID>  (confirms the token can read that PR)',
    };
  },

  async 'config check'(c, pos) {
    const out = { mock: !!c.mockDir };
    if (!c.mockDir) {
      let cfg;
      try { cfg = loadConfig(c.env); } catch (e) {
        if (e instanceof ConfigError) throw new UsageError(`${e.message}. Run /pr-review-agent:setup (plugin) or 'config init' to set them up, or export the BITBUCKET_* variables in your shell.`);
        throw e;
      }
      Object.assign(out, { flavor: cfg.flavor, baseUrl: cfg.baseUrl, workspace: cfg.workspace, repo: cfg.repoSlug, auth: cfg.auth.type });
    }
    if (c.flags.ping) {
      const pr = await getClient(c).getPR(Number(c.flags.ping));
      out.ping = { ok: true, id: pr.id, title: pr.title };
    }
    out.ok = true;
    return out;
  },

  async 'pr fetch'(c, pos) {
    const id = prId(pos);
    const repoId = resolveRepoId(c);
    const client = getClient(c);
    const [pr, diff, commits, comments] = await Promise.all([
      client.getPR(id), client.getDiff(id), client.getCommits(id), client.listComments(id),
    ]);
    const parsed = parseDiff(diff);
    const dir = runDir(c, repoId, id);
    const head = headOf(pr, commits);
    const changed = parsed.files.map((f) => ({ path: f.path, status: f.status, binary: !!f.binary }));
    fs.mkdirSync(dir, { recursive: true });
    writeJson(path.join(dir, 'pr.json'), pr);
    fs.writeFileSync(path.join(dir, 'diff.patch'), diff);
    writeJson(path.join(dir, 'comments.json'), comments);
    writeJson(path.join(dir, 'commits.json'), commits);
    writeJson(path.join(dir, 'changed-files.json'), { headCommit: head, paths: changedPaths(parsed), files: changed });
    return {
      repoId, prId: id, runDir: dir, headCommit: head,
      counts: { files: changed.length, commits: commits.length, comments: comments.length },
      files: ['pr.json', 'diff.patch', 'comments.json', 'commits.json', 'changed-files.json'].map((f) => path.join(dir, f)),
    };
  },

  async 'context scan'(c, pos) {
    if (!pos[2]) throw new UsageError('usage: context scan <repoPath>');
    return scanRepo(pos[2]);
  },

  async 'context init'(c) {
    const { flags } = c;
    if ((!flags.remote && !flags['repo-id']) || !flags['repo-path']) throw new UsageError('usage: context init (--remote <url> | --repo-id <id>) --repo-path <path>');
    let repoId;
    try { repoId = flags['repo-id'] ? validateRepoId(flags['repo-id']) : repoIdFromRemote(flags.remote); } catch (e) { throw new UsageError(e.message); }
    const scan = scanRepo(flags['repo-path']);
    const r = initRepo({ root: c.bankRoot, repoId, remote: flags.remote ?? null, commit: scan.commit });
    return { repoId, dir: r.dir, commit: scan.commit, scan };
  },

  async 'context lint'(c) {
    const repoId = resolveRepoId(c);
    const r = lintRepoContext(c.bankRoot, repoId);
    return { repoId, ...r };
  },

  async 'context stale'(c) {
    const repoPath = c.flags['repo-path'];
    if (!repoPath) throw new UsageError('usage: context stale --repo-path <path>');
    const repoId = resolveRepoId(c);
    const manifest = readManifest(c.bankRoot, repoId);
    if (!manifest) throw new UsageError(`no manifest for ${repoId}; run context init`);
    let head;
    try { head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoPath, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); } catch (e) {
      throw new UsageError(`cannot read git HEAD in ${repoPath}`);
    }
    let changedSince = [];
    if (manifest.commit && manifest.commit !== head) {
      try { changedSince = changedFilesSince(repoPath, manifest.commit, head); } catch (e) { log('warn: git diff failed:', e.message); }
    }
    return { repoId, manifestCommit: manifest.commit, headCommit: head, changedFiles: changedSince, ...staleness({ manifest, headCommit: head, changedSince }) };
  },

  async 'context retrieve'(c) {
    const id = c.flags.pr;
    if (!/^\d+$/.test(String(id ?? ''))) throw new UsageError('usage: context retrieve --pr <id>');
    const repoId = resolveRepoId(c);
    const dir = runDir(c, repoId, id);
    const cf = readJson(need(path.join(dir, 'changed-files.json'), 'changed-files.json'));
    const budgetChars = c.flags.budget ? Number(c.flags.budget) : 12000;
    const res = new FileRetriever().retrieve({ root: c.bankRoot, repoId, changedFiles: cf.paths, budgetChars, headCommit: cf.headCommit });
    const file = path.join(dir, 'context.md');
    fs.writeFileSync(file, res.markdown + '\n');
    const { markdown, ...meta } = res;
    return { repoId, prId: Number(id), contextFile: file, chars: markdown.length, ...meta };
  },

  async 'review validate'(c, pos) {
    const id = prId(pos);
    const repoId = resolveRepoId(c);
    if (!c.flags.findings) throw new UsageError('usage: review validate <id> --findings <file>');
    const dir = runDir(c, repoId, id);
    let review;
    try { review = JSON.parse(fs.readFileSync(c.flags.findings, 'utf8')); } catch (e) {
      throw new InputError(`findings file unreadable or not valid JSON: ${e.message}`);
    }
    if (!review || typeof review !== 'object' || Array.isArray(review) || !Array.isArray(review.findings) ||
        typeof review.commit_hash !== 'string' || !review.commit_hash.trim()) {
      throw new InputError('findings JSON must be an object with commit_hash (string) and findings (array)');
    }
    if (review.pr_id !== id) throw new InputError(`findings pr_id ${JSON.stringify(review.pr_id)} does not match PR ${id}`);
    const parsed = parseDiff(fs.readFileSync(need(path.join(dir, 'diff.patch'), 'diff.patch'), 'utf8'));
    const pr = readJson(need(path.join(dir, 'pr.json'), 'pr.json'));
    const commits = fs.existsSync(path.join(dir, 'commits.json')) ? readJson(path.join(dir, 'commits.json')) : [];
    const headCommit = headOf(pr, commits);
    // Refresh comments so dedup sees anything posted since `pr fetch`.
    let comments;
    try { comments = await getClient(c).listComments(id); writeJson(path.join(dir, 'comments.json'), comments); } catch (e) {
      if (e instanceof UsageError) throw e;
      log('warn: could not refresh comments, using cached:', e.message);
      comments = readJson(need(path.join(dir, 'comments.json'), 'comments.json'));
    }
    const hist = readHistory(c.bankRoot, repoId);
    const history = new Set([
      ...postedFingerprints(c.bankRoot, repoId, id),
      ...hist.rejected.map((r) => r.fingerprint).filter(Boolean),
    ]);
    const maxInline = c.flags['max-inline'] ? Number(c.flags['max-inline']) : undefined;
    const { accepted, rejected } = validateFindings({
      review, parsedDiff: parsed, existingComments: comments, history, headCommit, repoId, ...(maxInline ? { maxInline } : {}),
    });
    const validated = {
      repoId, prId: id, headCommit,
      review: { pr_id: review.pr_id, commit_hash: review.commit_hash, summary: review.summary ?? '' },
      accepted, rejected,
    };
    const file = path.join(dir, 'validated.json');
    writeJson(file, validated);
    const reasons = {};
    for (const r of rejected) reasons[r.reason] = (reasons[r.reason] ?? 0) + 1;
    return { repoId, prId: id, validatedFile: file, accepted: accepted.length, rejected: rejected.length, rejectedByReason: reasons };
  },

  async 'review publish'(c, pos) {
    const id = prId(pos);
    if (c.flags.post && c.flags['dry-run']) throw new UsageError('--post and --dry-run are mutually exclusive');
    const dryRun = !c.flags.post;
    const repoId = resolveRepoId(c);
    const dir = runDir(c, repoId, id);
    const v = readJson(need(path.join(dir, 'validated.json'), 'validated.json'));
    const parsed = parseDiff(fs.readFileSync(need(path.join(dir, 'diff.patch'), 'diff.patch'), 'utf8'));
    const real = getClient(c);
    if (!dryRun) {
      // Refuse to post findings validated against a commit that is no longer the PR head.
      const pr = await real.getPR(id);
      const live = headOf(pr, pr.sourceCommit ? null : await real.getCommits(id));
      if (live !== v.headCommit) throw new InputError('PR head moved; re-run pr fetch + validate');
    }
    const client = {
      listComments: (...a) => real.listComments(...a),
      postInlineComment(pid, args) {
        if (dryRun) throw new Error('write blocked: dry-run');
        return real.postInlineComment(pid, { ...args, lineType: lineTypeAt(parsed, args.path, args.line) ?? undefined });
      },
      postSummary(...a) {
        if (dryRun) throw new Error('write blocked: dry-run');
        return real.postSummary(...a);
      },
    };
    const result = await publishReview(
      { client, prId: id, review: v.review, accepted: v.accepted, rejected: v.rejected, dryRun, repoId, historyDir: c.bankRoot },
      { appendFinding },
    );
    const report = { repoId, prId: id, mode: dryRun ? 'dry-run' : 'post', ts: new Date().toISOString(), ...result };
    const file = path.join(dir, 'publish-report.json');
    writeJson(file, report);
    return { ...report, reportFile: file };
  },

  async 'review learn'(c, pos) {
    const id = prId(pos);
    const repoId = resolveRepoId(c);
    const dir = runDir(c, repoId, id);
    const v = readJson(need(path.join(dir, 'validated.json'), 'validated.json'));
    const report = readJson(need(path.join(dir, 'publish-report.json'), 'publish-report.json'));
    const existing = readHistory(c.bankRoot, repoId).findings;
    const recorded = [];
    const status = report.mode === 'post' ? 'posted' : 'dry-run';
    for (const f of v.accepted) {
      const wasPosted = report.mode === 'post' && report.posted.some((p) => p.fingerprint === f.fingerprint);
      if (report.mode === 'post' && !wasPosted) continue;
      if (existing.some((h) => String(h.prId) === String(id) && h.fingerprint === f.fingerprint && (h.status === status || h.status === 'posted'))) continue;
      appendFinding(c.bankRoot, repoId, {
        prId: id, commit: v.review.commit_hash, fingerprint: f.fingerprint, file: f.file, line: f.line,
        severity: f.severity, category: f.category, title: f.title, status,
      });
      recorded.push(f.fingerprint);
    }
    // Human feedback candidates: non-bot comments on a line where we posted. Never auto-judged.
    const comments = fs.existsSync(path.join(dir, 'comments.json')) ? readJson(path.join(dir, 'comments.json')) : [];
    const ours = new Map(); // fp -> comment
    for (const cm of comments) {
      if (cm.deleted) continue;
      const fp = fingerprintOf(cm.text);
      if (fp) ours.set(fp, cm);
    }
    const feedback = [];
    for (const [fp, cm] of ours) {
      const others = comments.filter((x) => !x.deleted && x.id !== cm.id && x.path && x.path === cm.path && x.line === cm.line &&
        !fingerprintOf(x.text) && !/prra:summary:/.test(String(x.text ?? '')));
      if (others.length || cm.resolved) {
        feedback.push({ fingerprint: fp, verdict: 'unverified', needsInterpretation: true,
          replies: others.map((x) => ({ id: x.id, author: x.author, text: x.text })), resolved: !!cm.resolved });
      }
    }
    writeJson(path.join(dir, 'feedback-candidates.json'), feedback);
    // Modules touched by this PR (for re-analysis decisions).
    let touched = [];
    const cfFile = path.join(dir, 'changed-files.json');
    const manifest = readManifest(c.bankRoot, repoId);
    if (fs.existsSync(cfFile) && manifest) {
      const names = new Set();
      for (const p of readJson(cfFile).paths ?? []) { const m = moduleForFile(manifest.modules, p); if (m) names.add(m.name); }
      touched = [...names];
    }
    return { repoId, prId: id, mode: report.mode, recordedDispositions: recorded, feedbackCandidates: feedback, modulesTouched: touched };
  },
};

const tokenAuth = (env) => ({ token: env.BITBUCKET_TOKEN, user: env.BITBUCKET_USER });

export async function main(argv, env = process.env) {
  const { positionals, flags } = parseArgs(argv);
  const key2 = positionals.slice(0, 2).join(' ');
  const handler = commands[key2];
  if (!handler) throw new UsageError(`unknown command: ${key2 || '(none)'}. Commands: ${Object.keys(commands).join(', ')}`);
  return handler(ctx(flags, env), positionals);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  loadDotenv(path.join(dataDir(process.env), '.env'));
  main(process.argv.slice(2)).then(
    (out) => { process.stdout.write(JSON.stringify(out, null, 2) + '\n'); },
    (e) => {
      const code = e.exitCode ?? 1;
      const msg = redactSecrets(e.message, secretsOf(tokenAuth(process.env)));
      log(`error: ${msg}`);
      process.stdout.write(JSON.stringify({ error: msg, exitCode: code }) + '\n');
      process.exitCode = code;
    },
  );
}

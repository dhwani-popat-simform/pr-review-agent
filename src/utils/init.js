// Helpers for `config init`: guess settings from the git remote, merge values into a .env file. Never logs secret values.
import fs from 'node:fs';
import readline from 'node:readline';
import { execFileSync } from 'node:child_process';
import { repoRefFromRemoteUrl } from '../bitbucket/config.js';
import { UsageError } from './args.js';

export const KEYS = ['BITBUCKET_FLAVOR', 'BITBUCKET_BASE_URL', 'BITBUCKET_WORKSPACE', 'BITBUCKET_REPO', 'BITBUCKET_USER', 'BITBUCKET_TOKEN'];

/** Best-effort RepoRef from `git remote get-url origin` in `repoPath`; null if unavailable or not Bitbucket-shaped. */
export function guessFromRemote(repoPath = process.cwd()) {
  try {
    const url = execFileSync('git', ['-C', repoPath, 'remote', 'get-url', 'origin'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return repoRefFromRemoteUrl(url);
  } catch { return null; }
}

/** Updates/adds `updates` keys in .env text, keeping every other line (comments, unrelated keys) untouched. Empty values are skipped. */
export function mergeDotenv(text, updates) {
  const pending = new Map(Object.entries(updates).filter(([, v]) => v !== undefined && v !== ''));
  const lines = (text || '').split(/\r?\n/);
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  const out = lines.map((line) => {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/);
    if (m && pending.has(m[1])) {
      const v = pending.get(m[1]);
      pending.delete(m[1]);
      return `${m[1]}=${v}`;
    }
    return line;
  });
  for (const [k, v] of pending) out.push(`${k}=${v}`);
  return out.join('\n') + '\n';
}

export function writeEnvFile(file, updates) {
  let existing = '';
  try { existing = fs.readFileSync(file, 'utf8'); } catch { /* new file */ }
  fs.writeFileSync(file, mergeDotenv(existing, updates), { mode: 0o600 });
  fs.chmodSync(file, 0o600);
}

/** Resolve each setting: flag > current env/.env > git remote guess. */
export function resolveDefaults(flags, env, guess) {
  const pick = (flag, key, fromGuess) => flags[flag] || env[key] || fromGuess || '';
  return {
    BITBUCKET_FLAVOR: pick('flavor', 'BITBUCKET_FLAVOR', guess?.flavor),
    BITBUCKET_BASE_URL: pick('base-url', 'BITBUCKET_BASE_URL', guess?.flavor === 'datacenter' ? guess.baseUrl : ''),
    BITBUCKET_WORKSPACE: pick('workspace', 'BITBUCKET_WORKSPACE', guess?.workspace),
    BITBUCKET_REPO: pick('repo', 'BITBUCKET_REPO', guess?.repoSlug),
    BITBUCKET_USER: flags.user || env.BITBUCKET_USER || '',
    BITBUCKET_TOKEN: env.BITBUCKET_TOKEN || '', // never taken from a flag: it would land in shell history
  };
}

export function validateSettings(v) {
  const missing = [];
  if (v.BITBUCKET_FLAVOR && !['cloud', 'datacenter'].includes(v.BITBUCKET_FLAVOR)) throw new UsageError('flavor must be "cloud" or "datacenter"');
  if (v.BITBUCKET_FLAVOR === 'datacenter' && !v.BITBUCKET_BASE_URL) missing.push('BITBUCKET_BASE_URL');
  for (const k of ['BITBUCKET_WORKSPACE', 'BITBUCKET_REPO', 'BITBUCKET_TOKEN']) if (!v[k]) missing.push(k);
  return missing;
}

/** Minimal prompt helper on stderr. `secret` mutes echo. */
export function createPrompter(input = process.stdin, output = process.stderr) {
  const rl = readline.createInterface({ input, output, terminal: !!input.isTTY });
  let muted = false;
  const orig = rl._writeToOutput?.bind(rl);
  if (orig) rl._writeToOutput = (s) => { if (!muted) orig(s); };
  const ask = (q, def = '', { secret = false } = {}) => new Promise((resolve) => {
    output.write(q);
    muted = secret;
    rl.once('line', (line) => { muted = false; if (secret) output.write('\n'); resolve(line.trim() || def); });
  });
  return { ask, close: () => rl.close() };
}

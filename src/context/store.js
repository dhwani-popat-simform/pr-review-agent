import fs from 'node:fs';
import path from 'node:path';

export const REPO_ID_RE = /^[a-z0-9._-]+(__[a-z0-9._-]+)+$/;
export const DEFAULT_ROOT = path.resolve(import.meta.dirname, '..', '..', 'context-bank', 'repositories');

export function validateRepoId(repoId) {
  if (typeof repoId !== 'string' || !REPO_ID_RE.test(repoId) || repoId.split('__').some((p) => p === '.' || p === '..' || p.startsWith('..'))) {
    throw new Error(`invalid repoId: ${JSON.stringify(repoId)}`);
  }
  return repoId;
}

/**
 * Single derivation of repoId from workspace + repo (lowercased). A component that itself contains `__`
 * has each `__` encoded as `_-_`, so `a__b`+`c` (`a_-_b__c`) never collides with `a`+`b__c` (`a__b_-_c`).
 * Residual: a literal `_-_` or a component edge underscore can still alias; such names are vanishingly rare.
 */
export function repoIdFromParts(ws, repo) {
  const enc = (x) => String(x).toLowerCase().replace(/__/g, '_-_');
  return validateRepoId(`${enc(ws)}__${enc(repo)}`);
}

/** Absolute dir of one repo's bank; throws on invalid id or escape from root. */
export function repoDir(root = DEFAULT_ROOT, repoId) {
  validateRepoId(repoId);
  const base = path.resolve(root);
  const dir = path.resolve(base, repoId);
  if (path.dirname(dir) !== base) throw new Error(`repoId escapes root: ${repoId}`);
  return dir;
}

/** Resolve a relative path inside a repo dir; returns null if it escapes. */
export function safeJoin(dir, rel) {
  if (typeof rel !== 'string' || !rel || path.isAbsolute(rel)) return null;
  const p = path.resolve(dir, rel);
  return p === dir || !p.startsWith(dir + path.sep) ? null : p;
}

const manifestPath = (root, repoId) => path.join(repoDir(root, repoId), 'metadata', 'manifest.json');
const versionPath = (root, repoId) => path.join(repoDir(root, repoId), 'metadata', 'context-version.json');

export function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n');
  fs.renameSync(tmp, file);
}

export function readManifest(root, repoId) {
  try {
    return JSON.parse(fs.readFileSync(manifestPath(root, repoId), 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT' || e instanceof SyntaxError) return null;
    throw e;
  }
}

export function writeManifest(root, repoId, manifest) {
  if (manifest?.repoId !== repoId) throw new Error('manifest.repoId must equal repoId');
  writeJson(manifestPath(root, repoId), manifest);
}

export function readContextVersion(root, repoId) {
  try {
    return JSON.parse(fs.readFileSync(versionPath(root, repoId), 'utf8'));
  } catch {
    return null;
  }
}

/** Increment context-version.json (and manifest.contextVersion if a manifest exists). */
export function bumpContextVersion(root, repoId, commit) {
  const cur = readContextVersion(root, repoId) ?? { version: 0 };
  const next = { version: (cur.version ?? 0) + 1, commit: commit ?? cur.commit ?? null, updatedAt: new Date().toISOString() };
  writeJson(versionPath(root, repoId), next);
  const m = readManifest(root, repoId);
  if (m) {
    m.contextVersion = next.version;
    writeJson(manifestPath(root, repoId), m);
  }
  return next;
}

export function initRepo({ root = DEFAULT_ROOT, repoId, remote = null, commit = null }) {
  const dir = repoDir(root, repoId);
  const now = new Date().toISOString();
  fs.mkdirSync(path.join(dir, 'metadata'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'review-history'), { recursive: true });
  if (!readManifest(root, repoId)) {
    writeManifest(root, repoId, {
      repoId, remote, languages: [], frameworks: [], commit, onboardedAt: now,
      contextVersion: 1, modules: [], moduleDeps: {}, docs: [],
    });
  }
  if (!readContextVersion(root, repoId)) {
    writeJson(versionPath(root, repoId), { version: 1, commit, updatedAt: now });
  }
  for (const f of ['findings', 'accepted-feedback', 'rejected-findings']) {
    const p = path.join(dir, 'review-history', `${f}.jsonl`);
    if (!fs.existsSync(p)) fs.writeFileSync(p, '');
  }
  return { dir, repoId };
}

/**
 * Remote URL -> `<workspace>__<repo>` (lowercased, .git stripped).
 * Supports bitbucket.org/ws/repo, https://host/scm/PROJ/repo.git, ssh://git@host:7999/proj/repo.git, git@host:ws/repo.git.
 */
export function repoIdFromRemote(url) {
  if (typeof url !== 'string' || !url.trim()) throw new Error('remote url required');
  let s = url.trim();
  let p;
  const scp = /^[^/@\s]+@[^:/\s]+:(?!\/\/)(.+)$/.exec(s);
  if (scp) p = scp[1];
  else {
    s = s.replace(/^[a-z+]+:\/\//i, '');
    p = s.slice(s.indexOf('/') + 1);
    if (!s.includes('/')) p = '';
  }
  p = p.split(/[?#]/)[0];
  let seg = p.split('/').filter(Boolean);
  if (seg[0] === 'scm') seg = seg.slice(1);
  if (seg[0] === 'projects' && seg[2] === 'repos') seg = [seg[1], seg[3]];
  if (seg.length < 2) throw new Error(`cannot derive repoId from remote: ${url}`);
  const [ws, rawRepo] = seg.slice(-2);
  const repo = rawRepo.replace(/\.git$/i, '');
  const clean = (x) => x.toLowerCase().replace(/[^a-z0-9._-]/g, '-');
  return repoIdFromParts(clean(ws), clean(repo));
}

import { execFileSync } from 'node:child_process';
import { readManifest, writeManifest, bumpContextVersion } from './store.js';

export const FULL_REANALYSIS_RATIO = 0.4;

export const normPrefix = (p) => String(p).replace(/^\.\//, '').replace(/\/+$/, '');

/** Longest-prefix match of a file against manifest modules' paths. Returns module or null. */
export function moduleForFile(modules, file) {
  const f = normPrefix(file);
  let best = null;
  let bestLen = -1;
  for (const m of modules ?? []) {
    for (const raw of m.paths ?? []) {
      const p = normPrefix(raw);
      const hit = p === '' || p === '.' ? true : f === p || f.startsWith(p + '/');
      const len = p === '.' ? 0 : p.length;
      if (hit && len > bestLen) { best = m; bestLen = len; }
    }
  }
  return best;
}

export function staleness({ manifest, headCommit, changedSince = [] }) {
  if (!manifest || !manifest.commit || !headCommit) {
    return { staleModules: [], unknownFiles: [...changedSince], fullReanalysis: true };
  }
  const stale = new Set();
  const unknown = [];
  for (const f of changedSince) {
    const m = moduleForFile(manifest.modules, f);
    if (m) stale.add(m.name); else unknown.push(f);
  }
  for (const m of manifest.modules ?? []) if (m.status === 'stale') stale.add(m.name);
  const total = (manifest.modules ?? []).length;
  const fullReanalysis = total > 0 && stale.size / total > FULL_REANALYSIS_RATIO;
  return { staleModules: [...stale], unknownFiles: unknown, fullReanalysis };
}

function updateModules(root, repoId, names, fn, commitForVersion) {
  const m = readManifest(root, repoId);
  if (!m) throw new Error(`no manifest for ${repoId}`);
  const set = new Set(names);
  for (const mod of m.modules ?? []) if (set.has(mod.name)) fn(mod);
  writeManifest(root, repoId, m);
  return bumpContextVersion(root, repoId, commitForVersion);
}

export function markStale(root, repoId, modules) {
  return updateModules(root, repoId, modules, (mod) => { mod.status = 'stale'; });
}

export function markFresh(root, repoId, modules, commit) {
  const now = new Date().toISOString();
  return updateModules(root, repoId, modules, (mod) => {
    mod.status = 'fresh';
    mod.commit = commit;
    mod.verifiedAt = now;
  }, commit);
}

export function changedFilesSince(repoPath, fromCommit, toCommit = 'HEAD') {
  const out = execFileSync('git', ['diff', '--name-only', `${fromCommit}`, `${toCommit}`], { cwd: repoPath, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  return out.split('\n').map((s) => s.trim()).filter(Boolean);
}

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const SKIP = new Set(['node_modules', 'dist', '.git', 'build', 'vendor', 'target', '.next', 'coverage', '__pycache__', '.venv', 'context-bank']);
const MAX_FILES = 5000;
const EXT_LANG = { '.js': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript', '.jsx': 'javascript', '.ts': 'typescript', '.tsx': 'typescript', '.py': 'python', '.java': 'java', '.kt': 'kotlin', '.go': 'go', '.rb': 'ruby', '.rs': 'rust', '.cs': 'csharp', '.php': 'php', '.scala': 'scala', '.swift': 'swift', '.sql': 'sql' };
const MANIFESTS = ['package.json', 'pom.xml', 'build.gradle', 'build.gradle.kts', 'go.mod', 'requirements.txt', 'pyproject.toml', 'Cargo.toml', 'Gemfile', 'composer.json', 'Dockerfile'];
const FRAMEWORK_DEPS = { express: 'express', '@nestjs/core': 'nestjs', react: 'react', next: 'next', vue: 'vue', '@angular/core': 'angular', fastify: 'fastify', koa: 'koa', jest: 'jest', mocha: 'mocha', vitest: 'vitest' };
const GROUP_DIRS = new Set(['src', 'packages', 'apps', 'services', 'libs', 'modules']);
const TEST_DIRS = new Set(['test', 'tests', '__tests__', 'spec', 'specs']);

function gitignoreNames(repoPath) {
  try {
    return fs.readFileSync(path.join(repoPath, '.gitignore'), 'utf8').split('\n')
      .map((l) => l.trim().replace(/\/$/, '')).filter((l) => l && !l.startsWith('#') && !/[*!/]/.test(l));
  } catch { return []; }
}

export function scanRepo(repoPath) {
  const root = path.resolve(repoPath);
  const skip = new Set([...SKIP, ...gitignoreNames(root)]);
  const files = [];
  const dirs = [];
  (function walk(dir) {
    if (files.length >= MAX_FILES) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (files.length >= MAX_FILES) return;
      if (skip.has(e.name) || e.isSymbolicLink()) continue;
      const p = path.join(dir, e.name);
      const rel = path.relative(root, p).split(path.sep).join('/');
      if (e.isDirectory()) { dirs.push(rel); walk(p); } else if (e.isFile()) files.push(rel);
    }
  })(root);

  const langCount = {};
  for (const f of files) { const l = EXT_LANG[path.extname(f)]; if (l) langCount[l] = (langCount[l] ?? 0) + 1; }
  const languages = Object.entries(langCount).sort((a, b) => b[1] - a[1]).map(([l]) => l);

  const manifestsFound = files.filter((f) => MANIFESTS.includes(path.posix.basename(f)));
  const frameworks = new Set();
  for (const mf of manifestsFound.filter((f) => f.endsWith('package.json'))) {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(root, mf), 'utf8'));
      for (const d of Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })) if (FRAMEWORK_DEPS[d]) frameworks.add(FRAMEWORK_DEPS[d]);
    } catch { /* ignore bad package.json */ }
  }

  const topLevelDirs = dirs.filter((d) => !d.includes('/')).sort();
  const counts = (prefix) => files.filter((f) => f.startsWith(prefix + '/')).length;
  const candidateModules = [];
  for (const top of topLevelDirs) {
    if (TEST_DIRS.has(top) || top.startsWith('.')) continue;
    const subs = GROUP_DIRS.has(top) ? dirs.filter((d) => d.startsWith(top + '/') && d.split('/').length === 2).sort() : [];
    if (subs.length) for (const s of subs) candidateModules.push({ name: s.replace('/', '-'), paths: [s], fileCount: counts(s) });
    else candidateModules.push({ name: top, paths: [top], fileCount: counts(top) });
  }
  const docsFound = files.filter((f) => /\.(md|rst|adoc)$/i.test(f) && f.split('/').length <= 3).sort();
  const testDirs = dirs.filter((d) => TEST_DIRS.has(path.posix.basename(d))).sort();

  let commit = null;
  try { commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* not a git repo */ }
  return { languages, frameworks: [...frameworks].sort(), manifestsFound, topLevelDirs, candidateModules, docsFound, testDirs, commit };
}

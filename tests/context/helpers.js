import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export const tmp = (p = 'ctx-') => fs.mkdtempSync(path.join(os.tmpdir(), p));
export const write = (base, rel, text) => { const f = path.join(base, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
export const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd, encoding: 'utf8' }).trim();
export const kb = (o = {}) => `<!-- kb: category=${o.category ?? 'architecture'}; scope=${o.scope ?? 'module:a'}; sources=${o.sources ?? 'src/a.js:1'}; commit=${o.commit ?? 'c1'}; verified=2026-01-01T00:00:00Z; confidence=${o.confidence ?? 'high'}; status=${o.status ?? 'confirmed'} -->`;

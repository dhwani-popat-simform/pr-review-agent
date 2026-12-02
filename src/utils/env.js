// Minimal .env loader. Only BITBUCKET_* and PRRA_* keys; never overrides variables already set; never logs values.
import fs from 'node:fs';

const ALLOWED = /^(BITBUCKET|PRRA)_[A-Z0-9_]+$/;

export function parseDotenv(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, '');
    out[m[1]] = v;
  }
  return out;
}

/** Applies allowed, unset keys from `file` into `env`. Returns the list of key names applied. */
export function loadDotenv(file, env = process.env) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
  const applied = [];
  for (const [k, v] of Object.entries(parseDotenv(text))) {
    if (!ALLOWED.test(k) || env[k] !== undefined) continue;
    env[k] = v;
    applied.push(k);
  }
  return applied;
}

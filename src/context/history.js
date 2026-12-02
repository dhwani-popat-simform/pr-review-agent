import fs from 'node:fs';
import path from 'node:path';
import { repoDir } from './store.js';

const FILES = { findings: 'findings.jsonl', accepted: 'accepted-feedback.jsonl', rejected: 'rejected-findings.jsonl' };

function histPath(root, repoId, key) {
  return path.join(repoDir(root, repoId), 'review-history', FILES[key]);
}

function appendLine(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify(obj) + '\n'); // single write of one line
}

function readJsonl(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const v = JSON.parse(line);
      if (v && typeof v === 'object') out.push(v);
    } catch { /* tolerate torn/malformed line */ }
  }
  return out;
}

export function appendFinding(root, repoId, record) {
  const rec = { ts: new Date().toISOString(), ...record };
  appendLine(histPath(root, repoId, 'findings'), rec);
  return rec;
}

export function recordFeedback(root, repoId, { fingerprint, verdict, reason = '', source = 'unknown', ...extra }) {
  if (verdict !== 'accepted' && verdict !== 'rejected') throw new Error(`invalid verdict: ${verdict}`);
  if (!fingerprint) throw new Error('fingerprint required');
  const rec = { ts: new Date().toISOString(), ...extra, fingerprint, verdict, reason, source };
  appendLine(histPath(root, repoId, verdict), rec);
  return rec;
}

export function readHistory(root, repoId) {
  return {
    findings: readJsonl(histPath(root, repoId, 'findings')),
    accepted: readJsonl(histPath(root, repoId, 'accepted')),
    rejected: readJsonl(histPath(root, repoId, 'rejected')),
  };
}

export function postedFingerprints(root, repoId, prId) {
  const set = new Set();
  for (const f of readJsonl(histPath(root, repoId, 'findings'))) {
    if (String(f.prId) === String(prId) && f.status === 'posted' && f.fingerprint) set.add(f.fingerprint);
  }
  return set;
}

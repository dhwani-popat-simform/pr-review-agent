import fs from 'node:fs';
import path from 'node:path';
import { repoDir, readManifest, safeJoin } from './store.js';

const KB_RE = /^<!--\s*kb:\s*(.*?)\s*-->$/;
const REQUIRED = ['category', 'scope', 'sources', 'commit', 'verified', 'confidence', 'status'];

export function parseKbComment(line) {
  const m = KB_RE.exec(line.trim());
  if (!m) return null;
  const meta = {};
  for (const part of m[1].split(';')) {
    const i = part.indexOf('=');
    if (i > 0) meta[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return meta;
}

/** Split a markdown doc into `###` entries with the kb comment found directly above each (ignoring blank lines). */
export function splitEntries(text) {
  const lines = text.split('\n');
  const entries = [];
  let cur = null;
  lines.forEach((line, idx) => {
    if (/^###\s/.test(line)) {
      let j = idx - 1;
      while (j >= 0 && !lines[j].trim()) j--;
      const meta = j >= 0 ? parseKbComment(lines[j]) : null;
      cur = { heading: line, meta, commentLine: meta ? j : -1, start: idx, lines: [] };
      entries.push(cur);
    }
    if (cur) cur.lines.push(line);
  });
  return entries;
}

export function validateMeta(meta) {
  const errs = [];
  if (!meta) return ['missing kb metadata comment'];
  for (const k of REQUIRED) if (!meta[k]) errs.push(`missing field ${k}`);
  if (meta.confidence && !['high', 'medium', 'low'].includes(meta.confidence)) errs.push(`bad confidence ${meta.confidence}`);
  if (meta.status && !['confirmed', 'inferred'].includes(meta.status)) errs.push(`bad status ${meta.status}`);
  if (meta.verified && (!/^\d{4}-\d{2}-\d{2}/.test(meta.verified) || Number.isNaN(Date.parse(meta.verified)))) errs.push(`bad verified date ${meta.verified}`);
  if (meta.sources && !meta.sources.split(',').every((s) => /^\S+(:\d+)?$/.test(s.trim()))) errs.push('bad sources (expected path:line,..)');
  return errs;
}

function walkMd(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!['metadata', 'review-history'].includes(e.name)) walkMd(p, out); }
    else if (e.name.endsWith('.md')) out.push(p);
  }
  return out;
}

export function lintRepoContext(root, repoId) {
  const problems = [];
  const dir = repoDir(root, repoId);
  if (!fs.existsSync(dir)) return { ok: false, problems: [`repo dir missing: ${repoId}`] };
  const manifest = readManifest(root, repoId);
  if (!manifest) problems.push('manifest missing or unreadable: metadata/manifest.json');
  else {
    for (const m of manifest.modules ?? []) {
      const p = m.doc && safeJoin(dir, m.doc);
      if (!p) problems.push(`module ${m.name}: invalid doc path`);
      else if (!fs.existsSync(p)) problems.push(`module ${m.name}: doc missing (${m.doc})`);
    }
  }
  for (const file of walkMd(dir)) {
    const rel = path.relative(dir, file);
    const text = fs.readFileSync(file, 'utf8');
    if (!text.trim()) { problems.push(`${rel}: empty doc`); continue; }
    for (const e of splitEntries(text)) {
      for (const err of validateMeta(e.meta)) problems.push(`${rel}:${e.start + 1} ${e.heading.trim()}: ${err}`);
    }
  }
  return { ok: problems.length === 0, problems };
}

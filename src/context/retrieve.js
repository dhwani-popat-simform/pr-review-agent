import fs from 'node:fs';
import path from 'node:path';
import { repoDir, readManifest, safeJoin } from './store.js';
import { splitEntries } from './lint.js';
import { moduleForFile, normPrefix } from './freshness.js';
import { readHistory } from './history.js';

const API_RE = /(openapi|swagger|\.proto$|\.graphql$|\.gql$|(^|\/)routes?\/|(^|\/)controllers?\/|api-?contract)/i;
const DB_RE = /(\.sql$|(^|\/)migrations?\/|(^|\/)schema\.|\.prisma$|(^|\/)models?\/|(^|\/)entities\/|liquibase|flyway)/i;
const TRUNC_MARK = '\n[...truncated]\n';

/** Label `###` entries that are inferred+low-confidence as [INFERRED]; confirmed entries untouched. */
export function labelInferred(text) {
  const lines = text.split('\n');
  for (const e of splitEntries(text)) {
    if (e.meta?.status === 'inferred' && e.meta?.confidence === 'low' && !/^###\s*\[INFERRED\]/.test(lines[e.start])) {
      lines[e.start] = lines[e.start].replace(/^###\s*/, '### [INFERRED] ');
    }
  }
  return lines.join('\n');
}

function readDoc(dir, rel) {
  const p = safeJoin(dir, rel);
  if (!p) return null;
  try { const t = fs.readFileSync(p, 'utf8'); return t.trim() ? t : null; } catch { return null; }
}

/** Semantic retrievers can replace this by implementing retrieve(query) with the same result shape. */
export class FileRetriever {
  retrieve({ root, repoId, changedFiles = [], budgetChars = 12000, headCommit } = {}) {
    const dir = repoDir(root, repoId);
    const manifest = readManifest(root, repoId);
    const files = changedFiles.map(normPrefix);
    const sections = []; // {title, file, text, cap?}
    const sources = [];
    const stale = [];
    const conflicts = [];
    const modules = [];

    const addDoc = (title, rel, cap) => {
      const raw = readDoc(dir, rel);
      if (raw == null) return false;
      sections.push({ title, file: rel, text: labelInferred(raw.trim()), cap });
      return true;
    };

    const notes = [];
    if (!manifest) conflicts.push('manifest missing: context bank not onboarded');
    addDoc('Repository profile', 'repository-profile.md', Math.floor(budgetChars * 0.2));
    addDoc('Coding standards', 'coding-standards.md', Math.floor(budgetChars * 0.2));

    const mods = manifest?.modules ?? [];
    const byName = new Map(mods.map((m) => [m.name, m]));
    const direct = [];
    for (const f of files) {
      const m = moduleForFile(mods, f);
      if (m && !direct.includes(m.name)) direct.push(m.name);
    }
    const deps = [];
    for (const n of direct) for (const d of manifest?.moduleDeps?.[n] ?? []) if (byName.has(d) && !direct.includes(d) && !deps.includes(d)) deps.push(d);

    const checkModule = (m, isDep) => {
      const rel = m.doc || `modules/${m.name}/context.md`;
      const raw = readDoc(dir, rel);
      if (m.status === 'stale') { stale.push(m.name); notes.push(`STALE module ${m.name}${isDep ? ' (dependency)' : ''}: context may be outdated`); }
      if (raw == null) { conflicts.push(`module ${m.name}: doc missing or empty (${rel})`); return; }
      const commits = new Set(splitEntries(raw).map((e) => e.meta?.commit).filter(Boolean));
      for (const c of commits) {
        if (m.commit && c !== m.commit) { conflicts.push(`module ${m.name}: doc commit ${c} != manifest commit ${m.commit}`); break; }
      }
      modules.push(m.name);
      sections.push({ title: `Module: ${m.name}${isDep ? ' (dependency)' : ''}`, file: rel, text: labelInferred(raw.trim()) });
    };
    for (const n of direct) checkModule(byName.get(n), false);
    for (const n of deps) checkModule(byName.get(n), true);

    if (files.some((f) => API_RE.test(f)) || direct.some((n) => /api/i.test(n))) addDoc('API contracts', 'api-contracts.md');
    if (files.some((f) => DB_RE.test(f)) || direct.some((n) => /(db|database|migration)/i.test(n))) addDoc('Database schema', 'database-schema.md');

    try {
      const { rejected } = readHistory(root, repoId);
      const dirs = new Set(files.map((f) => path.posix.dirname(f)));
      const hits = rejected.filter((r) => r.file && (files.includes(normPrefix(r.file)) || dirs.has(path.posix.dirname(normPrefix(r.file))))).slice(-10).reverse();
      if (hits.length) {
        const text = hits.map((r) => `- ${r.file}${r.title ? ` — ${r.title}` : ''}: ${r.reason || 'rejected previously'}`).join('\n');
        sections.push({ title: 'Known false-positive patterns', file: 'review-history/rejected-findings.jsonl', text });
      }
    } catch { /* history optional */ }

    const head = [];
    if (headCommit && manifest?.commit && manifest.commit !== headCommit) head.push(`Context built at ${manifest.commit}; head is ${headCommit}.`);
    const preamble = [...head, ...notes].map((n) => `> ${n}`).join('\n');
    const confl = conflicts.length ? conflicts.map((c) => `> CONFLICT: ${c}`).join('\n') : '';

    // Assemble in priority order under a hard budget.
    let out = '';
    let truncated = false;
    const room = () => budgetChars - out.length;
    const push = (s) => { out += s; };
    for (const block of [preamble, confl].filter(Boolean)) {
      if (block.length + 2 <= room()) push(block + '\n\n'); else truncated = true;
    }
    for (const s of sections) {
      if (truncated && room() < 80) break;
      const header = `## ${s.title}\n`;
      let body = s.text;
      const cap = s.cap ? Math.min(s.cap, Math.max(0, room() - header.length - 1)) : Math.max(0, room() - header.length - 1);
      if (body.length > cap) {
        if (cap < TRUNC_MARK.length + 20) { truncated = true; continue; }
        body = body.slice(0, cap - TRUNC_MARK.length).trimEnd() + TRUNC_MARK.trimEnd();
        truncated = true;
      }
      if (header.length + body.length + 1 > room()) { truncated = true; continue; }
      push(header + body + '\n\n');
      sources.push(s.file);
    }
    let markdown = out.trimEnd();
    if (markdown.length > budgetChars) { markdown = markdown.slice(0, budgetChars); truncated = true; }
    return { markdown, modules, sources, stale, conflicts, truncated };
  }
}

export function retrieveContext(query, retriever = new FileRetriever()) {
  return retriever.retrieve(query);
}

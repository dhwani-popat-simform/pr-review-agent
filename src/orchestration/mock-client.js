// File-backed fake Bitbucket client for offline e2e/demos.
// Reads pr.json, diff.patch, comments.json, commits.json from `dir`.
// Writes are appended to <dir>/writes.jsonl and persisted into comments.json so re-runs see them.
import fs from 'node:fs';
import path from 'node:path';

export function createMockClient(dir) {
  const p = (f) => path.join(dir, f);
  const readJson = (f, dflt) => {
    try { return JSON.parse(fs.readFileSync(p(f), 'utf8')); } catch (e) {
      if (e.code === 'ENOENT' && dflt !== undefined) return dflt;
      throw new Error(`mock fixture: cannot read ${f}: ${e.message}`);
    }
  };
  const record = (entry) => fs.appendFileSync(p('writes.jsonl'), JSON.stringify(entry) + '\n');
  const addComment = (c) => {
    const all = readJson('comments.json', []);
    const id = all.reduce((m, x) => Math.max(m, Number(x.id) || 0), 0) + 1;
    all.push({ id, author: 'prra-bot', createdOn: new Date().toISOString(), deleted: false, path: null, line: null, ...c });
    fs.writeFileSync(p('comments.json'), JSON.stringify(all, null, 2));
    return { id };
  };
  return {
    mock: true,
    async getPR() { return readJson('pr.json'); },
    async getDiff() { return fs.readFileSync(p('diff.patch'), 'utf8'); },
    async getCommits() { return readJson('commits.json', []); },
    async listComments() { return readJson('comments.json', []); },
    async postInlineComment(id, { path: fp, line, text, commitHash, lineType }) {
      record({ type: 'inline', prId: id, path: fp, line, text, commitHash, lineType });
      return addComment({ text, path: fp, line });
    },
    async postSummary(id, text) {
      record({ type: 'summary', prId: id, text });
      return addComment({ text });
    },
  };
}

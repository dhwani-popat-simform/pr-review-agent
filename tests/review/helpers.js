export const diff = {
  files: [{
    path: 'src/a.js', oldPath: 'src/a.js', status: 'modified', binary: false,
    hunks: [{ oldStart: 1, oldLines: 3, newStart: 1, newLines: 4, lines: [
      { type: 'ctx', oldLine: 1, newLine: 1, text: 'const a = 1;' },
      { type: 'del', oldLine: 2, newLine: null, text: 'old()' },
      { type: 'add', oldLine: null, newLine: 2, text: 'db.query(x + y)' },
      { type: 'add', oldLine: null, newLine: 3, text: 'foo()' },
      { type: 'ctx', oldLine: 3, newLine: 4, text: 'end();' },
    ] }],
  }],
};
export const finding = (o = {}) => ({
  file: 'src/a.js', line: 2, severity: 'P1', category: 'SECURITY', title: 'SQL injection in query',
  description: 'x concatenated into SQL', impact: 'data leak', suggestion: 'use params', ...o,
});
export const review = (findings, o = {}) => ({ pr_id: 7, commit_hash: 'abc', summary: 'sum', findings, ...o });
export const base = (findings, o = {}) => ({
  review: review(findings), parsedDiff: diff, existingComments: [], history: undefined,
  headCommit: 'abc', repoId: 'ws__repo', ...o,
});

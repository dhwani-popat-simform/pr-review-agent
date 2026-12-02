import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDiff, commentableLines, lineText, lineTypeAt } from '../../src/bitbucket/diff.js';

const DIFF = [
  'diff --git a/src/a.js b/src/a.js',
  'index 111..222 100644',
  '--- a/src/a.js',
  '+++ b/src/a.js',
  '@@ -1,4 +1,5 @@',
  ' one',
  '-two',
  '+TWO',
  '+two-b',
  ' three',
  ' four',
  '@@ -20,2 +21,2 @@ fn',
  ' x',
  '-y',
  '\\ No newline at end of file',
  '+Y',
  '\\ No newline at end of file',
  'diff --git a/new.txt b/new.txt',
  'new file mode 100644',
  '--- /dev/null',
  '+++ b/new.txt',
  '@@ -0,0 +1,2 @@',
  '+hello',
  '+world',
  'diff --git a/gone.txt b/gone.txt',
  'deleted file mode 100644',
  '--- a/gone.txt',
  '+++ /dev/null',
  '@@ -1 +0,0 @@',
  '-bye',
  'diff --git a/old name.js b/new name.js',
  'similarity index 90%',
  'rename from old name.js',
  'rename to new name.js',
  '--- a/old name.js',
  '+++ b/new name.js',
  '@@ -1 +1 @@',
  '-a',
  '+b',
  'diff --git a/img.png b/img.png',
  'index 1..2 100644',
  'Binary files a/img.png and b/img.png differ',
  'diff --git "a/caf\\303\\251 \\"q\\".txt" "b/caf\\303\\251 \\"q\\".txt"',
  '--- "a/caf\\303\\251 \\"q\\".txt"',
  '+++ "b/caf\\303\\251 \\"q\\".txt"',
  '@@ -1 +1 @@',
  '-p',
  '+q',
  'diff --git a/pure.sh b/pure.sh',
  'rename from pure.sh',
  'rename to moved.sh',
  '',
].join('\n');

test('parseDiff statuses and paths', () => {
  const { files } = parseDiff(DIFF);
  assert.deepEqual(files.map((f) => [f.path, f.oldPath, f.status, f.binary]), [
    ['src/a.js', null, 'modified', false],
    ['new.txt', null, 'added', false],
    ['gone.txt', null, 'deleted', false],
    ['new name.js', 'old name.js', 'renamed', false],
    ['img.png', null, 'modified', true],
    ['café "q".txt', null, 'modified', false],
    ['moved.sh', 'pure.sh', 'renamed', false],
  ]);
});
test('multiple hunks with line numbers and no-newline marker', () => {
  const f = parseDiff(DIFF).files[0];
  assert.equal(f.hunks.length, 2);
  const h = f.hunks[0];
  assert.deepEqual([h.oldStart, h.oldLines, h.newStart, h.newLines], [1, 4, 1, 5]);
  assert.deepEqual(h.lines.map((l) => [l.type, l.oldLine, l.newLine, l.text]), [
    ['ctx', 1, 1, 'one'], ['del', 2, null, 'two'], ['add', null, 2, 'TWO'], ['add', null, 3, 'two-b'], ['ctx', 3, 4, 'three'], ['ctx', 4, 5, 'four'],
  ]);
  const h2 = f.hunks[1];
  assert.equal(h2.lines.length, 3);
  assert.deepEqual(h2.lines.map((l) => l.text), ['x', 'y', 'Y']);
  assert.equal(h2.lines[2].newLine, 22);
});
test('commentableLines / lineText / lineTypeAt', () => {
  const p = parseDiff(DIFF);
  const m = commentableLines(p);
  assert.deepEqual([...m.get('src/a.js')].sort((a, b) => a - b), [1, 2, 3, 4, 5, 21, 22]);
  assert.ok(!m.has('gone.txt') && !m.has('img.png'));
  assert.deepEqual([...m.get('new.txt')], [1, 2]);
  assert.equal(lineText(p, 'new.txt', 2), 'world');
  assert.equal(lineText(p, 'new.txt', 3), null);
  assert.equal(lineText(p, 'nope', 1), null);
  assert.equal(lineTypeAt(p, 'src/a.js', 2), 'ADDED');
  assert.equal(lineTypeAt(p, 'src/a.js', 1), 'CONTEXT');
});
test('deleted line starting with dashes is not mistaken for a header', () => {
  const t = 'diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1,2 +1,1 @@\n--- sql comment\n ok\n';
  const f = parseDiff(t).files[0];
  assert.deepEqual(f.hunks[0].lines.map((l) => [l.type, l.text]), [['del', '-- sql comment'], ['ctx', 'ok']]);
});
test('empty input', () => {
  assert.deepEqual(parseDiff('').files, []);
});

// Unified diff parser (git format). Pure functions.

function unquote(s) {
  if (s.length < 2 || s[0] !== '"' || s[s.length - 1] !== '"') return s;
  const body = s.slice(1, -1);
  const bytes = [];
  const enc = new TextEncoder();
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c !== '\\') {
      bytes.push(...enc.encode(c));
      continue;
    }
    const n = body[++i];
    if (n >= '0' && n <= '7') {
      let o = n;
      while (o.length < 3 && body[i + 1] >= '0' && body[i + 1] <= '7') o += body[++i];
      bytes.push(parseInt(o, 8) & 0xff);
    } else {
      const map = { n: 10, t: 9, r: 13, a: 7, b: 8, f: 12, v: 11, '"': 34, '\\': 92 };
      bytes.push(n in map ? map[n] : n.charCodeAt(0));
    }
  }
  return new TextDecoder().decode(Uint8Array.from(bytes));
}

// Read one possibly-quoted token from the start of s; returns [token, rest].
function readToken(s) {
  s = s.replace(/^\s+/, '');
  if (s[0] === '"') {
    let i = 1;
    while (i < s.length && s[i] !== '"') i += s[i] === '\\' ? 2 : 1;
    return [unquote(s.slice(0, i + 1)), s.slice(i + 1)];
  }
  const i = s.search(/\s/);
  return i < 0 ? [s, ''] : [s.slice(0, i), s.slice(i)];
}

function stripPrefix(p) {
  return /^[ab]\//.test(p) ? p.slice(2) : p;
}

function parseGitHeader(rest) {
  // rest is the text after "diff --git ".
  if (rest[0] === '"' || /^\S+ "/.test(rest) || !rest.includes(' ')) {
    const [a, r] = readToken(rest);
    const [b] = readToken(r);
    return [stripPrefix(a), stripPrefix(b || a)];
  }
  // Unquoted: "a/P b/Q". Prefer the symmetric split (P === Q), else first " b/".
  const half = (rest.length - 1) / 2;
  if (Number.isInteger(half) && rest[half] === ' ') {
    const a = rest.slice(0, half);
    const b = rest.slice(half + 1);
    if (stripPrefix(a) === stripPrefix(b)) return [stripPrefix(a), stripPrefix(b)];
  }
  const i = rest.indexOf(' b/');
  if (i > 0) return [stripPrefix(rest.slice(0, i)), stripPrefix(rest.slice(i + 1))];
  const [a, r] = readToken(rest);
  const [b] = readToken(r);
  return [stripPrefix(a), stripPrefix(b || a)];
}

function pathFromMarker(rest) {
  // "--- a/path\t" / "+++ b/path" / "/dev/null"
  // Quoted paths use C-style quoting; unquoted ones run to the TAB terminator (or end of line) and may contain spaces.
  const p = rest[0] === '"' ? readToken(rest)[0] : rest.replace(/\t.*$/, '');
  if (p === '/dev/null') return null;
  return stripPrefix(p);
}

const HUNK_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

export function parseDiff(text) {
  const files = [];
  if (!text) return { files };
  const lines = String(text).replace(/\r\n/g, '\n').split('\n');
  let f = null;
  let i = 0;

  const finish = () => {
    if (!f) return;
    if (f.status === 'modified' && f.oldPath && f.oldPath !== f.path) f.status = 'renamed';
    if (f.status !== 'renamed') f.oldPath = null;
    delete f._renameSet;
    files.push(f);
    f = null;
  };

  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith('diff --git ')) {
      finish();
      const [a, b] = parseGitHeader(line.slice('diff --git '.length));
      f = { path: b, oldPath: a, status: 'modified', binary: false, hunks: [] };
      i++;
      continue;
    }
    if (!f) {
      i++;
      continue;
    }
    if (line.startsWith('new file mode')) f.status = 'added';
    else if (line.startsWith('deleted file mode')) f.status = 'deleted';
    else if (line.startsWith('rename from ')) {
      f.oldPath = unquote(line.slice(12));
      f.status = 'renamed';
    } else if (line.startsWith('rename to ')) {
      f.path = unquote(line.slice(10));
      f.status = 'renamed';
    } else if (line.startsWith('copy from ')) {
      f.oldPath = unquote(line.slice(10));
      f.status = 'added';
    } else if (line.startsWith('copy to ')) {
      f.path = unquote(line.slice(8));
      f.status = 'added';
    } else if (line.startsWith('Binary files ') || line.startsWith('GIT binary patch')) {
      f.binary = true;
      if (line.startsWith('Binary files ')) {
        if (/ and \/dev\/null differ$/.test(line) && f.status === 'modified') f.status = 'deleted';
        else if (/^Binary files \/dev\/null and /.test(line) && f.status === 'modified') f.status = 'added';
      }
    } else if (line.startsWith('--- ') && !f.hunks.length) {
      const p = pathFromMarker(line.slice(4));
      if (p === null) f.status = 'added';
      else if (f.status !== 'renamed') f.oldPath = p;
      const next = lines[i + 1] || '';
      if (next.startsWith('+++ ')) {
        const q = pathFromMarker(next.slice(4));
        if (q === null) {
          f.status = 'deleted';
          if (p) f.path = p;
        } else if (f.status !== 'renamed') f.path = q;
        i++;
      }
    } else if (line.startsWith('@@')) {
      const m = line.match(HUNK_RE);
      if (m) {
        const h = {
          oldStart: +m[1],
          oldLines: m[2] === undefined ? 1 : +m[2],
          newStart: +m[3],
          newLines: m[4] === undefined ? 1 : +m[4],
          lines: [],
        };
        let o = h.oldStart;
        let n = h.newStart;
        let remO = h.oldLines;
        let remN = h.newLines;
        i++;
        while (i < lines.length && (remO > 0 || remN > 0 || (lines[i] || '').startsWith('\\'))) {
          const l = lines[i];
          if (l.startsWith('\\')) {
            i++;
            continue; // "\ No newline at end of file"
          }
          const c = l[0];
          if (c === '+') {
            h.lines.push({ type: 'add', oldLine: null, newLine: n++, text: l.slice(1) });
            remN--;
          } else if (c === '-') {
            h.lines.push({ type: 'del', oldLine: o++, newLine: null, text: l.slice(1) });
            remO--;
          } else if (c === ' ' || l === '') {
            h.lines.push({ type: 'ctx', oldLine: o++, newLine: n++, text: l.slice(1) });
            remO--;
            remN--;
          } else break;
          i++;
        }
        f.hunks.push(h);
        continue;
      }
    }
    i++;
  }
  finish();
  return { files };
}

export function commentableLines(parsed) {
  const map = new Map();
  for (const f of parsed.files) {
    if (f.binary || f.status === 'deleted') continue;
    const set = map.get(f.path) || new Set();
    for (const h of f.hunks) for (const l of h.lines) if (l.newLine != null) set.add(l.newLine);
    map.set(f.path, set);
  }
  return map;
}

export function lineText(parsed, path, line) {
  const f = parsed.files.find((x) => x.path === path);
  if (!f) return null;
  for (const h of f.hunks) for (const l of h.lines) if (l.newLine === line) return l.text;
  return null;
}

/** 'ADDED' | 'CONTEXT' | null for a new-side line; helper for DC anchors. */
export function lineTypeAt(parsed, path, line) {
  const f = parsed.files.find((x) => x.path === path);
  if (!f) return null;
  for (const h of f.hunks) for (const l of h.lines) if (l.newLine === line) return l.type === 'add' ? 'ADDED' : 'CONTEXT';
  return null;
}

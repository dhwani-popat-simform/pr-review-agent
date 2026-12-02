// Minimal argv parser: positionals + --flag [value]. Booleans are listed explicitly.
const BOOLEAN = new Set(['post', 'dry-run', 'help', 'yes']);

export function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      const key = (eq > 0 ? a.slice(2, eq) : a.slice(2));
      if (BOOLEAN.has(key)) { flags[key] = true; continue; }
      if (eq > 0) { flags[key] = a.slice(eq + 1); continue; }
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) throw new UsageError(`--${key} requires a value`);
      flags[key] = next;
      i++;
    } else positionals.push(a);
  }
  return { positionals, flags };
}

export class UsageError extends Error {
  constructor(m) { super(m); this.name = 'UsageError'; this.exitCode = 2; }
}
export class InputError extends Error {
  constructor(m) { super(m); this.name = 'InputError'; this.exitCode = 3; }
}

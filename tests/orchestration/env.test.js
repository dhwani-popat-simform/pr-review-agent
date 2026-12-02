import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseDotenv, loadDotenv } from '../../src/utils/env.js';

test('parseDotenv handles quotes, export, comments', () => {
  const o = parseDotenv('# c\nexport BITBUCKET_REPO="my repo"\nBITBUCKET_WORKSPACE=ws # trailing\nbad line\n');
  assert.deepEqual(o, { BITBUCKET_REPO: 'my repo', BITBUCKET_WORKSPACE: 'ws' });
});

test('loadDotenv never overrides, ignores non-allowed keys, tolerates missing file', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'env-')), '.env');
  fs.writeFileSync(f, 'BITBUCKET_TOKEN=fromfile\nBITBUCKET_REPO=r\nPATH=/evil\nOTHER=x\n');
  const env = { BITBUCKET_TOKEN: 'fromshell' };
  const applied = loadDotenv(f, env);
  assert.deepEqual(applied, ['BITBUCKET_REPO']);
  assert.equal(env.BITBUCKET_TOKEN, 'fromshell');
  assert.equal(env.PATH, undefined);
  assert.deepEqual(loadDotenv('/nonexistent/.env', {}), []);
});

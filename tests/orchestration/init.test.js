import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mergeDotenv, resolveDefaults, validateSettings } from '../../src/utils/init.js';
import { main } from '../../src/orchestration/cli.js';
import { parseDotenv } from '../../src/utils/env.js';

test('mergeDotenv updates known keys in place, keeps unrelated lines, skips empty values', () => {
  const out = mergeDotenv('# keep\nFOO=1\nBITBUCKET_REPO=old\n', { BITBUCKET_REPO: 'new', BITBUCKET_USER: '', BITBUCKET_TOKEN: 't' });
  assert.equal(out, '# keep\nFOO=1\nBITBUCKET_REPO=new\nBITBUCKET_TOKEN=t\n');
});

test('resolveDefaults precedence: flag > env > remote guess; token never from flags', () => {
  const guess = { flavor: 'cloud', workspace: 'gws', repoSlug: 'grepo' };
  const v = resolveDefaults({ repo: 'flagrepo', token: 'nope' }, { BITBUCKET_WORKSPACE: 'envws' }, guess);
  assert.equal(v.BITBUCKET_REPO, 'flagrepo');
  assert.equal(v.BITBUCKET_WORKSPACE, 'envws');
  assert.equal(v.BITBUCKET_FLAVOR, 'cloud');
  assert.equal(v.BITBUCKET_TOKEN, '');
});

test('validateSettings requires workspace/repo/token, and base URL for datacenter', () => {
  assert.deepEqual(validateSettings({ BITBUCKET_FLAVOR: 'datacenter' }), ['BITBUCKET_BASE_URL', 'BITBUCKET_WORKSPACE', 'BITBUCKET_REPO', 'BITBUCKET_TOKEN']);
  assert.throws(() => validateSettings({ BITBUCKET_FLAVOR: 'x' }), /flavor/);
});

test('config init --yes writes a 0600 .env from flags + env token, without echoing the token', async () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'init-')), '.env');
  const out = await main(['config', 'init', '--yes', '--workspace', 'ws', '--repo', 'r', '--env-file', f, '--repo-path', os.tmpdir()], { BITBUCKET_TOKEN: 'sekret' });
  assert.equal(out.ok, true);
  assert.equal(out.auth, 'bearer');
  assert.ok(!JSON.stringify(out).includes('sekret'));
  assert.deepEqual(parseDotenv(fs.readFileSync(f, 'utf8')), { BITBUCKET_WORKSPACE: 'ws', BITBUCKET_REPO: 'r', BITBUCKET_TOKEN: 'sekret' });
  assert.equal(fs.statSync(f).mode & 0o777, 0o600);
});

test('config init --yes without a token fails with exit 2', async () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'init-')), '.env');
  await assert.rejects(main(['config', 'init', '--yes', '--workspace', 'ws', '--repo', 'r', '--env-file', f, '--repo-path', os.tmpdir()], {}), (e) => e.exitCode === 2 && /BITBUCKET_TOKEN/.test(e.message));
  assert.equal(fs.existsSync(f), false);
});

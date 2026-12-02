import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig, ConfigError, repoRefFromRemoteUrl } from '../../src/bitbucket/config.js';

test('loadConfig cloud defaults + bearer', () => {
  const c = loadConfig({ BITBUCKET_BASE_URL: 'https://bitbucket.org', BITBUCKET_WORKSPACE: 'w', BITBUCKET_REPO: 'r', BITBUCKET_TOKEN: 't' });
  assert.deepEqual(c, { flavor: 'cloud', baseUrl: 'https://bitbucket.org', workspace: 'w', repoSlug: 'r', auth: { type: 'bearer', token: 't' } });
});
test('loadConfig basic auth with user, datacenter inferred', () => {
  const c = loadConfig({ BITBUCKET_BASE_URL: 'https://bb.corp.com/', BITBUCKET_WORKSPACE: 'P', BITBUCKET_REPO: 'r', BITBUCKET_TOKEN: 't', BITBUCKET_USER: 'u' });
  assert.equal(c.flavor, 'datacenter');
  assert.equal(c.baseUrl, 'https://bb.corp.com');
  assert.deepEqual(c.auth, { type: 'basic', token: 't', user: 'u' });
});
test('loadConfig lists missing vars without leaking secrets', () => {
  assert.throws(() => loadConfig({ BITBUCKET_TOKEN: 'sekret' }), (e) => {
    assert.ok(e instanceof ConfigError);
    assert.deepEqual(e.missing, ['BITBUCKET_WORKSPACE', 'BITBUCKET_REPO']);
    assert.ok(!e.message.includes('sekret'));
    return true;
  });
});
test('loadConfig rejects bad flavor', () => {
  assert.throws(() => loadConfig({ BITBUCKET_FLAVOR: 'x' }), ConfigError);
});
test('repoRefFromRemoteUrl variants', () => {
  assert.deepEqual(repoRefFromRemoteUrl('git@bitbucket.org:ws/repo.git'), { flavor: 'cloud', baseUrl: 'https://bitbucket.org', workspace: 'ws', repoSlug: 'repo' });
  assert.deepEqual(repoRefFromRemoteUrl('https://me@bitbucket.org/ws/repo.git'), { flavor: 'cloud', baseUrl: 'https://bitbucket.org', workspace: 'ws', repoSlug: 'repo' });
  assert.deepEqual(repoRefFromRemoteUrl('ssh://git@bb.corp.com:7999/PROJ/repo.git'), { flavor: 'datacenter', baseUrl: 'https://bb.corp.com', workspace: 'PROJ', repoSlug: 'repo' });
  assert.deepEqual(repoRefFromRemoteUrl('https://bb.corp.com/scm/proj/repo.git'), { flavor: 'datacenter', baseUrl: 'https://bb.corp.com', workspace: 'proj', repoSlug: 'repo' });
  assert.deepEqual(repoRefFromRemoteUrl('https://u:p@bb.corp.com/bitbucket/scm/proj/repo.git'), { flavor: 'datacenter', baseUrl: 'https://bb.corp.com/bitbucket', workspace: 'proj', repoSlug: 'repo' });
  assert.throws(() => repoRefFromRemoteUrl(''), ConfigError);
});

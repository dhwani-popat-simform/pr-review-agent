// Bitbucket configuration. Never logs or echoes secret values.

export class ConfigError extends Error {
  constructor(message, missing = []) {
    super(message);
    this.name = 'ConfigError';
    this.missing = missing;
  }
}

const CLOUD_HOSTS = new Set(['bitbucket.org', 'www.bitbucket.org', 'api.bitbucket.org']);

function hostOf(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function loadConfig(env = process.env) {
  const get = (k) => (env[k] && String(env[k]).trim()) || '';
  let flavor = get('BITBUCKET_FLAVOR').toLowerCase();
  let baseUrl = get('BITBUCKET_BASE_URL');
  const workspace = get('BITBUCKET_WORKSPACE');
  const repoSlug = get('BITBUCKET_REPO');
  const token = get('BITBUCKET_TOKEN');
  const user = get('BITBUCKET_USER');

  if (flavor && flavor !== 'cloud' && flavor !== 'datacenter') {
    throw new ConfigError('BITBUCKET_FLAVOR must be "cloud" or "datacenter"', ['BITBUCKET_FLAVOR']);
  }
  if (!flavor && baseUrl) flavor = CLOUD_HOSTS.has(hostOf(baseUrl)) ? 'cloud' : 'datacenter';
  if (!flavor && !baseUrl) flavor = 'cloud';
  if (!baseUrl && flavor === 'cloud') baseUrl = 'https://bitbucket.org';

  const missing = [];
  if (!baseUrl) missing.push('BITBUCKET_BASE_URL');
  if (!workspace) missing.push('BITBUCKET_WORKSPACE');
  if (!repoSlug) missing.push('BITBUCKET_REPO');
  if (!token) missing.push('BITBUCKET_TOKEN');
  if (missing.length) throw new ConfigError(`Missing required environment variables: ${missing.join(', ')}`, missing);

  const auth = user ? { type: 'basic', token, user } : { type: 'bearer', token };
  return { flavor, baseUrl: baseUrl.replace(/\/+$/, ''), workspace, repoSlug, auth };
}

/**
 * Derive a RepoRef from a git remote URL.
 * Cloud: git@bitbucket.org:ws/repo.git, https://user@bitbucket.org/ws/repo.git
 * DC:    ssh://git@host:7999/PROJ/repo.git, https://host[/ctx]/scm/proj/repo.git
 */
export function repoRefFromRemoteUrl(url) {
  const raw = String(url || '').trim();
  if (!raw) throw new ConfigError('Empty remote URL');
  let host;
  let path;
  let scheme = 'https';
  let m;
  if ((m = raw.match(/^([\w.-]+@)?([\w.-]+):(?!\/\/)(?!\d+\/)(.+)$/)) && !/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
    // scp-like: git@host:path
    host = m[2];
    path = m[3];
    scheme = 'ssh';
  } else {
    let u;
    try {
      u = new URL(raw);
    } catch {
      throw new ConfigError('Unrecognised git remote URL');
    }
    host = u.hostname;
    path = u.pathname;
    scheme = u.protocol.replace(':', '');
  }
  path = path.replace(/^\/+/, '').replace(/\.git$/, '').replace(/\/+$/, '');
  const parts = path.split('/').filter(Boolean);
  const isCloud = CLOUD_HOSTS.has(host.toLowerCase());
  if (isCloud) {
    if (parts.length < 2) throw new ConfigError('Cannot parse workspace/repo from remote URL');
    return { flavor: 'cloud', baseUrl: 'https://bitbucket.org', workspace: parts[0], repoSlug: parts[1] };
  }
  // Data Center
  const scmIdx = parts.indexOf('scm');
  let ctx = [];
  let rest = parts;
  if (scmIdx >= 0) {
    ctx = parts.slice(0, scmIdx);
    rest = parts.slice(scmIdx + 1);
  }
  if (rest.length < 2) throw new ConfigError('Cannot parse project/repo from remote URL');
  const [project, repoSlug] = rest.slice(-2);
  // UNVERIFIED: for ssh remotes the web/REST base is assumed to be https://<host> (ssh port is not the HTTP port).
  const baseUrl = `https://${host}${scheme === 'http' ? '' : ''}${ctx.length ? '/' + ctx.join('/') : ''}`;
  return { flavor: 'datacenter', baseUrl, workspace: project, repoSlug };
}

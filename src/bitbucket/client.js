// Bitbucket client: Cloud REST 2.0 and Data Center REST 1.0 behind one interface.
// Deliberately exposes NO approve/decline/merge/source-edit operations.
// Secrets: the Authorization header is built once and never logged or put in errors.

/** Strip a configured token, base64(user:token) and any `Bearer x` / `Basic x` text from a string. */
export function redactSecrets(text, secrets = []) {
  let s = String(text ?? '');
  for (const sec of secrets) if (sec && String(sec).length >= 4) s = s.split(String(sec)).join('[REDACTED]');
  return s.replace(/\b(Bearer|Basic)\s+[^\s"',;]+/gi, '$1 [REDACTED]');
}

export function secretsOf(auth) {
  if (!auth?.token) return [];
  const out = [auth.token];
  if (auth.user) out.push(Buffer.from(`${auth.user}:${auth.token}`).toString('base64'));
  return out;
}

export class BitbucketError extends Error {
  constructor(message, { status = 0, endpoint = '' } = {}) {
    super(message);
    this.name = 'BitbucketError';
    this.status = status;
    this.endpoint = endpoint;
  }
}

const MAX_RETRIES = 3;
const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));
const enc = encodeURIComponent;

function authHeader(auth) {
  if (auth.type === 'basic') return 'Basic ' + Buffer.from(`${auth.user}:${auth.token}`).toString('base64');
  return `Bearer ${auth.token}`;
}

export function createClient(config, { fetch = globalThis.fetch, sleep = defaultSleep } = {}) {
  const isCloud = config.flavor === 'cloud';
  // Cloud REST lives on api.bitbucket.org even when the web host is bitbucket.org.
  const apiBase = isCloud && /^https?:\/\/(www\.)?bitbucket\.org$/i.test(config.baseUrl)
    ? 'https://api.bitbucket.org'
    : config.baseUrl.replace(/\/+$/, '');
  const origin = new URL(apiBase).origin;
  const header = authHeader(config.auth);
  const secrets = [...secretsOf(config.auth), header.replace(/^(Bearer|Basic) /, '')];
  const redact = (x) => redactSecrets(x, secrets);
  const ws = enc(config.workspace);
  const repo = enc(config.repoSlug);
  const prBase = isCloud
    ? `/2.0/repositories/${ws}/${repo}/pullrequests`
    : `/rest/api/1.0/projects/${ws}/repos/${repo}/pull-requests`;

  async function request(method, pathOrUrl, { body, accept = 'application/json', raw = false } = {}) {
    const url = pathOrUrl.startsWith('http') ? pathOrUrl : apiBase + pathOrUrl;
    if (new URL(url).origin !== origin) {
      // Never send credentials to a host other than the configured one (e.g. a hostile `next` link).
      throw new BitbucketError('Refusing request to foreign origin', { endpoint: new URL(url).pathname });
    }
    const endpoint = `${method} ${new URL(url).pathname}`;
    const init = {
      method,
      headers: { Authorization: header, Accept: accept, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    };
    let lastErr;
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      let res;
      try {
        res = await fetch(url, init);
      } catch (e) {
        lastErr = new BitbucketError(redact(`Network error: ${e && e.message ? e.message : 'unknown'}`), { endpoint });
        // A POST that may have reached the server is not idempotent: never re-send it (duplicate comment).
        if (attempt < MAX_RETRIES && method !== 'POST') {
          await sleep(backoff(attempt));
          continue;
        }
        throw lastErr;
      }
      if (res.ok) {
        if (raw) return res.text();
        if (res.status === 204) return null;
        const t = await res.text();
        return t ? JSON.parse(t) : null;
      }
      // 429 means not processed (safe for POST); 5xx on POST may have been applied, so only retry idempotent methods.
      if ((res.status === 429 || (res.status >= 500 && method !== 'POST')) && attempt < MAX_RETRIES) {
        await sleep(retryDelay(res, attempt));
        continue;
      }
      throw await toError(res, endpoint);
    }
    throw lastErr;
  }

  function backoff(attempt) {
    return 500 * 2 ** attempt;
  }
  function retryDelay(res, attempt) {
    const ra = res.headers && res.headers.get && res.headers.get('retry-after');
    const secs = ra ? Number(ra) : NaN;
    return Number.isFinite(secs) && secs >= 0 ? Math.min(secs * 1000, 30000) : backoff(attempt);
  }
  async function toError(res, endpoint) {
    let detail = '';
    try {
      const j = JSON.parse(await res.text());
      // Cloud: {error:{message}}  DC: {errors:[{message}]}
      detail = (j && j.error && j.error.message) || (j && j.errors && j.errors[0] && j.errors[0].message) || '';
    } catch { /* ignore non-JSON body */ }
    const label = { 400: 'Bad request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not found', 409: 'Conflict', 429: 'Rate limited' }[res.status]
      || (res.status >= 500 ? 'Server error' : 'Request failed');
    return new BitbucketError(redact(`${label} (${res.status})${detail ? ': ' + redact(String(detail)).slice(0, 300) : ''}`), { status: res.status, endpoint });
  }

  async function paginate(path) {
    const out = [];
    if (isCloud) {
      let url = `${path}${path.includes('?') ? '&' : '?'}pagelen=100`;
      while (url) {
        const page = await request('GET', url);
        out.push(...((page && page.values) || []));
        url = page && page.next ? page.next : null;
      }
    } else {
      let start = 0;
      for (;;) {
        const page = await request('GET', `${path}${path.includes('?') ? '&' : '?'}limit=100&start=${start}`);
        out.push(...((page && page.values) || []));
        if (!page || page.isLastPage !== false || page.nextPageStart == null) break;
        start = page.nextPageStart;
      }
    }
    return out;
  }

  // ---- mappers ----
  const mapPR = (p) => isCloud
    ? {
        id: p.id, title: p.title, description: p.description || '',
        author: p.author?.display_name || p.author?.nickname || '',
        state: p.state,
        sourceBranch: p.source?.branch?.name, destBranch: p.destination?.branch?.name,
        sourceCommit: p.source?.commit?.hash, destCommit: p.destination?.commit?.hash,
        url: p.links?.html?.href || '',
      }
    : {
        id: p.id, title: p.title, description: p.description || '',
        author: p.author?.user?.displayName || p.author?.user?.name || '',
        state: p.state,
        sourceBranch: p.fromRef?.displayId, destBranch: p.toRef?.displayId,
        sourceCommit: p.fromRef?.latestCommit, destCommit: p.toRef?.latestCommit,
        url: p.links?.self?.[0]?.href || '',
      };

  const mapCommit = (c) => isCloud
    ? { hash: c.hash, message: c.message || '', author: c.author?.user?.display_name || c.author?.raw || '', date: c.date || '' }
    : {
        hash: c.id, message: c.message || '', author: c.author?.displayName || c.author?.name || '',
        // UNVERIFIED: DC commit timestamp field is authorTimestamp (epoch ms).
        date: c.authorTimestamp != null ? new Date(c.authorTimestamp).toISOString() : '',
      };

  const mapCloudComment = (c) => ({
    id: c.id, text: c.content?.raw || '',
    path: c.inline?.path ?? null,
    line: c.inline?.to ?? null,
    author: c.user?.display_name || c.user?.nickname || '',
    createdOn: c.created_on || '',
    deleted: !!c.deleted,
  });

  const mapDcComment = (c, anchor) => ({
    id: c.id, text: c.text || '',
    path: anchor?.path ?? c.anchor?.path ?? null,
    line: anchor?.line ?? c.anchor?.line ?? null,
    author: c.author?.displayName || c.author?.name || '',
    // UNVERIFIED: DC comment createdDate is epoch ms.
    createdOn: c.createdDate != null ? new Date(c.createdDate).toISOString() : '',
    // UNVERIFIED: DC has no `deleted` flag on activities; deleted comments are simply absent.
    deleted: false,
  });

  function flattenDc(c, anchor, out) {
    out.push(mapDcComment(c, anchor));
    for (const r of c.comments || []) flattenDc(r, anchor, out);
  }

  // ---- DC JSON diff -> unified text (fallback when `.diff` is unavailable) ----
  function dcJsonToUnified(json) {
    const out = [];
    for (const d of json.diffs || []) {
      const src = d.source?.toString;
      const dst = d.destination?.toString;
      const a = src ?? dst;
      const b = dst ?? src;
      const q = (p) => (/[\s"\\]|[^\x20-\x7e]/.test(p) ? JSON.stringify(p) : p);
      out.push(`diff --git ${q('a/' + a)} ${q('b/' + b)}`);
      if (!src) out.push('new file mode 100644');
      if (!dst) out.push('deleted file mode 100644');
      if (src && dst && src !== dst) out.push(`rename from ${q(src)}`, `rename to ${q(dst)}`);
      out.push(`--- ${src ? q('a/' + src) : '/dev/null'}`, `+++ ${dst ? q('b/' + dst) : '/dev/null'}`);
      for (const h of d.hunks || []) {
        out.push(`@@ -${h.sourceLine},${h.sourceSpan} +${h.destinationLine},${h.destinationSpan} @@`);
        for (const s of h.segments || []) {
          const p = s.type === 'ADDED' ? '+' : s.type === 'REMOVED' ? '-' : ' ';
          for (const l of s.lines || []) out.push(p + (l.line ?? ''));
        }
      }
    }
    return out.join('\n') + '\n';
  }

  // ---- public API ----
  return {
    async getPR(id) {
      return mapPR(await request('GET', `${prBase}/${enc(id)}`));
    },

    async getDiff(id) {
      if (isCloud) {
        // UNVERIFIED: Cloud /diff answers 302 to a repo diff URL; relies on fetch following redirects.
        return request('GET', `${prBase}/${enc(id)}/diff`, { accept: 'text/plain', raw: true });
      }
      try {
        // UNVERIFIED: `.diff` suffix endpoint exists on newer DC (>= 7.x); older versions 404.
        return await request('GET', `${prBase}/${enc(id)}.diff`, { accept: 'text/plain', raw: true });
      } catch (e) {
        if (!(e instanceof BitbucketError) || e.status !== 404) throw e;
        // UNVERIFIED: JSON diff shape {diffs:[{source:{toString},destination:{toString},hunks:[{sourceLine,sourceSpan,destinationLine,destinationSpan,segments:[{type,lines:[{line}]}]}]}]}
        const json = await request('GET', `${prBase}/${enc(id)}/diff?contextLines=3&whitespace=show`);
        return dcJsonToUnified(json);
      }
    },

    async getCommits(id) {
      return (await paginate(`${prBase}/${enc(id)}/commits`)).map(mapCommit);
    },

    async listComments(id) {
      if (isCloud) return (await paginate(`${prBase}/${enc(id)}/comments`)).map(mapCloudComment);
      // DC: comments are only exposed through the activities feed.
      const out = [];
      for (const a of await paginate(`${prBase}/${enc(id)}/activities`)) {
        if (a.action === 'COMMENTED' && a.comment) flattenDc(a.comment, a.commentAnchor, out);
      }
      return out;
    },

    /** New-file side inline comment. `lineType` ('ADDED'|'CONTEXT') only matters for DC; default 'ADDED'. */
    async postInlineComment(id, { path, line, text, commitHash, lineType, fromHash }) {
      if (isCloud) {
        const r = await request('POST', `${prBase}/${enc(id)}/comments`, {
          body: { content: { raw: text }, inline: { path, to: line } },
        });
        return { id: r.id };
      }
      // UNVERIFIED: fromHash=destination commit (toRef.latestCommit), toHash=source commit; DC may want the merge-base instead.
      let from = fromHash;
      let to = commitHash;
      if (!from || !to) {
        const pr = await this.getPR(id);
        from = from || pr.destCommit;
        to = to || pr.sourceCommit;
      }
      const r = await request('POST', `${prBase}/${enc(id)}/comments`, {
        body: {
          text,
          anchor: {
            path, line, lineType: lineType === 'CONTEXT' ? 'CONTEXT' : 'ADDED',
            fileType: 'TO', diffType: 'EFFECTIVE', fromHash: from, toHash: to,
          },
        },
      });
      return { id: r.id };
    },

    async postSummary(id, text) {
      const r = await request('POST', `${prBase}/${enc(id)}/comments`, {
        body: isCloud ? { content: { raw: text } } : { text },
      });
      return { id: r.id };
    },
  };
}

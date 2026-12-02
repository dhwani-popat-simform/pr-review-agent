import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClient, BitbucketError } from '../../src/bitbucket/client.js';

const cloudCfg = { flavor: 'cloud', baseUrl: 'https://bitbucket.org', workspace: 'ws', repoSlug: 'repo', auth: { type: 'bearer', token: 'SECRET-TOKEN' } };
const dcCfg = { flavor: 'datacenter', baseUrl: 'https://bb.corp.com', workspace: 'PROJ', repoSlug: 'repo', auth: { type: 'basic', user: 'u', token: 'SECRET-TOKEN' } };

function res(status, body, headers = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body ?? '');
  return { ok: status >= 200 && status < 300, status, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, text: async () => text };
}
function mock(handler) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init, body: init.body ? JSON.parse(init.body) : undefined });
    return handler(url, init, calls.length);
  };
  return { fetch, calls };
}
const noSleep = { sleep: async () => {} };

test('cloud getPR maps fields, uses api host + bearer', async () => {
  const m = mock(() => res(200, {
    id: 7, title: 'T', description: 'D', author: { display_name: 'Ann' }, state: 'OPEN',
    source: { branch: { name: 'feat' }, commit: { hash: 'abc' } }, destination: { branch: { name: 'main' }, commit: { hash: 'def' } },
    links: { html: { href: 'https://bitbucket.org/ws/repo/pull-requests/7' } },
  }));
  const pr = await createClient(cloudCfg, { fetch: m.fetch, ...noSleep }).getPR(7);
  assert.deepEqual(pr, { id: 7, title: 'T', description: 'D', author: 'Ann', state: 'OPEN', sourceBranch: 'feat', destBranch: 'main', sourceCommit: 'abc', destCommit: 'def', url: 'https://bitbucket.org/ws/repo/pull-requests/7' });
  assert.equal(m.calls[0].url, 'https://api.bitbucket.org/2.0/repositories/ws/repo/pullrequests/7');
  assert.equal(m.calls[0].init.headers.Authorization, 'Bearer SECRET-TOKEN');
});

test('dc getPR maps fromRef.latestCommit, basic auth', async () => {
  const m = mock(() => res(200, {
    id: 3, title: 'T', description: null, author: { user: { displayName: 'Bob' } }, state: 'OPEN',
    fromRef: { displayId: 'feat', latestCommit: 'aaa' }, toRef: { displayId: 'main', latestCommit: 'bbb' },
    links: { self: [{ href: 'https://bb.corp.com/projects/PROJ/repos/repo/pull-requests/3' }] },
  }));
  const pr = await createClient(dcCfg, { fetch: m.fetch, ...noSleep }).getPR(3);
  assert.equal(pr.sourceCommit, 'aaa');
  assert.equal(pr.destCommit, 'bbb');
  assert.equal(pr.author, 'Bob');
  assert.equal(m.calls[0].url, 'https://bb.corp.com/rest/api/1.0/projects/PROJ/repos/repo/pull-requests/3');
  assert.equal(m.calls[0].init.headers.Authorization, 'Basic ' + Buffer.from('u:SECRET-TOKEN').toString('base64'));
});

test('cloud pagination follows next; comments mapped', async () => {
  const m = mock((url) => url.includes('page=2')
    ? res(200, { values: [{ id: 2, content: { raw: 'b' }, user: { display_name: 'X' }, created_on: 'd2', deleted: true }] })
    : res(200, { values: [{ id: 1, content: { raw: 'a' }, inline: { path: 'f.js', to: 5 }, user: { display_name: 'Y' }, created_on: 'd1' }], next: 'https://api.bitbucket.org/2.0/x?page=2' }));
  const c = await createClient(cloudCfg, { fetch: m.fetch, ...noSleep }).listComments(1);
  assert.equal(m.calls.length, 2);
  assert.deepEqual(c, [
    { id: 1, text: 'a', path: 'f.js', line: 5, author: 'Y', createdOn: 'd1', deleted: false },
    { id: 2, text: 'b', path: null, line: null, author: 'X', createdOn: 'd2', deleted: true },
  ]);
});

test('cloud refuses next link to foreign origin (no token leak)', async () => {
  const m = mock(() => res(200, { values: [], next: 'https://evil.example/steal' }));
  await assert.rejects(createClient(cloudCfg, { fetch: m.fetch, ...noSleep }).getCommits(1), (e) => e instanceof BitbucketError && !e.message.includes('SECRET'));
  assert.equal(m.calls.length, 1);
});

test('dc pagination via isLastPage/nextPageStart; commits mapped', async () => {
  const m = mock((url) => url.includes('start=2')
    ? res(200, { values: [{ id: 'h3', message: 'm3', author: { displayName: 'C' }, authorTimestamp: 0 }], isLastPage: true })
    : res(200, { values: [{ id: 'h1', message: 'm1', author: { name: 'a' } }, { id: 'h2', message: 'm2', author: { name: 'b' } }], isLastPage: false, nextPageStart: 2 }));
  const cs = await createClient(dcCfg, { fetch: m.fetch, ...noSleep }).getCommits(3);
  assert.deepEqual(cs.map((c) => c.hash), ['h1', 'h2', 'h3']);
  assert.equal(cs[2].date, '1970-01-01T00:00:00.000Z');
  assert.match(m.calls[1].url, /start=2/);
});

test('dc listComments flattens activities and replies', async () => {
  const m = mock(() => res(200, { isLastPage: true, values: [
    { action: 'OPENED' },
    { action: 'COMMENTED', commentAnchor: { path: 'a.js', line: 9 }, comment: { id: 1, text: 't', author: { displayName: 'A' }, createdDate: 1000, comments: [{ id: 2, text: 'r', author: { displayName: 'B' }, createdDate: 2000, comments: [] }] } },
    { action: 'COMMENTED', comment: { id: 3, text: 'g', author: { name: 'C' }, createdDate: 3000 } },
  ] }));
  const cs = await createClient(dcCfg, { fetch: m.fetch, ...noSleep }).listComments(3);
  assert.deepEqual(cs.map((c) => [c.id, c.path, c.line, c.author]), [[1, 'a.js', 9, 'A'], [2, 'a.js', 9, 'B'], [3, null, null, 'C']]);
  assert.match(m.calls[0].url, /\/activities/);
});

test('cloud postInlineComment / postSummary payloads', async () => {
  const m = mock(() => res(201, { id: 99 }));
  const c = createClient(cloudCfg, { fetch: m.fetch, ...noSleep });
  assert.deepEqual(await c.postInlineComment(7, { path: 'a.js', line: 12, text: 'hi', commitHash: 'abc' }), { id: 99 });
  assert.deepEqual(m.calls[0].body, { content: { raw: 'hi' }, inline: { path: 'a.js', to: 12 } });
  assert.equal(m.calls[0].init.method, 'POST');
  await c.postSummary(7, 'sum');
  assert.deepEqual(m.calls[1].body, { content: { raw: 'sum' } });
});

test('dc postInlineComment anchor: default ADDED, CONTEXT honoured, hashes', async () => {
  const m = mock(() => res(201, { id: 5 }));
  const c = createClient(dcCfg, { fetch: m.fetch, ...noSleep });
  await c.postInlineComment(3, { path: 'a.js', line: 4, text: 'x', commitHash: 'src1', fromHash: 'dst1' });
  assert.deepEqual(m.calls[0].body, { text: 'x', anchor: { path: 'a.js', line: 4, lineType: 'ADDED', fileType: 'TO', diffType: 'EFFECTIVE', fromHash: 'dst1', toHash: 'src1' } });
  await c.postInlineComment(3, { path: 'a.js', line: 4, text: 'x', commitHash: 'src1', fromHash: 'dst1', lineType: 'CONTEXT' });
  assert.equal(m.calls[1].body.anchor.lineType, 'CONTEXT');
  await c.postSummary(3, 's');
  assert.deepEqual(m.calls[2].body, { text: 's' });
});

test('dc postInlineComment fetches destCommit when fromHash omitted', async () => {
  const m = mock((url, init) => init.method === 'GET'
    ? res(200, { id: 3, fromRef: { latestCommit: 'S' }, toRef: { latestCommit: 'D' } })
    : res(201, { id: 8 }));
  await createClient(dcCfg, { fetch: m.fetch, ...noSleep }).postInlineComment(3, { path: 'p', line: 1, text: 't', commitHash: 'S' });
  assert.equal(m.calls[1].body.anchor.fromHash, 'D');
  assert.equal(m.calls[1].body.anchor.toHash, 'S');
});

test('getDiff returns text (cloud, dc .diff); dc falls back to JSON on 404', async () => {
  const text = 'diff --git a/x b/x\n';
  let m = mock(() => res(200, text));
  assert.equal(await createClient(cloudCfg, { fetch: m.fetch, ...noSleep }).getDiff(1), text);
  assert.match(m.calls[0].url, /pullrequests\/1\/diff$/);
  m = mock(() => res(200, text));
  assert.equal(await createClient(dcCfg, { fetch: m.fetch, ...noSleep }).getDiff(1), text);
  assert.match(m.calls[0].url, /pull-requests\/1\.diff$/);
  m = mock((url) => url.endsWith('.diff') ? res(404, { errors: [{ message: 'nope' }] }) : res(200, { diffs: [{ source: null, destination: { toString: 'n.txt' }, hunks: [{ sourceLine: 0, sourceSpan: 0, destinationLine: 1, destinationSpan: 1, segments: [{ type: 'ADDED', lines: [{ line: 'hi' }] }] }] }] }));
  const out = await createClient(dcCfg, { fetch: m.fetch, ...noSleep }).getDiff(1);
  const { parseDiff } = await import('../../src/bitbucket/diff.js');
  const f = parseDiff(out).files[0];
  assert.deepEqual([f.path, f.status, f.hunks[0].lines[0].text], ['n.txt', 'added', 'hi']);
});

test('retries 429 and 5xx with backoff then succeeds; honours Retry-After', async () => {
  const sleeps = [];
  const seq = [res(429, '', { 'retry-after': '2' }), res(503, ''), res(200, { id: 1 })];
  const m = mock((u, i, n) => seq[n - 1]);
  await createClient(cloudCfg, { fetch: m.fetch, sleep: async (ms) => sleeps.push(ms) }).getPR(1);
  assert.equal(m.calls.length, 3);
  assert.deepEqual(sleeps, [2000, 1000]);
});

test('gives up after 3 retries with BitbucketError{status,endpoint}', async () => {
  const m = mock(() => res(500, { error: { message: 'boom' } }));
  await assert.rejects(createClient(cloudCfg, { fetch: m.fetch, ...noSleep }).getPR(1), (e) => {
    assert.ok(e instanceof BitbucketError);
    assert.equal(e.status, 500);
    assert.match(e.endpoint, /pullrequests\/1$/);
    return true;
  });
  assert.equal(m.calls.length, 4);
});

test('network errors retried', async () => {
  let n = 0;
  const fetch = async () => { if (++n < 2) throw new Error('ECONNRESET'); return res(200, { id: 1 }); };
  await createClient(cloudCfg, { fetch, ...noSleep }).getPR(1);
  assert.equal(n, 2);
});

test('4xx not retried; errors mapped and never contain token', async () => {
  for (const [status, re] of [[401, /Unauthorized/], [403, /Forbidden/], [404, /Not found/]]) {
    const m = mock(() => res(status, { errors: [{ message: 'detail' }] }));
    await assert.rejects(createClient(dcCfg, { fetch: m.fetch, ...noSleep }).getPR(1), (e) => {
      assert.equal(e.status, status);
      assert.match(e.message, re);
      assert.ok(!e.message.includes('SECRET') && !e.endpoint.includes('SECRET') && !JSON.stringify(e).includes('SECRET'));
      return true;
    });
    assert.equal(m.calls.length, 1);
  }
});

test('client exposes no approve/decline/merge/edit methods', () => {
  for (const cfg of [cloudCfg, dcCfg]) {
    const names = Object.keys(createClient(cfg, { fetch: async () => res(200, {}) }));
    assert.deepEqual(names.sort(), ['getCommits', 'getDiff', 'getPR', 'listComments', 'postInlineComment', 'postSummary']);
    assert.ok(!names.some((n) => /approve|decline|merge|edit|source|update|delete/i.test(n)));
  }
});

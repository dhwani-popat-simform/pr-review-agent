// HTTP failure handling through the real CLI: 401/403/404/429/5xx/network/malformed; secrets never surface.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startBitbucket, makeWorld, finding, review, secretsOf, FLAVORS, SECRET } from './harness.js';

const PR_RE = (flavor) => (flavor === 'cloud' ? /\/pullrequests\/7$/ : /\/pull-requests\/7$/);
const noSecret = (srv, ...results) => {
  const needles = secretsOf(srv);
  for (const r of results) for (const n of needles) assert.ok(!r.all.includes(n), `secret leaked in output: ${r.all.slice(0, 300)}`);
};

async function setup(t, opts = {}) {
  const srv = await startBitbucket(opts);
  t.after(() => srv.close());
  return { srv, w: makeWorld(t, { server: srv }) };
}

for (const flavor of FLAVORS) {
  test(`[${flavor}] 401: fails fast (no retry), clear message, no secret anywhere, no run files`, async (t) => {
    const { srv, w } = await setup(t, { flavor });
    srv.fault({ status: 401 });
    const r = await w.fetch();
    assert.notEqual(r.code, 0);
    assert.match(r.json.error, /Unauthorized \(401\)/);
    assert.equal(srv.requests.filter((q) => PR_RE(flavor).test(q.path)).length, 1, '401 must not be retried');
    noSecret(srv, r);
    assert.deepEqual(w.leaks(secretsOf(srv)), []);
  });

  test(`[${flavor}] wrong token configured -> server 401 -> clean failure`, async (t) => {
    const srv = await startBitbucket({ flavor });
    t.after(() => srv.close());
    const w = makeWorld(t, { server: srv, token: 'WRONG-TOKEN-zzz' });
    const r = await w.fetch();
    assert.notEqual(r.code, 0);
    assert.match(r.json.error, /401/);
    assert.ok(!r.all.includes('WRONG-TOKEN-zzz'));
  });

  test(`[${flavor}] 404 PR: not found message, exit != 0, no retry`, async (t) => {
    const { srv, w } = await setup(t, { flavor });
    srv.fault({ status: 404, pathRe: PR_RE(flavor) });
    const r = await w.fetch();
    assert.notEqual(r.code, 0);
    assert.match(r.json.error, /Not found \(404\)/);
    assert.equal(srv.requests.filter((q) => PR_RE(flavor).test(q.path)).length, 1);
    noSecret(srv, r);
  });

  test(`[${flavor}] 403 on comment POST: reported per finding, no retry, run continues, exit 0 with errors listed`, async (t) => {
    const { srv, w } = await setup(t, { flavor });
    await w.fetch();
    await w.validate(review([finding(), finding({ line: 25, title: 'second', category: 'BUG' })]));
    srv.fault({ method: 'POST', status: 403, times: 2 });
    const p = await w.publish(true);
    assert.equal(p.code, 0, p.all);
    assert.equal(p.json.errors.length, 2);
    assert.match(p.json.errors[0], /Forbidden \(403\)/);
    assert.equal(p.json.posted.length, 0);
    assert.equal(srv.nonGet.filter((q) => q.method === 'POST').length, 3, '2 failed inline posts (no retry) + summary');
    noSecret(srv, p);
    assert.deepEqual(w.leaks(secretsOf(srv)), []);
    // failed findings must not be recorded as posted
    const v = await w.validate(review([finding()]));
    assert.equal(v.json.accepted, 1, 'a finding that failed to post must stay eligible');
  });

  test(`[${flavor}] 429 with Retry-After then success: transparently retried`, async (t) => {
    const { srv, w } = await setup(t, { flavor });
    srv.fault({ status: 429, headers: { 'retry-after': '0' }, pathRe: PR_RE(flavor), times: 2 });
    const r = await w.fetch();
    assert.equal(r.code, 0, r.all);
    assert.equal(srv.requests.filter((q) => PR_RE(flavor).test(q.path)).length, 3);
  });

  test(`[${flavor}] persistent 429: gives up after 1 + 3 attempts with a rate-limit error`, async (t) => {
    const { srv, w } = await setup(t, { flavor });
    srv.fault({ status: 429, headers: { 'retry-after': '0' }, pathRe: PR_RE(flavor) });
    const r = await w.fetch();
    assert.notEqual(r.code, 0);
    assert.match(r.json.error, /Rate limited \(429\)/);
    assert.equal(srv.requests.filter((q) => PR_RE(flavor).test(q.path)).length, 4);
    noSecret(srv, r);
  });

  test(`[${flavor}] 500 once then success: retried`, async (t) => {
    const { srv, w } = await setup(t, { flavor });
    srv.fault({ status: 500, pathRe: PR_RE(flavor), times: 1 });
    const r = await w.fetch();
    assert.equal(r.code, 0, r.all);
    assert.equal(srv.requests.filter((q) => PR_RE(flavor).test(q.path)).length, 2);
  });

  test(`[${flavor}] persistent 500: bounded retries (4 attempts), Server error message`, async (t) => {
    const { srv, w } = await setup(t, { flavor });
    srv.fault({ status: 503, pathRe: PR_RE(flavor) });
    const r = await w.fetch();
    assert.notEqual(r.code, 0);
    assert.match(r.json.error, /Server error \(503\)/);
    assert.equal(srv.requests.filter((q) => PR_RE(flavor).test(q.path)).length, 4);
    noSecret(srv, r);
  });

  test(`[${flavor}] server echoes the Authorization header in its error body: token must still not reach stdout/stderr`, async (t) => {
    const { srv, w } = await setup(t, { flavor });
    srv.fault({ status: 401, body: (rec) => JSON.stringify(flavor === 'cloud'
      ? { error: { message: `Invalid credentials presented: ${rec.auth}` } }
      : { errors: [{ message: `Invalid credentials presented: ${rec.auth}` }] }) });
    const r = await w.fetch();
    assert.notEqual(r.code, 0);
    noSecret(srv, r);
  });

  test(`[${flavor}] malformed 200 bodies (HTML login page, truncated JSON, empty, JSON null) fail cleanly without secrets or stack traces`, async (t) => {
    const { srv, w } = await setup(t, { flavor });
    for (const body of ['<html>Please sign in</html>', '{"id":7,"title":', '', 'null']) {
      srv.clearFaults();
      srv.fault({ status: 200, pathRe: PR_RE(flavor), body });
      const r = await w.fetch();
      assert.notEqual(r.code, 0, `body ${JSON.stringify(body)} must not be treated as success`);
      assert.ok(r.json?.error, `JSON error line expected for ${JSON.stringify(body)}: ${r.all}`);
      assert.ok(!/\n\s+at .*\.js:\d+/.test(r.all), 'no stack trace dump');
      noSecret(srv, r);
    }
  });
}

test('network failure (connection refused): bounded retries, error mentions nothing secret', async (t) => {
  const srv = await startBitbucket();
  const w = makeWorld(t, { server: srv });
  await srv.close(); // port now refuses
  const r = await w.fetch();
  assert.notEqual(r.code, 0);
  assert.match(r.json.error, /Network error|fetch failed|ECONNREFUSED/i);
  noSecret(srv, r);
});

test('Basic auth (Cloud API token + user): credentials sent, base64 form never leaks either', async (t) => {
  const srv = await startBitbucket({ user: 'me@example.com' });
  t.after(() => srv.close());
  const w = makeWorld(t, { server: srv });
  const r = await w.fetch();
  assert.equal(r.code, 0, r.all);
  assert.ok(srv.requests.every((q) => q.auth.startsWith('Basic ')));
  srv.fault({ status: 401, times: 1 });
  noSecret(srv, r);
  assert.deepEqual(w.leaks(secretsOf(srv)), []);
});

test('hostile pagination link pointing at another origin is refused; credentials are never sent there', async (t) => {
  const evil = [];
  const evilSrv = http.createServer((req, res) => { evil.push({ url: req.url, auth: req.headers.authorization }); res.end('{"values":[]}'); });
  await new Promise((r) => evilSrv.listen(0, '127.0.0.1', r));
  t.after(() => evilSrv.close());
  const srv = await startBitbucket({ flavor: 'cloud' });
  srv.state.opts.pageSize = 1;
  srv.addComment({ text: 'a' }); srv.addComment({ text: 'b' });
  srv.state.opts.nextOrigin = `http://127.0.0.1:${evilSrv.address().port}`;
  t.after(() => srv.close());
  const w = makeWorld(t, { server: srv });
  const r = await w.fetch();
  assert.notEqual(r.code, 0);
  assert.equal(evil.length, 0, 'no request may reach the foreign origin');
  noSecret(srv, r);
});

test('Cloud diff 302 redirect to same origin is followed; token header is not required to survive a cross-origin redirect', async (t) => {
  const srv = await startBitbucket({ flavor: 'cloud' });
  t.after(() => srv.close());
  const w = makeWorld(t, { server: srv });
  const r = await w.fetch();
  assert.equal(r.code, 0, r.all);
  const diffReqs = srv.requests.filter((q) => /\/diff/.test(q.path));
  assert.equal(diffReqs.length, 2); // 302 hop + target
});

test('POST 500 after the server already stored the comment must not create a duplicate (non-idempotent retry)', async (t) => {
  const { srv, w } = await setup(t, {});
  await w.fetch();
  await w.validate(review([finding()]));
  srv.fault({ method: 'POST', status: 502, storeFirst: true, times: 1, pathRe: /comments$/ });
  const p = await w.publish(true);
  assert.equal(p.code, 0, p.all);
  assert.equal(srv.comments.filter((c) => c.path === 'src/app.js' && c.line === 4).length, 1, 'client retried a non-idempotent POST that had already been applied');
});

test('summary POST failure after inline posts succeed: inline recorded as posted, error reported, re-run retries only the summary', async (t) => {
  const { srv, w } = await setup(t, {});
  await w.fetch();
  await w.validate(review([finding()]));
  srv.fault({ method: 'POST', status: 400, bodyRe: /prra:summary:/, times: 1 });
  const p1 = await w.publish(true);
  assert.equal(p1.code, 0, p1.all);
  assert.equal(p1.json.posted.length, 1);
  assert.equal(p1.json.errors.length, 1);
  assert.match(p1.json.errors[0], /^summary: Bad request \(400\)/);
  assert.equal(p1.json.summaryCommentId, undefined);
  // Re-validate (dedup sees the inline) and publish again: inline not duplicated, summary now posted.
  const v2 = await w.validate(review([finding()]));
  assert.equal(v2.json.accepted, 0);
  const p2 = await w.publish(true);
  assert.deepEqual(p2.json.errors, []);
  assert.ok(p2.json.summaryCommentId);
  assert.equal(srv.posts.filter((x) => x.kind === 'inline').length, 1);
  assert.equal(srv.posts.filter((x) => x.kind === 'summary').length, 1);
});

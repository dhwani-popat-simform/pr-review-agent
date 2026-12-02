// Full-flow e2e: real CLI -> real Bitbucket client -> in-process fake server, for Cloud and Data Center.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  startBitbucket, makeWorld, finding, review, fixture, writeMockFixture, secretsOf, FLAVORS, HEAD, HEAD2,
} from './harness.js';

const commentsPathRe = (flavor) => (flavor === 'cloud'
  ? /^\/2\.0\/repositories\/Acme\/Widget\/pullrequests\/7\/comments$/
  : /^\/rest\/api\/1\.0\/projects\/Acme\/repos\/Widget\/pull-requests\/7\/comments$/);
const FORBIDDEN = /approve|decline|merge|reviewers|participants|unapprove|request-changes|\/default-reviewers|\/branches|\/refs|\/src\//i;

function seedRepoBank(w, marker) {
  const d = w.repoBank();
  fs.mkdirSync(path.join(d, 'metadata'), { recursive: true });
  fs.writeFileSync(path.join(d, 'repository-profile.md'), `# Profile\n${marker}\nNode service.\n`);
  fs.writeFileSync(path.join(d, 'coding-standards.md'), '# Standards\nUse parameterised SQL.\n');
  fs.writeFileSync(path.join(d, 'metadata', 'manifest.json'), JSON.stringify({
    repoId: w.repoId, remote: 'x', languages: [], frameworks: [], commit: HEAD, onboardedAt: new Date().toISOString(),
    contextVersion: 1, modules: [], moduleDeps: {}, docs: [],
  }));
}

for (const flavor of FLAVORS) {
  test(`[${flavor}] full flow: config check -> fetch -> retrieve -> validate -> dry-run -> post -> learn -> idempotent re-run`, async (t) => {
    const srv = await startBitbucket({ flavor, comments: [{ text: 'Looks good overall', path: 'src/app.js', line: 1 }] });
    t.after(() => srv.close());
    const w = makeWorld(t, { server: srv });
    const secrets = secretsOf(srv);

    const cc = await w.run(['config', 'check', '--ping', '7']);
    assert.equal(cc.code, 0, cc.all);
    assert.equal(cc.json.flavor, flavor);
    assert.equal(cc.json.ping.id, 7);

    const f = await w.fetch();
    assert.equal(f.code, 0, f.all);
    assert.equal(f.json.headCommit, HEAD);
    assert.deepEqual(f.json.counts, { files: 2, commits: 1, comments: 1 });
    const cf = JSON.parse(fs.readFileSync(path.join(w.runDir(), 'changed-files.json')));
    assert.deepEqual(cf.paths.sort(), ['src/app.js', 'src/log.js']);
    const pr = JSON.parse(fs.readFileSync(path.join(w.runDir(), 'pr.json')));
    assert.equal(pr.sourceCommit, HEAD);
    assert.equal(pr.destBranch, 'main');
    assert.equal(fs.readFileSync(path.join(w.runDir(), 'diff.patch'), 'utf8'), srv.state.diff);

    seedRepoBank(w, 'CTX-MARKER-WIDGET');
    const rc = await w.run(['context', 'retrieve', '--pr', '7']);
    assert.equal(rc.code, 0, rc.all);
    assert.match(fs.readFileSync(path.join(w.runDir(), 'context.md'), 'utf8'), /CTX-MARKER-WIDGET/);

    const rev = review([
      finding({ line: 4 }),                                                                               // ADDED line
      finding({ line: 25, severity: 'P3', category: 'TESTING', title: 'No test for return value' }),       // CONTEXT line (multi-hunk, 2nd hunk)
      finding({ line: 23, severity: 'P2', category: 'RELIABILITY', title: 'audit may throw and abort save' }), // ADDED line (2nd hunk)
    ]);
    const v = await w.validate(rev);
    assert.equal(v.code, 0, v.all);
    assert.equal(v.json.accepted, 3, JSON.stringify(v.json));

    // ---- dry-run: zero writes of any kind
    const dry = await w.publish(false);
    assert.equal(dry.code, 0, dry.all);
    assert.equal(dry.json.mode, 'dry-run');
    assert.equal(dry.json.posted.length, 3);
    assert.ok(dry.json.posted.every((p) => p.commentId === undefined));
    assert.equal(srv.nonGet.length, 0, 'dry-run (and everything before it) must issue zero non-GET requests');
    const dflt = await w.publish(undefined); // default must be dry-run
    assert.equal(dflt.json.mode, 'dry-run');
    assert.equal(srv.nonGet.length, 0);

    // ---- post
    const posted = await w.publish(true);
    assert.equal(posted.code, 0, posted.all);
    assert.deepEqual(posted.json.errors, []);
    assert.equal(posted.json.posted.length, 3);
    assert.ok(posted.json.summaryCommentId);
    assert.equal(srv.nonGet.length, 4);
    for (const r of srv.nonGet) {
      assert.equal(r.method, 'POST');
      assert.match(r.path, commentsPathRe(flavor));
    }
    assert.ok(!srv.requests.some((r) => FORBIDDEN.test(r.path)), 'client must never touch approve/merge/decline/etc.');
    const inl = srv.posts.filter((p) => p.kind === 'inline');
    assert.deepEqual(inl.map((p) => [p.path, p.line]).sort(), [['src/app.js', 23], ['src/app.js', 25], ['src/app.js', 4]]);
    if (flavor === 'datacenter') {
      const byLine = Object.fromEntries(inl.map((p) => [p.line, p.lineType]));
      assert.deepEqual(byLine, { 4: 'ADDED', 23: 'ADDED', 25: 'CONTEXT' });
      assert.ok(inl.every((p) => p.raw.anchor.toHash === HEAD && p.raw.anchor.fromHash));
    }
    assert.ok(inl.every((p) => /prra:fp=[0-9a-f]{16}/.test(p.text)));
    const sum = srv.posts.filter((p) => p.kind === 'summary');
    assert.equal(sum.length, 1);
    assert.match(sum[0].text, new RegExp(`prra:summary:${HEAD}`));
    assert.match(sum[0].text, /Total findings:\*\* 3/);

    // ---- learn
    const learn = await w.run(['review', 'learn', '7']);
    assert.equal(learn.code, 0, learn.all);
    assert.equal(learn.json.recordedDispositions.length, 0, 'publish already recorded posted findings; learn must not double-record');
    const hist = fs.readFileSync(path.join(w.repoBank(), 'review-history', 'findings.jsonl'), 'utf8').trim().split('\n');
    assert.equal(hist.length, 3);

    // ---- idempotent re-run: nothing new is posted
    const v2 = await w.validate(rev);
    assert.equal(v2.json.accepted, 0);
    assert.equal(v2.json.rejectedByReason.DUPLICATE_EXISTING, 3, JSON.stringify(v2.json));
    const again = await w.publish(true);
    assert.equal(again.code, 0, again.all);
    assert.equal(again.json.summarySkipped, true);
    assert.equal(srv.nonGet.length, 4, 'second post run must not write anything');

    assert.deepEqual(w.leaks(secrets), [], 'token must not be persisted anywhere');
    assert.ok(![cc, f, rc, v, dry, posted, learn, again].some((r) => secrets.some((s) => r.all.includes(s))));
  });

  test(`[${flavor}] incremental review: second commit does not re-post old finding, posts the new one`, async (t) => {
    const srv = await startBitbucket({ flavor });
    t.after(() => srv.close());
    const w = makeWorld(t, { server: srv });
    await w.fetch();
    const A = finding({ line: 4 });
    assert.equal((await w.validate(review([A]))).json.accepted, 1);
    assert.equal((await w.publish(true)).json.posted.length, 1);
    assert.equal(srv.posts.length, 2); // 1 inline + 1 summary(HEAD)

    // New commit shifts the SQL line from 4 to 5 and adds an import (line 3).
    srv.setHead(HEAD2, fixture('diffs/multihunk-v2.diff'));
    const f2 = await w.fetch();
    assert.equal(f2.json.headCommit, HEAD2);
    assert.equal(f2.json.counts.comments, 2, 'bot comments from commit 1 are visible');

    const B = finding({ line: 3, severity: 'P2', category: 'BUG', title: 'sanitize is imported but never used' });
    const rev2 = review([{ ...A, line: 5 }, B], { commit_hash: HEAD2 });
    const v = await w.validate(rev2);
    assert.equal(v.code, 0, v.all);
    assert.equal(v.json.accepted, 1);
    assert.deepEqual(v.json.rejectedByReason, { DUPLICATE_EXISTING: 1 });
    assert.equal(w.validated().accepted[0].title, B.title);

    srv.resetRequests();
    const p2 = await w.publish(true);
    assert.equal(p2.code, 0, p2.all);
    assert.equal(srv.nonGet.length, 2, 'only the new inline + a new summary');
    const inl = srv.posts.filter((p) => p.kind === 'inline');
    assert.deepEqual(inl.map((p) => p.line), [4, 3], 'old finding (line 4 on commit 1) then only the new one (line 3)');
    const sums = srv.posts.filter((p) => p.kind === 'summary');
    assert.equal(sums.length, 2);
    assert.match(sums[1].text, new RegExp(`prra:summary:${HEAD2}`));

    // A review still bound to the old commit is entirely stale against the new head.
    const stale = await w.validate(review([B], { commit_hash: HEAD }));
    assert.deepEqual(stale.json.rejectedByReason, { STALE_COMMIT: 1 });
  });
}

test('[cloud] write-safety: across a whole session every non-GET is a POST to /comments, and only with --post', async (t) => {
  const srv = await startBitbucket({ flavor: 'cloud' });
  t.after(() => srv.close());
  const w = makeWorld(t, { server: srv });
  await w.run(['config', 'check', '--ping', '7']);
  await w.fetch();
  await w.validate(review([finding()]));
  await w.publish(false);
  await w.publish(undefined);
  await w.run(['review', 'learn', '7']).catch(() => {});
  assert.equal(srv.nonGet.length, 0);
  assert.ok(srv.requests.length > 0 && srv.requests.every((r) => r.method === 'GET'));
  await w.publish(true);
  assert.ok(srv.nonGet.length > 0);
  assert.ok(srv.nonGet.every((r) => r.method === 'POST' && /\/comments$/.test(r.path)));
  assert.ok(!srv.requests.some((r) => FORBIDDEN.test(r.path)));
});

test('publish: --post together with --dry-run is a usage error (exit 2) and writes nothing', async (t) => {
  const srv = await startBitbucket();
  t.after(() => srv.close());
  const w = makeWorld(t, { server: srv });
  await w.fetch();
  await w.validate(review([finding()]));
  const r = await w.run(['review', 'publish', '7', '--post', '--dry-run']);
  assert.equal(r.code, 2);
  assert.equal(srv.nonGet.length, 0);
});

test('publish before validate / validate before fetch: clear usage error, no writes', async (t) => {
  const srv = await startBitbucket();
  t.after(() => srv.close());
  const w = makeWorld(t, { server: srv });
  const a = await w.publish(true);
  assert.equal(a.code, 2);
  assert.match(a.json.error, /not found/);
  const b = await w.validate(review([finding()]));
  assert.equal(b.code, 2);
  assert.equal(srv.nonGet.length, 0);
});

test('[mock-fixture] full flow: dry-run leaves fixture untouched; --post writes recorded; re-post is a no-op', async (t) => {
  const w0 = makeWorld(t);
  const fx = writeMockFixture(path.join(w0.tmp, 'fx'));
  const w = makeWorld(t, { mockDir: fx });
  const f = await w.fetch();
  assert.equal(f.code, 0, f.all);
  assert.equal((await w.validate(review([finding(), finding({ line: 25, title: 'Other', category: 'BUG' })]))).json.accepted, 2);
  const before = fs.readFileSync(path.join(fx, 'comments.json'), 'utf8');
  assert.equal((await w.publish(false)).json.mode, 'dry-run');
  assert.equal(fs.existsSync(path.join(fx, 'writes.jsonl')), false);
  assert.equal(fs.readFileSync(path.join(fx, 'comments.json'), 'utf8'), before);
  const p = await w.publish(true);
  assert.equal(p.code, 0, p.all);
  const writes = fs.readFileSync(path.join(fx, 'writes.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(writes.map((x) => x.type), ['inline', 'inline', 'summary']);
  assert.deepEqual(writes.filter((x) => x.type === 'inline').map((x) => x.lineType).sort(), ['ADDED', 'CONTEXT']);
  // Proper re-run path: validate again (sees the posted comments), then publish -> nothing new.
  await w.validate(review([finding(), finding({ line: 25, title: 'Other', category: 'BUG' })]));
  const p2 = await w.publish(true);
  assert.equal(p2.json.summarySkipped, true);
  assert.equal(fs.readFileSync(path.join(fx, 'writes.jsonl'), 'utf8').trim().split('\n').length, 3);
});

test('[datacenter] .diff endpoint 404 -> JSON diff fallback yields same commentable lines and valid anchors', async (t) => {
  const srv = await startBitbucket({ flavor: 'datacenter' });
  srv.state.opts.dcDotDiff = false;
  t.after(() => srv.close());
  const w = makeWorld(t, { server: srv });
  const f = await w.fetch();
  assert.equal(f.code, 0, f.all);
  const diff = fs.readFileSync(path.join(w.runDir(), 'diff.patch'), 'utf8');
  assert.match(diff, /\+\+\+ b\/src\/app\.js/);
  const v = await w.validate(review([finding({ line: 4 }), finding({ line: 25, title: 'ctx finding', category: 'BUG' }), finding({ line: 10, title: 'outside hunks' })]));
  assert.equal(v.json.accepted, 2, JSON.stringify(v.json));
  assert.deepEqual(v.json.rejectedByReason, { LINE_NOT_IN_DIFF: 1 });
  const p = await w.publish(true);
  assert.deepEqual(p.json.errors, []);
  assert.deepEqual(Object.fromEntries(srv.posts.filter((x) => x.kind === 'inline').map((x) => [x.line, x.lineType])), { 4: 'ADDED', 25: 'CONTEXT' });
});

test('[cloud] pagination: comments and commits across several pages are all seen (dedup works on page 3)', async (t) => {
  const srv = await startBitbucket({ flavor: 'cloud' });
  srv.state.opts.pageSize = 2;
  for (let i = 0; i < 5; i++) srv.addComment({ text: `human comment ${i}`, path: 'src/log.js', line: 1 });
  srv.state.commits.push({ hash: 'c'.repeat(40), message: 'older' }, { hash: 'd'.repeat(40), message: 'oldest' });
  t.after(() => srv.close());
  const w = makeWorld(t, { server: srv });
  const f = await w.fetch();
  assert.deepEqual(f.json.counts, { files: 2, commits: 3, comments: 5 });
  // existing comment on the *last* page duplicates the finding
  srv.addComment({ text: '**[P1] SECURITY: SQL built from user input**\nbody', path: 'src/app.js', line: 4 });
  const v = await w.validate(review([finding()]));
  assert.equal(v.json.rejectedByReason.DUPLICATE_EXISTING, 1, JSON.stringify(v.json));
});

test('[datacenter] pagination + nested replies + non-comment activities are handled', async (t) => {
  const srv = await startBitbucket({ flavor: 'datacenter' });
  srv.state.opts.pageSize = 2;
  const top = srv.addComment({ text: 'top-level', path: 'src/app.js', line: 4 });
  srv.addComment({ text: 'a reply', path: 'src/app.js', line: 4, parent: top.id });
  for (let i = 0; i < 3; i++) srv.addComment({ text: `c${i}` });
  t.after(() => srv.close());
  const w = makeWorld(t, { server: srv });
  const f = await w.fetch();
  assert.equal(f.code, 0, f.all);
  assert.equal(f.json.counts.comments, 5); // top + reply + 3
});

test('DEFECT-1 publish --post is not idempotent: re-running publish without re-validating re-posts every inline comment', async (t) => {
  const srv = await startBitbucket({ flavor: 'cloud' });
  t.after(() => srv.close());
  const w = makeWorld(t, { server: srv });
  await w.fetch();
  await w.validate(review([finding()]));
  await w.publish(true);
  await w.publish(true); // e.g. operator retries after a timeout
  assert.equal(srv.posts.filter((p) => p.kind === 'inline').length, 1, 'inline comment must not be posted twice');
});

test('DEFECT-2 publish --post does not re-check the PR head: validated findings are posted even though the PR moved on', async (t) => {
  const srv = await startBitbucket({ flavor: 'cloud' });
  t.after(() => srv.close());
  const w = makeWorld(t, { server: srv });
  await w.fetch();
  await w.validate(review([finding()]));
  srv.setHead(HEAD2, fixture('diffs/multihunk-v2.diff')); // force-push / new commit between validate and post
  const p = await w.publish(true);
  assert.equal(srv.posts.filter((x) => x.kind === 'inline').length, 0, `stale-commit review must not be posted (exit ${p.code})`);
});

// node tests/github-sync.mjs: 임시 파일과 모킹한 GitHub fetch만 사용.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createGitSync } from '../github-sync.mjs';

const fakeCredential = ['ghp_', 'z'.repeat(30)].join('');
const digest = (value) => crypto.createHash('sha1').update(value).digest('hex');
function blob(content) {
  const buf = Buffer.from(content);
  return crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');
}
const file = (p, content, mode = '100644') => ({ path: p, type: 'blob', mode, sha: blob(content) });
const directory = (p) => ({ path: p, type: 'tree', mode: '040000', sha: digest(p) });
function setup(t, options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-gh-sync-'));
  const statePath = 'data/github-state.json';
  const config = { owner: 'sample', repo: 'app', branch: 'main', token: fakeCredential, ...options.config };
  const put = (p, text) => { const f = path.join(root, p); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
  const get = (p) => fs.readFileSync(path.join(root, p), 'utf8');
  const putJson = (p, value) => put(p, JSON.stringify(value));
  const calls = [], logs = [], commits = new Map(), trees = new Map(), heads = new Map();
  let count = 0, patchRace = null, truncated = false, comparisonAvailable = true;
  const newSha = () => digest('test-object-' + count++);
  const commit = (entries, parents = []) => {
    const sha = newSha(), tree = newSha();
    commits.set(sha, { parents, tree });
    trees.set(tree, new Map(entries.map((x) => [x.path, x])));
    return sha;
  };
  const head = () => heads.get(config.repo + '/' + config.branch);
  const setHead = (sha, repo = config.repo, branch = config.branch) => heads.set(repo + '/' + branch, sha);
  const base = commit(options.remote || []);
  setHead(base);
  putJson('data/github.json', config);
  if (options.legacy) putJson(statePath, { lastCommit: base });
  for (const [p, text] of Object.entries(options.local || {})) put(p, text);

  const previousFetch = globalThis.fetch, previousLog = console.log;
  t.after(() => { globalThis.fetch = previousFetch; console.log = previousLog; fs.rmSync(root, { recursive: true, force: true }); });
  console.log = (...args) => logs.push(args.join(' '));
  const ancestor = (older, newer) => older === newer || !!commits.get(newer)?.parents.some((p) => ancestor(older, p));
  const json = (value, status = 200) => new Response(JSON.stringify(value), { status });
  globalThis.fetch = async (url, opts) => {
    const u = new URL(url);
    assert.equal(u.origin, 'https://api.github.com');
    assert.equal(opts.redirect, 'error');
    const [, , owner, repo, ...rest] = u.pathname.split('/');
    assert.equal(owner, config.owner);
    const p = '/' + rest.join('/'), b = opts.body ? JSON.parse(opts.body) : null, method = opts.method;
    calls.push({ p, b, method, repo });
    if (method === 'GET') {
      if (p.startsWith('/git/ref/heads/')) {
        const sha = heads.get(repo + '/' + decodeURIComponent(p.slice('/git/ref/heads/'.length)));
        return sha ? json({ object: { sha } }) : json({}, 404);
      }
      if (p.startsWith('/git/commits/')) {
        const c = commits.get(p.split('/').pop());
        return c ? json({ tree: { sha: c.tree } }) : json({}, 404);
      }
      if (p.startsWith('/git/trees/')) {
        assert.equal(u.searchParams.get('recursive'), '1');
        const tree = trees.get(p.split('/').pop());
        return tree ? json({ truncated, tree: [...tree.values()] }) : json({}, 404);
      }
      if (p.startsWith('/compare/')) {
        if (!comparisonAvailable) return json({ message: fakeCredential }, 503);
        const [a, b] = p.split('/').pop().split('...');
        return ancestor(a, b) ? json({ status: 'ahead', merge_base_commit: { sha: a } }) : json({ status: 'diverged', merge_base_commit: {} });
      }
    }
    if (method === 'POST' && p === '/git/blobs') {
      assert.equal(b.encoding, 'base64');
      return json({ sha: blob(Buffer.from(b.content, 'base64')) }, 201);
    }
    if (method === 'POST' && p === '/git/trees') {
      assert.ok(trees.has(b.base_tree));
      const sha = newSha(), tree = new Map(trees.get(b.base_tree));
      for (const entry of b.tree) tree.set(entry.path, entry);
      trees.set(sha, tree);
      return json({ sha }, 201);
    }
    if (method === 'POST' && p === '/git/commits') {
      const sha = newSha();
      commits.set(sha, { parents: b.parents, tree: b.tree });
      return json({ sha }, 201);
    }
    if (method === 'PATCH' && p.startsWith('/git/refs/heads/')) {
      assert.equal(b.force, false);
      const branch = decodeURIComponent(p.slice('/git/refs/heads/'.length));
      if (patchRace) setHead(patchRace, repo, branch);
      if (!ancestor(heads.get(repo + '/' + branch), b.sha)) return json({ message: fakeCredential }, 422);
      setHead(b.sha, repo, branch);
      return json({ object: { sha: b.sha } });
    }
    assert.fail('unexpected mock GitHub route: ' + method + ' ' + p);
  };
  return {
    root, calls, logs, base, head, setHead, commit, put, get, putJson,
    writes: () => calls.filter((c) => c.method !== 'GET'), tree: (sha = head()) => trees.get(commits.get(sha).tree), treeSha: (sha = head()) => commits.get(sha).tree,
    setRace: (sha) => { patchRace = sha; }, setTruncated: () => { truncated = true; }, disableCompare: () => { comparisonAvailable = false; },
    state: () => JSON.parse(get(statePath)), newSync: () => createGitSync(root),
  };
}

test('legacy live-anchor deploy overlays only changed paths; remote-only and private paths survive', async (t) => {
  const remote = [file('app.mjs', 'old', '100755'), directory('public'), file('public/server-only.js', 'remote'), file('about.txt', 'remote-only'), file('data/settings.json', 'remote settings')];
  const s = setup(t, { remote, legacy: true, local: { 'app.mjs': 'new', 'local-backup.mjs': 'source', 'public/local-backup.js': 'source', 'tests/local-backup.mjs': 'test source', 'public/bad-backup.js': 'must not upload', 'data/settings.json': 'local settings', 'data/existing-keywords.json': 'excluded', 'config.json': 'private', 'data/next-commit.txt': 'A safe deploy' } });
  const git = s.newSync();
  const r = await git.sync();
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.files, ['app.mjs', 'local-backup.mjs', 'public/local-backup.js', 'tests/local-backup.mjs']);
  const payload = s.writes().find((c) => c.p === '/git/trees').b;
  assert.equal(payload.base_tree, s.treeSha(s.base));
  assert.deepEqual(payload.tree.map((x) => x.path), r.files);
  assert.equal(payload.tree[0].mode, '100755');
  const commit = s.writes().find((c) => c.p === '/git/commits').b;
  assert.deepEqual(commit.parents, [s.base]);
  assert.match(commit.message, /^A safe deploy\n/);
  assert.equal(s.head(), r.commit);
  for (const p of ['public/server-only.js', 'about.txt', 'data/settings.json']) assert.deepEqual(s.tree().get(p), s.tree(s.base).get(p));
  assert.equal(s.tree().has('data/existing-keywords.json'), false);
  assert.equal(s.state().trust.head, r.commit);
  assert.equal(s.state().legacyTarget, null);
  assert.equal(Object.hasOwn(git.status(), 'trust'), false);
  assert.throws(() => s.get('data/next-commit.txt'), { code: 'ENOENT' });
});

test('verified legacy ancestor permits safe edits but stale second PC cannot roll back a shared path', async (t) => {
  const initial = [file('app.mjs', 'old'), file('other.mjs', 'old')];
  const s = setup(t, { remote: initial, legacy: true, local: { 'app.mjs': 'old', 'other.mjs': 'local edit', 'data/next-commit.txt': 'leave on hold' } });
  const advanced = s.commit([file('app.mjs', 'first PC edit'), initial[1], file('remote.txt', 'remote')], [s.base]);
  s.setHead(advanced);
  const first = await s.newSync().sync();
  assert.equal(first.ok, false);
  assert.deepEqual(first.conflicts, ['app.mjs']);
  assert.equal(s.state().trust.head, s.base);
  assert.equal(s.state().trust.files.find(([p]) => p === 'app.mjs')[1], initial[0].sha);
  assert.equal(s.get('data/next-commit.txt'), 'leave on hold');
  assert.equal((await s.newSync().sync()).ok, false);
  assert.deepEqual(s.writes(), []);
  assert.ok(s.calls.some((c) => c.p === `/compare/${s.base}...${advanced}`));
  s.put('app.mjs', 'first PC edit');
  const resolved = await s.newSync().sync();
  assert.equal(resolved.ok, true, resolved.error);
  assert.deepEqual(resolved.files, ['other.mjs']);
  assert.equal(s.writes().find((c) => c.p === '/git/trees').b.base_tree, s.treeSha(advanced));
  assert.equal(s.tree().get('remote.txt').sha, blob('remote'));
});

test('a first unanchored divergence cannot become trusted on retries or after a target change', async (t) => {
  const s = setup(t, { remote: [file('app.mjs', 'remote')], local: { 'app.mjs': 'stale', 'new.mjs': 'could be a stale deletion' } });
  const a = s.newSync();
  assert.deepEqual((await a.sync()).conflicts, ['app.mjs', 'new.mjs']);
  assert.deepEqual((await s.newSync().sync()).conflicts, ['app.mjs', 'new.mjs']);
  assert.deepEqual(s.writes(), []);
  assert.equal(s.state().trust, undefined);
  s.put('app.mjs', 'remote');
  fs.unlinkSync(path.join(s.root, 'new.mjs'));
  assert.equal((await a.sync()).changed, 0);
  const foreignHead = s.commit([file('app.mjs', 'remote')], [s.head()]);
  s.setHead(foreignHead, 'other');
  s.put('app.mjs', 'edit intended for old project');
  a.setConfig({ repo: 'other' });
  assert.deepEqual((await s.newSync().sync()).conflicts, ['app.mjs']);
  assert.deepEqual(s.writes(), []);
});

test('remote-only files cannot become local baselines, and remote removals or collisions hold', async (t) => {
  const s = setup(t, { remote: [file('app.mjs', 'local'), file('extra.mjs', 'remote only'), directory('public'), file('public/collision', 'remote parent'), file('symlink.mjs', 'x', '120000')], local: { 'app.mjs': 'local' } });
  assert.equal((await s.newSync().sync()).changed, 0);
  const prior = s.head();
  s.setHead(s.commit([...s.tree().values()].filter((x) => x.path !== 'app.mjs'), [prior]));
  s.put('extra.mjs', 'local copy');
  s.put('public/collision/a.js', 'file under remote blob');
  s.put('symlink.mjs', 'x');
  assert.deepEqual((await s.newSync().sync()).conflicts, ['app.mjs', 'extra.mjs', 'public/collision/a.js', 'symlink.mjs']);
  assert.deepEqual(s.writes(), []);
});

test('truncated trees, non-ancestor and unavailable legacy history hold without writes', async (t) => {
  for (const mode of ['truncated', 'diverged', 'unavailable']) await t.test(mode, async (t) => {
    const remote = [file('app.mjs', 'old')];
    const s = setup(t, { remote, legacy: true, local: { 'app.mjs': 'new' } });
    if (mode === 'truncated') s.setTruncated();
    else s.setHead(s.commit(remote, mode === 'diverged' ? [] : [s.base]));
    if (mode === 'unavailable') s.disableCompare();
    const r = await s.newSync().sync();
    assert.equal(r.ok, false);
    assert.equal(r.error.includes(fakeCredential), false);
    assert.deepEqual(s.writes(), []);
  });
});

test('a concurrent ref race is not forced and does not advance trust or consume the message', async (t) => {
  const s = setup(t, { remote: [file('app.mjs', 'old')], legacy: true, local: { 'app.mjs': 'our edit', 'data/next-commit.txt': 'keep this' } });
  const competitor = s.commit([file('app.mjs', 'other edit')], [s.base]);
  s.setRace(competitor);
  const r = await s.newSync().sync();
  assert.equal(r.ok, false);
  assert.equal(s.head(), competitor);
  assert.equal(s.state().trust.head, s.base);
  assert.equal(s.get('data/next-commit.txt'), 'keep this');
  assert.equal(JSON.stringify([r, s.logs, s.state()]).includes(fakeCredential), false);
  assert.deepEqual((await s.newSync().sync()).conflicts, ['app.mjs']);
  assert.equal(s.writes().filter((x) => x.method === 'PATCH').length, 1);
});

test('explicit includeData permits only allowlisted data; sensitive draft/content and paths are withheld', async (t) => {
  const s = setup(t, { legacy: true, config: { includeData: true }, local: { 'app.mjs': 'clear', 'public/leak.js': fakeCredential, [`${fakeCredential}.mjs`]: 'name', 'data/existing-keywords.json': '[]', 'data/bulk-history/history.json': '[]', 'data/bulk-history/config.json': 'private', 'data/settings.json': 'private', 'data/next-commit.txt': fakeCredential } });
  const git = s.newSync();
  assert.equal((await git.sync()).ok, false);
  assert.deepEqual(s.writes(), []);
  s.put('data/next-commit.txt', 'safe');
  const result = await git.sync();
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(result.files, ['app.mjs', 'data/bulk-history/history.json', 'data/existing-keywords.json']);
  assert.deepEqual(result.held, ['(민감한 파일명)', 'public/leak.js']);
  assert.equal(JSON.stringify([s.writes(), s.logs, s.state(), git.status()]).includes(fakeCredential), false);
  git.setConfig({ includeData: false });
  s.put('app.mjs', 'changed code');
  assert.deepEqual((await git.sync()).files, ['app.mjs']);
  assert.equal(s.tree().get('data/existing-keywords.json').sha, blob('[]'));
});

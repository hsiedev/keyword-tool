import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = file => readFileSync(new URL(`../public/${file}`, import.meta.url), 'utf8');
const html = read('index.html'), layout = read('layout.js');
const eager = [...html.matchAll(/<script\s+src="([^"]+)"/g)].map(m => m[1]);
for (const file of ['copy-spec.js', 'copy.js', 'pl-mock-registration.js', 'admock.js']) assert.ok(!eager.includes(file), file);
for (const file of ['ai.js', 'dedup.js', 'bulk.js', 'kt.js', 'pl-track.js', 'rank-track-view.js', 'quick.js']) assert.ok(eager.includes(file), file);
assert.match(layout, /const initialView = location\.hash\.slice\(1\);\s*if \(Object\.hasOwn\(LAZY_VIEWS, initialView\)\) void go\(initialView\)/);
assert.match(html, /await window\.__LAYOUT\?\.go\('copy'\)\) window\.__COPY\?\.fromKeyword\(keyword\)/);
assert.match(read('copy.js'), /await window\.__LAYOUT\.ensureView\('mock'\);\s*const r = await window\.__MOCK\.addFromCopy/);
assert.match(read('admock.js'), /async function addFromCopy[\s\S]*?await restoreList\(\)/);

// Run the actual loader and route gate with a controlled script transport, without a server or data files.
const scripts = [], views = [], notices = [];
const document = {
  currentScript: { src: 'http://localhost/stage/layout.js' },
  createElement: () => ({ remove() { this.removed = true; } }),
  head: { appendChild: script => scripts.push(script) },
  body: { classList: { remove() {} } },
};
const box = { URL, document, toast: msg => notices.push(msg), activate: v => (views.push(v), true) };
box.window = box;
const start = layout.indexOf('  const scriptBase = '), end = layout.indexOf('  function activate(');
assert.ok(start >= 0 && end > start);
vm.runInNewContext(`${layout.slice(start, end)}\nwindow.api = { go, loadScript, ensureView };`, box);
const { go, loadScript, ensureView } = box.api;
const flush = () => new Promise(resolve => setImmediate(resolve));
const files = () => scripts.map(s => new URL(s.src).pathname);
assert.equal(ensureView('bulk'), undefined);
assert.equal(go('bulk'), true, 'existing resume screens still open synchronously');
assert.equal(scripts.length, 0);
const copy = go('copy'), mock = go('mock');
assert.deepEqual(files(), ['/stage/copy-spec.js']);
scripts[0].onload();
await flush();
assert.deepEqual(files(), ['/stage/copy-spec.js', '/stage/copy.js', '/stage/pl-mock-registration.js']);
scripts[2].onload();
await flush();
assert.equal(files().at(-1), '/stage/admock.js');
box.__MOCK = {};
scripts[3].onload();
assert.equal(await mock, true);
box.__COPY = {};
scripts[1].onload();
assert.equal(await copy, false, 'a slower, earlier route must not replace a newer route');
assert.equal(go('copy'), true, 'already-loaded views reopen synchronously');
assert.deepEqual(views, ['bulk', 'mock', 'copy']);

const first = loadScript('test-feature.js');
assert.equal(first, loadScript('test-feature.js'));
scripts[4].onerror();
await assert.rejects(first, /test-feature/);
assert.equal(scripts[4].removed, true);
const retry = loadScript('test-feature.js');
scripts[5].onload();
await retry;
await assert.rejects(loadScript('https://elsewhere.test/evil.js'), /잘못된/);
assert.equal(scripts.length, 6);
assert.equal(notices.length, 0);
console.log('Startup optimization: eager dependencies, direct hash wiring, handoffs, shared requests, retry, and route ordering OK');

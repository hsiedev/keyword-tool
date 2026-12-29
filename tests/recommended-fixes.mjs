// node tests/recommended-fixes.mjs (격리 임시 폴더·가짜 서버에서 확인, 실제 설정·데이터는 건드리지 않음)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import http from 'node:http';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const Dom = require(path.join(ROOT, 'public', 'dom.js'));
const { ALL_VIEWS, HIDEABLE_BUTTONS, normalizeSettings } = await import(pathToFileURL(path.join(ROOT, 'settings-defaults.mjs')).href);

// 1. 공용 DOM 안전 유틸
assert.equal(Dom.esc(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
assert.equal(Dom.safeHref('https://example.com/a?b=1'), 'https://example.com/a?b=1');
assert.equal(Dom.safeHref('http://localhost:8787/test'), 'http://localhost:8787/test');
assert.equal(Dom.safeHref('/api/pl/track/raw?id=1'), '/api/pl/track/raw?id=1');
for (const bad of ['javascript:alert(1)', 'data:text/html,<script>', 'vbscript:msgbox(1)', 'file:///C:/a', '//evil.example/x', 'https://a\nb']) {
  assert.equal(Dom.safeHref(bad), '', `safeHref must block ${bad}`);
}
assert.ok(Dom.safeImgUrl('data:image/png;base64,AAAA').startsWith('data:image/png'));
assert.equal(Dom.safeImgUrl('javascript:alert(1)'), '');
assert.equal(Dom.safeImgUrl('data:text/html,hi'), '');
assert.equal(Dom.safeImgUrl('//evil.example/a.png'), '');

// 2. settings-defaults 전체 11개 메뉴 확장
assert.equal(ALL_VIEWS.length, 11);
assert.ok(!HIDEABLE_BUTTONS.includes('analyze'));
assert.ok(HIDEABLE_BUTTONS.includes('hist') && HIDEABLE_BUTTONS.includes('ledger') && HIDEABLE_BUTTONS.includes('mock'));
const normalized = normalizeSettings({ ui: { startView: 'ledger', hideButtons: ['mock', 'mock', 'analyze', 'bogus', 'kt'] } });
assert.equal(normalized.ui.startView, 'ledger');
assert.deepEqual(normalized.ui.hideButtons, ['mock', 'kt']);
assert.equal(normalizeSettings({ ui: { startView: 'nope' } }).ui.startView, 'analyze');

// 3. .gitignore 정책 통일 및 죽은 파일/참조 정리 확인
const gitignore = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
assert.ok(!gitignore.includes('!data/settings.json'), '.gitignore must not un-ignore data/settings.json');
assert.equal(fs.existsSync(path.join(ROOT, 'public', 'bid-diagnosis.js')), false);
assert.equal(fs.existsSync(path.join(ROOT, 'public', 'bid-track.js')), false);
const serverSrc = fs.readFileSync(path.join(ROOT, 'server.mjs'), 'utf8');
assert.ok(!serverSrc.includes("'powerlink-core.mjs'") && !serverSrc.includes("'powerlink-compare.mjs'"));
const indexHtml = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
assert.ok(!indexHtml.includes('new XMLHttpRequest()'), 'sync XHR should be removed from index.html');
assert.ok(indexHtml.includes('src="/api/settings-boot.js"'));
assert.ok(!indexHtml.includes("'#aiBtn'"));

// 4. admock.js 전역 safeUrl 누수 제거 확인
const admockSrc = fs.readFileSync(path.join(ROOT, 'public', 'admock.js'), 'utf8');
assert.doesNotMatch(admockSrc, /^function safeUrl\b/m);

// 5. 격리 서버 테스트: 보안 헤더 · Origin: null 차단 · /api/settings-boot.js · modelMeta · bulk-history 오류 응답
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-fixes-'));
for (const f of fs.readdirSync(ROOT)) if (/\.mjs$/.test(f)) fs.copyFileSync(path.join(ROOT, f), path.join(TMP, f));
fs.cpSync(path.join(ROOT, 'public'), path.join(TMP, 'public'), { recursive: true });
const PORT = 18000 + Math.floor(Math.random() * 20000);
const origListen = http.Server.prototype.listen;
let serverRef = null;
http.Server.prototype.listen = function (...args) { serverRef = this; return origListen.apply(this, args); };
process.env.PORT = String(PORT);
const realFetch = globalThis.fetch;
try {
  await import(pathToFileURL(path.join(TMP, 'server.mjs')).href);
  await new Promise((r) => setTimeout(r, 250));
  const B = `http://127.0.0.1:${PORT}`;
  const htmlRes = await realFetch(B + '/');
  assert.equal(htmlRes.status, 200);
  assert.equal(htmlRes.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(htmlRes.headers.get('x-frame-options'), 'DENY');
  assert.equal(htmlRes.headers.get('referrer-policy'), 'no-referrer');
  assert.match(htmlRes.headers.get('content-security-policy') || '', /frame-ancestors 'none'/);

  const bootRes = await realFetch(B + '/api/settings-boot.js');
  assert.equal(bootRes.status, 200);
  assert.match(bootRes.headers.get('content-type') || '', /javascript/);
  assert.equal(bootRes.headers.get('x-content-type-options'), 'nosniff');
  const bootCode = await bootRes.text();
  const bootCtx = { window: {} };
  vm.runInNewContext(bootCode, bootCtx);
  assert.ok(bootCtx.window.SETTINGS && bootCtx.window.SETTINGS_DEFAULTS && bootCtx.window.MODEL_META?.gemini?.defaults?.length);

  const cfgRes = await realFetch(B + '/api/config');
  assert.equal(cfgRes.status, 200);
  const cfg = await cfgRes.json();
  assert.ok(cfg.modelMeta?.gemini?.defaults?.length && cfg.modelMeta?.codex?.defaults?.length);

  // Origin: null 차단
  const nullOrigin = await realFetch(B + '/api/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'null' },
    body: JSON.stringify({ settings: {} }),
  });
  assert.equal(nullOrigin.status, 403);

  // bulk-history vcOnly / metaOnly 없는 파일은 404 (침묵 { ok: true } 금지)
  const vcMiss = await realFetch(B + '/api/bulk-history', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: B },
    body: JSON.stringify({ vcOnly: true, session: { id: 'missing-id', vc: { topic: 'x' } } }),
  });
  assert.equal(vcMiss.status, 404);
  const metaMiss = await realFetch(B + '/api/bulk-history', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: B },
    body: JSON.stringify({ metaOnly: true, session: { id: 'missing-id', name: 'y', rows: [] } }),
  });
  assert.equal(metaMiss.status, 404);

  // 정상 저장 후 vcOnly / metaOnly 성공 + 파일 손상 시 500
  const created = await realFetch(B + '/api/bulk-history', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: B },
    body: JSON.stringify({ session: { id: 'ok1', name: '처음', rows: [{ keyword: '테스트' }] } }),
  });
  assert.equal(created.status, 200);
  const vcOk = await realFetch(B + '/api/bulk-history', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: B },
    body: JSON.stringify({ vcOnly: true, session: { id: 'ok1', vc: { topic: '주제' } } }),
  });
  assert.equal(vcOk.status, 200);
  assert.equal((await (await realFetch(B + '/api/bulk-history?id=ok1')).json()).session.vc.topic, '주제');

  // metaOnly 대상 파일 손상 시 500 + index 이름 유지
  fs.writeFileSync(path.join(TMP, 'data', 'bulk-history', 'ok1.json'), '{broken');
  const metaFail = await realFetch(B + '/api/bulk-history', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: B },
    body: JSON.stringify({ metaOnly: true, session: { id: 'ok1', name: '바뀐이름', rows: [] } }),
  });
  assert.equal(metaFail.status, 500);
  const idx = (await (await realFetch(B + '/api/bulk-history')).json()).list;
  assert.equal(idx.find((m) => m.id === 'ok1')?.name, '처음');
  console.log('Recommended fixes checks OK');
} finally {
  http.Server.prototype.listen = origListen;
  serverRef?.close();
  fs.rmSync(TMP, { recursive: true, force: true });
}

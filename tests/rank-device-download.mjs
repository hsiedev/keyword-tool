import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { test } from 'node:test';
import { createTracker } from '../powerlink-track.mjs';

// Read the app's exported sheet XML directly to assert values and retain the existing styles.
function entries(zip) {
  const out = new Map();
  for (let p = 0; zip.readUInt32LE(p) === 0x04034b50;) {
    const method = zip.readUInt16LE(p + 8), size = zip.readUInt32LE(p + 18);
    const nameLen = zip.readUInt16LE(p + 26), nameAt = p + 30, data = nameAt + nameLen + zip.readUInt16LE(p + 28);
    const chunk = zip.subarray(data, data + size);
    out.set(zip.toString('utf8', nameAt, nameAt + nameLen), (method === 8 ? inflateRawSync(chunk) : chunk).toString('utf8'));
    p = data + size;
  }
  return out;
}

test('downloads follow the selected device in both formats and keep legacy shared bids', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rank-device-download-'));
  let now = new Date(2026, 11, 4, 12, 0, 0).getTime(), originalNow = Date.now;
  Date.now = () => now;
  const tracker = createTracker({ root, rankOnce: async (kw, urls, dev) => ({ rank: dev === 'pc' ? 3 : null, total: 8, coverage: dev === 'pc' ? 'found' : 'complete' }) });
  const ask = async (route, body, status = 200) => {
    let data, headers;
    await tracker.handle({ method: body ? 'POST' : 'GET' }, { writeHead: (c, h) => { assert.equal(c, status); headers = h; }, end: b => { data = b; } }, new URL('/api/pl/track' + route, 'http://localhost'), async () => body, (_, c, b) => { assert.equal(c, status, JSON.stringify(b)); data = b; });
    return { data, headers };
  };
  try {
    const save = async (name, devices, items) => (await ask('/save', { name, devices, urls: ['https://example.test/landing'], interval: 3, items, notify: false })).data.id;
    const id = await save('동시추적 테스트', ['pc', 'mo'], [{ kw: '필터검증', bid0: 200, targetPc: 2, targetMo: 5 }]);
    const mo = await save('모바일전용 테스트', ['mo'], ['모바일전용어']);
    await ask('/start', { id }); await tracker._tick(); await ask('/stop', { id });
    now += 60_000;
    await ask('/bid', { id, key: '필터검증', dev: 'pc', bid: 4444, note: 'PC메모', focus: false });
    await ask('/bid', { id, key: '필터검증', dev: 'mo', bid: 5555, note: '모바일메모', focus: false });
    now += 60_000;
    await ask('/bid', { id, key: '필터검증', dev: 'both', bid: 6600, note: '공통 메모', focus: false });
    const askText = async (q) => {
      const { data, headers } = await ask(q + '&format=txt');
      assert.match(headers['Content-Type'], /^text\/plain/);
      assert.match(headers['Content-Disposition'], /\.txt$/);
      return data;
    };
    const q = `/xlsx?id=${id}&range=today`;
    const pcText = await askText(q + '&dev=pc'), moText = await askText(q + '&dev=mo');
    assert.match(pcText, /\t필터검증\tPC\t3위\t3\t8/);
    assert.match(pcText, /\t4444\tPC메모/); assert.match(pcText, /\tPC\t6600\t공통 메모/);
    assert.match(pcText, /\tPC 목표/); assert.doesNotMatch(pcText, /모바일|5555|미노출/);
    assert.match(moText, /\t필터검증\t모바일\t미노출\t\t8/);
    assert.match(moText, /\t5555\t모바일메모/); assert.match(moText, /\t모바일\t6600\t공통 메모/);
    assert.doesNotMatch(moText, /목표\tPC|PC 목표|4444|PC메모/);
    const rawAll = entries((await ask(q)).data), rawPc = entries((await ask(q + '&dev=pc')).data);
    assert.match(rawAll.get('xl/worksheets/sheet1.xml'), /모바일/);
    assert.doesNotMatch([...rawPc.values()].join(''), /모바일|5555|미노출/);
    assert.match(rawPc.get('xl/worksheets/sheet2.xml'), /4444/);
    assert.match(rawPc.get('xl/worksheets/sheet3.xml'), /PC 목표/);

    const r = '/report?id=all&all=0&from=2026-12-04&to=2026-12-04';
    const repPc = await askText(r + '&dev=pc');
    assert.match(repPc, /동시추적 테스트 · PC/);
    assert.match(repPc, /2026-12-04\t필터검증\t200\t4444\t3\t-/);
    assert.doesNotMatch(repPc, /모바일|5555/);
    const repMo = await askText(r + '&dev=mo');
    assert.match(repMo, /모바일전용 테스트 · 모바일/);
    assert.match(repMo, /2026-12-04\t필터검증\t200\t5555\t미노출\t-/);
    assert.doesNotMatch(repMo, /4444/);
    const pcBook = entries((await ask(r + '&dev=pc')).data), allBook = entries((await ask(r)).data);
    assert.ok(pcBook.has('xl/styles.xml'));
    assert.ok(!pcBook.has('xl/worksheets/sheet2.xml'), 'PC skips trackers without a PC view');
    assert.match(pcBook.get('xl/worksheets/sheet1.xml'), /autoFilter/);
    assert.doesNotMatch([...pcBook.values()].join(''), /모바일|5555/);
    assert.ok(allBook.has('xl/worksheets/sheet2.xml'), 'unfiltered output includes both trackers');
    await ask(q + '&dev=other', undefined, 400);
    await ask(`/report?id=${mo}&dev=pc`, undefined, 400);
  } finally {
    for (const id of tracker._T.keys()) await ask('/delete', { id });
    Date.now = originalNow;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

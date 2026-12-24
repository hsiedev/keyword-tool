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

test('downloads follow the selected device in both formats and preserve bid history', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rank-device-download-'));
  let now = Date.UTC(2026, 11, 4, 14, 59, 58), originalNow = Date.now;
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
    const q = `/report?id=${id}`;
    const pcText = await askText(q + '&dev=pc'), moText = await askText(q + '&dev=mo');
    assert.deepEqual(pcText.trim().split(/\r?\n/), [
      '[동시추적 테스트 · PC 키워드 입찰 조정 현황]',
      '내려받은 시각: 2026-12-05 00:01:58 (KST)', '키워드\t기존입찰가\t순위', '필터검증\t200\t3',
    ]);
    assert.equal(await askText(q + '&dev=pc&layout=keys&all=0&from=1999-01-01'), pcText);
    assert.match(moText, /필터검증\t200\t미노출/);
    assert.doesNotMatch(pcText + moText, /4444|5555|6600|메모|변경 입찰가|확인 회차/);
    const pcBook = entries((await ask(q + '&dev=pc')).data), allBook = entries((await ask(q)).data);
    const sh1 = 'xl/worksheets/sheet1.xml', sh2 = 'xl/worksheets/sheet2.xml';
    assert.match(pcBook.get(sh1), /동시추적 테스트 · PC 키워드 입찰 조정 현황/);
    assert.match(pcBook.get(sh1), /내려받은 시각: 2026-12-05 00:01:58 \(KST\)/);
    assert.match(pcBook.get(sh1), /autoFilter ref="B4:D5"/);
    assert.deepEqual([...pcBook.get(sh1).matchAll(/<c r="([A-Z]+)4"[^>]*><is><t[^>]*>([^<]*)/g)].map(m=>m.slice(1)), [['B','키워드'],['C','기존입찰가'],['D','순위']]);
    assert.match(pcBook.get(sh1), /<c r="C5" s="5"><v>200<\/v>/);
    assert.doesNotMatch([...pcBook.values()].join(''), /모바일|5555|미노출/);
    assert.match(allBook.get(sh1), /<c r="D5" s="6"><v>3<\/v><\/c>/); assert.match(allBook.get(sh2), /미노출/);
    assert.match(allBook.get('xl/workbook.xml'), /동시추적 테스트 \(PC\).*동시추적 테스트 \(모바일\)/);
    assert.doesNotMatch(await askText('/report?id=all&dev=pc'), /모바일전용/);
    assert.match(await askText('/report?id=all&dev=mo'), /모바일전용어\t\t아직/);
    assert.match((await ask(q)).headers['Content-Disposition'], /20261205\.xlsx$/);
    await ask(q + '&dev=other', undefined, 400);
    await ask(q + '&format=pdf', undefined, 400);
    await ask(`/report?id=${mo}&dev=pc`, undefined, 400);
    await ask(`/xlsx?id=${id}`, undefined, 404);
    assert.deepEqual(tracker._T.get(id).bids.map(b=>b.bid), [4444,5555,6600]);
  } finally {
    for (const id of tracker._T.keys()) await ask('/delete', { id });
    Date.now = originalNow;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

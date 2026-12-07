import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { test } from 'node:test';
import { createTracker } from '../powerlink-track.mjs';
import { ymd } from '../track-report.mjs';

// Synthetic local records only. No ports, live data or network.
function entries(zip) {
  const out = new Map();
  for (let p = 0; p + 30 <= zip.length && zip.readUInt32LE(p) === 0x04034b50;) {
    const method = zip.readUInt16LE(p + 8), size = zip.readUInt32LE(p + 18), nameN = zip.readUInt16LE(p + 26), nameAt = p + 30, at = nameAt + nameN + zip.readUInt16LE(p + 28);
    const data = zip.subarray(at, at + size);
    out.set(zip.toString('utf8', nameAt, nameAt + nameN), (method === 8 ? inflateRawSync(data) : data).toString('utf8'));
    p = at + size;
  }
  return out;
}
const endpoint = '/api/pl/track';
const names = ['공통키워드','추가키워드','확인전용','모바일전용','메모전용','기간밖'];
const point = (at, key, dev, rank) => [at, key, dev, rank, 6];
const call = tr => async (r, body, want = 200) => {
  let data, headers;
  await tr.handle({method:body?'POST':'GET'}, {writeHead(c,h){assert.equal(c,want);headers=h;},end(x){data=x;}},new URL(endpoint+r,'http://localhost'),async()=>body,(_,c,d)=>{assert.equal(c,want,JSON.stringify(d));data=structuredClone(d);});
  return {data,headers};
};

test('keys deduplicate across dates, devices and trackers; cycles stay chronological and styled', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'rank-report-layout-'));
  const originalNow = Date.now, d1 = new Date(2026,11,5,9).getTime(), d2 = new Date(2026,11,6,9).getTime();
  let now = d1; Date.now = () => now;
  const tr = createTracker({root, rankOnce: async () => { throw Error('unexpected external check'); }, hasAd:()=>false});
  const ask = call(tr), save = (name, devices, items) => ask('/save', { name, devices, items, urls:['https://example.test'], notify:false }).then(r=>r.data.id);
  const write = (id, day, rows) => fs.writeFileSync(path.join(root,'track',id,'p-'+ymd(day,'')+'.jsonl'),rows.map(r=>JSON.stringify(r)).join('\n')+'\n');
  const [shared,extra,obs,mobile,note,outside] = names;
  try {
    const id = await save('첫 추적',['pc','mo'],names); now++;
    const other = await save('둘째 추적',['pc'],['공통 키워드','둘째추적전용']);
    now+=1000;
    const multi = rows => ask('/bulk',{id,rows:rows.map(([key,dev])=>({key,dev})),bid:{mode:'fixed',value:820,focus:false}});
    await multi([[shared,'pc'],[extra,'pc']]);
    await multi([[shared,'mo'],[mobile,'mo']]); // different operation; exactly the same timestamp
    await ask('/bid',{id,key:note,dev:'pc',note:'fixture only',focus:false});
    const b = tr._T.get(id).bids;
    assert.ok(b[0].adjustmentId);
    assert.equal(b[0].adjustmentId,b[1].adjustmentId); assert.notEqual(b[0].adjustmentId,b[2].adjustmentId);
    assert.equal(b[0].at,b[2].at);
    b.push({key:shared,at:d2+5000,dev:'pc',bid:990},{key:extra,at:d2+5000,dev:'pc',bid:910}); // legacy grouping
    b.push({key:outside,at:d2+86400000,dev:'pc',bid:1800});
    now = d2+30*60000;
    await ask('/bid',{id:other,key:shared,dev:'pc',bid:295,focus:false});
    write(id,d1,[point(d1+800,obs,'pc',4),point(d1+2000,shared,'pc',4)]);
    write(id,d2,[point(d2+1000,obs,'pc',5),point(d2+2000,shared,'pc',null)]);
    write(other,d2,[point(d2+1000,'둘째추적전용','pc',4)]);
    const q = '&from=2026-12-05&to=2026-12-06';
    const plain = async (route, filter = '') => (await ask(route+'&format=txt'+filter)).data;
    const keys = '/report?id=all&layout=keys'+q;
    assert.deepEqual((await plain(keys)).trim().split(/\r?\n/).sort(), [shared,extra,obs,mobile,'둘째추적전용'].sort());
    assert.deepEqual((await plain(keys,'&dev=pc&all=0')).trim().split(/\r?\n/).sort(), [shared,extra].sort());
    assert.deepEqual((await plain(keys,'&dev=mo')).trim().split(/\r?\n/).sort(), [shared,mobile].sort());
    const keyBook = entries((await ask(keys)).data);
    assert.ok(keyBook.get('xl/worksheets/sheet1.xml').includes('키워드'));
    assert.ok(!keyBook.has('xl/worksheets/sheet2.xml'));
    assert.doesNotMatch(keyBook.get('xl/worksheets/sheet1.xml'),/입찰가|820|1800/);
    assert.equal((keyBook.get('xl/worksheets/sheet1.xml').match(new RegExp(shared,'g'))||[]).length,1);
    const query = '/report?id='+id+'&layout=cycles'+q;
    const out = (await plain(query)).replace(/\r?\n$/, '').split(/\r?\n/);
    assert.match(out[1], /날짜 회차\t조정 회차\t기록 시각/);
    const label = line=>line.split('\t').slice(-3,-1).join('/');
    assert.deepEqual(out.slice(2).map(label),['1회차/1회차','1회차/1회차','1회차/2회차','1회차/2회차','1회차/확인만','2회차/3회차','2회차/3회차','2회차/확인만']);
    assert.match(out.join('\n'),/미노출/);
    const book = entries((await ask(query)).data), sheet = book.get('xl/worksheets/sheet1.xml');
    assert.match(sheet,/showGridLines="0"/); assert.match(sheet,/autoFilter ref="B4:K12"/); assert.match(sheet,/ySplit="4"/);
    const styles = [...sheet.matchAll(/<c r="B(?:5|6|7|10)" s="(\d+)"/g)].map(m=>m[1]);
    assert.equal(new Set(styles).size,4,'date start, normal, next adjustment start and next day have different fills');
    assert.match(book.get('xl/styles.xml'),/FFBDD4F5/); assert.match(book.get('xl/styles.xml'),/FFB7E1D4/);
    assert.doesNotMatch(await plain('/report?id='+id+q),/날짜 회차|조정 회차|기록 시각/);
    await ask('/report?id='+id+'&layout=bad',undefined,400);
    await ask('/report?id='+id+'&layout=keys&from=2026-12-06&to=2026-12-05',undefined,400);
    await ask('/report?id='+id+'&layout=keys&from=2026-13-01',undefined,400);
    assert.match((await ask(query)).headers['Content-Disposition'], /20261205-20261206\.xlsx$/);
  } finally {
    for (const id of [...tr._T.keys()]) await ask('/delete',{id});
    Date.now = originalNow; fs.rmSync(root,{recursive:true,force:true});
  }
});

test('new raw observations carry real rounds across midnight/restart; old records are not relabeled', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'rank-raw-layout-'));
  const originalNow = Date.now, old = new Date(2026,11,5,23,58).getTime();
  let now = old; Date.now = () => now;
  const make = () => createTracker({root,rankOnce:async()=>({rank:3,total:6,coverage:'found'}),hasAd:()=>false});
  let tr = make(), ask = call(tr), id;
  try {
    ({id} = (await ask('/save',{urls:['https://example.test'],items:['확인하나','확인둘'],devices:['pc'],notify:false})).data);
    const dir = path.join(root,'track',id);
    fs.writeFileSync(path.join(dir,'p-'+ymd(old,'')+'.jsonl'),JSON.stringify(point(old,'확인하나','pc',4))+'\n');
    now+=60000;
    await ask('/start',{id}); await tr._tick(); await ask('/stop',{id});
    now+=120000;
    tr=make(); ask=call(tr); await ask('/start',{id}); await tr._tick(); await ask('/stop',{id});
    const out = (await ask('/xlsx?id='+id+'&layout=rounds&format=txt&range=7d')).data;
    assert.match(out,/확인 회차\t바퀴 시작/); assert.match(out,/미기록/);
    assert.equal((out.match(/\t1회차\t2026-12-05 23:59:00/g)||[]).length,2);
    assert.equal((out.match(/\t2회차\t2026-12-06 00:01:00/g)||[]).length,2);
    assert.doesNotMatch((await ask('/xlsx?id='+id+'&format=txt&range=7d')).data,/확인 회차|바퀴 시작/);
  } finally { if(id) await ask('/delete',{id}); Date.now=originalNow; fs.rmSync(root,{recursive:true,force:true}); }
});

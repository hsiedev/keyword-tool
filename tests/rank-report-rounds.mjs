import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createTracker } from '../powerlink-track.mjs';

const dayFile = ms => { const d = new Date(ms); return [d.getFullYear(), d.getMonth()+1, d.getDate()].map(n=>String(n).padStart(2,'0')).join(''); };
const endpoint = '/api/pl/track';
const point = (at, key, dev, rank) => [at, key, dev, rank, 6];
const call = tr => async (r, body, want = 200) => {
  let data, headers;
  await tr.handle({method:body?'POST':'GET'}, {writeHead(c,h){assert.equal(c,want);headers=h;},end(x){data=x;}},new URL(endpoint+r,'http://localhost'),async()=>body,(_,c,d)=>{assert.equal(c,want,JSON.stringify(d));data=structuredClone(d);});
  return {data,headers};
};


test('new raw observations carry real rounds across midnight/restart; old records are not relabeled', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'rank-raw-layout-'));
  const originalNow = Date.now, old = new Date(2026,11,5,23,58).getTime();
  let now = old; Date.now = () => now;
  const make = () => createTracker({root,rankOnce:async()=>({rank:3,total:6,coverage:'found'}),hasAd:()=>false});
  let tr = make(), ask = call(tr), id;
  try {
    ({id} = (await ask('/save',{urls:['https://example.test'],items:['확인하나','확인둘'],devices:['pc'],notify:false})).data);
    const dir = path.join(root,'track',id);
    fs.writeFileSync(path.join(dir,'p-'+dayFile(old)+'.jsonl'),JSON.stringify(point(old,'확인하나','pc',4))+'\n');
    now+=60000;
    await ask('/start',{id}); await tr._tick(); await ask('/stop',{id});
    now+=120000;
    tr=make(); ask=call(tr); await ask('/start',{id}); await tr._tick(); await ask('/stop',{id});
    const read = at => fs.readFileSync(path.join(dir,'p-'+dayFile(at)+'.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
    const prior = read(old), next = read(now);
    assert.equal(prior[0][5], undefined);
    assert.deepEqual(prior.slice(1).map(p => [p[5].number, p[5].start]), [[1,old+60000],[1,old+60000]]);
    assert.deepEqual(next.map(p => [p[5].number, p[5].start]), [[2,now],[2,now]]);
    const report = (await ask('/report?id='+id+'&format=txt')).data;
    assert.doesNotMatch(report,/확인 회차|바퀴 시작|미기록/);
  } finally { if(id) await ask('/delete',{id}); Date.now=originalNow; fs.rmSync(root,{recursive:true,force:true}); }
});

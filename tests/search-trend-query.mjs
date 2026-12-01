import assert from 'node:assert/strict';
import {createTrendQuery} from '../search-trend-query.mjs';

const now=()=>Date.parse('2026-12-01T01:00Z');
const keyword=Array.from({length:6},(_,i)=>'fixture'+(i+1));
const responding=(b,filter=()=>true)=>({startDate:b.startDate,endDate:b.endDate,timeUnit:b.timeUnit,results:b.keywordGroups.filter(filter).map(g=>{
  const date=new Date(b.startDate+'T00:00:00Z');
  return {title:g.groupName,keywords:g.keywords,data:Array.from({length:36},(_,i)=>{const period=date.toISOString().slice(0,10);date.setUTCMonth(date.getUTCMonth()+1);return {period,ratio:i>=33?70:50};})};
}).reverse()});
let scope='configured', calls=[], volumeCalls=[];
const q=createTrendQuery({scope:()=>scope,now,series:async b=>{calls.push(b);return responding(b);},volume:async keys=>{volumeCalls.push(keys);return new Map(keys.map(k=>[k,{mo:30,pc:0}]));}});
async function run(query,body,signal){const rows=[],progress=[];const summary=await query(body,(kind,v)=>{if(kind==='rows')rows.push(...v.rows);if(kind==='progress')progress.push(v.done);},signal);return {rows,progress,summary};}
const a=await run(q,{keywords:keyword,wantVolume:[keyword[0]]});
assert.equal(a.summary.done,6);assert.deepEqual(a.progress,[5,6]);assert.deepEqual(calls.map(b=>b.keywordGroups.length),[5,1]);
assert.equal(calls[0].endDate,'2026-11-30');assert.deepEqual(a.rows.map(r=>r.keyword),keyword);assert.ok(a.rows.every(r=>r.data.trend==='rising'));
assert.deepEqual(volumeCalls,[[keyword[0]]]);assert.equal(a.rows[0].volume.mo,30);assert.equal(a.rows[1].volume,null);
await run(q,{keywords:[keyword[4],keyword[1]]});assert.equal(calls.length,2,'per-key cache ignores batch order');
scope='changed';await run(q,{keywords:keyword.slice(0,1)});assert.equal(calls.length,3);
const cap=createTrendQuery({scope:()=>scope,now,series:async()=>{throw new Error('오픈 API 오류 403: confidential');}});
const err=await run(cap,{keywords:keyword});assert.equal(err.summary.failed,5);assert.equal(err.summary.pending,1);assert.match(err.summary.halted,/권한/);assert.ok(err.rows.every(r=>r.data===null));
const miss=createTrendQuery({scope:()=>scope,now,series:async b=>responding(b,g=>g.groupName!=='candidate-0')});
const skip=await run(miss,{keywords:keyword.slice(0,2)});assert.equal(skip.rows[0].data.trend,'unknown');assert.equal(skip.rows[1].data.trend,'rising');
const ctrl=new AbortController();let n=0;
const cancel=createTrendQuery({scope:()=>scope,now,series:async b=>{if(++n===1)ctrl.abort();return responding(b);}});
await assert.rejects(run(cancel,{keywords:keyword},ctrl.signal),/abort/i);assert.equal(n,1);
assert.equal((await run(cancel,{keywords:keyword})).summary.done,6,'lock released on cancel');
scope='';await assert.rejects(run(q,{keywords:keyword}),/연결이 필요/);
console.log('검색 추세 조회: 5개씩 묶기·결과 매칭·캐시·검색량 보조조회·권한/취소 처리 통과');

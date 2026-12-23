import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import R from '../public/pl-creative-rules.js';
import {buildXlsx} from '../rank-xlsx.mjs';
import {createTracker,trackKey} from '../powerlink-track.mjs';
import {createGitSync} from '../github-sync.mjs';

const ident=(type,n)=>`${type}-a001-01-${String(n).padStart(15,'0')}`;
const kw='검증키워드', added='추가검증키워드', scope=['pc','mo'], gid=ident('grp',1), ad={pc:ident('nad',1),mo:ident('nad',2)}, alt=ident('nad',3);
const head=['키워드','광고그룹 ID','키워드 ID','소재 ID','키워드 상태','입찰가 유형','입찰가','광고 계정 ID'];
const table=(dev,creative=ad[dev],status='노출가능')=>[head,[kw,gid,ident('nkw',dev==='pc'?1:3),creative,'노출가능','개별',760,'9201'],[added,gid,ident('nkw',dev==='pc'?2:4),creative,status,'개별',850,'9201']];
const pc=R.parseRaw(table('pc')), mo=R.parseRaw(table('mo'));
const workbook=buildXlsx([{name:'PC 검증표',rows:table('pc')},{name:'원본 부가자료',rows:[['원본만 보존하는 셀']]}]);
const paste=Buffer.from('\ufeff'+table('mo').map(row=>row.join('\t')).join('\r\n')+'\r\n');
const spec={name:'RAW 보존 검증',matchMode:'creative',devices:scope,items:[{kw}],notify:false,urls:[]};
const payload=(b,scopes)=>({...b,creativeUseArchive:true,creativeSignature:R.resolveDevices(b.items,scopes,R.rawDevices(scopes,b.devices),b.creativeGroups).signature});
const sources=[{file:'f0',scope:'pc',label:'PC 검증 원본.xlsx',raw:pc},{file:'f1',scope:'mo',label:'붙여넣은 RAW 1',raw:mo}];
const files=[['f0','PC 검증 원본.xlsx',workbook],['f1','붙여넣은 RAW 1.txt',paste]];

function fixture(t) {
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'rank-raw-archive-')), root=path.join(home,'data','powerlink');
  const calls=[];
  const options={root,hasAd:()=>false,limiter:()=>({pauseUntil:0,mode:'ready'}),rankOnce:async(k,_urls,dev,_stop,o)=>{
    calls.push([k,dev,o.creativeIds]);return {rank:dev==='pc'?2:4,total:8,coverage:'found',adId:o.creativeIds[0]};
  }};
  const initial=createTracker(options);
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  async function call(route,body,upload,app=initial){
    let req={method:body?'POST':'GET',headers:{}};
    if(upload){
      const form=new FormData();form.append('settings',JSON.stringify(body));
      for(const [key,name,data] of upload)form.append(key,new Blob([data]),name);
      const enc=new Response(form), data=Buffer.from(await enc.arrayBuffer());
      req={...req,headers:{'content-type':enc.headers.get('content-type')},async *[Symbol.asyncIterator](){for(let n=0;n<data.length;n+=4096)yield data.subarray(n,n+4096);}};
    }
    const res={writeHead(status,headers){this.status=status;this.headers=headers;},end(data){return {status:this.status,headers:this.headers,data};}};
    return app.handle(req,res,new URL('/api/pl/track'+route,'http://localhost'),async()=>body,(_,status,json)=>({status,json:structuredClone(json)}));
  }
  const get=async(id,app)=> (await call('?view=poll&id='+id,undefined,null,app)).json.selected;
  const list=async(id,app)=> (await call('/raw?id='+id,undefined,null,app)).json;
  const file=(id,source,app)=>call('/raw-file?id='+id+'&source='+source,undefined,null,app);
  const dir=id=>path.join(root,'track',id);
  const formFor=(state,more={})=>({...spec,id:state.id,baseCreative:state.creativeRevision,baseRawVersion:state.creativeRawVersion,...more});
  const start=async(run=false)=>{
    const saved=await call('/save',{...payload({...spec,start:run},{pc,mo}),creativeSources:sources},files);
    assert.equal(saved.status,200,saved.json.error);return saved.json.id;
  };
  return {home,calls,initial,options,call,get,list,file,dir,formFor,start};
}

test('실행과 다시 시작 뒤 RAW 원본, 미추적 행, 기기별 검증 및 입찰 이력을 복원한다',async t=>{
  const f=fixture(t),id=await f.start(true);
  await f.initial._tick();
  assert.deepEqual(f.calls,[[kw,'pc',[ad.pc]],[kw,'mo',[ad.mo]]]);
  await f.call('/bid',{id,key:kw,dev:'pc',bid:930,focus:false});
  await f.call('/stop',{id});
  const dir=f.dir(id), snapshot=JSON.parse(fs.readFileSync(path.join(dir,'tracker.json'),'utf8'));
  assert(!Object.hasOwn(snapshot,'creativeRawScopes')&&!Object.hasOwn(snapshot,'creativeSources'));
  const manifest0=await f.list(id);
  const poll=await f.call('?view=poll&id='+id);
  assert.equal(poll.json.rawArchive,true);assert.equal(poll.json.selected.creativeRawVersion,manifest0.version);
  assert(!JSON.stringify(poll.json).includes('PC 검증 원본.xlsx'));
  const restarted=createTracker(f.options), saved=await f.list(id,restarted);
  assert.deepEqual(saved,manifest0);
  assert.deepEqual(saved.sources.map(s=>[s.scope,s.raw.pairs.map(r=>r.kw)]),scope.map(d=>[d,[kw,added]]));
  for(const [i,src] of saved.sources.entries()){
    const got=await f.file(id,src.id,restarted);
    assert.equal(got.status,200);assert.deepEqual(got.data,files[i][2]);
    assert(got.headers['Content-Disposition'].includes(encodeURIComponent(src.name)));
  }
  const hist=path.join(dir,fs.readdirSync(dir).find(name=>name.endsWith('.jsonl'))), before=fs.readFileSync(hist);
  const state=await f.get(id,restarted);
  const rename=await f.call('/save',f.formFor(state,{name:'이름만 편집한 추적'}),null,restarted);
  assert.equal(rename.status,200,rename.json.error);assert.equal((await f.list(id,restarted)).version,saved.version);
  const extend=payload(f.formFor(await f.get(id,restarted),{items:[{kw},{kw:added}]}),{pc,mo});
  assert.equal((await f.call('/save',extend,null,restarted)).status,200);
  const after=await f.get(id,restarted);
  assert.equal(after.bids[0].bid,930);
  assert.deepEqual(after.rows.filter(r=>r.kw===added).map(r=>[r.dev,r.bid0]),scope.map(d=>[d,850]));
  assert.deepEqual(fs.readFileSync(hist),before);
  const sync=createGitSync(f.home);
  assert(!sync.listFiles(false).some(p=>p.includes('/track/')) && !sync.listFiles(true).some(p=>p.includes('/track/')));
});

test('PC만 교체하고 모바일 원본은 유지한다. 실패·오래된 편집은 기존 원본과 기록을 못 바꾼다',async t=>{
  const f=fixture(t),id=await f.start(true);
  await f.initial._tick();await f.call('/stop',{id});
  const state=await f.get(id), before=await f.list(id), pcNew=R.parseRaw(table('pc',alt));
  const draft=[{file:'f0',scope:'pc',label:'교체한 PC.tsv',raw:pcNew},{id:before.sources[1].id}];
  const replacement=[['f0','교체한 PC.tsv',Buffer.from(table('pc',alt).map(row=>row.join('\t')).join('\n'))]];
  const body={...payload(f.formFor(state),{pc:pcNew,mo}),creativeSources:draft};
  assert.equal((await f.call('/save',{...body,creativeSignature:'다른 검증 결과'},replacement)).status,400);
  assert.deepEqual(await f.list(id),before);
  const blocked=path.join(f.dir(id),'tracker.json.tmp');fs.mkdirSync(blocked);fs.writeFileSync(path.join(blocked,'block'),'격리 저장 오류');
  try{assert.equal((await f.call('/save',body,replacement)).status,500);}finally{fs.rmSync(blocked,{recursive:true,force:true});}
  assert.deepEqual(await f.list(id),before);
  assert.deepEqual((await f.file(id,before.sources[0].id)).data,workbook);
  assert.equal((await f.call('/save',body,replacement)).status,200);
  const after=await f.list(id), result=await f.get(id);
  assert.notEqual(after.version,before.version);assert.deepEqual(after.sources[1],before.sources[1]);
  assert.equal((await f.file(id,before.sources[0].id)).status,404);
  assert.deepEqual((await f.file(id,after.sources[1].id)).data,paste);
  assert.equal(result.rows.find(r=>r.dev==='pc').r,null);
  assert.equal(result.rows.find(r=>r.dev==='mo').r,4);
  assert.equal((await f.call('/save',{...body,baseCreative:result.creativeRevision},replacement)).status,409);
  assert.equal((await f.call('/raw?id='+id+'&version='+before.version)).status,409);
  const dirs=fs.readdirSync(path.join(f.dir(id),'raw'));
  assert.equal(dirs.filter(n=>n.startsWith('manifest-')).length,1);
  assert.equal(dirs.filter(n=>n.startsWith('blob-')).length,2);
});

test('기기 선택을 바꾸거나 기존 URL 기준으로 전환해도 기존 원본은 유지한다',async t=>{
  const f=fixture(t),id=await f.start(), before=await f.list(id);
  const cut=f.formFor(await f.get(id),{devices:['pc']});
  assert.equal((await f.call('/save',payload(cut,{pc}))).status,200);
  assert.deepEqual(await f.list(id),before);
  const byUrl=f.formFor(await f.get(id),{matchMode:'url',urls:['https://example.invalid']});
  assert.equal((await f.call('/save',byUrl)).status,200);
  assert.deepEqual(await f.list(id),before);
  assert.equal((await f.call('/save',payload(f.formFor(await f.get(id)),{pc,mo}))).status,200);
  assert.deepEqual(await f.list(id),before);
});

test('이전 추적은 검증된 설정으로 열리고 재첨부한 RAW부터 보관한다',async t=>{
  const f=fixture(t),legacy=await f.call('/save',{...spec,creativeRawScopes:{pc,mo},creativeSignature:R.resolveDevices(spec.items,{pc,mo},scope).signature});
  const id=legacy.json.id;assert.equal(legacy.status,200);
  assert.deepEqual(await f.list(id),{version:'',sources:[]});
  assert.equal((await f.call('/save',f.formFor(await f.get(id)))).status,200);
  const put=await f.call('/save',{...payload(f.formFor(await f.get(id)),{pc,mo}),creativeSources:sources},files);
  assert.equal(put.status,200,put.json.error);
  assert.equal((await f.list(id)).sources.length,2);
  const foreign=await f.start();
  const bad={...f.formFor(await f.get(foreign)),creativeSources:[{id:(await f.list(id)).sources[0].id}]};
  assert.equal((await f.call('/save',bad)).status,409);
});

test('검수 행을 제외하고 시작해도 사용한 원본과 제외 행의 RAW를 보관한다',async t=>{
  const f=fixture(t), stopped=R.parseRaw(table('pc',ad.pc,'중지'));
  const b={...spec,items:[{kw},{kw:added}],start:true};
  const scopes={pc:stopped,mo}, checked=R.resolveDevices(b.items,scopes,scope), issues=R.reviewExclusions(checked);
  const input={...payload(b,scopes),creativeSources:[{...sources[0],raw:stopped},sources[1]],
    creativeReviewSignature:R.reviewSignature(issues,[[trackKey(kw),'pc'],[trackKey(kw),'mo'],[trackKey(added),'mo']])};
  const fixed=await f.call('/save-reviewed',input,[['f0','PC 검수 원본.xlsx',buildXlsx([{name:'PC',rows:table('pc',ad.pc,'중지')}])],files[1]]);
  assert.equal(fixed.status,200,fixed.json.error);
  const id=fixed.json.id;await f.call('/stop',{id});
  assert((await f.get(id)).rows.find(r=>r.dev==='pc'&&r.kw===added).reviewExcluded);
  assert.equal((await f.list(id)).sources[0].raw.pairs.find(r=>r.kw===added).kw,added);
});


test('빠른 추적은 입력 키워드만 새로 시작하고 소스 추적과 RAW를 그대로 보존한다', async t=>{
  const f=fixture(t),id=await f.start(true);
  await f.initial._tick(); await f.call('/stop',{id});
  const source=await f.get(id), raw=await f.list(id), before=fs.readFileSync(path.join(f.dir(id),'tracker.json'));
  const body={id,baseRawVersion:raw.version,baseCreative:source.creativeRevision,keywords:added};
  const folders=fs.readdirSync(path.dirname(f.dir(id)));
  const missing=await f.call('/quick-start',{...body,keywords:'RAW에없는키워드'});
  assert.equal(missing.status,400); assert.match(missing.json.error,/RAW에서 찾지 못했어요/);
  assert.equal((await f.call('/quick-start',{...body,baseRawVersion:'stale'})).status,409);
  assert.equal((await f.call('/quick-start',{...body,baseCreative:'stale'})).status,409);
  assert.deepEqual(fs.readdirSync(path.dirname(f.dir(id))),folders);
  const made=await f.call('/quick-start',{...body,keywords:added+'\n'+added});
  assert.equal(made.status,200,made.json.error); assert.equal(made.json.keywords,1); assert.notEqual(made.json.id,id);
  assert.deepEqual(fs.readFileSync(path.join(f.dir(id),'tracker.json')),before);
  assert.deepEqual(await f.list(id),raw);
  const child=await f.get(made.json.id); assert.equal(child.on,true); assert.deepEqual(child.items.map(i=>i.kw),[added]);
  assert.equal(child.quickFrom,id);
  assert.match((await f.call('/quick-start',{...body,id:child.id,baseRawVersion:child.creativeRawVersion,baseCreative:child.creativeRevision})).json.error,/그룹 원본/);
  assert.deepEqual(child.rows.map(r=>r.bid0),[850,850]);
  const copy=await f.list(child.id); assert.notEqual(copy.version,raw.version); assert.deepEqual(copy.sources,raw.sources);
  f.calls.length=0; await f.initial._tick(); assert.deepEqual(f.calls,[[added,'pc',[ad.pc]],[added,'mo',[ad.mo]]]);
  await f.call('/stop',{id:child.id});
  const pcNew=R.parseRaw(table('pc',alt));
  const replacement=[['f0','새로운 PC.tsv',Buffer.from(table('pc',alt).map(row=>row.join('\t')).join('\n'))]];
  const nextBody={...payload(f.formFor(source),{pc:pcNew,mo}),creativeSources:[{file:'f0',scope:'pc',label:'새로운 PC.tsv',raw:pcNew},{id:raw.sources[1].id}]};
  const updated=await f.call('/save',nextBody,replacement); assert.equal(updated.status,200,updated.json.error);
  const [revised,revisedRaw]=await Promise.all([f.get(id),f.list(id)]);
  const newRun=await f.call('/quick-start',{...body,baseRawVersion:revisedRaw.version,baseCreative:revised.creativeRevision});
  assert.equal(newRun.status,200,newRun.json.error);
  const restarted=createTracker(f.options);
  assert.deepEqual((await f.file(child.id,raw.sources[0].id,restarted)).data,workbook);
  f.calls.length=0; await restarted._tick(); assert.deepEqual(f.calls,[[added,'pc',[alt]],[added,'mo',[ad.mo]]]);
});

test('빠른 추적은 다른 그룹 키워드를 차단하며 그룹 ID 없는 목록에는 저장한 수동 소재 ID만 적용한다', async t=>{
  const f=fixture(t), one={...spec,devices:['pc'],creativeManual:{pc:[ad.pc]}};
  const refs=R.parseRaw([['키워드','키워드 ID','입찰가'],[kw,ident('nkw',1),'760'],[added,ident('nkw',2),'850']]), scopes={pc:refs};
  const base=await f.call('/save',{...one,creativeSources:[{file:'f0',scope:'pc',label:'키워드 목록.tsv',raw:refs}],creativeUseArchive:true,creativeSignature:R.resolveDevices(one.items,scopes,['pc'],{},one.creativeManual).signature},[['f0','키워드 목록.tsv',Buffer.from('키워드 목록')]]);
  assert.equal(base.status,200,base.json.error);
  const from=await f.get(base.json.id), req={id:from.id,baseRawVersion:from.creativeRawVersion,baseCreative:from.creativeRevision,keywords:added};
  const fast=await f.call('/quick-start',req); assert.equal(fast.status,200,fast.json.error);
  assert.deepEqual((await f.get(fast.json.id)).items[0].creativeByDevice.pc,{gid:'',kid:ident('nkw',2),ids:[ad.pc],manual:true});
  const multi=table('pc'); multi[2][1]=ident('grp',2); multi[2][3]=alt;
  const multiRaw=R.parseRaw(multi);
  const saved=await f.call('/save',{...payload({...spec,devices:['pc']},{pc:multiRaw}),creativeSources:[{file:'f0',scope:'pc',label:'복수 그룹.tsv',raw:multiRaw}]},[['f0','복수 그룹.tsv',Buffer.from('그룹 목록')]]);
  assert.equal(saved.status,200,saved.json.error);
  const group=await f.get(saved.json.id);
  const outside=await f.call('/quick-start',{...req,id:group.id,baseRawVersion:group.creativeRawVersion,baseCreative:group.creativeRevision});
  assert.equal(outside.status,400); assert.match(outside.json.error,/광고그룹/);
});


test('키워드 없이 그룹만 저장하고, RAW를 갱신한 뒤 입력한 키워드만 추적한다',async t=>{
  const f=fixture(t), body={...spec,items:[],groupOnly:true,creativeUseArchive:true};
  const group=R.resolveGroup({pc,mo},scope);
  assert.deepEqual(group.issues,[]);assert.deepEqual(group.groups,{pc:gid,mo:gid});
  const save={...body,creativeGroups:group.groups,creativeSignature:group.signature,creativeSources:sources};
  assert.equal((await f.call('/save',{...save,start:true},files)).status,400);
  assert.equal((await f.call('/save',{...body})).status,400);
  const addedGroup=await f.call('/save',save,files);
  assert.equal(addedGroup.status,200,addedGroup.json.error);
  const id=addedGroup.json.id;
  assert.equal((await f.call('/start',{id})).status,400);
  assert.deepEqual((await f.call('/batch',{action:'start',ids:[id]})).json.changed,[]);
  assert.equal((await f.call('/load',{ids:[id]})).json.added.trackers,0);
  await f.initial._tick();assert.deepEqual(f.calls,[]);
  const restart=createTracker(f.options), old=await f.get(id,restart), raw=await f.list(id,restart);
  assert.deepEqual(old.items,[]);assert.equal(old.groupOnly,true);assert.equal(old.on,false);
  assert.deepEqual(old.creativeGroups,{pc:gid,mo:gid});assert.equal(raw.sources.length,2);
  const changed=R.parseRaw(table('pc',alt)), mapped=R.resolveGroup({pc:changed,mo},scope,old.creativeGroups);
  const persisted=await f.call('/save',{...body,id,baseCreative:old.creativeRevision,baseRawVersion:old.creativeRawVersion,creativeGroups:mapped.groups,creativeSignature:mapped.signature,creativeSources:[{file:'f0',scope:'pc',label:'교체 자료.tsv',raw:changed},{id:raw.sources[1].id}]},[['f0','교체 자료.tsv',Buffer.from('교체 자료')]],restart);
  assert.equal(persisted.status,200,persisted.json.error);
  const ready=await f.get(id,restart);assert.equal(ready.groupOnly,true);
  const q=await f.call('/quick-start',{id,baseCreative:ready.creativeRevision,baseRawVersion:ready.creativeRawVersion,keywords:added},null,restart);
  assert.equal(q.status,200,q.json.error);
  assert.deepEqual((await f.get(q.json.id,restart)).items.map(i=>i.kw),[added]);
  await restart._tick();assert.deepEqual(f.calls,[[added,'pc',[alt]],[added,'mo',[ad.mo]]]);
  assert.deepEqual((await f.get(id,restart)).items,[]);assert.equal((await f.get(id,restart)).on,false);
});

test('그룹 저장은 여러 광고그룹을 자동 선택하지 않고 기존 추적 키워드를 지우지 않는다',async t=>{
  const f=fixture(t), another=ident('grp',2), multi=table('pc');multi[2][1]=another;multi[2][3]=alt;
  const forPC={pc:R.parseRaw(multi)};
  const issue=R.resolveGroup(forPC,['pc']);assert.match(issue.issues[0],/여러 개/);
  assert.deepEqual(issue.byDevice.pc.groups.map(g=>g.id),[gid,another]);
  const result=R.resolveGroup(forPC,['pc'],{pc:another});assert.deepEqual(result.issues,[]);
  assert.deepEqual(result.groups,{pc:another});assert.deepEqual(result.byDevice.pc.ids,[alt]);
  assert.match(R.resolveGroup(forPC,['pc'],{pc:another},{pc:[ad.pc]}).issues[0],/소재 ID/);
  const refs=R.parseRaw([['키워드','키워드 ID'],[kw,ident('nkw',1)]]);
  const only=R.resolveGroup({mo:refs},['mo'],{},{mo:[ad.mo]});
  assert.deepEqual(only.issues,[]);assert.deepEqual(only.groups,{mo:''});assert.deepEqual(only.byDevice.mo.ids,[ad.mo]);
  assert.throws(()=>R.resolveDevices([],{pc},['pc']),/키워드/);
  const id=await f.start(), old=await f.get(id), group=R.resolveGroup({pc,mo},scope);
  const response=await f.call('/save',f.formFor(old,{items:[],groupOnly:true,creativeUseArchive:true,creativeSignature:group.signature,creativeGroups:group.groups}));
  assert.equal(response.status,400);
  assert.deepEqual((await f.get(id)).items,old.items);
});


test('RAW 목록에서 선택한 키워드를 기존 추적에 추가하고, 두 기기에서 빼도 순위·입찰 기록과 RAW는 남는다',async t=>{
  const f=fixture(t), id=await f.start(true);
  await f.initial._tick();await f.call('/bid',{id,key:kw,dev:'pc',bid:990,focus:false});
  const snap=await f.get(id), archive=await f.list(id), hist=path.join(f.dir(id),fs.readdirSync(f.dir(id)).find(n=>n.endsWith('.jsonl'))), history=fs.readFileSync(hist);
  const ver=(s)=>({id,baseCreative:s.creativeRevision,baseRawVersion:s.creativeRawVersion});
  const options=(s,mode='add',q='')=>f.call('/keyword-options?'+new URLSearchParams({...ver(s),mode,q}));
  assert.deepEqual((await options(snap)).json.rows,[{kw:added,reason:''}]);
  assert.deepEqual(new Set((await options(snap,'start',kw)).json.rows.map(r=>r.kw)),new Set([kw,added]));
  assert.equal((await options(snap,'add','없는키워드')).json.total,0);
  const bad=await f.call('/add-keywords',{...ver(snap),keywords:added+'\n없는키워드'});
  assert.equal(bad.status,400);assert.equal((await f.get(id)).items.length,1);
  const ok=await f.call('/add-keywords',{...ver(snap),keywords:kw+'\n'+added});
  assert.equal(ok.status,200,ok.json.error);assert.equal(ok.json.added,1);assert.equal(ok.json.skipped,1);assert.equal(ok.json.on,true);
  const both=await f.get(id);assert.deepEqual(both.items.map(i=>i.kw),[kw,added]);
  assert.deepEqual(both.rows.filter(r=>r.kw===added).map(r=>[r.dev,r.bid0]),scope.map(d=>[d,850]));
  assert.equal((await f.call('/remove-keywords',{...ver(snap),keys:[kw]})).status,409);
  assert.equal((await options(snap)).status,409);
  const cut=await f.call('/remove-keywords',{...ver(both),keys:[kw,kw]});
  assert.equal(cut.status,200,cut.json.error);assert.deepEqual(cut.json,{removed:1,total:1,on:true,stopped:false});
  const one=await f.get(id);assert.deepEqual(one.rows.map(r=>r.kw),[added,added]);assert.equal(one.bids[0].bid,990);
  assert.deepEqual(fs.readFileSync(hist),history);assert.deepEqual(await f.list(id),archive);
  const last=await f.call('/remove-keywords',{...ver(one),keys:[added]});
  assert.deepEqual(last.json,{removed:1,total:0,on:false,stopped:true});
  const empty=await f.get(id);assert.equal(empty.groupOnly,undefined);assert.equal(empty.items.length,0);
  const report=await f.call('/report?'+new URLSearchParams({id,format:'txt'}));
  assert.equal(report.status,200); assert.match(String(report.data),/키워드\t기존입찰가\t순위/);
  assert.ok(!String(report.data).includes(kw) && !String(report.data).includes('990'));
  assert.deepEqual(fs.readFileSync(hist),history); assert.equal(empty.bids[0].bid,990);
  const addBack=await f.call('/add-keywords',{...ver(empty),keywords:kw});
  assert.equal(addBack.status,200,addBack.json.error);assert.equal(addBack.json.on,false);assert.equal((await f.get(id)).items[0].kw,kw);
});

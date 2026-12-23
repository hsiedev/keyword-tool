import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Creative from '../public/pl-creative-rules.js';
import BidRules from '../public/bid-rules.js';
import { createTracker } from '../powerlink-track.mjs';
import { BID_DRAFT_LIMIT, planBidDraft, bidDraftFile } from '../track-bid-csv.mjs';

const id=(prefix,n)=>`${prefix}-a001-01-${String(n).padStart(15,'0')}`;
const group=id('grp',1), other=id('grp',2), kw='검증키워드', kid=id('nkw',1), ad=id('nad',1);
const template = fs.readFileSync(new URL('../public/ko_edit_keyword_bid_template.csv',import.meta.url));
const decode = x => new TextDecoder('euc-kr',{fatal:true}).decode(x);
const base = {name:'검증초안',matchMode:'creative',devices:['pc'],notify:false,items:[{kw}],creativeManual:{pc:[ad]}};
function f(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'rank-bid-draft-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const opts={root,hasAd:()=>false,limiter:()=>({pauseUntil:0}),rankOnce:()=>assert.fail('초안은 검색하지 않는다')};
  let tracker = createTracker(opts);
  async function ask(route,body,upload) {
    let req={method:body?'POST':'GET',headers:{}};
    if(upload) {
      const form=new FormData();form.append('settings',JSON.stringify(body));form.append('f0',new Blob([upload]),'검증.tsv');
      const r=new Response(form),b=Buffer.from(await r.arrayBuffer());
      req.headers['content-type']=r.headers.get('content-type'); req[Symbol.asyncIterator]=async function*(){yield b;};
    }
    const res={writeHead(status,headers){this.status=status;this.headers=headers;},end(data){return {status:this.status,headers:this.headers,data};}};
    return tracker.handle(req,res,new URL('/api/pl/track'+route,'http://localhost'),async()=>body,(_,status,json)=>({status,json}));
  }
  const get=async id=>(await ask('?view=poll&id='+id)).json.selected;
  const preview=async(id,dev='')=> (await ask('/bid-draft?id='+id+'&dev='+dev)).json;
  const download=(id,version,dev='',format='csv')=>ask(`/bid-draft?id=${id}&dev=${dev}&part=1&version=${version}&format=${format}`);
  const refs=Creative.parseRaw([['키워드','키워드ID'],[kw,kid]]);
  const pair=[['키워드','광고그룹 ID','키워드 ID','소재 ID','키워드 상태','입찰가 유형','입찰가'],[kw,group,kid,ad,'노출가능','개별',1200],['추가검증',group,id('nkw',2),ad,'노출가능','개별',1300],['중지검증',group,id('nkw',3),ad,'중지','개별',1400],['다른그룹',other,id('nkw',4),id('nad',2),'노출가능','개별',1500]];
  async function saveGroup() {
    const raw=Creative.parseRaw(pair),groups={pc:group};
    const b={...base,items:[],groupOnly:true,creativeUseArchive:true,baseRawVersion:'',creativeGroups:groups,creativeSources:[{file:'f0',scope:'pc',label:'검증 RAW',raw}]};
    b.creativeSignature=Creative.resolveGroup({pc:raw},b.devices,groups,b.creativeManual).signature;
    const saved=await ask('/save',b,pair.map(r=>r.join('\t')).join('\r\n'));
    assert.equal(saved.status,200,saved.json.error);return saved.json.id;
  }
  return {ask,get,preview,download,refs,saveGroup,restart(){tracker=createTracker(opts);}};
}

test('선택 그룹 ID 저장·삭제·낙관적 편집 검증, ID 없는 URL 추적은 파일을 만들지 않는다',async t => {
  const a=f(t), b={name:'URL 추적',devices:['pc'],urls:['https://example.test/'],notify:false,items:[kw]};
  const saved=await a.ask('/save',b); assert.equal(saved.status,200); const tr=saved.json.id;
  assert.equal((await a.get(tr)).bidGroupId,'');
  assert.equal((await a.ask('/save',{...b,id:tr,bidGroupId:'bad'})).status,400);
  assert.equal((await a.ask('/save',{...b,id:tr,bidGroupId:' '+group+' ',baseBidGroupId:''})).status,200);
  assert.equal((await a.ask('/save',{...b,id:tr,bidGroupId:other,baseBidGroupId:''})).status,409);
  a.restart(); assert.equal((await a.get(tr)).bidGroupId,group);
  assert.equal((await a.ask('/save',{...b,id:tr})).status,200); assert.equal((await a.get(tr)).bidGroupId,group);
  const plan=await a.preview(tr); assert.equal(plan.count,0); assert.equal((await a.download(tr,plan.version)).status,400);
  assert.equal((await a.ask('/save',{...b,id:tr,bidGroupId:'',baseBidGroupId:group})).status,200); assert.equal((await a.get(tr)).bidGroupId,'');
});

test('그룹이 없는 확인된 키워드 ID, 직접 입력 그룹, 빈 입찰가와 미리보기 시점 확인',async t => {
  const a=f(t),scopes={pc:a.refs};
  const b={...base,creativeRawScopes:scopes,creativeSignature:Creative.resolveDevices(base.items,scopes,base.devices,{},base.creativeManual).signature};
  const saved=await a.ask('/save',b); assert.equal(saved.status,200,saved.json.error); const tr=saved.json.id;
  const no=await a.preview(tr); assert.equal(no.noGroup,1); assert.equal(no.count,1);
  const one=await a.download(tr,no.version,'pc'); assert.equal(one.status,200); assert.equal(decode(one.data.subarray(template.length)),`,${kid},${kw},\r\n`);
  assert.equal((await a.ask('/save',{...base,id:tr,bidGroupId:group})).status,200);
  assert.equal((await a.download(tr,no.version)).status,409);
  const p=await a.preview(tr); assert.equal(p.manual,1);
  const dl=await a.download(tr,p.version); assert.deepEqual(Buffer.from(dl.data.subarray(0,template.length)),template);
  assert.equal(decode(dl.data.subarray(template.length)),`${group},${kid},${kw},\r\n`);
  const txt=await a.download(tr,p.version,'','txt'); assert(txt.data.toString('utf8').endsWith(`${group}\t${kid}\t${kw}\t\r\n`));
  assert.equal((await a.ask('/bid-draft?id='+tr,{id:tr})).status,405);
  assert.equal((await a.ask('/bid-draft?id='+tr+'&dev=mo')).status,400);
});

test('저장 그룹은 실제 검증된 RAW 범위와 상태만, 그룹 ID는 검증된 값을 우선',async t => {
  const a=f(t),tr=await a.saveGroup();a.restart();
  const p=await a.preview(tr); assert.equal(p.count,2,JSON.stringify(p));assert.equal(p.noGroup,0);assert(p.skipped.some(r=>r.count===1));
  const dl=await a.download(tr,p.version);const rows=decode(dl.data.subarray(template.length));
  assert.equal(rows,`${group},${kid},${kw},\r\n${group},${id('nkw',2)},추가검증,\r\n`);
  assert(!rows.includes('1200')&&!rows.includes('다른그룹')&&!rows.includes('중지검증'));
});

test('기기 간 중복 ID, 충돌, 안전한 원문과 10,000행 분할을 검증하며 확정 CSV와 분리',() => {
  const c=(n,gid=group,word=kw)=>({id:id('nkw',n),gid,kw:word});
  const plan=planBidDraft([c(1),c(1),c(2),c(2,other),c(3,'','한글,원문'),c(4,'','=3'),c(5,'','문자😀')],other);
  assert.equal(plan.summary.count,2); assert(plan.summary.manualMismatch); assert.equal(plan.summary.noGroup,1);
  const csv=bidDraftFile(plan.rows,false); assert(decode(csv.subarray(template.length)).includes(`,${id('nkw',3)},"한글,원문",\r\n`));
  assert.throws(()=>BidRules.csvFiles(template,[{...c(1),bid:''}]));
  const big=planBidDraft(Array.from({length:10001},(_,i)=>c(i+10)), ''); assert.equal(big.summary.parts,2);
  assert.equal(decode(bidDraftFile(big.rows.slice(0,BID_DRAFT_LIMIT),false)).split('\r\n').length,10007);
  assert.equal(decode(bidDraftFile(big.rows.slice(BID_DRAFT_LIMIT),false)).split('\r\n').length,8);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import B from '../public/bid-rules.js';

const template = fs.readFileSync(new URL('../public/ko_edit_keyword_bid_template.csv', import.meta.url));
const gid = i => 'grp-a001-01-' + String(i).padStart(15, '0');
const id = i => 'nkw-a001-01-' + String(i).padStart(15, '0');
const raw = (i, kw, extra={}) => ({gid:gid(1),id:id(i),kw,bid:500,bidMode:'keyword',...extra});
const statuses = (targets, rows, bids) => B.review(B.match(targets,rows),bids).map(r=>r.status);
const decoder = new TextDecoder('euc-kr', {fatal:true});

test('TXT 입력은 줄 단위로 읽고 쉼표·하이픈을 키워드에서 임의 삭제하지 않는다', () => {
  const input = B.parseTargetText('\ufeff키워드\r\n운전자 보험\n\nK-보험,상담\r카드');
  assert.deepEqual(input.map(t=>[t.line,t.kw]), [[2,'운전자 보험'],[4,'K-보험,상담'],[5,'카드']]);
  const rows = [raw(1,'운전자보험'),raw(2,'k-보험,상담'),raw(3,'카드추천')];
  assert.deepEqual(B.match(input,rows).map(r=>r.status), ['matched','matched','missing']);
  assert.equal(B.match(B.parseTargetText('k보험,상담'),rows)[0].status,'missing');
  assert.throws(()=>B.parseTargetText('키워드\n\n'),/키워드가 있는/);
});

test('엑셀 머리글 순서와 선택 ID를 읽고 RAW 현재 입찰가는 새 값으로 복사하지 않는다', () => {
  const input=B.parseTargets([[],['광고그룹 ID','입찰가','변경 입찰가','키워드','키워드 ID'],[gid(1),690,820,'보험',id(1)],[gid(1),600,'','카드',id(2)]]);
  assert.deepEqual(input.map(r=>[r.gid,r.id,r.kw,r.bid]),[[gid(1),id(1),'보험','820'],[gid(1),id(2),'카드','']]);
  const maybeNumeric=B.parseTargets([['키워드'],[123]]);
  assert.equal(B.match(maybeNumeric,[raw(1,'123')])[0].status,'invalid');
  assert.throws(()=>B.parseTargets([['보험',450]]),/머리글/);
  assert.throws(()=>B.parseTargets([['등록 키워드','키워드'],['a','b']]),/여러 개/);
});

test('광고다운로드 RAW 원본은 필수 3개 열과 값이 있어야 하며 수정용 양식은 차단',()=>{
  const header=['캠페인','광고그룹','키워드 ID','기본입찰가','입찰가 유형','키워드','광고그룹 ID','키워드입찰가'];
  const body=[[null],['광고다운로드'],header,['캠페인','그룹',id(1),'1,200원','기본입찰가','검증키워드',gid(1),300],['캠페인','그룹',id(2),1200,'키워드입찰가','직접설정',gid(1),380]];
  const r=B.parseRaw(body);
  assert.deepEqual(r.map(v=>[v.line,v.kw,v.bid,v.bidMode]),[[4,'검증키워드',1200,'group'],[5,'직접설정',380,'keyword']]);
  const unconfirmed=B.parseRaw([header,['캠페인','그룹',id(2),1200,'불명','직접설정',gid(1),380]]);
  assert.equal(unconfirmed[0].bid,null);
  assert.throws(()=>B.parseRaw([[...header],['',null,id(2),null,null,'누락']]),/2행/);
  assert.throws(()=>B.parseRaw([['키워드','입찰가'],['다른파일',920]]),/원본/);
  assert.throws(()=>B.parseRaw([['[중요] 7행부터 입력값이 시스템에 반영됩니다.'],header,...body.slice(3)]),/수정용 양식이 아닌/);
});

test('네이버 키워드 목록: 제목 뒤 머리글 탐색, 요약 세 줄 제외, 키워드 ID와 실제 행 번호 보존',()=>{
  const sheet=[['내려받은 결과'],[],['키워드','입찰가','입찰가 유형','상태','노출수','키워드 ID'],
    ['전체 결과','','','',100,''],['삭제된 키워드 결과','','','',20,''],['키워드 2개 결과','','','',80,''],
    ['검증키워드',450,'기본','노출가능',100,id(1)],['전체 결과',200,'키워드','노출가능',12,id(2)]];
  const targets=B.readTargets(sheet), raw=B.inspectRaw(sheet);
  assert.equal(raw.needsGroup,true);
  assert.equal(targets.skippedSummary,3); assert.equal(raw.skippedSummary,3);
  assert.deepEqual(targets.rows.map(x=>[x.line,x.kw,x.id,x.bid]),[[7,'검증키워드',id(1),''],[8,'전체 결과',id(2),'']]);
  assert.deepEqual(raw.rows.map(x=>[x.line,x.gid,x.bid,x.bidMode]),[[7,'',450,'group'],[8,'',200,'keyword']]);
  const bound=B.bindRawGroup(raw,` ${gid(1)} `);
  assert.deepEqual(bound.map(x=>x.gid),[gid(1),gid(1)]);
  assert.equal(raw.rows[0].gid,''); // does not mutate parsed source
  const matched=B.match(targets.rows,bound);
  assert.deepEqual(matched.map(x=>x.status),['matched','matched']);
  const ready=B.review(matched,new Map([[0,'500']])).filter(r=>r.status==='ready');
  const csv=B.csvFiles(template,B.validateExport(targets.rows,bound,ready));
  assert.equal(decoder.decode(csv[0]).split('\r\n')[6],`${gid(1)},${id(1)},검증키워드,500`);
  assert.equal(B.match([{...targets.rows[0],gid:gid(2)}],bound)[0].status,'conflict');
  assert.throws(()=>B.bindRawGroup(raw,'nkw-fake-1'),/광고그룹 ID를 확인/);
  assert.throws(()=>B.parseRaw(sheet),/직접 입력/);
  assert.throws(()=>B.inspectRaw([...sheet,['키워드누락검증',500,'기본','노출가능',0,'']]),/RAW 9행의 키워드ID/);
  assert.deepEqual(B.parseTargetText('전체결과\n기존키워드').map(r=>r.kw),['전체결과','기존키워드']);
});

test('그룹 ID 직접 입력으로 기존 그룹 ID를 덮어쓰거나 잘못된 원본을 채우지 않는다',()=>{
  const head=['키워드','키워드ID','입찰가','광고그룹'];
  assert.throws(()=>B.inspectRaw([head,['보험',id(1),500,'그룹1'],['카드',id(2),510,'그룹2']]),/여러 캠페인 또는 광고그룹/);
  assert.throws(()=>B.inspectRaw([['키워드','키워드ID'],['보험',id(1)]]),/기존 입찰가 열/);
  const withId=[...head,'광고그룹 ID'];
  assert.throws(()=>B.inspectRaw([withId,['보험',id(1),500,'그룹1','']]),/광고그룹ID·키워드ID/);
  const original=B.inspectRaw([withId,['보험',id(1),500,'그룹1',gid(2)]]);
  assert.equal(original.needsGroup,false);
  assert.equal(original.rows[0].gid,gid(2));
  assert.throws(()=>B.bindRawGroup(original,gid(1)),/바꿀 수 없어요/);
});

test('그룹·키워드 ID 불일치, 여러 광고그룹, 중복 RAW ID, 입력 중복은 연결하지 않는다',()=>{
  const same=[raw(1,'보험'),raw(2,'보험',{gid:gid(2)})];
  assert.equal(B.match(B.parseTargetText('보험'),same)[0].status,'ambiguous');
  const t=B.parseTargets([['키워드','키워드ID','광고그룹ID'],['보험',id(2),gid(2)]]);
  assert.equal(B.match(t,same)[0].raw.id,id(2));
  assert.equal(B.match([{...t[0],gid:gid(1)}],same)[0].status,'conflict');
  assert.equal(B.match([{...t[0],kw:'자동차'}],same)[0].status,'conflict');
  assert.equal(B.match([{...t[0],id:id(3)}],same)[0].status,'conflict');
  assert.equal(B.match(t,[...same,{...same[1],kw:'다른키워드'}])[0].status,'ambiguous');
  assert.deepEqual(B.match([t[0],{...t[0],kw:'보 험',line:3}],same).map(r=>r.status),['duplicate','duplicate']);
  assert.equal(B.match(B.parseTargetText('보험😀'),[raw(1,'보험😀')])[0].status,'invalid');
  assert.equal(B.match(B.parseTargetText('=A1'),[raw(1,'=A1')])[0].status,'invalid');
});

test('새 입찰가 범위·단위·미입력·동액 검사, 그룹 기본 입찰가는 개별 입찰가와 분리',()=>{
  for(const v of ['', '0','69','75','100010','-100','100,000','500원','1e3','200.0']) assert.equal(B.parseBid(v),null,v);
  for(const v of ['70',90,820,'100000']) assert.equal(B.parseBid(v),Number(v));
  const targets=B.parseTargets([['키워드','변경입찰가'],['첫값',500],['둘값',510],['셋값',511],['넷값','']]);
  const dataset=targets.map((t,i)=>raw(i+1,t.kw,{bidMode:i===1?'group':'keyword'}));
  assert.deepEqual(statuses(targets,dataset), ['same','ready','badBid','noBid']);
  assert.deepEqual(statuses(targets,dataset,new Map([[1,''],[3,'700']])), ['same','noBid','badBid','ready']);
});

test('내보내기 직전: 같은 키워드의 새 ID, 원문·그룹·가격·입찰 방식 변경과 중복 감지',()=>{
  const source=[raw(1,'보험',{bidMode:'group'})];
  const targets=B.parseTargets([['키워드','변경입찰가'],['보험',530],['다른키워드',530]]);
  const reviewed=B.review(B.match(targets,source)).filter(r=>r.status==='ready');
  assert.equal(reviewed.length,1);
  assert.deepEqual(B.validateExport(targets,source,reviewed), [{gid:gid(1),id:id(1),kw:'보험',bid:530}]);
  for(const changed of [{id:id(2)},{gid:gid(2)},{kw:'보 험'},{bid:510},{bidMode:'keyword'}]) {
    assert.throws(()=>B.validateExport(targets,[{...source[0],...changed}],reviewed),/재검증/);
  }
  assert.throws(()=>B.validateExport(targets,[...source,raw(2,'보험')],reviewed),/재검증/);
  assert.throws(()=>B.validateExport(targets,[...source],reviewed.concat(reviewed)),/중복/);
  assert.throws(()=>B.validateExport(targets,source,[{...reviewed[0],newBid:533}]),/확인/);
  assert.throws(()=>B.validateExport(targets,source,[]),/대상/);
});

test('첨부 CP949 원본 538바이트·CRLF 그대로, 7행부터 정확한 값과 따옴표, 10,000행마다 분할',()=>{
  assert.equal(crypto.createHash('sha256').update(template).digest('hex'),'a47c69d9f022dd0bc1cc3e5f3f9214c4811c019167a9f5f381a0b140c038b20d');
  const input=Array.from({length:10001},(_,i)=>({gid:gid(1),id:id(i+1),kw:i?'보험':'큰따옴표",쉼표',bid:830}));
  const files=B.csvFiles(template,input);
  assert.equal(files.length,2);
  for(const f of files) assert.deepEqual(Buffer.from(f.subarray(0,template.length)), template);
  const lines=files.map(f=>decoder.decode(f).split('\r\n'));
  assert.equal(lines[0][6],`${gid(1)},${id(1)},"큰따옴표"",쉼표",830`);
  assert.equal(lines[0].length,10007);
  assert.equal(lines[1].length,8);
  assert.equal(lines[1][6],`${gid(1)},${id(10001)},보험,830`);
  assert.throws(()=>B.csvFiles(template,[input[0],input[0]]),/다시 확인/);
  assert.throws(()=>B.csvFiles(template,[{...input[0],bid:833}]),/다시 확인/);
  assert.throws(()=>B.csvFiles(template,[{...input[0],kw:'검증😀'}]),/CP949/);
  assert.throws(()=>B.csvFiles(Buffer.from('다른 양식'),[input[0]]),/원본 양식/);
});

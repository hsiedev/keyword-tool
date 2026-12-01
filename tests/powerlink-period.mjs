import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createPowerlink, buildXlsx, buildReportColumns } from '../powerlink-core.mjs';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pl-period-'));
try {
  const mk = id => ({ id, name: id, urls: ['https://example.test/'], createdAt: Date.now(), devices: ['pc'], status: 'done', nPc: 3, rows: [{ kw: '테스트 키워드', key: '테스트키워드', done: true, res: { pc: { avg: id.endsWith('a') ? 2 : 4, n: 4, seen: 4 } } }] });
  const a = mk('pl123456789a'), b = mk('pl123456789b');
  for (const j of [a,b]) { const d = path.join(tmp,'powerlink',j.id); fs.mkdirSync(d,{recursive:true}); fs.writeFileSync(path.join(d,'job.json'), JSON.stringify(j)); }
  const service = createPowerlink({ dataDir: tmp });
  const call = async (url, body) => {
    let ans; const res = { writeHead(s){ this.status=s; }, end(v){ ans={s:this.status,v}; } };
    await service.handle({ method: body ? 'POST' : 'GET' }, res, new URL(url,'http://localhost'), async()=>body, (_,s,v)=> { ans={s,v}; });
    return ans;
  };
  const raw = (imp, clk) => [{ name:'실제.xlsx', sheets:[{name:'성과',rows:[['키워드','노출수','클릭수','임의 열'],['테스트 키워드',imp,clk,'  원본 공백  '],['중복',3,1],['중복',6,2]]},{name:'미사용 원본',rows:[['모든 탭 유지'],[],['0021']]}] }];
  const sa = raw(100,10), sb = raw(100,4);
  const original = buildXlsx(sa[0].sheets); sa[0].original = original.toString('base64');
  const p = (day,end) => ({start:'2026-10-'+day,end:'2026-10-'+end});
  assert.equal((await call('/api/pl/report',{id:a.id,period:p('01','02'),reports:sa})).s,200);
  assert.equal((await call('/api/pl/report',{id:b.id,period:p('03','06'),reports:sb})).s,200);
  const cols = await call('/api/pl/report-columns?id='+a.id);
  assert.equal(cols.s,200);
  // 붙여넣은 엑셀의 열 순서 그대로 (2026-11-27부터)
  assert.deepEqual(cols.v.columns.map(x=>x.id), ['raw:노출수','raw:클릭수','raw:임의열']);
  assert.deepEqual(cols.v.rows, [['테스트키워드', { 0:100, 1:10, 2:'  원본 공백  ' }]]);
  assert.deepEqual(buildReportColumns([],a.rows),{columns:[],rows:[]});
  const ambig = [{name:'x',sheets:[{name:'s',rows:[['키워드','금액','금액'],['테스트 키워드',0,2],['테스트 키워드','',3]]}]}];
  assert.deepEqual(buildReportColumns(ambig,a.rows).rows, [['테스트키워드',{0:null}]]);
  assert.equal((await call('/api/pl/report-columns?id=pl00000000000')).s,404);
  const ambiguousKey = [{sheets:[{rows:[['키워드','등록 키워드','금액'],['테스트 키워드','다른 키워드',99]]}]}];
  assert.deepEqual(buildReportColumns(ambiguousKey,a.rows),{columns:[],rows:[]});
  const named = [{sheets:[{rows:[['키워드','전환(직접)','전환-직접'],['테스트 키워드',0,2],['테스트 키워드','','']]}]}];
  const distinct = buildReportColumns(named,a.rows);
  assert.deepEqual(Object.fromEntries(distinct.columns.map((x,i)=>[x.label,distinct.rows[0][1][i]])),{'전환(직접)':0,'전환-직접':2});
  const {s,v:c} = await call('/api/pl/compare',{a:a.id,b:b.id});
  assert.equal(s,200); assert.equal(c.summary.matched,1); assert.equal(c.summary.duplicates,1); assert.equal(c.summary.ca,5); assert.equal(c.summary.cb,1);
  assert.equal(c.rank[0].down,1); assert.match(c.notes.join(' '),/노출량 변화.*CTR 변화/);
  assert.equal((await call('/api/pl/compare',{a:b.id,b:a.id})).s,400);
  assert.deepEqual((await call('/api/pl/report-file?id='+a.id+'&i=0')).v,original);
  const x = (await call('/api/pl/xlsx?id='+a.id)).v;
  const unzip = x => { const xml = {}; for(let i=0;x.readUInt32LE(i)===0x04034b50;) { const len=x.readUInt16LE(i+26), extra=x.readUInt16LE(i+28), n=x.readUInt32LE(i+18), begin=i+30+len+extra; xml[x.toString('utf8',i+30,i+30+len)]=zlib.inflateRawSync(x.subarray(begin,begin+n)).toString(); i=begin+n; } return xml; };
  const xml = unzip(x);
  assert.match(xml['xl/workbook.xml'],/원본 목록.*실적 키워드.*원본 1.*원본 2/);
  assert.match(xml['xl/worksheets/sheet4.xml'],/  원본 공백  /);
  assert.match(xml['xl/worksheets/sheet5.xml'],/모든 탭 유지.*0021/);
  assert.equal((await call('/api/pl/jobs')).v.jobs.find(x=>x.id===a.id).period.days,2);
  const head = ['키워드','총비용','평균 CPC','입찰가 유형','입찰가','클릭률(%)','평균노출순위','광고 연관지수','클릭 기대지수','노출수','클릭수','키워드 ID','등록시각','수정시각','상태','즐겨찾기','PC통검평균노출순위','모바일통검평균노출순위'];
  const fixture = [['붙여넣은 보고서'], head, ['키워드 2개 결과'], ['테스트 키워드', 30, '', '', 10, '', '', '', '', 100, 10, '00123'], ['미선택'], [], ['테스트 키워드']];
  assert.equal((await call('/api/pl/report',{id:a.id,period:p('01','02'),reports:[{name:'붙여넣은 표',sheets:[{name:'붙여넣은 표',rows:fixture}]}]})).s,200);
  const joined = unzip((await call('/api/pl/xlsx?id='+a.id)).v)['xl/worksheets/sheet1.xml'];
  assert.match(joined, /r="R2"[^>]*><is><t[^>]*>모바일통검평균노출순위/);
  assert.match(joined, /r="S2"[^>]*><is><t[^>]*>파워링크 PC 실측 평균순위/);
  assert.match(joined, /r="J4"[^>]*><v>100<\/v>.*r="K4"[^>]*><v>10<\/v>.*r="L4"[^>]*><is><t[^>]*>00123/);
  assert.match(joined, /r="S4"[^>]*><v>2<\/v>/);
  assert.match(joined, /r="S7"[^>]*><v>2<\/v>/);
  assert.match(joined, /r="Z5"[^>]*><is><t[^>]*>분석 대상 아님/);
  assert.doesNotMatch(joined, /r="S3"|r="S6"/);
  const reorder = [10,11,4,17,0,9,14,1,2,3,5,6,7,8,12,13,15,16];
  const shuffled = fixture.map((row, i) => i === 0 || !row.length ? row : reorder.map(k => row[k] ?? ''));
  shuffled[1][4] = '​등록 키워드'; shuffled[1][0] = '클릭 수 (건)'; shuffled[1][5] = '노출 수 (회)';
  assert.equal((await call('/api/pl/report',{id:a.id,period:p('01','02'),reports:[{name:'붙여넣은 표',sheets:[{name:'순서변경',rows:shuffled}]}]})).s,200);
  const shuffledCompare = await call('/api/pl/compare',{a:a.id,b:b.id});
  // 중복 실적을 임의 합산하지 않지만, 해당 머리글과 수치 자체는 찾아낸다.
  assert.equal(shuffledCompare.v.summary.tablesA,1);
  const shuffledXml = unzip((await call('/api/pl/xlsx?id='+a.id)).v)['xl/worksheets/sheet1.xml'];
  assert.match(shuffledXml, /r="A4"[^>]*><v>10<\/v>.*r="B4"[^>]*><is><t[^>]*>00123/);
  assert.match(shuffledXml, /r="E4"[^>]*><is><t[^>]*>테스트 키워드.*r="F4"[^>]*><v>100<\/v>.*r="S4"[^>]*><v>2<\/v>/);
  const excludedSheets = [
    {name:'노출수 중복',rows:[['키워드','노출수','노출수','클릭수'],['테스트 키워드',900,901,90]]},
    {name:'클릭수 별칭 중복',rows:[['Keyword','IMPRESSIONS','클릭 수 (건)','Clicks'],['제외할 클릭수',800,80,81]]},
    {name:'키워드 별칭 중복',rows:[['키워드','등록 키워드','노출수','클릭수'],['제외할 키워드','다른 키워드',700,70]]},
  ];
  const excludedOriginal = buildXlsx(excludedSheets);
  const excludedReport = {name:'중복 머리글.xlsx',sheets:excludedSheets,original:excludedOriginal.toString('base64')};
  assert.equal((await call('/api/pl/report',{id:a.id,period:p('01','02'),reports:[excludedReport]})).s,200);
  const onlyAmbiguous = await call('/api/pl/compare',{a:a.id,b:b.id});
  assert.equal(onlyAmbiguous.s,200);
  assert.equal(onlyAmbiguous.v.summary.tablesA,0);
  assert.equal(onlyAmbiguous.v.summary.matched,0);
  assert.equal(onlyAmbiguous.v.rank[0].down,1);
  assert.deepEqual(onlyAmbiguous.v.rows.find(r=>r.kw==='테스트 키워드').ai,null);
  assert.ok(!onlyAmbiguous.v.rows.some(r=>r.kw.startsWith('제외할')));
  assert.match(onlyAmbiguous.v.notes.join(' '),/머리글.*기준 3개.*비교 0개.*키워드.*노출수.*클릭수/);
  assert.deepEqual((await call('/api/pl/report-file?id='+a.id+'&i=0')).v,excludedOriginal);
  const excludedColumns = await call('/api/pl/report-columns?id='+a.id);
  assert.deepEqual(excludedColumns.v.rows,[['테스트키워드',{0:null,1:90}]]);
  const excludedXml = unzip((await call('/api/pl/xlsx?id='+a.id)).v)['xl/worksheets/sheet3.xml'];
  assert.match(excludedXml, /r="B2"[^>]*><v>900<\/v>.*r="C2"[^>]*><v>90<\/v>/);

  const mixed = {name:'혼합 보고서',sheets:[{name:'유효한 표와 모호한 표',rows:[
    ['Clicks','등록 키워드','노출 수 (회)','메모','메모'], ['12','테스트 키워드','1,200','A','B'],
    ['Keyword','Impressions','Clicks','전체 노출 횟수 (회)'], ['테스트 키워드',8000,80,9000],
    ['노출수','클릭수','KEYWORD'], [20,2,'다음 표 키워드'],
  ]},excludedSheets[2]]};
  assert.equal((await call('/api/pl/report',{id:a.id,period:p('01','02'),reports:[mixed]})).s,200);
  assert.equal((await call('/api/pl/report',{id:b.id,period:p('03','06'),reports:[...sb,{name:'별도 보고서',sheets:[excludedSheets[1]]}]})).s,200);
  const mixedCompare = await call('/api/pl/compare',{a:a.id,b:b.id});
  assert.equal(mixedCompare.s,200);
  const {summary,rows,notes} = mixedCompare.v;
  assert.deepEqual([summary.tablesA,summary.tablesB,summary.matched,summary.ai,summary.ac,summary.bi,summary.bc],[1,1,1,1200,12,100,4]);
  assert.equal(rows.find(r=>r.kw==='테스트 키워드').duplicate,false);
  assert.equal(rows.find(r=>r.kw==='다음 표 키워드').ai,20);
  assert.ok(!rows.some(r=>r.kw.startsWith('제외할')));
  assert.match(notes.join(' '),/머리글.*기준 2개.*비교 1개/);
  console.log('파워링크 테스트 통과: 기간·실적·순위·중복 행·모호한 머리글·원본 파일·결과 엑셀');
} finally { fs.rmSync(tmp,{recursive:true,force:true}); }

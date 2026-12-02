import assert from 'node:assert/strict';
import R from '../public/search-review-rules.js';
const t=[['검색어','검색 유형','기기','캠페인','캠페인 ID','광고그룹','일자','노출','클릭','총비용','신청하기'],
['승격 키워드','확장','모바일','캠페인','cmp-1','A','2026-11-01',400,23,'8,000원',2],
['승격 키워드','확장','모바일','캠페인','cmp-1','A','20261102',350,26,8000,2],
['제외검토','확장','PC','캠페인','cmp-1','A','2026-11-02',900,60,26000,0],
['일치보호','일치','PC','캠페인','cmp-1','A','2026-11-02',900,62,30000,0],
['빈칸','확장','모바일','캠페인','cmp-1','A','2026-11-02',900,62,30000,''],
['같은검색어','확장','모바일','캠페인','cmp-1','A','2026-11-02',900,62,30000,0],
['같은검색어','일치','PC','캠페인','cmp-1','A','2026-11-02',500,40,8000,3],
['총합계','','','','','','',9000,200,200000,10]];
const opts={target:6500,minClicks:20,minConv:3,confirmed:true};
const source=R.parse(t), rows=R.rollup(source), decided=rows.map(r=>R.decide(r,opts));
assert.equal(source.invalidDays,0);assert.equal(source.skipped,1);assert.equal(source.rows.length,7);assert.equal(rows.length,6);
assert.equal(rows[0].term,'승격키워드');assert.equal(rows[0].measure.conv,4);assert.equal(decided[0].cpa,4000);
assert.deepEqual(decided.map(x=>x.status),['add','exclude','keep','sample','keep','keep']);assert.equal(decided[1].cpa,null);
assert.equal(R.decide(rows[0],{...opts,confirmed:false}).status,'sample');assert.equal(R.decide(rows[0],{...opts,beforeChange:true}).status,'sample');
const missing=R.parse([t[0],t[1],[...t[2].slice(0,-1),'-']]);const m=R.rollup(missing)[0];assert.equal(m.measure.conv,null);assert.equal(R.decide(m,opts).status,'sample');
const dup=R.parse([t[0],t[1],t[1],t[2]]);assert.equal(dup.duplicates,1);assert.equal(R.decide(R.rollup(dup)[0],opts).status,'sample');
assert.equal(R.parse([['키워드','클릭','비용','전환'],['등록키워드',10,1000,1]]),null);
assert.throws(()=>R.parse([['검색어','클릭','총비용 (VAT포함)','총비용 (VAT별도)'],['이중비용',30,1200,1000]]),/열이 여러/);
assert.equal(R.parse([['Search Keyword','Click','Sales Amt','PC Mobile Type','Search Keyword Type'],['보고서검증',10,1000,'M','1']]).rows[0].device,'모바일');
assert.equal(R.number('12,34'),null);assert.equal(R.number('-'),null);assert.equal(R.number(0),0);assert.equal(R.guardExport('  =1+2'),"'  =1+2");
console.log('검색어 검토: 한국·영문 열, 일별 합산, 미집계/0 분리, 중복·전환 보호, 내보내기 보호 통과');

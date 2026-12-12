import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import Brief from '../public/ai-brief.js';
import { DEFAULT_SETTINGS } from '../settings-defaults.mjs';

// Run the real AI review, table, and export logic without a browser or external requests.
const read = name => readFileSync(new URL('../public/' + name, import.meta.url), 'utf8');
const elements = new Map();
const $ = key => {
  if (!elements.has(key)) elements.set(key, {
    value:'', textContent:'', innerHTML:'', dataset:{}, classList:{add(){},remove(){},toggle(){}},
    closest(){ return this; }, replaceChildren(){}, click(){}, setAttribute(){},
  });
  return elements.get(key);
};
const requests = [];
let sheet;
const context = vm.createContext({
  AiBrief:Brief, addEventListener(){}, RULES:() => DEFAULT_SETTINGS.rules, SETTINGS:DEFAULT_SETTINGS,
  AbortController, Event, Option:class {}, $,
  AiTableView: { snapshot(){}, paint(t,m){ t.innerHTML=m.header+'<tbody>'+m.rows.map(r=>r.html).join('')+'</tbody>'; } },
  $$:() => [], fmt:n => Number(n).toLocaleString('ko-KR'),
  esc:s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]),
  document:{addEventListener(){},createElement:() => ({click(){}})},
  localStorage:{getItem:() => '0'},
  URL:{createObjectURL:() => 'blob:fixture'},
  XlsxLite:{writeXlsx:([s]) => { sheet = s; }},
  mockVerify:async (url, body) => {
    assert.equal(url,'/api/ai/verify-stream');
    requests.push(JSON.parse(JSON.stringify(body)));
    return { model:'fixture', results:body.keywords.map(({keyword}) => ({keyword,pass:keyword !== '고검색량비관련',reason:'fixture reason'})) };
  },
});
context.window = context;
// index.html처럼 공용 키·목록 정리·저장 병합 모듈을 먼저 로드 (2026-12-11 재설계 Phase 0)
for (const f of ['kw-key.js', 'naver-export.js', 'session-merge.js']) vm.runInContext(read(f), context);
vm.runInContext(read('vol.js'), context);
vm.runInContext(read('review.js'), context);
vm.runInContext(read('ai-search-trend.js'), context);
const ui = read('ai.js');
assert(ui.includes('  mount();'));
vm.runInContext(ui.replace('  mount();', [
  '  window.fixture = {AI, newDraft, verify, draw, viewRows, exportXlsx};',
  '  streamPost = window.mockVerify;',
  '  drawFb = drawRejected = save = () => {};',
].join('\n')), context);
const {AI, newDraft, verify, draw, viewRows, exportXlsx} = context.fixture;
assert.equal(newDraft().form.minVol,30);
const historical = {pass:false,reason:'이전 검색량 판정',ai:true,vol:0,minVol:99,at:1};
const persona = (keyword, vol, rest={}) => ({keyword,vol,status:'신규',tail:'long',discovery:'candidate',...rest});
const measuredZero = persona('실측영', {pc:0,mo:0,total:0}, {checks:[historical]});
const ranged = persona('소량표기', {pc:null,mo:0,total:null,pcLow:true});
const missing = persona('검색량없음', {notFound:true});
const partial = persona('일부누락', {pc:20,mo:null,total:null});
const notFetched = persona('미조회후보', null);
const lowButCertain = persona('경계충족', {pc:null,mo:30,total:null,pcLow:true});
const irrelevant = persona('고검색량비관련', {pc:30,mo:30,total:60});
const hold = persona('검토보류', null, {discovery:'hold'});
const direct = {keyword:'직접검색량미달',status:'신규',vol:{pc:0,mo:0,total:0}};
const manual = {keyword:'이전직접판정',status:'신규',decision:{pass:true,reason:'직접 적합',at:1}};
const directLegacy = {keyword:'이전조건판정',status:'신규',checks:[historical]};
AI.cur = {name:'격리 검증',form:{minVol:30},items:[measuredZero,ranged,missing,partial,notFetched,lowButCertain,irrelevant,hold,direct,manual,directLegacy]};
AI.guide = {read:() => Brief.blank()};
AI.briefMode = 'guided';
AI.hasAd = false;
$('#aiMinVol').value = '30';
$('#aiLenMin').value = '2';
$('#aiLenMax').value = '30';
const names = () => Array.from(viewRows(), it => it.keyword);
const checkVolume = (value, expected) => {
  AI.volumeFilter = value;
  assert.deepEqual(names(), expected);
  AI.volumeFilter = '';
};
assert.equal(names().length,11);
checkVolume('below',['실측영','소량표기']);
checkVolume('met',['경계충족','고검색량비관련']);
checkVolume('missing',['검색량없음','일부누락','미조회후보','검토보류']);
$('#aiMinVol').value = '5';
checkVolume('uncertain',['소량표기']);
checkVolume('below',['실측영']);
$('#aiMinVol').value = '0';
checkVolume('checked',['실측영','소량표기','경계충족','고검색량비관련']);
assert.equal(names().length,11);
$('#aiMinVol').value = '30';
draw();
assert.match($('#aiVHelp').textContent,/AI는 브리프 관련성만 판단/);
assert.match($('#aiPersonaCount').textContent,/월 30회 기준: 충족 2 · 미달 2 · 충족 여부 미확인 0 · 검색량 미확인 4/);
const oldHistory = JSON.stringify(historical);
const previousManual = JSON.stringify(manual);
const P = {stage(){},setBase(){},event(){}};
const tally = await verify({items:AI.items.filter(it => ![manual,directLegacy].includes(it)),P,stop:$('#aiVStop')});
assert.equal(requests.length,2);
const [guidedReq,directReq] = requests;
assert.equal(guidedReq.minVol,0);
assert.equal(guidedReq.keywords.length,7);
assert(guidedReq.keywords.every(k => Object.keys(k).length === 1));
assert.equal(directReq.minVol,30);
assert.deepEqual(directReq.keywords.map(k => [k.keyword,k.volume]),[['직접검색량미달',0]]);
assert.equal(tally.brief.pass,6);
assert.equal(tally.brief.fail,1);
assert.equal(tally.direct.fail,1);
assert.equal(JSON.stringify(historical),oldHistory);
assert.equal(JSON.stringify(manual),previousManual);
assert.equal(measuredZero.checks.at(-1).scope,'brief');
assert.equal(measuredZero.checks.at(-1).pass,true);
assert.equal(missing.checks[0].pass,true);
assert.equal(irrelevant.checks[0].pass,false);
assert.equal(direct.checks[0].scope,undefined);
assert.match(direct.checks[0].reason,/검색량 부족/);
assert.equal(hold.checks,undefined);
assert.equal(names().length,11);
assert.match($('#aiVMsg').innerHTML,/브리프 관련성: 관련 6 · 낮음 1.*조건 재검증: 적합 0 · 부적합 1/);
const table = $('#aiTbl').innerHTML;
assert.match(table,/브리프 관련성 \/ 조건 검증/);
const row = name => table.split('</tr>').find(html => html.includes('data-go="' + name + '"'));
assert.match(row('실측영'),/관련 있음[\s\S]*기존 조건 검증: 부적합[\s\S]*<b>0<\/b>[\s\S]*기준 미달/);
assert.match(row('소량표기'),/&lt;10[\s\S]*기준 미달/);
assert.match(row('검색량없음'),/일치값 없음/);
assert.match(row('고검색량비관련'),/관련성 낮음[\s\S]*기준 충족/);
exportXlsx();
const exported = Object.fromEntries(sheet.rows.slice(1).map(row => [row[0], Object.fromEntries(row.map((v,i) => [sheet.rows[0][i],v]))]));
assert.equal(exported.실측영['월간 검색량'],0);
assert.equal(exported.실측영['브리프 관련성 (AI)'],'관련 있음');
assert.equal(exported.실측영['조건 검증'],'부적합');
assert.equal(exported.실측영['마지막 판정 사유'],'이전 검색량 판정');
assert.equal(exported.소량표기['월간 검색량'],'<10');
assert.equal(exported.검색량없음['월간 검색량'],'');
assert.equal(exported.일부누락['월간 검색량'],'');
assert.equal(exported.검색량없음['검색량 상태'],'일치값 없음');
assert.equal(exported.일부누락['검색량 조회 상태'],'일부 미확인');
assert.equal(exported.검색량없음['월간 검색량 검토 기준'],30);
assert.equal(exported.직접검색량미달['조건 검증'],'부적합');
assert.equal(exported.직접검색량미달['브리프 관련성 (AI)'],'');
AI.items = [direct,manual,directLegacy];
AI.briefMode = 'direct';
draw();
assert.equal($('#aiVerify').textContent,'조건 재검증 (AI)');
assert.match($('#aiTbl').innerHTML,/적합 \(직접\)/);
exportXlsx();
assert(!sheet.rows[0].includes('브리프 관련성 (AI)'));
console.log('AI 검토 라벨 통과: 관련성·검색량 분리, 임계값/0/<10/미확인, 후보 유지, 기존 직접 판정과 엑셀 호환');

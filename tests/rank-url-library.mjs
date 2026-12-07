import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import R from '../public/pl-creative-rules.js';

const code = name => fs.readFileSync(new URL(`../public/${name}`,import.meta.url),'utf8');
const window = {};
vm.runInNewContext(code('urlbook.js'),{window,URL,document:{body:{},querySelectorAll:()=>[],addEventListener(){}},MutationObserver:class{observe(){}},addEventListener(){}});
const {collectRecentUrls,appendUrls} = window.UrlBook;

test('최근 URL은 파워링크 분석·추적 순서, 주소 원문 및 중복 제거',()=>{
  const a='https://example.com/Promo?utm_content=X,Y', b='https://example.com/promo?utm_content=x,y';
  const recent=collectRecentUrls([{urls:[a,b],updatedAt:200},{urls:['https://old.example/q'],createdAt:1}], [{urls:[a,'https://m.example/'],at:300}], 'https://last.example/');
  assert.deepEqual([...recent],[a,'https://m.example/',b,'https://old.example/q','https://last.example/']);
  assert.equal(collectRecentUrls([{urls:Array.from({length:15},(_,i)=>`https://example.com/page/${i}`),createdAt:1}],[]).length,8);
  assert.deepEqual([...collectRecentUrls([{urls:['not an address','javascript:test','ftp://example.com/']}],[])],[]);
});

test('URL 추가는 기존 줄을 지우지 않고 쉼표·대소문자·조회 파라미터를 유지',()=>{
  const base='https://example.com/Promo?utm_content=X,Y', next='https://example.com/promo?utm_content=x,y';
  const original=`  ${base}\r\nhttps://already.example/\r\n`;
  const v=appendUrls(original,[base,next,next]);
  assert.equal(v.value,`  ${base}\r\nhttps://already.example/\n${next}`);
  assert.equal(v.added,1);
  assert.equal(appendUrls(original,[base]).value,original);
  assert.throws(()=>appendUrls(original,['https://user:password@example.invalid/']),/사용할 수 없는 URL/);
  assert.throws(()=>appendUrls(Array.from({length:20},(_,i)=>`https://already.example/${i}`).join('\n'),[next]),/20개/);
});

test('추적 폼은 URL 모음만 연결하고 분석 작업 단위 가져오기를 사용하지 않는다',()=>{
  const script=code('pl-track.js');
  assert.match(script,/mountTracker\(\$\('#pfUrlLibrary'/);
  assert.doesNotMatch(script,/pfJob|파워링크 분석 내역에서 URL·기기·키워드/);
});

test('새 추적만 소재 ID로 시작하고 기존 추적의 저장 기준을 그대로 연다',()=>{
  const script=code('pl-track.js');
  assert.match(script,/matchMode: t\.matchMode \|\| 'url'/);
  assert.match(script,/id: '', matchMode:'creative'/);
  assert.match(script,/initialMode:session\.matchMode,existing:session\.creativeExisting,urlFields:\$\('#pfUrlFields'/);
});

test('기준을 바꾸면 그 기준의 입력만 표시하고 저장 기준도 일치한다',()=>{
  const w={PlCreativeRules:R};
  vm.runInNewContext(code('pl-creative-ui.js'),{window:w,Option:class{constructor(label,value){this.label=label;this.value=value;}}});
  const nodes=new Map();
  const node=s=>{if(!nodes.has(s))nodes.set(s,{value:'',dataset:{},replaceChildren(){},setAttribute(){},removeAttribute(){}});return nodes.get(s);};
  const block=new Set();
  const mount=initialMode=>w.PlCreativeUI.mount({classList:{add(){}},isConnected:true,querySelector:node,querySelectorAll:()=>[]},{initialMode,getItems:()=>[{kw:'검증키워드'}],urlFields:{classList:{toggle:(c,on)=>on?block.add(c):block.delete(c)}}});
  const ui=mount();
  const select=node('#pfCreativeMode'), raw=node('[data-panel]');
  assert.equal(ui.mode(),'creative'); assert.equal(raw.hidden,false); assert.equal(block.has('hidden'),true);
  assert.throws(()=>ui.saveFields(),/검증된 소재 ID가 없는 키워드/);
  select.value='url'; select.onchange();
  assert.equal(raw.hidden,true); assert.equal(block.has('hidden'),false); assert.equal(ui.saveFields().matchMode,'url');
  select.value='creative'; select.onchange();
  assert.equal(raw.hidden,false); assert.equal(block.has('hidden'),true);
  assert.equal(mount('url').mode(),'url'); assert.equal(block.has('hidden'),false);
});

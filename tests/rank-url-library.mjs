import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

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

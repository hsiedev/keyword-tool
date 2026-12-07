import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import BidMatch from '../public/bid-rules.js';

const js = fs.readFileSync(new URL('../public/bid.js',import.meta.url),'utf8');
const html = fs.readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
class Element {
  value = '';
  textContent = '';
  innerHTML = '';
  dataset = {};
  hidden = false;
  events = {};
  classList = {toggle:(token,force)=>{if(token==='hidden')this.hidden=force;}};
  setAttribute() {}
  add() {}
  after() {}
  replaceChildren() { this.innerHTML=''; }
  addEventListener(event,fn) { this.events[event]=fn; }
}
function mount() {
  const el = Object.fromEntries([...js.matchAll(/\bid="([a-zA-Z][\w-]*)"/g)].map(([,id])=>[id,new Element()]));
  el.main = new Element(); el.bmPageSize.value = '50';
  const sheets = [{name:'검증',rows:[['키워드ID','광고그룹ID','키워드','입찰가'],['nkw-test-1','grp-test-1','검증키워드','500']]}];
  const window = {BidMatch,XlsxLite:{readFile:async()=>sheets}};
  const document = {createElement:()=>new Element(),getElementById:id=>el[id]};
  vm.runInNewContext(js,{window,document,Blob,TextDecoder,Option:function(){},setTimeout,clearTimeout,fetch:()=>{throw Error('파일과 붙여넣기는 네트워크를 쓰지 않아야 해요.');}});
  const paste = v => { el.bmTargetText.value = v; el.bmTargetText.oninput(); };
  const raw = async () => {
    el.bmFileTab.onclick();
    el.bmRawFile.files=[{name:'검증.csv',size:1}];
    await el.bmRawFile.onchange({target:el.bmRawFile});
  };
  return {el,paste,raw};
}

test('붙여넣기와 TXT 파일은 같은 파서를 쓰고, 명시적으로 불러올 때만 검토가 바뀐다',async()=>{
  const {el,paste,raw}=mount();
  assert.equal(el.bmReadTargetText.disabled,true);
  paste('\ufeff키워드\r\n검증 키워드\r\n\n없는키워드');
  assert.equal(el.bmReadTargetText.disabled,false);
  assert.equal(el.bmTargetStatus.textContent,'');
  el.bmReadTargetText.onclick();
  assert.equal(el.bmReadTargetText.disabled,true);
  assert.match(el.bmTargetStatus.textContent,/붙여넣은 키워드 · 대상 2행/);
  await raw();
  assert.equal(el.bmMatch.disabled,false);
  await el.bmMatch.onclick();
  assert.match(el.bmMatchStatus.textContent,/1:1 일치 1행 · 확인 필요 1행/);
  const review=el.bmRows.innerHTML;
  assert.match(review,/검증키워드/);
  paste('키워드\n\n');
  el.bmReadTargetText.onclick();
  assert.match(el.bmTargetTextStatus.textContent,/키워드가 있는 행이 없어요/);
  assert.equal(el.bmRows.innerHTML,review);
  assert.match(el.bmTargetStatus.textContent,/대상 2행/);
  paste('검증키워드');
  assert.equal(el.bmRows.innerHTML,review);
  el.bmReadTargetText.onclick();
  assert.match(el.bmTargetStatus.textContent,/대상 1행/);
  assert.equal(el.bmRows.innerHTML,'');
  assert.equal(el.bmMatch.disabled,false);
});

test('먼저 시작한 TXT 업로드는 뒤에 성공한 붙여넣기를 덮어쓰지 않는다',async()=>{
  const {el,paste}=mount();
  let done;
  const bytes = new Promise(resolve=>{done=resolve;});
  el.bmTargetFile.files = [{name:'느린목록.txt',size:32,arrayBuffer:()=>bytes}];
  const pending = el.bmTargetFile.onchange({target:el.bmTargetFile});
  paste('새키워드\n다른키워드');
  el.bmReadTargetText.onclick();
  const before=el.bmTargetStatus.textContent;
  done(new TextEncoder().encode('느린목록').buffer);
  await pending;
  assert.equal(el.bmTargetStatus.textContent,before);
  assert.match(before,/붙여넣은 키워드 · 대상 2행/);
});

test('조정 화면은 이전 입찰가 트래킹 탭을 만들거나 이전 UI 스크립트를 가져오지 않는다',()=>{
  assert.doesNotMatch(js,/bidTrackTab|bidTrackPane|BidTracking/);
  assert.doesNotMatch(html,/src="(?:bid-track(?:-rules)?|bid-diagnosis)\.js"/);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import BidMatch from '../public/bid-rules.js';

const js = fs.readFileSync(new URL('../public/bid.js',import.meta.url),'utf8');
const html = fs.readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
const tableJs = fs.readFileSync(new URL('../public/xlsx-lite.js',import.meta.url),'utf8');
const bytes = s => new TextEncoder().encode(s).buffer;
const rawTxt = '광고그룹ID\t키워드ID\t키워드\t입찰가\r\ngrp-test-1\tnkw-test-1\t검증키워드\t400';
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
  closest() { return this; }
}
function mount(uiConfirm = async () => { throw Error('Unexpected replacement prompt'); }) {
  const el = Object.fromEntries([...js.matchAll(/\bid="([a-zA-Z][\w-]*)"/g)].map(([,id])=>[id,new Element()]));
  el.main = new Element(); el.bmPageSize.value = '50'; el['bmState-0'] = new Element();
  const window = {BidMatch,uiConfirm};
  const document = {createElement:()=>new Element(),getElementById:id=>el[id],addEventListener(){}};
  const globals = {window,document,Blob,TextDecoder,TextEncoder,AbortController,Option:function(){},setTimeout,clearTimeout,fetch:()=>{throw Error('파일과 붙여넣기는 네트워크를 쓰지 않아야 해요.');}};
  vm.runInNewContext(tableJs,globals);
  vm.runInNewContext(js,globals);
  const paste = v => { el.bmTargetText.value = v; el.bmTargetText.oninput(); };
  const pasteRaw = v => { el.bmRawText.value = v; el.bmRawText.oninput(); };
  const raw = async (name='검증.csv',text=rawTxt.replace(/\t/g,',')) => {
    el.bmFileTab.onclick();
    el.bmRawFile.files=[{name,size:text.length,arrayBuffer:async()=>bytes(text)}];
    await el.bmRawFile.onchange({target:el.bmRawFile});
  };
  return {el,paste,pasteRaw,raw};
}

test('붙여넣기와 TXT 파일은 같은 파서를 쓰고, 명시적으로 불러올 때만 검토가 바뀐다',async()=>{
  const {el,paste,raw}=mount();
  assert.equal(el.bmReadTargetText.disabled,true);
  paste('\ufeff키워드\r\n검증 키워드\r\n\n없는키워드');
  assert.equal(el.bmReadTargetText.disabled,false);
  assert.equal(el.bmTargetStatus.textContent,'');
  await el.bmReadTargetText.onclick();
  assert.equal(el.bmReadTargetText.disabled,true);
  assert.match(el.bmTargetStatus.textContent,/붙여넣은 키워드 · 대상 2행/);
  await raw();
  assert.equal(el.bmMatch.disabled,false);
  await el.bmMatch.onclick();
  assert.match(el.bmMatchStatus.textContent,/1:1 일치 1행 · 확인 필요 1행/);
  const review=el.bmRows.innerHTML;
  assert.match(review,/검증키워드/);
  paste('키워드\n\n');
  await el.bmReadTargetText.onclick();
  assert.match(el.bmTargetTextStatus.textContent,/키워드가 있는 행이 없어요/);
  assert.equal(el.bmRows.innerHTML,review);
  assert.match(el.bmTargetStatus.textContent,/대상 2행/);
  paste('검증키워드');
  assert.equal(el.bmRows.innerHTML,review);
  await el.bmReadTargetText.onclick();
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
  await el.bmReadTargetText.onclick();
  const before=el.bmTargetStatus.textContent;
  done(new TextEncoder().encode('느린목록').buffer);
  await pending;
  assert.equal(el.bmTargetStatus.textContent,before);
  assert.match(before,/붙여넣은 키워드 · 대상 2행/);
});

test('대상 표의 선택 열과 RAW TXT·CSV·TSV의 머리글을 읽어서 정확히 매칭한다',async()=>{
  for (const type of ['paste','txt','tsv','csv']) {
    const {el,paste,pasteRaw,raw}=mount();
    paste('키워드\t변경입찰가\t광고그룹ID\t키워드ID\n검증키워드\t530\tgrp-test-1\tnkw-test-1');
    await el.bmReadTargetText.onclick();
    if(type==='paste') {
      el.bmFileTab.onclick();
      pasteRaw('조회조건,요약\r\n'+rawTxt); // 첫 줄의 쉼표를 머리글 구분자로 착각하지 않는다.
      assert.equal(el.bmMatch.disabled,true);
      await el.bmReadRawText.onclick();
      assert.match(el.bmRawStatus.textContent,/붙여넣기 기준/);
    } else {
      await raw('광고 원본.'+type,type==='csv'?rawTxt.replace(/\t/g,','):rawTxt);
      assert.match(el.bmRawStatus.textContent,/1행 · 파일 기준/);
    }
    await el.bmMatch.onclick();
    assert.match(el.bmMatchStatus.textContent,/1:1 일치 1행/);
    assert.match(el.bmRows.innerHTML,/400원/);
    assert.match(el.bmRows.innerHTML,/value="530"/);
  }
});

test('잘못된 RAW 붙여넣기와 교체 취소는 검토·입찰가를 그대로 두고, 확인한 교체만 반영한다',async()=>{
  const decisions=[false,true], prompts=[];
  const {el,paste,pasteRaw,raw}=mount(async(msg,options)=>{prompts.push({msg,options});return decisions.shift();});
  paste('검증키워드'); await el.bmReadTargetText.onclick(); await raw(); await el.bmMatch.onclick();
  el.bmRows.events.input({target:{dataset:{index:'0'},value:'570',setAttribute(){}}});
  el.bmPageSize.onchange();
  const review=el.bmRows.innerHTML;
  assert.match(review,/value="570"/);
  pasteRaw('잘못된표\n머리글없음'); await el.bmReadRawText.onclick();
  assert.match(el.bmRawTextStatus.textContent,/열을 찾지 못했어요/);
  assert.equal(el.bmRows.innerHTML,review); assert.equal(prompts.length,0);
  pasteRaw(rawTxt.replace('400','460')); await el.bmReadRawText.onclick();
  assert.equal(el.bmRows.innerHTML,review); assert.equal(prompts.length,1); assert.equal(prompts[0].options.focusCancel,true);
  await el.bmReadRawText.onclick();
  assert.equal(prompts.length,2); assert.equal(el.bmRows.innerHTML,'');
  await el.bmMatch.onclick(); assert.match(el.bmRows.innerHTML,/460원/); assert.doesNotMatch(el.bmRows.innerHTML,/value="570"/);
});

test('광고그룹이 없는 RAW는 사용자 확인 뒤에만 적용되며 CSV에서도 그룹을 다시 알린다',async()=>{
  const prompts=[]; const {el,paste,pasteRaw,raw}=mount(async(msg,options)=>{prompts.push({msg,options});return false;});
  paste('키워드\t변경입찰가\n검증키워드\t530'); await el.bmReadTargetText.onclick();
  await raw('등록키워드.txt','보고서 제목\n키워드\t키워드 ID\t입찰가\t입찰가 유형\t노출수\n전체 결과\t\t\t\t30\n검증키워드\tnkw-test-1\t400\t키워드\t10');
  assert.match(el.bmRawGroupBasis.textContent,/키워드 1행 · 요약 1행 제외/);
  assert.equal(el.bmRawGroupBox.hidden,false); assert.equal(el.bmMatch.disabled,true);
  const fill = id => { el.bmManualGroup.value=id; el.bmManualGroup.oninput(); };
  const ack = () => { el.bmManualGroupAck.checked=true;el.bmManualGroupAck.onchange(); };
  fill('nkw-wrong-1'); assert.equal(el.bmApplyRawGroup.disabled,true); ack();
  await el.bmApplyRawGroup.onclick(); assert.match(el.bmRawGroupStatus.textContent,/grp-로 시작/);
  fill('grp-example-1'); assert.equal(el.bmApplyRawGroup.disabled,true); ack();
  await el.bmApplyRawGroup.onclick();
  assert.equal(el.bmRawGroupBox.hidden,true);
  assert.match(el.bmRawStatus.textContent,/1행 · 요약 1행 제외 · 직접 입력한 광고그룹 ID: grp-example-1/);
  await el.bmMatch.onclick();
  assert.match(el.bmRows.innerHTML,/grp-example-1/);assert.match(el.bmRows.innerHTML,/400원/);
  assert.match(el.bmExportBasis.textContent,/광고그룹 ID: grp-example-1 \(직접 입력\)/);
  await el.bmCsv.onclick();
  assert.match(prompts[0].msg,/CSV의 광고그룹 ID: grp-example-1 \(직접 입력\)/);
  assert.equal(prompts[0].options.focusCancel,true);
  assert.equal(el.bmExportStatus.textContent,'');
  pasteRaw('키워드\t키워드ID\t입찰가\n검증키워드\tnkw-test-1\t420');
  await el.bmReadRawText.onclick();assert.equal(el.bmCsv.disabled,true);assert.match(el.bmRows.innerHTML,/400원/);
  el.bmCancelRawGroup.onclick();assert.equal(el.bmCsv.disabled,false);assert.match(el.bmRows.innerHTML,/400원/);
  await raw('다른.txt','잘못된 파일');
  assert.match(el.bmRawFileStatus.textContent,/열을 찾지 못했어요/);assert.match(el.bmRows.innerHTML,/400원/);
  assert.match(el.bmRawStatus.textContent,/grp-example-1/);
});

test('조정 화면은 이전 입찰가 트래킹 탭을 만들거나 이전 UI 스크립트를 가져오지 않는다',()=>{
  assert.doesNotMatch(js,/bidTrackTab|bidTrackPane|BidTracking/);
  assert.doesNotMatch(html,/src="(?:bid-track(?:-rules)?|bid-diagnosis)\.js"/);
});

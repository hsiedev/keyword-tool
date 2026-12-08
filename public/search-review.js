(() => {
  const R=window.SearchReviewRules, $=id=>document.getElementById(id), esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const labels={add:'등록 후보',exclude:'제외 검토',keep:'유지',sample:'표본·근거 부족'}, PAGE=50;
  const num=v=>v==null?'미확인':v.toLocaleString('ko-KR',{maximumFractionDigits:2});
  const fields=['stTitle','stFrom','stTo','stTarget','stMinClicks','stMinConv','stConfirm'];
  let doc=null, files=[], rev=0, dirty=false, busy=false, meta=[], decisions=[], selected=new Set(), p=0, sorted=[], dbPromise;
  const v=document.createElement('main');v.id='termsView';v.className='ai-main sec hidden';v.setAttribute('aria-labelledby','stHeading');
  v.innerHTML='<header><h2 id="stHeading">검색어 검토함</h2><p>등록 키워드가 아닌, 실제로 광고와 연결된 검색어를 검토해요. 보고서는 이 브라우저에서 읽으며 광고 계정에는 아무것도 전송하지 않아요.</p><p class="muted"><a href="https://ads.naver.com/help/faq/1209" target="_blank" rel="noopener">네이버애즈 → 보고서 → 다차원 보고서 → 기본 → 검색어</a>에서 받은 파워링크 자료를 사용하세요. 전체 광고가 아닌 검색 지면 실적이에요.</p></header>'
    +'<div class="card st-card"><div class="st-tools"><label>저장한 검토 <select id="stHistory" class="hsel"><option value="">선택</option></select></label><button type="button" class="btn sm" id="stOpen">열기</button><button type="button" class="btn sm" id="stDelete">기록 삭제</button><button type="button" class="btn sm" id="stNew">+ 새 검토</button></div><div class="st-form" id="stInput"><label>작업 제목(선택)<input class="inp" id="stTitle" maxlength="60" placeholder="비우면 1202 11:49 형식으로 저장"></label><label class="fd-box" data-file-drop>파일 선택 또는 드롭 <input id="stFile" type="file" accept=".xlsx,.xlsm,.csv,.tsv"></label><label id="stSheetBox" class="hidden">시트 <select class="inp" id="stSheet"></select></label></div><details class="st-card"><summary>엑셀 표 붙여넣기</summary><label for="stPaste" class="muted">머리글부터 포함해 붙여넣으세요. 검색어·클릭·비용은 필수, 검색 유형·기기·전환 열은 권장해요.</label><textarea id="stPaste" class="inp" rows="3"></textarea><button id="stRead" type="button" class="btn sm">붙여넣기 읽기</button></details><p id="stInfo" role="status" class="muted"></p></div>'
    +'<div class="card st-card"><div class="st-form"><label>성과 시작일<input class="inp" id="stFrom" type="date"></label><label>성과 종료일<input class="inp" id="stTo" type="date"></label><label>목표 CPA (원)<input class="inp" id="stTarget" type="number" min="1" inputmode="numeric"></label><label>최소 클릭<input class="inp" id="stMinClicks" type="number" min="1" value="20"></label><label>최소 전환<input class="inp" id="stMinConv" type="number" min="1" value="3"></label></div><label class="st-check"><input type="checkbox" id="stConfirm"> 파일 기간·전환 기준이 맞고 전환 집계 지연까지 확인했어요.</label><div class="st-tools"><button type="button" class="btn pri" id="stRun">검토 기준 적용</button><button type="button" class="btn" id="stSave">이 브라우저에 저장</button><span id="stMessage" role="status" class="muted"></span></div></div>'
    +'<section class="card st-card hidden" id="stResults" aria-label="검색어 검토 결과"><div id="stChips" class="st-tools"></div><div class="st-tools"><label>검색 <input class="inp" id="stQuery" type="search" placeholder="검색어·캠페인·광고그룹"></label><label>기기 <select class="hsel" id="stDevice"><option value="">전체</option></select></label><label>정렬 <select class="hsel" id="stSort"><option value="cost">비용 높은 순</option><option value="conv">전환 많은 순</option><option value="cpa">CPA 낮은 순</option><option value="line">보고서 순서</option></select></label><label><input type="checkbox" id="stClean"> 표본·근거 부족 제외</label></div><p class="muted" id="stTotals" role="status"></p><div class="st-page-select"><label><input type="checkbox" id="stCompactPick"> 현재 페이지 검색어 모두 선택</label></div><div class="tbl-wrap st-table-wrap" role="region" tabindex="0" aria-label="검색어 결과 표"><table class="rel st-table" role="table" aria-label="검색어 검토 결과"><thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col"><input type="checkbox" id="stPagePick" aria-label="이 페이지 전체 선택"></th><th class="l" role="columnheader" scope="col">검색어 · 범위</th><th class="l" role="columnheader" scope="col">검색 유형 · 기기</th><th role="columnheader" scope="col">노출</th><th role="columnheader" scope="col">클릭</th><th role="columnheader" scope="col">비용(원)</th><th role="columnheader" scope="col">전환</th><th role="columnheader" scope="col">CPA(원)</th><th class="l" role="columnheader" scope="col">분류 · 근거</th></tr></thead><tbody id="stRows" role="rowgroup"></tbody></table></div><div class="st-tools"><button class="btn sm" type="button" id="stPrev">이전</button><span id="stPage"></span><button class="btn sm" type="button" id="stNext">다음</button></div><div class="st-tools"><button type="button" class="btn" id="stPickScope">현재 조건 전체 선택</button><button type="button" class="btn" id="stXlsx">선택 엑셀</button><button type="button" class="btn" id="stTxt">선택 TXT</button><button type="button" class="btn" id="stList">선택한 등록 후보를 저장 목록에 추가</button><span id="stSelection" role="status" class="muted"></span></div><small class="muted">내보내기는 현재 필터에 표시되는 선택 행만 담아요. 저장 목록은 이 도구 내부의 키워드 목록이며, 네이버에 등록하거나 제외하지 않아요.</small></section>';
  $('main').after(v);
  let filter='';
  function message(t){$('stMessage').textContent=t;}
  function controls(){ $('stOpen').disabled=busy||!$('stHistory').value; $('stDelete').disabled=busy||!$('stHistory').value; $('stNew').disabled=busy; $('stSave').disabled=busy||!doc; $('stRun').disabled=busy||!doc; }
  function connection(){
    if(!dbPromise)dbPromise=new Promise((res,rej)=>{const q=indexedDB.open('keyword-search-review',1);q.onupgradeneeded=()=>{q.result.createObjectStore('meta',{keyPath:'id'});q.result.createObjectStore('docs',{keyPath:'id'});};q.onsuccess=()=>{q.result.onversionchange=()=>{q.result.close();dbPromise=null;};res(q.result);};q.onerror=()=>rej(q.error);}).catch(e=>{dbPromise=null;throw e;});
    return dbPromise;
  }
  async function db(names,mode,work){const database=await connection();return new Promise((res,rej)=>{const tx=database.transaction(names,mode);let val,error;tx.oncomplete=()=>res(val);tx.onabort=()=>rej(error||tx.error||Error('저장이 중단됐어요.'));work(tx,x=>{val=x;},e=>{error=e;tx.abort();});});}
  async function historyList(prefer){
    try{meta=await db('meta','readonly',(tx,out)=>{const q=tx.objectStore('meta').getAll();q.onsuccess=()=>out(q.result);});const sel=$('stHistory'), pick=prefer||sel.value;sel.replaceChildren(new Option('선택',''),...meta.sort((a,b)=>b.at-a.at).map(x=>new Option(x.title,x.id)));if(meta.some(x=>x.id===pick))sel.value=pick;controls();}
    catch{message('브라우저에서 저장 내역을 열 수 없어요. 현재 검토는 파일로 내보낼 수 있어요.');}
  }
  function fresh(){ return {id:crypto.randomUUID(),version:0,created:Date.now(),name:'',options:[],data:null}; }
  async function save(){
    if(!doc||busy)return; busy=true;controls();const previous=doc, snap={...doc,options:readFields(),version:doc.version+1};
    snap.name=window.WorkTitle.resolve(snap.options[0],snap.created);
    try{await db(['docs','meta'],'readwrite',(tx,done,abort)=>{const m=tx.objectStore('meta'), req=m.get(snap.id);req.onsuccess=()=>{if((req.result?.version||0)!==snap.version-1)return abort(Error('다른 창에서 이 기록을 바꿨어요. 저장한 기록을 다시 열어 확인해 주세요.'));tx.objectStore('docs').put(snap);m.put({id:snap.id,version:snap.version,title:snap.name,at:Date.now()});};});if(doc===previous){doc=snap;dirty=readFields().some((x,i)=>x!==snap.options[i]);}await historyList(snap.id);message('이 브라우저에 저장했어요.');}
    catch(e){message(e.message||'이 브라우저에 저장하지 못했어요.');}finally{busy=false;controls();}
  }
  function readFields(){return fields.map(k=>k==='stConfirm'?$(k).checked:$(k).value);}
  const restoreFields=(a=[])=>fields.forEach((k,i)=>{if(k==='stConfirm')$(k).checked=!!a[i];else $(k).value=a[i]??(k==='stMinClicks'?'20':k==='stMinConv'?'3':'');});
  async function replaceOK(){return !dirty||await uiConfirm('현재 검토에 저장하지 않은 변경이 있어요. 바꾸시겠어요?',{danger:true,ok:'저장하지 않고 계속'});}
  function statusInfo(){
    if(!doc){$('stInfo').textContent='아직 불러온 보고서가 없어요.';return;}
    const a=doc.data;
    $('stInfo').textContent=[doc.file+' · '+doc.sheet,num(a.rows.length)+'행',a.dates.length?'데이터 날짜 '+a.dates[0]+' ~ '+a.dates.at(-1):'',a.labels.conv?'전환 열: '+a.labels.conv:'전환 열 없음 (미확인)',a.labels.cost?'비용 열: '+a.labels.cost:'',a.duplicates?'중복 '+num(a.duplicates)+'행 제외, 해당 검색어 근거 확인':'',a.invalidDays?'날짜를 읽지 못한 행 '+num(a.invalidDays)+'개':''].filter(Boolean).join(' · ');
  }
  function setDoc(d){doc=d;dirty=false;files=[];rev++;selected.clear();p=0;filter='';$('stQuery').value='';$('stFile').value='';$('stPaste').value='';$('stSheetBox').classList.add('hidden');restoreFields(d?.options);statusInfo();compute();controls();}
  $('stSave').onclick=save;
  $('stHistory').onchange=controls;
  $('stOpen').onclick=async()=>{if(busy||!$('stHistory').value||!await replaceOK())return;busy=true;controls();try{const id=$('stHistory').value,d=await db('docs','readonly',(tx,out)=>{const q=tx.objectStore('docs').get(id);q.onsuccess=()=>out(q.result);});if(!d)throw Error('저장한 검토가 없어요.');setDoc(d);message('저장한 검토를 열었어요.');}catch(e){message(e.message);}finally{busy=false;controls();}};
  $('stNew').onclick=async()=>{if(busy||!await replaceOK())return;setDoc(null);message('');$('stFile').focus();};
  async function del(id){
    const m=meta.find(x=>x.id===id);if(busy||!m||!await uiConfirm('‘'+m.title+'’ 검토 기록을 이 브라우저에서 삭제할까요? 원본 파일은 그대로예요.',{danger:true}))return;
    busy=true;controls();try{await db(['docs','meta'],'readwrite',(tx,out,abort)=>{const s=tx.objectStore('meta'),q=s.get(id);q.onsuccess=()=>{if(q.result?.version!==m.version)return abort(Error('다른 창에서 기록을 바꿨어요. 다시 확인해 주세요.'));s.delete(id);tx.objectStore('docs').delete(id);};});if(doc?.id===id){doc={...doc,id:crypto.randomUUID(),version:0};dirty=true;}await historyList();message('저장 기록을 지웠어요.');}catch(e){message(e.message);}finally{busy=false;controls();}
  }
  $('stDelete').onclick=()=>del($('stHistory').value);
  window.ContextActions?.register('#stHistory',el=>el.value?[{label:'이 저장 기록 삭제',run:()=>del(el.value)}]:[]);
  function useFile(i){
    const f=files[i];if(!f)return;
    const title=$('stTitle').value;doc={...fresh(),data:f.data,sheet:f.sheet,file:f.file};restoreFields([title,f.data.dates[0]||'',f.data.dates.at(-1)||'']);dirty=true;selected.clear();p=0;filter='';$('stQuery').value='';message('');statusInfo();compute();controls();
  }
  async function load(file,read){
    if(busy||!await replaceOK())return;
    busy=true;controls();const token=++rev;$('stInfo').textContent='파일을 읽고 있어요…';
    try{const sheets=await read();if(token!==rev)return;const found=[];let reason='';for(const {name,rows} of sheets){try{const data=R.parse(rows);if(data?.rows.length)found.push({file,sheet:name,data});}catch(e){reason=e.message;}}
      if(!found.length)throw Error(reason||'읽을 수 있는 검색어·클릭·비용 열과 데이터가 없어요. 등록 키워드 보고서가 아닌 검색어 보고서를 넣으세요.');files=found;
      const sel=$('stSheet');sel.replaceChildren(...files.map((x,i)=>new Option(x.sheet,i)));$('stSheetBox').classList.toggle('hidden',files.length<2);useFile(0);
    }catch(e){statusInfo();message(e.message+(doc?' 기존 검토는 그대로예요.':''));}finally{busy=false;controls();}
  }
  $('stFile').onchange=e=>{const f=e.target.files[0];e.target.value='';if(f)void load(f.name,()=>{if(f.size>25*1024*1024)throw Error('25MB 이하 파일로 나눠 주세요.');return XlsxLite.readFile(f,{raw:true,csvHeader:R.header});});};
  $('stRead').onclick=()=>{const t=$('stPaste').value;void load('붙여넣은 표',()=>{if(t.length>12000000)throw Error('표가 너무 커요. 나눠서 넣어 주세요.');return [{name:'붙여넣은 표',rows:XlsxLite.parseTsv(t,{raw:true})}];});};
  $('stSheet').onchange=async e=>{const i=+e.target.value, old=files.findIndex(f=>f.data===doc?.data);if(busy||!await replaceOK()){e.target.value=String(Math.max(0,old));return;}useFile(i);};
  $('stRun').onclick=()=>{compute();if(doc)message('검토 기준을 적용했어요.');};
  for(const k of fields)$(k).oninput=()=>{if(!doc)return;dirty=true;if(k==='stTitle')return;if(k==='stFrom'||k==='stTo')$('stConfirm').checked=false;p=0;compute();};
  function compute(){
    $('stResults').classList.toggle('hidden',!doc);if(!doc){decisions=[];sorted=[];return;}
    const a=doc.data, from=R.iso($('stFrom').value), to=R.iso($('stTo').value), today=new Date(Date.now()+9*3600000).toISOString().slice(0,10);
    const valid=from&&to&&from<=to&&to<=today&&a.dates.every(d=>d>=from&&d<=to);
    const opts={target:$('stTarget').value,minClicks:$('stMinClicks').value,minConv:$('stMinConv').value,invalidDays:a.invalidDays>0,beforeChange:valid&&from<'2025-07-01',confirmed:valid&&$('stConfirm').checked};
    decisions=R.rollup(a).map(r=>({...r,...R.decide(r,opts)}));
    const device=$('stDevice'), d=device.value;device.replaceChildren(new Option('전체',''),...[...new Set(decisions.map(r=>r.device))].sort().map(x=>new Option(x,x)));if([...device.options].some(o=>o.value===d))device.value=d;
    $('stTotals').textContent=valid?(opts.confirmed?'보고서의 기간·전환 기준을 확인했어요. 분류는 검토용이에요.':'기간·전환 기준 확인 전에는 후보로 분류하지 않아요.'):'성과 시작일·종료일과 보고서에 포함된 날짜를 확인해 주세요.';
    paint();
  }
  function matching(){const query=R.keyword($('stQuery').value).toLowerCase(),d=$('stDevice').value;return decisions.filter(r=>(!d||r.device===d)&&(!query||R.keyword([r.term,r.group,r.camp].join(' ')).toLowerCase().includes(query)));}
  function paint(){
    if(!doc)return;const eligible=matching(), counts={};for(const r of eligible)counts[r.status]=(counts[r.status]||0)+1;
    $('stChips').innerHTML=[['','전체',eligible.length],...Object.entries(labels).map(([k,v])=>[k,v,counts[k]||0])].map(([k,v,n])=>'<button type="button" class="btn sm '+(filter===k?'pri':'')+'" data-status="'+k+'" aria-pressed="'+(filter===k)+'">'+v+' '+num(n)+'</button>').join('');
    $('stChips').querySelectorAll('[data-status]').forEach(b=>b.onclick=()=>{filter=b.dataset.status;if(filter==='sample')$('stClean').checked=false;p=0;paint();$('stChips').querySelector('[data-status="'+filter+'"]').focus({preventScroll:true});});
    const key=$('stSort').value, order=(r)=>key==='line'?r.line:key==='cpa'?r.cpa:r.measure[key];
    const clean=$('stClean').checked;
    sorted=eligible.filter(r=>(!filter||filter===r.status)&&(!clean||r.status!=='sample')).sort((a,b)=>{const x=order(a),y=order(b);return x==null?y==null?0:1:y==null?-1:(key==='cpa'||key==='line'?x-y:y-x);});
    const max=Math.max(1,Math.ceil(sorted.length/PAGE));p=Math.min(p,max-1);
    const list=sorted.slice(p*PAGE,(p+1)*PAGE);
    const metricNames={imp:'노출',clicks:'클릭',cost:'비용(원)',conv:'전환'};
    $('stRows').innerHTML=list.map((r,i)=>'<tr role="row"><td role="cell" class="st-pick"><input type="checkbox" data-i="'+i+'" data-shift-key="'+esc(r.id)+'" aria-label="'+esc(r.term)+' 선택" '+(selected.has(r.id)?'checked':'')+'></td><td role="cell" class="l st-term"><b>'+esc(r.term)+'</b><small>'+esc([r.camp,r.group,r.media].filter(Boolean).join(' · ')||'범위 미확인')+'</small></td><td role="cell" class="l st-scope">'+esc(r.type)+'<small>'+esc(r.device)+'</small></td>'+Object.entries(metricNames).map(([k,name])=>'<td role="cell" class="st-metric"><span class="st-metric-name">'+name+'</span>'+num(r.measure[k])+'</td>').join('')+'<td role="cell" class="st-metric"><span class="st-metric-name">CPA(원)</span>'+num(r.cpa)+'</td><td role="cell" class="l st-reason"><b>'+labels[r.status]+'</b><small>'+esc(r.reason)+'</small></td></tr>').join('')||'<tr role="row"><td role="cell" colspan="9" class="l muted st-empty">현재 조건에 맞는 행이 없어요.</td></tr>';
    $('stRows').querySelectorAll('[data-i]').forEach(e=>e.onchange=()=>{const id=list[+e.dataset.i].id;if(e.checked)selected.add(id);else selected.delete(id);selection(list);});
    $('stPage').textContent=(p+1)+' / '+max+' · '+num(sorted.length)+'개';$('stPrev').disabled=p===0;$('stNext').disabled=p+1>=max;
    $('stPagePick').onchange=$('stCompactPick').onchange=e=>{for(const r of list)if(e.target.checked)selected.add(r.id);else selected.delete(r.id);for(const q of $('stRows').querySelectorAll('[data-i]'))q.checked=e.target.checked;selection(list);};selection(list);
  }
  const picked=()=>sorted.filter(x=>selected.has(x.id));
  function selection(list){const a=picked(),n=list.filter(x=>selected.has(x.id)).length, all=$('stPickScope'), boxes=[$('stPagePick'),$('stCompactPick')];for(const e of boxes){e.checked=!!list.length&&n===list.length;e.indeterminate=n>0&&n<list.length;e.disabled=!list.length;}
    all.textContent=sorted.length&&a.length===sorted.length?'현재 조건 전체 선택 취소':'현재 조건 전체 선택'; all.disabled=!sorted.length;
    $('stXlsx').disabled=$('stTxt').disabled=!a.length;$('stList').disabled=!a.some(x=>x.status==='add');$('stSelection').textContent='현재 필터에서 선택 '+num(a.length)+'개'+(selected.size>a.length?' · 숨은 선택 '+num(selected.size-a.length)+'개':'');}
  let queryTimer; $('stQuery').oninput=()=>{clearTimeout(queryTimer);queryTimer=setTimeout(()=>{p=0;paint();},120);}; $('stSort').onchange=$('stDevice').onchange=()=>{p=0;paint();};$('stClean').onchange=()=>{if($('stClean').checked&&filter==='sample')filter='';p=0;paint();};
  $('stPickScope').onclick=()=>{const on=picked().length!==sorted.length;for(const r of sorted){if(on)selected.add(r.id);else selected.delete(r.id);}paint();};$('stPrev').onclick=()=>{p--;paint();};$('stNext').onclick=()=>{p++;paint();};
  function download(blob,name){const a=document.createElement('a'), u=URL.createObjectURL(blob);a.href=u;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),1000);}
  const headings=['검색어','보고서 원문(대조용)','캠페인','광고그룹','매체','검색 유형','기기','노출','클릭','비용(원)','전환','CPA(원)','분류','근거'];
  const data=r=>[r.term,r.raw,r.camp,r.group,r.media,r.type,r.device,r.measure.imp,r.measure.clicks,r.measure.cost,r.measure.conv,r.cpa,labels[r.status],r.reason].map(R.guardExport);
  function exportSheet(txt){const rows=picked();if(!rows.length)return;const [title,from,to,target]=readFields(), filename='검색어_검토_'+window.WorkTitle.resolve(title,doc.created).replace(/[\\/:*?"<>|]/g,'-');
    const info=[['출처','네이버 검색어 보고서 (검색 지면)'],['파일',doc.file],['시트',doc.sheet],['입력한 기간',from+' ~ '+to],['목표 CPA',target||'미확인'],['비용 열',doc.data.labels.cost||'미확인'],['전환 열',doc.data.labels.conv||'미확인'],['내보내기','검토용. 네이버에 자동 등록하거나 제외하지 않아요.']].map(r=>r.map(R.guardExport));
    if(txt){const line=r=>r.map(x=>String(x??'미확인').replace(/[\t\r\n]/g,' ')).join('\t');download(new Blob(['\ufeff'+[...info,[],headings,...rows.map(data)].map(line).join('\r\n')],{type:'text/plain;charset=utf-8'}),filename+'.txt');}
    else download(XlsxLite.writeXlsx([{name:'선택한 검색어',rows:[headings,...rows.map(data)],widths:[25,25,20,20,20,19,12,12,12,15,12,15,18,55]},{name:'검토 기준',rows:info,widths:[18,72]}]),filename+'.xlsx');}
  $('stXlsx').onclick=()=>exportSheet(false);$('stTxt').onclick=()=>exportSheet(true);
  $('stList').onclick=async()=>{const terms=[...new Set(picked().filter(x=>x.status==='add').map(x=>x.term))];if(!terms.length)return;const name=await uiPrompt('등록 후보만 앱의 저장 목록에 추가할게요. 기존 등록 키워드로 사용하려면 AI 탭에서 선택하세요.',{value:'등록 후보 '+window.WorkTitle.dateTitle(),max:80});if(!name?.trim())return;try{await SourceCatalog.add(name,terms,'terms');window.toast?.(num(terms.length)+'개를 앱의 저장 목록에 추가했어요.','ok');}catch(e){window.toast?.(e.message,'warn');}};
  window.__TERMS={show(){v.classList.remove('hidden');for(const id of ['main','banners','tabs'])$(id)?.classList.add('hidden');history.replaceState(null,'',location.pathname+location.search+'#terms');void historyList();},hide(){v.classList.add('hidden');}};
  controls();statusInfo();
})();

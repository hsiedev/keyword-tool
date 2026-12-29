// 순위 추적 설정의 키워드 → RAW → 소재 ID 검증 UI. 검증 자료와 원본을 저장할 때 함께 보낸다.
(function () {
  'use strict';
  const esc = s => String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const labels = {ready:'검증 통과',missing:'키워드 없음',scope:'그룹 불일치',ambiguous:'그룹 중복',duplicate:'대상 중복',invalid:'입력 오류',conflict:'ID 충돌',inactive:'중지·삭제·검수 확인',noCreative:'소재 없음'};
  const deviceLabels={pc:'PC',mo:'모바일'}, deviceKeys=Object.keys(deviceLabels);
  const scopeLabels={shared:'공통',pc:'PC 전용',mo:'모바일 전용'}, scopeKeys=Object.keys(scopeLabels);
  const rawTypes={refs:'키워드 ID 자료',keywords:'등록 키워드 마스터',ads:'소재 마스터',pairs:'키워드·소재 매칭표'};
  const allGroups='전체 그룹 (중복 시 확인 필요)';
  const num = v => Number(v).toLocaleString('ko-KR');
  const maximum = 30*1024*1024, size=50;
  function decode(b) {
    const p = new Uint8Array(b);
    if(p[0]===255&&p[1]===254)return new TextDecoder('utf-16le',{fatal:true}).decode(b);
    if(p[0]===254&&p[1]===255)return new TextDecoder('utf-16be',{fatal:true}).decode(b);
    try{return new TextDecoder('utf-8',{fatal:true}).decode(b);}catch{}
    try{return new TextDecoder('euc-kr',{fatal:true}).decode(b);}catch{throw Error('텍스트 글자를 읽을 수 없어요. UTF-8로 저장해 주세요.');}
  }
  const count = (raw,type) => raw?.[type]?.length||0;
  const anyRows = raw => Object.keys(rawTypes).some(type=>count(raw,type));
  const summary = raw => [...Object.entries(rawTypes).filter(([type])=>count(raw,type)).map(([type,label])=>`${label} ${num(count(raw,type))}행`),...(raw.ignored?[`다른 광고 유형 ${num(raw.ignored)}행 제외`]:[])].join(' · ');
  function mount(container,{getItems,getDevices=()=>deviceKeys,initialMode='creative',existing=null,urlFields=null,canEdit=()=>true,canStartPartial=()=>false,canSaveGroup=()=>false,groupLocked=false,onPartialStart}={}) {
    const R=window.PlCreativeRules, $=s=>container.querySelector(s), alive=()=>container.isConnected;
    const editable=()=>alive()&&canEdit();
    const sources=[...(existing?.rawSources||[])];
    const sourceKey=()=>JSON.stringify(sources.map(s=>s.id||s.draftId));
    const originalSources=sourceKey();
    const sourcesChanged=()=>sourceKey()!==originalSources;
    let verified=null, busy='', rev=0, page=0, nextDraft=0;
    let nextPaste=1+Math.max(0,...sources.map(s=>Number(/^붙여넣은 RAW (\d+)$/.exec(s.label)?.[1])||0));
    let originalCriteria;
    const priorByKey=new Map((existing?.items||[]).map(i=>[R.key(i.kw),i]));
    const oldByKey=existing?.matchMode==='creative'?priorByKey:new Map();
    const savedScopes=existing?.creativeGroups;
    const hasScopedGroups=deviceKeys.some(d=>Object.hasOwn(savedScopes??{},d));
    const oldGroups=Object.fromEntries(deviceKeys.map(d=>[d,(hasScopedGroups?savedScopes[d]:existing?.creativeGroup)||'']));
    const savedManual=existing?.matchMode==='creative'&&existing.creativeManual?R.normalizeManual(existing.creativeManual):{};
    const manualLimit=R.MANUAL_LIMIT??5;
    const setup=(k,title)=>`<section class="plc-device" data-card="${k}" aria-labelledby="plc-title-${k}">
      <h4 id="plc-title-${k}">${title} <small data-card-state="${k}"></small></h4>
      <fieldset class="plc-id-set" data-manual-set="${k}"><legend>소재 ID</legend>
        ${Array.from({length:manualLimit},(_,i)=>`<label class="plc-id"><span aria-hidden="true">${i+1}</span><input class="inp" type="text" data-manual="${k}" aria-label="${title} 소재 ID ${i+1}" aria-describedby="pfCreativeManualHelp pfCreativeManualStatus-${k}" maxlength="320" spellcheck="false" autocapitalize="off" autocomplete="off" placeholder="${i===0?'nad-a001-01-…':''}"></label>`).join('')}
        <small id="pfCreativeManualStatus-${k}" data-manual-status="${k}" aria-live="polite"></small>
      </fieldset>
      <fieldset class="plc-raw-set" data-raw-set="${k}" data-file-drop><legend>키워드·소재 RAW</legend>
        <label class="btn sm plc-file">${title} RAW 파일 선택<input type="file" data-files="${k}" multiple accept=".xlsx,.xlsm,.csv,.tsv,.txt" aria-describedby="pfCreativeRawHelp"></label>
        <span class="fd-hint">또는 이 영역에 RAW 파일을 놓으세요.</span>
        <textarea class="inp" data-paste="${k}" rows="2" aria-label="${title} RAW 붙여넣기" aria-describedby="pfCreativeRawHelp" placeholder="엑셀에서 복사한 표를 붙여넣으세요"></textarea>
        <button type="button" class="btn sm plc-self" data-add="${k}">${title} 표 추가</button>
        <div class="plc-sources" data-sources="${k}"></div>
        ${k==='shared'?'':`<label class="plc-field"><span>${title} 검증 광고그룹</span><select class="inp" data-group="${k}" aria-describedby="pfCreativeGroupHelp"></select></label>`}
      </fieldset></section>`;
    container.classList.add('plc-ui');
    container.innerHTML=`<div class="plc-head"><label class="plc-field"><span>추적 기준</span><select id="pfCreativeMode" class="inp"><option value="creative">소재 ID</option><option value="url">기존 URL</option></select></label><p class="plc-note" data-note></p></div>
      <div data-panel hidden>
      <p class="plc-muted">각 기기에 맞는 소재와 RAW를 넣으세요. 키워드를 비우면 그룹만 저장할 수 있어요. RAW의 키워드는 추적 목록에 자동 추가되지 않아요.</p>
      <p class="plc-muted" id="pfCreativeManualHelp">칸마다 ID 1개, 기기당 최대 ${manualLimit}개. 여러 ID를 복사해 첫 빈 칸에 붙이면 빈 칸에 나눠 들어가요.</p>
      <div class="plc-source-grid">${deviceKeys.map(d=>setup(d,deviceLabels[d])).join('')}</div>
      <details class="plc-shared" data-shared-details><summary>두 기기에서 같은 소재 ID나 RAW를 쓰는 경우 (공통 입력)</summary>
        <p class="plc-muted">기기 전용 ID를 넣으면 그 기기에는 전용 ID만 써요. 공통 RAW는 기기 전용에 없는 자료를 보완하는 데 써요.</p>${setup('shared','공통')}</details>
      <p class="plc-muted" id="pfCreativeRawHelp">엑셀은 머리글을 포함하세요. 소재 ID를 직접 넣으면 키워드 ID가 있는 목록만으로도 등록할 수 있어요. 직접 넣지 않으면 등록 키워드·소재 마스터 또는 키워드·소재 매칭표가 필요해요. RAW의 확인된 입찰가가 키워드 칸의 공통 금액보다 우선해요. 저장하면 원본은 이 PC에 남고, 추적 설정을 다시 열 때 불러와요.</p>
      <p class="plc-muted" id="pfCreativeGroupHelp">키워드가 여러 광고그룹에 있으면 해당 기기의 그룹을 선택하고 다시 검증하세요.</p>
      <div class="plc-group-row"><button type="button" class="btn pri" data-validate>소재 ID·기존 입찰가 확인</button></div>
      <p class="plc-status" data-status role="status"></p>
      <div data-results hidden><div class="plc-group-row"><label>검증 결과 <select class="hsel" data-filter><option value="all">전체</option><option value="issues">확인 필요만</option></select></label></div><div class="plc-group-row" data-partial hidden><button type="button" class="btn pri" data-partial-start>검수 필요만 제외하고 시작</button><span class="plc-muted" data-partial-summary></span></div><div class="plc-table-wrap" tabindex="0" role="region" aria-label="기기별 소재 ID 검증 결과"><table class="plc-table"><thead><tr><th scope="col">기기</th><th scope="col">키워드</th><th scope="col">검증 상태</th><th scope="col">광고그룹 ID</th><th scope="col">소재 ID</th><th scope="col">기존 입찰가</th><th scope="col">사유</th></tr></thead><tbody data-rows></tbody></table></div><div class="plc-group-row"><button type="button" class="btn sm" data-plc-prev>이전</button><span data-page></span><button type="button" class="btn sm" data-plc-next>다음</button></div></div></div>`;
    const chooser=$('#pfCreativeMode'), panel=$('[data-panel]'), validateBtn=$('[data-validate]'), status=$('[data-status]'), resultPane=$('[data-results]');
    const groups=Object.fromEntries(deviceKeys.map(d=>[d,$(`[data-group="${d}"]`)]));
    const mapScope=fn=>Object.fromEntries(scopeKeys.map(k=>[k,fn(k)]));
    const manualFields=mapScope(k=>[...container.querySelectorAll(`[data-manual="${k}"]`)]);
    const manualStatuses=mapScope(k=>$(`[data-manual-status="${k}"]`));
    const pasteFields=mapScope(k=>$(`[data-paste="${k}"]`)), fileFields=mapScope(k=>$(`[data-files="${k}"]`));
    const addButtons=mapScope(k=>$(`[data-add="${k}"]`)), sourceLists=mapScope(k=>$(`[data-sources="${k}"]`));
    const sharedDetails=$('[data-shared-details]');
    for(const k of scopeKeys)manualFields[k].forEach((field,i)=>{field.value=savedManual[k]?.[i]||'';});
    sharedDetails.open=Boolean(savedManual.shared?.length||sources.some(s=>s.scope==='shared'));
    chooser.value=initialMode==='creative'?'creative':'url';
    chooser.disabled=groupLocked;
    const mode=()=>chooser.value, items=()=>getItems()||[];
    const devices=()=>{const enabled=getDevices()||[];return deviceKeys.filter(d=>enabled.includes(d));};
    const itemSig=()=>JSON.stringify(items().map(i=>i.kw));
    const groupValues=(devs=devices())=>Object.fromEntries(devs.map(d=>[d,groups[d].value]));
    const manualTexts=()=>scopeKeys.map(k=>manualFields[k].map(field=>field.value));
    const manualSig=manual=>JSON.stringify(scopeKeys.map(k=>manual[k]||[]));
    const activeScope=(k,devs)=>k==='shared'||devs.includes(k);
    const pendingPaste=devs=>scopeKeys.find(k=>activeScope(k,devs)&&pasteFields[k].value.trim());
    const verificationKey=()=>JSON.stringify([itemSig(),devices(),groupValues(),manualTexts()]);
    const readDraft=()=>JSON.stringify([mode(),sourceKey(),groupValues(),scopeKeys.map(k=>Boolean(pasteFields[k].value.trim())),manualTexts()]);
    const say=(msg,tone='')=>{status.textContent=msg;status.dataset.tone=tone;};
    let lastItems=itemSig(), lastDevices=JSON.stringify(devices());

    function checkManual(k){
      const fields=manualFields[k], values=fields.map(f=>f.value.trim()).filter(Boolean), el=manualStatuses[k];
      let ids=[], error='';
      try{ids=R.normalizeManual({[k]:values})[k]||[];}catch(e){error=e.message;}
      const caption=`${num(values.length)} / ${manualLimit}개${error?` · ${error}`:''}`;
      if(el.textContent!==caption)el.textContent=caption;
      el.dataset.tone=error?'warn':'';
      for(const f of fields)f.setAttribute('aria-invalid',String(Boolean(error&&f.value.trim()&&(!R.validAdId(f.value.trim())||values.filter(v=>v===f.value.trim()).length>1))));
      return {ids,error};
    }
    function readManual(reveal=false, devs=devices()){
      const manual={};
      let problem='';
      for(const k of scopeKeys){
        if(!activeScope(k,devs)){if(savedManual[k])manual[k]=savedManual[k];continue;}
        const {ids,error}=checkManual(k);
        if(error){
          if(reveal&&k==='shared')sharedDetails.open=true;
          if(!problem)problem=error;
        }else if(ids.length)manual[k]=ids;
      }
      if(problem)throw Error(problem);
      return Object.keys(manual).length?R.normalizeManual(manual):manual;
    }
    const oldItem=kw=>oldByKey.get(R.key(kw));
    const excluded=(kw,dev)=>Boolean(oldItem(kw)?.creativeExcluded?.[dev]);
    function storedMapping(kw,dev) {
      const before=oldItem(kw);
      return before&&Object.hasOwn(before,'creativeByDevice')?before.creativeByDevice?.[dev]:before?.creative;
    }
    function hasStored(item,dev,manual) {
      const found=storedMapping(item.kw,dev);
      if(!Array.isArray(found?.ids)||!found.ids.length||!found.ids.every(R.validAdId))return false;
      const optionalKid=found.kid==null||found.kid===''||R.validKid(found.kid);
      // 그룹 ID가 없는 매칭은 키워드 RAW와 직접 입력 ID만 확인한 경우에만 재사용해요.
      const validMeta=found.manual===true&&found.gid===''?R.validKid(found.kid):R.validGid(found.gid)&&optionalKid;
      if(!validMeta)return false;
      const entered=manual[dev]||manual.shared;
      return entered?found.manual===true&&found.ids.length===entered.length&&entered.every(id=>found.ids.includes(id)):found.manual!==true;
    }
    function reuseError(ks,devs,manual,allowPartial=false) {
      if(!devs.length)return '';
      if(!ks.length)return '추적할 키워드를 위 키워드 칸에 넣어 주세요.';
      const changed=devs.filter(d=>JSON.stringify(manual[d]||manual.shared||[])!==JSON.stringify(savedManual[d]||savedManual.shared||[]));
      if(changed.length||(!allowPartial&&manualSig(manual)!==manualSig(savedManual)))return `${(changed.length?changed:devs).map(d=>deviceLabels[d]).join('·')} 소재 ID가 바뀌었어요. 해당 기기의 키워드 RAW를 넣고 검증해 주세요.`;
      if(devs.some(d=>groups[d].value!==oldGroups[d]))return '광고그룹을 바꿨어요. 현재 그룹에 맞는 RAW를 넣고 다시 검증해 주세요.';
      const lacking=devs.filter(d=>ks.some(i=>!excluded(i.kw,d)&&!hasStored(i,d,manual)));
      return lacking.length?`${lacking.map(d=>deviceLabels[d]).join('·')}에 검증된 소재 ID가 없는 키워드가 있어요. 각 기기의 RAW를 넣고 다시 검증해 주세요.`:'';
    }
    function initial() {
      if(sources.some(s=>s.id))return `저장한 RAW ${num(sources.filter(s=>s.id).length)}개를 불러왔어요. 키워드, 소재 ID, 광고그룹을 바꾸면 이 RAW로 다시 검증할 수 있어요.`;
      if(oldByKey.size){
        try{
          const skipped=items().reduce((n,i)=>n+devices().filter(d=>excluded(i.kw,d)).length,0);
          return reuseError(items(),devices(),readManual())||(skipped?`기존 설정을 유지하고 검수 제외 ${num(skipped)}행은 계속 추적하지 않아요. 다시 추적하려면 해당 기기의 RAW를 확인해 주세요.`:`이 추적에 보관된 RAW 원본이 없어요. 기존 검증 결과는 그대로 쓸 수 있어요. 소재나 키워드를 바꾸려면 RAW를 한 번 추가해 주세요.`);
        }
        catch(e){return e.message;}
      }
      return canSaveGroup()&&!items().length?'기기별 소재와 RAW를 넣으면 추적 키워드 없이 그룹을 저장할 수 있어요.':'기기별 키워드 RAW를 넣고 [소재 ID·기존 입찰가 확인]을 누르세요.';
    }
    function modeChange(){
      const byUrl=mode()==='url';
      panel.hidden=byUrl;
      urlFields?.classList.toggle('hidden',!byUrl);
      $('[data-note]').textContent=byUrl?'이전처럼 광고의 표시 URL과 비교해요.':'공개 검색 결과에서 소재 ID가 정확히 일치할 때만 집계해요. URL은 비교하지 않아요.';
    }
    function mark(msg='RAW 또는 광고그룹이 바뀌었어요. 다시 검증해 주세요.',tone='') {verified=null;resultPane.hidden=true;rev++;say(msg,tone);}
    function setOptions(d,options,selected,missing=false) {
      const choices=[new Option(allGroups,''),...options.map(g=>new Option(g.name?`${g.name} (${g.id})`:g.id,g.id))];
      if(selected&&!options.some(g=>g.id===selected))choices.push(new Option(`${selected} (${missing?'현재 RAW에 없음':'선택한 그룹'})`,selected));
      groups[d].replaceChildren(...choices);groups[d].value=selected;
    }
    function syncControls(){
      const enabled=devices(), on=Boolean(busy);
      for(const k of scopeKeys){
        const selected=activeScope(k,enabled);
        $(`[data-card-state="${k}"]`).textContent=selected?'':'추적 기기에서 제외됨';
        $(`[data-manual-set="${k}"]`).disabled=on||!selected;
        $(`[data-raw-set="${k}"]`).disabled=on||!selected;
      }
      validateBtn.disabled=on||!enabled.length;
      validateBtn.textContent=canSaveGroup()&&!items().length?'그룹·소재 확인':'소재 ID·기존 입찰가 확인';
    }
    function busyState(on){busy=on;syncControls();}
    function renderSources(){
      for(const k of scopeKeys)sourceLists[k].innerHTML=sources.map((s,i)=>{
        if(s.scope!==k)return '';
        const label=esc(scopeLabels[k]+' '+s.label), rawHref=s.id&&existing?.rawFileUrl?.(s.id), href=rawHref&&(window.Dom?window.Dom.safeHref(rawHref):rawHref);
        return `<div class="plc-chip"><span class="plc-chip-label">${esc(s.label)}<small>${s.id?'저장됨 · ':''}${esc(summary(s.raw))}</small></span>${href?`<a class="btn sm" href="${esc(href)}" download aria-label="${label} 원본 받기">원본 받기</a>`:''}<button type="button" class="btn sm" data-remove="${i}" aria-label="${label} 빼기">빼기</button></div>`;
      }).join('')||'<span class="plc-muted">추가된 RAW 없음</span>';
      syncControls();
    }
    const mergeScopes = all => Object.fromEntries(scopeKeys.map(k=>[k,R.mergeRaw(all.filter(s=>s.scope===k).map(s=>s.raw))]));
    function addRaw(batch){
      mergeScopes([...sources,...batch]);
      sources.push(...batch.map(s=>({...s,draftId:++nextDraft})));
      const refs=batch.reduce((n,s)=>n+count(s.raw,'refs'),0), scope=scopeLabels[batch[0].scope];
      const msg=refs?`${scope} 키워드 ID 자료 ${num(refs)}행을 읽었어요. 추적 키워드는 추가하지 않았어요.`:`${scope} RAW를 추가했어요. 현재 키워드로 확인하세요.`;
      mark(msg);renderSources();return msg;
    }
    for(const selected of scopeKeys){
      const files=fileFields[selected],input=pasteFields[selected],add=addButtons[selected];
      files.onchange=async()=>{
      const chosen=[...files.files];files.value='';if(!chosen.length||busy||!editable()||!activeScope(selected,devices()))return;
      busyState('read');
      try{
        const batch=[],errors=[];
        for(const [i,file] of chosen.entries()){
          if(!editable())return;
          say(`${scopeLabels[selected]} RAW 읽는 중 · ${num(i+1)} / ${num(chosen.length)}개 · ${file.name}`);
          try {
            if(!file.size||file.size>maximum)throw Error('파일은 30MB 이하로 나눠서 넣어 주세요.');
            if(/\.(xlsx|xlsm)$/i.test(file.name)){
              const workbook=await window.XlsxLite.readFile(file,{raw:true,rejectFormulas:true});
              const parsed=workbook.map(s=>({scope:selected,label:workbook.length===1?file.name:`${file.name} · ${s.name}`,file,raw:R.parseRaw(s.rows,{allowMaster:false})})).filter(s=>anyRows(s.raw));
              if(!parsed.length)throw Error('머리글이 있는 키워드 또는 소재 표를 찾지 못했어요.');
              batch.push(...parsed);
            } else {
              if(!/\.(csv|tsv|txt)$/i.test(file.name))throw Error('XLSX, XLSM, CSV, TSV 또는 TXT로 넣어 주세요.');
              const parsed=R.parseText(decode(await file.arrayBuffer())), raw=R.parseRaw(parsed.rows,{allowMaster:parsed.delimiter==='\t'});
              if(!anyRows(raw))throw Error('파워링크 키워드 또는 소재 표를 찾지 못했어요.');
              batch.push({scope:selected,label:file.name,file,raw});
            }
          }catch(e){errors.push(file.name+': '+e.message);}
        }
        if(!editable())return;
        const msg=batch.length?addRaw(batch):'';
        if(errors.length)say([msg,...errors].filter(Boolean).join(' · '),'warn');
      }catch(e){if(alive())say(e.message,'warn');}
      finally{if(alive())busyState('');}
    };
      add.onclick=()=>{
      if(!editable()||busy||!activeScope(selected,devices()))return;
      if(!input.value.trim()){say('네이버 RAW 표를 먼저 붙여넣어 주세요.','warn');return;}
      try{
        if(input.value.length>maximum)throw Error('표가 너무 커요. 필요한 광고그룹만 나눠서 붙여넣어 주세요.');
        const label=`붙여넣은 RAW ${nextPaste}`,file=new File([input.value],label+'.txt',{type:'text/plain'});
        if(file.size>maximum)throw Error('표가 너무 커요. 필요한 광고그룹만 나눠서 붙여넣어 주세요.');
        const p=R.parseText(input.value), raw=R.parseRaw(p.rows,{allowMaster:p.delimiter==='\t'});
        if(!anyRows(raw))throw Error('키워드 ID 자료나 광고그룹 ID가 들어 있는 키워드·소재 표가 필요해요.');
        addRaw([{scope:selected,label,file,raw}]);nextPaste++;input.value='';
      }catch(e){say(e.message,'warn');}
    };
    input.oninput=()=>{if(verified)mark('붙여넣은 표가 있어요. 추가한 뒤 다시 검증해 주세요.');};
      sourceLists[selected].onclick=e=>{
        const btn=e.target.closest('[data-remove]');if(!btn||busy||!editable())return;
        const at=Number(btn.dataset.remove);
        sources.splice(at,1);mark(sources.length?'RAW를 뺐어요. 다시 검증해 주세요.':initial());renderSources();
        (sourceLists[selected].querySelector('[data-remove]')||files).focus();
      };
    }
    function makePartial(data,ks,devs) {
      const issues=R.reviewExclusions(data), active=[], counts={skip:{pc:0,mo:0},run:{pc:0,mo:0}};
      for(const r of issues)counts.skip[r.dev]++;
      for(const [n,i] of ks.entries())for(const d of devs){
        const row=data.byDevice[d]?.rows[n], old=priorByKey.get(R.key(i.kw));
        if(row?R.needsReview(row):excluded(i.kw,d))continue;
        const on=typeof old?.deviceOn?.[d]==='boolean'?old.deviceOn[d]:old?.on!==false;
        if(on){active.push([R.key(i.kw),d]);counts.run[d]++;}
      }
      return {issues,active,counts,signature:R.reviewSignature(issues,active)};
    }
    const countsText=counts=>`PC ${num(counts.pc)} · 모바일 ${num(counts.mo)}`;
    function paint() {
      if(!verified)return;
      const rows=$('[data-filter]').value==='issues'?verified.data.rows.filter(R.needsReview):verified.data.rows;
      const max=Math.max(1,Math.ceil(rows.length/size)); page=Math.max(0,Math.min(page,max-1));
      const bid=r=>r.status!=='ready'?'<span class="plc-muted">미확인</span>':r.rawBid!=null?`${num(r.rawBid)}원${r.rawBidKind==='group-display'?' <small>(그룹 기본)</small>':''}`:r.rawBidIssue?`<span class="plc-warn">${esc(R.bidIssues[r.rawBidIssue])}</span>`:'<span class="plc-muted">RAW에 금액 없음</span>';
      $('[data-rows]').innerHTML=rows.slice(page*size,(page+1)*size).map(r=>`<tr><td>${esc(deviceLabels[r.dev]||r.dev)}</td><td>${esc(r.kw)}</td><td><span class="plc-badge ${R.needsReview(r)?'plc-warn':'plc-ready'}">${esc(r.status==='ready'&&r.rawBidIssue?'소재 확인 · 입찰가 검수':r.status==='ready'&&r.manual===true?'직접 입력 적용':labels[r.status]||'확인 필요')}</span></td><td>${esc(r.gid||(r.manual===true?'미확인':''))}</td><td>${r.ids.length>1?`<details><summary>${num(r.ids.length)}개</summary>${r.ids.map(esc).join('<br>')}</details>`:esc(r.ids[0]||'')}</td><td>${bid(r)}</td><td>${esc(r.reason)}</td></tr>`).join('')||'<tr><td colspan="7">표시할 행이 없어요.</td></tr>';
      $('[data-page]').textContent=`${num(page+1)} / ${num(max)} · ${num(rows.length)}행`;
      $('[data-plc-prev]').disabled=page===0;$('[data-plc-next]').disabled=page+1>=max;
      const p=verified.partial;
      $('[data-partial]').hidden=!p?.issues.length;
      $('[data-partial-start]').disabled=!p?.active.length;
      $('[data-partial-summary]').textContent=p?.issues.length?`제외 ${num(p.issues.length)}행 (${countsText(p.counts.skip)}) · ${p.active.length?`시작 ${num(p.active.length)}행 (${countsText(p.counts.run)})`:'시작할 수 있는 행이 없어요.'}`:'';
    }
    function checkGroup(devs,manual) {
      const raw=mergeScopes(sources.filter(s=>activeScope(s.scope,devs)));
      const data=R.resolveGroup(raw,devs,groupValues(devs),manual);
      for(const d of devs){const options=data.byDevice[d].groups, gid=data.groups[d];setOptions(d,options,gid,true);}
      if(data.issues.length)throw Error(data.issues[0]);
      say('그룹과 소재를 확인했어요. 키워드 없이 그룹을 저장할 수 있어요.','ok');
      return data;
    }
    async function validate() {
      if(busy||!editable()||mode()!=='creative')return;
      const ks=items(), devs=devices(), selected=groupValues(devs), sig=verificationKey(), epoch=rev;
      try{
        const unadded=pendingPaste(devs);
        if(unadded)throw Error(`${scopeLabels[unadded]} 붙여넣은 표를 먼저 추가해 주세요.`);
        if(!devs.length)throw Error('위에서 추적할 기기를 하나 이상 선택해 주세요.');
        const manual=readManual(true);
        if(!ks.length&&canSaveGroup()){checkGroup(devs,manual);return;}
        if(!ks.length)throw Error('추적할 키워드를 위 키워드 칸에 넣어 주세요. RAW는 추적 목록에 자동으로 추가되지 않아요.');
        const rawScopes=mergeScopes(sources.filter(s=>activeScope(s.scope,devs))), checked=R.rawDevices(rawScopes,devs);
        const reused=devs.filter(d=>!checked.includes(d));
        if(!checked.length){const error=reuseError(ks,devs,manual);if(error)throw Error(error);say(initial(),'ok');return;}
        busyState('verify');say('기기별 키워드와 소재 ID 검증 중…');await new Promise(r=>setTimeout(r,0));
        if(!editable()||rev!==epoch||mode()!=='creative')return;
        if(sig!==verificationKey())throw Error('검증 중에 키워드, 기기, 광고그룹 또는 소재 ID가 바뀌었어요. 다시 검증해 주세요.');
        let data;
        try{
          data=R.resolveDevices(ks,rawScopes,checked,selected,manual);
        }catch(error){
          // 한 기기의 범위 오류 때문에 다른 기기에서 선택할 수 있는 그룹까지 가리지 않아요.
          for(const d of checked){
            try{setOptions(d,R.resolveDevices(ks,rawScopes,[d],{},manual).byDevice[d].groups,selected[d],true);}catch{}
          }
          throw error;
        }
        for(const d of checked)setOptions(d,data.byDevice[d].groups,selected[d]);
        const reuseProblem=reuseError(ks,reused,manual,true);
        const storedRows=reuseProblem?[]:reused.flatMap(d=>ks.filter(i=>!excluded(i.kw,d)).map(({kw})=>({...storedMapping(kw,d),key:R.key(kw)})));
        R.verifyMappings([...data.rows.filter(r=>r.status==='ready'),...storedRows]);
        const partial=reuseProblem||!canStartPartial()?null:makePartial(data,ks,devs);
        verified={groups:selected,data,sig,rev,partial};
        const passed=data.ready===data.rows.length, bids=data.rows.filter(r=>r.status==='ready'&&r.rawBid!=null).length, bidProblems=data.rows.filter(r=>r.status==='ready'&&r.rawBidIssue).length;
        $('[data-filter]').value=passed&&!bidProblems?'all':'issues';page=0;resultPane.hidden=false;paint();
        const perDevice=checked.map(d=>`${deviceLabels[d]} ${num(data.byDevice[d].ready)} / ${num(data.byDevice[d].rows.length)}행`).join(' · ');
        say(`${perDevice} 확인${reused.length&&!reuseProblem?` · ${reused.map(d=>deviceLabels[d]).join('·')} 기존 설정 유지`:''} · RAW 입찰가 ${num(bids)}건${bidProblems?` · 금액 미적용 ${num(bidProblems)}건`:''}${reuseProblem?` · ${reuseProblem}`:partial?.active.length&&partial.issues.length?' · 확인 필요 행만 제외하고 시작할 수 있어요.':passed?' · 저장할 수 있어요.':' · 확인 필요 행을 수정한 뒤 다시 검증해 주세요.'}${data.ignored?` · 다른 광고 유형 ${num(data.ignored)}행 제외`:''}`,passed&&!bidProblems&&!reuseProblem?'ok':'warn');
      }catch(e){verified=null;resultPane.hidden=true;say(e.message,'warn');}
      finally{if(alive())busyState('');}
    }
    chooser.onchange=()=>{if(busy==='verify')mark('현재 키워드로 다시 검증해 주세요.');modeChange();};
    for(const d of deviceKeys)groups[d].onchange=()=>mark(`${deviceLabels[d]} 광고그룹이 바뀌었어요. 다시 검증해 주세요.`);
    for(const k of scopeKeys){
      checkManual(k);
      const fields=manualFields[k], changed=()=>{
        const {error}=checkManual(k);
        mark(error?`${scopeLabels[k]} 소재 ID 입력을 확인해 주세요.`:'직접 입력한 소재 ID가 바뀌었어요. 다시 검증해 주세요.',error?'warn':'');
      };
      fields.forEach((field,i)=>{
        field.oninput=changed;
        field.onpaste=e=>{
          const text=e.clipboardData?.getData('text/plain').trim()||'';
          if(!/[\s,]/u.test(text))return;
          e.preventDefault();
          try{
            // Numbered slots keep paste order; the normalized comparison still sorts IDs.
            R.parseManualIds(text);
            const ids=text.split(/[\s,]+/u).filter(Boolean), targets=fields.slice(i,i+ids.length);
            if(targets.length!==ids.length||targets.slice(1).some(f=>f.value.trim()))throw Error('다른 ID를 덮어쓰지 않도록 연달아 비어 있는 칸에 붙여넣어 주세요.');
            targets.forEach((f,j)=>{f.value=ids[j];});changed();
            targets.at(-1)?.focus();
          }catch(error){say(error.message,'warn');}
        };
      });
    }
    validateBtn.onclick=validate;$('[data-filter]').onchange=()=>{page=0;paint();};
    $('[data-plc-prev]').onclick=()=>{page--;paint();};$('[data-plc-next]').onclick=()=>{page++;paint();};
    function keywordsChanged(){const sig=itemSig();if(lastItems!==sig){lastItems=sig;syncControls();mark(sources.length?'키워드가 바뀌었어요. 현재 목록으로 다시 검증해 주세요.':initial());}}
    function devicesChanged(){const sig=JSON.stringify(devices());if(lastDevices!==sig){lastDevices=sig;syncControls();mark(sources.length?'추적할 기기가 바뀌었어요. 다시 검증해 주세요.':initial());}}
    $('[data-partial-start]').onclick=()=>{if(editable()&&!busy)onPartialStart?.();};
    function saveFields(partial=false){
      if(mode()==='url'&&!partial)return {matchMode:'url'};
      if(mode()!=='creative')throw Error('소재 ID 기준으로 다시 검증해 주세요.');
      if(partial&&!canStartPartial())throw Error('서버를 정상적으로 다시 시작한 뒤 이 기능을 사용할 수 있어요.');
      if(busy)throw Error('RAW를 읽거나 검증 중이에요. 완료 뒤 저장해 주세요.');
      const devs=devices(), unadded=pendingPaste(devs);
      if(unadded)throw Error(`${scopeLabels[unadded]} 붙여넣은 표를 먼저 추가하고 검증해 주세요.`);
      if(!devs.length)throw Error('위에서 추적할 기기를 하나 이상 선택해 주세요.');
      const manual=readManual(true);
      if(!partial&&!items().length&&canSaveGroup()){
        const group=checkGroup(devs,manual);
        return {groupOnly:true,matchMode:'creative',creativeUseArchive:true,creativeGroups:group.groups,creativeSignature:group.signature,creativeManual:group.manual,...archiveFields()};
      }
      const active=sources.some(s=>activeScope(s.scope,devs));
      const current=verified&&verified.rev===rev&&verified.sig===verificationKey();
      if(!active || (!partial&&!current&&!sourcesChanged()&&verificationKey()===originalCriteria)){
        if(partial)throw Error('현재 RAW로 다시 검증해 주세요.');
        const error=reuseError(items(),devs,manual);if(error)throw Error(error);
        return {matchMode:'creative',creativeManual:manual,...archiveFields()};
      }
      if(!current)throw Error('현재 키워드, 기기, 광고그룹, RAW와 소재 ID로 먼저 검증해 주세요.');
      const reuseProblem=reuseError(items(),devs.filter(d=>!Object.hasOwn(verified.data.byDevice,d)),manual,true);
      if(reuseProblem)throw Error(reuseProblem);
      const fields={matchMode:'creative',creativeUseArchive:true,creativeGroups:verified.groups,creativeSignature:verified.data.signature,creativeManual:verified.data.manual,...archiveFields()};
      if(partial){
        const plan=makePartial(verified.data,items(),devs);
        if(!plan.issues.length||!plan.active.length)throw Error('검수 대상을 제외하고 시작할 수 있는 행이 없어요.');
        return {fields:{...fields,creativeReviewSignature:plan.signature},plan:{skip:plan.issues.length,run:plan.active.length,skipText:countsText(plan.counts.skip),runText:countsText(plan.counts.run)}};
      }
      if(verified.data.ready!==verified.data.rows.length)throw Error('확인되지 않은 키워드가 있어요. 검수 결과에서 수정하거나 확인 필요 행만 제외하고 시작해 주세요.');
      return fields;
    }
    function archiveFields(){
      if(!sourcesChanged())return {};
      const files=new Map();
      const creativeSources=sources.map(s=>{
        if(s.id)return {id:s.id};
        if(!files.has(s.file))files.set(s.file,'f'+files.size);
        return {file:files.get(s.file),scope:s.scope,label:s.label,raw:s.raw};
      });
      return {creativeSources,creativeUploads:[...files].map(([file,key])=>[key,file])};
    }
    for(const d of deviceKeys)setOptions(d,[],oldGroups[d]);
    originalCriteria=verificationKey();
    modeChange();renderSources();say(initial());
    return {saveFields,mode,draftKey:readDraft,keywordsChanged,devicesChanged};
  }
  window.PlCreativeUI={mount};
})();

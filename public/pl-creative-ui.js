// 순위 추적 설정의 키워드 → RAW → 소재 ID 검증 UI. 파일은 브라우저에서 읽어요.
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
  function mount(container,{getItems,getDevices=()=>deviceKeys,initialMode='creative',existing=null,urlFields=null,canEdit=()=>true}={}) {
    const R=window.PlCreativeRules, $=s=>container.querySelector(s), alive=()=>container.isConnected;
    const editable=()=>alive()&&canEdit();
    let sources=[], verified=null, busy='', rev=0, page=0, nextPaste=1;
    const oldByKey=new Map(existing?.matchMode==='creative'?(existing.items||[]).map(i=>[R.key(i.kw),i]):[]);
    const savedScopes=existing?.creativeGroups;
    const hasScopedGroups=deviceKeys.some(d=>Object.hasOwn(savedScopes??{},d));
    const oldGroups=Object.fromEntries(deviceKeys.map(d=>[d,(hasScopedGroups?savedScopes[d]:existing?.creativeGroup)||'']));
    const savedManual=existing?.matchMode==='creative'&&existing.creativeManual?R.normalizeManual(existing.creativeManual):{};
    const manualLimit=R.MANUAL_LIMIT??5;
    const manualField=(k,label)=>`<div class="plc-field plc-manual-field"><label for="pfCreativeManual-${k}">${label}</label><textarea class="inp" id="pfCreativeManual-${k}" data-manual="${k}" rows="${k==='shared'?3:2}" spellcheck="false" autocapitalize="off" placeholder="파워링크 소재 ID 붙여넣기" aria-describedby="pfCreativeManualHelp ${k==='shared'?'':'pfCreativeManualScopeHelp '}pfCreativeManualStatus-${k}"></textarea><small id="pfCreativeManualStatus-${k}" data-manual-status="${k}" aria-live="polite"></small></div>`;
    container.classList.add('plc-ui');
    container.innerHTML=`<div class="plc-head"><label class="plc-field"><span>추적 기준</span><select id="pfCreativeMode" class="inp"><option value="creative">소재 ID</option><option value="url">기존 URL</option></select></label><p class="plc-note" data-note></p></div>
      <div data-panel hidden><div class="plc-manual">
        ${manualField('shared','소재 ID 직접 입력 (공통)')}
        <p class="plc-muted" id="pfCreativeManualHelp">한 줄에 하나씩, 최대 ${manualLimit}개. 쉼표나 공백으로 구분해도 돼요. 소재 ID 파일은 필요 없어요.</p>
        <details data-manual-details><summary>기기별 소재 ID 입력 (선택)</summary>
          <p class="plc-muted" id="pfCreativeManualScopeHelp">기기마다 ID가 다를 때만 입력하세요. 전용 ID는 그 기기의 공통 ID를 대체해요. 전용 칸이 비어 있으면 공통 ID를 써요.</p>
          <div class="plc-source-grid">${deviceKeys.map(d=>manualField(d,`${scopeLabels[d]} 소재 ID`)).join('')}</div>
        </details>
      </div>
      <p class="plc-muted">추적할 키워드는 아래 <b>키워드</b> 칸에 넣으세요. RAW는 그 키워드를 확인하는 자료이며 추적 목록에 자동으로 추가하지 않아요.</p>
      <p class="plc-muted" id="pfCreativeRawHelp">직접 입력한 기기는 소재 마스터가 없어도 돼요. 키워드명·키워드 ID만 있는 RAW로는 광고그룹과 소재 소유를 확인할 수 없어요. 직접 입력하지 않으면 등록 키워드·소재 마스터나 광고그룹 ID가 포함된 키워드·소재 매칭표를 넣으세요.</p>
      <div class="plc-scope"><label class="plc-field"><span>RAW 적용 범위</span><select class="inp" data-scope aria-describedby="pfCreativeScopeHelp">${scopeKeys.map(s=>`<option value="${s}">${scopeLabels[s]}</option>`).join('')}</select></label><p class="plc-muted" id="pfCreativeScopeHelp">파일과 붙여넣은 표 모두 선택한 범위로 들어가요. 등록 키워드·소재는 자료 유형별로 전용 자료가 없을 때만 공통 자료를 사용해요.</p></div>
      <div class="plc-source-grid"><label class="plc-field"><span>네이버 RAW 파일</span><input class="inp" type="file" data-files multiple accept=".xlsx,.xlsm,.csv,.tsv,.txt" aria-describedby="pfCreativeRawHelp"><small>파일 여러 개를 선택할 수 있어요. 공식 TSV는 원본 그대로, 엑셀은 머리글을 포함해 주세요.</small></label>
      <div class="plc-field"><label for="pfCreativePaste">네이버 RAW 붙여넣기</label><textarea class="inp" id="pfCreativePaste" rows="3" placeholder="키워드 표나 소재 표를 붙여넣으세요" aria-describedby="pfCreativeRawHelp"></textarea><button type="button" class="btn sm plc-self" data-add>붙여넣은 표 추가</button></div></div>
      <div class="plc-sources" data-sources></div>
      <div class="plc-group-row plc-groups" role="group" aria-label="기기별 검증 광고그룹">
      ${deviceKeys.map(d=>`<label class="plc-field" data-group-field="${d}"><span>${deviceLabels[d]} 검증 광고그룹</span><select class="inp" data-group="${d}" aria-describedby="pfCreativeGroupHelp"></select></label>`).join('')}
      <button type="button" class="btn pri" data-validate>소재 ID 매칭 검증</button></div>
      <p class="plc-muted plc-group-help" id="pfCreativeGroupHelp" data-group-help></p>
      <p class="plc-status" data-status role="status"></p>
      <div data-results hidden><div class="plc-group-row"><label>검증 결과 <select class="hsel" data-filter><option value="all">전체</option><option value="issues">확인 필요만</option></select></label></div><div class="plc-table-wrap" tabindex="0" role="region" aria-label="기기별 소재 ID 검증 결과"><table class="plc-table"><thead><tr><th scope="col">기기</th><th scope="col">키워드</th><th scope="col">검증 상태</th><th scope="col">광고그룹 ID</th><th scope="col">소재 ID</th><th scope="col">사유</th></tr></thead><tbody data-rows></tbody></table></div><div class="plc-group-row"><button type="button" class="btn sm" data-plc-prev>이전</button><span data-page></span><button type="button" class="btn sm" data-plc-next>다음</button></div></div></div>`;
    const chooser=$('#pfCreativeMode'), panel=$('[data-panel]'), scope=$('[data-scope]'), input=$('#pfCreativePaste'), files=$('[data-files]'), add=$('[data-add]'), validateBtn=$('[data-validate]'), status=$('[data-status]'), resultPane=$('[data-results]');
    const groups=Object.fromEntries(deviceKeys.map(d=>[d,$(`[data-group="${d}"]`)]));
    const manualFields=Object.fromEntries(scopeKeys.map(k=>[k,$(`[data-manual="${k}"]`)]));
    const manualStatuses=Object.fromEntries(scopeKeys.map(k=>[k,$(`[data-manual-status="${k}"]`)]));
    const manualDetails=$('[data-manual-details]');
    for(const k of scopeKeys)manualFields[k].value=(savedManual[k]||[]).join('\n');
    manualDetails.open=deviceKeys.some(d=>Boolean(savedManual[d]));
    chooser.value=initialMode==='creative'?'creative':'url';
    const mode=()=>chooser.value, items=()=>getItems()||[];
    const devices=()=>{const enabled=getDevices()||[];return deviceKeys.filter(d=>enabled.includes(d));};
    const itemSig=()=>JSON.stringify(items().map(i=>i.kw));
    const groupValues=(devs=devices())=>Object.fromEntries(devs.map(d=>[d,groups[d].value]));
    const manualTexts=()=>scopeKeys.map(k=>manualFields[k].value);
    const manualSig=manual=>JSON.stringify(scopeKeys.map(k=>manual[k]||[]));
    const oldManualSig=manualSig(savedManual);
    const verificationKey=()=>JSON.stringify([itemSig(),groupValues(),manualTexts()]);
    const readDraft=()=>JSON.stringify([mode(),sources.length,groupValues(),Boolean(input.value.trim()),manualTexts()]);
    const say=(msg,tone='')=>{status.textContent=msg;status.dataset.tone=tone;};
    let lastItems=itemSig(), lastDevices=JSON.stringify(devices());

    function checkManual(k){
      const field=manualFields[k], value=field.value, el=manualStatuses[k];
      let ids=[], error='';
      try{if(value)ids=R.parseManualIds(value);}catch(e){error=e.message;}
      const entered=error?(value.match(/[^\s,]+/gu)?.length||0):ids.length;
      const caption=`${num(entered)} / ${manualLimit}개${error?` · ${error}`:''}`;
      if(el.textContent!==caption)el.textContent=caption;
      el.dataset.tone=error?'warn':'';field.ariaInvalid=error?'true':'false';
      return {ids,error};
    }
    function readManual(reveal=false){
      const manual={};
      let problem='';
      for(const k of scopeKeys){
        const {ids,error}=checkManual(k);
        if(error){
          if(reveal&&k!=='shared')manualDetails.open=true;
          if(!problem)problem=`${scopeLabels[k]} 소재 ID: ${error}`;
        }else if(ids.length)manual[k]=ids;
      }
      if(problem)throw Error(problem);
      return Object.keys(manual).length?R.normalizeManual(manual):manual;
    }
    function hasStored(item,dev,manual) {
      const before=oldByKey.get(R.key(item.kw));
      const scoped=before?.creativeByDevice;
      const found=before&&Object.hasOwn(before,'creativeByDevice')?(scoped&&Object.hasOwn(scoped,dev)?scoped[dev]:null):before?.creative;
      if(!Array.isArray(found?.ids)||!found.ids.length||!found.ids.every(R.validAdId))return false;
      const optionalKid=found.kid==null||found.kid===''||R.validKid(found.kid);
      // 그룹 ID가 없는 매칭은 키워드 RAW와 직접 입력 ID만 확인한 경우에만 재사용해요.
      const validMeta=found.manual===true&&found.gid===''?R.validKid(found.kid):R.validGid(found.gid)&&optionalKid;
      if(!validMeta)return false;
      const entered=manual[dev]||manual.shared;
      return entered?found.manual===true&&found.ids.length===entered.length&&entered.every(id=>found.ids.includes(id)):found.manual!==true;
    }
    function reuseError(ks,devs,manual) {
      if(!ks.length)return '추적할 키워드를 아래 키워드 칸에 넣어 주세요.';
      if(!devs.length)return '아래에서 추적할 기기를 하나 이상 선택해 주세요.';
      if(manualSig(manual)!==oldManualSig)return oldByKey.size?'직접 입력한 소재 ID가 바뀌었어요. 키워드 RAW를 넣고 다시 검증해 주세요.':'키워드 RAW를 넣고 직접 입력한 소재 ID를 검증해 주세요.';
      if(devs.some(d=>groups[d].value!==oldGroups[d]))return '광고그룹을 바꿨어요. 현재 그룹에 맞는 RAW를 넣고 다시 검증해 주세요.';
      const lacking=devs.filter(d=>ks.some(i=>!hasStored(i,d,manual)));
      return lacking.length?`${lacking.map(d=>deviceLabels[d]).join('·')}에 검증된 소재 ID가 없는 키워드가 있어요. 각 기기의 RAW를 넣고 다시 검증해 주세요.`:'';
    }
    function initial() {
      if(oldByKey.size){
        try{return reuseError(items(),devices(),readManual())||`선택한 기기에서 키워드 ${num(items().length)}개의 기존 검증 결과를 그대로 쓸 수 있어요. 소재를 바꾸려면 새 RAW로 검증하세요.`;}
        catch(e){return e.message;}
      }
      return '키워드 RAW를 넣고 소재 ID 매칭 검증을 실행하세요.';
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
      for(const d of deviceKeys){
        const selected=enabled.includes(d);
        $(`[data-group-field="${d}"]`).hidden=!selected;
        groups[d].disabled=on||!selected;
      }
      for(const el of [scope,files,input,add,...Object.values(manualFields)])el.disabled=on;
      validateBtn.disabled=on||!enabled.length;
      for(const btn of container.querySelectorAll('[data-remove]'))btn.disabled=on;
      $('[data-group-help]').textContent=enabled.length?'RAW에 광고그룹 ID가 있으면 목록에 나와요. 중복 키워드는 기기별 그룹을 고른 뒤 다시 검증하세요.':'아래에서 추적할 기기를 선택하세요.';
    }
    function busyState(on){busy=on;syncControls();}
    function renderSources(){
      $('[data-sources]').innerHTML=sources.length?sources.map((s,i)=>`<div class="plc-chip"><b class="plc-scope-tag">${scopeLabels[s.scope]}</b><span class="plc-chip-label">${esc(s.label)}<small>${esc(summary(s.raw))}</small></span><button type="button" class="btn sm" data-remove="${i}" aria-label="${esc(scopeLabels[s.scope]+' '+s.label)} 빼기">빼기</button></div>`).join(''):'<p class="plc-muted">아직 가져온 RAW가 없어요.</p>';
      syncControls();
    }
    const mergeScopes = all => Object.fromEntries(scopeKeys.map(k=>[k,R.mergeRaw(all.filter(s=>s.scope===k).map(s=>s.raw))]));
    function addRaw(batch){
      mergeScopes([...sources,...batch]);
      sources.push(...batch);
      const refs=batch.reduce((n,s)=>n+count(s.raw,'refs'),0);
      const msg=refs?`키워드 ID 자료 ${num(refs)}행을 읽었어요. 추적 키워드는 추가하지 않았어요. 현재 키워드로 검증하세요.`:'RAW를 추가했어요. 현재 키워드로 다시 검증하세요.';
      mark(msg);renderSources();return msg;
    }
    files.onchange=async()=>{
      const chosen=[...files.files], selected=scope.value;files.value='';if(!chosen.length||busy||!editable())return;
      busyState('read');
      try{
        const batch=[],errors=[];
        for(const [i,file] of chosen.entries()){
          if(!editable())return;
          say(`RAW 읽는 중 · ${num(i+1)} / ${num(chosen.length)}개 · ${file.name}`);
          try {
            if(!file.size||file.size>maximum)throw Error('파일은 30MB 이하로 나눠서 넣어 주세요.');
            if(/\.(xlsx|xlsm)$/i.test(file.name)){
              const workbook=await window.XlsxLite.readFile(file,{raw:true,rejectFormulas:true});
              const parsed=workbook.map(s=>({scope:selected,label:workbook.length===1?file.name:`${file.name} · ${s.name}`,raw:R.parseRaw(s.rows,{allowMaster:false})})).filter(s=>anyRows(s.raw));
              if(!parsed.length)throw Error('머리글이 있는 키워드 또는 소재 표를 찾지 못했어요.');
              batch.push(...parsed);
            } else {
              if(!/\.(csv|tsv|txt)$/i.test(file.name))throw Error('XLSX, XLSM, CSV, TSV 또는 TXT로 넣어 주세요.');
              const parsed=R.parseText(decode(await file.arrayBuffer())), raw=R.parseRaw(parsed.rows,{allowMaster:parsed.delimiter==='\t'});
              if(!anyRows(raw))throw Error('파워링크 키워드 또는 소재 표를 찾지 못했어요.');
              batch.push({scope:selected,label:file.name,raw});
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
      if(!editable()||busy)return;
      if(!input.value.trim()){say('네이버 RAW 표를 먼저 붙여넣어 주세요.','warn');return;}
      try{
        if(input.value.length>maximum)throw Error('표가 너무 커요. 필요한 광고그룹만 나눠서 붙여넣어 주세요.');
        const p=R.parseText(input.value), raw=R.parseRaw(p.rows,{allowMaster:p.delimiter==='\t'});
        if(!anyRows(raw))throw Error('키워드 ID 자료나 광고그룹 ID가 들어 있는 키워드·소재 표가 필요해요.');
        addRaw([{scope:scope.value,label:`붙여넣은 RAW ${nextPaste}`,raw}]);nextPaste++;input.value='';
      }catch(e){say(e.message,'warn');}
    };
    input.oninput=()=>{if(verified)mark('붙여넣은 표가 있어요. 추가한 뒤 다시 검증해 주세요.');};
    $('[data-sources]').onclick=e=>{
      const btn=e.target.closest('[data-remove]');if(!btn||busy||!editable())return;
      const at=Number(btn.dataset.remove);
      sources.splice(at,1);mark(sources.length?'RAW를 뺐어요. 다시 검증해 주세요.':initial());renderSources();
      ($(`[data-remove="${Math.min(at,sources.length-1)}"]`)||files).focus();
    };
    function paint() {
      if(!verified)return;
      const rows=$('[data-filter]').value==='issues'?verified.data.rows.filter(r=>r.status!=='ready'):verified.data.rows;
      const max=Math.max(1,Math.ceil(rows.length/size)); page=Math.max(0,Math.min(page,max-1));
      $('[data-rows]').innerHTML=rows.slice(page*size,(page+1)*size).map(r=>`<tr><td>${esc(deviceLabels[r.dev]||r.dev)}</td><td>${esc(r.kw)}</td><td><span class="plc-badge ${r.status==='ready'?'plc-ready':'plc-warn'}">${esc(r.status==='ready'&&r.manual===true?'직접 입력 적용':labels[r.status]||'확인 필요')}</span></td><td>${esc(r.gid||(r.manual===true?'미확인':''))}</td><td>${r.ids.length>1?`<details><summary>${num(r.ids.length)}개</summary>${r.ids.map(esc).join('<br>')}</details>`:esc(r.ids[0]||'')}</td><td>${esc(r.reason)}</td></tr>`).join('')||'<tr><td colspan="6">표시할 행이 없어요.</td></tr>';
      $('[data-page]').textContent=`${num(page+1)} / ${num(max)} · ${num(rows.length)}행`;
      $('[data-plc-prev]').disabled=page===0;$('[data-plc-next]').disabled=page+1>=max;
    }
    async function validate() {
      if(busy||!editable()||mode()!=='creative')return;
      const ks=items(), devs=devices(), selected=groupValues(devs), sig=verificationKey(), epoch=rev;
      try{
        if(input.value.trim())throw Error('붙여넣은 표는 [붙여넣은 표 추가]로 먼저 넣어 주세요.');
        if(!devs.length)throw Error('아래에서 추적할 기기를 하나 이상 선택해 주세요.');
        const manual=readManual(true);
        if(!ks.length)throw Error('추적할 키워드를 아래 키워드 칸에 넣어 주세요. RAW는 추적 목록에 자동으로 추가되지 않아요.');
        if(!sources.length){const error=reuseError(ks,devs,manual);if(error)throw Error(error);say(initial(),'ok');return;}
        busyState('verify');say('기기별 키워드와 소재 ID 검증 중…');await new Promise(r=>setTimeout(r,0));
        if(!editable()||rev!==epoch||mode()!=='creative')return;
        if(sig!==verificationKey())throw Error('검증 중에 키워드, 기기, 광고그룹 또는 소재 ID가 바뀌었어요. 다시 검증해 주세요.');
        const rawScopes=mergeScopes(sources);
        let data;
        try{
          data=R.resolveDevices(ks,rawScopes,devs,selected,manual);
        }catch(error){
          // 한 기기의 범위 오류 때문에 다른 기기에서 선택할 수 있는 그룹까지 가리지 않아요.
          for(const d of devs){
            try{setOptions(d,R.resolveDevices(ks,rawScopes,[d],{},manual).byDevice[d].groups,selected[d],true);}catch{}
          }
          throw error;
        }
        for(const d of devs)setOptions(d,data.byDevice[d].groups,selected[d]);
        verified={rawScopes,groups:selected,data,sig,rev};
        const passed=data.ready===data.rows.length;
        $('[data-filter]').value=passed?'all':'issues';page=0;resultPane.hidden=false;paint();
        const perDevice=devs.map(d=>`${deviceLabels[d]} ${num(data.byDevice[d].ready)} / ${num(data.byDevice[d].rows.length)}행`).join(' · ');
        say(`검증 통과 ${num(data.ready)} / ${num(data.rows.length)}행 (${perDevice})${passed?' · 저장할 수 있어요.':' · 확인 필요 행을 고치거나 추적 목록에서 빼 주세요.'}${data.ignored?` · 다른 광고 유형 ${num(data.ignored)}행 제외`:''}`,passed?'ok':'warn');
      }catch(e){verified=null;resultPane.hidden=true;say(e.message,'warn');}
      finally{if(alive())busyState('');}
    }
    chooser.onchange=()=>{if(busy==='verify')mark('현재 키워드로 다시 검증해 주세요.');modeChange();};
    for(const d of deviceKeys)groups[d].onchange=()=>mark(`${deviceLabels[d]} 광고그룹이 바뀌었어요. 다시 검증해 주세요.`);
    for(const k of scopeKeys){
      checkManual(k);
      manualFields[k].oninput=()=>{
        const {error}=checkManual(k);
        mark(error?`${scopeLabels[k]} 소재 ID 입력을 확인해 주세요.`:'직접 입력한 소재 ID가 바뀌었어요. 다시 검증해 주세요.',error?'warn':'');
      };
    }
    validateBtn.onclick=validate;$('[data-filter]').onchange=()=>{page=0;paint();};
    $('[data-plc-prev]').onclick=()=>{page--;paint();};$('[data-plc-next]').onclick=()=>{page++;paint();};
    function keywordsChanged(){const sig=itemSig();if(lastItems!==sig){lastItems=sig;mark(sources.length?'키워드가 바뀌었어요. 현재 목록으로 다시 검증해 주세요.':initial());}}
    function devicesChanged(){const sig=JSON.stringify(devices());if(lastDevices!==sig){lastDevices=sig;syncControls();mark(sources.length?'추적할 기기가 바뀌었어요. 다시 검증해 주세요.':initial());}}
    function saveFields(){
      if(mode()==='url')return {matchMode:'url'};
      if(busy)throw Error('RAW를 읽거나 검증 중이에요. 완료 뒤 저장해 주세요.');
      if(input.value.trim())throw Error('아직 붙여넣은 표를 추가하지 않았어요. 추가 후 검증해 주세요.');
      const devs=devices();
      if(!devs.length)throw Error('아래에서 추적할 기기를 하나 이상 선택해 주세요.');
      const manual=readManual(true);
      if(!sources.length){const error=reuseError(items(),devs,manual);if(error)throw Error(error);return {matchMode:'creative',creativeManual:manual};}
      if(!verified||verified.rev!==rev||verified.sig!==verificationKey())throw Error('현재 키워드, 기기, 광고그룹, RAW와 소재 ID로 먼저 검증해 주세요.');
      if(verified.data.ready!==verified.data.rows.length)throw Error('확인되지 않은 키워드가 있어요. 기기별 검증 결과를 확인해 주세요.');
      return {matchMode:'creative',creativeRawScopes:verified.rawScopes,creativeGroups:verified.groups,creativeSignature:verified.data.signature,creativeManual:verified.data.manual};
    }
    for(const d of deviceKeys)setOptions(d,[],oldGroups[d]);
    modeChange();renderSources();say(initial());
    return {saveFields,mode,draftKey:readDraft,keywordsChanged,devicesChanged};
  }
  window.PlCreativeUI={mount};
})();

// 순위 추적 설정의 키워드 → RAW → 소재 ID 검증 UI. 파일은 브라우저에서 읽어요.
(function () {
  'use strict';
  const esc = s => String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const labels = {ready:'검증 통과',missing:'키워드 없음',scope:'그룹 불일치',ambiguous:'그룹 중복',duplicate:'대상 중복',invalid:'입력 오류',conflict:'ID 충돌',inactive:'중지·삭제·검수 확인',noCreative:'소재 없음'};
  const num = v => Number(v).toLocaleString('ko-KR');
  const maximum = 30*1024*1024, size=50;
  function decode(b) {
    const p = new Uint8Array(b);
    if(p[0]===255&&p[1]===254)return new TextDecoder('utf-16le',{fatal:true}).decode(b);
    if(p[0]===254&&p[1]===255)return new TextDecoder('utf-16be',{fatal:true}).decode(b);
    try{return new TextDecoder('utf-8',{fatal:true}).decode(b);}catch{}
    try{return new TextDecoder('euc-kr',{fatal:true}).decode(b);}catch{throw Error('텍스트 글자를 읽을 수 없어요. UTF-8로 저장해 주세요.');}
  }
  function mount(container,{getItems,initialMode='creative',existing=null,urlFields=null,canEdit=()=>true}={}) {
    const R=window.PlCreativeRules, $=s=>container.querySelector(s), alive=()=>container.isConnected;
    const editable=()=>alive()&&canEdit();
    let sources=[], verified=null, busy=false, rev=0, page=0, nextPaste=1;
    const oldKeys=new Set(existing?.matchMode==='creative'?(existing.items||[]).filter(i=>i.creative?.ids?.length).map(i=>R.key(i.kw)):[]);
    container.classList.add('plc-ui');
    container.innerHTML=`<div class="plc-head"><label class="plc-field"><span>추적 기준</span><select id="pfCreativeMode" class="inp"><option value="creative">소재 ID</option><option value="url">기존 URL</option></select></label><p class="plc-note" data-note></p></div>
      <div data-panel hidden><p class="plc-muted">키워드 목록을 붙여넣거나 아래의 키워드 파일을 넣은 뒤, 네이버의 <b>등록 키워드 마스터</b>와 해당 <b>파워링크 소재 마스터</b>를 넣으세요. 키워드·광고그룹 ID·소재 ID가 한 표에 있는 경우 한 개만 넣어도 돼요.</p>
      <div class="plc-source-grid"><label class="plc-field"><span>네이버 RAW 파일</span><input class="inp" type="file" data-files multiple accept=".xlsx,.xlsm,.csv,.tsv,.txt"><small>공식 TSV는 원본 그대로, 엑셀은 머리글을 포함해 주세요.</small></label>
      <div class="plc-field"><label for="pfCreativePaste">네이버 RAW 붙여넣기</label><textarea class="inp" id="pfCreativePaste" rows="3" placeholder="키워드 표나 소재 표를 붙여넣으세요"></textarea><button type="button" class="btn sm plc-self" data-add>붙여넣은 표 추가</button></div></div>
      <div class="plc-sources" data-sources></div>
      <div class="plc-group-row"><label class="plc-field"><span>검증할 광고그룹</span><select class="inp" data-group><option value="">전체 그룹 (중복 시 확인 필요)</option></select></label><button type="button" class="btn pri" data-validate>소재 ID 매칭 검증</button></div>
      <p class="plc-status" data-status role="status"></p>
      <div data-results hidden><div class="plc-group-row"><label>검증 결과 <select class="hsel" data-filter><option value="all">전체</option><option value="issues">확인 필요만</option></select></label></div><div class="plc-table-wrap" tabindex="0" role="region" aria-label="소재 ID 검증 결과"><table class="plc-table"><thead><tr><th scope="col">키워드</th><th scope="col">검증 상태</th><th scope="col">광고그룹 ID</th><th scope="col">소재 ID</th><th scope="col">사유</th></tr></thead><tbody data-rows></tbody></table></div><div class="plc-group-row"><button type="button" class="btn sm" data-plc-prev>이전</button><span data-page></span><button type="button" class="btn sm" data-plc-next>다음</button></div></div></div>`;
    const chooser=$('#pfCreativeMode'), panel=$('[data-panel]'), input=$('#pfCreativePaste'), files=$('[data-files]'), group=$('[data-group]'), status=$('[data-status]'), resultPane=$('[data-results]');
    chooser.value=initialMode==='creative'?'creative':'url';
    const mode=()=>chooser.value, items=()=>getItems()||[], itemSig=()=>JSON.stringify(items().map(i=>R.key(i.kw)));
    const say=(msg,tone='')=>{status.textContent=msg;status.dataset.tone=tone;};
    const readDraft=()=>JSON.stringify([mode(),rev,group.value,Boolean(input.value.trim())]);
    function initial(){return oldKeys.size?`${num(oldKeys.size)}개 키워드의 이전 검증 결과가 있어요. 소재 변경이나 새 키워드는 새 RAW로 검증하세요.`:'RAW를 넣고 소재 ID 매칭 검증을 실행하세요.';}
    function modeChange(){
      const byUrl=mode()==='url';
      panel.hidden=byUrl;
      urlFields?.classList.toggle('hidden',!byUrl);
      $('[data-note]').textContent=byUrl?'이전처럼 광고의 표시 URL과 비교해요.':'검색 결과의 소재 ID만 비교해요. 입력한 URL은 순위 판정에 사용하지 않아요.';
    }
    function mark(msg='RAW 또는 그룹이 바뀌었어요. 다시 검증해 주세요.') {verified=null;resultPane.hidden=true;rev++;say(msg);}
    function renderSources(){
      $('[data-sources]').innerHTML=sources.length?sources.map((s,i)=>`<span class="plc-chip">${esc(s.label)} <button type="button" class="btn sm" data-remove="${i}" aria-label="${esc(s.label)} 빼기">빼기</button></span>`).join(''):'<p class="plc-muted">아직 가져온 RAW가 없어요.</p>';
    }
    function busyState(on){busy=on;container.setAttribute('aria-busy',String(on));for(const el of [files,$('[data-add]'),$('[data-validate]')])el.disabled=on;}
    function addRaw(batch){R.mergeRaw([...sources,...batch].map(x=>x.raw));sources.push(...batch);mark('RAW를 추가했어요. 현재 키워드로 다시 검증하세요.');renderSources();}
    function anyRows(raw){return raw&&(raw.keywords.length||raw.ads.length||raw.pairs.length);}
    files.onchange=async()=>{
      const chosen=[...files.files];files.value='';if(!chosen.length||busy||!editable())return;
      mark();busyState(true);
      try{
        const batch=[];
        for(const [i,file] of chosen.entries()){
          if(!editable())return;
          say(`RAW 읽는 중 · ${num(i+1)} / ${num(chosen.length)}개 · ${file.name}`);
          try {
            if(!file.size||file.size>maximum)throw Error('파일은 30MB 이하로 나눠서 넣어 주세요.');
            if(/\.(xlsx|xlsm)$/i.test(file.name)){
              const workbook=await window.XlsxLite.readFile(file,{raw:true,rejectFormulas:true});
              const parsed=workbook.map(s=>({label:workbook.length===1?file.name:`${file.name} · ${s.name}`,raw:R.parseRaw(s.rows,{allowMaster:false})})).filter(s=>anyRows(s.raw));
              if(!parsed.length)throw Error('머리글이 있는 키워드 또는 소재 표를 찾지 못했어요.');
              batch.push(...parsed);
            } else {
              if(!/\.(csv|tsv|txt)$/i.test(file.name))throw Error('XLSX, CSV, TSV 또는 TXT로 넣어 주세요.');
              const parsed=R.parseText(decode(await file.arrayBuffer())), raw=R.parseRaw(parsed.rows,{allowMaster:parsed.delimiter==='\t'});
              if(!anyRows(raw))throw Error('파워링크 키워드 또는 소재 표를 찾지 못했어요.');
              batch.push({label:file.name,raw});
            }
          }catch(e){throw Error(file.name+': '+e.message);}
        }
        if(editable()) addRaw(batch);
      }catch(e){if(alive())say(e.message,'warn');}
      finally{if(alive())busyState(false);}
    };
    $('[data-add]').onclick=()=>{
      if(!editable()||busy)return;
      if(!input.value.trim()){say('네이버 RAW 표를 먼저 붙여넣어 주세요.','warn');return;}
      try{
        if(input.value.length>maximum)throw Error('표가 너무 커요. 필요한 광고그룹만 나눠서 붙여넣어 주세요.');
        const p=R.parseText(input.value), raw=R.parseRaw(p.rows,{allowMaster:p.delimiter==='\t'});
        if(!anyRows(raw))throw Error('광고그룹 ID와 키워드 또는 소재 ID가 들어 있는 표가 필요해요.');
        addRaw([{label:`붙여넣은 RAW ${nextPaste++}`,raw}]);input.value='';
      }catch(e){say(e.message,'warn');}
    };
    $('[data-sources]').onclick=e=>{const btn=e.target.closest('[data-remove]');if(!btn||busy||!editable())return;sources.splice(Number(btn.dataset.remove),1);mark();renderSources();};
    function paint() {
      if(!verified)return;
      const rows=$('[data-filter]').value==='issues'?verified.data.rows.filter(r=>r.status!=='ready'):verified.data.rows;
      const max=Math.max(1,Math.ceil(rows.length/size)); page=Math.max(0,Math.min(page,max-1));
      $('[data-rows]').innerHTML=rows.slice(page*size,(page+1)*size).map(r=>`<tr><td>${esc(r.kw)}</td><td><span class="plc-badge ${r.status==='ready'?'plc-ready':'plc-warn'}">${esc(labels[r.status]||'확인 필요')}</span></td><td>${esc(r.gid||'')}</td><td>${r.ids.length>1?`<details><summary>${num(r.ids.length)}개</summary>${r.ids.map(esc).join('<br>')}</details>`:esc(r.ids[0]||'')}</td><td>${esc(r.reason)}</td></tr>`).join('')||'<tr><td colspan="5">표시할 행이 없어요.</td></tr>';
      $('[data-page]').textContent=`${num(page+1)} / ${num(max)} · ${num(rows.length)}행`;
      $('[data-plc-prev]').disabled=page===0;$('[data-plc-next]').disabled=page+1>=max;
    }
    async function validate() {
      if(busy||!editable()||mode()!=='creative')return;
      const sig=itemSig(), epoch=rev, previous=group.value || (!group.dataset.explicit?existing?.creativeGroup||'':'');
      try{
        if(input.value.trim())throw Error('붙여넣은 표는 [붙여넣은 표 추가]로 먼저 넣어 주세요.');
        if(!sources.length)throw Error('키워드 및 소재 RAW를 넣어 주세요.');
        busyState(true);say('키워드와 소재 ID 검증 중…');await new Promise(r=>setTimeout(r,0));
        if(!editable()||rev!==epoch||mode()!=='creative')return;
        if(sig!==itemSig())throw Error('검증 중에 키워드가 바뀌었어요. 다시 검증해 주세요.');
        const raw=R.mergeRaw(sources.map(s=>s.raw)), first=R.resolve(items(),raw,'');
        group.replaceChildren(new Option('전체 그룹 (중복 시 확인 필요)',''),...first.groups.map(g=>new Option(g.name?`${g.name} (${g.id})`:g.id,g.id)));
        if(previous&&!first.groups.some(g=>g.id===previous)){group.dataset.explicit='yes';throw Error('이전 광고그룹이 새 RAW에 없어요. 광고그룹을 다시 고르고 검증해 주세요.');}
        group.value=previous;
        const data=previous?R.resolve(items(),raw,previous):first;
        verified={raw,group:previous,data,sig,rev};
        $('[data-filter]').value=data.ready===data.rows.length?'all':'issues';page=0;resultPane.hidden=false;paint();
        say(`검증 통과 ${num(data.ready)}개 / 대상 ${num(data.rows.length)}개${data.ready===data.rows.length?' · 저장할 수 있어요.':' · 확인 필요 행을 고치거나 목록에서 빼 주세요.'}${data.ignored?` · 다른 광고 유형 ${num(data.ignored)}행 제외`:''}`,data.ready===data.rows.length?'ok':'warn');
      }catch(e){verified=null;resultPane.hidden=true;say(e.message,'warn');}
      finally{if(alive())busyState(false);}
    }
    chooser.onchange=modeChange; group.onchange=()=>{group.dataset.explicit='yes';mark();};
    $('[data-validate]').onclick=validate;$('[data-filter]').onchange=()=>{page=0;paint();};
    $('[data-plc-prev]').onclick=()=>{page--;paint();};$('[data-plc-next]').onclick=()=>{page++;paint();};
    function keywordsChanged(){if(verified&&verified.sig!==itemSig())mark('키워드가 바뀌었어요. 현재 목록으로 다시 검증해 주세요.');}
    function saveFields(){
      if(mode()==='url')return {matchMode:'url'};
      if(busy)throw Error('RAW를 읽거나 검증 중이에요. 완료 뒤 저장해 주세요.');
      if(input.value.trim())throw Error('아직 붙여넣은 표를 추가하지 않았어요. 추가 후 검증해 주세요.');
      if(!sources.length&&items().length&&items().every(i=>oldKeys.has(R.key(i.kw))))return {matchMode:'creative'};
      if(!verified||verified.rev!==rev||verified.sig!==itemSig()||verified.group!==group.value)throw Error('현재 키워드와 RAW로 소재 ID 매칭 검증을 먼저 진행해 주세요.');
      if(verified.data.ready!==verified.data.rows.length)throw Error('확인되지 않은 키워드가 있어요. 검증 결과를 확인해 주세요.');
      return {matchMode:'creative',creativeRaw:verified.raw,creativeGroup:verified.group,creativeSignature:verified.data.signature};
    }
    modeChange();renderSources();say(initial());
    return {saveFields,mode,draftKey:readDraft,keywordsChanged};
  }
  window.PlCreativeUI={mount};
})();

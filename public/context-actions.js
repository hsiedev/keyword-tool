// 기존 삭제 동작을 행·카드 우클릭에서도 사용. 텍스트 입력과 실제 링크의 메뉴는 그대로 둬요.
(() => {
  const menus = [];
  const menu = document.createElement('div');
  menu.className='ctx hidden'; menu.id='itemContext'; menu.setAttribute('role','menu'); menu.setAttribute('aria-label','항목 메뉴');
  document.body.append(menu);
  let opener = null;
  const skip = el => !!el?.closest?.('textarea,select,input:not([type=checkbox]):not([type=radio]),[contenteditable]:not([contenteditable=false]),a[href]:not([href="#"])');
  const present = el => !!el?.isConnected && !!el.getClientRects().length;
  const close = (focus=false) => {
    if(menu.classList.contains('hidden'))return;
    menu.classList.add('hidden'); const target=opener; opener=null;
    if(focus && present(target) && !menu.contains(target))target.focus({preventScroll:true});
  };
  function open(event, owner, actions) {
    if(event.defaultPrevented || skip(event.target) || !actions.length || !present(owner))return false;
    event.preventDefault(); close();
    document.querySelectorAll('.ctx:not(.hidden)').forEach(el=>el.classList.add('hidden'));
    opener=event.target.closest('button,a,input,[tabindex]') || (owner.tabIndex>=0?owner:document.activeElement);
    menu.replaceChildren(...actions.map(({label,run})=>{
      const btn=document.createElement('button'); btn.type='button'; btn.className='danger'; btn.textContent=label; btn.setAttribute('role','menuitem');
      btn.onclick=()=>{close(true);if(present(owner))Promise.resolve().then(run).catch(e=>window.toast?.(e.message||'작업을 완료하지 못했어요','warn'));};
      return btn;
    }));
    menu.classList.remove('hidden');
    const rect=owner.getBoundingClientRect();
    const x=event.clientX||rect.left, y=event.clientY||rect.bottom;
    menu.style.left=Math.max(4,Math.min(x,window.innerWidth-menu.offsetWidth-6))+'px';
    menu.style.top=Math.max(4,Math.min(y,window.innerHeight-menu.offsetHeight-6))+'px';
    menu.firstElementChild?.focus({preventScroll:true});
    return true;
  }
  const register=(selector,actions)=>menus.push({selector,actions});
  function dispatch(event){
    if(event.defaultPrevented || skip(event.target))return;
    const list=menus.map(x=>({...x,el:event.target.closest?.(x.selector)})).filter(x=>x.el);
    // 더 안쪽의 삭제 가능 항목을 우선: 이미지 → 소재 → 광고그룹.
    list.sort((a,b)=>a.el===b.el?0:a.el.contains(b.el)?1:b.el.contains(a.el)?-1:0);
    for(const {el,actions} of list) if(open(event,el,actions(el,event)||[]))return;
    close();
  }
  document.addEventListener('contextmenu',dispatch);
  document.addEventListener('pointerdown',e=>{if(!menu.contains(e.target))close();},true);
  document.addEventListener('click',e=>{if(!menu.contains(e.target))close();},true);
  document.addEventListener('scroll',e=>{if(!menu.contains(e.target))close();},{capture:true,passive:true});
  window.addEventListener('resize',()=>close());
  document.addEventListener('keydown',e=>{
    if(!menu.classList.contains('hidden')){
      if(e.key==='Escape'){e.preventDefault();close(true);return;}
      if(e.key==='Tab'){close(true);return;}
      if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){
        e.preventDefault();const buttons=[...menu.children], i=buttons.indexOf(document.activeElement),n=buttons.length;
        buttons[e.key==='Home'?0:e.key==='End'?n-1:(i+(e.key==='ArrowDown'?1:-1)+n)%n]?.focus({preventScroll:true});
      }
      return;
    }
    if(e.key==='ContextMenu' || (e.shiftKey&&e.key==='F10'))dispatch(e);
  });
  const action=(label,run)=>[{label,run}];
  function button(selector,label,confirmText){
    return el=>{
      const target=el.querySelector(selector);
      if(!target||target.matches(':disabled,[aria-disabled=true]'))return [];
      return action(label,async()=>{
        if(confirmText&&!await window.uiConfirm(confirmText,{danger:true}))return;
        if(target.isConnected&&!target.matches(':disabled,[aria-disabled=true]'))target.click();
      });
    };
  }
  register('#aiSources .src-row',button('[data-rm]','저장 목록 삭제'));
  register('#dsaved .src-row',button('[data-srm]','저장 목록 삭제'));
  register('#dupView .dfile',button('[data-rm]','불러온 파일 제거','이 파일을 현재 중복 검사에서 뺄까요? 원본 파일은 그대로예요.'));
  register('#aiFbLog .fb-turn',button('[data-fbx]','이 의견 삭제','이 의견을 이 작업에서 지울까요?'));
  register('#bidSide .bid-history',button('[data-case-del]','입찰 검토 내역 삭제'));
  register('#mockView tr',el=>el.querySelector('[data-gdel]')?button('[data-gdel]','광고그룹 삭제')(el):button('[data-del]','광고 소재 삭제')(el));
  register('#mockView .mk-img-i',button('[data-imgdel]','이미지 제거','이 목업에서 이미지를 뺄까요? 원본 파일은 그대로예요.'));
  register('#mockView .mk-f.row',el=>el.querySelector(':scope > [data-tdel]')?button(':scope > [data-tdel]','제목 삭제','이 제목을 지울까요?')(el):el.querySelector(':scope > [data-ddel]')?button(':scope > [data-ddel]','설명 삭제','이 설명을 지울까요?')(el):button(':scope > [data-ldel]','이 링크 삭제','이 링크를 지울까요?')(el));
  register('#mockView .mk-li',button(':scope > .mk-li-h > [data-ldel]','이 항목 삭제','이 항목을 지울까요?'));
  register('#mockView .mk-xrow',button(':scope > .mk-xh > [data-xdel]','확장소재 삭제','이 확장소재를 지울까요?'));
  register('#g-kp .g-kp-stat',button('[data-a="kp-clear"]','가져온 플래너 데이터 모두 지우기'));
  register('#asRecent .rk, #histPanel .hrow[data-kw]',el=>{
    const kw=el.dataset.rk??el.dataset.kw, key=window.__MODE?.get()==='google'?'gHistory':'kwHistory';
    if(!kw)return [];
    return action('이 검색 기록 삭제',async()=>{
      if(!await window.uiConfirm('‘'+kw+'’ 검색 기록만 삭제할까요?',{danger:true}))return;
      const rows=JSON.parse(localStorage.getItem(key)||'[]');
      localStorage.setItem(key,JSON.stringify(rows.filter(row=>row.kw!==kw)));
      window.renderHist?.(); window.__LAYOUT?.sync();
    });
  });
  window.ContextActions={register,open};
})();

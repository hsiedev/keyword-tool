// AI 결과는 표나 행을 통째로 교체하지 않고, 키워드와 열 ID로 바뀐 셀만 반영해요.
(function () {
  const states = new WeakMap();
  const act = ['data-sel', 'data-go', 'data-x', 'data-undec', 'data-mix1'];
  const control = (el) => act.find(a => el?.hasAttribute(a));

  function snapshot(table, scope, keepAnchor = true) {
    const doc = table.ownerDocument, win = doc.defaultView, wrap = table.parentElement;
    const same = states.get(table)?.scope === scope;
    const active = table.contains(doc.activeElement) ? doc.activeElement : null;
    const row = active?.closest('tr[data-ai-row]');
    const state = { table, wrap, win, left:wrap.scrollLeft, top:wrap.scrollTop, active:same ? active : null, rowKey:row?.dataset.aiRow, action:control(active) };
    if (same) state.picked = table.tBodies[0]?.querySelector('.fp-on');
    if (!same || !keepAnchor || !table.getClientRects().length) return state;
    const outer=wrap.getBoundingClientRect(), header=table.tHead?.getBoundingClientRect().bottom ?? outer.top;
    const limit=Math.max(0,outer.top,header), end=Math.min(win.innerHeight,outer.bottom);
    if (limit >= end) return state;
    const visible = (r) => { if (!r) return false; const p=r.getBoundingClientRect(); return p.bottom>limit && p.top<end; };
    const body = table.tBodies[0];
    let anchor = visible(row) ? row : state.picked;
    if (!visible(anchor) && body?.rows.length) {
      // 첫 가시 행까지 이진 탐색. 화면 밖 수천 행을 모두 측정하지 않아요.
      let lo=0, hi=body.rows.length;
      while (lo<hi) { const mid=(lo+hi)>>1; if (body.rows[mid].getBoundingClientRect().bottom>limit) hi=mid; else lo=mid+1; }
      anchor=body.rows[lo];
    }
    if (visible(anchor) && anchor.hasAttribute('data-ai-row')) { state.anchor=anchor; state.anchorTop=anchor.getBoundingClientRect().top; }
    return state;
  }

  function restore(state, rowMap) {
    const {table,wrap,win,active,action,rowKey,anchor,anchorTop}=state;
    const doc=table.ownerDocument;
    if (active && doc.activeElement!==active && (doc.activeElement===doc.body || doc.activeElement==null)) {
      const target=active.isConnected ? active : action ? rowMap.get(rowKey)?.el.querySelector('['+action+']') : null;
      target?.focus({preventScroll:true});
    }
    if (Math.abs(wrap.scrollLeft-state.left)>1) wrap.scrollLeft=state.left;
    if (Math.abs(wrap.scrollTop-state.top)>1) wrap.scrollTop=state.top;
    if (anchor?.isConnected) {
      let shift=anchor.getBoundingClientRect().top-anchorTop;
      if (Math.abs(shift)>1 && wrap.scrollHeight>wrap.clientHeight+1) {
        wrap.scrollTop+=shift;
        shift=anchor.getBoundingClientRect().top-anchorTop;
      }
      if (Math.abs(shift)>1) win.scrollBy({top:shift,behavior:'instant'});
    }
  }

  function paint(table, model, saved) {
    const doc = table.ownerDocument;
    let state = states.get(table);
    if (!state) {
      table.innerHTML=model.header+'<tbody></tbody>';
      state={scope:model.scope, rows:new Map(), scratch:doc.createElement('tbody')};
      states.set(table,state);
    }
    const head=table.tHead.rows[0], body=table.tBodies[0];
    const cols=Array.from(head.cells,c=>c.dataset.aiCol);
    for(const th of head.cells) {
      const key=th.dataset.k;
      if (!key) continue;
      const on=key===model.sortKey, arrow=on?(model.sortDir<0?'▼':'▲'):'↕';
      th.classList.toggle('sorted',on);
      if (key==='verify' && th.firstChild.nodeValue!==model.heading) th.firstChild.nodeValue=model.heading;
      if (th.lastElementChild.textContent!==arrow) th.lastElementChild.textContent=arrow;
    }
    const keep=state.scope===model.scope;
    const old=keep?state.rows:new Map();
    const next=new Map();
    if (!keep) body.replaceChildren();
    state.scope=model.scope;
    let number=0;
    for (const item of model.rows) {
      let row=old.get(item.key);
      if (!row || item.html!==row.html) {
        state.scratch.innerHTML=item.html;
        const canonical=state.scratch.rows[0];
        if (!row) {
          const el=doc.createElement('tr');
          el.dataset.aiRow=item.key;
          const cells=new Map(Array.from(canonical.cells,c=>[c.dataset.aiCol,c]));
          cols.forEach(key=>el.appendChild(cells.get(key)));
          row={el,cells,html:item.html};
        } else {
          for(const newCell of canonical.cells) {
            const key=newCell.dataset.aiCol, cell=row.cells.get(key);
            if (key!=='check' && key!=='rowNumber' && cell.innerHTML!==newCell.innerHTML) cell.innerHTML=newCell.innerHTML;
          }
          row.html=item.html;
        }
      }
      const cb=row.cells.get('check').firstElementChild;
      if (cb.checked!==item.checked) cb.checked=item.checked;
      const n=String(++number), num=row.cells.get('rowNumber');
      if (num.textContent!==n) num.textContent=n;
      next.set(item.key,row);
    }
    state.rows=next;
    for (const [key,row] of old) if (!next.has(key)) row.el.remove();
    if (next.size) {
      body.querySelector('[data-ai-empty]')?.remove();
      let cursor=body.firstElementChild;
      for (const {el} of next.values()) {
        if (el===cursor) cursor=cursor.nextElementSibling;
        else if (el.parentElement===body && typeof body.moveBefore==='function') body.moveBefore(el,cursor);
        else body.insertBefore(el,cursor);
      }
    } else {
      let empty=body.querySelector('[data-ai-empty]');
      if (!empty) { empty=body.insertRow(); empty.dataset.aiEmpty=''; const cell=empty.insertCell(); cell.colSpan=cols.length; cell.className='l muted'; cell.style.padding='24px'; }
      if (empty.cells[0].textContent!==model.empty) empty.cells[0].textContent=model.empty;
    }
    if (saved) {
      window.FocusPick?.keepRow(table,saved.picked);
      restore(saved,next);
    }
  }
  window.AiTableView = {snapshot,paint};
})();

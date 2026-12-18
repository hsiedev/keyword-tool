// 파워링크 소재 검증: 브라우저 미리보기와 서버 저장이 같은 규칙을 사용해요.
(function () {
  'use strict';
  const LIMIT = 100000;
  const text = x => typeof x === 'string' || typeof x === 'number' ? String(x).trim() : '';
  // 키워드 키는 kw-key.js의 K1U (NFC · 띄어쓰기·보이지 않는 문자 제거 · 대문자). 예전부터 저장된 대문자 키와 그대로 맞아요 (2026-12-11 재설계 Phase 0)
  const KwKey = typeof module !== 'undefined' && module.exports ? require('./kw-key.js') : window.KwKey;
  const key = x => KwKey.k1u(text(x));
  const head = x => text(x).replace(/^\ufeff/,'').replace(/[（(].*$/,'').replace(/[\s_\-/]/g,'').toLowerCase();
  const codes={grp:/^grp-a[0-9]{3}-[0-9]{2}-[a-z0-9]{1,20}$/,nkw:/^nkw-a[0-9]{3}-[0-9]{2}-[a-z0-9]{1,20}$/,nad:/^nad-a[0-9]{3}-[0-9]{2}-[a-z0-9]{1,20}$/};
  const knownId = (x,prefix) => typeof x === 'string' && codes[prefix].test(x);
  const validGid = x => knownId(x,'grp') && x.startsWith('grp-a001-01-');
  const validKid = x => knownId(x,'nkw') && x.startsWith('nkw-a001-01-');
  const validAdId = x => knownId(x,'nad') && x.startsWith('nad-a001-01-');
  const literal = x => typeof x === 'string' && !!key(x) && x.length <= 300 && !/[\x00-\x1f\x7f\ufffd]/.test(x);
  const blank = x => !text(x) || /^(?:-|null)$/i.test(text(x));
  // RAW 금액은 경쟁 예상치가 아니라 파일에 명시된 원 단위 정수만 사용한다.
  const bidIssues = {group:'그룹 기본 입찰가 금액 미확인', conflict:'RAW 입찰가가 서로 달라요', invalid:'RAW 입찰가 형식을 확인해 주세요', missing:'기존 입찰가 금액 미확인'};
  const validRawBid = n => Number.isSafeInteger(n) && n >= 0 && n <= 100000;
  const rawBidText = v => {
    const s=text(v);
    if(!/^(?:₩\s*)?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.0+)?(?:\s*원)?$/.test(s))return null;
    const n=Number(s.replace(/[,₩원\s]/g,''));
    return validRawBid(n)?n:null;
  };
  const groupTypes=['기본','기본입찰가','그룹','그룹입찰가','광고그룹','광고그룹입찰가'];
  const individualTypes=['키워드','키워드입찰가','개별','개별입찰가','keyword','individual'];
  function readBids(values, groupFlags=[], typeCells=[]) {
    const set=new Set();
    let individual=false;
    for(const v of groupFlags){
      if(blank(v))continue;
      const k=head(v);
      if(['1','true','y','yes','on','사용','사용함','적용','기본입찰가사용'].includes(k))set.add('group');
      else if(['0','false','n','no','off','미사용','사용안함','미적용','개별입찰가사용'].includes(k))individual=true;
      else set.add('invalid');
    }
    const types=[...new Set(typeCells.filter(v=>!blank(v)).map(v=>groupTypes.includes(head(v))?'group':individualTypes.includes(head(v))?'individual':'invalid'))];
    if(types.includes('invalid')||types.length>1||((types[0]==='individual'||individual)&&set.has('group'))||(types[0]==='group'&&individual))return {rawBidIssue:'invalid'};
    if(set.has('invalid'))return {rawBidIssue:'invalid'};
    // 마스터의 키워드 개별 금액과 광고관리 파일에서 '기본'으로 표시한 금액을 구분한다.
    if(set.has('group')&&types[0]!=='group')return {rawBidIssue:'group'};
    set.clear();
    for(const v of values){if(!blank(v))set.add(rawBidText(v)??'invalid');}
    if(types[0]==='group'){
      if(!set.size)return {rawBidIssue:'group'};
      if([...set].some(validRawBid))set.add('group-display');
    }
    return bidResult(set);
  }
  function addBid(set, row) {
    if(Object.hasOwn(row,'rawBid'))set.add(validRawBid(row.rawBid)?row.rawBid:'invalid');
    if(Object.hasOwn(row,'rawBidIssue'))set.add(Object.hasOwn(bidIssues,row.rawBidIssue)?row.rawBidIssue:'invalid');
    if(row.rawBidKind==='group-display'&&validRawBid(row.rawBid))set.add('group-display');
  }
  function bidResult(...values) {
    const set=new Set(values.flatMap(v=>v?[...v]:[])), shownGroup=set.delete('group-display');
    if(shownGroup&&[...set].some(validRawBid))set.delete('group'); // 동일 키워드 ID의 명시된 그룹 표시 금액으로 보완
    if(!set.size)return {};
    const value=set.size===1?set.values().next().value:'conflict';
    return validRawBid(value)?{rawBid:value,...(shownGroup?{rawBidKind:'group-display'}:{})}:{rawBidIssue:value};
  }
  const types = ['keywords','ads','pairs','refs'];
  const nil = () => ({keywords:[],ads:[],pairs:[],refs:[],ignored:0});
  const DEV = {pc:'PC',mo:'모바일'};
  const SCOPES=['shared','pc','mo'], SCOPE_NAMES={shared:'공통',pc:'PC 전용',mo:'모바일 전용'};
  const MANUAL_LIMIT=5;
  function manualList(ids){
    if(!Array.isArray(ids))throw Error('소재 ID를 텍스트로 입력해 주세요.');
    if(ids.length>MANUAL_LIMIT)throw Error(`소재 ID는 한 칸에 최대 ${MANUAL_LIMIT}개까지 입력할 수 있어요.`);
    if(![...ids].every(validAdId))throw Error('파워링크 소재 ID(nad-a001-01-…)만 입력해 주세요. 키워드 ID나 주소는 사용할 수 없어요.');
    if(new Set(ids).size!==ids.length)throw Error('같은 소재 ID가 한 칸에 두 번 들어 있어요. 중복을 빼 주세요.');
    return [...ids].sort();
  }
  function parseManualIds(value){
    if(typeof value!=='string'||value.length>2048)throw Error('소재 ID만 한 줄에 하나씩, 최대 5개까지 입력해 주세요.');
    const list=value.trim().split(/[\s,]+/u).filter(Boolean);
    if(value.trim()&&!list.length)throw Error('소재 ID를 확인해 주세요.');
    return manualList(list);
  }
  function normalizeManual(raw={}){
    if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).some(s=>!SCOPES.includes(s)))throw Error('소재 ID 입력 범위를 확인해 주세요.');
    const out={};
    for(const s of SCOPES){
      if(!Object.hasOwn(raw,s))continue;
      try{const ids=manualList(raw[s]);if(ids.length)out[s]=ids;}
      catch(e){throw Error(`${SCOPE_NAMES[s]}: ${e.message}`);}
    }
    return out;
  }
  const colNames = {
    kw:['키워드','등록키워드','키워드명','등록키워드명','등록키워드이름','adkeyword','keyword','keywordname'],
    gid:['광고그룹id','광고그룹고유id','adgroupid','nccadgroupid'],
    kid:['등록키워드id','키워드id','키워드고유id','adkeywordid','keywordid','ncckeywordid'],
    id:['소재id','광고소재id','소재고유id','광고id','adid','nccadid','adcreativeid'],
    cid:['커스터머id','고객id','광고주id','광고계정id','customerid','custid'],
    name:['광고그룹','광고그룹명','광고그룹이름','adgroupname'],
    on:['onoff','사용여부','사용상태','상태'],
    kwOn:['키워드onoff','키워드상태','키워드사용여부','등록키워드상태'],
    adOn:['소재onoff','소재상태','소재사용여부','광고소재상태'],
    del:['deltm','삭제일시','삭제일','삭제시간','삭제시각'],
    inspect:['광고키워드검수상태','키워드검수상태','소재검수상태','검수상태','adkeywordinspectstatus','adcreativeinspectstatus'],
    bid:['입찰가','키워드입찰가','등록키워드입찰가','기존입찰가','현재입찰가','bid','bidamt','bidamount','adkeywordbidamount','keywordbidamount'],
    groupBid:['기본입찰가사용','기본입찰가사용여부','그룹입찰가사용','그룹입찰가사용여부','광고그룹입찰가사용','광고그룹입찰가사용여부','usingadgroupbidamount','usegroupbidamt','usegroupbidamount'],
    bidType:['입찰가유형','bidtype'],
  };
  function columns(row) {
    const names=Array.from(row ?? [],head);
    return Object.fromEntries(Object.entries(colNames).map(([col,keys])=>[col,names.flatMap((x,i)=>keys.includes(x)?[i]:[])]));
  }
  const refHeader = c => !c.gid.length && !c.id.length && c.kw.length && c.kid.length;
  const hasHeader = c => (c.gid.length && (c.kw.length || c.id.length)) || refHeader(c);
  const isHeader = row => Boolean(hasHeader(columns(row)));
  const badRow = (line, reason) => Error(`RAW ${line}행: ${reason}`);

  function parseText(source) {
    const input=String(source ?? '').replace(/^\ufeff/,'');
    const delimiter=input.split(/\r\n|\r|\n/,20).some(l=>l.includes('\t'))?'\t':',';
    const rows=[]; let row=[], value='', quoted=false, ended=false;
    const cell=()=>{row.push(value);value='';ended=false;};
    const line=()=>{cell();rows.push(row);row=[];};
    for(let i=0;i<input.length;i++) {
      const c=input[i];
      if(quoted){if(c==='"'){if(input[i+1]==='"'){value+='"';i++;}else{quoted=false;ended=true;}}else value+=c;continue;}
      if(c===delimiter){cell();continue;}
      if(c==='\r'||c==='\n'){if(c==='\r'&&input[i+1]==='\n')i++;line();continue;}
      if(ended && /\s/.test(c))continue;
      if(ended)throw Error('닫는 따옴표 뒤에 열 구분자가 없어요. 원본 표를 다시 확인해 주세요.');
      if(c==='"'&&!value){quoted=true;continue;}
      value+=c;
    }
    if(quoted)throw Error('닫히지 않은 따옴표가 있어요. 원본 표를 다시 확인해 주세요.');
    if(row.length||value||ended)line();
    return {rows,delimiter};
  }
  const HOLD=new Set(['deleted','off','pending','unknown']);
  function state({on,inspect,del},official=false) {
    if(!blank(del))return 'deleted';
    const v=head(on);
    if(!blank(on)) {
      if(v.startsWith('중지:')||['off','중지','일시중지','사용중지','꺼짐','정지','미사용','비노출','노출제한','삭제'].includes(v)||(official&&v==='1'))return 'off';
      if(['검토중','심사중','보류','등록보류','승인대기','검수중'].includes(v))return 'pending';
      if(!['on','노출가능','노출중','운영중','사용','사용중','켜짐','활성'].includes(v)&&!(official&&v==='0'))return 'unknown';
    }
    const w=head(inspect);
    if(!blank(inspect)) {
      if(['10','40','underreview','pending','검토중','심사중','승인대기','보류','등록보류','검수중','승인거절'].includes(w))return 'pending';
      if(!['20','30','approved','limitedapproved','승인','승인완료','제한승인','검수완료','노출가능'].includes(w))return 'unknown';
    }
    return blank(on)&&blank(inspect)?'':'ok';
  }
  function parseRaw(rows, {allowMaster=true}={}) {
    if(!Array.isArray(rows))throw Error('RAW 표를 읽을 수 없어요.');
    const first=rows.findIndex(r=>r?.some(x=>text(x)));
    if(first<0)return null;
    const mark=rows.slice(0,50).map(columns).findIndex(hasHeader);
    const out=nil();
    const emit=(r,line,mode)=>{
      const {gid,kid,id,kw,cid,name,ks,as,bid}=r;
      if(mode==='ref'){
        if(!knownId(kid,'nkw')||!literal(kw)||(cid&&!/^\d{1,20}$/.test(cid)))throw badRow(line,'키워드 목록의 키워드와 키워드 ID를 확인해 주세요.');
        if(!validKid(kid)){out.ignored++;return;}
        out.refs.push({kw,kid,cid,state:ks,...bid});
        return;
      }
      const isKw = mode!=='ad', isAd = mode!=='kw';
      if(!knownId(gid,'grp')||(isKw&&kid&&!knownId(kid,'nkw'))||(isAd&&!knownId(id,'nad'))||(isKw&&!literal(kw))||(cid&&!/^\d{1,20}$/.test(cid))) throw badRow(line,'광고그룹·키워드·소재 ID 또는 키워드를 확인해 주세요.');
      if(!validGid(gid)||(isKw&&kid&&!validKid(kid))||(isAd&&!validAdId(id))) {out.ignored++;return;}
      const data={gid,cid,name};
      if(mode==='kw')out.keywords.push({...data,kid,kw,state:ks,...bid});
      else if(mode==='ad')out.ads.push({...data,id,state:as});
      else out.pairs.push({...data,kid,kw,id,kstate:ks,astate:as,...bid});
    };
    if(mark>=0){
      if(rows.slice(0,mark).some(r=>r?.some(v=>/7\s*행부터\s*입력값/.test(text(v))))) throw Error('수정용 CSV 양식이 아닌 네이버 RAW를 넣어 주세요.');
      const c=columns(rows[mark]);
      if(Object.entries(c).some(([k,a])=>k!=='bid'&&k!=='groupBid'&&a.length>1))throw badRow(mark+1,'같은 항목의 머리글이 여러 열에 있어요. 사용할 열 하나만 남겨 주세요.');
      const mode=refHeader(c)?'ref':c.kw.length?(c.id.length?'pair':'kw'):'ad';
      const keywordOnly=mode==='kw'||mode==='ref';
      const sharedOn=head(rows[mark][c.on[0]])==='onoff';
      const kwOfficial=head(rows[mark][c.kwOn[0]])==='키워드onoff';
      const adOfficial=head(rows[mark][c.adOn[0]])==='소재onoff';
      for(let i=mark+1;i<rows.length;i++) {
        const row=rows[i];if(!row?.some(x=>text(x)))continue;
        const val=(k)=>text(row[c[k][0]]);
        if(!val('gid')&&!val('kid')&&!val('id')&&/^(?:총합계|합계|총계|키워드[\d,]+개결과)$/.test(val('kw').replace(/\s+/g,'')))continue;
        if(c.kw.length&&typeof row[c.kw[0]]!=='string')throw badRow(i+1,'키워드는 숫자 셀이 아닌 텍스트로 저장해 주세요.');
        if(c.kid.length&&mode!=='ad'&&!val('kid'))throw badRow(i+1,'키워드 ID 열이 있는데 값이 비었어요.');
        if(c.cid.length&&!val('cid'))throw badRow(i+1,'광고 계정 ID 열이 있는데 값이 비었어요.');
        const ks=state({on:val('kwOn')||(keywordOnly?val('on'):''),inspect:keywordOnly?val('inspect'):'',del:keywordOnly?val('del'):''},kwOfficial||(keywordOnly&&sharedOn));
        const as=state({on:val('adOn')||((mode==='ad'||mode==='pair')?val('on'):''),inspect:val('inspect'),del:val('del')},adOfficial||sharedOn);
        const bid=mode==='ad'?{}:readBids(c.bid.map(j=>row[j]),c.groupBid.map(j=>row[j]),c.bidType.map(j=>row[j]));
        emit({gid:val('gid'),kid:val('kid'),id:val('id'),kw:val('kw'),cid:val('cid'),name:val('name'),ks,as,bid},i+1,mode);
      }
      return out;
    }
    const sample=rows[first];
    if(!allowMaster||!knownId(text(sample[1]),'grp')||!/^\d{1,20}$/.test(text(sample[0])))return null;
    const k=knownId(text(sample[2]),'nkw'), a=knownId(text(sample[2]),'nad'), n=sample.length;
    if(!k&&!a)return null;
    // 네이버 공식 마스터 TSV: Keyword(13), 단일형(11), 반응형(9), 병의원(14).
    const pick = k&&n===13 ? {mode:'kw',on:7,inspect:8,del:11} : a&&n===11 ? {mode:'ad',on:8,inspect:3,del:10} : a&&n===9 ? {mode:'ad',on:6,inspect:3,del:8} : a&&n===14 ? {mode:'ad',on:4,inspect:3,del:13} : null;
    if(!pick)throw badRow(first+1,'공식 마스터 TSV의 열 수와 달라요. 원본 TSV 또는 머리글이 있는 표를 사용해 주세요.');
    for(let i=first;i<rows.length;i++){
      const r=rows[i];if(!r?.some(x=>text(x)))continue;
      if(r.length!==n||!/^\d{1,20}$/.test(text(r[0]))||(k?!knownId(text(r[2]),'nkw'):!knownId(text(r[2]),'nad')))throw badRow(i+1,'공식 TSV 안에서 파일 유형 또는 열 수가 달라요.');
      const flag=state({on:r[pick.on],inspect:r[pick.inspect],del:r[pick.del]},true);
      if(k&&typeof r[3]!=='string')throw badRow(i+1,'키워드의 텍스트 값을 확인해 주세요.');
      // 네이버 대용량 다운로드 정의서 Keyword: 5열 금액, 10열 그룹 기본 사용 여부(1=그룹, 0=개별).
      const bid=k&&(!blank(r[4])||!blank(r[9]))?readBids([r[4]],[blank(r[9])?'?':r[9]]):{};
      emit({gid:text(r[1]),kid:k?text(r[2]):'',id:a?text(r[2]):'',kw:k?text(r[3]):'',cid:text(r[0]),name:'',ks:k?flag:'',as:a?flag:'',bid},i+1,pick.mode);
    }
    return out;
  }
  function mergeRaw(sources) {
    const out=nil();let n=0;
    for(const src of sources) {
      if(!src)continue;
      for(const t of types){const rs=src[t];if(t==='refs'&&!Object.hasOwn(src,t))continue;if(!Array.isArray(rs))throw Error('RAW 구조가 올바르지 않아요.');n+=rs.length;if(n>LIMIT)throw Error('RAW가 너무 커요(10만 행 초과). 필요한 광고그룹만 넣어 주세요.');for(const r of rs)out[t].push(r);}
      if(Number.isSafeInteger(src.ignored)&&src.ignored>0)out.ignored+=src.ignored;
    }
    return out;
  }
  const flagOk = v => v===''||v==='ok'||HOLD.has(v);
  const cidOk = v => typeof v==='string'&&(!v||/^\d{1,20}$/.test(v));
  const append = (map,k,v) => {if(!map.has(k))map.set(k,[]);map.get(k).push(v);};
  const mergeState = (old,cur,msg) => {if(old&&cur&&old!==cur)throw Error(msg);return cur||old;};
  function resolve(items,raw,group='') {
    const data=mergeRaw([raw]);
    return resolveData(items,data,data,data.refs,group,data.ignored);
  }
  function resolveData(items,kwData,adData,refs,group,ignored,manual=[],groupOnly=false) {
    if(!Array.isArray(items)||!items.length&&!groupOnly)throw Error('매칭할 키워드를 넣어 주세요.');
    const hasKw=Boolean(kwData.keywords.length||kwData.pairs.length), hasAd=Boolean(adData.ads.length||adData.pairs.length), direct=manual.length>0;
    const refsOnly=!hasKw&&direct&&refs.length>0;
    if(!hasKw&&!refsOnly)throw Error(refs.length?'키워드 목록은 읽었지만 광고그룹 ID가 없어요. 소재 ID를 직접 입력하거나 등록 키워드 마스터와 파워링크 소재 마스터를 추가해 주세요.':'키워드 RAW가 없어요. 키워드 ID 또는 광고그룹 ID가 있는 키워드 표를 넣어 주세요.');
    if(!hasAd&&!direct)throw Error('소재 RAW가 없어요. 소재 ID를 직접 입력하거나 파워링크 소재 마스터를 넣어 주세요.');
    const customer=new Set(), groups=new Map(), keywords=new Map(), kwId=new Map(), adId=new Map(), adsByGroup=new Map(), pairAds=new Map(), refsByKey=new Map(), refKey=new Map();
    function common(r) {
      if(!r||!validGid(r.gid)||!cidOk(r.cid)||typeof r.name!=='string')throw Error('RAW의 광고그룹 또는 광고 계정 정보가 올바르지 않아요.');
      if(r.cid)customer.add(r.cid);
      if(!groups.has(r.gid)||(!groups.get(r.gid)&&r.name))groups.set(r.gid,r.name.slice(0,120));
    }
    function keyword(r, s) {
      if(!literal(r.kw)||typeof r.kid!=='string'||(r.kid&&!validKid(r.kid))||!flagOk(s))throw Error('RAW의 키워드 또는 등록 상태가 올바르지 않아요.');
      const k=key(r.kw), id=r.kid;
      if(id){const before=kwId.get(id);if(before&&(before.key!==k||before.gid!==r.gid))throw Error('같은 키워드 ID가 서로 다른 키워드 또는 광고그룹에 있어요. RAW를 다시 확인해 주세요.');kwId.set(id,{key:k,gid:r.gid});}
      const byGroup=keywords.get(k)||new Map();keywords.set(k,byGroup);
      const prev=byGroup.get(r.gid)||{ids:new Set(),state:'',bids:new Set()};
      if(id)prev.ids.add(id);
      addBid(prev.bids,r);
      prev.state=mergeState(prev.state,s,'같은 광고그룹의 키워드 RAW에 서로 다른 상태가 있어요. 같은 시점의 원본을 사용해 주세요.');
      byGroup.set(r.gid,prev);
    }
    function creative(r, s) {
      if(!validAdId(r.id)||!flagOk(s))throw Error('RAW의 파워링크 소재 ID 또는 등록 상태가 올바르지 않아요.');
      const old=adId.get(r.id);
      if(old&&old.gid!==r.gid)throw Error('같은 소재 ID가 서로 다른 광고그룹에 있어요. RAW를 다시 확인해 주세요.');
      adId.set(r.id,{gid:r.gid,state:mergeState(old?.state,s,'같은 소재 ID의 상태가 RAW마다 달라요. 같은 시점의 원본을 사용해 주세요.')});
    }
    for(const r of kwData.keywords){common(r);keyword(r,r.state);}
    for(const r of kwData.pairs){common(r);keyword(r,r.kstate);}
    for(const r of adData.ads){common(r);creative(r,r.state);append(adsByGroup,r.gid,r.id);}
    for(const r of adData.pairs){common(r);if(!literal(r.kw)||typeof r.kid!=='string'||(r.kid&&!validKid(r.kid)))throw Error('결합표의 키워드 또는 키워드 ID가 올바르지 않아요.');creative(r,r.astate);append(pairAds,`${key(r.kw)}\0${r.gid}`,r);}
    for(const r of refs){
      if(!r||!literal(r.kw)||!validKid(r.kid)||!cidOk(r.cid)||!flagOk(r.state))throw Error('키워드 목록의 키워드 ID 또는 등록 상태가 올바르지 않아요.');
      if(r.cid)customer.add(r.cid);
      const k=key(r.kw), before=refKey.get(r.kid)||kwId.get(r.kid)?.key;
      if(before&&before!==k)throw Error('같은 키워드 ID가 서로 다른 키워드에 있어요. RAW를 다시 확인해 주세요.');
      refKey.set(r.kid,k);
      const ids=refsByKey.get(k)||new Map(); refsByKey.set(k,ids);
      const prev=ids.get(r.kid)||{state:'',bids:new Set()};
      prev.state=mergeState(prev.state,r.state,'같은 키워드 ID의 상태가 파일마다 달라요. 같은 시점 자료를 사용해 주세요.');
      addBid(prev.bids,r);ids.set(r.kid,prev);
    }
    if(customer.size>1)throw Error('서로 다른 광고 계정의 RAW가 섞였어요. 같은 계정 자료만 넣어 주세요.');
    if(groupOnly){
      const idsWithKeywords=new Set();
      for(const found of keywords.values())for(const gid of found.keys())idsWithKeywords.add(gid);
      const choices=[...idsWithKeywords].map(id=>({id,name:groups.get(id)||''})).sort((a,b)=>(a.name||a.id).localeCompare(b.name||b.id,'ko'));
      const gid=group||(choices.length===1?choices[0].id:'');
      const bad=issue=>({groups:choices,group:gid,issue,rows:[],ready:0});
      if(!refsOnly&&!gid)return bad('RAW에 광고그룹이 여러 개 있어요. 이 기기의 그룹을 하나 선택해 주세요.');
      if(group&&!idsWithKeywords.has(group))return bad('선택한 광고그룹이 현재 키워드 RAW에 없어요.');
      const saved=direct?manual:[...adId].filter(([,r])=>r.gid===gid&&!HOLD.has(r.state)).map(([id])=>id);
      if(!saved.length)return bad('선택한 광고그룹의 소재 ID를 확인할 수 없어요.');
      if(direct&&hasAd&&(manual.some(id=>!adId.has(id)||HOLD.has(adId.get(id).state)||gid&&adId.get(id).gid!==gid)||new Set(manual.map(id=>adId.get(id).gid)).size>1))return bad('입력한 소재 ID가 선택한 광고그룹에 없거나 상태를 확인해야 해요.');
      return {groups:choices,group:gid,manual:direct,ids:saved,rows:[],ready:0,signature:JSON.stringify([[...customer][0]||'',gid,saved])};
    }
    if(group&&(refsOnly||!validGid(group)||!groups.has(group)))throw Error(refsOnly?'이 RAW에는 광고그룹 ID가 없어요. 전체 그룹으로 돌리거나 등록 키워드 마스터를 넣고 다시 검증해 주세요.':'광고그룹 범위를 다시 선택해 주세요.');
    const inputCount=new Map();
    for(const x of items){const k=key(typeof x==='string'?x:x?.kw);inputCount.set(k,(inputCount.get(k)||0)+1);}
    const rows=items.map(x=>{
      const kw=text(typeof x==='string'?x:x?.kw), k=key(kw);
      const result=(status,reason,gid='',kid='',ids=[],entered=false,bid={})=>({key:k,kw,status,reason,gid,kid,ids,...(entered?{manual:true}:{}),...bid});
      if(!literal(kw)||kw.length>60)return result('invalid','키워드가 비었거나 60자 제한을 넘었어요.');
      if(inputCount.get(k)!==1)return result('duplicate','대상 목록에 같은 키워드가 여러 번 있어요.');
      let found=keywords.get(k);
      const referenced=refsByKey.get(k);
      // 키워드 목록만 있으면 키워드 ID는 확인하되, 소재의 광고그룹은 추정하지 않는다.
      if(refsOnly){
        if(!referenced)return result('missing','이 기기의 키워드 ID 자료에서 찾지 못했어요.');
        if(referenced.size!==1)return result('ambiguous','같은 키워드에 여러 키워드 ID가 있어요. 확인할 키워드만 담긴 RAW 또는 등록 키워드 마스터를 넣어 주세요.');
        const [kid,ref]=referenced.entries().next().value;
        if(HOLD.has(ref.state))return result('inactive','RAW에 키워드 중지·삭제 또는 검수 미확인으로 표시돼요.','',kid);
        if(hasAd&&manual.some(id=>!adId.has(id)||HOLD.has(adId.get(id).state)))return result('conflict','입력한 ID 중 소재 자료에 없거나 중지·삭제·검수 확인이 필요한 ID가 있어요.','',kid);
        if(hasAd&&new Set(manual.map(id=>adId.get(id).gid)).size>1)return result('conflict','같은 기기에 입력한 소재 ID가 서로 다른 광고그룹에 있어요.','',kid);
        return result('ready','RAW에서 키워드 ID 확인 · 입력한 소재 ID 적용 (광고그룹 관계 미확인)','',kid,manual,true,bidResult(ref.bids));
      }
      if(refsByKey.size){
        if(!referenced)return result('missing','이 기기의 키워드 ID 자료에서 찾지 못했어요.');
        if([...referenced.keys()].some(id=>!kwId.has(id)))return result('missing','키워드 ID와 일치하는 광고그룹 정보가 없어요. 같은 계정의 등록 키워드 마스터를 확인해 주세요.');
        found=new Map([...(found||[])].filter(([,r])=>[...r.ids].some(id=>referenced.has(id))));
      }
      if(!found?.size)return result('missing','키워드 RAW에서 찾지 못했어요.');
      if(group&&!found.has(group))return result('scope','선택한 광고그룹에 이 키워드가 없어요.');
      if(!group&&found.size!==1)return result('ambiguous','같은 키워드가 여러 광고그룹에 있어요. 광고그룹을 선택해 주세요.');
      const gid=group||found.keys().next().value, kwRow=found.get(gid), kids=[...kwRow.ids];
      if(kids.length>1)return result('conflict','하나의 광고그룹에서 같은 키워드에 서로 다른 키워드 ID가 있어요.',gid);
      const ref=referenced?.get(kids[0]);
      if(HOLD.has(kwRow.state)||HOLD.has(ref?.state))return result('inactive','RAW에 키워드 중지·삭제 또는 검수 미확인으로 표시돼요.',gid,kids[0]);
      const bid=bidResult(kwRow.bids,ref?.bids);
      const pairs=pairAds.get(`${k}\0${gid}`);
      if(kids[0]&&pairs?.some(r=>r.kid&&r.kid!==kids[0]))return result('conflict','결합표와 키워드 자료의 키워드 ID가 달라요.',gid,kids[0]);
      const ids=[...new Set(pairs?.map(r=>r.id)||adsByGroup.get(gid)||[])].filter(id=>adId.get(id)?.gid===gid&&!HOLD.has(adId.get(id).state)).sort();
      if(direct){
        if(hasAd&&manual.some(id=>!ids.includes(id)))return result('conflict','입력한 ID 중 이 광고그룹의 소재 자료에 없거나 중지·삭제·검수 확인이 필요한 ID가 있어요.',gid,kids[0]);
        return result('ready',hasAd?'RAW의 광고그룹·소재와 직접 입력한 ID 일치':'RAW에서 키워드·광고그룹 확인 · 입력한 소재 ID 적용 (소재 소속 미확인)',gid,kids[0],manual,true,bid);
      }
      if(!ids.length)return result('noCreative','이 광고그룹에 확인 가능한 소재 ID가 없어요. 소재 RAW 또는 중지·삭제·검수 상태를 확인해 주세요.',gid,kids[0]);
      return result('ready','키워드·광고그룹·소재 ID 검증 완료',gid,kids[0],ids,false,bid);
    });
    if(direct&&!hasAd&&new Set(rows.filter(r=>r.status==='ready'&&r.gid).map(r=>r.gid)).size>1){
      for(const r of rows)if(r.status==='ready'){r.status='scope';r.reason='직접 입력한 같은 소재 ID를 여러 광고그룹에 적용할 수 없어요. 추적할 광고그룹의 키워드만 넣어 주세요.';r.ids=[];delete r.manual;delete r.rawBid;delete r.rawBidIssue;delete r.rawBidKind;}
    }
    const ready=rows.filter(r=>r.status==='ready');
    const choices=refsOnly?[]:[...groups].map(([id,name])=>({id,name})).sort((a,b)=>(a.name||a.id).localeCompare(b.name||b.id,'ko'));
    return {rows,groups:choices,ready:ready.length,signature:JSON.stringify([[...customer][0]||'',group,ready.map(r=>[r.key,r.gid,r.kid,r.ids,...(r.rawBid!=null||r.rawBidIssue?[r.rawBid??r.rawBidIssue,...(r.rawBidKind?[r.rawBidKind]:[])]:[])])]),ignored};
  }
  function checkIdentity(data){
    const cuts=new Set(), kwIds=new Map(), adIds=new Map();
    const customer=r=>{if(!r||!cidOk(r.cid))throw Error('RAW의 광고 계정 정보가 올바르지 않아요.');if(r.cid)cuts.add(r.cid);};
    function kw(r,ref=false){
      customer(r);
      if(!literal(r.kw)||typeof r.kid!=='string'||(r.kid&&!validKid(r.kid))||(ref?!r.kid:!validGid(r.gid)))throw Error('RAW의 키워드 또는 광고그룹 ID를 확인해 주세요.');
      if(!r.kid)return;
      const k=key(r.kw), gid=ref?'':r.gid, prev=kwIds.get(r.kid);
      if(prev&&(prev.k!==k||(prev.gid&&gid&&prev.gid!==gid)))throw Error('같은 키워드 ID가 서로 다른 키워드 또는 광고그룹에 있어요. PC·모바일 RAW를 확인해 주세요.');
      kwIds.set(r.kid,{k,gid:gid||prev?.gid||''});
    }
    function ad(r){
      customer(r);
      if(!validGid(r.gid)||!validAdId(r.id))throw Error('RAW의 광고그룹 또는 소재 ID를 확인해 주세요.');
      if(adIds.has(r.id)&&adIds.get(r.id)!==r.gid)throw Error('같은 소재 ID가 서로 다른 광고그룹에 있어요. PC·모바일 RAW를 확인해 주세요.');
      adIds.set(r.id,r.gid);
    }
    for(const r of data.keywords)kw(r);
    for(const r of data.ads)ad(r);
    for(const r of data.pairs){kw(r);ad(r);}
    for(const r of data.refs)kw(r,true);
    if(cuts.size>1)throw Error('서로 다른 광고 계정의 RAW가 섞였어요. 같은 계정 자료만 넣어 주세요.');
    return adIds;
  }
  function verifyMappings(rows) {
    const kids=new Map(), ads=new Map();
    for(const {key:k,kid,gid,ids} of rows){
      if(kid){
        const old=kids.get(kid);
        if(old&&(old.k!==k||(old.gid&&gid&&old.gid!==gid)))throw Error('PC·모바일의 키워드 ID가 서로 다른 키워드 또는 광고그룹에 있어요. 기기별 RAW를 확인해 주세요.');
        kids.set(kid,{k,gid:gid||old?.gid||''});
      }
      if(!gid)continue;
      for(const id of ids){
        if(ads.has(id)&&ads.get(id)!==gid)throw Error('같은 소재 ID가 PC·모바일의 서로 다른 광고그룹에 있어요. 기기별 소재 ID를 확인해 주세요.');
        ads.set(id,gid);
      }
    }
  }
  const hasRaw = raw => types.some(k=>Array.isArray(raw?.[k])&&raw[k].length);
  const rawDevices = (scopes,devices) => devices.filter(d=>hasRaw(scopes?.[d])||hasRaw(scopes?.shared));
  function resolveDevices(items,scopes,devices,groups={},entered={},groupOnly=false) {
    if(!scopes||typeof scopes!=='object'||Array.isArray(scopes)||Object.keys(scopes).some(k=>!SCOPES.includes(k)))throw Error('공통·PC·모바일 RAW의 범위를 확인해 주세요.');
    if(!Array.isArray(devices)||!devices.length||devices.some(d=>!Object.hasOwn(DEV,d))||new Set(devices).size!==devices.length)throw Error('확인할 기기를 한 개 이상 선택해 주세요.');
    if(!groups||typeof groups!=='object'||Array.isArray(groups)||Object.keys(groups).some(d=>!Object.hasOwn(DEV,d)||typeof groups[d]!=='string'))throw Error('기기별 광고그룹 범위를 확인해 주세요.');
    const manual=normalizeManual(entered);
    const raw=Object.fromEntries(SCOPES.map(k=>[k,mergeRaw([scopes[k]])])), all=mergeRaw(Object.values(raw));
    const knownGroups=checkIdentity(all);
    const byDevice={}, rows=[], chosen=['pc','mo'].filter(d=>devices.includes(d));
    let ready=0;
    for(const dev of chosen){
      const own=raw[dev], common=raw.shared;
      const ownKw=own.keywords.length||own.pairs.length, ownAd=own.ads.length||own.pairs.length;
      // A device never reads the other device’s data. Shared masters only fill missing kinds.
      const refs=own.refs.length?own.refs:ownKw?[]:common.refs;
      try{
        const entered=manual[dev]||manual.shared||[];
        const commonIds=new Set([...common.keywords,...common.pairs].map(r=>r.kid).filter(Boolean));
        // 전용 키워드 ID가 공통 마스터와 전혀 겹치지 않고 직접 ID를 쓸 때만 전용 목록 단독 확인.
        const ownOnly=!ownKw&&own.refs.length&&entered.length&&!groups[dev]&&!own.refs.some(r=>commonIds.has(r.kid));
        const result=resolveData(items,ownKw||ownOnly?own:common,ownAd||ownOnly?own:common,refs,groups[dev]||'',own.ignored+common.ignored,entered,groupOnly);
        if(groupOnly&&result.manual&&result.group){
          for(const id of result.ids){
            if(knownGroups.has(id)&&knownGroups.get(id)!==result.group)throw Error('같은 소재 ID가 다른 광고그룹에 있어요. 기기별 소재 ID 또는 RAW를 확인해 주세요.');
            knownGroups.set(id,result.group);
          }
        }
        for(const row of result.rows){
          if(row.status==='ready'&&row.manual&&row.gid){
            for(const id of row.ids){
              if(knownGroups.has(id)&&knownGroups.get(id)!==row.gid)throw Error('직접 입력한 같은 소재 ID가 서로 다른 광고그룹에 지정됐어요. 기기별 소재 ID 또는 RAW를 확인해 주세요.');
              knownGroups.set(id,row.gid);
            }
          }
          rows.push({...row,dev});
        }
        byDevice[dev]=result;ready+=result.ready;
      }catch(e){throw Error(`${DEV[dev]}: ${e.message}`);}
    }
    const signature=chosen.map(d=>[d,byDevice[d].signature]);
    return {byDevice,rows,ready,ignored:all.ignored,manual,signature:JSON.stringify(Object.keys(manual).length?['manual-v1',manual,signature]:signature)};
  }
  function resolveGroup(scopes,devices,groups={},manual={}) {
    const v=resolveDevices([],scopes,devices,groups,manual,true);
    const issues=devices.flatMap(d=>v.byDevice[d].issue?[`${DEV[d]}: ${v.byDevice[d].issue}`]:[]);
    return {...v,issues,groups:Object.fromEntries(devices.map(d=>[d,v.byDevice[d].group]))};
  }
  // 금액 열 자체가 없는 자료와, 금액을 명시했지만 확인이 필요한 행을 구분한다.
  const needsReview = row => row.status !== 'ready' || Boolean(row.rawBidIssue);
  const reviewExclusions = data => data.rows.filter(needsReview);
  const reviewSignature = (issues, active) => JSON.stringify([issues.map(r=>[r.dev,r.key,r.status,r.rawBidIssue||'']),active]);
  const api={needsReview,reviewExclusions,reviewSignature,key,validGid,validKid,validAdId,validRawBid,bidIssues,isHeader,parseText,parseRaw,mergeRaw,rawDevices,verifyMappings,resolve,resolveDevices,resolveGroup,parseManualIds,normalizeManual,MANUAL_LIMIT};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  else window.PlCreativeRules=api;
})();

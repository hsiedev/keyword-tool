// Local Powerlink bid review: source mapping, decision rules, and Naver CSV.
(() => {
  const text = v => String(v ?? '').trim();
  const key = v => text(v).normalize('NFKC').toLowerCase().replace(/[\s\u200b\u2060\ufeff]+/g, '');
  const head = v => key(v).replace(/[\p{P}\p{S}]/gu, '');
  const defs = {
    daily: { kw:['키워드','검색키워드','그룹'], id:['키워드ID'], gid:['광고그룹ID'], group:['광고그룹','광고그룹명'], imp:['노출','노출수'], clicks:['클릭','클릭수'], cost:['비용(VAT별도/마크업 포함)','비용','광고비','총비용(VAT포함)','총비용(VAT별도)','총비용'], visits:['순방문','순방문수'], conv:['신청하기','신청수','신청건수','전환수','전환건수','전환'], value:['추정 실적','추정 전환가치','전환가치'], rank:['순위','평균노출순위'], roas:['ROAS','ROAS(%)'] },
    naver: { kw:['키워드'], id:['키워드ID','키워드 ID (필수)'], gid:['광고그룹ID','광고그룹ID (선택)'], group:['광고그룹','광고그룹명'], bid:['입찰가','키워드입찰가'], type:['입찰가 유형','입찰가유형'], status:['상태','키워드 상태'], modified:['수정시각','수정일시','최종수정시각'], imp:['노출','노출수'], clicks:['클릭','클릭수'], rank:['평균노출순위'], pc:['PC통검평균노출순위'], mo:['모바일통검평균노출순위'], quality:['광고 연관지수'], expected:['클릭 기대지수'] }
  };
  const req={daily:['kw','clicks','cost','conv'], naver:['kw','id','bid','status']};
  function header(row, kind) {
    const cols = row.map(head), found = {};
    for (const [k, labels] of Object.entries(defs[kind])) {
      if (k==='cost' && cols.includes(head('총비용(VAT포함)')) && cols.includes(head('총비용(VAT별도)')) && !labels.slice(0,3).some(label=>cols.includes(head(label)))) { found[k]=-1; continue; }
      for (const alias of new Set(labels.map(head))) {
        const hits = cols.flatMap((c,i) => c === alias && c ? [i] : []);
        if (!hits.length) continue;
        found[k] = hits.length === 1 ? hits[0] : -1;
        break;
      }
    }
    return req[kind].every(k => Object.hasOwn(found,k)) ? found : null;
  }
  const dash = s => /^[-–—]$/.test(text(s));
  function num(v) {
    const s = text(v).replace(/[\s,₩]/g,'').replace(/원$/,'');
    if (!/^\d+(?:\.\d+)?$/.test(s)) return null;
    const n = Number(s); return Number.isFinite(n) ? n : null;
  }
  const metric = v => dash(v) ? 0 : num(v);
  function parseSheet(rows, kind, scope = '') {
    const hi = rows.findIndex(r => header(r,kind));
    if (hi === -1) return null;
    const h = header(rows[hi],kind);
    if (Object.values(h).includes(-1)) throw Error('같은 의미의 머리글이 한 줄에 반복돼요. 중복 열을 정리해 주세요.');
    const out=[]; let skipped=0;
    for (let i=hi+1;i<rows.length;i++) {
      const r=rows[i], v=k=>r[h[k]], kw=text(v('kw')), kk=key(kw), id=text(v('id')), gid=text(v('gid')), group=text(v('group'));
      if (!kw || /^(?:총합계|전체합계|소계|합계|전체|총계|총합|total|subtotal|grandtotal|키워드[\d,]+개결과)$/.test(kk)
          || (kind==='daily' && !id && scope && kk===key(scope))
          || (kind==='daily' && !id && kw===group && group)) { if(kw)skipped++; continue; }
      if (kind==='daily') {
        const clicks=metric(v('clicks')), cost=metric(v('cost'));
        const conv=metric(v('conv')), value=num(v('value')) ?? (dash(v('value')) && conv===0 ? 0 : null);
        out.push({kw,kk,id,gid,group,line:i+1,imp:metric(v('imp')),clicks,cost,conv,value,visits:metric(v('visits')),rank:num(v('rank')) || null});
      } else {
        out.push({kw,kk,id,gid,group,line:i+1,bid:num(v('bid')),type:text(v('type')), status:text(v('status')),modified:text(v('modified')),imp:metric(v('imp')),clicks:metric(v('clicks')),rank:num(v('rank')) || null, pc:num(v('pc')) || null,mo:num(v('mo')) || null,quality:num(v('quality')),expected:num(v('expected'))});
      }
    }
    return {rows:out,skipped,keywordColumn:text(rows[hi][h.kw])};
  }
  function iso(value) {
    const s=text(value);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
    const d=new Date(s+'T00:00:00Z');
    return !Number.isNaN(+d) && d.toISOString().slice(0,10)===s ? s : '';
  }
  const dayKst = (d = new Date()) => new Date(+d + 9*3600000).toISOString().slice(0,10);
  const days=(a,b)=>(Date.parse(a)-Date.parse(b))/86400000;
  const duration=(a,b)=>a&&b&&a<=b?days(b,a)+1:0;
  function modDay(value) {
    const s=text(value);
    // Explicit timestamps map to KST; local spreadsheet dates are already KST.
    if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(s) && iso(s.slice(0,10)) && Number.isFinite(Date.parse(s))) return dayKst(new Date(s));
    const m=/^(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})(?=$|[\s.T일])/.exec(s);
    if(m && !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(s))return iso(m[1]+'-'+m[2].padStart(2,'0')+'-'+m[3].padStart(2,'0'));
    if(/^\d{8}$/.test(s))return iso(s.slice(0,4)+'-'+s.slice(4,6)+'-'+s.slice(6));
    const excel=num(s);
    return excel>=20000 && excel<=100000 ? new Date(Date.UTC(1899,11,30)+Math.floor(excel)*86400000).toISOString().slice(0,10) : '';
  }
  const perDay=(v,n)=>Number.isFinite(v)&&v>=0&&n>0?v/n:null;
  function period(s, today=dayKst()) {
    const start=iso(s.from), end=iso(s.to), nf=iso(s.nFrom), nt=iso(s.nTo), dl=iso(s.download);
    const dailyDays=end<=today?duration(start,end):0, naverDays=nt<=today?duration(nf,nt):0;
    const naverEntered=Boolean(text(s.nFrom)||text(s.nTo));
    const same=Boolean(dailyDays&&naverDays&&start===nf&&end===nt);
    const prev0=iso(s.pFrom), prev1=iso(s.pTo), priorDays=duration(prev0,prev1);
    const before=Boolean(dailyDays&&priorDays&&prev1<start);
    const errors=[], exportErrors=[];
    const both=message=>{errors.push(message);exportErrors.push(message);};
    if(!text(s.group)||!['pc','mo','both'].includes(s.device)||!s.scopeOK) both('같은 광고그룹·기기에서 내려받은 자료인지 확인해 주세요.');
    if(!(num(s.cpa)>0)) errors.push('목표 CPA를 입력해 주세요.');
    if(!dailyDays) both('데일리 성과 시작일·종료일을 확인해 주세요.');
    if(naverEntered&&!naverDays) both('네이버 조회 기간을 둘 다 올바르게 입력하거나, 조회 기간을 모르면 두 칸을 비워 주세요.');
    if(!dl || dl>today || (dailyDays&&dl<end) || (naverDays&&dl<nt)) both('네이버 파일 다운로드일은 데일리 종료일과 네이버 조회 종료일(입력 시) 이후여야 해요.');
    else if(days(today,dl)>7) both('다운로드일이 7일보다 오래됐어요. 최신 입찰가 파일로 바꿔 주세요.');
    return {same,before,start,end,download:dl,dailyDays,naverDays,priorDays,naverEntered,errors,exportErrors};
  }
  const bidOK = n => Number.isInteger(n) && n>=70 && n<=100000 && n%10===0;
  const idOK = (v,p) => new RegExp('^'+p+'-[a-zA-Z0-9]+(?:-[a-zA-Z0-9]+)+$').test(v);
  function indexed(rows, k) {
    const m=new Map(); for(const row of rows) if(row[k]) { const g=m.get(row[k])||[]; g.push(row); m.set(row[k],g); } return m;
  }
  const sameScope = (a,b) => (!a.gid || !b.gid || a.gid===b.gid) && (!a.group || !b.group || key(a.group)===key(b.group));
  const matchReasons={
    absent:'네이버 파일에 같은 키워드가 없어요.',
    missingId:'데일리의 키워드 ID가 네이버 파일에 없어요.',
    idConflict:'키워드 문구는 같지만 키워드 ID가 달라요.',
    keywordConflict:'키워드 ID는 같지만 키워드 문구가 달라요.',
    scope:'두 행의 광고그룹이 달라요.',
    dailyDuplicate:'데일리의 키워드 또는 ID가 중복돼요.',
    naverDuplicate:'네이버 파일의 키워드 또는 ID가 중복돼요.',
    collision:'같은 네이버 행에 여러 데일리 행이 연결돼요.'
  };
  const excludeSubtotal=(rows,scope)=>rows.filter(r=>r.id || r.kk!==key(scope));
  function matchPreview(daily,n,scope='') {
    const refresh=r=>{const kk=key(r.kw);return r.kk===kk?r:{...r,kk};};
    const d=excludeSubtotal(daily.map(refresh),scope);n=n.map(refresh);
    const byId=indexed(n,'id'), byKw=indexed(n,'kk'), did=indexed(d,'id'), dkw=indexed(d,'kk');
    const reject=(d,code,related=[])=>({d,code,issue:matchReasons[code],related:related.slice(0,3)});
    const mixed=new Set([...dkw].filter(([,rows])=>rows.length>1&&rows.some(r=>!r.id)).map(([k])=>k));
    const matches=d.map(x=>{
      const names=byKw.get(x.kk)||[];
      if(mixed.has(x.kk) || (x.id && did.get(x.id)?.length>1)) return reject(x,'dailyDuplicate');
      const all=x.id ? byId.get(x.id)||[] : names;
      if(!all.length){
        if(!x.id)return reject(x,'absent');
        const sameGroup=names.filter(y=>sameScope(x,y));
        return sameGroup.length?reject(x,'idConflict',sameGroup):reject(x,names.length?'scope':'missingId',names);
      }
      const cand=all.filter(y=>sameScope(x,y));
      if(!cand.length)return reject(x,'scope',all);
      if(cand.length!==1 || (cand[0].id && byId.get(cand[0].id)?.length!==1))return reject(x,'naverDuplicate',cand);
      const y=cand[0];
      if(x.kk!==y.kk)return reject(x,'keywordConflict',cand);
      return {d:x,n:y};
    });
    const hits=new Map();
    for(const x of matches)if(x.n){const list=hits.get(x.n)||[];list.push(x);hits.set(x.n,list);}
    for(const group of hits.values())if(group.length>1)for(const x of group){Object.assign(x,reject(x.d,'collision',[x.n]));delete x.n;}
    const used=new Set(matches.filter(x=>x.n).map(x=>x.n));
    const counts={};for(const x of matches)if(x.code)counts[x.code]=(counts[x.code]||0)+1;
    return {matches, matched:used.size, dailyRows:d.length, naverRows:n.length, commonKeywords:[...dkw.keys()].filter(k=>byKw.has(k)).length,
      counts, naverOnly:n.filter(x=>!used.has(x))};
  }
  const ratio=(a,b)=>a!=null && b>0 ? a/b:null;
  const pct=x=>Math.round(x*100)+'%';
  const won=x=>Math.round(x).toLocaleString('ko-KR')+'원';
  function evaluate({daily, naver, previous=[], settings}, today) {
    const p=period(settings,today), target=num(settings.cpa), scope=key(settings.group);
    const preview=matchPreview(daily,naver,scope), {matches,naverOnly}=preview;
    const d=matches.map(x=>x.d), dPrev=excludeSubtotal(previous.map(r=>({...r,kk:key(r.kw)})),scope);
    const multi=rows=>['gid','group'].some(k=>new Set(rows.map(x=>key(x[k])).filter(Boolean)).size>1);
    const scopeBad=rows=>rows.some(x=>x.group && key(x.group)!==scope);
    const currentGroups=new Set([...d,...naver].map(x=>key(x.gid)).filter(Boolean));
    if(multi(d)||multi(naver)||currentGroups.size>1) p.exportErrors.push('현재 파일의 광고그룹이 여러 개이거나 서로 달라요. 같은 그룹의 자료를 넣어 주세요.');
    if(scopeBad(d)||scopeBad(naver)) p.exportErrors.push('입력한 광고그룹 이름과 현재 파일의 그룹명이 달라요.');
    if(multi(dPrev)||scopeBad(dPrev)||dPrev.some(x=>x.gid&&currentGroups.size&&!currentGroups.has(key(x.gid)))) {
      p.before=false;
      p.priorIssue='이전 파일의 광고그룹이 현재 자료와 달라 비교에서 제외했어요.';
    }
    for(const msg of p.exportErrors) if(!p.errors.includes(msg))p.errors.push(msg);
    const old=indexed(dPrev,'kk');
    const total=d.reduce((a,x)=>[a[0]+(x.cost||0),a[1]+(x.visits!=null ? x.visits : 0),a[2]+(x.visits!=null ? x.clicks||0 : 0)], [0,0,0]);
    const rows=matches.map(({d,n,issue,code,related})=>{
      const cpa=ratio(d.cost,d.conv), roas=ratio(d.value,d.cost), cpc=ratio(d.cost,d.clicks), allowed=target && d.conv>0 ? target*d.conv/d.clicks : null;
      const visit=ratio(d.visits,d.clicks), rest=ratio(total[1]-(d.visits||0),total[2]-(d.visits!=null?d.clicks||0:0));
      const notes=[]; const stats={d,n,cpa,roas,cpc,allowed:Number.isFinite(allowed)?allowed:null,notes,matchCode:code,matchRelated:related};
      const hold=(holdCode,reason,block=false)=>({...stats,state:'hold',holdCode,reason,editBlock:block?reason:''});
      const keep=reason=>({...stats,state:'keep',reason});
      if(d.cost>0 && total[0]>0 && d.cost/total[0]>=0.2) notes.push('비용 집중: 데일리 전체 비용의 '+pct(d.cost/total[0]));
      if(visit!=null && rest!=null && d.clicks>=20 && visit<rest*0.75) notes.push('방문/클릭이 낮아요 ('+pct(visit)+', 다른 키워드 '+pct(rest)+'). 유입 추적·랜딩을 점검하세요. 순방문과 클릭의 집계 방식은 달라요.');
      if(d.conv===0 && d.visits>=20) notes.push('순방문 '+d.visits+'건에서 신청 0건. 검색 의도·랜딩·신청 추적을 점검하세요.');
      if(cpa!=null && target && cpa>=1.25*target && cpc!=null && Number.isFinite(allowed) && cpc>allowed) notes.push('실제 CPC '+won(cpc)+'가 현재 신청률 기준 허용 CPC '+won(allowed)+'보다 높아요. 허용 CPC는 입찰가가 아니에요.');
      if(n && p.same && n.clicks!=null && d.clicks!=null && n.clicks!==d.clicks) notes.push('같은 선택 기간이어도 클릭수가 달라요 (데일리 '+d.clicks+', 네이버 '+n.clicks+'). 계산에는 데일리만 사용했어요.');
      const prev=old.get(d.kk);
      const past=p.before && prev?.length===1 && sameScope(d,prev[0]) && (!prev[0].id || !n?.id || prev[0].id===n.id) ? prev[0] : null;
      stats.past=past;
      stats.dailyAverage=Object.fromEntries(['imp','clicks','conv','cost'].map(k=>[k,{before:perDay(past?.[k],p.priorDays),after:perDay(d[k],p.dailyDays)}]));
      const exposure=stats.dailyAverage.imp;
      if(past?.imp>=100 && exposure.after!=null && exposure.after<=exposure.before*.7) notes.push('비교 기간보다 하루 평균 광고 노출이 '+pct(1-exposure.after/exposure.before)+' 줄었어요. 이 자료만으로 시장 수요 감소나 경쟁 심화는 구분할 수 없어요.');
      if(issue) return hold('match',issue,true);
      if(!idOK(n.id,'nkw') || (n.gid && !idOK(n.gid,'grp'))) return hold('id','네이버 키워드/광고그룹 ID 형식을 확인해 주세요.',true);
      if(!bidOK(n.bid)) return hold('bid','현재 입찰가가 네이버 규격에 맞지 않아요.',true);
      if(!['노출가능','노출중'].includes(key(n.status))) return hold('status','노출 불가 또는 상태 미확인: '+(n.status||'미표기'),true);
      if(n.type && key(n.type)!=='키워드' && key(n.type)!=='키워드입찰가') return hold('type','개별 입찰가가 아닌 유형은 변경 대상에서 제외했어요.',true);
      if(p.errors.length) return hold('settings','자동 추천 조건을 확인해 주세요: '+p.errors[0]);
      if(d.clicks===0 || d.cost===0) return hold('noSample','클릭 또는 비용이 0이라 자동 추천에 쓸 표본이 없어요.');
      if(d.clicks==null || d.cost==null) return hold('missing','클릭 또는 비용을 확인할 수 없어요.');
      if(d.conv==null) return hold('missingConversion','신청이 빈칸이거나 올바르지 않아 확인할 수 없어요.');
      if(d.conv>d.clicks) return hold('missing','신청 수가 클릭 수보다 많아요. 집계 기준을 확인해 주세요.');
      const mod=modDay(n.modified);
      if (!mod && settings.stableOK!==true) return hold('modifiedUnknown','수정시각이 없거나 읽을 수 없어요. 변경 이력을 별도로 확인한 경우에만 분석 기준에서 확인 표시를 하세요.');
      if (!mod) notes.push('파일 수정시각 대신 사용자가 확인한 변경 이력을 사용했어요.');
      if (mod>=p.start) return hold('modified','성과 시작일 이후 수정 기록 ('+mod+'). 무엇이 바뀌었는지 확인할 수 없어 자동 추천을 보류했어요.');
      function change(direction, rate, reason) {
        const delta=Math.floor((n.bid*rate+1e-8)/10)*10;
        const bid=Math.max(70,Math.min(100000,n.bid+(direction==='up'?delta:-delta)));
        if(bid===n.bid) return keep(reason+' 허용 변경폭과 10원 단위 안에서 변경할 수 없어요.');
        return {...stats,state:direction,bid,delta:bid-n.bid,percent:(bid-n.bid)/n.bid,reason};
      }
      if (d.conv===0 && d.clicks>=30 && d.cost>=2*target) return change('down',.1,'30클릭 이상·목표 CPA의 2배 이상을 썼지만 신청 0건. 추적·랜딩 확인 후 비용을 줄이는 테스트예요.');
      if (d.conv>=3 && d.clicks>=30 && cpa>=1.25*target) return change('down',.1,'신청 3건 이상·30클릭 이상에서 CPA가 목표를 25% 이상 넘었어요. 클릭비와 순위의 변화를 확인하는 테스트예요.');
      if (d.conv<3 || d.clicks<20) return hold('smallSample','표본이 작아요. 전환 최소 3건과 클릭 20건을 모은 뒤 다시 봐요.');
      // Previous/current rank both come from the daily report, not from a different Naver surface.
      if (cpa<=.8*target && cpc<=.8*allowed && past?.rank && d.rank && past.imp>=100 && d.imp>=100 && d.rank-past.rank>=1 && (d.value==null || d.value>0)) {
        if(p.dailyDays!==p.priorDays) notes.push('기간 길이가 달라 요일·휴일 영향이 있을 수 있어요. 평균순위는 데일리 보고서 원값으로 비교했어요.');
        return change('up',.05,'CPA가 목표보다 20% 이상 낮지만 이전 '+p.priorDays+'일 대비 현재 '+p.dailyDays+'일의 평균순위가 '+(d.rank-past.rank).toFixed(1)+'위 밀렸어요. 순위 회복 여부를 확인하는 소폭 테스트예요.');
      }
      if(cpa<=target) return keep('CPA가 목표 안이에요. 같은 기준으로 확인된 순위 하락이 없다면 현재 입찰가를 유지해요.');
      return keep('목표 CPA를 넘었지만 충분한 표본과 조정 기준을 둘 다 충족하지 않았어요.');
    });
    return {rows,naverOnly,p, discrep:p.same?rows.filter(({d,n})=>n && d.clicks!=null && n.clicks!=null && d.clicks!==n.clicks).length:0, matched:preview.matched};
  }
  let cp;
  function encode949(s) {
    if(!cp) {
      cp=new Map(); const dec=new TextDecoder('euc-kr',{fatal:true});
      for(let a=0;a<128;a++) cp.set(String.fromCharCode(a),[a]);
      for(let a=129;a<=254;a++) for(let b=65;b<=254;b++) {
        try { const bytes=[a,b], c=dec.decode(Uint8Array.from(bytes)); if([...c].length===1 && !cp.has(c)) cp.set(c,bytes); } catch {}
      }
    }
    const out=[]; for(const c of s) { const b=cp.get(c); if(!b) throw Error('네이버 CSV 인코딩에서 지원하지 않는 문자가 있어요.'); out.push(...b); } return Uint8Array.from(out);
  }
  function csvFiles(template, rows) {
    if(!rows.length) throw Error('적용한 변경사항이 없어요.');
    const lines=new TextDecoder('euc-kr',{fatal:true}).decode(template).split('\r\n');
    if(lines.length!==7 || lines[6]!=='' || lines[5]!=='광고그룹ID (선택),키워드ID (필수),키워드 (선택),"키워드입찰가 (필수,숫자만)"') throw Error('네이버 CSV 원본 양식이 올바르지 않아요.');
    const seen=new Set(), out=[];
    for (const r of rows) {
      if(!idOK(r.id,'nkw') || (r.gid && !idOK(r.gid,'grp')) || seen.has(r.id) || !bidOK(r.bid) || !bidOK(r.before) || r.bid===r.before) throw Error('키워드 ID 또는 입찰가가 잘못됐거나 중복됐어요.');
      seen.add(r.id);
      let kw=text(r.kw).replace(/\s+/g,'');
      if (/^[=+\-@]|[\p{Cc}]/u.test(kw)) kw='';
      try { encode949(kw); } catch { kw=''; } // optional column; never alter a required ID
      out.push([r.gid||'',r.id,/[",]/.test(kw)?'"'+kw.replace(/"/g,'""')+'"':kw,r.bid].join(','));
    }
    const files=[];
    for(let i=0;i<out.length;i+=10000) {
      const chunk=encode949(out.slice(i,i+10000).join('\r\n')+'\r\n');
      const file=new Uint8Array(template.length+chunk.length); file.set(template); file.set(chunk,template.length); files.push(file);
    }
    return files;
  }
  function manualBid(value){
    const s=text(value);
    return /^\d{1,6}$/.test(s) && bidOK(Number(s)) ? Number(s) : null;
  }
  function canEdit(row){return Boolean(row?.d&&row.n&&!row.editBlock);}
  function finalBid(row,value){
    if(!canEdit(row))return null;
    const n=manualBid(value);
    return n===row.n.bid?null:n;
  }
  const api={header,parseSheet,period,evaluate,matchPreview,matchReasons,csvFiles,bidOK,dayKst,manualBid,canEdit,finalBid};
  if(typeof module==='object' && module.exports) module.exports=api;
  else window.BidRules=api;
})();

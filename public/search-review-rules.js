(() => {
  const text=v=>String(v??'').trim(), norm=v=>text(v).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,''), keyword=v=>text(v).replace(/\s+/g,'');
  const cols={ term:['검색어','사용자검색어','Search Keyword'], type:['검색유형','검색어유형','Search Keyword Type'], device:['기기','PC/모바일','PC 모바일 유형','PC Mobile Type'], camp:['캠페인','캠페인명'], campId:['캠페인ID','Campaign ID'], group:['광고그룹','광고그룹명'], groupId:['광고그룹ID','AD Group ID'], media:['매체','매체이름','매체명'], mediaId:['매체코드','Media Code'], date:['일별','일자','날짜','Date'], imp:['노출','노출수','Impression'], clicks:['클릭','클릭수','Click'], cost:['총비용','비용','광고비','총비용(VAT포함)','총비용(VAT별도)','비용(VAT별도/마크업 포함)','Cost','Sales Amt'], conv:['전환','전환수','전환건수','총전환수','신청하기','신청수','Conversion Count','Conversions'] };
  const aliases=Object.fromEntries(Object.entries(cols).map(([k,v])=>[k,new Set(v.map(norm))]));
  const measure=['imp','clicks','cost','conv'];
  function header(row){
    if(!Array.isArray(row))return null;
    const h={}, keys=row.map(norm);
    for(const [k,vs] of Object.entries(aliases)){
      const hits=keys.flatMap((v,i)=>vs.has(v)?[i]:[]);
      if(hits.length)h[k]=hits.length===1?hits[0]:-1;
    }
    return 'term' in h && 'clicks' in h && 'cost' in h ? h:null;
  }
  function number(v){const s=text(v).replace(/[\s₩]|원$/g,'');if(!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(s))return null;const x=Number(s.replace(/,/g,''));return Number.isFinite(x)&&x<=1e15?x:null;}
  function iso(v){const s=text(v), m=/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})\.?$/.exec(s);if(!m)return '';const d=m[1]+'-'+m[2].padStart(2,'0')+'-'+m[3].padStart(2,'0');const at=Date.parse(d);return Number.isFinite(at)&&new Date(at).toISOString().slice(0,10)===d?d:'';}
  function reportDay(v){
    const s=text(v);if(/^\d{8}$/.test(s))return iso(s.slice(0,4)+'-'+s.slice(4,6)+'-'+s.slice(6));
    if(/^\d{5}(?:\.0+)?$/.test(s)&&+s>=35000&&+s<=80000)return new Date(Date.UTC(1899,11,30)+Number(s)*86400000).toISOString().slice(0,10);
    return iso(s);
  }
  const device=v=>{const k=norm(v);return ['pc','p','desktop'].includes(k)?'PC':['모바일','mob','mo','mobile','m'].includes(k)?'모바일':['pc모바일','합산','전체','all'].includes(k)?'합산':text(v)||'미확인';};
  const type=v=>{const k=norm(v);return ['확장','확장검색','1'].includes(k)?'확장':['일치유사검색어','유사검색어','2'].includes(k)?'일치(유사검색어)':['일치','0','5'].includes(k)?'일치':text(v)||'미확인';};
  function parse(rows){
    if(rows.length>50050)throw Error('한 시트에 5만 행까지 분석할 수 있어요. 기간을 나눠 주세요.');
    const i=rows.findIndex(header);if(i<0)return null;
    const h=header(rows[i]);
    if(Object.values(h).includes(-1))throw Error('같은 의미의 열이 여러 개 있어요. 특히 비용·전환은 쓰려는 기준 한 열만 남겨 주세요.');
    const result=[], seen=new Map();let duplicates=0, skipped=0, invalidDays=0;const dates=new Set();
    for(let j=i+1;j<rows.length;j++){
      const r=rows[j],v=k=>r[h[k]], raw=text(v('term')), term=keyword(raw);
      if(!term||term==='-'||/^(?:총합계|전체합계|소계|합계|총계|total|subtotal|grandtotal)$/i.test(term)||(aliases.term.has(norm(raw))&&header(r))){if(term)skipped++;continue;}
      const date=reportDay(v('date')), t=type(v('type')), d=device(v('device')), camp=text(v('camp'))||text(v('campId')), group=text(v('group'))||text(v('groupId')), media=text(v('media'))||text(v('mediaId'));
      const scope=[text(v('campId'))||camp,text(v('groupId'))||group];
      const bucket=JSON.stringify([raw,t,d,...scope,text(v('mediaId'))||media]);
      const id=JSON.stringify([bucket,date||text(v('date'))]);
      if(seen.has(id)){duplicates++;seen.get(id).duplicate=true;continue;}
      const row={id,bucket,scope,term,raw,date,type:t,device:d,camp,group,media,line:j+1,measure:Object.fromEntries(measure.map(k=>[k,number(v(k))]))};
      if(date)dates.add(date);else if('date' in h)invalidDays++;result.push(row);seen.set(id,row);
    }
    return {rows:result,duplicates,skipped,invalidDays,dated:'date' in h,dates:[...dates].sort(),labels:Object.fromEntries(Object.keys(h).map(k=>[k,text(rows[i][h[k]])]))};
  }
  const cached=new WeakMap();
  function rollup(data){
    if(cached.has(data))return cached.get(data);
    const groups=new Map(), convs=new Set();
    for(const r of data.rows){
      const id=r.bucket||r.id, key=JSON.stringify([r.term.toLowerCase(),...(r.scope||[r.camp,r.group])]);
      if(r.measure.conv>0)convs.add(key);
      let a=groups.get(id);
      if(!a){a={...r,id,measure:{...r.measure},scopeKey:key};groups.set(id,a);continue;}
      a.duplicate||=r.duplicate||!r.date||!a.date;
      for(const k of measure)a.measure[k]=a.measure[k]==null||r.measure[k]==null?null:a.measure[k]+r.measure[k];
    }
    const out=[...groups.values()];for(const x of out)x.hasMatchedConversion=convs.has(x.scopeKey);
    cached.set(data,out);return out;
  }
  function decide(row,opts){
    const {cost,conv,clicks}=row.measure, target=number(opts.target), minClicks=number(opts.minClicks)||20, minConv=number(opts.minConv)||3;
    const cpa=cost!=null&&conv>0?cost/conv:null;
    const ret=(status,reason)=>({status,reason,cpa});
    if(row.duplicate)return ret('sample','같은 검색어·조건 행이 중복돼 수치를 합치지 않았어요. 원본을 확인해 주세요.');
    if(opts.invalidDays)return ret('sample','일별 날짜를 읽지 못한 행이 있어요. 날짜·소계 행을 확인해 주세요.');
    if(opts.beforeChange)return ret('sample','2025-07-01 이전 집계 기준이 포함돼요. 기준 변경 전·후를 나눠 주세요.');
    if(cost==null||clicks==null||conv==null)return ret('sample','클릭·비용·전환 중 미집계 값이 있어요. 빈칸과 대시는 0으로 판단하지 않아요.');
    if(!opts.confirmed)return ret('sample','집계 기간과 전환 기준, 전환 지연을 확인하면 후보를 분류해요.');
    if(clicks<minClicks)return ret('sample','클릭 표본이 기준보다 적어요.');
    if(!(target>0))return ret('sample','목표 CPA가 없어 등록·제외 후보를 판단하지 않아요.');
    const eligible=['확장','일치(유사검색어)'].includes(row.type);
    if(conv===0&&cost>=2*target&&row.hasMatchedConversion)return ret('keep','같은 광고그룹의 다른 조건에서 전환이 확인돼 제외 후보로 표시하지 않아요.');
    if(conv===0&&cost>=2*target)return eligible?ret('exclude','목표 CPA의 2배 이상을 썼지만 전환 0건. 검색 의도와 추적을 먼저 확인해 주세요.'):ret('keep','전환 0건·비용 누적. 제외 지원 유형으로 확인되지 않아 수동 점검만 권장해요.');
    if(conv>=minConv&&cost>0&&cpa<=target){
      if(!eligible)return ret('keep','목표 CPA 이내지만 일치 유형이거나 유형 미확인이라 등록 여부부터 확인해 주세요.');
      return ret('add','전환 표본 기준과 목표 CPA를 충족해요. 기존 등록 여부·상품 관련성을 확인한 뒤 검토하세요.');
    }
    if(conv<minConv)return ret('sample','전환 표본이 기준보다 적어요.');
    return ret('keep',cost===0?'비용 0으로 기록돼 원본의 집계 기준을 확인해 주세요.':'등록·제외 후보 조건에 해당하지 않아요.');
  }
  const guardExport=v=>typeof v==='string'&&/^[\s\uFEFF]*[=+\-@]/.test(v)?"'"+v:v;
  const api={header,parse,rollup,decide,number,iso,keyword,guardExport};
  if(typeof module==='object'&&module.exports)module.exports=api;else window.SearchReviewRules=api;
})();

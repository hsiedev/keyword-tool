// 입찰 변경 목록과 네이버 RAW의 1:1 연결. 성과 분석이나 입찰가 계산은 하지 않아요.
(function () {
  'use strict';
  // 키워드 키·요약 줄 규칙은 화면·서버가 같이 쓰는 kw-key.js · naver-export.js를 따라요 (2026-12-11 재설계 Phase 0)
  const node = typeof module !== 'undefined' && module.exports;
  const KwKey = node ? require('./kw-key.js') : window.KwKey;
  const NaverExport = node ? require('./naver-export.js') : window.NaverExport;
  const MIN_BID = 70, MAX_BID = 100000, BID_STEP = 10, MAX_CSV_ROWS = 10000;
  const BID_HELP = '새 입찰가는 70~100,000원, 10원 단위로 입력해 주세요.';
  const header = v => String(v ?? '').replace(/^\ufeff/, '').replace(/[（(].*$/, '').replace(/[\s_-]/g, '').toLowerCase();
  const text = v => String(v ?? '').trim();
  const key = v => KwKey.k1(v); // K1: NFC · 띄어쓰기·보이지 않는 문자 제거 · 소문자
  const has = v => text(v) !== '';
  const gidOk = v => typeof v === 'string' && v.length <= 128 && /^grp-[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/.test(v);
  const idOk = v => typeof v === 'string' && v.length <= 128 && /^nkw-[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/.test(v);
  const literalKw = v => typeof v === 'string' && !!key(v) && !/[\x00-\x1f\x7f\ufffd]/.test(v);
  const outputKw = v => literalKw(v) && !/^[=+@-]/.test(v.trimStart());
  const KW = ['키워드', '등록키워드', '키워드명', 'keyword'];
  const GID = ['광고그룹id', '광고그룹고유id', 'nccadgroupid', 'adgroupid'];
  const ID = ['키워드id', '키워드고유id', 'ncckeywordid', 'keywordid'];
  const NEW_BID = ['변경입찰가', '새입찰가', '조정입찰가', 'newbid'];
  const CURRENT = ['입찰가', '현재입찰가'];
  const OWN = ['키워드입찰가'];
  const GROUP_BID = ['기본입찰가', '광고그룹입찰가'];
  const TYPE = ['입찰가유형', '입찰유형', '기본입찰가사용', 'usegroupbidamt'];
  const GROUP = ['광고그룹명', '광고그룹', 'adgroupname'];
  const CAMPAIGN = ['캠페인명', '캠페인', 'campaignname'];
  const PC_URL = ['pcurl','pc연결url','pc랜딩url'];
  const MOBILE_URL = ['mobileurl','mobile연결url','모바일url','모바일연결url','모바일랜딩url'];
  function explicitUrl(value) {
    if (typeof value !== 'string' || !/^https?:\/\//i.test(value) || /[\s\x00-\x1f\x7f\\\ufffd]/.test(value)) return '';
    try { const u = new URL(value); return u.hostname && !u.username && !u.password ? value : ''; }
    catch { return ''; }
  }
  const DETAIL = [...ID,...GID,...NEW_BID,...CURRENT,...OWN,...GROUP_BID,...TYPE,...GROUP,...CAMPAIGN,'상태','키워드상태','등록시각','수정시각','등록일','수정일'];
  const REPORT_METRICS = ['노출수','클릭수','총비용'];
  const rawNames = {gid:GID, id:ID, kw:KW};
  const matches = (r, names) => Array.from(r ?? []).flatMap((v, i) => names.includes(header(v)) ? [i] : []);
  const any = r => r?.some(has);
  function index(r, names, label) {
    const cells = matches(r, names);
    if (cells.length > 1) throw Error(`${label} 열이 여러 개예요. 쓸 열 하나만 남겨 주세요.`);
    return cells[0] ?? -1;
  }
  const hasColumn = (row, names) => matches(row, names).length > 0;
  function isTargetHeader(row) { return hasColumn(row,KW); }
  function isRawHeader(row) { return Object.values(rawNames).every(a => hasColumn(row,a)); }
  function isFileRawHeader(row) {
    return isRawHeader(row) || (hasColumn(row,KW) && hasColumn(row,ID) && hasColumn(row,[...CURRENT,...OWN,...GROUP_BID]));
  }
  const isSummary = (r, kw, detail) => NaverExport.isSummary(r[kw]) && !detail.some(i => has(r[i]));
  const parseBid = v => {
    const s = text(v);
    if (!/^\d+$/.test(s)) return null;
    const n = Number(s);
    return n >= MIN_BID && n <= MAX_BID && n % BID_STEP === 0 ? n : null;
  };
  function observedBid(v) {
    // RAW의 표시용 천 단위 쉼표/원만 인정해요. 소수나 불완전한 금액은 미확인이에요.
    const s = text(v).replace(/\s*원$/, '');
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(s)) return null;
    const n = Number(s.replace(/,/g, ''));
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  }
  function rawBid(r) { return typeof r?.bid === 'number' && Number.isSafeInteger(r.bid) && r.bid > 0 ? r.bid : null; }

  function literalCells(formulas, line, columns) {
    if (formulas?.size && columns.some(col => col >= 0 && formulas.has(`${line}:${col}`))) {
      throw Error(`${line}행의 키워드·ID 또는 입찰가에 수식이 있어요. 그 셀을 복사해 ‘값 붙여넣기’ 한 뒤 파일을 넣어 주세요.`);
    }
  }
  function readTargets(rows, {plain = false, formulas} = {}) {
    const first = rows.findIndex(any);
    if (first < 0) throw Error('키워드가 있는 행이 없어요.');
    // Move past report titles only when another header column confirms this is a table, not a free-form list.
    const later = !plain && !hasColumn(rows[first],KW)
      ? rows.slice(first+1,50).findIndex(r => hasColumn(r,KW) && hasColumn(r,DETAIL)) : -1;
    const at = later >= 0 ? first+1+later : first;
    const h = rows[at], kw = index(h, KW, '키워드'), withHeader = kw >= 0;
    const gid = withHeader ? index(h, GID, '광고그룹ID') : -1;
    const id = withHeader ? index(h, ID, '키워드ID') : -1;
    const bid = withHeader ? index(h, NEW_BID, '변경 입찰가') : -1;
    const detail = matches(h,DETAIL), report = withHeader && (id >= 0 || hasColumn(h,REPORT_METRICS));
    const used = [withHeader ? kw : 0,gid,id,bid];
    if (withHeader) literalCells(formulas,at+1,used);
    const result = []; let skippedSummary = 0;
    for (let i = at + Number(withHeader); i < rows.length; i++) {
      const r = rows[i];
      literalCells(formulas,i+1,used);
      if (!any(r)) continue;
      if (!withHeader && r.slice(1).some(has)) throw Error('열이 여러 개면 ‘키워드’ 머리글을 넣어 주세요. 새 입찰가를 가져오려면 ‘변경입찰가’ 열을 사용해 주세요.');
      if (report && isSummary(r,kw,detail)) { skippedSummary++; continue; }
      const w = r[withHeader ? kw : 0];
      result.push({ line:i+1, kw:text(w), id:text(r[id]), gid:text(r[gid]), bid:text(r[bid]), ...(typeof w === 'number' ? {inputError:'숫자로 저장된 키워드예요. 원문을 확인해 텍스트로 저장해 주세요.'} : {}) });
    }
    if (!result.length) throw Error('키워드가 있는 행이 없어요.');
    return {rows:result,skippedSummary,withHeader};
  }
  function readTargetText(source) {
    const rows = String(source ?? '').replace(/^\ufeff/, '').split(/\r\n|\r|\n/).map(s => [s]);
    return readTargets(rows,{plain:true});
  }
  const parseTargets = rows => readTargets(rows).rows;
  const parseTargetText = source => readTargetText(source).rows;

  function inspectRaw(rows, {formulas} = {}) {
    const at = rows.slice(0, 50).findIndex(isFileRawHeader);
    if (at < 0) throw Error('네이버 광고다운로드 원본에서 ‘키워드 · 키워드ID’와 광고그룹ID 또는 기존 입찰가 열을 찾지 못했어요.');
    if (rows.slice(0, at).some(r => r?.some(v => /7\s*행부터\s*입력값/.test(text(v))))) throw Error('수정용 양식이 아닌 네이버 광고다운로드 원본을 넣어 주세요.');
    const h = rows[at];
    const col = (names, label) => index(h, names, label);
    const gid = col(GID, '광고그룹ID'), id = col(ID, '키워드ID'), kw = col(KW, '키워드');
    const group = col(GROUP, '광고그룹명'), campaign = col(CAMPAIGN, '캠페인명');
    const urlColumn = names => { const cols = matches(h,names); return cols.length === 1 && !formulas?.has(`${at+1}:${cols[0]}`) ? cols[0] : -1; };
    const pc = urlColumn(PC_URL), mobile = urlColumn(MOBILE_URL);
    const amount = col(CURRENT, '현재 입찰가'), keywordBid = col(OWN, '키워드 입찰가');
    const normalBid = col(GROUP_BID, '그룹 기본 입찰가'), type = col(TYPE, '입찰가 유형');
    const detail = matches(h,DETAIL), needsGroup = gid < 0;
    const used = [kw,gid,id,campaign,group,amount,keywordBid,normalBid,type];
    literalCells(formulas,at+1,used);
    const parsed = []; let skippedSummary = 0;
    for (let i = at + 1; i < rows.length; i++) {
      const r = rows[i];
      literalCells(formulas,i+1,used);
      if (!any(r)) continue;
      const w = r[kw], a = text(r[gid]), b = text(r[id]);
      if (isSummary(r,kw,detail)) { skippedSummary++; continue; }
      if ((!needsGroup && !gidOk(a)) || !idOk(b) || !literalKw(w)) throw Error(`네이버 RAW ${i + 1}행의 ${needsGroup ? '키워드ID·키워드' : '광고그룹ID·키워드ID·키워드'}를 확인해 주세요. 일부 행을 빼고 매칭하지 않아요.`);
      const value = header(r[type]);
      const bidMode = /^(그룹|기본|기본입찰가|그룹입찰가|광고그룹입찰가|true|y|사용)$/.test(value) ? 'group' : /^(키워드|키워드입찰가|개별|false|n|미사용)$/.test(value) ? 'keyword' : '';
      const current = observedBid(r[amount]) ?? (bidMode === 'group' ? observedBid(r[normalBid]) : bidMode === 'keyword' || (type < 0 && normalBid < 0) ? observedBid(r[keywordBid]) : null);
      const pcUrl = formulas?.has(`${i+1}:${pc}`) ? '' : explicitUrl(r[pc]);
      const mobileUrl = formulas?.has(`${i+1}:${mobile}`) ? '' : explicitUrl(r[mobile]);
      parsed.push({line:i+1,gid:a,id:b,kw:w,group:text(r[group]),campaign:text(r[campaign]),bid:current,bidMode,...(pcUrl ? {pcUrl} : {}),...(mobileUrl ? {mobileUrl} : {})});
    }
    if (!parsed.length) throw Error('네이버 RAW에 키워드 데이터가 없어요.');
    if (needsGroup && ['group','campaign'].some(k => new Set(parsed.map(r=>r[k]).filter(Boolean)).size > 1)) {
      throw Error('RAW에 여러 캠페인 또는 광고그룹이 있어요. 광고그룹ID를 직접 입력하려면 한 광고그룹의 원본만 넣어 주세요.');
    }
    return {rows:parsed,needsGroup,skippedSummary};
  }
  function bindRawGroup(report, input) {
    const id = text(input);
    if (!report.needsGroup) throw Error('원본에 광고그룹ID 열이 있으면 직접 입력으로 바꿀 수 없어요.');
    if (!gidOk(id)) throw Error('광고그룹 ID를 확인해 주세요. grp-로 시작하는 ID를 넣어 주세요.');
    return report.rows.map(r => ({...r,gid:id}));
  }
  function parseRaw(rows) {
    const report = inspectRaw(rows);
    if (report.needsGroup) throw Error('광고그룹ID 열이 없어요. 한 광고그룹의 원본인지 확인하고 광고그룹 ID를 직접 입력해 주세요.');
    return report.rows;
  }

  function groupIndex(rows, fn) {
    const out = new Map();
    for (const row of rows) {
      const k = fn(row);
      if (!k) continue;
      if (!out.has(k)) out.set(k, []);
      out.get(k).push(row);
    }
    return out;
  }
  function match(targets, raw) {
    const words = groupIndex(raw, r => key(r.kw)), ids = groupIndex(raw, r => r.id);
    const results = targets.map((target, index) => {
      const result = (status, message, candidates = [], row = null) => ({index,target,status,message,candidates,raw:row});
      if (target.inputError || !literalKw(target.kw)) return result('invalid', target.inputError || '입력 파일의 키워드가 비었거나 올바르지 않아요.');
      if ((target.gid && !gidOk(target.gid)) || (target.id && !idOk(target.id))) return result('invalid', '입력 파일의 광고그룹ID 또는 키워드ID 형식이 달라요.');
      const k = key(target.kw);
      const sameWord = words.get(k) || [];
      const candidates = target.id ? ids.get(target.id) || [] : target.gid ? sameWord.filter(r => r.gid === target.gid) : sameWord;
      if (!candidates.length) {
        if (sameWord.length) return result('conflict', '키워드는 있지만 입력한 광고그룹ID 또는 키워드ID와 일치하지 않아요.', sameWord);
        return result('missing', '선택한 네이버 RAW에 일치하는 키워드가 없어요.');
      }
      if (candidates.length > 1) return result('ambiguous', target.id ? '같은 키워드ID가 RAW에 여러 번 있어요.' : 'RAW에 같은 키워드가 여러 건 있어요. 광고그룹을 좁히거나 파일에 키워드ID를 넣어 주세요.', candidates);
      const [r] = candidates;
      if (key(r.kw) !== k || (target.gid && target.gid !== r.gid)) return result('conflict', 'RAW의 키워드 또는 광고그룹ID가 입력 파일과 달라요.', candidates);
      if (!gidOk(r.gid) || !idOk(r.id) || !outputKw(r.kw)) return result('invalid', '네이버 RAW의 광고그룹ID·키워드ID·키워드 중 CSV에 쓸 수 없는 값이 있어요.', candidates);
      if (ids.get(r.id)?.length !== 1) return result('ambiguous', '같은 키워드ID가 RAW에 여러 번 있어요.', ids.get(r.id));
      try { encode949(r.kw); } catch { return result('invalid', 'RAW의 키워드를 네이버 원본 CSV 인코딩(CP949)으로 저장할 수 없어요.', candidates); }
      return result('matched', '광고그룹ID·키워드ID·키워드 일치', candidates, r);
    });
    const hits = groupIndex(results.filter(r => r.raw), r => r.raw.id);
    return results.map(r => r.raw && hits.get(r.raw.id).length > 1 ? {...r,raw:null,status:'duplicate',message:'입력 목록에서 같은 네이버 키워드ID가 두 번 이상 선택됐어요. 중복 행을 제거해 주세요.'} : r);
  }
  function review(results, bids = new Map()) {
    return results.map(r => {
      if (r.status !== 'matched') return {...r,newBid:null};
      const desired = bids.get(r.index) ?? r.target.bid;
      if (!has(desired)) return {...r,status:'noBid',message:'새 입찰가를 입력해 주세요.',newBid:null};
      const n = parseBid(desired);
      if (n == null) return {...r,status:'badBid',message:BID_HELP,newBid:null};
      if (n === rawBid(r.raw)) return {...r,status:'same',message:'현재 입찰가와 같아 변경하지 않아요.',newBid:n};
      return {...r,status:'ready',message:'내보내기 가능',newBid:n};
    });
  }
  function assessExport(targets, freshRaw, selected) {
    if (!selected.length) throw Error('검증을 통과한 내보내기 대상이 없어요.');
    const fresh = match(targets, freshRaw), counts = new Map();
    for(const old of selected)if(old.raw?.id)counts.set(old.raw.id,(counts.get(old.raw.id)||0)+1);
    const verified = [], excluded = [];
    for (const old of selected) {
      const r = fresh[old.index], before = old.raw, after = r?.raw;
      const line = r?.target?.line ?? old.target?.line ?? '?', kw = r?.target?.kw || old.target?.kw || '';
      if (!before || r?.status !== 'matched' || !after || ['gid','id','kw'].some(k => before[k] !== after[k]) || rawBid(before) !== rawBid(after) || (before.bidMode || '') !== (after.bidMode || '')) {
        excluded.push({line,kw,reason:'RAW 재검증에서 키워드·ID·현재 입찰가가 달라졌거나 1:1 매칭되지 않아요. RAW를 다시 불러와 확인해 주세요.'});
        continue;
      }
      const bid = parseBid(old.newBid);
      if (bid == null || bid === rawBid(after) || counts.get(after.id)!==1) {
        excluded.push({line,kw,reason:'새 입찰가나 중복 여부를 다시 확인해 주세요.'});
        continue;
      }
      verified.push({gid:after.gid,id:after.id,kw:after.kw,bid});
    }
    return {verified,excluded};
  }
  function validateExport(targets, freshRaw, selected) {
    const {verified,excluded}=assessExport(targets,freshRaw,selected);
    if(excluded.length){const {line,kw,reason}=excluded[0];throw Error(line+'행 '+kw+': '+reason);}
    return verified;
  }

  let legacyChars;
  function encode949(str) {
    if (!legacyChars) {
      const decoder = new TextDecoder('euc-kr');
      legacyChars = new Map();
      const bytes = new Uint8Array(2);
      for (let a = 0x81; a <= 0xfe; a++) for (let b = 0x41; b <= 0xfe; b++) {
        bytes[0] = a; bytes[1] = b;
        const v = decoder.decode(bytes);
        if (v.length === 1 && v.charCodeAt(0) >= 128 && v !== '\ufffd' && !legacyChars.has(v)) legacyChars.set(v, a << 8 | b);
      }
    }
    const out = [];
    for (const c of str) {
      const n = c.codePointAt(0);
      if (n < 128) out.push(n);
      else {
        const code = legacyChars.get(c);
        if (code == null) throw Error(`‘${c}’ 문자는 네이버 원본 CSV 인코딩(CP949)으로 저장할 수 없어요. RAW와 키워드를 확인해 주세요.`);
        out.push(code >> 8, code & 255);
      }
    }
    return new Uint8Array(out);
  }
  const quote = s => /[",\r\n]/.test(String(s)) ? '"' + String(s).replaceAll('"', '""') + '"' : String(s);
  function templateLines(template, registration = false) {
    const bytes = new Uint8Array(template);
    const expectedHeader = registration
      ? '광고그룹ID(필수),키워드(필수),PC URL(선택),모바일 URL(선택),"키워드입찰가(선택,숫자만)"'
      : '광고그룹ID (선택),키워드ID (필수),키워드 (선택),"키워드입찰가 (필수,숫자만)"';
    const templateError = () => Error(`네이버 키워드 ${registration ? '등록' : '입찰가 수정'} 원본 양식을 확인할 수 없어요.`);
    if (bytes.length !== (registration ? 713 : 538)) throw templateError();
    let lines;
    try { lines = new TextDecoder('euc-kr', {fatal:true}).decode(bytes).split(registration ? /\r+\n/ : '\r\n'); } catch { throw templateError(); }
    if (lines.length !== 7 || lines[5] !== expectedHeader || lines[6] !== '') throw templateError();
    return lines.slice(0,6);
  }
  const referenceBid = v => Number.isSafeInteger(v) && v > 0;
  function reviewWorkbookRows(template, parseCsv, selected, quotes, notes = []) {
    if (!selected.length) throw Error('검토할 1:1 일치 행이 없어요.');
    const rows = parseCsv(templateLines(template,true).join('\r\n'),true,',');
    for (let i = 0; i < 5; i++) if (notes[i]) rows[i][5] = notes[i];
    rows[5].push('PC 3순위 평균 입찰가 (원) · 검토용','모바일 3순위 평균 입찰가 (원) · 검토용');
    const seen = new Set();
    for (const r of selected) {
      const item = r.raw;
      if (!item || !gidOk(item.gid) || !idOk(item.id) || !outputKw(item.kw) || seen.has(item.id)) throw Error('검토 엑셀의 1:1 일치 행과 ID를 확인해 주세요.');
      seen.add(item.id);
      const q = quotes.get(key(item.kw));
      const cell = dev => referenceBid(q?.[dev]) ? q[dev] : q?.[dev] === '조회 실패' || q?.[dev] === '응답 없음' ? q[dev] : '미조회';
      rows.push([item.gid,item.kw,explicitUrl(item.pcUrl),explicitUrl(item.mobileUrl),parseBid(r.newBid),cell('pc'),cell('mobile')]);
    }
    return rows;
  }
  function csvFiles(template, rows) {
    const bytes = new Uint8Array(template);
    templateLines(bytes);
    if (!rows.length) throw Error('내보낼 행이 없어요.');
    const used = new Set();
    for (const r of rows) {
      if (!gidOk(r.gid) || !idOk(r.id) || !outputKw(r.kw) || parseBid(r.bid) == null || used.has(r.id)) throw Error('광고그룹ID·키워드ID·키워드·변경 입찰가를 다시 확인해 주세요.');
      used.add(r.id);
    }
    const files = [];
    for (let start = 0; start < rows.length; start += MAX_CSV_ROWS) {
      const body = rows.slice(start, start + MAX_CSV_ROWS).map(r => [r.gid,r.id,r.kw,parseBid(r.bid)].map(quote).join(',')).join('\r\n') + '\r\n';
      const tail = encode949(body);
      if (new TextDecoder('euc-kr', {fatal:true}).decode(tail) !== body) throw Error('CSV의 한글과 ID를 원본 그대로 저장하지 못했어요.');
      const out = new Uint8Array(bytes.length + tail.length);
      out.set(bytes); out.set(tail, bytes.length); files.push(out);
    }
    return files;
  }
  // 순위 추적에서 쓰는 빈 양식 전용. 확정 금액을 요구하는 csvFiles와 섞지 않아요.
  function bidDraftKeyword(kw) {
    if (!outputKw(kw)) return false;
    try { return new TextDecoder('euc-kr', {fatal:true}).decode(encode949(kw)) === kw; }
    catch { return false; }
  }
  function bidDraftPart(template, rows) {
    const bytes = new Uint8Array(template);
    templateLines(bytes);
    if (!rows.length || rows.length > MAX_CSV_ROWS) throw Error('입찰가 CSV 초안은 파일당 1~10,000행으로 만들어 주세요.');
    const used = new Set();
    const body = rows.map(r => {
      if ((r.gid !== '' && !gidOk(r.gid)) || !idOk(r.id) || !outputKw(r.kw) || used.has(r.id)) throw Error('초안의 광고그룹 ID와 키워드 ID를 다시 확인해 주세요.');
      used.add(r.id);
      return [r.gid,r.id,r.kw,''].map(quote).join(',');
    }).join('\r\n') + '\r\n';
    const tail = encode949(body);
    if (new TextDecoder('euc-kr', {fatal:true}).decode(tail) !== body) throw Error('초안의 키워드를 원본 그대로 저장하지 못했어요.');
    const out = new Uint8Array(bytes.length + tail.length);
    out.set(bytes); out.set(tail, bytes.length);
    return out;
  }
  const api = { bidDraftKeyword, bidDraftPart, MIN_BID, MAX_BID, BID_STEP, MAX_CSV_ROWS, parseBid, readTargets, readTargetText, parseTargets, parseTargetText, inspectRaw, bindRawGroup, parseRaw, isTargetHeader, isRawHeader, isFileRawHeader, match, review, assessExport, validateExport, csvFiles, referenceBid, reviewWorkbookRows, keywordKey:key };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.BidMatch = api;
})();

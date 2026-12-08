(() => {
  'use strict';
  const BM = window.BidMatch, $ = id => document.getElementById(id);
  const esc = x => String(x ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const n = x => Number(x).toLocaleString('ko-KR');
  const won = x => Number.isFinite(x) && x > 0 ? `${n(x)}원` : '미확인';
  const modeName = m => ({group:'그룹 기본',keyword:'키워드 개별'}[m] || '유형 미확인');
  const labels = {ready:'변경 준비',noBid:'입찰가 미입력',badBid:'입찰가 오류',same:'변경 없음',missing:'일치 없음',ambiguous:'RAW 복수 일치',duplicate:'대상 중복',invalid:'값 오류',conflict:'키워드·ID 불일치'};
  const priceHelp = BM ? `${n(BM.MIN_BID)}~${n(BM.MAX_BID)}원 · ${n(BM.BID_STEP)}원 단위 · 숫자만` : '';
  const maxCsv = BM?.MAX_CSV_ROWS ?? 10000, maxFile = 30 * 1024 * 1024, quoteBatchSize = 50;
  const csvName = 'ko_edit_keyword_bid_template', fileAccept = '.txt,.csv,.tsv,.xlsx';
  const view = document.createElement('div');
  view.id = 'bidView'; view.className = 'hidden';
  view.innerHTML = `<div class="bm-shell">
    <main id="bidReviewPane">
      <header class="bm-hero"><h2>키워드 입찰가 조정</h2><p>등록된 키워드를 정확히 찾아, 내가 입력한 가격만 네이버 수정용 CSV로 만들어요. 네이버에 자동으로 변경하거나 업로드하지 않아요.</p></header>
      <div class="bm-inputs">
        <section class="bm-card" aria-labelledby="bmTargetTitle" data-file-drop>
          <h3 id="bmTargetTitle"><span class="bm-step">1</span>대상 키워드 올리기</h3>
          <p class="bm-sub" id="bmTargetHelp">TXT는 한 줄에 키워드 하나씩, 여러 열짜리 표는 ‘키워드’ 머리글을 넣어 주세요. ‘변경입찰가’, ‘광고그룹ID’, ‘키워드ID’ 열은 선택이에요.</p>
          <label class="bm-file bm-spaced fd-box">대상 파일 선택 또는 드롭 (XLSX, CSV, TSV, TXT)<input id="bmTargetFile" type="file" accept="${fileAccept}" aria-describedby="bmTargetHelp"></label>
          <p class="bm-status" id="bmTargetFileStatus" role="status"></p>
          <label class="bm-field bm-spaced hidden" id="bmTargetSheetBox">대상 엑셀 시트<select class="inp" id="bmTargetSheet"></select></label>
          <div class="bm-paste bm-spaced">
            <label class="bm-field">키워드·표 붙여넣기<textarea class="inp" id="bmTargetText" rows="3" spellcheck="false" placeholder="한 줄에 키워드 하나 또는 머리글이 있는 표" aria-describedby="bmTargetHelp"></textarea></label>
            <div class="bm-line"><button class="btn sm" id="bmReadTargetText" type="button" disabled>붙여넣은 키워드 불러오기</button><span class="bm-status" id="bmTargetTextStatus" role="status"></span></div>
          </div>
          <div class="bm-line bm-spaced"><button class="btn sm hidden" id="bmRemoveTarget" type="button">대상 빼기</button><span class="bm-status" id="bmTargetStatus" role="status"></span></div>
        </section>
        <section class="bm-card" aria-labelledby="bmRawTitle">
          <h3 id="bmRawTitle"><span class="bm-step">2</span>네이버 광고 원본(RAW) 읽기</h3>
          <div class="bm-line bm-source-tabs" role="group" aria-label="네이버 원본 읽는 방법">
            <button class="btn sm" id="bmApiTab" type="button" aria-pressed="true">네이버 광고 API</button>
            <button class="btn sm" id="bmFileTab" type="button" aria-pressed="false">광고다운로드 파일·붙여넣기</button>
          </div>
          <div id="bmApiPane">
            <p class="bm-sub">설정에 연결된 네이버 검색광고 계정을 사용해요. 캠페인과 그룹을 고르기 전에는 키워드를 읽지 않아요.</p>
            <div class="bm-line"><button class="btn sm" id="bmGetCampaigns" type="button">캠페인 목록 불러오기</button><span class="bm-sub" id="bmAccount"></span></div>
            <div class="bm-scopes">
              <label class="bm-field">캠페인<select class="inp" id="bmCampaign"><option value="">캠페인 선택</option></select></label>
              <label class="bm-field">광고그룹<select class="inp" id="bmGroup"><option value="">광고그룹 선택</option></select></label>
            </div>
            <div class="bm-actions bm-spaced">
              <button class="btn sm hidden" id="bmRetryGroups" type="button">그룹 목록 다시 읽기</button>
              <button class="btn pri" id="bmReadApi" type="button">선택 범위 RAW 읽기</button>
              <button class="btn hidden" id="bmStopApi" type="button">읽기 중지</button>
            </div>
          </div>
          <div id="bmFilePane" class="hidden" data-file-drop>
            <p class="bm-sub" id="bmRawHelp">네이버 검색광고 ‘광고다운로드’ 원본을 넣으세요. 키워드·키워드ID와 머리글이 필요해요. 광고그룹 ID 열이 없는 키워드 목록은 기존 입찰가 열이 있어야 하고, 한 광고그룹에서 내려받은 파일만 사용할 수 있어요.</p>
            <label class="bm-file fd-box">RAW 파일 선택 또는 드롭 (TXT / TSV / CSV / XLSX)<input id="bmRawFile" type="file" accept="${fileAccept}" aria-describedby="bmRawHelp"></label>
            <label class="bm-field bm-spaced hidden" id="bmRawSheetBox">광고다운로드 시트<select class="inp" id="bmRawSheet"></select></label>
            <p class="bm-status" id="bmRawFileStatus" role="status"></p>
            <div class="bm-paste bm-spaced">
              <label class="bm-field">TXT 원본(RAW) 붙여넣기<textarea class="inp" id="bmRawText" rows="3" spellcheck="false" placeholder="머리글을 포함해 광고 원본 표를 붙여넣으세요" aria-describedby="bmRawHelp"></textarea></label>
              <div class="bm-line"><button class="btn sm" id="bmReadRawText" type="button" disabled>붙여넣은 RAW 불러오기</button><span class="bm-status" id="bmRawTextStatus" role="status"></span></div>
            </div>
            <fieldset class="bm-paste bm-spaced hidden" id="bmRawGroupBox" aria-describedby="bmRawGroupBasis bmRawGroupHelp">
              <legend>광고그룹 ID 직접 입력</legend>
              <p class="bm-status" id="bmRawGroupBasis" role="status"></p>
              <p class="bm-sub" id="bmRawGroupHelp">원본에 광고그룹 ID 열이 없어요. 이 원본의 모든 키워드에 같은 ID를 사용해요. 여러 그룹이면 한 그룹씩 넣어 주세요. 파일만으로는 네이버의 실제 소속을 확인할 수 없어요.</p>
              <label class="bm-field">광고그룹 ID<input class="inp" id="bmManualGroup" type="text" autocomplete="off" spellcheck="false" placeholder="grp-로 시작하는 ID"></label>
              <div class="bm-spaced"><label><input id="bmManualGroupAck" type="checkbox"> 이 키워드가 모두 위 광고그룹에서 내려받은 것임을 확인했어요.</label></div>
              <div class="bm-actions bm-spaced"><button class="btn pri" id="bmApplyRawGroup" type="button" disabled>이 광고그룹 ID로 RAW 불러오기</button><button class="btn sm" id="bmCancelRawGroup" type="button">가져오기 취소</button><span class="bm-status" id="bmRawGroupStatus" role="status"></span></div>
            </fieldset>
            <button class="btn sm bm-spaced hidden" id="bmRemoveRaw" type="button">읽은 RAW 빼기</button>
          </div>
          <p class="bm-status" id="bmRawStatus" role="status"></p>
        </section>
      </div>
      <section class="bm-card" aria-labelledby="bmMatchTitle">
        <h3 id="bmMatchTitle"><span class="bm-step">3</span>정확 매칭하고 새 입찰가 검토</h3>
        <p class="bm-sub">키워드는 띄어쓰기·영문 대소문자만 정리해 정확히 비교해요. ID를 넣었다면 ID도 일치해야 해요. 대상 목록이나 RAW를 바꾸면 기존 검토와 입력한 가격은 초기화돼요.</p>
        <div class="bm-actions"><button class="btn pri" id="bmMatch" type="button">정확 매칭 실행</button><span class="bm-status" id="bmMatchStatus" role="status"></span></div>
        <div id="bmResults" class="hidden">
          <p class="bm-summary" id="bmSummary"></p>
          <div class="bm-line bm-tools">
            <div>
              <label class="bm-field bm-search">키워드 / ID 검색<input class="inp" id="bmSearch" type="search" autocomplete="off" placeholder="키워드, 키워드ID, 그룹ID"></label>
              <label class="bm-field">검토 상태<select class="inp" id="bmFilter"><option value="">전체</option><option value="unresolved">미해결 전체</option></select></label>
            </div>
            <div class="bm-bulk">
              <label class="bm-field">일괄 입찰가 (원)<input class="inp" type="text" inputmode="numeric" id="bmBulkBid" autocomplete="off" placeholder="숫자만"></label>
              <button class="btn sm" id="bmBulkApply" type="button">현재 범위 빈칸만 채우기</button>
            </div>
          </div>
          <p class="bm-status" id="bmBulkStatus" role="status"></p>
          <p class="bm-sub" id="bmPriceHelp">새 입찰가: ${priceHelp}. 엑셀에 적힌 값은 그대로 표시해요. 일괄 입력은 검색·필터 범위(모든 페이지)의 매칭된 빈칸만 채워요.</p>
          <div class="bm-table-wrap" id="bmTableWrap" role="region" tabindex="0" aria-label="입찰 검토 표, 가로로 스크롤할 수 있어요">
            <table class="bm-table" aria-label="키워드 매칭과 입찰가 검토"><thead><tr><th class="bm-line-no" scope="col">행</th><th class="bm-key" scope="col">대상 키워드</th><th class="bm-raw" scope="col">네이버 RAW 키워드 / ID</th><th class="bm-price" scope="col">RAW 입찰가</th><th class="bm-new" scope="col">새 입찰가 (원)</th><th scope="col">검토 상태</th></tr></thead><tbody id="bmRows"></tbody></table>
          </div>
          <div class="bm-line bm-pages"><button type="button" class="btn sm" id="bmPrev">이전</button><span id="bmPage"></span><button type="button" class="btn sm" id="bmNext">다음</button><label>페이지당<select class="hsel" id="bmPageSize"><option>25</option><option selected>50</option><option>100</option></select></label></div>
        </div>
      </section>
      <section class="bm-card hidden" id="bmExport" aria-labelledby="bmExportTitle">
        <h3 id="bmExportTitle"><span class="bm-step">4</span>검토 엑셀 · 네이버 수정용 CSV</h3>
        <p class="bm-summary" id="bmExportScope"></p>
        <div class="bm-downloads">
          <div><h4>검토용 엑셀</h4><p class="bm-sub">1:1 일치한 행을 네이버 키워드 등록 양식 순서로 담아요. 새 입찰가를 입력하지 않아도 받을 수 있어요. 오른쪽 F·G열은 삭제 가능한 PC·모바일 3순위 평균 입찰가예요. 최근 4주 참고값이며, 새 입찰가에는 넣지 않아요.</p>
          <div class="bm-actions"><button type="button" class="btn pri" id="bmXlsx">3순위 포함 검토 엑셀 받기</button><button type="button" class="btn hidden" id="bmSkipQuotes">조회를 건너뛰고 받기</button></div></div>
          <div><h4>네이버에 적용할 파일</h4><p class="bm-sub" id="bmExportBasis"></p><p class="bm-sub">업로드는 검토 엑셀이 아닌 아래 CSV를 사용하세요. 양식의 1~6행을 유지하고 변경 대상 ${n(maxCsv)}행마다 파일을 나눠요. 검토 열은 CSV에 넣지 않아요.</p>
          <div class="bm-actions"><button type="button" class="btn" id="bmCsv">재검증 후 CSV 받기</button><button type="button" class="btn" id="bmTxt">검증 결과 TXT</button></div></div>
        </div>
        <div class="bm-actions"><button type="button" class="btn hidden" id="bmStopExport">내보내기 중지</button></div>
        <p class="bm-status" id="bmExportStatus" role="status"></p>
        <div class="bm-parts" id="bmParts"></div>
      </section>
    </main>
  </div>`;
  $('main').after(view);
  const show = (id, on) => $(id).classList.toggle('hidden', !on);
  const say = (id, text = '', tone = '') => { const el = $(id); el.textContent = text; el.dataset.tone = tone; };
  const message = e => e?.message || '처리하지 못했어요. 다시 시도해 주세요.';
  const fillOptions = (id, placeholder, items) => $(id).replaceChildren(new Option(placeholder, ''), ...items.map(([label,value]) => new Option(label, value)));
  const clock = t => new Date(t).toLocaleTimeString('ko-KR', {timeZone:'Asia/Seoul',hour:'2-digit',minute:'2-digit',second:'2-digit'});
  const between = t => `${n(Math.floor((Date.now() - t) / 1000))}초 경과`;
  const immutable = rows => Object.freeze(rows.map(r => Object.freeze({...r})));
  const allGroups = '*';
  let source = 'api', targets = [], targetLabel = '', pastedTargetText = null, raw = null, pastedRawText = null, confirmingRaw = false;
  let targetBook = null, rawBook = null, targetEpoch = 0, fileEpoch = 0, readingTarget = false;
  let pendingRaw = null, readingRaw = false;
  let apiTask = null, account = '', campaigns = [], campaignId = '', groups = [], groupKey = '', groupFailed = false;
  let matches = null, reviewed = [], matchEpoch = 0, matching = false, pageIndex = 0;
  const edits = new Map();
  let exportTask = null, preparedTimer = 0;
  window.__BID = {
    show(on) { show('bidView', Boolean(on)); if (!on) return; for (const id of ['main','banners','tabs']) $(id)?.classList.add('hidden'); history.replaceState(null, '', location.pathname + location.search + '#bid'); },
    hide() { show('bidView', false); }
  };
  if (!BM || !window.XlsxLite) { say('bmMatchStatus', '입찰 조정 모듈을 불러오지 못했어요. 화면을 새로고침해 주세요.', 'error'); view.querySelectorAll('#bidReviewPane input, #bidReviewPane textarea, #bidReviewPane button').forEach(el => { el.disabled = true; }); return; }

  function cancelExport() {
    exportTask?.controller.abort(); exportTask = null;
    clearTimeout(preparedTimer); preparedTimer = 0;
    show('bmStopExport', false); show('bmSkipQuotes', false); $('bmParts').replaceChildren(); say('bmExportStatus');
  }
  function resetReview() {
    matchEpoch++; matching = false; matches = null; reviewed = []; edits.clear(); pageIndex = 0;
    for (const id of ['bmSearch','bmFilter','bmBulkBid']) $(id).value = '';
    $('bmRows').replaceChildren(); say('bmBulkStatus'); say('bmMatchStatus'); cancelExport();
    show('bmResults', false); show('bmExport', false); updateControls();
  }
  function clearTarget() { targets = []; targetLabel = ''; pastedTargetText = null; resetReview(); }
  function clearRaw() { raw = null; pastedRawText = null; resetReview(); }
  function keepRaw(rows, meta) { raw = {rows:immutable(rows), ...meta, at:Date.now()}; updateControls(); }
  const rawIsPending = () => readingRaw || confirmingRaw || Boolean(pendingRaw);
  const summaryNote = report => report.skippedSummary ? ` · 요약 ${n(report.skippedSummary)}행 제외` : '';
  function updateControls() {
    const input = $('bmTargetText').value, rawInput = $('bmRawText').value;
    $('bmReadTargetText').disabled = input === pastedTargetText || !input.trim();
    $('bmReadRawText').disabled = source !== 'file' || confirmingRaw || rawInput === pastedRawText || rawInput === pendingRaw?.meta.pastedText || !rawInput.trim();
    $('bmApplyRawGroup').disabled = !pendingRaw || confirmingRaw || !$('bmManualGroup').value.trim() || !$('bmManualGroupAck').checked;
    $('bmMatch').disabled = matching || readingTarget || rawIsPending() || Boolean(matches) || !targets.length || !raw?.rows.length;
    $('bmGetCampaigns').disabled = Boolean(apiTask);
    $('bmCampaign').disabled = !campaigns.length;
    $('bmGroup').disabled = !groups.length;
    $('bmReadApi').disabled = !groupKey || Boolean(apiTask);
    show('bmRetryGroups', Boolean(campaignId && groupFailed && !apiTask));
    show('bmStopApi', Boolean(apiTask));
  }
  function clearPendingRaw() {
    pendingRaw = null; show('bmRawGroupBox', false);
    $('bmManualGroup').value = ''; $('bmManualGroupAck').checked = false;
    say('bmRawGroupBasis'); say('bmRawGroupStatus');
  }
  function beginFileRaw() {
    fileEpoch++; readingRaw = false; clearPendingRaw(); cancelExport(); return fileEpoch;
  }
  function refreshRawControls() { updateControls(); if (matches) renderSummary(); }
  function switchSource(next) {
    if (next === source) return;
    source = next; cancelApi(); beginFileRaw(); rawBook = null;
    account = ''; campaigns = []; campaignId = ''; resetGroups();
    fillOptions('bmCampaign', '캠페인 선택', []); $('bmAccount').textContent = '';
    show('bmRawSheetBox', false); show('bmRemoveRaw', false); $('bmRawFile').value = '';
    for (const [id,on] of [['bmApiTab', next === 'api'],['bmFileTab', next === 'file']]) $(id).setAttribute('aria-pressed', String(on));
    show('bmApiPane', next === 'api'); show('bmFilePane', next === 'file'); clearRaw(); say('bmRawStatus'); say('bmRawTextStatus'); say('bmRawFileStatus');
  }
  $('bmApiTab').onclick = () => switchSource('api');
  $('bmFileTab').onclick = () => switchSource('file');

  function decodeTxt(buf) {
    if (typeof window.XlsxLite.decodeText === 'function') return window.XlsxLite.decodeText(buf);
    const b = new Uint8Array(buf);
    if (b[0] === 255 && b[1] === 254) return new TextDecoder('utf-16le', {fatal:true}).decode(buf);
    if (b[0] === 254 && b[1] === 255) return new TextDecoder('utf-16be', {fatal:true}).decode(buf);
    const size = Math.min(b.length, 4096); let even = 0, odd = 0;
    for (let i = 0; i < size; i++) if (b[i] === 0) { if (i % 2) odd++; else even++; }
    if (b.length % 2 === 0 && (even === 0 || odd === 0) && Math.max(even, odd) >= 2 && Math.max(even, odd) >= size * .12) {
      try { return new TextDecoder(odd ? 'utf-16le' : 'utf-16be', {fatal:true}).decode(buf); } catch {}
    }
    try { return new TextDecoder('utf-8', {fatal:true}).decode(buf); } catch {}
    try { return new TextDecoder('euc-kr', {fatal:true}).decode(buf); } catch { throw Error('TXT 글자를 읽을 수 없어요. UTF-8, CP949 또는 UTF-16으로 저장해 주세요.'); }
  }
  function fileSize(f) { if (!f.size) throw Error('빈 파일이에요.'); if (f.size > maxFile) throw Error('30MB 이하 파일로 나눠서 넣어 주세요.'); }
  function textSize(input, label) {
    if (input.length > maxFile || new Blob([input]).size > maxFile) throw Error(`${label}을 30MB 이하로 나눠서 넣어 주세요.`);
  }
  const targetTable = (text, delimiter) => window.XlsxLite.tableText(text, {raw:true,csvHeader:BM.isTargetHeader,delimiter});
  const rawTable = (text, delimiter) => window.XlsxLite.tableText(text, {raw:true,csvHeader:BM.isFileRawHeader,delimiter});
  function targetText(input) {
    if (input.includes('\t')) return BM.readTargets(targetTable(input,'\t'));
    if (/[,;]/.test(input)) {
      const table = targetTable(input);
      if (table.slice(0,50).some(row => row.length > 1 && BM.isTargetHeader(row))) return BM.readTargets(table);
    }
    return BM.readTargetText(input);
  }
  async function readFileReports(f, kind) {
    fileSize(f);
    const ext = /\.(txt|csv|tsv|xlsx)$/i.exec(f.name)?.[1].toLowerCase();
    if (!ext) throw Error('XLSX, CSV, TSV, TXT만 읽을 수 있어요. .xls는 엑셀에서 .xlsx로 다시 저장해 주세요.');
    const target = kind === 'Target', inspect = target ? BM.readTargets : BM.inspectRaw;
    if (ext !== 'xlsx') {
      const text = decodeTxt(await f.arrayBuffer()).replace(/^\ufeff/,'');
      if (/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffd]/.test(text)) throw Error('표의 글자를 읽을 수 없어요. TXT/CSV는 UTF-8이나 CP949로 저장해 주세요.');
      const delimiter = ext === 'tsv' ? '\t' : undefined;
      const report = target && ext === 'txt' ? targetText(text) : inspect((target ? targetTable : rawTable)(text,delimiter));
      return {name:f.name,sheets:[{name:f.name,report}]};
    }
    const sheets = [], errors = [];
    let hasTargetHeader = false;
    for (const s of await window.XlsxLite.readFile(f,{raw:true,trackFormulas:true})) {
      if (s.hidden) continue;
      if (target && s.rows.slice(0,50).some((row,i)=>BM.isTargetHeader(row) && (row.filter(v=>String(v).trim()).length > 1 || i === 0))) hasTargetHeader = true;
      try { sheets.push({name:s.name,report:inspect(s.rows,{formulas:s.formulas})}); }
      catch(e) { errors.push(`${s.name}: ${message(e)}`); }
    }
    const candidates = target && (hasTargetHeader || sheets.some(s=>s.report.withHeader)) ? sheets.filter(s=>s.report.withHeader) : sheets;
    if (!candidates.length) throw Error(errors.join('\n') || '읽을 수 있는 엑셀 시트가 없어요. 숨긴 시트는 표시한 뒤 넣어 주세요.');
    return {name:f.name,excel:true,sheets:candidates,ignored:errors.length+sheets.length-candidates.length};
  }
  const sheetName = (book, sheet) => book.excel ? `${book.name} · ${sheet.name}` : book.name;
  function sheetOptions(kind, book) {
    const many = book.sheets.length > 1;
    fillOptions(`bm${kind}Sheet`, '사용할 시트 선택', book.sheets.map((s,i) => [`${s.name || `${i + 1}번 시트`} (${n(s.report.rows.length)}행)`, String(i)]));
    show(`bm${kind}SheetBox`, many); return many;
  }
  const chooseSheet = book => `${book.name} · 읽을 수 있는 시트 ${n(book.sheets.length)}개. 사용할 시트를 선택해 주세요.${book.ignored ? ` · 다른 시트 ${n(book.ignored)}개 제외` : ''}`;
  function finishTargetRead(token) {
    if (token !== targetEpoch) return;
    readingTarget = false; refreshRawControls();
  }
  async function applyTarget(report, name, token, input = null) {
    const current = () => token === targetEpoch && (input == null || input === $('bmTargetText').value);
    if (!current()) return;
    if (edits.size && !await window.uiConfirm('새 대상을 적용하면 기존 검토와 직접 입력한 입찰가가 초기화돼요. 적용할까요?', {ok:'새 대상 적용',focusCancel:true})) {
      if (current()) say(input == null ? 'bmTargetFileStatus' : 'bmTargetTextStatus','교체하지 않았어요. 기존 검토를 유지했어요.');
      return;
    }
    if (!current()) return;
    clearTarget(); targets = immutable(report.rows); targetLabel = name; pastedTargetText = input;
    if (input != null) { targetBook = null; show('bmTargetSheetBox', false); }
    show('bmRemoveTarget', true); say('bmTargetTextStatus'); say('bmTargetFileStatus');
    say('bmTargetStatus', `${name} · 대상 ${n(targets.length)}행${summaryNote(report)}`, 'ok');
    updateControls();
  }
  $('bmTargetText').oninput = () => { say('bmTargetTextStatus'); updateControls(); };
  $('bmReadTargetText').onclick = async () => {
    const input = $('bmTargetText').value;
    if (input === pastedTargetText || !input.trim()) return;
    const token = ++targetEpoch; readingTarget = true; refreshRawControls();
    try { textSize(input, '키워드 목록'); await applyTarget(targetText(input),'붙여넣은 키워드',token,input); }
    catch(e) { if (token === targetEpoch) say('bmTargetTextStatus',message(e),'error'); }
    finally { finishTargetRead(token); }
  };
  async function loadTargetFile(f) {
    const token = ++targetEpoch; readingTarget = true; refreshRawControls();
    say('bmTargetFileStatus',`${f.name} 읽는 중…`); say('bmTargetTextStatus');
    try {
      const book = await readFileReports(f,'Target'); if (token !== targetEpoch) return;
      targetBook = book;
      if (sheetOptions('Target',book)) return say('bmTargetFileStatus',chooseSheet(book));
      const sheet = book.sheets[0];
      await applyTarget(sheet.report,sheetName(book,sheet),token);
    } catch(e) { if (token === targetEpoch) say('bmTargetFileStatus',`${f.name} · ${message(e)}${targets.length ? ' 기존 검토는 유지했어요.' : ''}`,'error'); }
    finally { finishTargetRead(token); }
  }
  $('bmTargetSheet').onchange = async e => {
    if (!targetBook) return;
    const book = targetBook, token = ++targetEpoch, sheet = e.target.value === '' ? null : book.sheets[Number(e.target.value)];
    if (!sheet) { say('bmTargetFileStatus',chooseSheet(book)); finishTargetRead(token); return; }
    readingTarget = true; refreshRawControls();
    try { await applyTarget(sheet.report,sheetName(book,sheet),token); }
    finally { finishTargetRead(token); }
  };
  $('bmRemoveTarget').onclick = () => { targetEpoch++; readingTarget = false; targetBook = null; clearTarget(); show('bmTargetSheetBox', false); show('bmRemoveTarget', false); say('bmTargetTextStatus'); say('bmTargetFileStatus'); say('bmTargetStatus'); };
  const currentFile = (token, meta = {}) => source === 'file' && token === fileEpoch && (meta.pastedText == null || meta.pastedText === $('bmRawText').value);
  async function applyRaw(report, meta, token, manualGroup = '') {
    if (!currentFile(token,meta) || confirmingRaw) return;
    const rows = manualGroup ? BM.bindRawGroup(report,manualGroup) : report.rows;
    if (edits.size) {
      confirmingRaw = true; refreshRawControls();
      try {
        if (!await window.uiConfirm('새 RAW를 적용하면 지금 검토와 직접 입력한 입찰가가 초기화돼요. 적용할까요?', {ok:'새 RAW 적용',focusCancel:true})) return;
      } finally { confirmingRaw = false; refreshRawControls(); }
    }
    if (!currentFile(token,meta) || (manualGroup && (!$('bmManualGroupAck').checked || $('bmManualGroup').value.trim() !== manualGroup))) return;
    const pasted = meta.pastedText != null;
    clearPendingRaw(); clearRaw(); pastedRawText = meta.pastedText ?? null;
    keepRaw(rows, {source:'file',name:meta.name,pasted,manualGroup});
    show('bmRemoveRaw', true); say('bmRawFileStatus');
    say('bmRawTextStatus', pasted ? '붙여넣은 원본을 적용했어요.' : '', 'ok');
    say('bmRawStatus', `${meta.name} · ${n(rows.length)}행${summaryNote(report)} · ${manualGroup ? `직접 입력한 광고그룹 ID: ${manualGroup}` : pasted ? '붙여넣기 기준' : '파일 기준'}`, 'ok');
  }
  async function readRawCandidate(report, meta, token) {
    if (!currentFile(token,meta)) return;
    if (!report.needsGroup) return applyRaw(report,meta,token);
    pendingRaw = {report,meta,token}; show('bmRawGroupBox',true); say('bmRawFileStatus'); say('bmRawTextStatus');
    say('bmRawGroupBasis', `${meta.name} · 키워드 ${n(report.rows.length)}행${summaryNote(report)}`, 'ok');
    refreshRawControls();
  }
  $('bmManualGroup').oninput = () => { $('bmManualGroupAck').checked = false; say('bmRawGroupStatus'); updateControls(); };
  $('bmManualGroupAck').onchange = updateControls;
  $('bmApplyRawGroup').onclick = async () => {
    const next = pendingRaw, id = $('bmManualGroup').value.trim();
    if (!next || !id || !$('bmManualGroupAck').checked || confirmingRaw) return;
    try { await applyRaw(next.report,next.meta,next.token,id); }
    catch(e) { if (pendingRaw === next) say('bmRawGroupStatus',message(e),'error'); }
  };
  $('bmCancelRawGroup').onclick = () => { beginFileRaw(); say('bmRawTextStatus'); say('bmRawFileStatus'); refreshRawControls(); };
  $('bmRawText').oninput = () => {
    if (pendingRaw?.meta.pastedText != null && pendingRaw.meta.pastedText !== $('bmRawText').value) beginFileRaw();
    say('bmRawTextStatus'); refreshRawControls();
  };
  $('bmReadRawText').onclick = async () => {
    const input = $('bmRawText').value;
    if (source !== 'file' || confirmingRaw || input === pastedRawText || input === pendingRaw?.meta.pastedText || !input.trim()) return;
    let report;
    try { textSize(input, 'RAW 표'); report = BM.inspectRaw(rawTable(input)); }
    catch (e) { say('bmRawTextStatus', message(e), 'error'); return; }
    const token = beginFileRaw(); rawBook = null; show('bmRawSheetBox',false); say('bmRawFileStatus');
    try { await readRawCandidate(report,{name:'붙여넣은 RAW',pastedText:input},token); }
    catch(e) { if (currentFile(token)) say('bmRawTextStatus',message(e),'error'); }
    finally { if (currentFile(token)) refreshRawControls(); }
  };
  async function loadRawFile(f) {
    if (source !== 'file' || confirmingRaw) return;
    const token = beginFileRaw(); readingRaw = true; say('bmRawTextStatus'); refreshRawControls();
    say('bmRawFileStatus', `${f.name} 읽는 중…`);
    try {
      const book = await readFileReports(f,'Raw'); if (!currentFile(token)) return;
      rawBook = book;
      if (sheetOptions('Raw',book)) return say('bmRawFileStatus',chooseSheet(book));
      const sheet = book.sheets[0];
      say('bmRawFileStatus');
      await readRawCandidate(sheet.report,{name:sheetName(book,sheet)},token);
    } catch(e) { if (currentFile(token)) say('bmRawFileStatus',`${f.name} · ${message(e)}${raw ? ' 기존 검토는 유지했어요.' : ''}`,'error'); }
    finally { if (currentFile(token)) { readingRaw = false; refreshRawControls(); } }
  }
  $('bmRawSheet').onchange = async e => {
    if (!rawBook || source !== 'file') return;
    const token = beginFileRaw(), sheet = e.target.value === '' ? null : rawBook.sheets[Number(e.target.value)];
    refreshRawControls();
    if (!sheet) return say('bmRawFileStatus',chooseSheet(rawBook));
    say('bmRawFileStatus');
    try { await readRawCandidate(sheet.report,{name:sheetName(rawBook,sheet)},token); }
    catch(e) { if (currentFile(token)) say('bmRawFileStatus',message(e),'error'); }
  };
  $('bmRemoveRaw').onclick = () => { beginFileRaw(); rawBook = null; clearRaw(); show('bmRawSheetBox',false); show('bmRemoveRaw',false); say('bmRawTextStatus'); say('bmRawStatus'); say('bmRawFileStatus'); };

  function fileIngress(kind, load, enabled = () => true) {
    const input = $(`bm${kind}File`), box = $(`bm${kind}Text`), area = input.closest('.bm-card');
    const handle = files => {
      if (files.length === 1) return load(files[0]);
      else say(`bm${kind}FileStatus`,files.length ? '파일은 한 번에 하나만 넣어 주세요.' : '붙여넣은 파일을 읽을 수 없어요. 파일 선택으로 다시 넣어 주세요.','error');
    };
    input.onchange = e => {
      const files = Array.from(e.target.files || []); e.target.value = '';
      if (files.length && enabled()) return handle(files);
    };
    area.addEventListener('paste',e => {
      if (!enabled()) return;
      const dt = e.clipboardData, files = Array.from(dt?.files || []);
      if (!files.length) for (const x of dt?.items || []) if (x.kind === 'file') { const f = x.getAsFile(); if (f) files.push(f); }
      if (files.length) { e.preventDefault(); handle(files); return; }
      if (e.target !== box || dt?.getData('text/plain')?.trim()) return;
      const rows = window.XlsxLite.clipRows(dt,{raw:true});
      if (!rows) return;
      const tsv = rows.map(r=>r.map(c=>`"${String(c).replaceAll('"','""')}"`).join('\t')).join('\n');
      e.preventDefault(); box.setRangeText(tsv,box.selectionStart,box.selectionEnd,'end'); box.dispatchEvent(new Event('input',{bubbles:true}));
    });
  }
  fileIngress('Target',loadTargetFile);
  fileIngress('Raw',loadRawFile,() => source === 'file' && !confirmingRaw);

  async function getApi(path, params, signal) {
    const q = new URLSearchParams(params), suffix = q.size ? `?${q}` : '';
    const r = await fetch(`/api/bid-raw/${path}${suffix}`, {method:'GET',cache:'no-store',signal});
    let j;
    try { j = await r.json(); } catch(e) {
      if (signal.aborted) throw e;
      if (r.status === 404) throw Error('네이버 RAW 연결 기능을 찾지 못했어요. 로컬 앱 서버를 다시 시작해 주세요.');
      throw Error(`네이버 RAW 응답을 읽지 못했어요 (HTTP ${r.status}).`);
    }
    if (!r.ok || j?.error) throw Error(j?.error || `네이버 RAW를 읽지 못했어요 (HTTP ${r.status}).`);
    if (!j || typeof j !== 'object') throw Error('네이버 RAW 응답 형식을 확인해 주세요.');
    return j;
  }
  function listData(rows, what) {
    if (!Array.isArray(rows) || rows.some(r => !r || typeof r.id !== 'string' || !r.id) || new Set(rows.map(r => r.id)).size !== rows.length) throw Error(`네이버 ${what} 목록의 응답 형식이 올바르지 않아요.`);
    return rows;
  }
  const name = r => r?.name || r?.id || '';
  function cancelApi() { const t = apiTask; apiTask = null; t?.controller.abort(); return t; }
  const currentApi = t => source === 'api' && apiTask === t && !t.controller.signal.aborted;
  function startApi(kind) {
    cancelApi(); const t = {kind,controller:new AbortController(),at:Date.now()}; apiTask = t; updateControls(); return t;
  }
  function finishApi(t) { if (currentApi(t)) { apiTask = null; updateControls(); } }
  function resetGroups() { groups = []; groupKey = ''; groupFailed = false; fillOptions('bmGroup', '광고그룹 선택', []); }
  $('bmGetCampaigns').onclick = async () => {
    if (source !== 'api') return;
    clearRaw(); account = ''; campaigns = []; campaignId = ''; resetGroups();
    fillOptions('bmCampaign', '캠페인 선택', []); $('bmAccount').textContent = '';
    const t = startApi('campaigns'); say('bmRawStatus', '네이버 캠페인 목록 읽는 중…');
    try {
      const j = await getApi('campaigns', {}, t.controller.signal); if (!currentApi(t)) return;
      const next = listData(j.campaigns, '캠페인'), nextAccount = String(j.account ?? '');
      if (!nextAccount) throw Error('검색광고 계정을 확인할 수 없어요. API 설정을 확인해 주세요.');
      account = nextAccount; campaigns = next; $('bmAccount').textContent = '설정 계정 연결됨';
      fillOptions('bmCampaign', '캠페인 선택', campaigns.map(c => [name(c), c.id]));
      const other = Number.isSafeInteger(j.otherCampaignCount) ? j.otherCampaignCount : 0;
      const empty = other > 0 ? `연결 계정의 캠페인 ${n(other)}개 중 파워링크가 없어요.` : '연결 계정에서 조회된 캠페인이 없어요.';
      say('bmRawStatus', campaigns.length ? '키워드를 읽을 캠페인을 선택해 주세요.' : `${empty} 설정의 광고 계정을 확인하거나 광고다운로드 파일을 사용해 주세요.`, campaigns.length ? '' : 'warn');
    } catch(e) { if (currentApi(t)) say('bmRawStatus', message(e), 'error'); }
    finally { finishApi(t); }
  };
  async function loadGroups() {
    cancelApi(); clearRaw(); resetGroups(); updateControls();
    if (!campaignId) return say('bmRawStatus', '캠페인을 선택해 주세요.');
    const t = startApi('groups'); say('bmRawStatus', '캠페인의 광고그룹 목록 읽는 중…');
    try {
      const j = await getApi('groups', {account,campaign:campaignId}, t.controller.signal); if (!currentApi(t)) return;
      groups = listData(j.groups, '광고그룹');
      fillOptions('bmGroup', '광고그룹 선택', groups.length ? [[`선택 캠페인의 전체 그룹 (${n(groups.length)}개)`,allGroups], ...groups.map(g => [`${name(g)} (${g.id})`,g.id])] : []);
      say('bmRawStatus', groups.length ? '광고그룹 하나 또는 선택한 캠페인의 전체 그룹을 고르세요.' : '이 캠페인에 광고그룹이 없어요.');
    } catch(e) { if (currentApi(t)) { groupFailed = true; say('bmRawStatus', message(e), 'error'); } }
    finally { finishApi(t); }
  }
  $('bmCampaign').onchange = e => { campaignId = e.target.value; loadGroups(); };
  $('bmRetryGroups').onclick = loadGroups;
  $('bmGroup').onchange = e => { cancelApi(); groupKey = e.target.value; clearRaw(); say('bmRawStatus', groupKey ? '선택 범위의 RAW를 읽어 주세요.' : '광고그룹을 선택해 주세요.'); };
  $('bmStopApi').onclick = () => {
    const t = cancelApi(); if (!t) return;
    if (t.kind === 'groups') groupFailed = true;
    updateControls(); say('bmRawStatus', '읽기를 중지했어요. 부분 데이터는 사용하지 않아요.', 'warn');
  };
  function setScope() {
    const selected = groupKey === allGroups ? groups : groups.filter(g => g.id === groupKey);
    if (!account || !campaignId || !selected.length) throw Error('캠페인과 광고그룹을 먼저 선택해 주세요.');
    const campaignLabel = name(campaigns.find(c => c.id === campaignId));
    const groupLabel = groupKey === allGroups ? `선택 캠페인의 전체 그룹 ${n(selected.length)}개` : `${name(selected[0])} (${selected[0].id})`;
    return {account,campaign:campaignId,all:groupKey === allGroups,ids:selected.map(g => g.id),campaignLabel,name:`${campaignLabel} / ${groupLabel}`};
  }
  async function getScopeRows(scope, groupList, signal, progress) {
    const data = [];
    for (const [i,id] of scope.ids.entries()) {
      if (signal.aborted) throw Error('읽기를 중지했어요.');
      const group = groupList.get(id);
      progress(i, scope.ids.length, name(group));
      const j = await getApi('keywords', {account:scope.account,group:id}, signal);
      if (!Array.isArray(j.rows) || j.rows.some(row => !row || row.gid !== id)) throw Error(`그룹 ${name(group)}의 키워드 응답이 선택 범위와 달라요. 부분 데이터는 사용하지 않아요.`);
      for (const row of j.rows) {
        // 기본입찰가 사용 키워드에는 과거에 입력한 개별 입찰가가 남아 있을 수 있어요.
        const amount = row.bidMode === 'group' ? group?.bid : row.bidMode === 'keyword' ? row.bid : null;
        const bid = Number.isFinite(amount) && amount > 0 ? amount : null;
        data.push({...row,bid,group:name(group),campaign:scope.campaignLabel});
      }
    }
    return data;
  }
  $('bmReadApi').onclick = async () => {
    if (source !== 'api' || apiTask) return;
    clearRaw(); let scope;
    try { scope = setScope(); } catch(e) { return say('bmRawStatus', message(e), 'error'); }
    const groupList = new Map(groups.map(g => [g.id,g])), t = startApi('keywords');
    try {
      const rows = await getScopeRows(scope,groupList,t.controller.signal,(i,total,g) => {
        if (currentApi(t)) say('bmRawStatus', `그룹 ${n(i + 1)} / ${n(total)} 읽는 중 · ${g} · ${between(t.at)}`);
      });
      if (!currentApi(t)) return;
      if (!rows.length) return say('bmRawStatus', `${scope.name}에 읽을 키워드가 없어요.`, 'warn');
      keepRaw(rows,{source:'api',name:scope.name,scope});
      say('bmRawStatus', `${scope.name} · ${n(rows.length)}행 · ${clock(raw.at)} 조회`, 'ok');
    } catch(e) { if (currentApi(t)) say('bmRawStatus', message(e), 'error'); }
    finally { finishApi(t); }
  };

  const filterActive = () => Boolean($('bmSearch').value.trim() || $('bmFilter').value);
  const isUnresolved = r => r.status !== 'ready' && r.status !== 'same';
  function searchText(r) {
    return [r.target.kw,r.target.id,r.target.gid,r.raw?.kw,r.raw?.id,r.raw?.gid,r.raw?.group].filter(Boolean).join(' ').toLowerCase();
  }
  function filtered() {
    const q = $('bmSearch').value.trim().toLowerCase(), status = $('bmFilter').value;
    return !q && !status ? reviewed : reviewed.filter(r => (!q || searchText(r).includes(q)) && (!status || (status === 'unresolved' ? isUnresolved(r) : r.status === status)));
  }
  function scopeInfo(rows = filtered()) {
    const ready = [], matched = []; let same = 0, unresolved = 0;
    for (const r of rows) {
      if (r.raw) matched.push(r);
      if (r.status === 'ready') ready.push(r); else if (r.status === 'same') same++; else unresolved++;
    }
    return {rows,ready,matched,same,unresolved,outside:reviewed.length - rows.length,filtered:filterActive(),count:ready.length};
  }
  const scopeLabel = s => s.filtered ? '검색·필터 범위 (모든 페이지)' : '대상 전체 (모든 페이지)';
  const editText = r => edits.get(r.index) ?? r.target.bid ?? '';
  const displayKw = s => esc(s?.replace(/\s+/g,''));
  const idsText = r => `<span class="bm-id">키워드ID <code>${esc(r.id)}</code><br>그룹ID <code>${esc(r.gid)}</code>${r.group ? `<br>${esc(r.group)}` : ''}</span>`;
  function rawCell(r) {
    if (r.raw) return `<b title="원본 키워드: ${esc(r.raw.kw)}">${displayKw(r.raw.kw)}</b>${idsText(r.raw)}`;
    const hits = r.candidates || [];
    if (!hits.length) return '<span class="bm-sub">일치 행 없음</span>';
    return `<details><summary>관련 RAW ${n(hits.length)}행 보기</summary><ul>${hits.slice(0,20).map(a => `<li><b>${displayKw(a.kw)}</b> · ${won(a.bid)} · ${modeName(a.bidMode)}${idsText(a)}</li>`).join('')}</ul>${hits.length > 20 ? '<span>처음 20행만 표시해요. RAW의 범위를 좁혀 주세요.</span>' : ''}</details>`;
  }
  const tag = r => `<span class="bm-state" data-state="${esc(r.status)}">${esc(labels[r.status] || r.status)}</span>${r.message && r.status !== 'ready' ? `<span class="bm-row-note">${esc(r.message)}</span>` : ''}`;
  function rowMarkup(r) {
    const t = r.target;
    const price = r.raw ? `<input class="inp bm-row-bid" data-index="${r.index}" type="text" inputmode="numeric" autocomplete="off" placeholder="직접 입력" aria-label="${t.line}행 ${displayKw(t.kw)} 새 입찰가" aria-describedby="bmPriceHelp bmState-${r.index}" aria-invalid="${r.status === 'badBid'}" value="${esc(editText(r))}">` : (t.bid ? `<b>${esc(t.bid)}</b><span class="bm-row-note">대상 파일 값</span>` : '<span class="bm-sub">변경 불가</span>');
    return `<tr><td class="bm-line-no">${t.line}</td><td><b>${displayKw(t.kw) || '키워드 없음'}</b>${t.id ? `<span class="bm-id">키워드ID <code>${esc(t.id)}</code></span>` : ''}${t.gid ? `<span class="bm-id">그룹ID <code>${esc(t.gid)}</code></span>` : ''}</td><td>${rawCell(r)}</td><td>${r.raw ? `<b>${won(r.raw.bid)}</b><span class="bm-row-note">${modeName(r.raw.bidMode)}</span>` : '<span class="bm-sub">미확인</span>'}</td><td>${price}</td><td id="bmState-${r.index}">${tag(r)}</td></tr>`;
  }
  function renderSummary(rows = filtered()) {
    const s = scopeInfo(rows); let ready = 0, same = 0;
    for (const r of reviewed) { if (r.status === 'ready') ready++; else if (r.status === 'same') same++; }
    $('bmSummary').textContent = `대상 ${n(reviewed.length)}행 · 변경 준비 ${n(ready)}행 · 미해결 ${n(reviewed.length - ready - same)}행 · 변경 없음 ${n(same)}행`;
    $('bmExportScope').textContent = `${scopeLabel(s)} ${n(rows.length)}행 중 검토 엑셀 ${n(s.matched.length)}행 · 변경 CSV ${n(s.count)}행${s.outside ? ` · 범위 밖 ${n(s.outside)}행` : ''}`;
    $('bmExportBasis').textContent = raw?.source === 'api' ? `공식 API · ${raw.name}. CSV를 만들기 직전에 같은 범위의 키워드·ID·현재 입찰가를 다시 읽어요.` : `${raw?.pasted ? '붙여넣기 기준' : '파일 기준'} · ${raw?.name ?? ''}. ${raw?.manualGroup ? `광고그룹 ID: ${raw.manualGroup} (직접 입력). ` : ''}가져온 원본으로만 재검증하며, 네이버의 현재 상태나 실제 광고그룹 소속을 조회하지 않아요.`;
    $('bmXlsx').disabled = !s.matched.length || readingTarget || rawIsPending() || Boolean(exportTask);
    $('bmCsv').disabled = !s.count || readingTarget || rawIsPending() || Boolean(exportTask);
    $('bmTxt').disabled = !rows.length || Boolean(exportTask);
    $('bmBulkApply').disabled = !rows.some(r => r.raw && !String(editText(r)).trim());
    return s;
  }
  function paint(resetScroll = false) {
    if (!matches) return;
    const rows = filtered(), size = Number($('bmPageSize').value), pages = Math.max(1, Math.ceil(rows.length / size));
    pageIndex = Math.max(0, Math.min(pageIndex, pages - 1));
    $('bmRows').innerHTML = rows.slice(pageIndex * size,(pageIndex + 1) * size).map(rowMarkup).join('') || '<tr><td colspan="6" class="bm-sub">검색·필터에 맞는 행이 없어요.</td></tr>';
    $('bmPage').textContent = `${n(pageIndex + 1)} / ${n(pages)} 페이지 · ${n(rows.length)}행`;
    $('bmPrev').disabled = pageIndex === 0; $('bmNext').disabled = pageIndex + 1 >= pages;
    if (resetScroll) $('bmTableWrap').scrollTop = 0;
    renderSummary(rows);
  }
  for (const [k,v] of Object.entries(labels)) $('bmFilter').add(new Option(v,k));
  $('bmMatch').onclick = async () => {
    if (matching || readingTarget || rawIsPending() || matches || !raw?.rows.length || !targets.length) return;
    resetReview(); const token = matchEpoch; matching = true; updateControls(); say('bmMatchStatus', '대상과 RAW의 정확 일치 여부 확인 중…');
    try {
      await new Promise(resolve => setTimeout(resolve,20)); if (token !== matchEpoch) return;
      matches = BM.match(targets,raw.rows); reviewed = BM.review(matches,edits);
      show('bmResults', true); show('bmExport', true); paint(true);
      const hit = matches.filter(r => r.status === 'matched').length;
      say('bmMatchStatus', `1:1 일치 ${n(hit)}행 · 확인 필요 ${n(matches.length - hit)}행`, hit === matches.length ? 'ok' : 'warn');
    } catch(e) { resetReview(); say('bmMatchStatus', message(e), 'error'); }
    finally { if (token === matchEpoch) { matching = false; updateControls(); } }
  };
  $('bmRows').addEventListener('input', e => {
    const i = Number(e.target.dataset?.index);
    if (!Number.isInteger(i) || !matches?.[i]?.raw) return;
    cancelExport(); edits.set(i,e.target.value);
    const [r] = BM.review([matches[i]],edits); reviewed[i] = r;
    $(`bmState-${i}`).innerHTML = tag(r); e.target.setAttribute('aria-invalid',String(r.status === 'badBid'));
    renderSummary();
  });
  $('bmRows').addEventListener('change', e => { if (e.target.dataset?.index != null && $('bmFilter').value) paint(); });
  const filterChanged = () => { pageIndex = 0; cancelExport(); say('bmBulkStatus'); paint(true); };
  $('bmSearch').oninput = filterChanged; $('bmFilter').onchange = filterChanged;
  $('bmPageSize').onchange = () => { pageIndex = 0; paint(true); };
  $('bmPrev').onclick = () => { pageIndex--; paint(true); }; $('bmNext').onclick = () => { pageIndex++; paint(true); };
  $('bmBulkApply').onclick = () => {
    const value = $('bmBulkBid').value;
    if (BM.parseBid(value) == null) return say('bmBulkStatus', `일괄 입찰가는 ${priceHelp}로 입력해 주세요.`, 'error');
    const inside = filtered().filter(r => r.raw && !String(editText(r)).trim());
    if (!inside.length) return say('bmBulkStatus', '현재 범위에 채울 빈칸이 없어요.', 'warn');
    cancelExport(); for (const r of inside) edits.set(r.index,value);
    reviewed = BM.review(matches,edits); paint(); say('bmBulkStatus', `현재 범위의 빈칸 ${n(inside.length)}행을 채웠어요. 이미 입력된 값은 건드리지 않았어요.`, 'ok');
  };

  function saveBlob(blob, filename) {
    const u = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = u; a.download = filename; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(u),10000);
  }
  function downloadCsv(bytes, i = null) { saveBlob(new Blob([bytes],{type:'text/csv;charset=windows-949'}), `${csvName}${i == null ? '' : `_${i + 1}`}.csv`); }
  const txtCell = v => String(v ?? '').replace(/[\t\r\n]/g,' ');
  $('bmTxt').onclick = () => {
    const s = scopeInfo(); if (!matches || !s.rows.length || exportTask) return;
    const headers = ['입찰가 검토 결과',`대상 목록: ${txtCell(targetLabel)}`,`RAW: ${raw.source === 'api' ? '네이버 공식 API' : raw.pasted ? '붙여넣은 원본' : '가져온 파일'} · ${txtCell(raw.name)}`,...(raw.manualGroup ? [`광고그룹 ID: ${raw.manualGroup} (직접 입력 · 네이버 소속 미확인)`] : []),`범위: ${scopeLabel(s)} · ${s.rows.length}행`,'이 파일은 화면 검토 기록이에요. CSV 다운로드 시 별도로 재검증해요.','','대상 행\t대상 키워드\t입력 광고그룹ID\t입력 키워드ID\tRAW 키워드\tRAW 광고그룹ID\tRAW 키워드ID\tRAW 입찰가\t입찰가 유형\t새 입찰가 입력값\t검토 상태\t사유'];
    const lines = s.rows.map(r => [r.target.line,r.target.kw,r.target.gid,r.target.id,r.raw?.kw,r.raw?.gid,r.raw?.id,r.raw?.bid,r.raw ? modeName(r.raw.bidMode) : '',editText(r),labels[r.status],r.message].map(txtCell).join('\t'));
    saveBlob(new Blob(['\ufeff',headers.join('\r\n'),'\r\n',lines.join('\r\n')],{type:'text/plain;charset=utf-8'}),'입찰가_검증결과.txt');
  };
  async function freshRows(snapshot,t) {
    if (snapshot.source === 'file') return snapshot.rows;
    const {scope} = snapshot, signal = t.controller.signal;
    say('bmExportStatus', '같은 캠페인의 광고그룹 범위 다시 확인 중…');
    const j = await getApi('groups',{account:scope.account,campaign:scope.campaign},signal);
    const groupList = new Map(listData(j.groups,'광고그룹').map(g => [g.id,g]));
    if (scope.ids.some(id => !groupList.has(id)) || (scope.all && scope.ids.length !== groupList.size)) throw Error('선택한 캠페인의 광고그룹 범위가 바뀌었어요. RAW를 다시 읽고 매칭해 주세요.');
    return getScopeRows(scope,groupList,signal,(i,total,g) => {
      if (currentExport(t)) say('bmExportStatus', `재검증 중 · 그룹 ${n(i + 1)} / ${n(total)} · ${g} · ${between(t.at)}`);
    });
  }
  const currentExport = t => exportTask === t && !t.controller.signal.aborted;
  $('bmStopExport').onclick = () => { if (!exportTask) return; cancelExport(); renderSummary(); say('bmExportStatus', '내보내기를 중지했어요. 파일을 만들지 않았어요.', 'warn'); };
  async function getTemplate(signal, registration = false) {
    const filename = registration ? 'ko_add_keyword_template.csv' : `${csvName}.csv`;
    const response = await fetch(filename,{cache:'no-store',signal});
    if (!response.ok) throw Error(`네이버 ${registration ? '키워드 등록' : '입찰가 수정'} 원본 양식을 불러오지 못했어요.`);
    return new Uint8Array(await response.arrayBuffer());
  }
  async function getPosition3(keywords, scope, signal) {
    const response = await fetch('/api/bid-review/position3',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({keywords,scope}),cache:'no-store',signal
    });
    const j = await response.json().catch(() => null);
    if (!response.ok) throw Object.assign(Error(j?.error || '3순위 응답을 읽지 못했어요.'),{status:response.status});
    if (j?.position !== 3 || !Array.isArray(j.rows) || !/^[a-f0-9]{64}$/.test(j.scope)) throw Error('3순위 응답을 확인하지 못했어요.');
    if (scope && j.scope !== scope) throw Object.assign(Error('다른 계정의 3순위 응답이에요.'),{status:409});
    const rows = new Map(), allowed = new Set(keywords.map(BM.keywordKey));
    for (const row of j.rows) {
      const key = BM.keywordKey(row?.keyword);
      if (!allowed.has(key) || rows.has(key)) throw Error('요청과 다른 3순위 키워드 응답이에요.');
      rows.set(key,Object.fromEntries(['pc','mobile'].map(dev=>[dev,BM.referenceBid(row[dev]) ? row[dev] : j.errors?.[dev] ? '조회 실패' : '응답 없음'])));
    }
    for (const key of allowed) if (!rows.has(key)) rows.set(key,{pc:'응답 없음',mobile:'응답 없음'});
    return {rows,scope:j.scope,errors:j.errors || {},checkedAt:typeof j.checkedAt === 'string' && Number.isFinite(Date.parse(j.checkedAt)) ? j.checkedAt : null};
  }
  async function collectQuotes(selected, snapshot, t, progress) {
    const keys = [...new Map(selected.map(r => [BM.keywordKey(r.raw.kw),r.raw.kw])).values()];
    const quotes = new Map(), signal = AbortSignal.any([t.controller.signal,t.skipQuotes.signal]);
    let scope = snapshot.scope?.account, hint = '', checkedAt = null;
    progress(0,keys.length);
    for (let i = 0; i < keys.length && !signal.aborted; i += quoteBatchSize) {
      const keysNow = keys.slice(i,i+quoteBatchSize);
      try {
        const result = await getPosition3(keysNow,scope,signal);
        if (signal.aborted) break;
        scope = result.scope; checkedAt = result.checkedAt || checkedAt;
        for (const [key,value] of result.rows) quotes.set(key,value);
        const errors = Object.values(result.errors);
        if (errors.includes('rate')) { hint = '네이버 API 호출 한도로 남은 조회를 멈췄어요.'; break; }
        if (errors.includes('auth')) { hint = '네이버 API 연결 권한을 확인해 주세요.'; break; }
        if (errors.length === 2) { hint = 'PC·모바일 모두 응답하지 않아 남은 조회를 멈췄어요.'; break; }
      } catch(e) {
        if (signal.aborted) break;
        if (e.status === 409) { quotes.clear(); checkedAt = null; hint = '연결된 광고 계정이 바뀌어 3순위 참고값을 넣지 않았어요.'; }
        else if (e.status === 404) hint = '서버를 다시 시작하면 3순위 조회를 사용할 수 있어요.';
        else if (e.status === 503) hint = '검색광고 API가 연결되지 않았어요. 설정에서 연결해 주세요.';
        else if (e.status === 429) hint = message(e);
        else {
          for (const key of keysNow) quotes.set(BM.keywordKey(key),{pc:'조회 실패',mobile:'조회 실패'});
          hint = '3순위 조회에 실패해 남은 조회를 멈췄어요.';
        }
        break;
      }
      progress(Math.min(i+keysNow.length,keys.length),keys.length);
      if (i+keysNow.length < keys.length) await new Promise(resolve=>setTimeout(resolve,150));
    }
    if (t.skipQuotes.signal.aborted && !hint) hint = '남은 3순위 조회를 건너뛰었어요.';
    return {quotes,hint,checkedAt};
  }
  $('bmSkipQuotes').onclick = () => { exportTask?.skipQuotes?.abort(); show('bmSkipQuotes',false); };
  $('bmXlsx').onclick = async () => {
    if (exportTask || readingTarget || rawIsPending() || !matches || !raw) return;
    const s = scopeInfo(), selected = s.matched, snapshot = raw; if (!selected.length) return;
    cancelExport();
    const t = {controller:new AbortController(),skipQuotes:new AbortController(),at:Date.now()};
    exportTask = t; renderSummary(s.rows); show('bmStopExport',true); show('bmSkipQuotes',true);
    let done = 0, total = 0;
    const progress = (a = done,b = total) => {
      done=a; total=b;
      if (currentExport(t)) say('bmExportStatus',`${total ? `PC·모바일 3순위 조회: 키워드 ${n(done)} / ${n(total)}` : '검토 엑셀 양식 확인 중'} · ${between(t.at)}`);
    };
    progress(); const timer = setInterval(progress,1000);
    try {
      const bytes = await getTemplate(t.controller.signal,true); if (!currentExport(t)) return;
      const {quotes,hint,checkedAt} = await collectQuotes(selected,snapshot,t,progress); if (!currentExport(t)) return;
      const notes = [
        '검토용 엑셀 · F·G열은 필요 없으면 삭제하세요.',
        '출처: 네이버 검색광고 API · 최근 4주 해당 순위의 평균 (3순위 보장 아님)',
        checkedAt ? `조회 기준: ${new Date(checkedAt).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})} (한국 시간)` : '3순위 조회값 없음',
        '이미 등록된 키워드예요. E열은 직접 정한 입찰가만 담아요. 변경은 앱의 재검증 후 CSV를 쓰세요.',
        snapshot.manualGroup ? '그룹 ID는 직접 입력한 값이며 실제 소속은 확인하지 않았어요.' : hint
      ];
      const rows = BM.reviewWorkbookRows(bytes,window.XlsxLite.parseCsv,selected,quotes,notes);
      const blob = window.XlsxLite.writeXlsx([{name:'입찰가 검토',rows,widths:[32,32,30,30,34,39,43],headerRow:6,secondaryHeaderFrom:6,filter:true}]);
      const count = dev => selected.reduce((a,r)=>a+Number(BM.referenceBid(quotes.get(BM.keywordKey(r.raw.kw))?.[dev])),0);
      const pc = count('pc'), mobile = count('mobile');
      saveBlob(blob,'키워드_입찰가_검토.xlsx');
      say('bmExportStatus',`검토 엑셀 ${n(selected.length)}행을 만들었어요. PC 참고값 ${n(pc)}행 · 모바일 참고값 ${n(mobile)}행${hint ? ` · ${hint}` : ''}`,pc === selected.length && mobile === selected.length ? 'ok' : 'warn');
    } catch(e) { if (currentExport(t)) say('bmExportStatus',message(e),'error'); }
    finally {
      clearInterval(timer);
      if (currentExport(t)) { exportTask = null; show('bmStopExport',false); show('bmSkipQuotes',false); renderSummary(); }
    }
  };
  function prepareParts(files, verifiedAt) {
    const expires = verifiedAt + 3 * 60 * 1000;
    const expire = () => { $('bmParts').replaceChildren(); say('bmExportStatus', '검증 시간이 지나 분할 파일을 닫았어요. 남은 파일은 다시 재검증해 주세요.', 'warn'); };
    $('bmParts').replaceChildren(...files.map((bytes,i) => {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'btn sm'; b.textContent = `${n(i + 1)}번 CSV 받기`;
      b.onclick = () => { if (Date.now() >= expires) expire(); else downloadCsv(bytes,i); }; return b;
    }));
    preparedTimer = setTimeout(expire,Math.max(0,expires - Date.now()));
  }
  $('bmCsv').onclick = async () => {
    if (exportTask || readingTarget || rawIsPending() || !matches || !raw) return;
    const s = scopeInfo(), selected = s.ready; if (!selected.length) return;
    cancelExport(); const snapshot = raw, input = targets;
    const t = {controller:new AbortController(),at:Date.now()}; exportTask = t; renderSummary(s.rows);
    try {
      const override = selected.filter(r => r.raw.bidMode === 'group').length;
      if (s.unresolved || s.outside || override || snapshot.manualGroup) {
        const lines = [`${scopeLabel(s)}에서 변경 준비 ${n(s.count)}행만 CSV로 만들어요.`];
        if (snapshot.manualGroup) lines.push(`CSV의 광고그룹 ID: ${snapshot.manualGroup} (직접 입력)\n실제 광고그룹 소속은 조회하지 않으니 ID를 확인해 주세요.`);
        if (s.unresolved || s.same) lines.push(`현재 범위의 미해결 ${n(s.unresolved)}행과 변경 없음 ${n(s.same)}행은 제외해요.`);
        if (s.outside) lines.push(`검색·필터 범위 밖 ${n(s.outside)}행(미해결 ${n(reviewed.filter(isUnresolved).length - s.unresolved)}행 포함)도 제외해요.`);
        if (override) lines.push(`그룹 기본가 사용 ${n(override)}행이 포함돼요. 이 CSV를 네이버에 올리면 해당 행은 개별 키워드 입찰가를 사용해요.`);
        if (snapshot.source === 'file') lines.push('실시간 조회 대신 가져온 RAW로만 검증해요.');
        if (!(await window.uiConfirm(lines.join('\n'),{ok:'확인하고 재검증',cancel:'돌아가기',focusCancel:Boolean(snapshot.manualGroup)})) || !currentExport(t)) return;
      }
      show('bmStopExport', true); say('bmExportStatus','CSV 대상 재검증 중…');
      const bytes = await getTemplate(t.controller.signal); if (!currentExport(t)) return;
      const live = await freshRows(snapshot,t); if (!currentExport(t)) return;
      const {verified,excluded}=BM.assessExport(input,live,selected), checkedAt=Date.now();
      if (!currentExport(t)) return;
      if (excluded.length) {
        if (!verified.length) { const first=excluded[0]; throw Error(`재검증을 통과한 행이 없어요. ${first.line}행 ${first.kw.replace(/\s+/g,'')}: ${first.reason}`); }
        const detail=excluded.slice(0,5).map(r=>`${r.line}행 ${r.kw.replace(/\s+/g,'')}: ${r.reason}`);
        const lines=[`재검증에서 다시 확인할 ${n(excluded.length)}행을 빼고, 결과가 그대로인 ${n(verified.length)}행만 CSV로 받을까요?`,'기존 검토와 입력한 입찰가는 그대로예요.',...detail];
        if(excluded.length>detail.length)lines.push(`외 ${n(excluded.length-detail.length)}행`);
        if (!(await window.uiConfirm(lines.join('\n'),{ok:'제외하고 CSV 받기',cancel:'돌아가기',danger:false,focusCancel:true})) || !currentExport(t)) return;
        if (Date.now()-checkedAt>=180000) throw Error('검증 시간이 지났어요. 다시 재검증해 주세요.');
      }
      const files = await BM.csvFiles(bytes,verified); if (!currentExport(t)) return;
      const skipped=excluded.length?` · 검수 필요 ${n(excluded.length)}행 제외`:'';
      const basis = snapshot.source === 'api' ? '같은 API 범위와 일치' : snapshot.manualGroup ? '가져온 RAW와 직접 입력한 그룹 기준' : '가져온 RAW와 일치';
      if (files.length === 1) { downloadCsv(files[0]); say('bmExportStatus', `재검증 완료 · ${basis} · ${n(verified.length)}행 CSV를 만들었어요${skipped}.`, 'ok'); }
      else { prepareParts(files,checkedAt); say('bmExportStatus', `재검증 완료 · ${basis} · ${n(verified.length)}행 / ${n(files.length)}개 파일${skipped}. 검증 시각부터 3분 안에 각 파일을 받아 주세요.`, 'ok'); }
    } catch(e) { if (currentExport(t)) say('bmExportStatus',message(e),'error'); }
    finally { if (currentExport(t)) { exportTask = null; show('bmStopExport',false); renderSummary(); } }
  };
  updateControls();
})();

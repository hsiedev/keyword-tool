// 네이버 대용량 다운로드 공식 보고서만 브라우저에서 읽음. 즉시 순위 추적이나 저장·서버와 연결하지 않음.
(() => {
  'use strict';
  // 대용량 다운로드 보고서 데이터 정의서 (2026.07.29) p.15~16, 47~50.
  const BASE = ['Date', 'CUSTOMER ID', 'Campaign ID', 'AD Group ID', 'AD keyword ID', 'AD ID', 'Business Channel ID'];
  const TAIL = ['Media code', 'PC Mobile Type', 'Impression', 'Click', 'Cost', 'Sum of AD rank', 'View count'];
  const SCHEMAS = Object.freeze({ AD: Object.freeze([...BASE, ...TAIL]), AD_DETAIL: Object.freeze([...BASE, 'Hours', 'Region code', ...TAIL]) });
  const SCOPE = ['date', 'customerId', 'campaignId', 'groupId', 'device', 'media', 'hour', 'region'];
  const LABELS = ['일자', '광고주 ID', '캠페인 ID', '광고그룹 ID', '기기 원문', '매체 코드', '시간대 코드', '지역 코드'];
  const TITLES = { AD: 'AD · 광고 성과', AD_DETAIL: 'AD_DETAIL · 광고 성과 상세' };
  const LIMIT = 32 * 1024 * 1024;
  const PAGE_SIZE = 50;
  const LONG_MAX = 9223372036854775807n;
  const missing = value => value === '' || value === '-';
  const badText = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ufeff]/u;
  const opaqueId = value => value.length > 0 && value.length <= 128 && !/\s/u.test(value) && !badText.test(value);
  const byCode = (a, b) => a < b ? -1 : a > b ? 1 : 0;
  const nameKey = (customerId, groupId, keywordId) => JSON.stringify([customerId, groupId, keywordId]);

  function scopeFields(type) {
    if (type === 'AD') return SCOPE.slice(0, 6);
    if (type === 'AD_DETAIL') return SCOPE.slice();
    throw new Error('먼저 보고서 종류(AD 또는 AD_DETAIL)를 선택해 주세요.');
  }
  function decodeUtf8(bytes) {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch { throw new Error('UTF-8 텍스트 파일이 아니에요. 압축 파일이라면 먼저 풀고 탭으로 구분된 원본을 선택해 주세요.'); }
  }
  function scanLines(text, consume) {
    if (typeof text !== 'string') throw new TypeError('UTF-8로 읽은 텍스트가 필요해요.');
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    let start = 0, line = 1, end;
    const endings = /\r\n|\n|\r/g;
    while ((end = endings.exec(text))) {
      consume(text.slice(start, end.index), line++);
      start = endings.lastIndex;
    }
    if (start < text.length) consume(text.slice(start), line);
  }
  const lineError = (line, why) => { throw new Error(`${line}행: ${why}`); };
  function isDay(value) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!m) return false;
    const y = Number(m[1]), month = Number(m[2]), d = Number(m[3]);
    if (y < 1 || month < 1 || month > 12 || d < 1) return false;
    return d <= [31, y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  }
  function parseCount(raw, name, line) {
    if (missing(raw)) return null;
    if (!/^\d{1,19}$/.test(raw) || BigInt(raw) > LONG_MAX) lineError(line, `${name} 값은 0 이상의 정수여야 해요.`);
    return BigInt(raw);
  }
  function checkCost(raw, date, line) {
    if (missing(raw)) return;
    const legacy = date < '2026-03-11';
    // 정의서의 데이터형 변경 전에는 double, 이후 long. 금액은 순위 계산에 쓰지 않음.
    const good = legacy
      ? raw.length <= 80 && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw) && Number.isFinite(Number(raw))
      : /^-?\d{1,19}$/.test(raw) && BigInt(raw) <= LONG_MAX && BigInt(raw) >= -LONG_MAX - 1n;
    if (!good) lineError(line, `광고비(Cost)가 해당 일자의 데이터형(${legacy ? '숫자' : '정수'})과 맞지 않아요.`);
  }
  function parseReport(text, type) {
    scopeFields(type); // 사용자 선택과 파일의 모든 줄이 일치해야 함. 열 수로 유형을 추정하지 않음.
    const columns = SCHEMAS[type].length;
    const detail = type === 'AD_DETAIL';
    const rows = [], seen = new Map();
    const counts = { lines: 0, blank: 0, duplicate: 0, noKeyword: 0, missingImpressions: 0, missingRank: 0, inconsistentRank: 0, missingClick: 0, missingCost: 0, missingViews: 0 };
    scanLines(text, (raw, line) => {
      if (!raw.length) { counts.blank++; return; }
      counts.lines++;
      const col = raw.split('\t', columns + 1);
      if (col.length !== columns) lineError(line, `${type}는 탭으로 구분된 ${columns}열이어야 해요. 유형이 다른 행이나 수정한 파일은 가져올 수 없어요.`);
      const [date, customerId, campaignId, groupId, keywordId, adId, channelId] = col;
      if (!isDay(date)) lineError(line, '날짜는 YYYY-MM-DD여야 해요. 열 이름이 없는 보고서 원본인지 확인해 주세요.');
      if (!/^\d{1,19}$/.test(customerId)) lineError(line, '광고주 ID(CUSTOMER ID)는 숫자로 된 ID여야 해요.');
      for (const [index, value] of [[2, campaignId], [3, groupId], [4, keywordId], [5, adId], [6, channelId]]) {
        if (!opaqueId(value) || (index < 4 && value === '-')) lineError(line, `${SCHEMAS[type][index]} 값이 비었거나 올바르지 않아요.`);
      }
      const hour = detail ? col[7] : null;
      const region = detail ? col[8] : null;
      if (detail && !/^(?:[01]\d|2[0-3])$/.test(hour)) lineError(line, '시간대(Hours)는 00~23이어야 해요.');
      if (detail && !/^(?:0\d|1[0-8]|99)$/.test(region)) lineError(line, '지역 코드(Region code)가 현재 정의서와 맞지 않아요.');
      const offset = detail ? 9 : 7;
      const [media, device, impRaw, clickRaw, costRaw, rankRaw, viewsRaw] = col.slice(offset);
      if (missing(media) || !opaqueId(media)) lineError(line, '매체 코드(Media code)가 비었거나 올바르지 않아요.');
      if (!device.trim() || missing(device.trim()) || device.length > 128 || badText.test(device)) lineError(line, '기기 값(PC Mobile Type)이 비었거나 올바르지 않아요.');
      const impressions = parseCount(impRaw, '노출수(Impression)', line);
      const rankSum = parseCount(rankRaw, '순위 합계(Sum of AD rank)', line);
      const click = parseCount(clickRaw, '클릭수(Click)', line);
      const views = parseCount(viewsRaw, '동영상 재생수(View count)', line);
      checkCost(costRaw, date, line);
      const inconsistentRank = impressions !== null && rankSum !== null && (impressions === 0n ? rankSum !== 0n : rankSum < impressions);
      // 공식 행의 모든 차원이 동일하면 같은 집계 단위. 원문까지 똑같을 때만 안전하게 중복 제거.
      const key = JSON.stringify(col.slice(0, offset + 2));
      const prior = seen.get(key);
      if (prior) {
        if (prior.raw !== raw) lineError(line, `${prior.line}행과 집계 기준이 같은데 수치가 달라요. 겹치지 않는 보고서 원본 하나를 선택해 주세요.`);
        counts.duplicate++;
        return;
      }
      seen.set(key, { raw, line });
      counts.noKeyword += Number(keywordId === '-');
      counts.missingImpressions += Number(impressions === null);
      counts.missingRank += Number(rankSum === null);
      counts.inconsistentRank += Number(inconsistentRank);
      counts.missingClick += Number(click === null);
      counts.missingCost += Number(missing(costRaw));
      counts.missingViews += Number(views === null);
      rows.push({ date, customerId, campaignId, groupId, keywordId, hour, region, media, device, impressions, rankSum, inconsistentRank });
    });
    if (!rows.length) throw new Error('보고서가 비어 있어요. 성과 데이터가 있는 파일을 선택해 주세요.');
    return { type, rows, counts };
  }
  function parseMaster(text) {
    const names = new Map(), seen = new Map();
    let blank = 0, duplicate = 0;
    scanLines(text, (raw, line) => {
      if (!raw.length) { blank++; return; }
      const col = raw.split('\t', 14);
      if (col.length !== 13) lineError(line, '등록 키워드 마스터 원본은 탭으로 구분된 13열이어야 해요.');
      const [customerId, groupId, keywordId, name] = col;
      if (!/^\d{1,19}$/.test(customerId) || !opaqueId(groupId) || !opaqueId(keywordId) || missing(groupId) || missing(keywordId)) {
        lineError(line, '마스터의 앞 3열은 광고주 ID, 광고그룹 ID, 등록 키워드 ID여야 해요. 열 이름이 없는 원본인지 확인해 주세요.');
      }
      if (!name.trim() || name.length > 300 || badText.test(name)) lineError(line, '등록 키워드 이름(4열)이 비었거나 올바르지 않아요.');
      const key = nameKey(customerId, groupId, keywordId);
      if (names.has(key)) {
        if (names.get(key) !== name) lineError(line, `${seen.get(key)}행과 같은 키워드 ID 조합에 다른 이름이 있어요. 이 마스터는 연결하지 않아요.`);
        duplicate++;
        return;
      }
      seen.set(key, line);
      names.set(key, name);
    });
    if (!names.size) throw new Error('등록 키워드 마스터가 비어 있어요.');
    return { names, blank, duplicate };
  }
  function aggregate(report, scope, master = null) {
    const fields = scopeFields(report.type);
    if (fields.some(key => typeof scope?.[key] !== 'string' || !scope[key])) throw new Error('일자부터 집계 범위를 모두 선택해 주세요.');
    if (report.type === 'AD' && (scope.hour != null || scope.region != null)) throw new Error('시간대와 지역은 AD_DETAIL에만 적용할 수 있어요.');
    const groups = new Map();
    let matched = 0, noKeyword = 0, named = 0;
    for (const row of report.rows) {
      if (!fields.every(key => scope[key] === row[key])) continue;
      matched++;
      if (row.keywordId === '-') { noKeyword++; continue; }
      let group = groups.get(row.keywordId);
      if (!group) {
        const name = master?.names.get(nameKey(row.customerId, row.groupId, row.keywordId)) ?? null;
        group = { keywordId: row.keywordId, name, impressions: 0n, rankSum: 0n, sourceRows: 0, missingImpressions: 0, missingRank: 0, inconsistentRank: 0 };
        groups.set(row.keywordId, group);
        if (name !== null) named++;
      }
      group.sourceRows++;
      if (row.impressions === null) group.missingImpressions++;
      else group.impressions += row.impressions;
      if (row.rankSum === null) group.missingRank++;
      else group.rankSum += row.rankSum;
      if (row.inconsistentRank) group.inconsistentRank++;
    }
    const rows = [...groups.values()].sort((a, b) => byCode(a.keywordId, b.keywordId));
    for (const group of rows) {
      if (group.missingImpressions) group.impressions = null;
      if (group.missingRank || group.inconsistentRank) group.rankSum = null;
      // 누락·불일치 행을 빼고 계산한 평균은 제공하지 않음. 노출 0건도 순위 0이 아님.
      group.averageRank = group.impressions !== null && group.impressions > 0n && group.rankSum !== null
        ? Number(group.rankSum) / Number(group.impressions) : null;
    }
    return { rows, matched, noKeyword, named };
  }

  function makeDialog() {
    const dialog = document.createElement('dialog');
    dialog.id = 'pltaDialog';
    dialog.setAttribute('aria-labelledby', 'pltaTitle');
    dialog.setAttribute('aria-describedby', 'pltaIntro');
    // 정적 UI만 마크업으로 삽입. 파일명·ID·기기·키워드 등 파일에서 온 값은 모두 textContent로 표시.
    dialog.innerHTML = `
      <header class="plta-head">
        <div><p class="plta-eyebrow">네이버 검색광고 · 공식 보고서</p><h2 id="pltaTitle">평균 노출순위</h2></div>
        <button type="button" class="plta-btn" id="pltaClose">닫기</button>
      </header>
      <div class="plta-body">
        <p id="pltaIntro" class="plta-note"><strong>즉시 순위 추적과 별개예요.</strong> 검색 시점에 확인한 순위가 아니라, 공식 파일에서 실제 노출 시 순위의 합을 노출수로 나눠요. 파일은 이 브라우저에서만 읽고 창을 닫으면 비워요.</p>
        <section class="plta-step" aria-labelledby="pltaFilesTitle">
          <h3 id="pltaFilesTitle">1. 보고서 열기</h3>
          <div class="plta-grid plta-import">
            <label for="pltaKind">보고서 종류<select id="pltaKind" autofocus><option value="">종류를 선택하세요</option><option value="AD">광고 성과 (AD · 14열)</option><option value="AD_DETAIL">광고 성과 상세 (AD_DETAIL · 16열)</option></select></label>
            <label class="fd-box" for="pltaFile" data-file-drop>성과 보고서 파일 선택 또는 드롭<input id="pltaFile" type="file" accept=".txt,.tsv,text/plain,text/tab-separated-values" aria-describedby="pltaFileHelp pltaFileStatus pltaFileError" disabled></label>
            <button type="button" class="plta-btn" id="pltaClear" disabled>파일 비우기</button>
          </div>
          <p id="pltaFileHelp" class="plta-hint">열 이름이 없는 UTF-8 탭 구분 원본(.tsv 또는 .txt), 한 파일, 32 MiB 이하. 새 파일을 선택하면 앞의 보고서와 마스터를 비워요.</p>
          <p id="pltaFileStatus" class="plta-status" role="status"></p>
          <p id="pltaFileError" class="plta-error" role="alert"></p>
          <div id="pltaQuality" class="plta-hint" hidden></div>
          <details id="pltaMasterBox" hidden>
            <summary>등록 키워드 이름 연결 (선택)</summary>
            <p id="pltaMasterHelp" class="plta-hint">공식 등록 키워드 마스터 13열 원본(UTF-8, 32 MiB 이하). 광고주·광고그룹·등록 키워드 ID 세 값이 정확히 같을 때만 마스터의 이름을 표시해요. ID는 항상 표시해요.</p>
            <div class="plta-grid plta-import plta-master">
              <label class="fd-box" for="pltaMaster" data-file-drop>등록 키워드 마스터 파일 선택 또는 드롭<input id="pltaMaster" type="file" accept=".txt,.tsv,text/plain,text/tab-separated-values" aria-describedby="pltaMasterHelp pltaMasterStatus pltaMasterError" disabled></label>
              <button type="button" class="plta-btn" id="pltaMasterClear" disabled>이름 연결 해제</button>
            </div>
            <p id="pltaMasterStatus" class="plta-status" role="status"></p>
            <p id="pltaMasterError" class="plta-error" role="alert"></p>
          </details>
        </section>
        <section class="plta-step" id="pltaScope" aria-labelledby="pltaScopeTitle" hidden>
          <h3 id="pltaScopeTitle">2. 집계 범위 선택</h3>
          <p class="plta-hint" id="pltaScopeHelp">일자부터 하나씩 선택해 주세요. 선택지가 하나일 때만 자동으로 채워요. 기기 값과 매체 코드는 보고서 원문 그대로 표시해요.</p>
          <div class="plta-grid plta-scope" id="pltaFields" aria-describedby="pltaScopeHelp"></div>
          <p class="plta-status" id="pltaScopeStatus" role="status"></p>
        </section>
        <section class="plta-step" id="pltaResult" aria-labelledby="pltaResultTitle" hidden>
          <h3 id="pltaResultTitle">3. 등록 키워드별 평균 노출순위</h3>
          <p class="plta-context" id="pltaContext"></p>
          <p class="plta-status" id="pltaResultStatus" role="status"></p>
          <div class="plta-table-wrap" id="pltaTableWrap" role="region" aria-label="등록 키워드별 평균 노출순위 표" tabindex="0" hidden>
            <table aria-describedby="pltaContext pltaMetricHelp">
              <thead><tr><th scope="col">등록 키워드 / ID</th><th scope="col">평균 노출순위</th><th scope="col">노출수</th><th scope="col">순위 합계</th><th scope="col">반영 행</th></tr></thead>
              <tbody id="pltaRows"></tbody>
            </table>
          </div>
          <nav class="plta-pages" id="pltaPages" aria-label="표 페이지" hidden>
            <button class="plta-btn" type="button" id="pltaPrev">이전</button>
            <span id="pltaPage" role="status"></span>
            <button class="plta-btn" type="button" id="pltaNext">다음</button>
          </nav>
          <p class="plta-hint" id="pltaMetricHelp">평균 = 선택 범위의 순위 합계 ÷ 노출수 (소수 둘째 자리까지). 노출이 0건이거나 필요한 수치가 누락·불일치하면 평균을 표시하지 않아요.</p>
        </section>
        <p class="plta-source plta-hint">형식 기준: 네이버 대용량 다운로드 보고서 데이터 정의서 (2026.07.29, 보고서 47~50쪽 / 등록 키워드 마스터 15~16쪽)</p>
      </div>`;
    const $ = id => dialog.querySelector('#plta' + id);
    const nodes = Object.fromEntries(['Close', 'Kind', 'File', 'Clear', 'FileStatus', 'FileError', 'Quality', 'MasterBox', 'Master', 'MasterClear', 'MasterStatus', 'MasterError', 'Scope', 'Fields', 'ScopeStatus', 'Result', 'Context', 'ResultStatus', 'TableWrap', 'Rows', 'Pages', 'Prev', 'Next', 'Page'].map(id => [id, $(id)]));
    const el = (tag, text, className) => {
      const node = document.createElement(tag);
      if (text !== undefined) node.textContent = text;
      if (className) node.className = className;
      return node;
    };
    const fmt = value => value === null ? '미확인' : value.toLocaleString('ko-KR');
    let report = null, master = null, result = null, scope = {}, selects = [];
    let reportRead = 0, masterRead = 0, page = 0;
    let choices = [];

    function status(which, message, error = '') {
      nodes[which + 'Status'].textContent = message;
      nodes[which + 'Error'].textContent = error;
      const input = which === 'File' ? nodes.File : nodes.Master;
      if (error) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
    }
    function clearMaster(message = '', keepFile = false) {
      masterRead++;
      master = null;
      if (!keepFile) nodes.Master.value = '';
      nodes.MasterClear.disabled = true;
      status('Master', message);
    }
    function clearReport(message = '', keepFile = false) {
      reportRead++;
      report = result = null;
      scope = {}; choices = []; selects = []; page = 0;
      nodes.Fields.replaceChildren();
      nodes.Rows.replaceChildren();
      nodes.Context.textContent = nodes.ResultStatus.textContent = nodes.ScopeStatus.textContent = '';
      nodes.Quality.replaceChildren();
      nodes.Quality.hidden = nodes.Scope.hidden = nodes.Result.hidden = nodes.MasterBox.hidden = true;
      nodes.MasterBox.open = false;
      nodes.Master.disabled = true;
      if (!keepFile) nodes.File.value = '';
      nodes.Clear.disabled = true;
      clearMaster();
      status('File', message);
    }
    function reportQuality(q) {
      const list = [
        [q.blank, '빈 줄 제외'], [q.duplicate, '완전히 같은 중복 행 제외'],
        [q.noKeyword, '등록 키워드 ID 없음(-): 키워드 집계에서 제외'],
        [q.missingImpressions, '노출수 누락'], [q.missingRank, '순위 합계 누락'],
        [q.inconsistentRank, '노출수·순위 합계 불일치'], [q.missingClick, '클릭수 누락'],
        [q.missingCost, '광고비 누락'], [q.missingViews, '동영상 재생수 누락']
      ].filter(([count]) => count > 0);
      if (!list.length) return;
      const ul = el('ul');
      ul.append(...list.map(([count, label]) => el('li', `${label}: ${fmt(count)}행`)));
      nodes.Quality.append(el('p', '파일 전체 확인 사항 (한 행에 여러 항목이 해당할 수 있어요.)'), ul);
      nodes.Quality.hidden = false;
    }
    function initScope() {
      const fields = scopeFields(report.type);
      selects = fields.map((_, i) => {
        const select = el('select');
        select.id = `pltaScope${i}`;
        const label = el('label', LABELS[i]);
        label.htmlFor = select.id;
        label.append(select);
        nodes.Fields.append(label);
        select.addEventListener('change', () => {
          choices[i] = select.value;
          choices.length = i + 1;
          chooseScope(i + 1);
        });
        return select;
      });
      nodes.Scope.hidden = false;
      chooseScope(0);
    }
    function chooseScope(from) {
      const fields = scopeFields(report.type);
      let eligible = report.rows;
      scope = {};
      for (let i = 0; i < fields.length; i++) {
        const key = fields[i], select = selects[i];
        if (i >= from) {
          const values = [...new Set(eligible.map(row => row[key]))].sort(byCode);
          select.replaceChildren(el('option', values.length ? '선택하세요' : '앞 범위를 먼저 선택하세요'));
          select.options[0].value = '';
          const options = document.createDocumentFragment();
          for (const value of values) {
            const option = el('option', value);
            option.value = value;
            options.append(option);
          }
          select.append(options);
          choices[i] = values.length === 1 ? values[0] : '';
          select.value = choices[i];
          select.disabled = !values.length;
        }
        const value = choices[i];
        if (value) scope[key] = value;
        eligible = value ? eligible.filter(row => row[key] === value) : [];
      }
      refreshResults();
    }
    function refreshResults() {
      if (!report) return;
      const fields = scopeFields(report.type);
      const next = fields.findIndex(key => !scope[key]);
      nodes.ScopeStatus.textContent = next === -1 ? '선택한 범위로만 집계했어요.' : `${LABELS[next]} 선택이 필요해요.`;
      nodes.Result.hidden = next !== -1;
      if (next !== -1) { nodes.Rows.replaceChildren(); result = null; return; }
      result = aggregate(report, scope, master);
      page = 0;
      nodes.Context.textContent = `${TITLES[report.type]} · ` + fields.map((key, i) => `${LABELS[i]}: ${scope[key]}`).join(' · ');
      const details = [`등록 키워드 ${fmt(result.rows.length)}개`, `범위 내 원본 ${fmt(result.matched)}행(중복 제거 후)`];
      if (result.noKeyword) details.push(`키워드 ID 없는 ${fmt(result.noKeyword)}행 제외`);
      if (master) details.push(`이름 연결 ${fmt(result.named)}개 / 미연결 ${fmt(result.rows.length - result.named)}개`);
      else if (result.rows.length) details.push('마스터 미연결: 등록 키워드 ID 표시');
      const unranked = result.rows.filter(row => row.averageRank === null).length;
      if (unranked) details.push(`평균 미표시 ${fmt(unranked)}개`);
      if (!result.rows.length) details.push('선택한 범위에 등록 키워드 성과가 없어요.');
      nodes.ResultStatus.textContent = details.join(' · ');
      renderPage();
    }
    function averageText(row) {
      if (row.averageRank === null) {
        const reasons = [];
        if (row.missingImpressions) reasons.push('노출수 누락');
        if (row.missingRank) reasons.push('순위 합계 누락');
        if (row.inconsistentRank) reasons.push('노출수·순위 합계 불일치');
        if (row.impressions === 0n) reasons.push('노출 0건');
        return reasons.join(' / ');
      }
      const hundredths = (row.rankSum * 100n + row.impressions / 2n) / row.impressions;
      return `${fmt(hundredths / 100n)}.${String(hundredths % 100n).padStart(2, '0')}`;
    }
    function renderPage() {
      if (!result) return;
      const length = result.rows.length;
      const rows = document.createDocumentFragment();
      for (const row of result.rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)) {
        const tr = el('tr'), name = el('th');
        name.scope = 'row';
        if (row.name !== null) name.append(el('bdi', row.name, 'plta-name'));
        name.append(el('bdi', row.keywordId, 'plta-id'));
        tr.append(name, el('td', averageText(row), row.averageRank === null ? 'plta-unavailable' : 'plta-rank'), el('td', fmt(row.impressions)), el('td', fmt(row.rankSum)), el('td', fmt(row.sourceRows)));
        rows.append(tr);
      }
      nodes.Rows.replaceChildren(rows);
      nodes.TableWrap.hidden = !length;
      nodes.Pages.hidden = length <= PAGE_SIZE;
      nodes.Prev.disabled = page === 0;
      nodes.Next.disabled = (page + 1) * PAGE_SIZE >= length;
      nodes.Page.textContent = length ? `${fmt(page + 1)} / ${fmt(Math.ceil(length / PAGE_SIZE))} 페이지` : '';
    }
    const readFile = async file => {
      if (!file.size) throw new Error('비어 있는 파일이에요.');
      if (file.size > LIMIT) throw new Error('32 MiB를 넘는 파일은 읽을 수 없어요. 더 좁은 범위의 보고서 원본을 선택해 주세요.');
      let bytes;
      try { bytes = await file.arrayBuffer(); }
      catch { throw new Error('파일을 읽지 못했어요. 파일 위치를 확인한 뒤 다시 선택해 주세요.'); }
      return decodeUtf8(bytes);
    };
    nodes.Kind.addEventListener('change', () => {
      const old = report !== null || !nodes.Clear.disabled;
      clearReport(old ? '종류를 바꿔 이전 파일을 비웠어요. 새 파일을 선택해 주세요.' : '선택한 종류의 원본 파일을 열어 주세요.');
      nodes.File.disabled = !nodes.Kind.value;
    });
    nodes.File.addEventListener('change', async () => {
      const file = nodes.File.files[0], type = nodes.Kind.value;
      if (!file || !type) return;
      clearReport(`읽는 중: ${file.name}`, true);
      nodes.Clear.disabled = false;
      const ticket = reportRead;
      try {
        const text = await readFile(file);
        if (ticket !== reportRead || !dialog.open) return;
        const parsed = parseReport(text, type);
        report = parsed;
        status('File', `${file.name} · ${TITLES[type]} · 원본 ${fmt(parsed.counts.lines)}행 중 중복 제거 후 ${fmt(parsed.rows.length)}행 읽음`);
        reportQuality(parsed.counts);
        nodes.Master.disabled = nodes.MasterBox.hidden = false;
        initScope();
      } catch (error) {
        if (ticket !== reportRead || !dialog.open) return;
        clearReport('표시 중인 보고서가 없어요.');
        status('File', '표시 중인 보고서가 없어요.', `${file.name}: 가져오지 못했어요. ${error.message}`);
        nodes.Clear.disabled = false;
      }
    });
    nodes.Master.addEventListener('change', async () => {
      const file = nodes.Master.files[0];
      if (!file || !report) return;
      clearMaster(`읽는 중: ${file.name} · 읽는 동안 등록 키워드 ID만 표시해요.`, true);
      nodes.MasterClear.disabled = false;
      refreshResults();
      const ticket = masterRead;
      try {
        const text = await readFile(file);
        if (ticket !== masterRead || !dialog.open) return;
        master = parseMaster(text);
        const omitted = [master.duplicate ? `이름이 같은 중복 ${fmt(master.duplicate)}행 제외` : '', master.blank ? `빈 줄 ${fmt(master.blank)}행 제외` : ''].filter(Boolean).join(' · ');
        status('Master', `${file.name} · ID 조합 ${fmt(master.names.size)}개 읽음${omitted ? ` · ${omitted}` : ''}`);
        refreshResults();
      } catch (error) {
        if (ticket !== masterRead || !dialog.open) return;
        clearMaster();
        status('Master', '이름을 연결하지 않았어요. 등록 키워드 ID만 표시해요.', `${file.name}: 연결하지 못했어요. ${error.message}`);
        nodes.MasterClear.disabled = false;
        refreshResults();
      }
    });
    nodes.Clear.addEventListener('click', () => { clearReport('보고서와 연결한 마스터를 비웠어요.'); nodes.File.focus(); });
    nodes.MasterClear.addEventListener('click', () => { clearMaster('이름 연결을 해제했어요.'); refreshResults(); nodes.Master.focus(); });
    nodes.Prev.addEventListener('click', () => { if (page > 0) { page--; renderPage(); if (nodes.Prev.disabled) nodes.Next.focus(); } });
    nodes.Next.addEventListener('click', () => { if (result && (page + 1) * PAGE_SIZE < result.rows.length) { page++; renderPage(); if (nodes.Next.disabled) nodes.Prev.focus(); } });
    const reset = () => { clearReport(); nodes.Kind.value = ''; nodes.File.disabled = true; };
    nodes.Close.addEventListener('click', () => { reset(); dialog.close(); });
    dialog.addEventListener('cancel', () => reset());
    dialog.addEventListener('close', () => { if (!dialog.open) reset(); });
    dialog.addEventListener('keydown', event => { if (event.key === 'Escape') event.stopPropagation(); });
    document.body.append(dialog);
    return dialog;
  }

  if (typeof module === 'object' && module.exports) module.exports = { SCHEMAS, decodeUtf8, parseReport, parseMaster, scopeFields, aggregate };
  if (typeof window !== 'undefined') {
    let dialog;
    window.__PLT_AVG = Object.freeze({ open() {
      dialog ??= makeDialog();
      if (!dialog.open) dialog.showModal();
    } });
  }
})();

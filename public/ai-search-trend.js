/* Search-trend panel and presentation; ai.js owns state, events and requests. */
(() => {
  'use strict';

  const MAX = 10_000_000;
  const DEFAULTS = { mid: 100, high: 500 };
  const LABELS = {
    recommended: '추천', review: '유지 검토', season: '시즌 대기', excluded: '추천 제외',
    unknown: '미확인', low: '검색량 낮음', watch: '관찰', unrelated: '관련성 낮음'
  };
  const TRENDS = { rising: '상승', steady: '유지', falling: '지속 하락', watch: '혼조', unknown: '미확인' };
  const markup = `
    <section id="aiTrendPanel" aria-labelledby="aiTrendTitle">
      <header class="ai-trend-head">
        <div><h3 id="aiTrendTitle">검색 추세로 후보 확인</h3>
          <p class="ai-trend-muted">네이버 데이터랩 추세와 월간 검색량으로 먼저 검토할 키워드를 골라요.</p></div>
        <div class="ai-trend-actions">
          <button type="button" class="btn pri" id="aiTrendRun" aria-controls="aiTrendMsg">검색 추세 확인</button>
          <button type="button" class="btn" id="aiTrendStop" aria-controls="aiTrendMsg" hidden>중지</button>
        </div>
      </header>
      <div class="ai-trend-controls">
        <div class="ai-trend-filters" role="group" aria-label="검색 추세 결과 보기">
          <button type="button" class="btn sm" id="aiTrendAll" aria-pressed="true">전체 후보</button>
          <button type="button" class="btn sm" id="aiTrendRecommended" aria-pressed="false">추천만 보기</button>
        </div>
        <div class="ai-trend-thresholds" role="group" aria-label="월간 검색량 기준 (PC와 모바일 합계)">
          <label for="aiTrendMid">중간 검색량 <input class="inp" id="aiTrendMid" type="number" min="1" max="${MAX}" step="1" inputmode="numeric" value="${DEFAULTS.mid}"></label>
          <label for="aiTrendHigh">높은 검색량 <input class="inp" id="aiTrendHigh" type="number" min="1" max="${MAX}" step="1" inputmode="numeric" value="${DEFAULTS.high}"></label>
        </div>
      </div>
      <div class="ai-trend-feedback">
        <div id="aiTrendMsg" role="status"></div>
        <div id="aiTrendCounts"></div>
      </div>
      <details class="ai-trend-how">
        <summary>데이터와 추천 기준</summary>
        <ul>
          <li>출처: 네이버 검색어 트렌드(데이터랩) 월별 상대지수와 네이버 검색광고 월간 검색량(PC+모바일). 선은 키워드별 최근 12개월의 상대지수(0–100)이며 검색 횟수가 아니에요. 자료가 없는 달은 선을 잇지 않아요.</li>
          <li>이번 달을 뺀 36개월을 조회해, 최근 3개월 평균을 직전 3개월 평균 및 전년 같은 3개월 평균과 비교해요. 변화율 = (최근 평균 ÷ 비교 평균 − 1) × 100. 비교 평균이 너무 작거나 월별 자료가 부족하면 해당 변화율은 표시하지 않아요.</li>
          <li>직전 3개월보다 15% 이상 높고 최근 3개월 중 두 달 이상도 직전 평균보다 15% 이상 높으면 상승이에요. 직전과 전년 대비 변화 폭이 모두 15% 미만이면 유지예요. 직전보다 20%, 전년보다 15% 이상 줄고 최근 3개월 중 두 달 이상도 직전 평균보다 20% 이상 낮으면 지속 하락이에요.</li>
          <li>상승(+15% 이상, 3개월 중 2개월 충족)은 최소 월간 검색량 이상이면 추천해요. 유지(직전·전년 모두 변화 폭 15% 미만)는 최소와 중간 검색량 기준을 모두 충족해야 해요. 지속 하락은 직전 -20%, 전년 -15% 이상 감소하고 3개월 중 2개월 이상 하락 기준에 해당해야 해요. ‘10 미만’은 0~9회 범위로 봐서 기준을 확실히 충족하는지 확인해요. 검색량이 0일 수 있으면 추천하지 않아요.</li>
          <li>지속 하락이어도 높은 검색량 기준에 닿을 수 있으면 유지 검토로 남겨요. 가까운 달에 계절 피크가 반복된 적이 있으면 시즌 대기로 표시해요. 관련성이 아직 확인되지 않은 키워드도 후보로 남아요.</li>
          <li>추천 제외와 미확인을 포함한 모든 후보는 ‘전체 후보’에서 다시 볼 수 있어요. AI에 요청하거나 광고를 집행·변경하지 않아요.</li>
        </ul>
      </details>
    </section>`;

  const number = value => typeof value === 'number' || (typeof value === 'string' && value.trim()) ? Number(value) : NaN;
  const cutoff = (value, fallback, min = 1) => {
    const n = number(value);
    return Number.isFinite(n) ? Math.min(MAX, Math.max(min, Math.trunc(n))) : fallback;
  };
  function limits(input, defaults = DEFAULTS) {
    const mid = cutoff(input?.mid, cutoff(defaults?.mid, DEFAULTS.mid));
    const high = Math.max(mid, cutoff(input?.high, cutoff(defaults?.high, DEFAULTS.high)));
    return { mid, high };
  }

  const count = value => Number.isSafeInteger(value) && value >= 0;
  const device = (value, low) => low === true ? [0, 9] : count(value) ? [value, value] : null;
  function volumeBounds(vol) {
    if (!vol || vol.error || vol.notFound) return null;
    const pc = device(vol.pc, vol.pcLow);
    const mo = device(vol.mo, vol.moLow);
    const lower = (pc?.[0] ?? 0) + (mo?.[0] ?? 0);
    const upper = pc && mo ? pc[1] + mo[1] : Infinity;
    // Legacy totals may sum `<10` placeholders or substitute zero for an unknown device.
    // Trust a standalone total only when the caller explicitly verifies it as exact.
    if (vol.totalExact === true && count(vol.total) && vol.total >= lower && vol.total <= upper) return [vol.total, vol.total];
    return pc && mo ? [lower, upper] : null;
  }

  const fmt = n => n.toLocaleString('ko-KR', { maximumFractionDigits: 1 });
  const result = (key, reason) => ({ key, label: LABELS[key], reason });
  const peak = data => Number.isInteger(data?.seasonMonth) && data.seasonMonth >= 1 && data.seasonMonth <= 12 ? data.seasonMonth : null;
  function verdict(data, vol, input, unrelated = false) {
    if (unrelated) return result('unrelated', '기존 관련성 검토에서 주제·상품과 맞지 않는 것으로 확인됐어요.');

    const { mid, high } = limits(input);
    const min = Math.max(1, cutoff(input?.min, 0, 0));
    const range = volumeBounds(vol);
    const [lo, hi] = range || [];
    const volume = range ? `월간 검색량 ${fmt(lo)}${hi !== lo ? `~${fmt(hi)}` : ''}회` : '';
    const trend = data?.trend;
    const rising = trend === 'rising';
    const steady = trend === 'steady';
    const threshold = steady ? Math.max(min, mid) : min;

    if ((rising || steady) && range && lo >= threshold) {
      return result('recommended', `${rising ? '상승 추세' : '유지 추세'}이고 ${volume}로 추천 기준(${fmt(threshold)}회 이상)을 충족해요.`);
    }

    const seasonMonth = peak(data);
    if (seasonMonth) return result('season', `${seasonMonth}월에 반복되는 피크가 보여 계절 영향을 먼저 살펴보세요.`);
    if (trend !== 'rising' && trend !== 'steady' && trend !== 'falling' && trend !== 'watch') {
      return result('unknown', data ? '자료만으로 검색 추세를 판정하기 어려워요.' : '아직 검색 추세 자료가 없어요.');
    }
    if (!range) return result('unknown', 'PC·모바일 월간 검색량 합계를 확인할 수 없어 추천을 보류해요.');
    if (trend === 'falling') {
      if (lo >= high) return result('review', `지속 하락 중이지만 ${volume}로 높은 검색량 기준(${fmt(high)}회 이상)을 충족해요. 먼저 확인해 보세요.`);
      if (hi >= high) return result('review', `${volume} 범위가 높은 검색량 기준(${fmt(high)}회)을 걸쳐요. 지속 하락 중이지만 단정하지 않아요.`);
      return result('excluded', `지속 하락 중이고 ${volume}로 높은 검색량 기준(${fmt(high)}회)에 못 미쳐요. 전체 후보에는 남아요.`);
    }
    if (hi < min) return result('low', `${volume}로 최소 기준(${fmt(min)}회)에 못 미쳐요.`);
    if (lo < min || (steady && lo < threshold && hi >= threshold)) {
      const uncertain = lo < min ? min : threshold;
      return result('unknown', `${volume} 범위가 기준(${fmt(uncertain)}회)을 걸쳐 추천을 보류해요.`);
    }
    if (steady) return result('watch', `유지 추세지만 ${volume}로 추천 기준(${fmt(threshold)}회)에 못 미쳐요.`);
    return result('watch', '뚜렷한 상승이나 하락으로 볼 만큼 변화 폭이나 지속성이 크지 않아요.');
  }

  const MONTHS = 12;
  const validPoint = v => Number.isFinite(v) && v >= 0 && v <= 100;
  const chartPoints = data => {
    if (!Array.isArray(data?.points)) return [];
    const latest = data.points.slice(-MONTHS);
    return Array.from({ length: MONTHS }, (_, i) => {
      const v = latest[i - (MONTHS - latest.length)];
      return validPoint(v) ? v : null;
    });
  };
  function sparkline(points) {
    if (!points.some(p => p !== null)) return '';
    const xy = points.map((p, i) => p === null ? null : [3 + i * 6, +(21 - p * .18).toFixed(2)]);
    const path = xy.map((p, i) => p ? `${xy[i - 1] ? 'L' : 'M'}${p.join(' ')}` : '').join('');
    const dots = xy.map((p, i) => p && !xy[i - 1] && !xy[i + 1] ? `<circle cx="${p[0]}" cy="${p[1]}" r="1.55"/>` : '').join('');
    return `<svg class="ai-trend-spark" viewBox="0 0 72 24" aria-hidden="true" focusable="false"><path d="${path}"/>${dots}</svg>`;
  }

  const isoDate = value => typeof value === 'string' && /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/.test(value) ? value : '';
  function monthLabel(date, offset) {
    if (!date) return '';
    const serial = Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1 + offset;
    const year = Math.floor(serial / 12);
    const month = serial - year * 12 + 1;
    return `${year}-${String(month).padStart(2, '0')}`;
  }
  const period = (date, from, to) => date ? ` (${monthLabel(date, from)}~${monthLabel(date, to)})` : '';
  const percent = value => {
    if (!Number.isFinite(value)) return '미확인';
    const display = fmt(value);
    return `${value > 0 && display !== '0' ? '+' : ''}${display === '-0' ? '0' : display}%`;
  };
  const KST = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'medium', timeStyle: 'short' });
  function describe(data, decision) {
    const lines = [typeof decision?.reason === 'string' ? decision.reason : '검색 추세 판정이 없어요.'];
    if (!data) return lines.join('\n');
    const start = isoDate(data.startDate), end = isoDate(data.endDate);
    if (start && end) lines.push(`조회 기간: ${start} ~ ${end} (월별 상대지수)`);
    if (end) lines.push(`최근 3개월${period(end, -2, 0)} 기준`);
    lines.push(`직전 3개월${period(end, -5, -3)} 대비: ${percent(data.qoq)}`);
    lines.push(`전년 같은 3개월${period(end, -14, -12)} 대비: ${percent(data.yoy)}`);
    if (Object.hasOwn(TRENDS, data.trend)) lines.push(`추세: ${TRENDS[data.trend]}`);
    const month = peak(data);
    if (month) lines.push(`반복 피크: ${month}월`);
    if (typeof data.reason === 'string' && data.reason.trim() && data.reason !== decision?.reason) lines.push(`추세 근거: ${data.reason}`);
    if (typeof data.checkedAt === 'string') {
      const time = Date.parse(data.checkedAt);
      if (Number.isFinite(time)) lines.push(`확인 시각: ${KST.format(time)} (한국시간)`);
    }
    const points = chartPoints(data);
    if (points.some(p => p !== null)) {
      lines.push(`최근 12개월 상대지수${period(end, -11, 0)}: ${points.map((p, i) => `${monthLabel(end, i - 11).slice(5) || `${i + 1}번째 달`} ${p === null ? '미확인' : fmt(p)}`).join(' · ')}`);
    }
    return lines.join('\n');
  }

  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]);
  function cell(data, decision, esc = escape) {
    const key = typeof decision?.key === 'string' && Object.hasOwn(LABELS, decision.key) ? decision.key : 'unknown';
    const label = typeof decision?.label === 'string' ? decision.label : LABELS[key];
    const detail = esc(describe(data, decision));
    const chart = sparkline(chartPoints(data));
    return `<details class="ai-trend-cell ai-trend-${key}"><summary title="${detail}"><span class="ai-trend-badge">${esc(label)}</span>${chart}<span class="ai-trend-sr">상세 근거</span></summary><div class="ai-trend-evidence">${detail}</div></details>`;
  }

  window.AiSearchTrend = { markup, limits, verdict, cell, describe };
})();

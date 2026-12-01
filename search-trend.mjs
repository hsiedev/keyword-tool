const MONTHS = 36;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
// Ratios are reported with limited decimal precision. Don't divide by a baseline
// at or near the rounding floor (0.0001 ratio units, not absolute search volume).
const MIN_BASELINE = 0.0001;
const FLAT_BAND = 15;
const RISE = 15;
const FALL = -20;
const YOY_DECLINE = -15;
const SEASON_LIFT = 25;
const MONTH_KEY = /^\d{4}-(?:0[1-9]|1[0-2])$/;

/** Inclusive DataLab dates and chronological YYYY-MM keys, excluding the current KST month. */
export function trendWindow(now = Date.now()) {
  const current = new Date(new Date(now).getTime() + KST_OFFSET_MS);
  if (!Number.isFinite(current.getTime())) throw new RangeError('Invalid trend window date');
  current.setUTCDate(1);
  const start = new Date(current);
  start.setUTCMonth(start.getUTCMonth() - MONTHS);
  const end = new Date(current);
  end.setUTCDate(0);

  const cursor = new Date(start);
  const months = Array.from({ length: MONTHS }, () => {
    const key = cursor.toISOString().slice(0, 7);
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    return key;
  });
  return { startDate: `${months[0]}-01`, endDate: end.toISOString().slice(0, 10), months };
}

function monthNumber(key) {
  return typeof key === 'string' && key.length === 7 && MONTH_KEY.test(key)
    ? Number(key.slice(0, 4)) * 12 + Number(key.slice(5)) - 1
    : NaN;
}

function validWindowMonths(months) {
  if (!Array.isArray(months) || months.length !== MONTHS) return false;
  const first = monthNumber(months[0]);
  for (let i = 0; i < MONTHS; i += 1) {
    if (monthNumber(months[i]) !== first + i) return false;
  }
  return true;
}

function monthlyRatios(data, months) {
  const observed = new Map();
  const allowed = new Set(months);
  if (Array.isArray(data)) {
    for (const row of data) {
      const period = row?.period;
      const key = typeof period === 'string' && (period.length === 10 && period.endsWith('-01')) ? period.slice(0, -3) : period;
      const ratio = row?.ratio;
      if (!allowed.has(key) || !Number.isFinite(ratio) || ratio < 0) continue;
      // Conflicting duplicate records are ambiguous. Never pick one by arrival order.
      if (!observed.has(key)) observed.set(key, ratio === 0 ? 0 : ratio);
      else if (observed.get(key) !== ratio) observed.set(key, null);
    }
  }
  return months.map((key) => observed.get(key) ?? null);
}

function mean(values) {
  return values.length && values.every((value) => value !== null)
    ? values.reduce((sum, value) => sum + value, 0) / values.length
    : null;
}

function percentChange(value, base) {
  if (!Number.isFinite(value) || !Number.isFinite(base) || base < MIN_BASELINE) return null;
  const percent = (value / base - 1) * 100;
  // Remove binary floating-point noise at exact thresholds, not display rounding.
  return Number.isFinite(percent) ? Number(percent.toPrecision(14)) : null;
}

function chartPoints(values) {
  const peak = Math.max(0, ...values.slice(-12));
  return values.slice(-12).map((value) => value === null ? null : peak === 0 ? 0
    : Number(((value / peak) * 100).toFixed(2)));
}

function localPeak(values, index) {
  const value = values[index];
  const before = values[index - 1];
  const after = values[index + 1];
  if (value === null || before === null || after === null || value < before || value < after
      || (value === before && value === after)) return null;

  // Compare with a robust local normal: the six months on each side, excluding
  // the candidate itself. Require at least nine observations, including neighbors.
  const center = [...values.slice(index - 6, index), ...values.slice(index + 1, index + 7)]
    .filter((ratio) => ratio !== null).sort((a, b) => a - b);
  if (center.length < 9) return null;
  const middle = Math.floor(center.length / 2);
  const median = center.length % 2 ? center[middle] : mean(center.slice(middle - 1, middle + 1));
  const lift = percentChange(value, median);
  return lift !== null && lift >= SEASON_LIFT ? { value, lift } : null;
}

function upcomingSeason(values, months, yoy) {
  if (yoy <= YOY_DECLINE) return null;
  // A broad YoY decline can be masked by an unusually strong comparison quarter.
  // Match calendar months so missing observations do not skew one year's average.
  const earlier = [];
  const latest = [];
  for (let i = 24; i < MONTHS; i += 1) {
    if (values[i] !== null && values[i - 12] !== null) {
      latest.push(values[i]);
      earlier.push(values[i - 12]);
    }
  }
  if (latest.length >= 9) {
    const annual = percentChange(mean(latest), mean(earlier));
    if (annual !== null && annual <= YOY_DECLINE) return null;
  }

  let best = null;
  // The first upcoming month is the current (excluded) partial month. Anchor the
  // suggested month to the most recent historical peak, with up to one month of
  // drift in the older cycle. A single event or a materially weaker repeat doesn't count.
  for (let recent = 24; recent < 27; recent += 1) {
    const recentPeak = localPeak(values, recent);
    if (!recentPeak) continue;
    for (const drift of [0, -1, 1]) {
      const oldPeak = localPeak(values, recent - 12 + drift);
      if (!oldPeak) continue;
      const peakChange = percentChange(recentPeak.value, oldPeak.value);
      if (peakChange === null || peakChange <= YOY_DECLINE) continue;
      const lift = Math.min(recentPeak.lift, oldPeak.lift);
      const distance = Math.abs(drift);
      if (!best || lift > best.lift || (lift === best.lift && distance < best.distance)) {
        best = { month: Number(months[recent].slice(5)), lift, distance };
      }
    }
  }
  return best?.month ?? null;
}

const REASONS = {
  rising: '최근 3개월 평균이 직전 3개월보다 15% 이상 높고, 2개월 이상에서 상승이 이어졌습니다.',
  steady: '직전 3개월과 전년 같은 기간 대비 변화 폭이 모두 15% 미만입니다.',
  falling: '직전 3개월과 전년 같은 기간 대비 모두 하락했고, 2개월 이상에서 하락이 이어졌습니다.',
  watch: '뚜렷한 상승·하락으로 분류하기에는 변화 폭이나 지속성이 충분하지 않습니다.',
};

/** Assess one DataLab result's monthly `data` array. QoQ/YoY are signed percentage
 * changes (15 means +15%). The chart is relative within this keyword's last 12
 * months (max = 100 when positive); neither the chart nor the ratios are volume.
 */
export function assessTrend(data, window) {
  const months = window?.months;
  if (!validWindowMonths(months)) {
    return { trend: 'unknown', qoq: null, yoy: null, seasonMonth: null,
      points: Array(12).fill(null), reason: '비교할 월 범위를 확인할 수 없습니다.' };
  }

  const values = monthlyRatios(data, months);
  const latest = values.slice(-3);
  const latestMean = mean(latest);
  const priorMean = mean(values.slice(-6, -3));
  const lastYearMean = mean(values.slice(-15, -12));
  const qoq = percentChange(latestMean, priorMean);
  const yoy = percentChange(latestMean, lastYearMean);
  const points = chartPoints(values);
  if (qoq === null || yoy === null) {
    const incomplete = latestMean === null || priorMean === null || lastYearMean === null;
    const reason = incomplete ? '최근·직전 3개월 또는 전년 같은 기간의 월별 값이 빠져 있습니다.'
      : '비교 기준값이 0이거나 너무 작아 변화율을 판단할 수 없습니다.';
    return { trend: 'unknown', qoq, yoy, seasonMonth: null, points, reason };
  }

  const changes = latest.map((value) => percentChange(value, priorMean));
  let trend = 'watch';
  if (qoq >= RISE && changes.filter((change) => change !== null && change >= RISE).length >= 2) {
    trend = 'rising';
  } else if (Math.abs(qoq) < FLAT_BAND && Math.abs(yoy) < FLAT_BAND) {
    trend = 'steady';
  } else if (qoq <= FALL && yoy <= YOY_DECLINE
      && changes.filter((change) => change !== null && change <= FALL).length >= 2) {
    trend = 'falling';
  }

  const seasonMonth = upcomingSeason(values, months, yoy);
  const reason = REASONS[trend] + (seasonMonth === null ? ''
    : ` 최근 두 해 ${seasonMonth}월 전후에 검색 관심도 고점이 반복됐습니다.`);
  return { trend, qoq, yoy, seasonMonth, points, reason };
}

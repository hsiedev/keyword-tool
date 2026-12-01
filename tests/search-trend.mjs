import assert from 'node:assert/strict';
import test from 'node:test';
import { assessTrend, trendWindow } from '../search-trend.mjs';

const window = trendWindow('2026-11-23T03:00:00Z');
const series = (overrides = {}, base = 40) => window.months.flatMap((month, i) => {
  const ratio = Object.hasOwn(overrides, i) ? overrides[i] : base;
  return ratio === null ? [] : [{ period: `${month}-01`, ratio }];
});
const assess = (overrides, base) => assessTrend(series(overrides, base), window);
const triplet = (i, a, b = a, c = a) => ({ [i]: a, [i + 1]: b, [i + 2]: c });

// Default fixture: last-year comparator 21–23, prior 30–32, latest 33–35.
test('trendWindow uses 36 complete KST months at a UTC month crossover', () => {
  const before = trendWindow(Date.parse('2026-10-31T14:59:59.999Z'));
  assert.equal(before.startDate, '2023-10-01');
  assert.equal(before.endDate, '2026-09-30');
  assert.equal(before.months.at(-1), '2026-09');
  const after = trendWindow(new Date('2026-10-31T15:00:00Z'));
  assert.equal(after.startDate, '2023-11-01');
  assert.equal(after.endDate, '2026-10-31');
  assert.equal(after.months.length, 36);
  assert.equal(new Set(after.months).size, 36);
  assert.deepEqual(after.months.slice(0, 4), ['2023-11', '2023-12', '2024-01', '2024-02']);
  assert.deepEqual(after.months.slice(-3), ['2026-08', '2026-09', '2026-10']);
});

test('trendWindow includes KST leap day and handles a December year boundary', () => {
  const march = trendWindow('2024-02-29T15:00:00Z');
  assert.equal(march.startDate, '2021-03-01');
  assert.equal(march.endDate, '2024-02-29');
  assert.equal(trendWindow('2025-12-31T15:00:00Z').endDate, '2025-12-31');
  assert.throws(() => trendWindow(NaN), RangeError);
});

test('rising includes exactly +15% and requires at least two months at that level', () => {
  const exact = assess(triplet(33, 23), 20);
  assert.equal(exact.trend, 'rising');
  assert.equal(exact.qoq, 15);
  assert.equal(exact.yoy, 15);
  const sustained = assess({ ...triplet(33, 46, 48, 45), ...triplet(21, 55) });
  assert.equal(sustained.trend, 'rising');
  assert(sustained.qoq > 15 && sustained.yoy < -15);
  const spike = assess(triplet(33, 20, 20, 40), 20);
  assert(spike.qoq > 15);
  assert.equal(spike.trend, 'watch');
});

test('steady requires both movements strictly within 15%, without display rounding', () => {
  const nearly = assess(triplet(33, 22.99999), 20);
  assert.equal(nearly.trend, 'steady');
  assert(nearly.qoq < 15 && nearly.qoq > 14.99);
  assert.equal(assess(triplet(21, 50)).trend, 'watch');
  const exactYoyOnly = assess({ ...triplet(21, 40), ...triplet(30, 46), ...triplet(33, 46) });
  assert.equal(exactYoyOnly.yoy, 15);
  assert.equal(exactYoyOnly.trend, 'watch');
});

test('falling includes -20% QoQ and -15% YoY, with at least two low months', () => {
  const lastYear = triplet(21, 80);
  const exact = assess({ ...lastYear, ...triplet(33, 68, 64, 72) }, 85);
  assert.equal(exact.trend, 'falling');
  assert.equal(exact.qoq, -20);
  assert.equal(exact.yoy, -15);
  assert.equal(assess({ ...lastYear, ...triplet(33, 85, 85, 34) }, 85).trend, 'watch');
  assert.equal(assess({ ...triplet(21, 75), ...triplet(33, 68) }, 85).trend, 'watch');
});

test('missing or zero baselines do not become known; independent metrics survive', () => {
  const missingYoy = assess({ 22: null, ...triplet(33, 50) });
  assert.equal(missingYoy.trend, 'unknown');
  assert.equal(missingYoy.qoq, 25);
  assert.equal(missingYoy.yoy, null);
  assert.equal(missingYoy.seasonMonth, null);
  const zeroPrior = assess(triplet(30, 0));
  assert.equal(zeroPrior.trend, 'unknown');
  assert.equal(zeroPrior.qoq, null);
  assert.equal(zeroPrior.yoy, 0);
  assert.equal(assess({ 35: null }).qoq, null);
  assert.equal(assess({ 35: null }).yoy, null);
  const nearZero = assess({ ...triplet(30, 0.00002), ...triplet(33, 0.00005) });
  assert.equal(nearZero.trend, 'unknown');
  assert.equal(nearZero.qoq, null);
  assert(Number.isFinite(nearZero.yoy));
});

test('explicit zeros in the latest months remain observations and can confirm a fall', () => {
  const result = assess(triplet(33, 0));
  assert.equal(result.trend, 'falling');
  assert.equal(result.qoq, -100);
  assert.equal(result.yoy, -100);
  assert.deepEqual(result.points.slice(-3), [0, 0, 0]);
  assert.deepEqual(assess({}, 0).points, Array(12).fill(0));
});

test('points are chronological, bounded, keyword-relative and null-preserving', () => {
  const data = series({ 5: 100, 24: 60, 25: null, 26: 0, 34: 20, 35: 80 }).reverse();
  data.push({ period: '2026-11-01', ratio: 100 });
  data.forEach(Object.freeze);
  const frozenWindow = Object.freeze({ ...window, months: Object.freeze([...window.months]) });
  const result = assessTrend(Object.freeze(data), frozenWindow);
  assert.deepEqual(Object.keys(result).sort(), ['points', 'qoq', 'reason', 'seasonMonth', 'trend', 'yoy']);
  assert.deepEqual(result.points, [75, null, 0, 50, 50, 50, 50, 50, 50, 50, 25, 100]);
  assert(result.points.every((point) => point === null || (Number.isFinite(point) && point >= 0 && point <= 100)));
  assert.deepEqual(assessTrend(data.map((row) => ({ ...row, ratio: row.ratio * 0.5 })), window), result);
  assert.equal(typeof result.reason, 'string');
});

test('invalid and conflicting input becomes unknown rather than a fabricated ratio', () => {
  const incomplete = series({ 30: -1, 31: NaN, 32: Infinity, 33: '10', 34: false, 35: null });
  incomplete.push({ period: `${window.months[35]}-02`, ratio: 40 });
  assert.deepEqual(assessTrend(incomplete, window).points.slice(-6), Array(6).fill(null));
  const full = series();
  const month = window.months.at(-1);
  assert.equal(assessTrend([...full, { period: month, ratio: 40 }], window).trend, 'steady');
  assert.equal(assessTrend([...full, { period: month, ratio: 41 }, { period: month, ratio: 40 }], window).points.at(-1), null);
  assert.equal(assessTrend(null, window).trend, 'unknown');
  assert.deepEqual(assessTrend([], window).points, Array(12).fill(null));
  assert.deepEqual(assessTrend(full, { months: Array(36) }).points, Array(12).fill(null));
});

test('seasonMonth identifies an approaching repeat without overwriting the trend', () => {
  const december = assess({ 13: 60, 25: 65 });
  assert.equal(december.trend, 'steady');
  assert.equal(december.seasonMonth, 12);
  assert.match(december.reason, /12월/);
  assert.equal(assess({ 14: 60, 26: 65 }).seasonMonth, 1);
  assert.equal(assess({ 12: 60, 24: 65 }).seasonMonth, 11);
  assert.equal(assess({ 14: 60, 25: 65 }).seasonMonth, 12); // One month of drift across a calendar year.
  assert.equal(assess({ 12: 60, 26: 65 }).seasonMonth, null);
});

test('seasonMonth rejects one-off spikes, non-upcoming peaks, and missing peak evidence', () => {
  assert.equal(assess({ 25: 100 }).seasonMonth, null);
  assert.equal(assess({ 15: 65, 27: 65 }).seasonMonth, null); // February, the fourth upcoming month.
  assert.equal(assess({ 11: 52, 23: 52 }).seasonMonth, null); // October, already past.
  assert.equal(assess({ 13: 60, 24: null, 25: 65 }).seasonMonth, null);
  assert.equal(assess({ 13: 49, 25: 49 }).seasonMonth, null);
});

test('YoY decline or a weaker repeat suppresses a seasonal signal', () => {
  const bothPeaks = { 13: 82, 25: 82 };
  const falling = assess({ ...bothPeaks, ...triplet(33, 28) });
  assert.equal(falling.trend, 'falling');
  assert.equal(falling.seasonMonth, null);
  assert.equal(assess({ 13: 82, 25: 60 }).seasonMonth, null);
  const annualDecline = assess({ ...triplet(12, 60, 82, 60), ...triplet(15, 60), ...triplet(18, 60), 25: 82 });
  assert.equal(annualDecline.trend, 'steady');
  assert.equal(annualDecline.yoy, 0);
  assert.equal(annualDecline.seasonMonth, null);
});

// node --test tests/track-average.mjs; synthetic in-memory fixtures only.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import average from '../public/track-average.js';

const { SCHEMAS, decodeUtf8, parseReport, parseMaster, aggregate, scopeFields } = average;
const date = '2026-11-23';
const tsv = (...rows) => rows.join('\r\n');
const ad = ({ day = date, customer = '101', campaign = 'cmp-1', group = 'grp-1', keyword = 'nkw-1', asset = 'nad-1', channel = 'chn-1', media = '001', device = '9', impressions = '2', click = '0', cost = '0', rank = '10', views = '0', detail = null } = {}) =>
  [day, customer, campaign, group, keyword, asset, channel, ...(detail ?? []), media, device, impressions, click, cost, rank, views].join('\t');
const kw = ({ customer = '101', group = 'grp-1', keyword = 'nkw-1', name = '합성키워드' } = {}) =>
  [customer, group, keyword, name, '320', '', '', '0', '20', '0', '2026-11-01T00:00:00Z', '', ''].join('\t');
const scope = { date, customerId: '101', campaignId: 'cmp-1', groupId: 'grp-1', device: '9', media: '001' };
const selected = (data, overrides = {}, master = null) => aggregate(data, { ...scope, ...overrides }, master);
const readAd = (...rows) => parseReport(tsv(...rows), 'AD');
const readDetail = (...rows) => parseReport(tsv(...rows), 'AD_DETAIL');

const BASE = ['Date', 'CUSTOMER ID', 'Campaign ID', 'AD Group ID', 'AD keyword ID', 'AD ID', 'Business Channel ID'];
const TAIL = ['Media code', 'PC Mobile Type', 'Impression', 'Click', 'Cost', 'Sum of AD rank', 'View count'];

test('official release AD and AD_DETAIL layouts and UTF-8 BOM/line endings', () => {
  assert.deepEqual(SCHEMAS.AD, [...BASE, ...TAIL]);
  assert.deepEqual(SCHEMAS.AD_DETAIL, [...BASE, 'Hours', 'Region code', ...TAIL]);
  assert.deepEqual(scopeFields('AD_DETAIL'), [...scopeFields('AD'), 'hour', 'region']);
  const raw = ad({ device: '기기 원문' });
  const bytes = new TextEncoder().encode('\ufeff' + raw + '\r\n\r\n' + ad({ asset: 'nad-2' }) + '\n');
  const parsed = parseReport(decodeUtf8(bytes), 'AD');
  assert.equal(parsed.rows[0].device, '기기 원문');
  assert.equal(parsed.rows.length, 2);
  assert.equal(parsed.counts.blank, 1);
  assert.equal(parseReport('\ufeff' + raw, 'AD').rows.length, 1);
  assert.throws(() => decodeUtf8(Uint8Array.of(0xff, 0xfe, 0x50, 0x00)), /UTF-8/);
  assert.throws(() => decodeUtf8(Uint8Array.of(0xe3, 0x81)), /UTF-8/);
  assert.throws(() => parseReport('\n', 'AD'), /비어 있어요/);
});

test('one explicit report kind, exact headerless column count and ordering', () => {
  const detail = ad({ detail: ['00', '09'] });
  assert.throws(() => parseReport(ad(), ''), /보고서 종류/);
  assert.throws(() => readAd(ad(), detail), /2행: AD.+14열/);
  assert.throws(() => readDetail(detail, ad()), /2행: AD_DETAIL.+16열/);
  assert.throws(() => readAd(ad() + '\t'), /14열/);
  assert.throws(() => readAd(ad().split('\t').slice(0, -1).join('\t')), /14열/);
  assert.throws(() => readAd(SCHEMAS.AD.join('\t'), ad()), /1행: 날짜.+열 이름/);
  assert.throws(() => readAd(ad().replaceAll('\t', ',')), /14열/);
  assert.throws(() => readDetail(ad({ detail: ['9', '09'] })), /Hours/);
  assert.throws(() => readDetail(ad({ detail: ['24', '09'] })), /Hours/);
  assert.throws(() => readDetail(ad({ detail: ['09', 'NA'] })), /Region code/);
});

test('impossible dates, placeholder scopes and malformed metric text are not accepted', () => {
  for (const day of ['0000-01-01', '2026-02-29', '2026-04-31', '2026-13-01', '2026-00-01', '2026-11-31', '2026-1-01', '2026-11-23T00:00:00']) {
    assert.throws(() => readAd(ad({ day })), /날짜/, day);
  }
  assert.equal(readAd(ad({ day: '2024-02-29', cost: '1.23e3' })).rows[0].date, '2024-02-29');
  for (const fields of [{ customer: '101a' }, { group: '-' }, { media: '' }, { device: '-' }, { device: ' ' }, { channel: '' }]) {
    assert.throws(() => readAd(ad(fields)), /1행:/, JSON.stringify(fields));
  }
  for (const impressions of ['-1', '1.1', 'NaN', '1e3', '2,500', ' 1', '9223372036854775808']) {
    assert.throws(() => readAd(ad({ impressions })), /Impression/, impressions);
  }
  assert.throws(() => readAd(ad({ rank: '1.5' })), /Sum of AD rank/);
  assert.throws(() => readAd(ad({ click: 'NaN' })), /Click/);
  assert.throws(() => readAd(ad({ views: '-2' })), /View count/);
  assert.throws(() => readAd(ad({ cost: '2.33' })), /Cost/);
});

test('weighted mean uses exact sums from different assets/channels; dedup does not change the answer', () => {
  const a = ad(), b = ad({ asset: 'nad-2', impressions: '8', rank: '16' }), c = ad({ channel: 'chn-2', impressions: '3', rank: '3' });
  const data = readAd(a, b, a, c, ad({ keyword: '-' }));
  const summary = selected(data);
  assert.equal(data.counts.lines, 5);
  assert.equal(data.counts.duplicate, 1);
  assert.equal(data.counts.noKeyword, 1);
  assert.equal(summary.matched, 4);
  assert.equal(summary.noKeyword, 1);
  assert.deepEqual(summary.rows, [{ keywordId: 'nkw-1', name: null, impressions: 13n, rankSum: 29n, sourceRows: 3, missingImpressions: 0, missingRank: 0, inconsistentRank: 0, averageRank: 29 / 13 }]);
  assert.throws(() => readAd(a, ad({ rank: '11' })), /2행: 1행과 집계 기준이 같은데 수치가 달라/);
  assert.throws(() => readAd(a, ad({ click: '1' })), /겹치지 않는 보고서/);
});

test('scope never conflates date, advertiser, campaign, group, device or exact media code', () => {
  const rows = [ad(),
    ad({ day: '2026-11-24', rank: '21' }), ad({ customer: '0101', rank: '22' }),
    ad({ campaign: 'cmp-2', rank: '23' }), ad({ group: 'grp-2', rank: '24' }),
    ad({ device: '09', rank: '25' }), ad({ device: 'PC ', rank: '26' }), ad({ media: '01', rank: '27' })];
  const data = readAd(...rows);
  for (const [overrides, expected] of [
    [{}, 10n], [{ date: '2026-11-24' }, 21n], [{ customerId: '0101' }, 22n], [{ campaignId: 'cmp-2' }, 23n],
    [{ groupId: 'grp-2' }, 24n], [{ device: '09' }, 25n], [{ device: 'PC ' }, 26n], [{ media: '01' }, 27n]
  ]) {
    const selection = selected(data, overrides);
    assert.equal(selection.matched, 1);
    assert.equal(selection.rows[0].rankSum, expected);
  }
  assert.equal(selected(data, { device: 'PC' }).rows.length, 0);
  assert.throws(() => selected(data, { media: '' }), /집계 범위/);
  assert.throws(() => selected(data, { hour: '00' }), /AD_DETAIL/);
});

test('detail time and region values remain exact separate scopes, including 00 and 99', () => {
  const first = ad({ detail: ['00', '09'] });
  const data = readDetail(first, ad({ detail: ['01', '09'], rank: '20' }), ad({ detail: ['01', '99'], rank: '30' }), first);
  assert.equal(data.counts.duplicate, 1);
  assert.throws(() => selected(data), /집계 범위/);
  assert.equal(selected(data, { hour: '00', region: '09' }).rows[0].averageRank, 5);
  assert.equal(selected(data, { hour: '01', region: '09' }).rows[0].averageRank, 10);
  assert.equal(selected(data, { hour: '01', region: '99' }).rows[0].averageRank, 15);
  assert.equal(selected(data, { hour: '00', region: '99' }).rows.length, 0);
});

test('missing, zero and inconsistent rank remain different; no incomplete average is shown', () => {
  const data = readAd(
    ad({ keyword: 'a' }), ad({ keyword: 'a', asset: 'nad-2', impressions: '2', rank: '-' }),
    ad({ keyword: 'b', impressions: '', rank: '8', click: '-', cost: '', views: '' }),
    ad({ keyword: 'c', impressions: '0', rank: '0' }),
    ad({ keyword: 'd', impressions: '9', rank: '0' }),
    ad({ keyword: 'e', impressions: '0', rank: '2' }),
    ad({ keyword: 'f', impressions: '1', rank: '1' })
  );
  assert.equal(data.counts.missingImpressions, 1);
  assert.equal(data.counts.missingRank, 1);
  assert.equal(data.counts.inconsistentRank, 2);
  assert.equal(data.counts.missingClick, 1);
  assert.equal(data.counts.missingCost, 1);
  assert.equal(data.counts.missingViews, 1);
  assert.deepEqual(selected(data).rows.map(r => [r.keywordId, r.impressions, r.rankSum, r.averageRank]), [
    ['a', 4n, null, null], ['b', null, 8n, null], ['c', 0n, 0n, null], ['d', 9n, null, null], ['e', 0n, null, null], ['f', 1n, 1n, 1]
  ]);
});

test('raw and aggregate counts are exact above IEEE 754 safe integer limits', () => {
  const data = readAd(ad({ impressions: '9007199254740993', rank: '27021597764222979' }), ad({ asset: 'nad-2', impressions: '1', rank: '3' }));
  const [row] = selected(data).rows;
  assert.equal(row.impressions, 9007199254740994n);
  assert.equal(row.rankSum, 27021597764222982n);
  assert.equal(row.averageRank, 3);
});

test('optional official master matches all three IDs exactly, not name/search text', () => {
  const master = parseMaster(tsv(kw({ name: '그룹1 이름' }), kw({ name: '그룹1 이름' }), kw({ group: 'grp-2', name: '그룹2 이름' }),
    kw({ customer: '102', name: '다른계정' }), kw({ keyword: 'Unmatched', name: '대소문자 다름' }), ''));
  assert.equal(master.duplicate, 1);
  const data = readAd(ad(), ad({ customer: '102' }), ad({ group: 'grp-2' }), ad({ keyword: 'unmatched' }));
  assert.equal(selected(data, {}, master).named, 1);
  assert.deepEqual(selected(data, {}, master).rows.map(r => [r.keywordId, r.name]), [['nkw-1', '그룹1 이름'], ['unmatched', null]]);
  assert.equal(selected(data, { groupId: 'grp-2' }, master).rows[0].name, '그룹2 이름');
  assert.equal(selected(data, { customerId: '102' }, master).rows[0].name, '다른계정');
  assert.equal(selected(data).rows[0].name, null);
  assert.throws(() => parseMaster(tsv(kw(), kw({ name: '충돌' }))), /2행: 1행과 같은 키워드 ID 조합에 다른 이름/);
  assert.throws(() => parseMaster(kw() + '\t'), /13열/);
  assert.throws(() => parseMaster(kw({ keyword: '-' })), /등록 키워드 ID/);
  assert.throws(() => parseMaster(''), /비어 있어요/);
});

test('import treats report dimensions and master names as data, without guessing unknown codes', () => {
  const device = '<img src=x>';
  const name = '<script>synthetic</script>';
  const data = readAd(ad({ device }));
  const result = selected(data, { device }, parseMaster(kw({ name })));
  assert.equal(data.rows[0].device, device);
  assert.equal(result.rows[0].name, name);
  assert.equal(result.rows[0].keywordId, 'nkw-1');
});

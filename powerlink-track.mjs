// 파워링크 순위 추적: 켜 두면 서버가 정해진 간격으로 내 파워링크가 몇 위인지 계속 확인 (클릭·캡처 없음)
// - 순위 확인은 powerlink-rank의 rankOnce (로그아웃 · 쿠키 없음 · 모바일 다음 목록 조건부 조회)
// - 분석기와 같은 검색 간격 제한을 함께 써서, 분석과 동시에 돌아도 네이버 검색 총량은 늘지 않음 (분석이 조금 느려짐)
// - 입찰가를 기록하면 그 키워드만 20분 동안 1분마다 확인 (집중 확인)
// - 알림: 목표 순위 도달 · 이탈, 미노출 · 다시 노출, 추적 시간 끝 (순위가 흔들려서 2번 연속 같을 때만)
// - 저장: data\powerlink\track\<id>\tracker.json (설정 · 최근 상태), p-YYYYMMDD.jsonl (확인 기록, 30일 지나면 삭제)
// - 서버를 다시 켜면 켜져 있던 추적은 알아서 이어감
// - 키워드 × 기기별 추적 및 집중 확인. 일괄 적용도 선택한 행만 (/api/pl/track/bulk)
// - 순위별 평균 입찰가: 검색광고 API estimate/average-position-bid (PC 1~10위, 모바일 1~5위, 최근 4주), 6시간마다 새로
import fs from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import WorkTitle from './public/work-title.js';
import Creative from './public/pl-creative-rules.js';
import path from 'node:path';
import { buildXlsx } from './rank-xlsx.mjs';
import { BID_DRAFT_LIMIT, optionalBidGroup, rawBidDraftRows, rawBidDraftNames, planBidDraft, bidDraftFile } from './track-bid-csv.mjs';
import { searchHeld } from './powerlink-search-guard.mjs';
import { createRawArchive, rawMultipart, readRawSave, rawScopes, rawVersion } from './powerlink-track-raw.mjs';
import { bidReport, bidKeywordRows, uniqueBidKeywords, buildBidText, buildBidXlsx, buildTextTables, existingBid, parseDay, dayStart, nextDay, ymd } from './track-report.mjs';

const MAXN = { pc: 10, mo: 5 };
const DEVN = { pc: 'PC', mo: '모바일' };
const DEVICES = Object.keys(DEVN);
const KEEP_DAYS = 30;
const FOCUS_MS = 20 * 60000, FOCUS_GAP = 60000;
const RECENT_MS = 3 * 3600000;
const INTERVALS = [1, 3, 5, 10, 15, 30, 60];
const pad = (n) => String(n).padStart(2, '0');
const dayOf = (t) => { const d = new Date(t); return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`; };
export const trackKey = (kw) => String(kw || '').replace(/\s+/g, '').toUpperCase();
const hm = (s) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '').trim()); if (!m) return null; const v = +m[1] * 60 + +m[2]; return +m[2] < 60 && v >= 0 && v <= 1440 ? v : null; };
const fmtMin = (m) => (m < 60 ? `${m}분` : m % 60 ? `${Math.floor(m / 60)}시간 ${m % 60}분` : `${m / 60}시간`);
const rankText = (r, dev) => (r == null ? '미노출' : r > MAXN[dev] ? `더보기 ${r}위` : `${r}위`);
const clock = (t) => { const d = new Date(t); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const won = v => {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const text = String(v).trim();
  if (!/^(?:₩\s*)?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?(?:\s*원)?$/.test(text)) return null;
  const n = Number(text.replace(/[,₩원\s]/g, ''));
  return n >= 0 && n <= 100000 ? Math.round(n) : null;
};
// 순위가 생략되거나 묶음 응답에 키워드가 빠진 행은 응답 순서로 배정하지 않음.
function estimatePositions(r, requested) {
  const primary = new Set(requested.map(e => trackKey(e.key) + '|' + e.position));
  const keys = new Set(requested.map(e => trackKey(e.key))), single = keys.size === 1 ? [...keys][0] : '';
  const out = new Map(), conflicts = new Set();
  for (const e of Array.isArray(r?.estimate) ? r.estimate : []) {
    const k = trackKey(e?.keyword ?? e?.key ?? single) + '|' + Number(e?.position);
    const bid = won(e?.bid);
    if (!primary.has(k) || bid == null || conflicts.has(k)) continue;
    if (out.has(k) && out.get(k) !== bid) { conflicts.add(k); out.delete(k); }
    else out.set(k, bid);
  }
  return out;
}
const POS_TTL = 6 * 3600000, POS_SCHEMA = 2;
const trustedPos = t => t.pos?.schema === POS_SCHEMA ? t.pos : null;
// 입찰가 기록 보관 개수 (bids.json), 이상할 때 알림 간격
const BIDS_MAX = 20000;
// 임시 파일만 쓰고, 교체에 실패하면 원본을 직접 덮어쓰지 않음.
function writeSafe(file, text) {
  const tmp = file + '.tmp';
  try {
    fs.writeFileSync(tmp, text);
    for (let i = 0; ; i++) {
      try { fs.renameSync(tmp, file); return; } catch (e) {
        if (i >= 2) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40);
      }
    }
  } finally {
    try { fs.rmSync(tmp, { force: true }); } catch {}
  }
}
const WARN_GAP = 3600000;

// 기존 urls는 공통값. 기기 전용 목록이 있으면 공통 목록과 섞지 않음.
function urlList(raw, label) {
  const list = (Array.isArray(raw) ? raw : String(raw || '').split(/\r?\n|\r/)).map(s => String(s).trim()).filter(Boolean);
  if (list.length > 20) throw new Error(label + '은 한 칸에 20개까지 넣을 수 있어요.');
  for (const x of list) {
    try {
      const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(x) ? x : 'https://' + x);
      if (/\s/.test(x) || !/^https?:$/.test(u.protocol) || u.username || u.password) throw new Error();
    } catch { throw new Error(label + '에 잘못된 주소가 있어요. 한 줄에 하나씩 넣어 주세요.'); }
  }
  return list;
}
const urlsFor = (t, dev) => t.deviceUrls?.[dev]?.length ? t.deviceUrls[dev] : t.urls;
const sameUrls = (a, b) => a.length === b.length && a.every((url, i) => url === b[i]);
const isCreative = t => t?.matchMode === 'creative';
const hasScopedCreative = i => !!i && Object.hasOwn(i, 'creativeByDevice');
// 기기별 저장값이 있는 행은 다른 기기나 예전 공통 ID를 대신 쓰지 않는다.
function creativeFor(i, dev) {
  if (!hasScopedCreative(i)) return i?.creative;
  const mappings = i.creativeByDevice;
  return mappings && Object.hasOwn(mappings, dev) ? mappings[dev] : undefined;
}
const verifiedIds = m => Array.isArray(m?.ids) && m.ids.length && m.ids.every(Creative.validAdId) ? m.ids : [];
// 키워드 목록에 광고그룹 ID가 없는 수동 연결은 검증한 키워드 ID가 있어야 한다.
const validCreativeMeta = (m, scoped) => scoped && m?.manual === true && m.gid === ''
  ? Creative.validKid(m.kid)
  : Creative.validGid(m?.gid) && (m.kid == null || m.kid === '' || Creative.validKid(m.kid));
const validCreativeMapping = (m, scoped) => validCreativeMeta(m, scoped) && verifiedIds(m).length > 0;
const copyCreativeMapping = (m, scoped) => ({ gid: m.gid, kid: m.kid || '', ids: [...m.ids], ...(scoped && m.manual === true ? { manual: true } : {}) });
function matchOf(i, dev) {
  const m = creativeFor(i, dev);
  return [m?.gid || '', m?.kid || '', hasScopedCreative(i) && !validCreativeMeta(m, true) ? [] : verifiedIds(m)];
}
const revisions = new WeakMap();
function creativeRevision(t) {
  if (!isCreative(t)) return 'url';
  const prior = revisions.get(t.items), group = t.creativeGroup || '', groups = t.creativeGroups, devices = t.devices;
  const manual = t.creativeManual == null ? {} : Creative.normalizeManual(t.creativeManual);
  const manualKey = Object.keys(manual).length ? JSON.stringify(manual) : '';
  if (prior?.group === group && prior.groups === groups && prior.devices === devices && prior.manualKey === manualKey) return prior.hash;
  const scoped = groups != null || t.items.some(hasScopedCreative);
  const rows = t.items.map(i => scoped ? [i.key, hasScopedCreative(i), ...DEVICES.map(dev => matchOf(i, dev))] : [i.key, ...matchOf(i)]).sort((a, b) => a[0].localeCompare(b[0]));
  // 수동 설정이 없으면 예전 공통·기기별 해시를 그대로 유지한다.
  const data = scoped ? ['device-v1', group, DEVICES.map(dev => groups?.[dev] || ''), devices, rows] : [group, rows];
  if (manualKey) data.push(['manual-v1', manual]);
  const omitted = t.items.flatMap(i => DEVICES.filter(d=>excluded(i,d)).map(d=>[i.key,d,excluded(i,d)]));
  if (omitted.length) data.push(['review-v1', omitted]);
  const hash = createHash('sha256').update(JSON.stringify(data)).digest('hex');
  revisions.set(t.items, { group, groups, devices, manualKey, hash }); return hash;
}

// 예전 on은 그대로 기본값으로 두고, 따로 바꾼 기기만 기록한다.
const rowKey = (key, dev) => key + '|' + dev;
const scopeOf = (t, key, dev) => t.rankScopes?.[rowKey(key, dev)] || '';
const pointScope = p => p[5]?.scopeId || '';
const bidScope = (b, dev) => b.scopes?.[dev] || '';
function bidScopes(t, key, devs) {
  const values = devs.map(dev => [dev, scopeOf(t, key, dev)]).filter(([, id]) => id);
  return values.length ? { scopes: Object.fromEntries(values) } : {};
}
const excluded = (it, dev) => it?.creativeExcluded?.[dev] || '';
const deviceOn = (it, dev) => !excluded(it, dev) && (typeof it.deviceOn?.[dev] === 'boolean' ? it.deviceOn[dev] : it.on !== false);
const enabledRows = (t, it) => t.devices.filter(dev => deviceOn(it, dev));
const workSize = t => t.items.reduce((n, it) => n + enabledRows(t, it).length, 0);
// 큰 목록에서도 확인 중 키워드를 매번 전체 검색하지 않음. 목록이 바뀌면 새 배열의 인덱스를 씀.
const indexes = new WeakMap();
function itemIndex(t) {
  let index = indexes.get(t.items);
  if (!index) { index = new Map(t.items.map(it => [it.key, it])); indexes.set(t.items, index); }
  return index;
}

const savedGroupFor = (t, dev) => t?.creativeGroups ? t.creativeGroups[dev] || '' : t?.creativeGroup || '';
const effectiveManual = (manual, dev) => JSON.stringify(manual[dev] || manual.shared || []);
const sameRawKeyword = (a, b) => a && b && (!a.gid || !b.gid || a.gid === b.gid) && (a.kid || b.kid ? Boolean(a.kid && a.kid === b.kid) : Boolean(a.gid && a.gid === b.gid));
function readVerifiedBid(it, prior, dev, row) {
  const previous = prior?.bid0ByDevice?.[dev], same = sameRawKeyword(creativeFor(prior, dev), row);
  let entry;
  if (Creative.validRawBid(row.rawBid)) entry = { value: row.rawBid, kind: row.rawBidKind === 'group-display' ? 'group-display' : 'raw' };
  else if (same && previous && Creative.validRawBid(previous.value)) return; // 불완전한 재업로드가 기존 검증값을 지우지 않음
  else if (row.rawBidIssue || (previous && Object.hasOwn(previous, 'value') && !same)) entry = { value: null, issue: row.rawBidIssue || 'missing' };
  else if (previous?.issue) entry = { value: null, issue: previous.issue };
  if (entry) (it.bid0ByDevice ||= {})[dev] = { ...entry, ...(previous?.before ? { before: previous.before } : {}) };
}
function keepBidHistory(it, previous, at) {
  if (!previous) return;
  for (const dev of DEVICES) {
    const old = existingBid(previous, dev);
    if (old === existingBid(it, dev)) continue;
    const entries = it.bid0ByDevice ||= {}, entry = entries[dev] || {};
    const before = [...(entry.before || [])];
    if (before.length && before.at(-1)[0] >= at) before[before.length - 1] = [Math.max(at, before.at(-1)[0]), before.at(-1)[1]];
    else before.push([at, old]);
    entries[dev] = { ...entry, before };
  }
}

// 추적 설정 검사 (화면에서 받은 값 → 저장할 값)
export function cleanTracker(b, old, now = Date.now()) {
  const urls = urlList(b.urls, '공통 URL');
  const deviceUrls = Object.fromEntries(DEVICES.map(dev => [dev, Object.hasOwn(b.deviceUrls || {}, dev) ? urlList(b.deviceUrls[dev], DEVN[dev] + ' 전용 URL') : old?.deviceUrls?.[dev] || []]));
  const devices = DEVICES.filter((d) => (Array.isArray(b.devices) ? b.devices : DEVICES).includes(d));
  if (!devices.length) throw new Error('PC나 모바일 중 하나는 골라주세요');
  const matchMode = b.matchMode ?? (isCreative(old) ? 'creative' : 'url');
  if (!['url','creative'].includes(matchMode)) throw new Error('순위 추적 기준을 다시 선택해 주세요.');
  if (matchMode === 'url') for (const dev of devices) if (!urlsFor({ urls, deviceUrls }, dev).length) throw new Error(`${dev === 'pc' ? 'PC' : '모바일'} 전용 URL이나 공통 URL을 넣어 주세요`);
  const partial = Object.hasOwn(b, 'creativeReviewSignature');
  if (partial && (matchMode !== 'creative' || b.creativeRawScopes == null || b.start !== true || typeof b.creativeReviewSignature !== 'string')) throw new Error('검수 제외는 현재 RAW를 확인한 뒤 시작할 때만 사용할 수 있어요.');
  let reviewIssues = [];
  const interval = INTERVALS.includes(+b.interval) ? +b.interval : 5;
  const tg = (v) => { if (v == null || v === '') return null; const n = Math.round(Number(v)); return n >= 1 && n <= 25 ? n : null; };
  const before = new Map((old?.items || []).map((i) => [i.key, i]));
  const seen = new Set(); let items = [];
  for (const x of Array.isArray(b.items) ? b.items : []) {
    const kw = String(typeof x === 'string' ? x : x?.kw || '').trim(), key = trackKey(kw);
    if (kw.length > 60 && !partial) throw new Error('60자가 넘는 키워드가 있어요. 줄인 뒤 다시 저장해 주세요.');
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const o = before.get(key) || {};
    const obj = x && typeof x === 'object' ? x : null;
    const rawBid = obj && 'bid0' in obj ? obj.bid0 : null, bid0 = won(rawBid);
    if (obj && 'bid0' in obj && rawBid != null && rawBid !== '' && bid0 == null) throw new Error(`${kw}: 기존 입찰가는 0~100,000원 사이로 넣어 주세요.`);
    // 기존 행의 스위치와 기기별 기준값은 편집해도 보존. URL로 바꾸면 예전 RAW 금액은 이력에만 남겨요.
    const scopedBids = o.bid0ByDevice && Object.fromEntries(Object.entries(o.bid0ByDevice).map(([d, entry]) => [d, matchMode === 'creative' ? { ...entry } : entry.before ? { before: entry.before } : {}]));
    items.push({ key, kw, on: before.has(key) ? o.on !== false : obj?.on !== false, ...(o.deviceOn ? { deviceOn: { ...o.deviceOn } } : {}), bid0: obj && 'bid0' in obj ? bid0 : o.bid0 ?? null, ...(scopedBids ? { bid0ByDevice: scopedBids } : {}),
      target: { pc: obj && 'targetPc' in obj ? tg(obj.targetPc) : o.target?.pc ?? null, mo: obj && 'targetMo' in obj ? tg(obj.targetMo) : o.target?.mo ?? null } });
  }
  const groupOnly = b.groupOnly === true;
  if (groupOnly && (matchMode!=='creative' || partial || b.start || items.length || old?.items.length || !b.creativeRawScopes)) throw new Error('새 그룹 또는 키워드 없는 그룹만 소재와 RAW를 따로 저장할 수 있어요.');
  if (!items.length && !groupOnly) throw new Error('추적할 키워드를 넣어주세요');
  let creativeGroup = '', creativeGroups, creativeManual;
  const assertCreativeSignature = v => {
    if (typeof b.creativeSignature !== 'string' || b.creativeSignature !== v.signature) throw new Error('화면에서 검증한 소재 ID 또는 입찰가와 달라요. 현재 키워드와 RAW로 다시 검증해 주세요.');
  };
  const assertUnchangedManual = stored => {
    if (Object.hasOwn(b, 'creativeManual') && JSON.stringify(Creative.normalizeManual(b.creativeManual)) !== JSON.stringify(stored)) {
      throw new Error('수동 소재 ID 설정을 바꾸려면 키워드 RAW와 함께 다시 검증해 주세요.');
    }
  };
  if (matchMode === 'creative') {
    if (groupOnly) {
      const v = Creative.resolveGroup(b.creativeRawScopes,devices,b.creativeGroups,b.creativeManual);
      if (v.issues.length) throw new Error(v.issues[0]);
      assertCreativeSignature(v);
      creativeGroups=v.groups;
      if (Object.keys(v.manual).length) creativeManual=v.manual;
    } else if (b.creativeRawScopes != null) {
      const groups = b.creativeGroups === undefined ? {} : b.creativeGroups;
      const checked = Creative.rawDevices(b.creativeRawScopes, devices);
      if (!checked.length) throw new Error('선택한 기기의 키워드 RAW를 넣어 주세요.');
      const v = Creative.resolveDevices(items, b.creativeRawScopes, checked, groups, b.creativeManual);
      const failed = v.rows.find(r => r.status !== 'ready');
      if (failed && !partial) throw new Error(`${DEVN[failed.dev]} · ${failed.kw}: ${failed.reason}`);
      assertCreativeSignature(v);
      if (partial) {
        reviewIssues = Creative.reviewExclusions(v);
        if (!reviewIssues.length) throw new Error('제외할 검수 대상이 없어요. 일반 저장으로 시작해 주세요.');
      }
      const stored = Creative.normalizeManual(isCreative(old) ? old.creativeManual : undefined);
      const reused = DEVICES.filter(dev => !checked.includes(dev));
      for (const dev of reused) {
        if (devices.includes(dev) && (!isCreative(old) || (Object.hasOwn(groups, dev) && groups[dev] !== savedGroupFor(old, dev)))) throw new Error(`${DEVN[dev]}의 키워드 RAW와 광고그룹을 확인해 주세요.`);
        if (isCreative(old) && effectiveManual(v.manual, dev) !== effectiveManual(stored, dev) && (devices.includes(dev) || old.items.some(i => validCreativeMapping(creativeFor(i, dev), hasScopedCreative(i))))) throw new Error(`${DEVN[dev]} 소재 ID가 바뀌었어요. 해당 기기의 RAW와 함께 다시 검증해 주세요.`);
      }
      if (Object.keys(v.manual).length) creativeManual = v.manual;
      creativeGroups = Object.fromEntries(DEVICES.flatMap(dev => checked.includes(dev) ? [[dev, groups[dev] || '']] : isCreative(old) && (Object.hasOwn(old.creativeGroups || {}, dev) || old.creativeGroup) ? [[dev, savedGroupFor(old, dev)]] : []));
      const mappings = reviewIssues.filter(r=>r.status==='ready'), retained = [];
      for (const [n, i] of items.entries()) {
        const saved = before.get(i.key), prior = isCreative(old) ? saved : undefined, priorScoped = hasScopedCreative(prior);
        const failedByDevice = Object.fromEntries(DEVICES.map(dev=>{
          const row = v.byDevice[dev]?.rows[n];
          const reason = row ? (partial || excluded(prior,dev)) && Creative.needsReview(row) && (row.status === 'ready' ? Creative.bidIssues[row.rawBidIssue] : row.reason) : excluded(prior,dev);
          return [dev, reason || ''];
        }));
        if (partial && devices.every(d=>failedByDevice[d])) {
          // 새 키워드는 넣지 않고, 기존 키워드는 사용자 설정과 기록을 보존한다.
          if (!saved) continue;
          i.kw = saved.kw; i.target = { ...saved.target }; i.bid0 = saved.bid0 ?? null;
        }
        if (DEVICES.some(d=>failedByDevice[d])) i.creativeExcluded = Object.fromEntries(DEVICES.filter(d=>failedByDevice[d]).map(d=>[d,failedByDevice[d]]));
        i.creativeByDevice = {};
        for (const dev of DEVICES) {
          const r = v.byDevice[dev]?.rows[n];
          if (failedByDevice[dev]) {
            // 기존 연결은 과거 기록에만 사용한다. 기기를 다시 켜려면 RAW 검증이 필요하다.
            const m = creativeFor(prior, dev);
            if (validCreativeMapping(m, priorScoped)) i.creativeByDevice[dev] = copyCreativeMapping(m, priorScoped);
            if (saved) {
              i.target[dev] = saved.target?.[dev] ?? null;
              const oldBid=existingBid(saved,dev);
              if(oldBid!==existingBid(i,dev)) {
                const entries=i.bid0ByDevice||={};
                entries[dev]={...entries[dev],value:oldBid,kind:'retained-common'};
              }
            }
            continue;
          }
          const m = r || creativeFor(prior, dev);
          if (r ? r.key !== i.key || r.status !== 'ready' || !validCreativeMapping(r, true) : !validCreativeMapping(m, priorScoped)) {
            if (devices.includes(dev)) throw new Error(`${DEVN[dev]} · ${i.kw}: 검증한 소재 ID가 없어요. 해당 기기의 RAW를 다시 확인해 주세요.`);
            continue;
          }
          i.creativeByDevice[dev] = copyCreativeMapping(m, r ? true : priorScoped);
          if (r) {
            if(i.bid0ByDevice?.[dev]?.kind==='retained-common') {
              const {before: history}=i.bid0ByDevice[dev];
              if(history)i.bid0ByDevice[dev]={before:history};else delete i.bid0ByDevice[dev];
            }
            readVerifiedBid(i, prior, dev, r);
          }
          if (devices.includes(dev)) mappings.push({ key: i.key, ...m });
        }
        retained.push(i);
      }
      Creative.verifyMappings(mappings);
      items = retained;
    } else if (b.creativeRaw != null) {
      assertUnchangedManual({}); // 예전 공통 RAW 경로에서는 수동 소재 ID를 검증하지 않는다.
      creativeGroup = typeof b.creativeGroup === 'string' ? b.creativeGroup : '';
      const v = Creative.resolve(items, b.creativeRaw, creativeGroup);
      const failed = v.rows.find(r => r.status !== 'ready');
      if (failed) throw new Error(`${failed.kw}: ${failed.reason}`);
      assertCreativeSignature(v);
      for (const [n, r] of v.rows.entries()) {
        const i = items[n]; i.creative = copyCreativeMapping(r);
        for (const dev of devices) readVerifiedBid(i, before.get(i.key), dev, r);
      }
    } else {
      const stored = Creative.normalizeManual(isCreative(old) ? old.creativeManual : undefined);
      assertUnchangedManual(stored);
      if (!isCreative(old)) throw new Error('소재 ID 추적은 키워드와 소재 RAW를 넣고 먼저 검증해 주세요.');
      if (Object.keys(stored).length) creativeManual = stored;
      creativeGroup = old.creativeGroup || '';
      if (old.creativeGroups != null) creativeGroups = { ...old.creativeGroups };
      for (const i of items) {
        const o = before.get(i.key);
        if (hasScopedCreative(o)) {
          // 새 RAW 없이 기기를 잠깐 빼는 편집은 저장된 연결을 보존한다.
          i.creativeByDevice = { ...o.creativeByDevice };
          if (o.creativeExcluded) i.creativeExcluded = { ...o.creativeExcluded };
          for (const dev of devices) {
            if (excluded(o, dev)) continue;
            const m = creativeFor(o, dev);
            if (!validCreativeMapping(m, true)) throw new Error(`${DEVN[dev]} · ${i.kw}: 검증한 소재 ID가 없어요. 해당 기기의 RAW를 함께 검증해 주세요.`);
            i.creativeByDevice[dev] = copyCreativeMapping(m, true);
          }
        } else {
          if (!validCreativeMapping(o?.creative)) throw new Error(`${i.kw}: 검증한 소재 ID가 없어요. 키워드와 소재 RAW를 함께 검증해 주세요.`);
          i.creative = copyCreativeMapping(o.creative);
        }
      }
    }
  }
  if (partial) {
    const active = items.flatMap(i=>devices.filter(d=>deviceOn(i,d)).map(d=>[i.key,d]));
    if (!active.length) throw new Error('검수 대상과 꺼진 행을 빼면 시작할 수 있는 행이 없어요.');
    if (b.creativeReviewSignature !== Creative.reviewSignature(reviewIssues, active)) throw new Error('확인한 제외 또는 시작 범위가 바뀌었어요. 설정을 다시 열고 검증해 주세요.');
  }
  for (const i of items) keepBidHistory(i, before.get(i.key), now);
  const s = b.sched || {};
  const mode = ['always', 'hours', 'for'].includes(s.mode) ? s.mode : 'always';
  const sched = { mode, from: hm(s.from) != null ? String(s.from).trim() : '09:00', to: hm(s.to) != null ? String(s.to).trim() : '24:00',
    minutes: Math.min(1440, Math.max(10, Math.round(Number(s.minutes) || 60))) };
  if (mode === 'hours' && hm(sched.from) === hm(sched.to)) throw new Error('추적 시작 시각과 끝 시각이 같아요');
  const name = WorkTitle.clean(b.name) || old?.name || WorkTitle.dateTitle();
  const bidGroupId = Object.hasOwn(b,'bidGroupId') ? optionalBidGroup(b.bidGroupId) : old?.bidGroupId || '';
  return { name, urls, deviceUrls, devices, interval, items, sched, notify: b.notify !== false, matchMode, creativeGroup, bidGroupId, ...(creativeGroups ? { creativeGroups } : {}), ...(creativeManual ? { creativeManual } : {}) };
}

// 추가만: 현재 목록을 기준으로 중복·상한 검사. 기존 키워드 객체와 순서를 유지.
function addedKeywords(t, text) {
  if (typeof text !== 'string') throw new Error('추가할 키워드를 넣어 주세요');
  const seen = new Set(t.items.map(i => i.key)), items = [];
  let skipped = 0;
  for (const raw of text.split(/[\r\n,]+/)) {
    const kw = raw.replace(/\s+/g, ''), key = trackKey(kw);
    if (!key) continue;
    if (kw.length > 60) throw new Error('키워드는 하나에 60자까지 넣을 수 있어요');
    if (seen.has(key)) { skipped++; continue; }
    seen.add(key);
    items.push({ key, kw, on: true, bid0: null, target: { pc: null, mo: null } });
  }
  if (!items.length && !skipped) throw new Error('추가할 키워드를 넣어 주세요');
  return { items, skipped };
}

// 목표 상태 판정: 순위가 검색마다 흔들리므로 같은 상태가 2번 연속일 때만 바뀐 것으로 봄
// 반환: 새로 확정된 상태 변화 { from, to } 또는 null. 첫 확인은 기준만 잡고 알림 없음
export function judge(L, r, target) {
  const s = r == null ? 'gone' : target && r <= target ? 'hit' : 'show';
  if (L.cand === s) L.candN = (L.candN || 0) + 1; else { L.cand = s; L.candN = 1; }
  if (L.state == null) { L.state = s; return null; }
  if (s !== L.state && L.candN >= 2) { const from = L.state; L.state = s; return { from, to: s }; }
  return null;
}

export function createTracker({ root, rankOnce, limiter, adRequest, hasAd }) {
  const DIR = path.join(root, 'track');
  fs.mkdirSync(DIR, { recursive: true });
  const okId = (id) => /^tr\d{8,}[a-z0-9]*$/.test(String(id || ''));
  const dirOf = (id) => path.join(DIR, id);
  const raw = createRawArchive(dirOf, writeSafe);
  const T = new Map(); // id → 추적
  const recent = new Map(); // id → Map('key|dev' → [[t, r]]) 최근 3시간 (표의 작은 그래프용)

  // ---------------------------------------------------------------- 저장
  const timers = new Map();
  const edits = new WeakMap(); // 저장 시각이 같은 변경도 각각 구분
  const touch = (t) => edits.set(t, (edits.get(t) || 0) + 1);
  // 저장: tracker.json(설정 · 최근 상태)과 bids.json(입찰가 기록)을 나눠 씀. 연달아 저장 요청이 와도 30초 안에 한 번은 씀
  function save(t, now = false) {
    touch(t);
    t.updatedAt = Date.now();
    const w = () => {
      timers.delete(t.id);
      if (!T.has(t.id)) return;
      try {
        fs.mkdirSync(dirOf(t.id), { recursive: true });
        if (t._bidsDirty) {
          const fb = path.join(dirOf(t.id), 'bids.json');
          writeSafe(fb, JSON.stringify(t.bids || []));
          t._bidsDirty = false;
        }
        const { bids, _bidsDirty, saveErr, ...rest } = t;
        const f = path.join(dirOf(t.id), 'tracker.json');
        writeSafe(f, JSON.stringify(rest));
        t.saveErr = '';
      } catch (e) { t.saveErr = e.message; console.error('[순위 추적] 저장 실패: ' + e.message); }
    };
    const p = timers.get(t.id);
    if (p) clearTimeout(p.h);
    if (now || (p && Date.now() - p.since > 30000)) { w(); return; }
    timers.set(t.id, { h: setTimeout(w, 3000), since: p ? p.since : Date.now() });
  }
  process.once('exit', () => { for (const id of [...timers.keys()]) { const t = T.get(id); if (t) save(t, true); } });

  function storeBids(t, next) {
    try {
      fs.mkdirSync(dirOf(t.id), { recursive: true });
      writeSafe(path.join(dirOf(t.id), 'bids.json'), JSON.stringify(next));
    } catch (e) { throw Object.assign(new Error('입찰가 기록을 저장하지 못했어요: ' + e.message), { status: 500 }); }
    t.bids = next; t._bidsDirty = false;
  }

  function readPoints(id, from, to, want) {
    const out = [];
    let files = [];
    try { files = fs.readdirSync(dirOf(id)).filter((f) => /^p-\d{8}\.jsonl$/.test(f)).sort(); } catch { return out; }
    const a = dayOf(from), z = dayOf(to);
    for (const f of files) {
      const d = f.slice(2, 10);
      if (d < a || d > z) continue;
      let txt = '';
      try { txt = fs.readFileSync(path.join(dirOf(id), f), 'utf8'); } catch { continue; }
      for (const line of txt.split('\n')) {
        if (!line) continue;
        let p; try { p = JSON.parse(line); } catch { continue; }
        // 일부 줄이 깨져도 정상 이력은 내보냄. 광고 0개(예전 기록)는 미노출로 보지 않음.
        if (!Array.isArray(p) || p.length < 5 || !Number.isFinite(p[0]) || p[0] < from || p[0] > to
          || typeof p[1] !== 'string' || !p[1] || !DEVICES.includes(p[2])
          || (p[3] !== null && (!Number.isSafeInteger(p[3]) || p[3] < 1)) || !Number.isSafeInteger(p[4]) || p[4] < 1) continue;
        if (want && !want(p)) continue;
        out.push(p);
      }
    }
    return out;
  }
  function prune() {
    const cut = dayOf(Date.now() - KEEP_DAYS * 86400000);
    for (const id of T.keys()) {
      try { for (const f of fs.readdirSync(dirOf(id))) if (/^p-\d{8}\.jsonl$/.test(f) && f.slice(2, 10) < cut) fs.rmSync(path.join(dirOf(id), f), { force: true }); } catch {}
    }
  }

  // 불러오기 (서버 켤 때)
  for (const d of fs.readdirSync(DIR)) {
    if (d.startsWith('.deleted-') && okId(d.slice('.deleted-'.length))) {
      try { fs.rmSync(path.join(DIR, d), { recursive: true, force: true }); } catch {} // 앞선 삭제의 폴더 정리 재시도
      continue;
    }
    if (!okId(d)) continue;
    try {
      const t = JSON.parse(fs.readFileSync(path.join(dirOf(d), 'tracker.json'), 'utf8'));
      // 입찰가 기록은 bids.json (예전 추적은 tracker.json 안에 있음 → 다음 저장 때 옮김)
      try { t.bids = JSON.parse(fs.readFileSync(path.join(dirOf(d), 'bids.json'), 'utf8')); } catch { t.bids = t.bids || []; if (t.bids.length) t._bidsDirty = true; }
      t.inRound = false; t.cur = ''; t.nextAt = 0;
      const now0 = Date.now(), activeFocus = {};
      for (const it of t.items) for (const dev of enabledRows(t, it)) {
        const k = rowKey(it.key, dev), old = Object.hasOwn(t.focus || {}, it.key) ? t.focus[it.key] : null;
        const f = t.deviceFocus?.[k] || (old && (!old.dev || old.dev === 'both' || old.dev === dev) ? old : null);
        if (f?.until > now0) activeFocus[k] = { until: f.until, next: 0, ...(f.once ? { once: true } : {}) };
      }
      t.deviceFocus = activeFocus; delete t.focus;
      T.set(t.id, t);
      const m = new Map(), now = Date.now();
      for (const p of readPoints(t.id, now - RECENT_MS, now)) {
        if (!itemIndex(t).has(p[1]) || !t.devices.includes(p[2]) || pointScope(p) !== scopeOf(t, p[1], p[2])) continue;
        const k = rowKey(p[1], p[2]); if (!m.has(k)) m.set(k, []); m.get(k).push([p[0], p[3]]);
      }
      recent.set(t.id, m);
    } catch (e) { console.error('[순위 추적] 불러오기 실패 ' + d + ': ' + e.message); }
  }
  prune();
  setInterval(prune, 6 * 3600000).unref?.();

  // ---------------------------------------------------------------- 알림 이벤트
  function addEvent(t, ev) {
    const e = { at: Date.now(), ...ev };
    t.events = [...(t.events || []), e].slice(-100);
    return e;
  }
  function eventOf(t, it, dev, ch, r) {
    const tg = it.target?.[dev], where = `${it.kw} · ${DEVN[dev]}`;
    if (ch.to === 'hit') return addEvent(t, { type: 'hit', key: it.key, kw: it.kw, dev, r, text: `${where}: 목표 ${tg}위 도달 (지금 ${rankText(r, dev)})` });
    if (ch.to === 'gone') return addEvent(t, { type: 'gone', key: it.key, kw: it.kw, dev, r, text: `${where}: 광고가 안 보여요 (미노출)` });
    if (ch.from === 'hit') return addEvent(t, { type: 'lost', key: it.key, kw: it.kw, dev, r, text: `${where}: 목표 ${tg}위 밖으로 밀렸어요 (지금 ${rankText(r, dev)})` });
    if (ch.from === 'gone') return addEvent(t, { type: 'back', key: it.key, kw: it.kw, dev, r, text: `${where}: 다시 노출돼요 (${rankText(r, dev)})` });
    return null;
  }

  // ---------------------------------------------------------------- 확인
  const alive = (t) => t.on && T.get(t.id) === t;
  // 진행 중인 조회도 해당 행을 끄면 무효. 다른 기기의 조회/집중 확인은 계속한다.
  const checking = new WeakMap(), pendingRounds = new WeakMap();
  const paused = () => { const s = limiter?.(); return s?.mode === 'review' || s?.mode === 'wait' || s?.pauseUntil > Date.now(); };
  function eligible(t) {
    if (!alive(t)) return false;
    const now = Date.now();
    if (t.endAt && now >= t.endAt) { stop(t, 'time'); return false; }
    const note = waitNote(t, now);
    t.waiting = !!note;
    if (note) t.note = note;
    else if (t.note?.startsWith('추적 시간')) t.note = '';
    return !note;
  }
  const cancelRow = (t, key, dev) => { if (checking.get(t)?.row === rowKey(key, dev)) checking.delete(t); };
  function setDevice(t, it, dev, on) {
    if (excluded(it, dev) || deviceOn(it, dev) === on) return false;
    const overrides = { ...it.deviceOn };
    if (on === (it.on !== false)) delete overrides[dev]; else overrides[dev] = on;
    if (Object.keys(overrides).length) it.deviceOn = overrides; else delete it.deviceOn;
    const k = rowKey(it.key, dev), L = t.last?.[k];
    if (L) { L.cand = null; L.candN = 0; }
    if (!on) { if (t.deviceFocus) delete t.deviceFocus[k]; cancelRow(t, it.key, dev); }
    return true;
  }
  function startFocus(t, pairs, now, once = false) {
    const active = t.on ? pairs.filter(({ it, dev }) => t.devices.includes(dev) && deviceOn(it, dev)) : [];
    if (!active.length) return false;
    t.deviceFocus ||= {};
    for (const { it, dev } of active) {
      const k = rowKey(it.key, dev), f = t.deviceFocus[k];
      if (once && f && !f.once && f.until > now) f.next = 0;
      else t.deviceFocus[k] = { until: now + FOCUS_MS, next: 0, ...(once ? { once: true } : {}) };
    }
    return true;
  }
  // 계속 이상할 때 한 번만 알림 (1시간에 한 번)
  function warnOnce(t, text) {
    if (t.warnAt && Date.now() - t.warnAt < WARN_GAP) return;
    t.warnAt = Date.now();
    addEvent(t, { type: 'warn', text: `${t.name}: ${text}` });
  }
  async function check(t, key, dev, observation) {
    const it = itemIndex(t).get(key);
    if (!eligible(t) || !it || !t.devices.includes(dev) || !deviceOn(it, dev)) return;
    if (paused()) return false;
    const creative = isCreative(t), match = creative ? matchOf(it, dev) : null, ids = match?.[2] || [];
    const urls = urlsFor(t, dev), k = rowKey(key, dev), token = { row: k, dev };
    const checkStartedAt = Date.now(), scopeId = scopeOf(t, key, dev);
    checking.set(t, token);
    const stillSame = creative ? JSON.stringify(match) : '';
    const currentItem = () => {
      if (checking.get(t) !== token || !eligible(t) || !t.devices.includes(dev) || scopeOf(t, key, dev) !== scopeId || isCreative(t) !== creative || (!creative && !sameUrls(urls, urlsFor(t, dev)))) return null;
      const now = itemIndex(t).get(key);
      return now && deviceOn(now, dev) && (!creative || JSON.stringify(matchOf(now, dev)) === stillSame) ? now : null;
    };
    let res, current;
    try {
      res = creative && !ids.length ? { rank:null,coverage:'ambiguous',reason:'검증된 소재 ID가 없어요. 추적 설정에서 RAW를 다시 확인해 주세요.' }
        : await rankOnce(it.kw, urls, dev, () => !currentItem(), creative ? {creativeIds:ids} : undefined);
      if (creative && (res.rank != null || res.coverage === 'found') && (!Number.isSafeInteger(res.rank) || res.rank<1 || res.coverage!=='found' || !ids.includes(res.adId))) {
        res = { rank:null,coverage:'ambiguous',reason:'공개 목록에서 검증된 소재 ID와 순위를 함께 확인하지 못했어요.' };
      }
      current = currentItem();
    } catch (e) {
      if (searchHeld(e)) return false; // 조회 실패·미노출로 기록하지 않고 이 행에서 대기
      if (e.message === 'STOP' || !currentItem()) return; // 이 행만 취소
      const old = (t.last ||= {})[k] ||= {};
      old.failedAt = Date.now(); old.failure = String(e.message || '').slice(0, 120);
      old.cand = null; old.candN = 0;
      t.note = '확인 실패: ' + String(e.message).slice(0, 120); t.errAt = Date.now();
      t.failRun = (t.failRun || 0) + 1;
      if (t.failRun >= 3) warnOnce(t, '순위 확인이 계속 실패해요 (' + String(e.message).slice(0, 80) + ')');
      save(t);
      return;
    } finally { if (checking.get(t) === token) checking.delete(t); }
    if (!current) return;
    const now = Date.now();
    t.last = t.last || {};
    const L = (t.last[k] = t.last[k] || {});
    t.failRun = 0;
    L.failedAt = 0; delete L.failure;
    if (res.coverage === 'ambiguous') {
      L.ambiguousAt = now; L.ambiguousReason = res.reason || ''; L.blankAt = 0; L.partialAt = 0;
      L.cand = null; L.candN = 0; t.blankRun = 0;
      save(t); return;
    }
    L.ambiguousAt = 0; delete L.ambiguousReason;
    // 광고가 하나도 안 읽히면 네이버 화면 문제일 수 있어 순위로 기록하지 않음 (가짜 '미노출' 알림 방지)
    if (res.coverage==='partial' && res.total>0) {
      t.blankRun=0; L.blankAt=0;
      L.partialAt=now; L.partialCount=res.total; L.listed=res.listed??null; L.partialReason=res.reason||'';
      L.cand=null; L.candN=0; // 확인이 끊긴 관측을 연속 미노출로 세지 않음
      save(t);
      return;
    }
    if (!res.total) {
      L.blankAt = now; L.partialAt=0; L.cand=null; L.candN=0;
      t.blankRun = (t.blankRun || 0) + 1;
      t.note = '광고가 하나도 안 읽힌 확인은 순위로 기록하지 않았어요 (이 키워드에 광고가 없거나 네이버 화면 문제일 수 있어요)';
      if (t.blankRun >= 6) warnOnce(t, '광고가 계속 하나도 안 읽혀요. 네이버 화면이 바뀌었거나 막혔을 수 있어요 (그동안 순위는 기록하지 않아요)');
      save(t);
      return;
    }
    t.blankRun = 0; L.blankAt = 0; L.partialAt=0;
    const creativeId = creative && res.coverage === 'found' ? res.adId : '';
    const provenance = { ...observation, checkStartedAt, ...(scopeId ? { scopeId } : {}),
      ...(creative ? { matchMode: 'creative', ...(creativeId ? { adId: creativeId } : {}) } : {}) };
    try {
      fs.mkdirSync(dirOf(t.id), { recursive: true });
      fs.appendFileSync(path.join(dirOf(t.id), `p-${dayOf(now)}.jsonl`), JSON.stringify([now, it.key, dev, res.rank, res.total, provenance]) + '\n');
    } catch (e) {
      L.failedAt = now; L.failure = '기록 저장 실패: ' + String(e.message).slice(0, 100); L.cand = null; L.candN = 0;
      t.note = L.failure;
      save(t); return;
    }
    L.coverage=res.coverage || null;
    if (L.at) { L.prev = L.r; L.prevAt = L.at; }
    L.r = res.rank; L.at = now; L.total = res.total; L.n = (L.n || 0) + 1;
    if (res.display) L.display = res.display;
    if (creative) L.creativeId = creativeId;
    const ch = judge(L, res.rank, current.target?.[dev]);
    if (ch) eventOf(t, current, dev, ch, res.rank);
    const m = recent.get(t.id) || new Map(); recent.set(t.id, m);
    const arr = m.get(k) || []; arr.push([now, res.rank]);
    while (arr.length && arr[0][0] < now - RECENT_MS) arr.shift();
    m.set(k, arr);
    t.checks = (t.checks || 0) + 1;
    t.note = '';
    save(t);
  }

  function waitNote(t, now) {
    if (t.sched?.mode !== 'hours') return '';
    const a = hm(t.sched.from) ?? 540, b = hm(t.sched.to) ?? 1440;
    const d = new Date(now), m = d.getHours() * 60 + d.getMinutes();
    const inside = a <= b ? m >= a && m < b : m >= a || m < b;
    return inside ? '' : `추적 시간(${t.sched.from}~${t.sched.to})이 아니라 ${t.sched.from}까지 쉬는 중`;
  }
  function removeTracker(t) {
    // 먼저 저장 폴더를 같은 디스크 안에서 옮김. 실패하면 실행 상태와 기록을 유지.
    const source = dirOf(t.id), gone = path.join(DIR, '.deleted-' + t.id);
    try { fs.renameSync(source, gone); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    checking.delete(t); t.on = false; T.delete(t.id); recent.delete(t.id); clearTimeout(timers.get(t.id)?.h); timers.delete(t.id);
    try { fs.rmSync(gone, { recursive: true, force: true }); }
    catch (e) { console.error('[순위 추적] 삭제 폴더 정리 실패: ' + e.message); }
  }
  function start(t) {
    if (!t.items.length) throw new Error(groupOnly(t)?'저장한 그룹은 [그룹으로 빠른 추적]에서 키워드를 넣어 시작해 주세요.':'[키워드 추가]에서 추적할 키워드를 먼저 넣어 주세요.');
    pendingRounds.delete(t);
    t.on = true; t.startedAt = Date.now(); t.stoppedAt = null; t.endReason = ''; t.note = ''; t.nextAt = 0;
    t.endAt = t.sched?.mode === 'for' ? t.startedAt + t.sched.minutes * 60000 : null;
    for (const L of Object.values(t.last || {})) { L.cand = null; L.candN = 0; }
    save(t, true);
  }
  function stop(t, reason = 'user') {
    checking.delete(t); pendingRounds.delete(t);
    t.on = false; t.stoppedAt = Date.now(); t.endReason = reason; t.inRound = false; t.cur = ''; t.endAt = null; t.deviceFocus = {};
    if (reason === 'time') addEvent(t, { type: 'end', text: `'${t.name}' 추적 시간(${fmtMin(t.sched.minutes)})이 끝나서 멈췄어요` });
    save(t, true);
  }

  // 1~2초마다: 켜진 추적 중 차례가 된 것을 확인 (한 번에 하나씩, 검색 간격은 분석기와 함께 씀)
  let busy = false;
  // 집중 확인(입찰가 기록 뒤 20분 동안 1분마다): 다른 추적의 한 바퀴를 기다리지 않게, 키워드 하나 확인할 때마다 먼저 처리
  async function focusDue() {
    for (const t of T.values()) {
      if (paused()) return;
      if (!eligible(t) || !t.deviceFocus) continue;
      for (const [k, f] of Object.entries(t.deviceFocus)) {
        if (paused() || !eligible(t)) break;
        if (t.deviceFocus[k] !== f) continue;
        const bar = k.lastIndexOf('|'), dev = k.slice(bar + 1), it = itemIndex(t).get(k.slice(0, bar));
        if (!it || !t.devices.includes(dev) || !deviceOn(it, dev)) continue;
        const now = Date.now();
        if (f.until <= now) { delete t.deviceFocus[k]; save(t); continue; }
        if ((f.next || 0) > now) continue;
        const cur0 = t.cur;
        t.cur = it.kw;
        const done = await check(t, it.key, dev, { kind: f.once ? 'once' : 'focus' });
        if (alive(t)) t.cur = cur0 || '';
        if (done === false) return; // 제한을 기다리는 동안 집중 확인을 소비하지 않음
        if (t.deviceFocus[k] !== f) continue;
        if (f.once) { delete t.deviceFocus[k]; save(t); } else f.next = now + FOCUS_GAP;
      }
    }
  }
  async function tick() {
    if (busy) return;
    busy = true;
    try {
      // 보호로 멈췄어도 추적 시간은 원래대로 적용.
      for (const t of T.values()) eligible(t);
      if (paused()) return;
      await focusDue();
      for (const t of T.values()) {
        if (paused()) break;
        if (!eligible(t)) continue;
        let round = pendingRounds.get(t);
        if (!round) {
          if (Date.now() < (t.nextAt || 0)) continue;
          const rows = t.items.flatMap(it => enabledRows(t, it).map(dev => [it.key, dev]));
          if (!rows.length) continue;
          const start = Date.now(); round = { rows, next: 0, elapsed: 0 };
          pendingRounds.set(t, round); t.roundAt = start; t.nextAt = start + t.interval * 60000;
          // 완료한 바퀴 수와 별도: 시작 번호는 취소·재시작에서도 재사용하지 않음.
          t.roundSerial = Math.max(t.roundSerial || 0, t.rounds || 0) + 1;
          save(t, true);
          if (!t.saveErr) round.observation = { kind: 'round', number: t.roundSerial, start };
        }
        const runAt = Date.now(); t.inRound = true;
        try {
          while (round.next < round.rows.length && pendingRounds.get(t) === round && eligible(t) && !paused()) {
            // 같은 키워드의 PC·모바일 순서를 유지하면서, 집중 확인은 키워드 사이에 먼저 처리.
            const [key, dev] = round.rows[round.next];
            if (round.next === 0 || round.rows[round.next - 1][0] !== key) await focusDue();
            if (pendingRounds.get(t) !== round || !eligible(t) || paused()) break;
            const it = itemIndex(t).get(key);
            if (it && t.devices.includes(dev) && deviceOn(it, dev)) {
              t.cur = it.kw;
              if (await check(t, key, dev, round.observation) === false) break;
            }
            round.next++;
          }
        } finally {
          t.inRound = false; t.cur = '';
          round.elapsed += Date.now() - runAt;
          if (pendingRounds.get(t) === round && round.next === round.rows.length) {
            pendingRounds.delete(t);
            if (alive(t)) {
              t.roundMs = round.elapsed; t.rounds = (t.rounds || 0) + 1;
              if (Date.now() > t.nextAt) t.nextAt = Date.now();
            }
          }
          if (alive(t)) save(t);
        }
      }
    } catch (e) {
      if (e.message !== 'STOP') console.error('[순위 추적] ' + e.message);
    } finally { busy = false; }
  }
  setInterval(tick, 1500).unref?.();

  // ---------------------------------------------------------------- 순위별 평균 입찰가 (검색광고 API, 읽기 전용 예상치)
  const fetching = new Set();
  async function fetchPos(t, force = false) {
    if (!t.items.length || fetching.has(t.id) || !T.has(t.id)) return;
    t.posTry = Date.now();
    const previous = trustedPos(t);
    if (!adRequest || !hasAd?.()) { t.pos = { ...previous, err: '검색광고 API 키가 없어 순위별 평균 입찰가를 못 받아요 (설정 › 네이버 API)' }; return; }
    fetching.add(t.id);
    try {
      const data = { ...(previous?.data || {}) };
      const stale = force || !previous?.at || Date.now() - previous.at > POS_TTL;
      const reqKey = (it) => it.kw.replace(/\s+/g, '');
      for (const dev of t.devices) {
        const N = MAXN[dev], api = dev === 'pc' ? 'PC' : 'MOBILE', per = Math.max(1, Math.floor(100 / N));
        const need = t.items.filter(it => !excluded(it,dev) && (stale || !Array.isArray(data[it.key]?.[dev]) || data[it.key]?.[dev + 'Err']));
        const put = (it, got) => {
          const d = (data[it.key] = { ...(data[it.key] || {}) });
          d[dev] = Array.from({ length: N }, (_, p) => got.get(it.key + '|' + (p + 1)) ?? null);
          if (d[dev].includes(null)) d[dev + 'Err'] = '응답에서 확인하지 못한 순위의 평균 입찰가는 비워뒀어요.';
          else delete d[dev + 'Err'];
        };
        const read = async chunk => {
          const items = chunk.flatMap(it => Array.from({ length: N }, (_, p) => ({ key: reqKey(it), position: p + 1 })));
          return estimatePositions(await adRequest('POST', '/estimate/average-position-bid/keyword', { body: { device: api, items } }), items);
        };
        for (let x = 0; x < need.length; x += per) {
          const chunk = need.slice(x, x + per);
          try {
            const got = await read(chunk);
            for (const it of chunk) put(it, got);
          } catch {
            for (const it of chunk) { // 묶음이 실패하면 같은 검증 기준으로 키워드 하나씩 읽음
              try { put(it, await read([it])); }
              catch (e2) { const d = (data[it.key] = { ...(data[it.key] || {}) }); d[dev + 'Err'] = String(e2.message).slice(0, 120); }
            }
          }
          await sleep(120);
        }
      }
      t.pos = { schema: POS_SCHEMA, at: Date.now(), data, err: '' };
      save(t);
    } catch (e) { t.pos = { ...previous, err: String(e.message).slice(0, 160) }; }
    finally { fetching.delete(t.id); }
  }
  // 화면이 읽을 때: 오래됐거나 없는 추적, 일부 키워드만 실패한 추적도 (10분 뒤 실패한 키워드만 다시 받음)
  function kickPos() {
    const now = Date.now();
    for (const t of T.values()) {
      if (now - (t.posTry || 0) <= 10 * 60000) continue;
      const pos = trustedPos(t);
      const old = !pos?.at || now - pos.at > POS_TTL || t.items.some(i => t.devices.some(d => !excluded(i,d) && (!Array.isArray(pos.data?.[i.key]?.[d]) || pos.data[i.key]?.[d + 'Err'])));
      if (old) fetchPos(t).catch(() => {});
    }
  }

  // ---------------------------------------------------------------- 화면에 보낼 모양
  // 화면에는 최근 200건 + 키워드·기기마다 마지막 기록 (오래된 마지막 기록도 표에 보이게)
  function bidsForView(t) {
    const all = t.bids || [], tail = all.slice(-200), keep = new Set(tail), last = new Map();
    for (const b of all) last.set(b.key + '|' + b.dev, b);
    return [...[...last.values()].filter((b) => !keep.has(b)), ...tail].sort((a, b) => a.at - b.at);
  }
  function view(t, withSpark = true, now = Date.now()) {
    const m = recent.get(t.id), creative = isCreative(t), pos = trustedPos(t);
    const rows = [];
    for (const it of t.items) for (const dev of t.devices) {
      const k = rowKey(it.key, dev), last = t.last?.[k] || {}, on = deviceOn(it, dev);
      const ids = creative ? matchOf(it, dev)[2] : [], creativeId = ids.includes(last.creativeId) ? last.creativeId : '';
      // 저장 파일에 연결이 없거나 맞지 않으면 과거 노출을 현재 결과로 보여주지 않는다.
      const L = creative && hasScopedCreative(it) && (!ids.length || (last.r != null && !creativeId)) ? {} : last;
      const base = it.bid0ByDevice?.[dev];
      const reviewExcluded = excluded(it,dev);
      rows.push({ key: it.key, kw: it.kw, dev, on, ...(reviewExcluded ? { reviewExcluded } : {}), bid0: existingBid(it, dev), ...(base?.kind ? { bid0Kind: base.kind } : {}), ...(base?.issue ? { bid0Issue: base.issue } : {}), target: it.target?.[dev] ?? null,
        pos: reviewExcluded ? null : pos?.data?.[it.key]?.[dev] || null, posErr: reviewExcluded ? '' : pos?.data?.[it.key]?.[dev + 'Err'] || '', r: L.r ?? null, at: L.at || null, prev: L.prev, prevAt: L.prevAt || null,
        total: L.total ?? null, n: L.n || 0, state: L.state || null, scopeId: scopeOf(t, it.key, dev), ...(creative ? { creativeId, creativeCount: ids.length } : {}),
        partial: L.partialAt>L.at || (!!L.partialAt&&!L.at) ? {at:L.partialAt,checked:L.partialCount,listed:L.listed,reason:L.partialReason} : null,
        failure: L.failedAt ? { at: L.failedAt, reason: L.failure || '' } : null,
        ambiguous: last.ambiguousAt ? { at: last.ambiguousAt, reason: last.ambiguousReason || '' } : null,
        legacyMiss: !!(on && dev==='mo' && L.at && L.r==null && !L.coverage), blank: !!(L.blankAt && L.blankAt > (L.at || 0)), focus: !!(t.on && on && !t.deviceFocus?.[k]?.once && t.deviceFocus?.[k]?.until > now),
        sp: withSpark ? (m?.get(k) || []) : undefined });
    }
    return { id: t.id, name: t.name, urls: t.urls, deviceUrls: t.deviceUrls || { pc: [], mo: [] }, devices: t.devices, interval: t.interval, sched: t.sched, notify: t.notify !== false,
      items: t.items, bidGroupId: t.bidGroupId || '', ...(groupOnly(t)?{groupOnly:true}:{}), matchMode: creative ? 'creative' : 'url', creativeGroup: t.creativeGroup || '', ...(t.creativeGroups ? { creativeGroups: t.creativeGroups } : {}),
      ...(creative && t.creativeManual ? { creativeManual: t.creativeManual } : {}), ...(creative && isCreative(T.get(t.quickFrom)) && rawVersion(T.get(t.quickFrom)) ? {quickFrom:t.quickFrom} : {}), creativeRevision: creativeRevision(t), creativeRawVersion: rawVersion(t), on: !!t.on, waiting: !!t.waiting, inRound: !!t.inRound, cur: t.cur || '', note: t.note || '', nextAt: t.nextAt || 0, endAt: t.endAt || null,
      startedAt: t.startedAt || null, stoppedAt: t.stoppedAt || null, endReason: t.endReason || '', roundMs: t.roundMs || null, rounds: t.rounds || 0, checks: t.checks || 0,
      posAt: pos?.at || null, posErr: t.pos?.err || '', posBusy: fetching.has(t.id),
      bids: bidsForView(t), createdAt: t.createdAt, updatedAt: t.updatedAt, saveErr: t.saveErr || '', rows };
  }
  const summary = (t) => ({ id: t.id, name: t.name, on: !!t.on, waiting: !!t.waiting, createdAt: t.createdAt, ...(groupOnly(t)?{groupOnly:true}:{}) });
  const detailRevs = new WeakMap();
  function pollView(list, params, now) {
    const t = T.get(params.get('id')) || list[0];
    const trackers = list.map(summary);
    if (!t) return { trackers, selectedId: '', revision: '', unchanged: false, selected: null };
    // 저장되기 전에도 바뀌는 실행/평균 입찰가 상태, 그리고 시간만 지나도 바뀌는 집중 확인 표시.
    const activeFocus = t.on ? Object.values(t.deviceFocus || {}).filter((f) => f.until > now).length : 0;
    const key = JSON.stringify([edits.get(t) || 0, t.waiting, t.inRound, t.cur, t.note, t.nextAt,
      t.pos?.at, t.pos?.err, fetching.has(t.id), t.saveErr, activeFocus]);
    let rev = detailRevs.get(t);
    if (rev?.key !== key) { rev = { key, token: randomUUID() }; detailRevs.set(t, rev); }
    const unchanged = params.get('rev') === rev.token;
    // rev는 고른 추적 상세에만 해당: 목록/제한/알림은 조건 없이 최신 상태를 보냄.
    return { trackers, selectedId: t.id, revision: rev.token, unchanged, ...(unchanged ? {} : { selected: view(t, true, now) }) };
  }
  function eventsSince(since) {
    const out = [];
    for (const t of T.values()) for (const e of t.events || []) if (e.at > since) out.push({ ...e, id: t.id, name: t.name, notify: t.notify !== false });
    return out.sort((a, b) => a.at - b.at).slice(-50);
  }
  const RANGE = { '1h': 3600000, '3h': 3 * 3600000, today: null, '7d': 7 * 86400000, '30d': 30 * 86400000 };
  function rangeOf(r) {
    const now = Date.now();
    if (r === 'today') { const d = new Date(now); d.setHours(0, 0, 0, 0); return [d.getTime(), now]; }
    return [now - (RANGE[r] || RANGE['7d']), now];
  }
  function rawSheets(t, range, device, withRounds = false) {
    const [a, z] = rangeOf(range);
    const kwOf = new Map([...(t.retiredKeywords||[]),...t.items].map((i) => [i.key, i.kw]));
    const pts = readPoints(t.id, a, z, device ? p => p[2] === device : undefined);
    const withCreative = isCreative(t) || pts.some(p=>p[5]?.matchMode==='creative');
    const fmt = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
    const rows = [['확인 시각', '키워드', '기기', '순위', '순위(숫자)', '광고 수', ...(withRounds ? ['확인 회차', '바퀴 시작'] : []), ...(withCreative ? ['매칭 기준','확인한 소재 ID'] : [])]];
    for (const p of pts) {
      const o = p[5], numbered = o?.kind === 'round' && Number.isSafeInteger(o.number) && o.number > 0 && Number.isFinite(o.start);
      const detail = numbered ? [o.number + '회차', fmt(o.start)] : [o?.kind === 'focus' ? '집중 확인' : o?.kind === 'once' ? '추가 확인' : '미기록', ''];
      rows.push([fmt(p[0]), kwOf.get(p[1]) || p[1], DEVN[p[2]] || p[2], rankText(p[3], p[2]), p[3] ?? '', p[4] ?? '', ...(withRounds ? detail : []), ...(withCreative ? (o?.matchMode==='creative' ? ['소재 ID',o.adId||''] : ['URL','']) : [])]);
    }
    const bids = [['기록 시각', '키워드', '기기', '입찰가(원)', '메모']];
    for (const b of t.bids || []) {
      if (b.at < a || b.at > z || (device && b.dev !== device && b.dev !== 'both')) continue;
      bids.push([fmt(b.at), kwOf.get(b.key) || b.key, DEVN[device || b.dev] || 'PC·모바일', b.bid ?? '', b.note || '']);
    }
    const devs = device ? [device] : t.devices;
    const sourceText = { 'group-display': 'RAW · 그룹 기본', raw: 'RAW · 키워드 입찰가' };
    const kws = [['키워드', ...devs.flatMap(d => [DEVN[d] + ' 기존 입찰가(원)', DEVN[d] + ' 입찰가 출처', DEVN[d] + ' 목표'])]];
    for (const i of t.items) kws.push([i.kw, ...devs.flatMap(d => {
      const base = i.bid0ByDevice?.[d], value = existingBid(i, d);
      return [value ?? '', sourceText[base?.kind] || Creative.bidIssues[base?.issue] || (value == null ? '' : '키워드 공통 입력'), i.target?.[d] ?? ''];
    })]);
    return [{ name: '순위 기록', rows, widths: [20, 28, 8, 12, 10, 8, ...(withRounds ? [12, 22] : []), ...(withCreative ? [14,32] : [])] }, { name: '입찰가 기록', rows: bids, widths: [20, 28, 10, 12, 30] }, { name: '키워드', rows: kws, widths: [28, ...devs.flatMap(() => [24, 24, 10])] }];
  }
  function exportOptions(params) {
    const device = params.get('dev') || '';
    if (device && device !== 'pc' && device !== 'mo') throw new Error('내려받을 기기를 다시 선택해 주세요');
    return { device, text: params.get('format') === 'txt', suffix: device ? '_' + DEVN[device] : '' };
  }
  function downloadReport(res, buf, filename, text) {
    const safe = filename.replace(/[\\/:*?"<>|]/g, '_');
    res.writeHead(200, { 'Content-Type': text ? 'text/plain; charset=utf-8' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(safe + (text ? '.txt' : '.xlsx'))}`, 'Cache-Control': 'no-store' });
    return res.end(buf);
  }

  function bidDraft(t, device) {
    if (device && !t.devices.includes(device)) throw Error('이 추적에서 사용 중인 기기를 골라 주세요.');
    if (!isCreative(t)) return planBidDraft(t.items.map(()=>({problem:'unavailable'})), '');
    const devices = device ? [device] : t.devices;
    const scopes = rawVersion(t) ? rawScopes(raw.read(t),t.devices) : null;
    const candidates = [];
    const groups = Object.fromEntries(t.devices.map(dev=>[dev,savedGroupFor(t,dev)]));
    const knownGroups = [...Object.values(groups),...t.items.flatMap(it=>t.devices.map(dev=>excluded(it,dev)?'':creativeFor(it,dev)?.gid))];
    if (groupOnly(t)) {
      if (!scopes) return planBidDraft([{problem:'unavailable'}],'');
      const v = Creative.resolveGroup(scopes,t.devices,groups,t.creativeManual);
      if (v.issues.length) throw Error(v.issues[0]);
      knownGroups.push(...Object.values(v.groups));
      for (const dev of devices) {
        const names = rawBidDraftNames(scopes,dev);
        const words = rawBidDraftRows(scopes,dev,v.groups[dev]);
        if (!words.length) continue;
        const checked = Creative.resolveDevices(words,scopes,[dev],v.groups,t.creativeManual);
        for (const r of checked.rows) {
          if (r.status!=='ready') { candidates.push({problem:'excluded',id:r.kid,gid:r.gid,kw:r.kw}); continue; }
          const kw = names(r.kid,r.kw,r.gid);
          candidates.push({id:r.kid,gid:r.gid,kw:kw ?? r.kw,raw:true,...(kw===null?{problem:'conflict'}:{})});
        }
      }
    } else {
      const names = Object.fromEntries(devices.map(dev=>[dev,scopes && rawBidDraftNames(scopes,dev)]));
      for (const it of t.items) for (const dev of devices) {
        const m = creativeFor(it,dev);
        if (excluded(it,dev)) { candidates.push({problem:'excluded',id:m?.kid,gid:m?.gid,kw:it.kw}); continue; }
        if (!validCreativeMapping(m,hasScopedCreative(it)) || !Creative.validKid(m.kid)) { candidates.push({problem:'unavailable'}); continue; }
        const kw = names[dev] ? names[dev](m.kid,it.kw,m.gid) : it.kw;
        const mismatch = kw===null || (groups[dev] && m.gid && groups[dev]!==m.gid);
        candidates.push({id:m.kid,gid:m.gid,kw:kw ?? it.kw,raw:!!names[dev],...(mismatch?{problem:'conflict'}:{})});
      }
    }
    return planBidDraft(candidates,t.bidGroupId || '',knownGroups);
  }

  function batchTargets(ids) {
    if (!Array.isArray(ids) || !ids.length || ids.length > 20 || ids.some(id => typeof id !== 'string' || !okId(id))) throw new Error('일괄 동작과 추적을 올바르게 골라 주세요.');
    const chosen = [...new Set(ids)].map(id => T.get(id));
    if (chosen.some(t => !t)) throw Object.assign(new Error('이미 삭제된 추적이 있어요. 목록을 다시 확인해 주세요.'), { status: 409 });
    return chosen;
  }
  function workload(trackers) {
    let pc = 0, mo = 0, perMinute = 0, minInterval = Infinity;
    for (const t of trackers) {
      let rows = 0;
      for (const i of t.items) for (const dev of enabledRows(t, i)) { if (dev === 'pc') pc++; else mo++; rows++; }
      if (rows) { minInterval = Math.min(minInterval, t.interval); perMinute += rows / t.interval; }
    }
    return { trackers: trackers.length, pc, mo, perMinute, minInterval: Number.isFinite(minInterval) ? minInterval : null };
  }
  function requireSearch() {
    if (paused()) throw Object.assign(new Error('검색 보호로 쉬고 있어요. 대기가 끝나거나 [검색 재개]로 확인한 뒤 시작해 주세요.'), { status: 409 });
  }

  function newTracker(v, rawDraft, run) {
    if (T.size >= 20) throw new Error('추적은 20개까지 만들 수 있어요. 안 쓰는 추적을 정리해 주세요.');
    const now = Date.now();
    const t = { id: 'tr' + now + Math.random().toString(36).slice(2, 6), ...v, on: false, createdAt: now, updatedAt: now, last: {}, bids: [], deviceFocus: {}, events: [] };
    if (rawDraft) t.creativeRawVersion = raw.stage(t.id,rawDraft);
    T.set(t.id, t); recent.set(t.id, new Map());
    if (run) start(t); else save(t, true);
    if (t.saveErr) {
      T.delete(t.id); recent.delete(t.id);
      if (rawDraft) raw.prune(t.id,'',[]);
      throw Object.assign(new Error('추적을 저장하지 못했어요: ' + t.saveErr), {status:500});
    }
    fetchPos(t).catch(() => {});
    return t;
  }

  const groupOnly = t => isCreative(t) && !t.items.length && !t.retiredKeywords?.length;
  function checkKeywordVersion(source, version) {
    if (version.baseCreative !== creativeRevision(source) || version.baseRawVersion !== rawVersion(source)) {
      throw Object.assign(Error('그룹의 설정 또는 RAW가 바뀌었어요. 키워드 창을 다시 열어 주세요.'), {status:409});
    }
  }
  function savedKeywordContext(source,version) {
    if (!isCreative(source) || !rawVersion(source)) throw Object.assign(Error('설정에서 이 추적의 소재 ID와 RAW를 먼저 저장해 주세요.'),{status:409});
    checkKeywordVersion(source,version);
    const devices = [...source.devices], creativeGroups = {}, manual = Creative.normalizeManual(source.creativeManual);
    for (const dev of devices) {
      const selected = savedGroupFor(source, dev);
      const known = [...new Set((source.items.length?source.items:source.retiredKeywords||[]).flatMap(i=>{
        const m = creativeFor(i,dev);
        return !excluded(i,dev) && validCreativeMapping(m,hasScopedCreative(i)) && m.gid ? [m.gid] : [];
      }))];
      if (selected && known.some(g=>g!==selected) || known.length>1) throw Error(DEVN[dev]+' 광고그룹이 여러 개예요. 설정에서 추적할 광고그룹을 하나 선택해 주세요.');
      const gid = selected || known[0] || '';
      if (!gid && !(manual[dev]||manual.shared)?.length) throw Error(DEVN[dev]+' 광고그룹을 확인할 수 없어요. 설정에서 그룹 또는 소재 ID를 먼저 저장해 주세요.');
      creativeGroups[dev] = gid;
    }
    const draft = raw.reuse(source,devices), creativeRawScopes = rawScopes(draft.sources,devices);
    if (Creative.rawDevices(creativeRawScopes,devices).length !== devices.length) throw Error('선택된 기기에 저장한 키워드 RAW가 없어요. 추적 설정에서 RAW를 갱신해 주세요.');
    return {devices,creativeGroups,manual,draft,creativeRawScopes};
  }
  const keywordProblem = (row,groups) => row.status!=='ready' ? row.reason : !groups[row.dev]&&(!row.manual||row.gid) ? '저장한 소재 ID의 광고그룹을 먼저 설정에서 확인해 주세요.' : '';
  function verifyKeywordItems(source,items,c) {
    const {devices,creativeGroups,manual,creativeRawScopes}=c;
    const v=Creative.resolveDevices(items,creativeRawScopes,devices,creativeGroups,manual);
    const bad=v.rows.find(r=>keywordProblem(r,creativeGroups));
    if(bad)throw Error(DEVN[bad.dev]+' / '+bad.kw+': '+keywordProblem(bad,creativeGroups));
    return cleanTracker({name:source.name,devices,items,matchMode:'creative',interval:source.interval,sched:source.sched,notify:source.notify,
      creativeGroups,creativeManual:manual,creativeRawScopes,creativeSignature:v.signature});
  }
  function keywordCandidates(t,params) {
    const mode=params.get('mode');
    if (!['add','start'].includes(mode)) throw Error('키워드 목록의 사용 범위를 확인해 주세요.');
    const c=savedKeywordContext(t,Object.fromEntries(params));
    const query=trackKey((params.get('q')||'').slice(0,60)), active=mode==='add'?itemIndex(t):new Map(), seen=new Map();
    for(const raw of Object.values(c.creativeRawScopes))for(const which of ['refs','keywords','pairs'])for(const r of raw[which]){
      if(r.gid && !Object.values(c.creativeGroups).includes(r.gid))continue;
      const kw=String(r.kw||'').replace(/\s+/g,''), key=trackKey(kw);
      if(key&&kw.length<=60&&(!query||key.includes(query))&&!active.has(key)&&!seen.has(key))seen.set(key,kw);
    }
    const words=[...seen.values()].sort((a,b)=>a.localeCompare(b,'ko')), size=40;
    const page=Math.min(Math.max(0,Math.trunc(Number(params.get('page'))||0)),Math.max(0,Math.ceil(words.length/size)-1));
    const shown=words.slice(page*size,(page+1)*size);
    if(!shown.length)return {page,pages:0,total:0,rows:[]};
    const v=Creative.resolveDevices(shown,c.creativeRawScopes,c.devices,c.creativeGroups,c.manual);
    const blocked=new Map();for(const r of v.rows){const reason=keywordProblem(r,c.creativeGroups);if(reason&&!blocked.has(r.key))blocked.set(r.key,DEVN[r.dev]+' / '+reason);}
    return {page,pages:Math.ceil(words.length/size),total:words.length,rows:shown.map(kw=>({kw,reason:blocked.get(trackKey(kw))||''}))};
  }
  function quickStart(source, b) {
    if (!isCreative(source) || !rawVersion(source)) throw Error('이 그룹의 설정에서 소재 ID와 RAW를 먼저 저장해 주세요.');
    if (isCreative(T.get(source.quickFrom)) && rawVersion(T.get(source.quickFrom))) throw Error('최신 RAW를 쓰려면 그룹 원본 탭에서 빠른 추적을 시작해 주세요.');
    const items=quickInput({items:[]},b.keywords).items;
    const c=savedKeywordContext(source,b), next=verifyKeywordItems(source,items,c);
    const title=items[0].kw+(items.length>1?' 외 '+(items.length-1)+'개':'')+' / '+source.name;
    requireSearch();
    return newTracker({...next,name:WorkTitle.clean(title)||source.name,quickFrom:source.id,bidGroupId:source.bidGroupId||''},c.draft,true);
  }
  function quickInput(t,text) {
    if(typeof text!=='string'||text.length>8000)throw Error('키워드는 한 번에 100개까지 넣을 수 있어요.');
    const result=addedKeywords(t,text);
    if(result.items.length>100)throw Error('키워드는 한 번에 100개까지 넣을 수 있어요.');
    return result;
  }
  function applyKeywords(t,update) {
    const before={...t};Object.assign(t,update);save(t,true);
    if(!t.saveErr)return;
    const error=t.saveErr;
    for(const k of Object.keys(update))if(!Object.hasOwn(before,k))delete t[k];
    Object.assign(t,before,{saveErr:error});
    throw Object.assign(new Error('키워드를 저장하지 못했어요. 다시 시도해 주세요: '+error),{status:500});
  }
  function removeKeywords(t,keys) {
    if(!Array.isArray(keys)||!keys.length||keys.some(k=>typeof k!=='string'))throw Error('뺄 키워드를 선택해 주세요.');
    const idx=itemIndex(t), marked=new Set(keys);
    if([...marked].some(k=>!idx.has(k)))throw Object.assign(Error('선택한 키워드가 바뀌었어요. 표를 다시 확인해 주세요.'),{status:409});
    const items=t.items.filter(i=>!marked.has(i.key)), retired=new Map((t.retiredKeywords||[]).map(i=>[i.key,i]));
    for(const k of marked)retired.set(k,idx.get(k));
    const rows=new Set([...marked].flatMap(k=>DEVICES.map(d=>rowKey(k,d))));
    const keep=m=>Object.fromEntries(Object.entries(m||{}).filter(([k])=>!rows.has(k)));
    const stopped=!items.length&&t.on, closing=!items.length?{on:false,waiting:false,inRound:false,cur:'',nextAt:0,endAt:null,...(stopped?{stoppedAt:Date.now(),endReason:'keywords'}:{})}:{};
    applyKeywords(t,{items,retiredKeywords:[...retired.values()],rankScopes:keep(t.rankScopes),last:keep(t.last),deviceFocus:keep(t.deviceFocus),...closing});
    if(!items.length)pendingRounds.delete(t);
    if(rows.has(checking.get(t)?.row))checking.delete(t);
    for(const k of rows)recent.get(t.id)?.delete(k);
    return {removed:marked.size,total:items.length,on:!!t.on,stopped};
  }

  // ---------------------------------------------------------------- HTTP (/api/pl/track...)
  const get = (id) => { const t = T.get(String(id || '')); if (!t) { const e = new Error('없는 추적이에요'); e.status = 404; throw e; } return t; };
  async function handle(req, res, u, readBody, send) {
    const p = u.pathname;
    try {
      if (p === '/api/pl/track') {
        const since = Number(u.searchParams.get('since')) || 0;
        const lim = limiter?.() || {};
        const on = [...T.values()].filter((t) => t.on);
        const now = Date.now();
        const base = { now, reviewRemainder: true, rawArchive: true, pauseUntil: lim.pauseUntil > now ? lim.pauseUntil : 0, ...(lim.mode ? { searchGuard: lim } : {}), on: on.length,
          onKw: on.reduce((n, t) => n + workSize(t), 0), events: since ? eventsSince(since) : [] };
        if (u.searchParams.get('lite') === '1') return send(res, 200, { ...base, names: on.map((t) => t.name), ...(u.searchParams.get('urls') === '1' ? { urlSets: [...T.values()].flatMap((t) => [
          { name: t.name, urls: t.urls, at: t.updatedAt || t.createdAt },
          ...['pc', 'mo'].map((dev) => ({ name: t.name + (dev === 'pc' ? ' (PC)' : ' (모바일)'), urls: t.deviceUrls?.[dev], at: t.updatedAt || t.createdAt })),
        ].filter((s) => s.urls?.length)) } : {}) });
        kickPos();
        const list = [...T.values()].sort((a, b) => b.createdAt - a.createdAt);
        if (u.searchParams.get('view') === 'poll') return send(res, 200, { ...base, ...pollView(list, u.searchParams, now) });
        return send(res, 200, { ...base, trackers: list.map((t) => view(t)) });
      }
      if (p === '/api/pl/track/raw' || p === '/api/pl/track/raw-file') {
        if (req.method !== 'GET') return send(res, 405, {error:'RAW는 조회로 열어 주세요.'});
        const t = get(u.searchParams.get('id')), expected = u.searchParams.get('version');
        if (expected !== null && expected !== rawVersion(t)) throw Object.assign(new Error('저장된 RAW가 바뀌었어요. 설정을 다시 열어 주세요.'),{status:409});
        if (p.endsWith('/raw-file')) return raw.download(t,u.searchParams.get('source'),res);
        return send(res,200,raw.list(t));
      }
      if (p === '/api/pl/track/bid-draft') {
        if (req.method !== 'GET') return send(res, 405, {error:'입찰가 CSV 초안은 조회로 열어 주세요.'});
        const t = get(u.searchParams.get('id')), device = u.searchParams.get('dev') || '';
        const plan = bidDraft(t,device), q = u.searchParams;
        if (!q.has('part')) return send(res,200,{...plan.summary, version:plan.version,groupOnly:groupOnly(t)});
        if (q.get('version') !== plan.version) throw Object.assign(Error('저장된 설정 또는 CSV 대상이 바뀌었어요. 초안을 다시 열어 주세요.'),{status:409});
        const part = Number(q.get('part')), format = q.get('format') || 'csv';
        if (!Number.isSafeInteger(part) || part<1 || part>plan.summary.parts || !['csv','txt'].includes(format)) throw Error('내려받을 초안 파일을 다시 선택해 주세요.');
        const text = format==='txt', rows = plan.rows.slice((part-1)*BID_DRAFT_LIMIT,part*BID_DRAFT_LIMIT);
        const bytes = bidDraftFile(rows,text);
        const filename = `네이버_입찰가_빈초안_${t.name}${device?'_'+DEVN[device]:''}${plan.summary.parts>1?'_'+part:''}.${format}`.replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g,'_');
        res.writeHead(200,{'Content-Type':text?'text/plain; charset=utf-8':'text/csv; charset=windows-949','Content-Disposition':`attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,'Cache-Control':'no-store'});
        return res.end(bytes);
      }
      if (p === '/api/pl/track/keyword-options' && req.method==='GET') return send(res,200,keywordCandidates(get(u.searchParams.get('id')),u.searchParams));
      if (p === '/api/pl/track/points') {
        const t = get(u.searchParams.get('id')), key = String(u.searchParams.get('key') || ''), dev = u.searchParams.get('dev') === 'mo' ? 'mo' : 'pc';
        const [a, z] = rangeOf(u.searchParams.get('range') || 'today');
        const scope = scopeOf(t, key, dev), all = readPoints(t.id, a, z, q => q[1] === key && q[2] === dev);
        const pts = all.filter(q => pointScope(q) === scope).map(q => [q[0], q[3]]);
        return send(res, 200, { from: a, to: z, pts, previousCount: all.length - pts.length,
          bids: (t.bids || []).filter(b => b.key === key && (b.dev === dev || b.dev === 'both') && bidScope(b, dev) === scope && b.at >= a && b.at <= z) });
      }
      if (p === '/api/pl/track/xlsx') {
        const t = get(u.searchParams.get('id')), opt = exportOptions(u.searchParams);
        if (opt.device && !t.devices.includes(opt.device)) throw new Error('이 추적에서 사용 중인 기기를 골라 주세요');
        const sheets = rawSheets(t, u.searchParams.get('range') || '7d', opt.device, u.searchParams.get('layout') === 'rounds');
        return downloadReport(res, opt.text ? buildTextTables(sheets) : buildXlsx(sheets), '순위추적_' + t.name + opt.suffix, opt.text);
      }
      if (p === '/api/pl/track/report') {
        const idq = u.searchParams.get('id') || '', now = Date.now(), opt = exportOptions(u.searchParams);
        const layout = u.searchParams.get('layout') || 'legacy';
        if (!['keys', 'cycles', 'legacy'].includes(layout)) throw new Error('내려받을 형식을 다시 선택해 주세요');
        const list = idq === 'all' ? [...T.values()].sort((a, b) => b.createdAt - a.createdAt) : [get(idq)];
        const matching = opt.device ? list.filter(t => t.devices.includes(opt.device)) : list;
        if (opt.device && !matching.length) throw new Error('선택한 기기의 추적이 없어요');
        const a = u.searchParams.get('from'), z = u.searchParams.get('to'), f0 = parseDay(a), t0 = parseDay(z);
        if ((a && f0 == null) || (z && t0 == null)) throw new Error('내려받을 날짜를 다시 선택해 주세요');
        if (f0 != null && t0 != null && f0 > t0) throw new Error('기간 시작이 끝보다 늦어요');
        const to = t0 == null ? now : Math.min(now, nextDay(t0) - 1), all = u.searchParams.get('all') !== '0';
        const fromOf = t => f0 ?? dayStart((t.bids || []).reduce((m, b) => Number.isFinite(b.at) ? Math.min(m, b.at) : m, t.createdAt || now));
        const wanted = opt.device ? p => p[2] === opt.device : undefined;
        const nm = idq === 'all' ? '전체' : list[0].name;
        const dates = layout !== 'legacy' && f0 != null && t0 != null ? (f0 === t0 ? ymd(f0, '') : ymd(f0, '') + '-' + ymd(t0, '')) : ymd(now, '');
        const suffix = nm + opt.suffix + '_' + dates;
        if (layout === 'keys') {
          const words = uniqueBidKeywords(matching.map(t => {
            const from = fromOf(t), pts = all && from <= to ? readPoints(t.id, from, to, wanted) : [];
            return bidKeywordRows(t, pts, { from, to, all, device: opt.device });
          }));
          const value = opt.text ? (words.length ? words.join('\r\n') + '\r\n' : '') : buildXlsx([{ name: '키워드 목록', rows: [['키워드'], ...words.map(kw => [kw])], widths: [32] }]);
          return downloadReport(res, value, '입찰조정_키워드_' + suffix, opt.text);
        }
        const sheets = matching.map(t => {
          const from = fromOf(t), pts = from <= to ? readPoints(t.id, from - 86400000, to, wanted) : [];
          return { name: t.name, title: `${t.name}${opt.device ? ' · ' + DEVN[opt.device] : ''} 키워드 입찰 조정 현황`, ...bidReport(t, pts, { from, to, all, device: opt.device, cycles: layout === 'cycles' }) };
        });
        return downloadReport(res, opt.text ? buildBidText(sheets) : buildBidXlsx(sheets, { updated: now }), '입찰조정현황_' + suffix, opt.text);
      }
      if (req.method !== 'POST') return send(res, 405, { error: 'POST로 보내주세요' });
      const saveRoute = p === '/api/pl/track/save' || p === '/api/pl/track/save-reviewed';
      const {body:b,files} = saveRoute && rawMultipart(req) ? await readRawSave(req) : {body:await readBody(req),files:new Map()};
      if (p === '/api/pl/track/load') {
        const chosen = batchTargets(b.ids), active = [...T.values()].filter(t => t.on), extra = chosen.filter(t => !t.on&&t.items.length);
        const guard = limiter?.() || {};
        return send(res, 200, { active: workload(active), added: workload(extra), combined: workload([...active, ...extra]),
          gapMs: guard.gapMs || 1350, protected: paused() });
      }
      if (p === '/api/pl/track/quick-start') {
        const t = quickStart(get(b?.id),b);
        return send(res,200,{id:t.id,keywords:t.items.length});
      }
      if (saveRoute) {
        if (p.endsWith('/save-reviewed') !== Object.hasOwn(b,'creativeReviewSignature')) throw new Error('화면을 새로고침한 뒤 검수 결과를 다시 확인해 주세요.');
        const old = b.id ? get(b.id) : null;
        if (old && Object.hasOwn(b,'baseBidGroupId') && b.baseBidGroupId !== (old.bidGroupId || '')) throw Object.assign(Error('설정을 연 뒤 광고그룹 ID가 바뀌었어요. 설정을 다시 열어 주세요.'),{status:409});
        if (old && Object.hasOwn(b,'baseCreative') && b.baseCreative !== creativeRevision(old)) throw Object.assign(new Error('설정을 연 뒤 소재 매칭 기준이 바뀌었어요. 설정을 다시 열어 주세요.'),{status:409});
        const mutateRaw = Object.hasOwn(b,'creativeSources'), useSavedRaw = b.creativeUseArchive === true;
        if (b.groupOnly === true && !useSavedRaw) throw new Error('광고그룹을 저장하려면 이 기기의 RAW를 함께 저장해 주세요.');
        if ((Object.hasOwn(b,'baseRawVersion') || old && (mutateRaw || useSavedRaw)) && b.baseRawVersion !== rawVersion(old)) throw Object.assign(new Error('설정을 연 뒤 저장된 RAW가 바뀌었어요. 설정을 다시 열어 주세요.'),{status:409});
        if ((mutateRaw || useSavedRaw) && (b.matchMode !== 'creative' || b.creativeRaw != null || b.creativeRawScopes != null) || files.size && !mutateRaw) throw new Error('현재 RAW와 추적 기준을 다시 확인해 주세요.');
        if (rawVersion(old) && (b.creativeRaw != null || b.creativeRawScopes != null)) throw Object.assign(new Error('이 추적에는 보관한 RAW가 있어요. 화면을 새로고침한 뒤 검증해 주세요.'),{status:409});
        if (b.start && !old?.on) requireSearch();
        const rawDraft = mutateRaw ? raw.prepare(old,b.creativeSources,files) : null;
        const requestedDevices = Array.isArray(b.devices) ? b.devices : DEVICES;
        if (rawDraft && !useSavedRaw && rawDraft.sources.some(s=>s.scope==='shared'||requestedDevices.includes(s.scope))) throw new Error('현재 RAW로 소재 ID와 기존 입찰가를 먼저 검증해 주세요.');
        if (useSavedRaw) b.creativeRawScopes = rawScopes(rawDraft?.sources ?? raw.read(old),requestedDevices);
        const v = cleanTracker(b, old);
        if (old) {
          if (Array.isArray(b.baseKeys)) {
            const before = new Set(b.baseKeys), after = new Set(v.items.map(i => i.key));
            if (old.items.some(i => !before.has(i.key) && !after.has(i.key))) throw new Error('설정을 연 뒤 키워드가 추가됐어요. 새 키워드를 지우지 않도록 설정을 다시 열어 주세요.');
          }
          // URL 또는 소재 연결이 바뀐 행의 최신 비교값만 새로 잡고 과거 기록은 유지.
          const switched = isCreative(old) !== isCreative(v);
          const changed = DEVICES.filter(dev => switched || v.devices.includes(dev) !== old.devices.includes(dev) || (!isCreative(v) && !sameUrls(urlsFor(v, dev), urlsFor(old, dev))));
          const oldItems = itemIndex(old), before = { ...old }, scopes = {}, last = {}, affected = new Set(), currentRows = new Set();
          const revision = randomUUID();
          for (const it of v.items) for (const dev of v.devices) {
            const k = rowKey(it.key, dev), prior = oldItems.get(it.key);
            currentRows.add(k);
            const changedMatch = isCreative(v) && JSON.stringify(matchOf(prior, dev)) !== JSON.stringify(matchOf(it, dev));
            if (!prior || changed.includes(dev) || changedMatch) { affected.add(k); scopes[k] = revision; continue; }
            if (scopeOf(old, it.key, dev)) scopes[k] = scopeOf(old, it.key, dev);
            const L = old.last?.[k];
            if (L) last[k] = prior.target?.[dev] === it.target?.[dev] ? { ...L } : { ...L, state: null, cand: null, candN: 0 };
          }
          const changedRow = k => !currentRows.has(k) || affected.has(k);
          const enabled = new Set(v.items.flatMap(it => enabledRows(v, it).map(dev => rowKey(it.key, dev))));
          if (rawDraft) v.creativeRawVersion = raw.stage(old.id,rawDraft);
          Object.assign(old, v, { last, rankScopes: scopes,
            deviceFocus: Object.fromEntries(Object.entries(before.deviceFocus || {}).filter(([k]) => enabled.has(k) && !changedRow(k))) });
          if (!Object.hasOwn(v, 'creativeGroups')) delete old.creativeGroups;
          if (!Object.hasOwn(v, 'creativeManual')) delete old.creativeManual;
          if (old.on) { old.nextAt = 0; if (old.sched.mode === 'for') old.endAt = (old.startedAt || Date.now()) + old.sched.minutes * 60000; else old.endAt = null; }
          if (b.start && !old.on) start(old); else save(old, true);
          if (old.saveErr) {
            const error = old.saveErr;
            for (const k of Object.keys(old)) if (!Object.hasOwn(before, k)) delete old[k];
            Object.assign(old, before, { saveErr: error });
            save(old);
            if (rawDraft) raw.prune(old.id,rawVersion(before),rawDraft.before);
            throw Object.assign(new Error('추적 설정을 저장하지 못했어요: ' + error), { status: 500 });
          }
          if (rawDraft) raw.prune(old.id,rawVersion(old),rawDraft.sources);
          const inFlight = checking.get(old);
          if (inFlight && (!enabled.has(inFlight.row) || changedRow(inFlight.row))) checking.delete(old);
          const trace = recent.get(old.id);
          if (trace) for (const k of trace.keys()) if (changedRow(k)) trace.delete(k);
          fetchPos(old).catch(() => {}); // 새로 넣은 키워드의 평균 입찰가
          return send(res, 200, { id: old.id });
        }
        const t = newTracker(v,rawDraft,b.start);
        return send(res, 200, { id: t.id });
      }
      if (p === '/api/pl/track/add-keywords') {
        const t=get(b.id), creative=isCreative(t);
        if(groupOnly(t))throw Error('저장한 그룹은 [그룹으로 빠른 추적]에서 새 추적을 시작해 주세요.');
        const c=creative?savedKeywordContext(t,b):null;
        const {items,skipped}=creative?quickInput(t,b.keywords):addedKeywords(t,b.keywords);
        if(!items.length)return send(res,200,{added:0,skipped,total:t.items.length,on:!!t.on});
        const added=creative?verifyKeywordItems(t,items,c).items:items;
        if(creative) Creative.verifyMappings([...t.items,...added].flatMap(i=>t.devices.flatMap(d=>{
          const m=creativeFor(i,d);return !excluded(i,d)&&validCreativeMapping(m,hasScopedCreative(i))?[{...m,key:i.key}]:[];
        })));
        const revision=randomUUID(), rankScopes={...t.rankScopes}, last={...t.last};
        const newRows=added.flatMap(it=>t.devices.map(dev=>rowKey(it.key,dev)));
        for(const k of newRows){rankScopes[k]=revision;delete last[k];}
        applyKeywords(t,{items:[...t.items,...added],rankScopes,last});
        for(const k of newRows)recent.get(t.id)?.delete(k);
        if(creative)fetchPos(t).catch(()=>{});
        return send(res,200,{added:added.length,skipped,total:t.items.length,on:!!t.on});
      }
      if (p === '/api/pl/track/remove-keywords') {
        const t=get(b.id);
        if(isCreative(t))checkKeywordVersion(t,b);
        return send(res,200,removeKeywords(t,b.keys));
      }
      if (p === '/api/pl/track/batch') {
        const { action, ids } = b || {};
        if (!['start', 'stop', 'delete'].includes(action)) throw new Error('일괄 동작을 다시 골라 주세요.');
        const chosen = batchTargets(ids);
        if (action === 'start' && chosen.some(t => !t.on && t.items.length)) requireSearch();
        const changed = [], unchanged = [], failed = [];
        for (const t of chosen) {
          if (action === 'start' && !t.items.length) { unchanged.push(t.id); continue; }
          if (action !== 'delete' && !!t.on === (action === 'start')) { unchanged.push(t.id); continue; }
          try {
            if (action === 'delete') removeTracker(t);
            else {
              const before = { ...t };
              if (action === 'start') t.last = Object.fromEntries(Object.entries(t.last || {}).map(([k, l]) => [k, { ...l }]));
              if (action === 'start') start(t); else stop(t);
              if (t.saveErr) { const err = t.saveErr; Object.assign(t, before); save(t); throw new Error(err); }
            }
            changed.push(t.id);
          } catch (e) { console.error('[순위 추적] 일괄 작업 실패: ' + e.message); failed.push({ id: t.id }); }
        }
        return send(res, 200, { changed, unchanged, failed });
      }
      if (p === '/api/pl/track/start') { const t = get(b.id); if (!t.on) { requireSearch(); start(t); } return send(res, 200, { ok: true }); }
      if (p === '/api/pl/track/stop') { const t = get(b.id); if (t.on) stop(t); return send(res, 200, { ok: true }); }
      if (p === '/api/pl/track/now') {
        const t = get(b.id); requireSearch();
        if (!t.on) throw new Error('추적이 멈춰 있어요. [시작]을 먼저 눌러 주세요');
        if (t.waiting) throw new Error(t.note || '지금은 추적 시간이 아니에요');
        if (!workSize(t)) throw new Error('확인할 행이 없어요. 표에서 추적을 켜 주세요.');
        if (!t.inRound) t.nextAt = 0;
        return send(res, 200, { ok: true, inRound: !!t.inRound });
      }
      if (p === '/api/pl/track/posbids') {
        const t = get(b.id);
        await fetchPos(t, true);
        if (t.pos?.err) throw new Error(t.pos.err);
        return send(res, 200, { ok: true, at: t.pos?.at });
      }
      if (p === '/api/pl/track/bulk') {
        const t = get(b.id), byKey = itemIndex(t), scoped = new Map();
        if (Object.hasOwn(b, 'rows')) {
          if (!Array.isArray(b.rows) || !b.rows.length) throw new Error('적용할 키워드 행을 골라 주세요');
          for (const row of b.rows) {
            const { key, dev } = row || {};
            const it = byKey.get(key);
            if (!it || !t.devices.includes(dev)) throw Object.assign(new Error('선택한 키워드나 기기가 바뀌었어요. 새로고침한 뒤 다시 선택해 주세요.'), { status: 409 });
            scoped.set(rowKey(key, dev), { it, dev });
          }
        } else {
          // 예전 창의 키워드 ID만으로 양쪽 기기를 동시에 바꾸지 않음.
          if (t.devices.length !== 1) throw Object.assign(new Error('기기별 추적을 적용하려면 화면을 새로고침한 뒤 다시 시도해 주세요.'), { status: 409 });
          const dev = t.devices[0];
          for (const key of Array.isArray(b.keys) ? b.keys : []) if (byKey.has(key)) scoped.set(rowKey(key, dev), { it: byKey.get(key), dev });
        }
        const pairs = [...scoped.values()];
        if (!pairs.length) throw new Error('적용할 키워드 행을 골라 주세요');
        const out = { target: 0, on: 0, bids: 0, skipped: [], focus: '' };
        const targets = new Map();
        if (b.target && typeof b.target === 'object') {
          for (const { dev } of pairs) if (Object.hasOwn(b.target, dev) && !targets.has(dev)) {
            const v = b.target[dev], n = v === '' || v == null ? null : Math.round(Number(v));
            if (n != null && !(n >= 1 && n <= 25)) throw new Error('목표 순위는 1~25 사이로 넣어 주세요');
            targets.set(dev, n);
          }
        }
        const add = [], now = Date.now(), pos = trustedPos(t);
        if (b.bid && typeof b.bid === 'object') {
          const mode = b.bid.mode, note = String(b.bid.note || '').trim().slice(0, 100);
          if (!['fixed', 'target', 'rank'].includes(mode)) throw new Error('입찰가 기록 방식을 골라 주세요');
          const fixed = mode === 'fixed' ? won(b.bid.value) : null;
          if (mode === 'fixed' && fixed == null) throw new Error('입찰가를 넣어 주세요');
          for (const { it, dev } of pairs) {
            const base = { at: now, key: it.key, kw: it.kw, dev, ...bidScopes(t, it.key, [dev]) };
            if (mode === 'fixed') { add.push({ ...base, bid: fixed, note }); continue; }
            const n = mode === 'target' ? (targets.has(dev) ? targets.get(dev) : it.target?.[dev]) : Math.round(Number(b.bid.rank));
            const v = n >= 1 && n <= MAXN[dev] ? won(pos?.data?.[it.key]?.[dev]?.[n - 1]) : null;
            if (v == null) { out.skipped.push(`${it.kw} · ${DEVN[dev]}${!n ? ' (목표 없음)' : n > MAXN[dev] ? ` (${DEVN[dev]} 평균 입찰가는 ${MAXN[dev]}위까지)` : ' (평균 입찰가 없음)'}`); continue; }
            add.push({ ...base, bid: v, note: note || `${mode === 'target' ? '목표 ' : ''}${n}위 평균 입찰가` });
          }
        }
        if (add.length > BIDS_MAX) throw new Error('입찰가 기록을 나눠 적용해 주세요. 한 번에 기록할 수 있는 건수는 20,000건이에요.');
        if (add.length) {
          const adjustmentId = randomUUID();
          for (const e of add) e.adjustmentId = adjustmentId;
          storeBids(t, [...(t.bids || []), ...add].slice(-BIDS_MAX));
          out.bids = add.length;
        }
        // 검증과 입찰 파일 저장이 끝난 뒤에만 설정을 변경.
        const resumed = [];
        for (const { it, dev } of pairs) {
          if (targets.has(dev)) {
            it.target = { ...(it.target || {}), [dev]: targets.get(dev) };
            const L = t.last?.[rowKey(it.key, dev)]; if (L) { L.state = null; L.cand = null; L.candN = 0; }
            out.target++;
          }
          if (b.on === true && excluded(it,dev)) out.skipped.push(`${it.kw} · ${DEVN[dev]} (소재·입찰가 재검증 필요)`);
          else if (typeof b.on === 'boolean' && setDevice(t, it, dev, b.on)) { out.on++; if (b.on) resumed.push({ it, dev }); }
        }
        // 보통 바퀴가 아직 멀었으면 재개한 행만 먼저 조회. 다른 행의 예약은 그대로.
        if (resumed.length && !t.waiting && !t.inRound && t.nextAt > now) startFocus(t, resumed, now, true);
        if (out.bids && b.bid.focus !== false) {
          const once = new Set(add.map(e => e.key)).size > 5;
          if (startFocus(t, add.map(e => scoped.get(rowKey(e.key, e.dev))), now, once)) out.focus = once ? 'once' : 'focus';
        }
        if (out.target || out.on || out.bids) {
          save(t, true);
          if (t.saveErr) out.warning = (out.bids ? `입찰가 ${out.bids}건은 저장했어요. ` : '') + '추적 설정 변경은 디스크에 저장하지 못했어요. 설정을 다시 확인해 주세요.';
        }
        return send(res, 200, out);
      }
      if (p === '/api/pl/track/notify') { const t = get(b.id); t.notify = !!b.on; save(t, true); return send(res, 200, { ok: true }); }
      if (p === '/api/pl/track/target') {
        const t = get(b.id), it = t.items.find((i) => i.key === b.key);
        if (!it) throw new Error('없는 키워드예요');
        const dev = b.dev, n = b.value === '' || b.value == null ? null : Math.round(Number(b.value));
        if (!t.devices.includes(dev)) throw new Error('선택한 기기가 이 추적에 없어요.');
        if (n != null && !(n >= 1 && n <= 25)) throw new Error('목표 순위는 1~25 사이로 넣어 주세요');
        it.target = { ...(it.target || {}), [dev]: n };
        const L = t.last?.[it.key + '|' + dev];
        if (L) { L.state = null; L.cand = null; L.candN = 0; } // 새 목표 기준으로 다시 판정
        save(t, true);
        return send(res, 200, { ok: true });
      }
      if (p === '/api/pl/track/bid') {
        const t = get(b.id), it = t.items.find((i) => i.key === b.key);
        if (!it) throw new Error('없는 키워드예요');
        const bid = won(b.bid), note = String(b.note || '').trim().slice(0, 100);
        if (b.bid != null && b.bid !== '' && bid == null) throw new Error('입찰가는 0~100,000원 사이로 넣어 주세요');
        if (bid == null && !note) throw new Error('입찰가나 메모를 적어 주세요');
        const dev = b.dev;
        if (dev !== 'both' && !t.devices.includes(dev)) throw new Error('입찰가를 기록할 기기를 골라 주세요.');
        const e = { at: Date.now(), key: it.key, kw: it.kw, dev, bid, ...(bid != null ? { adjustmentId: randomUUID() } : {}),
          ...bidScopes(t, it.key, dev === 'both' ? t.devices : [dev]), note };
        storeBids(t, [...(t.bids || []), e].slice(-BIDS_MAX));
        const beforeFocus = t.deviceFocus;
        t.deviceFocus = { ...beforeFocus };
        const focus = b.focus !== false && startFocus(t, (dev === 'both' ? t.devices : [dev]).map(d => ({ it, dev: d })), e.at);
        save(t, true);
        if (t.saveErr && focus) {
          t.deviceFocus = beforeFocus;
          return send(res, 200, { ok: true, focus: false, warning: '입찰가는 기록했지만 집중 확인 설정은 저장하지 못했어요.' });
        }
        return send(res, 200, { ok: true, focus });
      }
      if (p === '/api/pl/track/bid-del') {
        const t = get(b.id);
        const matches = (t.bids || []).filter(x => x.at === Number(b.at) && x.key === b.key && (!Object.hasOwn(b, 'dev') || x.dev === b.dev));
        if (matches.length !== 1) throw new Error('삭제할 입찰가 기록을 하나로 확인하지 못했어요.');
        storeBids(t, t.bids.filter(x => x !== matches[0]));
        save(t);
        return send(res, 200, { ok: true });
      }
      if (p === '/api/pl/track/order') {
        // 화면에서 끌어 옮긴 키워드 순서 (없는 키는 무시, 빠진 키워드는 뒤에 그대로)
        const t = get(b.id);
        const by = new Map(t.items.map((i) => [i.key, i])), seen = new Set(), items = [];
        for (const k of Array.isArray(b.keys) ? b.keys : []) { const it = by.get(String(k)); if (it && !seen.has(it.key)) { seen.add(it.key); items.push(it); } }
        for (const it of t.items) if (!seen.has(it.key)) items.push(it);
        t.items = items;
        save(t, true);
        return send(res, 200, { ok: true });
      }
      if (p === '/api/pl/track/delete') {
        removeTracker(get(b.id));
        return send(res, 200, { ok: true });
      }
      return send(res, 404, { error: '없는 주소예요' });
    } catch (e) { return send(res, e.status || 400, { error: e.message }); }
  }

  const isWorking = () => fetching.size > 0 || [...T.values()].some(t => t.inRound || checking.has(t));
  return { handle, isWorking, running: () => [...T.values()].filter((t) => t.on).length, _tick: tick, _T: T };
}

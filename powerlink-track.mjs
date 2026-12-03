// 파워링크 순위 추적: 켜 두면 서버가 정해진 간격으로 내 파워링크가 몇 위인지 계속 확인 (클릭·캡처 없음)
// - 순위 확인은 powerlink-core 의 rankOnce (로그아웃 · 쿠키 없음 · 모바일 다음 목록 조건부 조회)
// - 분석기와 같은 검색 간격 제한을 함께 써서, 분석과 동시에 돌아도 네이버 검색 총량은 늘지 않음 (분석이 조금 느려짐)
// - 입찰가를 기록하면 그 키워드만 20분 동안 1분마다 확인 (집중 확인)
// - 알림: 목표 순위 도달 · 이탈, 미노출 · 다시 노출, 추적 시간 끝 (순위가 흔들려서 2번 연속 같을 때만)
// - 저장: data\powerlink\track\<id>\tracker.json (설정 · 최근 상태), p-YYYYMMDD.jsonl (확인 기록, 30일 지나면 삭제)
// - 서버를 다시 켜면 켜져 있던 추적은 알아서 이어감
// - 키워드마다 추적 켜기/끄기(on), 여러 키워드 한 번에: 목표 순위 · 목표 입찰가(입찰가 기록) · 켜기/끄기 (/api/pl/track/bulk)
// - 순위별 평균 입찰가: 검색광고 API estimate/average-position-bid (PC 1~10위, 모바일 1~5위, 최근 4주), 6시간마다 새로
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import WorkTitle from './public/work-title.js';
import path from 'node:path';
import { buildXlsx } from './powerlink-core.mjs';
import { bidReport, buildBidXlsx, parseDay, dayStart, ymd } from './track-report.mjs';

const MAXN = { pc: 10, mo: 5 };
const DEVN = { pc: 'PC', mo: '모바일' };
const KEEP_DAYS = 30;
const FOCUS_MS = 20 * 60000, FOCUS_GAP = 60000;
const RECENT_MS = 3 * 3600000;
const INTERVALS = [1, 3, 5, 10, 15, 30, 60];
const CAPS = [10, 30, 50, 100];
const pad = (n) => String(n).padStart(2, '0');
const dayOf = (t) => { const d = new Date(t); return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`; };
export const trackKey = (kw) => String(kw || '').replace(/\s+/g, '').toUpperCase();
const hm = (s) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '').trim()); if (!m) return null; const v = +m[1] * 60 + +m[2]; return +m[2] < 60 && v >= 0 && v <= 1440 ? v : null; };
const fmtMin = (m) => (m < 60 ? `${m}분` : m % 60 ? `${Math.floor(m / 60)}시간 ${m % 60}분` : `${m / 60}시간`);
const rankText = (r, dev) => (r == null ? '미노출' : r > MAXN[dev] ? `더보기 ${r}위` : `${r}위`);
const clock = (t) => { const d = new Date(t); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const won = (v) => { if (v == null || v === '') return null; const n = Math.round(Number(String(v).replace(/[^\d.]/g, ''))); return Number.isFinite(n) && n >= 0 && n <= 100000 ? n : null; };
const POS_TTL = 6 * 3600000;
// 입찰가 기록 보관 개수 (bids.json), 이상할 때 알림 간격
const BIDS_MAX = 20000;
// 임시 파일에 쓴 뒤 바꿔 끼움. 윈도에서 파일이 잠깐 잠겨(백신 검사 등) 안 되면 조금 쉬었다 다시, 그래도 안 되면 바로 씀
function writeSafe(file, text) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, text);
  for (let i = 0; i < 3; i++) {
    try { fs.renameSync(tmp, file); return; } catch { if (i < 2) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40); }
  }
  fs.writeFileSync(file, text);
  try { fs.rmSync(tmp, { force: true }); } catch {}
}
const WARN_GAP = 3600000;

// 기존 urls는 공통값. 기기 전용 목록이 있으면 공통 목록과 섞지 않음.
const urlList = (raw) => (Array.isArray(raw) ? raw : String(raw || '').split(/[\s,]+/)).map((s) => String(s).trim()).filter(Boolean).slice(0, 20);
const urlsFor = (t, dev) => t.deviceUrls?.[dev]?.length ? t.deviceUrls[dev] : t.urls;
const sameUrls = (a, b) => a.length === b.length && a.every((url, i) => url === b[i]);

// 추적 설정 검사 (화면에서 받은 값 → 저장할 값)
export function cleanTracker(b, old) {
  const urls = urlList(b.urls);
  const deviceUrls = Object.fromEntries(['pc', 'mo'].map((dev) => [dev, urlList(Object.hasOwn(b.deviceUrls || {}, dev) ? b.deviceUrls[dev] : old?.deviceUrls?.[dev])]));
  const devices = ['pc', 'mo'].filter((d) => (Array.isArray(b.devices) ? b.devices : ['pc', 'mo']).includes(d));
  if (!devices.length) throw new Error('PC나 모바일 중 하나는 골라주세요');
  for (const dev of devices) if (!urlsFor({ urls, deviceUrls }, dev).length) throw new Error(`${dev === 'pc' ? 'PC' : '모바일'} 전용 URL이나 공통 URL을 넣어 주세요`);
  const cap = CAPS.includes(+b.cap) ? +b.cap : 30;
  const interval = INTERVALS.includes(+b.interval) ? +b.interval : 5;
  const tg = (v) => { if (v == null || v === '') return null; const n = Math.round(Number(v)); return n >= 1 && n <= 25 ? n : null; };
  const before = new Map((old?.items || []).map((i) => [i.key, i]));
  const seen = new Set(), items = [];
  for (const x of Array.isArray(b.items) ? b.items : []) {
    const kw = String(typeof x === 'string' ? x : x?.kw || '').trim().slice(0, 60), key = trackKey(kw);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const o = before.get(key) || {};
    const obj = x && typeof x === 'object' ? x : null;
    // on: 설정을 저장해도 키워드별 꺼짐은 그대로
    items.push({ key, kw, on: obj && 'on' in obj ? obj.on !== false : o.on !== false, bid0: obj && 'bid0' in obj ? won(obj.bid0) : o.bid0 ?? null, // 최초 입찰가 (올린 파일·분석의 입찰가)
      target: { pc: obj && 'targetPc' in obj ? tg(obj.targetPc) : o.target?.pc ?? null, mo: obj && 'targetMo' in obj ? tg(obj.targetMo) : o.target?.mo ?? null } });
  }
  if (!items.length) throw new Error('추적할 키워드를 넣어주세요');
  if (items.length > cap) throw new Error(`키워드가 ${items.length}개예요. 키워드 상한(${cap}개)을 올리거나 키워드를 줄여 주세요`);
  const s = b.sched || {};
  const mode = ['always', 'hours', 'for'].includes(s.mode) ? s.mode : 'always';
  const sched = { mode, from: hm(s.from) != null ? String(s.from).trim() : '09:00', to: hm(s.to) != null ? String(s.to).trim() : '24:00',
    minutes: Math.min(1440, Math.max(10, Math.round(Number(s.minutes) || 60))) };
  if (mode === 'hours' && hm(sched.from) === hm(sched.to)) throw new Error('추적 시작 시각과 끝 시각이 같아요');
  const name = WorkTitle.clean(b.name) || old?.name || WorkTitle.dateTitle();
  return { name, urls, deviceUrls, devices, cap, interval, items, sched, notify: b.notify !== false };
}

// 추가만: 현재 목록을 기준으로 중복·상한 검사. 기존 키워드 객체와 순서를 유지.
function addedKeywords(t, text) {
  if (typeof text !== 'string' || text.length > 20000) throw new Error('키워드만 20,000자 이내로 넣어 주세요');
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
  const remaining = Math.max(0, t.cap - t.items.length);
  if (items.length > remaining) throw new Error(`새 키워드 ${items.length}개 중 최대 ${remaining}개를 더 넣을 수 있어요. 개수를 줄이거나 [설정]에서 키워드 상한(${t.cap}개)을 올려 주세요. 아무것도 추가하지 않았어요.`);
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
        const { bids, _bidsDirty, ...rest } = t;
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
        if (p[0] < from || p[0] > to) continue;
        // 광고가 하나도 안 읽힌 확인(예전 기록)은 순위가 아니라서 뺌
        if (p[4] === 0) continue;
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
      if (t.focus) for (const f of Object.values(t.focus)) f.next = 0;
      T.set(t.id, t);
      const m = new Map(), now = Date.now();
      for (const p of readPoints(t.id, now - RECENT_MS, now)) { const k = p[1] + '|' + p[2]; if (!m.has(k)) m.set(k, []); m.get(k).push([p[0], p[3]]); }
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
  // 계속 이상할 때 한 번만 알림 (1시간에 한 번)
  function warnOnce(t, text) {
    if (t.warnAt && Date.now() - t.warnAt < WARN_GAP) return;
    t.warnAt = Date.now();
    addEvent(t, { type: 'warn', text: `${t.name}: ${text}` });
  }
  async function check(t, it, dev) {
    if (!t.devices.includes(dev)) return;
    const urls = urlsFor(t, dev);
    const stillCurrent = () => alive(t) && t.devices.includes(dev) && sameUrls(urls, urlsFor(t, dev));
    let res;
    try { res = await rankOnce(it.kw, urls, dev, () => !alive(t)); }
    catch (e) {
      if (e.message === 'STOP') throw e;
      if (!stillCurrent()) return;
      t.note = '확인 실패: ' + String(e.message).slice(0, 120); t.errAt = Date.now();
      t.failRun = (t.failRun || 0) + 1;
      if (t.failRun >= 3) warnOnce(t, '순위 확인이 계속 실패해요 (' + String(e.message).slice(0, 80) + ')');
      return;
    }
    if (!stillCurrent()) return;
    const now = Date.now(), k = it.key + '|' + dev;
    t.last = t.last || {};
    const L = (t.last[k] = t.last[k] || {});
    t.failRun = 0;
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
    L.coverage=res.coverage || null;
    if (L.at) { L.prev = L.r; L.prevAt = L.at; }
    L.r = res.rank; L.at = now; L.total = res.total; L.n = (L.n || 0) + 1;
    if (res.display) L.display = res.display;
    const ch = judge(L, res.rank, it.target?.[dev]);
    if (ch) eventOf(t, it, dev, ch, res.rank);
    try { fs.mkdirSync(dirOf(t.id), { recursive: true }); fs.appendFileSync(path.join(dirOf(t.id), `p-${dayOf(now)}.jsonl`), JSON.stringify([now, it.key, dev, res.rank, res.total]) + '\n'); }
    catch (e) { t.note = '기록 저장 실패: ' + e.message; }
    const m = recent.get(t.id) || new Map(); recent.set(t.id, m);
    const arr = m.get(k) || []; arr.push([now, res.rank]);
    while (arr.length && arr[0][0] < now - RECENT_MS) arr.shift();
    m.set(k, arr);
    t.checks = (t.checks || 0) + 1;
    if (t.note && !t.note.startsWith('기록')) t.note = '';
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
    t.on = false; T.delete(t.id); recent.delete(t.id); clearTimeout(timers.get(t.id)?.h); timers.delete(t.id);
    try { fs.rmSync(gone, { recursive: true, force: true }); }
    catch (e) { console.error('[순위 추적] 삭제 폴더 정리 실패: ' + e.message); }
  }
  function start(t) {
    t.on = true; t.startedAt = Date.now(); t.stoppedAt = null; t.endReason = ''; t.note = ''; t.nextAt = 0;
    t.endAt = t.sched?.mode === 'for' ? t.startedAt + t.sched.minutes * 60000 : null;
    for (const L of Object.values(t.last || {})) { L.cand = null; L.candN = 0; }
    save(t, true);
  }
  function stop(t, reason = 'user') {
    t.on = false; t.stoppedAt = Date.now(); t.endReason = reason; t.inRound = false; t.cur = ''; t.endAt = null; t.focus = {};
    if (reason === 'time') addEvent(t, { type: 'end', text: `'${t.name}' 추적 시간(${fmtMin(t.sched.minutes)})이 끝나서 멈췄어요` });
    save(t, true);
  }

  // 1~2초마다: 켜진 추적 중 차례가 된 것을 확인 (한 번에 하나씩, 검색 간격은 분석기와 함께 씀)
  let busy = false;
  // 집중 확인(입찰가 기록 뒤 20분 동안 1분마다): 다른 추적의 한 바퀴를 기다리지 않게, 키워드 하나 확인할 때마다 먼저 처리
  let focusing = false;
  async function focusDue() {
    if (focusing) return;
    focusing = true;
    try {
      for (const t of [...T.values()]) {
        if (!alive(t) || t.waiting || !t.focus) continue;
        for (const it of t.items) {
          if (it.on === false) continue;
          const f = t.focus[it.key];
          if (!f) continue;
          if (f.until < Date.now()) { delete t.focus[it.key]; save(t); continue; }
          if ((f.next || 0) > Date.now()) continue;
          f.next = Date.now() + FOCUS_GAP;
          const cur0 = t.cur;
          for (const dev of f.dev === 'pc' || f.dev === 'mo' ? [f.dev].filter((d) => t.devices.includes(d)) : t.devices) { if (!alive(t)) break; t.cur = it.kw; await check(t, it, dev); }
          t.cur = cur0 || '';
        }
      }
    } finally { focusing = false; }
  }
  async function tick() {
    if (busy) return;
    busy = true;
    try {
      for (const t of [...T.values()]) {
        if (!alive(t)) continue;
        const now = Date.now();
        if (t.endAt && now >= t.endAt) { stop(t, 'time'); continue; }
        const w = waitNote(t, now);
        t.waiting = !!w;
        if (w) { t.note = w; continue; }
        if (t.note?.startsWith('추적 시간')) t.note = '';
      }
      await focusDue();
      for (const t of [...T.values()]) {
        if (!alive(t) || t.waiting || Date.now() < (t.nextAt || 0)) continue;
        const items = t.items.filter((i) => i.on !== false);
        const st = Date.now();
        t.inRound = true; t.roundAt = st; t.nextAt = st + t.interval * 60000;
        for (const it of items) {
          if (!alive(t)) break;
          // 도는 중에 끈 키워드
          if (it.on === false) continue;
          await focusDue();
          for (const dev of t.devices) { if (!alive(t)) break; t.cur = it.kw; await check(t, it, dev); }
        }
        t.inRound = false; t.cur = '';
        if (alive(t)) {
          t.roundMs = Date.now() - st; t.rounds = (t.rounds || 0) + 1;
          // 한 바퀴가 간격보다 길면 바로 다음 바퀴
          if (Date.now() > t.nextAt) t.nextAt = Date.now();
        }
        save(t);
      }
    } catch (e) {
      if (e.message !== 'STOP') console.error('[순위 추적] ' + e.message);
      for (const t of T.values()) { t.inRound = false; t.cur = ''; }
    } finally { busy = false; }
  }
  setInterval(tick, 1500).unref?.();

  // ---------------------------------------------------------------- 순위별 평균 입찰가 (검색광고 API, 읽기 전용 예상치)
  const fetching = new Set();
  async function fetchPos(t, force = false) {
    if (fetching.has(t.id) || !T.has(t.id)) return;
    t.posTry = Date.now();
    if (!adRequest || !hasAd?.()) { t.pos = { at: t.pos?.at || null, data: t.pos?.data || {}, err: '검색광고 API 키가 없어 순위별 평균 입찰가를 못 받아요 (설정 › 네이버 API)' }; return; }
    fetching.add(t.id);
    try {
      const data = { ...(t.pos?.data || {}) };
      const stale = force || !t.pos?.at || Date.now() - t.pos.at > POS_TTL;
      const reqKey = (it) => it.kw.replace(/\s+/g, '');
      for (const dev of t.devices) {
        const N = MAXN[dev], api = dev === 'pc' ? 'PC' : 'MOBILE', per = Math.max(1, Math.floor(100 / N));
        const need = t.items.filter((it) => stale || !Array.isArray(data[it.key]?.[dev]));
        const put = (it, arr) => { const d = (data[it.key] = { ...(data[it.key] || {}) }); d[dev] = arr; delete d[dev + 'Err']; };
        for (let x = 0; x < need.length; x += per) {
          const chunk = need.slice(x, x + per);
          const items = chunk.flatMap((it) => Array.from({ length: N }, (_, p) => ({ key: reqKey(it), position: p + 1 })));
          try {
            const r = await adRequest('POST', '/estimate/average-position-bid/keyword', { body: { device: api, items } });
            const got = new Map();
            (r.estimate || []).forEach((e, idx) => { const k = String(e.keyword ?? items[idx]?.key).toUpperCase(), p = e.position ?? items[idx]?.position; got.set(k + '|' + p, e.bid ?? null); });
            for (const it of chunk) put(it, Array.from({ length: N }, (_, p) => got.get(reqKey(it).toUpperCase() + '|' + (p + 1)) ?? null));
          } catch {
            for (const it of chunk) { // 묶음이 실패하면 하나씩 (네이버가 모르는 키워드가 섞인 경우)
              try { const r = await adRequest('POST', '/estimate/average-position-bid/keyword', { body: { device: api, items: Array.from({ length: N }, (_, p) => ({ key: reqKey(it), position: p + 1 })) } }); put(it, (r.estimate || []).map((e) => e.bid ?? null)); }
              catch (e2) { const d = (data[it.key] = { ...(data[it.key] || {}) }); d[dev + 'Err'] = String(e2.message).slice(0, 120); }
            }
          }
          await sleep(120);
        }
      }
      t.pos = { at: Date.now(), data, err: '' };
      save(t);
    } catch (e) { t.pos = { at: t.pos?.at || null, data: t.pos?.data || {}, err: String(e.message).slice(0, 160) }; }
    finally { fetching.delete(t.id); }
  }
  // 화면이 읽을 때: 오래됐거나 없는 추적, 일부 키워드만 실패한 추적도 (10분 뒤 실패한 키워드만 다시 받음)
  function kickPos() {
    const now = Date.now();
    for (const t of T.values()) {
      if (now - (t.posTry || 0) <= 10 * 60000) continue;
      const old = !t.pos?.at || now - t.pos.at > POS_TTL || t.items.some((i) => t.devices.some((d) => !Array.isArray(t.pos?.data?.[i.key]?.[d])));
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
    const m = recent.get(t.id);
    const rows = [];
    for (const it of t.items) for (const dev of t.devices) {
      const k = it.key + '|' + dev, L = t.last?.[k] || {};
      rows.push({ key: it.key, kw: it.kw, dev, on: it.on !== false, bid0: it.bid0 ?? null, target: it.target?.[dev] ?? null,
        pos: t.pos?.data?.[it.key]?.[dev] || null, posErr: t.pos?.data?.[it.key]?.[dev + 'Err'] || '', r: L.r ?? null, at: L.at || null, prev: L.prev, prevAt: L.prevAt || null,
        total: L.total ?? null, n: L.n || 0, state: L.state || null,
        partial: L.partialAt>L.at || (!!L.partialAt&&!L.at) ? {at:L.partialAt,checked:L.partialCount,listed:L.listed,reason:L.partialReason} : null,
        legacyMiss: !!(it.on!==false && dev==='mo' && L.at && L.r==null && !L.coverage), blank: !!(L.blankAt && L.blankAt > (L.at || 0)), focus: !!(t.on && t.focus?.[it.key]?.until > now),
        sp: withSpark ? (m?.get(k) || []) : undefined });
    }
    return { id: t.id, name: t.name, urls: t.urls, deviceUrls: t.deviceUrls || { pc: [], mo: [] }, devices: t.devices, cap: t.cap, interval: t.interval, sched: t.sched, notify: t.notify !== false,
      items: t.items, on: !!t.on, waiting: !!t.waiting, inRound: !!t.inRound, cur: t.cur || '', note: t.note || '', nextAt: t.nextAt || 0, endAt: t.endAt || null,
      startedAt: t.startedAt || null, stoppedAt: t.stoppedAt || null, endReason: t.endReason || '', roundMs: t.roundMs || null, rounds: t.rounds || 0, checks: t.checks || 0,
      posAt: t.pos?.at || null, posErr: t.pos?.err || '', posBusy: fetching.has(t.id),
      bids: bidsForView(t), createdAt: t.createdAt, updatedAt: t.updatedAt, saveErr: t.saveErr || '', rows };
  }
  const summary = (t) => ({ id: t.id, name: t.name, on: !!t.on, waiting: !!t.waiting, createdAt: t.createdAt });
  const detailRevs = new WeakMap();
  function pollView(list, params, now) {
    const t = T.get(params.get('id')) || list[0];
    const trackers = list.map(summary);
    if (!t) return { trackers, selectedId: '', revision: '', unchanged: false, selected: null };
    // 저장되기 전에도 바뀌는 실행/평균 입찰가 상태, 그리고 시간만 지나도 바뀌는 집중 확인 표시.
    const activeFocus = t.on ? Object.values(t.focus || {}).filter((f) => f.until > now).length : 0;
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
  function xlsx(t, range) {
    const [a, z] = rangeOf(range);
    const kwOf = new Map(t.items.map((i) => [i.key, i.kw]));
    const pts = readPoints(t.id, a, z);
    const fmt = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
    const rows = [['확인 시각', '키워드', '기기', '순위', '순위(숫자)', '광고 수']];
    for (const p of pts) rows.push([fmt(p[0]), kwOf.get(p[1]) || p[1], DEVN[p[2]] || p[2], rankText(p[3], p[2]), p[3] ?? '', p[4] ?? '']);
    const bids = [['기록 시각', '키워드', '기기', '입찰가(원)', '메모']];
    for (const b of t.bids || []) if (b.at >= a && b.at <= z) bids.push([fmt(b.at), kwOf.get(b.key) || b.key, b.dev === 'pc' ? 'PC' : b.dev === 'mo' ? '모바일' : 'PC·모바일', b.bid ?? '', b.note || '']);
    const kws = [['키워드', '최초 입찰가(원)', 'PC 목표', '모바일 목표']];
    for (const i of t.items) kws.push([i.kw, i.bid0 ?? '', i.target?.pc ?? '', i.target?.mo ?? '']);
    return buildXlsx([{ name: '순위 기록', rows, widths: [20, 28, 8, 12, 10, 8] }, { name: '입찰가 기록', rows: bids, widths: [20, 28, 10, 12, 30] }, { name: '키워드', rows: kws, widths: [28, 14, 10, 10] }]);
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
        const base = { now, pauseUntil: lim.pauseUntil > now ? lim.pauseUntil : 0, on: on.length,
          onKw: on.reduce((n, t) => n + t.items.filter((i) => i.on !== false).length * t.devices.length, 0), events: since ? eventsSince(since) : [] };
        if (u.searchParams.get('lite') === '1') return send(res, 200, { ...base, names: on.map((t) => t.name), ...(u.searchParams.get('urls') === '1' ? { urlSets: [...T.values()].flatMap((t) => [
          { name: t.name, urls: t.urls, at: t.updatedAt || t.createdAt },
          ...['pc', 'mo'].map((dev) => ({ name: t.name + (dev === 'pc' ? ' (PC)' : ' (모바일)'), urls: t.deviceUrls?.[dev], at: t.updatedAt || t.createdAt })),
        ].filter((s) => s.urls?.length)) } : {}) });
        kickPos();
        const list = [...T.values()].sort((a, b) => b.createdAt - a.createdAt);
        if (u.searchParams.get('view') === 'poll') return send(res, 200, { ...base, ...pollView(list, u.searchParams, now) });
        return send(res, 200, { ...base, trackers: list.map((t) => view(t)) });
      }
      if (p === '/api/pl/track/points') {
        const t = get(u.searchParams.get('id')), key = String(u.searchParams.get('key') || ''), dev = u.searchParams.get('dev') === 'mo' ? 'mo' : 'pc';
        const [a, z] = rangeOf(u.searchParams.get('range') || 'today');
        const pts = readPoints(t.id, a, z, (q) => q[1] === key && q[2] === dev).map((q) => [q[0], q[3]]);
        return send(res, 200, { from: a, to: z, pts, bids: (t.bids || []).filter((b) => b.key === key && (b.dev === dev || b.dev === 'both') && b.at >= a && b.at <= z) });
      }
      if (p === '/api/pl/track/xlsx') {
        const t = get(u.searchParams.get('id'));
        const buf = xlsx(t, u.searchParams.get('range') || '7d');
        res.writeHead(200, { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent('순위추적_' + t.name.replace(/[\\/:*?"<>|]/g, '_') + '.xlsx')}`, 'Cache-Control': 'no-store' });
        return res.end(buf);
      }
      if (p === '/api/pl/track/report') {
        // 입찰 조정 현황 엑셀 (사용자 양식). id=all 이면 추적마다 시트
        const idq = u.searchParams.get('id') || '', now = Date.now();
        const list = idq === 'all' ? [...T.values()].sort((a, b) => b.createdAt - a.createdAt) : [get(idq)];
        const f0 = parseDay(u.searchParams.get('from')), t0 = parseDay(u.searchParams.get('to'));
        const to = t0 == null ? now : Math.min(now, t0 + 86400000 - 1), all = u.searchParams.get('all') !== '0';
        const sheets = list.map((t) => {
          const from = f0 ?? dayStart(Math.min(t.createdAt || now, ...(t.bids || []).map((b) => b.at)));
          const pts = from <= to ? readPoints(t.id, from - 86400000, now) : []; // 끝날 늦게 바꾼 것도 다음 확인 순위를 쓰도록 지금까지 읽음
          return { name: t.name, title: `${t.name} 키워드 입찰 조정 현황`, ...bidReport(t, pts, { from, to, all }) };
        });
        const buf = buildBidXlsx(sheets, { updated: now });
        const nm = idq === 'all' ? '전체' : list[0].name.replace(/[\\/:*?"<>|]/g, '_');
        res.writeHead(200, { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent('입찰조정현황_' + nm + '_' + ymd(now, '') + '.xlsx')}`, 'Cache-Control': 'no-store' });
        return res.end(buf);
      }
      if (req.method !== 'POST') return send(res, 405, { error: 'POST로 보내주세요' });
      const b = await readBody(req);
      if (p === '/api/pl/track/save') {
        const old = b.id ? get(b.id) : null;
        const v = cleanTracker(b, old);
        if (old) {
          if (Array.isArray(b.baseKeys)) {
            const before = new Set(b.baseKeys), after = new Set(v.items.map(i => i.key));
            if (old.items.some(i => !before.has(i.key) && !after.has(i.key))) throw new Error('설정을 연 뒤 키워드가 추가됐어요. 새 키워드를 지우지 않도록 설정을 다시 열어 주세요.');
          }
          // 바뀐 기기의 최신 순위만 새로 확인. 다른 기기의 상태와 전체 과거 기록은 유지.
          const changed = ['pc', 'mo'].filter((dev) => v.devices.includes(dev) !== old.devices.includes(dev) || !sameUrls(urlsFor(v, dev), urlsFor(old, dev)));
          Object.assign(old, v);
          for (const key of Object.keys(old.last || {})) if (changed.includes(key.split('|').at(-1))) delete old.last[key];
          if (old.on) { old.nextAt = 0; if (old.sched.mode === 'for') old.endAt = (old.startedAt || Date.now()) + old.sched.minutes * 60000; else old.endAt = null; }
          if (b.start && !old.on) start(old); else save(old, true);
          fetchPos(old).catch(() => {}); // 새로 넣은 키워드의 평균 입찰가
          return send(res, 200, { id: old.id });
        }
        if (T.size >= 20) throw new Error('추적은 20개까지 만들 수 있어요. 안 쓰는 추적을 지워 주세요');
        const now = Date.now();
        const t = { id: 'tr' + now + Math.random().toString(36).slice(2, 6), ...v, on: false, createdAt: now, updatedAt: now, last: {}, bids: [], focus: {}, events: [] };
        T.set(t.id, t); recent.set(t.id, new Map());
        if (b.start) start(t); else save(t, true);
        if (t.saveErr) { T.delete(t.id); throw new Error('추적을 저장하지 못했어요: ' + t.saveErr); }
        fetchPos(t).catch(() => {});
        return send(res, 200, { id: t.id });
      }
      if (p === '/api/pl/track/add-keywords') {
        const t = get(b.id), { items, skipped } = addedKeywords(t, b.keywords);
        if (items.length) {
          const before = t.items;
          t.items = [...before, ...items];
          // 현재 바퀴는 이미 고른 목록으로 끝내고, 새 키워드는 다음 바퀴부터 확인.
          // 추적 시간, 진행 상태, 순위 및 입찰 기록에는 손대지 않음.
          save(t, true);
          if (t.saveErr) {
            const error = t.saveErr;
            t.items = before;
            save(t); // 진행 상태의 저장을 다시 예약
            throw new Error('키워드를 저장하지 못했어요. 다시 시도해 주세요: ' + error);
          }
        }
        return send(res, 200, { added: items.length, skipped, total: t.items.length, on: !!t.on });
      }
      if (p === '/api/pl/track/batch') {
        const { action, ids } = b || {};
        if (!['start', 'stop', 'delete'].includes(action) || !Array.isArray(ids) || !ids.length || ids.length > 20 || ids.some(id => typeof id !== 'string' || !okId(id))) {
          throw new Error('일괄 동작과 추적을 올바르게 골라 주세요.');
        }
        // 확인 창에 없던 ID를 추가하지 않음. 누군가 목록을 바꿨다면 아무 작업도 하지 않음.
        const chosen = [...new Set(ids)].map(id => T.get(id));
        if (chosen.some(t => !t)) throw Object.assign(new Error('이미 삭제된 추적이 있어요. 목록을 다시 확인해 주세요.'), { status: 409 });
        const changed = [], unchanged = [], failed = [];
        for (const t of chosen) {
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
      if (p === '/api/pl/track/start') { const t = get(b.id); if (!t.on) start(t); return send(res, 200, { ok: true }); }
      if (p === '/api/pl/track/stop') { const t = get(b.id); if (t.on) stop(t); return send(res, 200, { ok: true }); }
      if (p === '/api/pl/track/now') {
        const t = get(b.id);
        if (!t.on) throw new Error('추적이 멈춰 있어요. [시작]을 먼저 눌러 주세요');
        if (t.waiting) throw new Error(t.note || '지금은 추적 시간이 아니에요');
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
        const t = get(b.id);
        const keys = new Set((Array.isArray(b.keys) ? b.keys : []).map(String));
        const its = t.items.filter((i) => keys.has(i.key));
        if (!its.length) throw new Error('키워드를 골라 주세요');
        const out = { target: 0, on: 0, bids: 0, skipped: [], focus: '' };
        if (b.target && typeof b.target === 'object') {
          for (const dev of ['pc', 'mo']) {
            if (!(dev in b.target) || !t.devices.includes(dev)) continue;
            const v = b.target[dev], n = v === '' || v == null ? null : Math.round(Number(v));
            if (n != null && !(n >= 1 && n <= 25)) throw new Error('목표 순위는 1~25 사이로 넣어 주세요');
            touch(t); // 뒤의 기기/입찰가 검증이 실패해도 먼저 바꾼 값은 화면에 반영
            for (const it of its) {
              it.target = { ...(it.target || {}), [dev]: n };
              const L = t.last?.[it.key + '|' + dev]; if (L) { L.state = null; L.cand = null; L.candN = 0; }
              out.target++;
            }
          }
        }
        if (typeof b.on === 'boolean') {
          touch(t);
          for (const it of its) { if ((it.on !== false) !== b.on) out.on++; it.on = b.on; if (!b.on && t.focus) delete t.focus[it.key]; }
          if (b.on && out.on && t.on && !t.waiting && !t.inRound) t.nextAt = 0; // 다시 켠 키워드는 바로 확인
        }
        if (b.bid && typeof b.bid === 'object') {
          const mode = b.bid.mode, note = String(b.bid.note || '').trim().slice(0, 100), now = Date.now(), add = [];
          for (const it of its) {
            if (mode === 'fixed') { const v = won(b.bid.value); if (v == null) throw new Error('입찰가를 넣어 주세요'); add.push({ at: now, key: it.key, dev: 'both', bid: v, note }); continue; }
            for (const dev of t.devices) {
              const n = mode === 'target' ? it.target?.[dev] : Math.round(Number(b.bid.rank));
              const v = n && n <= MAXN[dev] ? t.pos?.data?.[it.key]?.[dev]?.[n - 1] ?? null : null;
              if (v == null) { out.skipped.push(`${it.kw} · ${DEVN[dev]}${!n ? ' (목표 없음)' : n > MAXN[dev] ? ` (${DEVN[dev]} 평균 입찰가는 ${MAXN[dev]}위까지)` : ' (평균 입찰가 없음)'}`); continue; }
              add.push({ at: now, key: it.key, dev, bid: v, note: note || `${mode === 'target' ? '목표 ' : ''}${n}위 평균 입찰가` });
            }
          }
          t.bids = [...(t.bids || []), ...add].slice(-BIDS_MAX);
          if (add.length) t._bidsDirty = true;
          out.bids = add.length;
          const fk = [...new Set(add.map((x) => x.key))];
          if (add.length && b.bid.focus !== false && t.on) {
            if (fk.length <= 5) { // 몇 개면 20분 동안 1분마다
              t.focus = t.focus || {};
              for (const k of fk) { const devs = [...new Set(add.filter((x) => x.key === k).map((x) => x.dev))]; t.focus[k] = { until: Date.now() + FOCUS_MS, next: 0, dev: devs.length === 1 ? devs[0] : 'both' }; }
              out.focus = 'focus';
            } else if (!t.waiting && !t.inRound) { t.nextAt = 0; out.focus = 'round'; } // 많으면 바로 한 바퀴
          }
        }
        save(t, true);
        return send(res, 200, out);
      }
      if (p === '/api/pl/track/notify') { const t = get(b.id); t.notify = !!b.on; save(t, true); return send(res, 200, { ok: true }); }
      if (p === '/api/pl/track/target') {
        const t = get(b.id), it = t.items.find((i) => i.key === b.key);
        if (!it) throw new Error('없는 키워드예요');
        const dev = b.dev === 'mo' ? 'mo' : 'pc', n = b.value === '' || b.value == null ? null : Math.round(Number(b.value));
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
        const bid = b.bid === '' || b.bid == null ? null : Math.round(Number(String(b.bid).replace(/[^\d.]/g, '')));
        if (bid != null && !(bid >= 0 && bid <= 100000)) throw new Error('입찰가는 0~100,000원 사이로 넣어 주세요');
        const dev = ['pc', 'mo'].includes(b.dev) ? b.dev : 'both';
        const e = { at: Date.now(), key: it.key, dev, bid, note: String(b.note || '').trim().slice(0, 100) };
        t.bids = [...(t.bids || []), e].slice(-BIDS_MAX);
        t._bidsDirty = true;
        let focus = false;
        if (b.focus !== false && t.on) { t.focus = t.focus || {}; t.focus[it.key] = { until: Date.now() + FOCUS_MS, next: 0, dev }; focus = true; }
        save(t, true);
        return send(res, 200, { ok: true, focus });
      }
      if (p === '/api/pl/track/bid-del') {
        const t = get(b.id);
        t.bids = (t.bids || []).filter((x) => !(x.at === Number(b.at) && x.key === b.key));
        t._bidsDirty = true;
        save(t, true);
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

  return { handle, running: () => [...T.values()].filter((t) => t.on).length, _tick: tick, _T: T };
}

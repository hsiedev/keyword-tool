// 파워링크의 검색 페이지·캡처가 공유하는 보호. 외부에서 요청한 대기 시간은 줄이지 않는다.
import fs from 'node:fs';

const SECOND = 1000, WINDOW = 30 * 60 * SECOND, MAX_DATE = 8_640_000_000_000_000;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const clean = () => ({ pauseUntil: 0, failures: 0, lastAt: 0, reason: '', review: false, probe: false });
const reasons = ['rate', 'access', 'service', 'state'];
export const searchHeld = e => e?.code === 'PL_SEARCH_HOLD';
export function retryDeadline(value, at = Date.now()) {
  const raw = String(value ?? '').trim();
  if (!raw) return 0;
  if (/^\d+$/.test(raw)) return Math.min(MAX_DATE, at + Number(raw) * SECOND);
  // Retry-After permits an HTTP date including the historical HTTP date formats.
  if (!/^[a-z]{3,9}[, ]/i.test(raw)) return 0;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) && parsed > at ? parsed : 0;
}
export function restriction(status, text, after) {
  if (status === 403 || /검색 서비스 이용이 (일시적으로 )?제한|비정상적인 (검색|접근)|자동입력 방지/.test(String(text || '').slice(0, 60000))) return 'access';
  if (status === 429) return 'rate';
  if (status === 503 && after) return 'service';
  return '';
}

export function createSearchGuard({ stateFile, readGap, now = Date.now, wait = delay, onError = () => {} } = {}) {
  let s = clean(), last = -Infinity, tail = Promise.resolve();
  if (stateFile) try {
    const v = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    if (v.version !== 1 || ![v.pauseUntil, v.failures, v.lastAt].every(n => Number.isSafeInteger(n) && n >= 0) ||
        (v.reason !== '' && !reasons.includes(v.reason)) || typeof v.review !== 'boolean' || typeof v.probe !== 'boolean') throw new Error('invalid state');
    s = { pauseUntil: v.pauseUntil, failures: v.failures, lastAt: v.lastAt, reason: v.reason, review: v.review || v.probe, probe: false };
  } catch (e) {
    if (e.code !== 'ENOENT') { s.review = true; s.reason = 'state'; onError('검색 보호 상태를 읽지 못해 자동 검색을 멈췄어요.'); }
  }
  function persist() {
    if (!stateFile) return;
    const tmp = stateFile + '.tmp';
    try { fs.writeFileSync(tmp, JSON.stringify({ version: 1, ...s }), 'utf8'); fs.renameSync(tmp, stateFile); }
    catch { s.review = true; s.probe = false; onError('검색 보호 상태를 저장하지 못해 자동 검색을 멈췄어요.'); }
  }
  const gap = () => Math.max(500, Number(readGap?.()) || 1200) + 150;
  function snapshot() {
    const waiting = s.pauseUntil > now();
    return { mode: s.review ? 'review' : waiting ? 'wait' : s.probe ? 'probe' : 'ready',
      pauseUntil: waiting ? s.pauseUntil : 0, reason: s.reason, failures: s.failures, lastAt: s.lastAt, gapMs: gap(), canResume: s.review && !waiting };
  }
  function heldError(v = snapshot()) {
    const msg = v.mode === 'review' ? '네이버 검색 제한으로 자동 검색을 멈췄어요. 검색이 정상인지 확인한 뒤 [검색 재개]를 눌러 주세요.' : '네이버 응답에 따라 검색을 잠시 쉬고 있어요.';
    return Object.assign(new Error(msg), { code: 'PL_SEARCH_HOLD', status: 409 });
  }
  function available() {
    const v = snapshot();
    if (v.mode === 'review' || v.mode === 'wait') throw heldError(v);
  }
  function onResponse(status, text, retryAfter) {
    const why = restriction(status, text, retryAfter);
    if (why) {
      const at = now();
      s.failures = s.failures && at - s.lastAt <= WINDOW ? Math.min(s.failures + 1, 100) : 1;
      // 차단 화면 또는 반복 제한은 기다리는 것만으로 자동 재개하지 않는다.
      s.review = s.review || s.probe || why === 'access' || s.failures >= 2;
      s.probe = false; s.lastAt = at; s.reason = why;
      s.pauseUntil = Math.max(s.pauseUntil, at + Math.min(600, 60 * 2 ** (s.failures - 1)) * SECOND, retryDeadline(retryAfter, at));
      persist(); throw heldError();
    }
    if (s.probe && status >= 200 && status < 300) { s.probe = false; persist(); }
  }
  // 공용 큐: 캡처의 최상위 페이지 요청과 순위 조회를 동시에 보내지 않음.
  // 제한 상태에서는 기다리는 요청을 쌓지 않고 호출자에 상태를 돌려줌.
  function run(stop, operation) {
    const job = tail.then(async () => {
      const gapMs = gap();
      for (;;) {
        if (stop?.()) throw new Error('STOP');
        available();
        const left = last + gapMs - now();
        if (left <= 0) break;
        await wait(Math.min(left, 250));
      }
      last = now();
      try { return await operation(); }
      catch (e) {
        if (s.probe && !searchHeld(e) && e.message !== 'STOP') {
          s.probe = false; s.review = true; persist(); throw heldError();
        }
        throw e;
      }
    });
    tail = job.catch(() => {});
    return job;
  }
  function requestResume(confirmed) {
    const v = snapshot();
    if (v.mode !== 'review') return v;
    if (confirmed !== true) throw new Error('네이버 검색이 정상으로 돌아왔는지 먼저 확인해 주세요.');
    if (!v.canResume) throw heldError(v);
    s.review = false; s.probe = true;
    persist();
    return snapshot();
  }
  return { snapshot, available, onResponse, run, requestResume };
}

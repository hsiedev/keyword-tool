import { trendWindow, assessTrend } from './search-trend.mjs';

const SIZE = 5, MAX_KEYS = 1000;
const TTL = 12 * 3600000, MAX_CACHE = 2500;
const comparable = s => typeof s === 'string' ? s.normalize('NFKC').toLowerCase().replace(/\s+/g, '') : '';
const stop = signal => { if (signal?.aborted) throw signal.reason || new Error('중지했어요'); };

export function createTrendQuery({ scope, series, volume, now = Date.now }) {
  let active = false, savedScope = '';
  const cache = new Map();
  return async function query(body, emit, signal) {
    const key = scope();
    if (!key) throw new Error('검색어 트렌드 API 연결이 필요해요. 설정 > API 설정에서 확인해 주세요.');
    if (!Array.isArray(body.keywords) || !body.keywords.length || body.keywords.length > MAX_KEYS) throw new Error('한 번에 1~1,000개 키워드를 확인할 수 있어요.');
    if (active) throw new Error('다른 화면에서 검색 추세를 확인 중이에요. 완료 뒤 다시 시도해 주세요.');
    const keywords = [...new Set(body.keywords.map(s => typeof s === 'string' ? s.replace(/\s+/g, '') : ''))];
    if (keywords.some(s => !s || s.length > 100 || /[\u0000-\u001f\u007f]/.test(s))) throw new Error('빈 키워드나 100자 넘는 키워드는 조회할 수 없어요.');
    if (key !== savedScope) { cache.clear(); savedScope = key; }
    const wantedVolume = new Set((Array.isArray(body.wantVolume) ? body.wantVolume : []).slice(0,MAX_KEYS));
    const window = trendWindow(now());
    const { startDate, endDate } = window;
    let done = 0, failed = 0, pending = 0, strikes = 0, halted = '';
    const total = keywords.length;
    const noMatch = () => ({...assessTrend([], window), reason:'네이버가 이 키워드의 월별 데이터를 돌려주지 않았어요.'});
    active = true;
    try {
      for (let i = 0; i < total; i += SIZE) {
        stop(signal);
        if (key !== scope()) throw new Error('조회 중 API 설정이 바뀌었어요. 다시 확인해 주세요.');
        const group = keywords.slice(i, i + SIZE), results = new Map(), newKeys = [];
        for (const kw of group) {
          const k = endDate + '|' + kw, hit = cache.get(k);
          if (hit && now()-hit.t < TTL) results.set(kw, hit.result);
          else { cache.delete(k); newKeys.push(kw); }
        }
        if (newKeys.length) {
          try {
            const keywordGroups = newKeys.map((kw, j) => ({ groupName:'candidate-' + j, keywords:[kw] }));
            const upstream = await series({ startDate, endDate, timeUnit:'month', keywordGroups }, signal);
            stop(signal);
            if (!upstream || upstream.startDate !== startDate || upstream.endDate !== endDate || upstream.timeUnit !== 'month' || !Array.isArray(upstream.results)) throw new Error('invalid response');
            if(key !== scope()) throw new Error('configuration changed');
            const checkedAt = new Date(now()).toISOString();
            for (const [j, kw] of newKeys.entries()) {
              const rows = upstream.results.filter(r => r?.title === keywordGroups[j].groupName);
              const item = rows.length === 1 ? rows[0] : null;
              const matched = Array.isArray(item?.keywords) && item.keywords.length === 1 && comparable(item.keywords[0]) === comparable(kw) && Array.isArray(item.data);
              const result = { version:1, startDate, endDate, checkedAt, ...(matched ? assessTrend(item.data, window) : noMatch()) };
              results.set(kw, result);
              if (matched && result.trend !== 'unknown') {
                cache.set(endDate+'|'+kw, {t:now(), result});
                if (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value);
              }
            }
            strikes = 0;
          } catch (err) {
            stop(signal);
            strikes++;
            const detail = String(err?.message || '');
            if (/\b(?:401|403)\b/.test(detail)) halted = '검색어 트렌드 API 인증 또는 이용 권한을 확인해 주세요.';
            else if (/\b429\b|호출 한도/.test(detail)) halted = '네이버 검색어 트렌드 API 호출 한도에 닿았어요. 잠시 뒤 다시 시도해 주세요.';
            else if (strikes >= 3) halted = '네이버 조회가 연속으로 실패해 남은 조회를 멈췄어요. 잠시 뒤 다시 시도해 주세요.';
            failed += newKeys.length;
            for (const kw of newKeys) results.set(kw, null);
          }
        }
        const needVolume=group.filter(kw=>results.get(kw)?.trend!=='unknown'&&results.get(kw)&&wantedVolume.has(kw));
        let observed=new Map();
        if(volume && needVolume.length) try { observed=await volume(needVolume,signal)||observed; } catch { stop(signal); }
        stop(signal);
        const rows = group.map(kw => ({ keyword:kw, data:results.get(kw)||null, volume:observed.get(kw)||null }));
        emit('rows', {rows});
        done += group.length;
        emit('progress', {done, total});
        if (halted) { pending = total - done; break; }
      }
      return { total, done, failed, pending, halted, startDate, endDate };
    } finally { active = false; }
  };
}

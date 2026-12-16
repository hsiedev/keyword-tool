// 순위 추적만 사용하는 공개 광고 목록 조회. 광고 클릭, 캡처, 분석 작업은 하지 않는다.
import fs from 'node:fs';
import path from 'node:path';
import Creative from './public/pl-creative-rules.js';
import { createSearchGuard, searchHeld } from './powerlink-search-guard.mjs';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const UA_PC = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';
export const UA_MO = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const DEV = { pc: { more: q => `https://ad.search.naver.com/search.naver?where=ad&query=${q}`, ua: UA_PC }, mo: { more: q => `https://m.ad.search.naver.com/search.naver?where=m_expd&query=${q}`, ua: UA_MO } };
// ---------------------------------------------------------------- 내 광고 찾기 (URL 비교)
export const normUrl = (u) => String(u || '').trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/[?#].*$/, '').replace(/\/+$/, '').replace(/^www\./, '');
const hostOf = (n) => n.split('/')[0];
const bareHost = (h) => h.replace(/^(www|m|mobile)\./, '');
export function regDomain(h) {
  const p = h.split('.');
  if (p.length <= 2) return h;
  const tld = p[p.length - 1], sld = p[p.length - 2];
  if (tld.length === 2 && /^(co|or|go|ac|ne|re|pe|ms|hs|es|kg|sc|com|net|org|gov|edu)$/.test(sld)) return p.slice(-3).join('.');
  return p.slice(-2).join('.');
}
// 3: 주소+경로 일치(한쪽 경로가 다른 쪽의 같은 경로이거나 그 아래) · 2: 같은 주소(경로 다름) · 1: 같은 도메인(하위 주소 다름) · 0: 다름
// 경로는 '/' 경계에서만 앞부분 일치로 봐요: /product = /product/ = /product/a, /product ≠ /product2026 (감사 R01)
const underPath = (base, p) => p === base || p.startsWith(base + '/');
export function matchScore(display, target) {
  const d = normUrl(display), t = normUrl(target);
  if (!d || !t) return 0;
  const dh = hostOf(d), th = hostOf(t), dp = d.slice(dh.length), tp = t.slice(th.length);
  if (bareHost(dh) === bareHost(th)) return !dp || !tp || underPath(dp, tp) || underPath(tp, dp) ? 3 : 2;
  return regDomain(dh) === regDomain(th) ? 1 : 0;
}
export const MATCH_LABEL = { 3: '주소 일치', 2: '같은 주소 · 경로 다름', 1: '같은 도메인만' };
// ads: [{rank, display}] → 가장 잘 맞는 광고 (점수 높은 것, 같으면 순위 높은 것)
export function findMine(ads, targets) {
  let best = null;
  for (const a of ads) {
    const s = Math.max(0, ...targets.map((t) => matchScore(a.display, t)));
    if (s && (!best || s > best.score || (s === best.score && a.rank < best.rank))) best = { rank: a.rank, display: a.display, score: s };
  }
  return best;
}

// 순위 추적은 다음 입찰 판단에 쓰이므로 약한 도메인 매칭으로 순위를 확정하지 않음.
function trackerUrl(raw) {
  try {
    const value = String(raw ?? '').trim();
    if (!value) return null;
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : 'https://' + value);
    if (!/^https?:$/.test(u.protocol) || u.username || u.password) return null;
    u.searchParams.sort();
    return { host: u.hostname.replace(/^www\./, ''), port: u.port, path: u.pathname.replace(/\/+$/, ''), query: u.searchParams.toString(), anchor: u.hash };
  } catch { return null; }
}
const byCreative = opts => Object.hasOwn(opts || {}, 'creativeIds');
export function trackedMatch(ads, urls, opts) {
  if (byCreative(opts)) {
    if (!Array.isArray(opts.creativeIds) || !opts.creativeIds.length || !opts.creativeIds.every(Creative.validAdId)) return { me: null, unsure: '검증된 소재 ID가 없어요. 소재 RAW를 다시 확인해 주세요.' };
    if (ads.some(a => a.conflict)) return { me: null, unsure: '같은 순위의 소재 ID 정보가 서로 달라 확정하지 못했어요.' };
    const ids = new Set(opts.creativeIds);
    const matches = ads.filter(ad => ids.has(ad.adId));
    if (matches.length === 1) return { me: { ...matches[0], score: 3 }, unsure: '' };
    if (matches.length > 1) return { me: null, unsure: '소재 ID가 일치하는 광고가 여러 개라 순위를 확정하지 못했어요.' };
    return { me: null, unsure: '' };
  }
  const targets = urls.map(trackerUrl).filter(Boolean);
  const exact = ads.filter(ad => {
    const d = trackerUrl(ad.display);
    return d && targets.some(t => d.host === t.host && d.port === t.port && (!t.path || d.path === t.path) && (!t.query || d.query === t.query) && (!t.anchor || d.anchor === t.anchor));
  });
  if (exact.length === 1) return { me: { ...exact[0], score: 3 }, unsure: '' };
  if (exact.length > 1) return { me: null, unsure: '대상 주소와 일치하는 광고가 여러 개라 어느 광고인지 확정하지 못했어요.' };
  if (!targets.length || findMine(ads, urls)) return { me: null, unsure: '주소 일부만 같아 내 광고로 확정하지 못했어요. PC·모바일 광고 표시 주소를 확인해 주세요.' };
  return { me: null, unsure: '' };
}

// ---------------------------------------------------------------- 광고 목록 읽기 (HTML)
const unent = (s) => s.replace(/&quot;/g, '"').replace(/&#x3D;/g, '=').replace(/&#x2F;/g, '/').replace(/&amp;/g, '&').replace(/&#39;/g, "'");
// data-nlog-params 의 cr_rank_legacy(순위) · display_url(표시 URL) · ad_id(nad-a001-01 = 파워링크, -03 = 파워컨텐츠는 제외)
export function parseAds(html) {
  const out = new Map();
  const re = /data-nlog-params=(?:'([^']*)'|"([^"]*)")/g;
  let m;
  while ((m = re.exec(html))) {
    const raw = m[1] ?? m[2];
    if (!raw.includes('cr_rank_legacy')) continue;
    let j; try { j = JSON.parse(unent(raw)); } catch { continue; }
    const id = String(j.ad_id || j.gdid || '');
    if (id && !id.startsWith('nad-a001-01')) continue;
    const rank = Number(j.cr_rank_legacy);
    if (!Number.isSafeInteger(rank) || rank < 1) continue;
    // gdid는 종류 필터의 보조값으로만 사용. 확정 소재 ID는 공개 ad_id에서만 읽어요.
    const adId = Creative.validAdId(j.ad_id) ? j.ad_id : '';
    const display = String(j.display_url || '').replace(/^https?:\/\//, '');
    const old = out.get(rank);
    if (!old) out.set(rank, { rank, display, ...(adId ? {adId} : {}) });
    else if (!old.conflict) {
      if ((old.adId && adId && old.adId !== adId) || (!old.adId && adId && old.display && display && old.display !== display)) old.conflict = true;
      else if (!old.adId && adId) old.adId = adId;
    }
  }
  return [...out.values()].sort((a, b) => a.rank - b.rank);
}
// Mobile search shows only the first page in the initial HTML. Read the same
// advertised continuation as the public More button, only when no match was found.
const MAX_TRACK_PAGES = 4;
const htmlAttr = (tag, name) => {
  const m=new RegExp('(?:^|\\s)'+name+'\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\')','i').exec(tag||'');
  return m ? unent(m[1]??m[2]).replace(/&#0*38;|&#x0*26;/ig,'&') : null;
};
const numberText = v => /^\d{1,5}$/.test(v||'') ? Number(v) : null;
function mobilePage(html) {
  const list=/<!--!\s*ad-list\s*-->([\s\S]*?)<!--!\s*\/\/ad-list\s*-->/i.exec(html)?.[1];
  const main=/<div\b[^>]*\sid=["']ct["'][^>]*>/i.exec(html)?.[0];
  const more=/<a\b[^>]*\sid=["']_get_more["'][^>]*>/i.exec(html)?.[0];
  const pageSize=numberText(htmlAttr(more,'data-page-size'));
  const counts=[numberText(htmlAttr(main,'data-adcount')),numberText(htmlAttr(more,'data-total')),
    numberText(/\bid=["']_total_count["'][^>]*>\s*(\d+)\s*</i.exec(html)?.[1])].filter(v=>v!=null);
  const total=counts.length&&counts.every(n=>n===counts[0]) ? counts[0] : null;
  return { ads:list==null?[]:parseAds(list), list:list!=null, total, pageSize, next:htmlAttr(more,'data-more-ads-url') };
}
function safeMobilePage(first, path, page) {
  if (!path || !path.startsWith('/') || path.startsWith('//')) return null;
  let next;
  try { next=new URL(path,first); } catch { return null; }
  if (next.origin!==first.origin || next.pathname!==first.pathname || next.username || next.password || next.hash) return null;
  for (const [k,v] of first.searchParams) {
    if (!next.searchParams.has(k)) next.searchParams.set(k,v);
    if (next.searchParams.getAll(k).length!==1 || next.searchParams.get(k)!==v) return null;
  }
  next.searchParams.set('page',String(page));
  return next.href;
}
export async function trackMobileRank(url, targets, load, stop = () => false, opts) {
  const first = new URL(url), creative = byCreative(opts);
  let page = mobilePage(await load(first.href,false));
  const expected=page.total, route=page.next, step=page.pageSize;
  const ads=new Map();
  const result=(me,coverage,reason='')=>({rank:me?.rank??null,total:ads.size,listed:expected,display:me?.display||'',score:me?.score||0,...(me?.adId?{adId:me.adId}:{}),coverage,reason});
  const incomplete=reason=>result(null,'partial',reason);
  for(let i=1;i<=MAX_TRACK_PAGES;i++){
    if(stop())throw new Error('STOP');
    const start=ads.size+1;
    const consecutive=page.ads.every((a,j)=>a.rank===start+j);
    if(i>1&&(!page.list||!page.ads.length||!consecutive||page.total!==expected||start-1+page.ads.length>expected))return incomplete('다음 광고 목록이 이전 목록과 이어지지 않아요.');
    for(const ad of page.ads) if(!ads.has(ad.rank)) ads.set(ad.rank,ad);
    const { me, unsure } = trackedMatch([...ads.values()], targets, opts);
    if (me) return result(me, 'found');
    if (unsure) return result(null, 'ambiguous', unsure); // 검증 실패를 미노출로 보지 않음
    if(!page.list||!page.ads.length||!consecutive||[...ads.values()].some(a=>creative?!a.adId:!a.display))return incomplete(creative?'광고 순위나 소재 ID를 모두 읽지 못했어요.':'광고 순위나 표시 URL을 모두 읽지 못했어요.');
    if(expected==null||page.total!==expected||ads.size>expected)return incomplete('네이버 목록의 전체 개수를 확인하지 못했어요.');
    if(ads.size===expected)return result(null,'complete');
    if(!step||step>100||page.ads.length!==step)return incomplete('다음 광고 목록이 이전 목록과 이어지지 않아요.');
    if(i===MAX_TRACK_PAGES)return incomplete('한 번에 확인하는 페이지 한도에 도달했어요.');
    const next=safeMobilePage(first,route,i+1);
    if(!next)return incomplete('다음 광고 페이지 주소를 확인하지 못했어요.');
    try { page=mobilePage(await load(next,true)); }
    catch(e){if (searchHeld(e)) throw e; if(e?.message==='STOP'||stop())throw new Error('STOP');return incomplete('네이버의 다음 광고 목록을 가져오지 못했어요.');}
  }
  return incomplete('광고 목록 확인을 끝내지 못했어요.');
}

export function createRankLookup({ root, readGap }) {
  fs.mkdirSync(root, { recursive: true });
  const guard = createSearchGuard({ stateFile: path.join(root, 'search-guard.json'), readGap, onError: msg => console.error('[순위 추적] ' + msg) });
  async function getHtml(url, ua, stop = () => false, followMore = false) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await guard.run(stop, async () => {
          const r = await fetch(url, { signal: AbortSignal.timeout(20000), ...(followMore ? { redirect: 'error' } : {}), headers: { 'User-Agent': ua, 'Accept-Language': 'ko-KR,ko;q=0.9', Accept: 'text/html,application/xhtml+xml', Referer: 'https://www.naver.com/' } });
          const retryAfter = r.headers?.get?.('Retry-After');
          let h;
          // 429에도 자동입력 방지 화면이 함께 올 수 있어 분리하지 않고 판정.
          try { h = await r.text(); }
          catch (e) { guard.onResponse(r.status, '', retryAfter); throw e; }
          guard.onResponse(r.status, h, retryAfter);
          if (stop()) throw new Error('STOP');
          if (!r.ok) throw Object.assign(new Error(`네이버가 오류 페이지를 줬어요 (${r.status})`), { retry: r.status >= 500 });
          return h;
        });
      } catch (e) {
        if (searchHeld(e) || e.message === 'STOP' || followMore || attempt >= 1 || e.retry === false) throw e;
        await sleep(2000); // 일반 네트워크·일시 서버 오류만 한 번 더
      }
    }
  }
  async function rankOnce(kw, urls, dev = 'pc', stop = () => false, opts) {
    const D = DEV[dev] || DEV.pc, url=D.more(encodeURIComponent(kw)), creative=byCreative(opts);
    if(dev==='mo') return trackMobileRank(url,urls,(u,next)=>getHtml(u,D.ua,stop,next),stop,opts);
    const ads = parseAds(await getHtml(url, D.ua, stop)), { me, unsure } = trackedMatch(ads, urls, opts);
    if (unsure) return { rank: null, total: ads.length, coverage: 'ambiguous', reason: unsure };
    const missing=creative&&ads.some(a=>!a.adId);
    const partial=!me&&(ads.length>=25||missing||ads.some((a,i)=>a.rank!==i+1||(!creative&&!a.display)));
    return { rank:me?.rank??null,total:ads.length,display:me?.display||'',score:me?.score||0,...(creative&&me?.adId?{adId:me.adId}:{}),coverage:me?'found':partial?'partial':'complete',reason:partial?(missing?'광고 목록에서 일부 소재 ID를 읽지 못했어요.':'PC 더보기의 확인 범위 안에서 찾지 못했어요.'):'' };
  }
  async function handle(req, res, u, readBody, send) {
    if (u.pathname !== '/api/pl/search-guard') return send(res, 404, { error: '없는 주소예요' });
    if (req.method === 'GET') return send(res, 200, guard.snapshot());
    if (req.method !== 'POST') return send(res, 405, { error: 'POST로 보내주세요' });
    try {
      const b = await readBody(req);
      return send(res, 200, guard.requestResume(b?.confirmed));
    } catch (e) { return send(res, e.status || 400, { error: e.message }); }
  }
  return { handle, rankOnce, limiter: guard.snapshot };
}

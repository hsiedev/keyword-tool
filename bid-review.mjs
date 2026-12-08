import { createHmac, randomBytes } from 'node:crypto';

export const BID_REVIEW_ROUTE = '/api/bid-review/position3';
export const MAX_REVIEW_KEYS = 50;
const DEVICES = [['PC','pc'],['MOBILE','mobile']];
const RANK = 3;
const requestKey = v => typeof v === 'string' && !/[\x00-\x1f\x7f\ufffd]/.test(v) ? v.normalize('NFC').replace(/\s+/g,'') : '';
const keywordKey = v => requestKey(v).toLowerCase();
const error = (status, message) => Object.assign(new Error(message), {status});
const validBid = amount => Number.isSafeInteger(amount) && amount > 0;

export function parsePosition3(response, device, allowed) {
  if (!Array.isArray(response?.estimate) || (response.device != null && response.device !== device)) {
    throw error(502,'네이버 3순위 입찰가 응답 형식이 달라요.');
  }
  const counts = new Map(), bids = new Map();
  for (const item of response.estimate) {
    if (item?.position !== RANK || (item.device != null && item.device !== device)) continue;
    const k = keywordKey(item.keyword);
    if (!allowed.has(k)) continue; // Do not infer identity from array index or from a similar keyword.
    counts.set(k,(counts.get(k) || 0)+1);
    if (counts.get(k) === 1 && validBid(item.bid)) bids.set(k,item.bid);
    else bids.delete(k);
  }
  return bids;
}

export function createBidAccountBinding() {
  const secret = randomBytes(32);
  return id => createHmac('sha256',secret).update(id).digest('hex');
}

export function createBidReview({ adRequest, accountId, readBody, bindingFor = createBidAccountBinding() }) {
  const current = () => String(accountId() || '');
  let active = false;
  const scopeError = () => error(409,'조회 중 검색광고 계정이 바뀌었어요. 엑셀 받기를 다시 눌러 주세요.');
  const cleanError = e => e?.status === 429 ? 'rate' : [401,403].includes(e?.status) ? 'auth' : 'unavailable';
  return async function bidReview(req,res,send) {
    res.setHeader('Cache-Control','no-store');
    if (req.method !== 'POST') { res.setHeader('Allow','POST'); return send(res,405,{error:'이 주소에서는 입찰가 조회 요청만 받아요.'}); }
    if (req.headers['sec-fetch-site'] === 'cross-site') return send(res,403,{error:'다른 사이트의 입찰가 조회를 막았어요.'});
    const ctl = new AbortController(), onClose = () => ctl.abort();
    res.once('close',onClose);
    let owned = false;
    try {
      const input = await readBody(req);
      if (!Array.isArray(input?.keywords) || input.keywords.length < 1 || input.keywords.length > MAX_REVIEW_KEYS) throw error(400,`키워드를 한 번에 ${MAX_REVIEW_KEYS}개까지 보낼 수 있어요.`);
      const selected = new Map();
      for (const value of input.keywords) {
        const key = requestKey(value);
        if (!key || key.length > 120) throw error(400,'3순위 입찰가를 조회할 키워드 형식을 확인해 주세요.');
        const id = keywordKey(key);
        if (!selected.has(id)) selected.set(id,key);
      }
      const account = current();
      if (!account) throw error(503,'네이버 검색광고 API가 연결되지 않았어요.');
      const scope = bindingFor(account);
      if (input.scope != null && input.scope !== scope) throw scopeError();
      if (active) throw error(429,'다른 3순위 입찰가 조회가 진행 중이에요. 잠시 뒤 다시 시도해 주세요.');
      active = owned = true;
      const verifyScope = () => { ctl.signal.throwIfAborted(); if (account !== current()) throw scopeError(); };
      const items = [...selected.values()].map(key=>({key,position:RANK}));
      const rows = new Map([...selected].map(([k,keyword])=>[k,{keyword,pc:null,mobile:null}]));
      const errors = {};
      for (const [device,label] of DEVICES) {
        verifyScope();
        if (errors.pc === 'rate' && label === 'mobile') { errors[label] = 'rate'; break; }
        try {
          const response = await adRequest('POST','/estimate/average-position-bid/keyword',{body:{device,items},signal:ctl.signal,retryRateLimit:false});
          verifyScope();
          for (const [k,bid] of parsePosition3(response,device,selected)) rows.get(k)[label] = bid;
        } catch(e) {
          verifyScope(); // Abort and scope changes must discard the current comparison.
          errors[label] = cleanError(e);
        }
      }
      verifyScope();
      if (!res.destroyed && !res.writableEnded) return send(res,200,{scope,checkedAt:new Date().toISOString(),position:RANK,rows:[...rows.values()],errors});
    } catch(e) {
      if (!ctl.signal.aborted && !res.destroyed && !res.writableEnded) {
        const status = [400,409,413,429,503].includes(e?.status) ? e.status : 502;
        return send(res,status,{error:status===502?'네이버 3순위 입찰가를 조회하지 못했어요.':e.message});
      }
    } finally { if (owned) active = false; res.removeListener('close',onClose); }
  };
}

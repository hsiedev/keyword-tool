// 저장된 순위 추적 정보로만 네이버 입찰가 수정 CSV의 빈 초안을 만든다.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import Creative from './public/pl-creative-rules.js';
import BidRules from './public/bid-rules.js';

const template = new URL('./public/ko_edit_keyword_bid_template.csv', import.meta.url);
const label = { unavailable:'검증한 키워드 ID 없음', excluded:'순위 추적 검수 제외 또는 저장 RAW에서 미확인', conflict:'ID 또는 그룹 정보 충돌', names:'양식에 원문을 안전하게 넣을 수 없는 키워드' };
export const BID_DRAFT_LIMIT = BidRules.MAX_CSV_ROWS;
export function optionalBidGroup(value) {
  if (typeof value !== 'string') throw Error('광고그룹 ID는 직접 입력하거나 비워 두세요.');
  const group = value.trim();
  if (group && !Creative.validGid(group)) throw Error('광고그룹 ID 형식을 확인해 주세요 (grp-a001-01-로 시작). 비워도 저장할 수 있어요.');
  return group;
}
const keyed = (records, id) => {
  const out = new Map();
  for (const r of records) if (Creative.validKid(r[id])) {
    const list = out.get(r[id]) || [];
    list.push(r); out.set(r[id],list);
  }
  return out;
};
export function rawBidDraftRows(scopes, dev, gid) {
  const o = scopes[dev], s = scopes.shared;
  const ownKw = o.keywords.length || o.pairs.length;
  const main = ownKw ? o : s;
  const refs = o.refs.length ? o.refs : ownKw ? [] : s.refs;
  const chosen = gid ? [...main.keywords,...main.pairs].filter(r=>r.gid===gid) : refs;
  const words = new Map();
  for (const r of chosen) if (Creative.key(r.kw) && !words.has(Creative.key(r.kw))) words.set(Creative.key(r.kw), r.kw);
  return [...words.values()];
}
export function rawBidDraftNames(scopes, dev) {
  const byId = keyed([scopes[dev],scopes.shared].flatMap(s=>[...s.keywords,...s.pairs,...s.refs]), 'kid');
  return (id,kw,gid) => {
    const found = byId.get(id) || [];
    if (found.some(r=>Creative.key(r.kw)!==Creative.key(kw) || (gid && r.gid && r.gid!==gid))) return null;
    return found.find(r=>r.gid&&r.gid===gid)?.kw ?? found[0]?.kw ?? kw;
  };
}
export function planBidDraft(candidates, statedGroup, knownGroups = []) {
  const skipped = {}, omit = k => { skipped[k] = (skipped[k] || 0) + 1; };
  const groups = new Set([...knownGroups,...candidates.filter(c=>!c.problem).map(c=>c.gid)].filter(Creative.validGid));
  const manual = statedGroup && ![...groups].some(id=>id!==statedGroup) ? statedGroup : '';
  const rows = [];
  for (const c of candidates) if (c.problem) omit(c.problem); else if (!Creative.validKid(c.id)) omit('unavailable');
  const byId = keyed(candidates.filter(c=>Creative.validKid(c.id)), 'id');
  for (const [id,list] of byId) {
    const viable = list.filter(r=>!r.problem);
    if (!viable.length) continue;
    const identities = new Set(viable.map(r=>Creative.key(r.kw)));
    const gids = new Set(viable.map(r=>r.gid).filter(Boolean));
    if (identities.size!==1 || gids.size>1 || list.some(r=>r.problem==='conflict' || r.kw && !identities.has(Creative.key(r.kw)) || r.gid && gids.size && !gids.has(r.gid))) {
      omit('conflict'); continue;
    }
    const kw = viable.find(r=>r.raw)?.kw ?? viable[0].kw;
    if (!BidRules.bidDraftKeyword(kw)) { omit('names'); continue; }
    const proven = gids.values().next().value || '';
    rows.push({gid:proven || manual,id,kw,manual:!proven && Boolean(manual)});
  }
  const summary = { count:rows.length, parts:Math.ceil(rows.length/BID_DRAFT_LIMIT), noGroup:rows.filter(r=>!r.gid).length,
    manual:rows.filter(r=>r.manual).length, manualMismatch:Boolean(statedGroup && !manual),
    skipped:Object.entries(skipped).map(([key,count])=>({reason:label[key],count})) };
  const version = createHash('sha256').update(JSON.stringify([summary,rows])).digest('hex');
  return { rows, summary, version };
}
export function bidDraftFile(rows, text) {
  if (!text) return BidRules.bidDraftPart(fs.readFileSync(template),rows);
  return Buffer.from('광고그룹ID\t키워드ID\t키워드\t키워드입찰가\r\n'+rows.map(r=>[r.gid,r.id,r.kw,''].join('\t')).join('\r\n')+'\r\n','utf8');
}

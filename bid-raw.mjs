import { createHmac, randomBytes } from 'node:crypto';

const CAMPAIGNS = '/api/bid-raw/campaigns';
const GROUPS = '/api/bid-raw/groups';
const KEYWORDS = '/api/bid-raw/keywords';
const PAGE_SIZE = 1000;
const MAX_PAGES = 100;
const ID = /^(?:cmp|grp|nkw)-[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/;
const validId = (value, prefix) => typeof value === 'string' && value.length <= 128 && value.startsWith(prefix) && ID.test(value);
const text = value => typeof value === 'string' && value.trim() !== '';
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);

class BidRawError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const staleAccount = () => new BidRawError(409, '광고 계정 확인값이 달라졌어요. 캠페인 목록을 다시 불러와 주세요.');
const missingAccount = () => new BidRawError(503, '네이버 검색광고 API가 설정되지 않았어요. 설정에서 연결하거나 RAW 파일을 불러와 주세요.');
const invalidResponse = message => new BidRawError(502, `${message} 일부 결과도 표시하지 않았어요.`);

function currentAccount(options) {
  try {
    const source = options.accountId;
    const value = typeof source === 'function' ? source() : source;
    if (text(value)) return value;
    if (Number.isSafeInteger(value) && value > 0) return String(value);
    return '';
  } catch {
    throw new BidRawError(503, '광고 계정 설정을 확인하지 못했어요. API 설정을 확인하거나 RAW 파일을 불러와 주세요.');
  }
}

function oneParam(params, key) {
  const values = params.getAll(key);
  return values.length === 1 ? values[0] : null;
}

function price(value) {
  const amount = typeof value === 'string' && /^[0-9]{1,16}$/.test(value) ? Number(value) : value;
  return Number.isSafeInteger(amount) && amount > 0 ? amount : null;
}

function rowId(row, field, prefix, label, seen) {
  const id = row?.[field];
  if (!record(row) || !validId(id, prefix)) {
    throw invalidResponse(`네이버 응답에 올바른 ${label} ID가 없어요.`);
  }
  if (seen.has(id)) throw invalidResponse(`네이버 응답에 같은 ${label} ID가 두 번 나왔어요.`);
  seen.add(id);
  return id;
}

function rowText(value, label) {
  if (!text(value)) throw invalidResponse(`네이버 응답에서 ${label}을 확인할 수 없어요.`);
  return value;
}

function scopedId(row, field, requested, message) {
  // A missing parent ID can use the exact official query scope. An explicit
  // parent ID, even if empty, must not get silently replaced by that scope.
  if (!Object.hasOwn(row, field)) return requested;
  if (row[field] !== requested) throw invalidResponse(message);
  return row[field];
}

function campaignRow(row, id) {
  if (!text(row.campaignTp)) throw invalidResponse('네이버 응답에서 캠페인 유형을 확인할 수 없어요.');
  return row.campaignTp === 'WEB_SITE' ? { id, name: rowText(row.name, '캠페인 이름') } : null;
}

function groupRow(row, id, campaign) {
  scopedId(row, 'nccCampaignId', campaign, '네이버 응답에 선택한 캠페인과 다른 광고그룹이 포함됐어요.');
  return { id, name: rowText(row.name, '광고그룹 이름'), bid: price(row.bidAmt) };
}

function keywordRow(row, id, group) {
  const gid = scopedId(row, 'nccAdgroupId', group, '네이버 응답에 선택한 광고그룹과 다른 키워드가 포함됐어요.');
  const kw = rowText(row.keyword, '키워드 이름');
  const bidMode = row.useGroupBidAmt === true ? 'group' : row.useGroupBidAmt === false ? 'keyword' : '';
  return { gid, id, kw, bid: bidMode === 'keyword' ? price(row.bidAmt) : null, bidMode };
}

function readableError(error) {
  if (error instanceof BidRawError) return error;
  const status = error?.status ?? error?.statusCode;
  if (status === 429) return new BidRawError(429, '네이버 검색광고 API 호출 한도를 넘었어요. 잠시 뒤 다시 시도해 주세요.');
  if (status === 401 || status === 403) {
    return new BidRawError(502, '네이버 검색광고 API 연결이 거부됐어요. API 설정을 확인하거나 RAW 파일을 불러와 주세요.');
  }
  if (status === 504 || error?.name === 'TimeoutError') {
    return new BidRawError(504, '네이버 검색광고 응답이 지연됐어요. 잠시 뒤 다시 시도해 주세요.');
  }
  return new BidRawError(502, '네이버 검색광고 데이터를 불러오지 못했어요. 잠시 뒤 다시 시도하거나 RAW 파일을 불러와 주세요.');
}

// ---------------------------------------------------------------- 계정 스냅샷용 응답 정리 (2026-12-11 재설계 Phase 1)
// 공식 API 모델(naver/searchad-apidoc Keyword·Adgroup)의 userLock·status·inspectStatus·links·targets를 있을 때만 읽어요.
// 값이 없거나 형식이 다르면 '모름'(null/빈 문자열)으로 두고 추측하지 않아요.
const lockToOn = value => value === true ? false : value === false ? true : null;
const optText = value => typeof value === 'string' ? value.trim().slice(0, 60) : '';
function finalUrl(value) {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value) || /[\s\x00-\x1f\x7f\\\ufffd]/.test(value) || value.length > 2000) return '';
  try { const u = new URL(value); return u.hostname && !u.username && !u.password ? value : ''; } catch { return ''; }
}
function targetDevices(targets) {
  if (!Array.isArray(targets)) return null;
  const t = targets.find(x => record(x) && x.targetTp === 'PC_MOBILE_TARGET');
  const v = record(t?.target) ? t.target : null;
  return v && typeof v.pc === 'boolean' && typeof v.mobile === 'boolean' ? { pc: v.pc, mobile: v.mobile } : null;
}
export function snapshotGroupRow(row, id, campaign) {
  return { ...groupRow(row, id, campaign), on: lockToOn(row.userLock), status: optText(row.status), devices: targetDevices(row.targets) };
}
export function snapshotKeywordRow(row, id, group) {
  const links = record(row.links) ? row.links : {};
  const pcUrl = finalUrl(record(links.pc) ? links.pc.final : ''), mobileUrl = finalUrl(record(links.mobile) ? links.mobile.final : '');
  return { ...keywordRow(row, id, group), on: lockToOn(row.userLock), status: optText(row.status), inspect: optText(row.inspectStatus), ...(pcUrl ? { pcUrl } : {}), ...(mobileUrl ? { mobileUrl } : {}) };
}

// 광고 계정 조회(GET만) 공용 함수: 입찰가 원본 조회와 계정 스냅샷이 같은 페이지 넘김·계정 확인값·응답 검증 규칙을 써요.
// - 1,000개씩 baseSearchId 커서로 넘기고, 응답이 이상하면 그 조회 전체를 버려요 (일부 결과를 쓰지 않음)
// - 매 페이지 뒤에 계정이 바뀌었는지 확인해요 (바뀌면 409)
export function createAccountReader({ adRequest, accountId, account: bound, signal, retryRateLimit = false } = {}) {
  const options = { accountId };
  const account = bound ?? currentAccount(options);
  if (!account) throw missingAccount();
  function assertCurrent() {
    signal?.throwIfAborted();
    if (currentAccount(options) !== account) throw staleAccount();
  }
  async function list(uri, scope, label, idField, idPrefix, project, confirmEmpty = false) {
    const seen = new Set();
    const rows = [];
    let cursor;
    const readPage = async query => {
      try {
        return await adRequest('GET', uri, { query, signal, retryRateLimit });
      } finally {
        assertCurrent();
      }
    };
    for (let page = 0; page < MAX_PAGES; page++) {
      // 커서는 파워링크로 거르기 전, 응답의 마지막 ID를 사용해요.
      const query = { ...scope, recordSize: PAGE_SIZE };
      if (cursor !== undefined) Object.assign(query,{baseSearchId:cursor,selector:'NEXT'});
      let response = await readPage(query), usedDefault = false;
      if (page === 0 && confirmEmpty && Array.isArray(response) && response.length === 0) {
        // 캠페인 목록만 비었을 때, 선택 인자가 없는 공식 기본 조회로 한 번 확인해요.
        usedDefault = true;
        response = await readPage(undefined);
      }
      if (!Array.isArray(response) || response.length > PAGE_SIZE) {
        throw invalidResponse(`네이버 응답에서 올바른 ${label} 목록을 확인할 수 없어요.`);
      }
      for (const row of response) {
        cursor = rowId(row, idField, idPrefix, label, seen);
        const item = project(row, cursor);
        if (item !== null) rows.push(item);
      }
      if (response.length < PAGE_SIZE && (!usedDefault || !response.length)) return rows;
    }
    throw invalidResponse(`네이버 ${label} 목록이 안전한 조회 범위를 넘었어요.`);
  }
  return {
    account,
    assertCurrent,
    async campaigns() {
      let otherCampaignCount = 0;
      const campaigns = await list('/ncc/campaigns', {}, '캠페인', 'nccCampaignId', 'cmp-', (row, id) => {
        const item = campaignRow(row,id);
        if (!item) otherCampaignCount++;
        return item;
      }, true);
      return { campaigns, otherCampaignCount };
    },
    groups: (campaign, project = groupRow) => list('/ncc/adgroups', { nccCampaignId: campaign }, '광고그룹', 'nccAdgroupId', 'grp-', (row, id) => project(row, id, campaign)),
    keywords: (group, project = keywordRow) => list('/ncc/keywords', { nccAdgroupId: group }, '키워드', 'nccKeywordId', 'nkw-', (row, id) => project(row, id, group)),
  };
}
export { BidRawError, readableError };

// accountId may be a synchronous getter so account switches are visible even
// while a request is in flight. Binding values are opaque and process-local.
export function createBidRaw(options) {
  const { adRequest } = options;
  const secret = randomBytes(32);
  const bindingFor = options.bindingFor || (account => createHmac('sha256', secret).update(account, 'utf8').digest('hex'));

  return async function bidRaw(req, res, u, send) {
    if (res.destroyed || res.writableEnded) return;
    res.setHeader('Cache-Control', 'no-store');
    if (req.headers?.['sec-fetch-site'] === 'cross-site') return send(res, 403, { error: '다른 사이트에서 온 원본 조회를 막았어요.' });
    const route = u.pathname;
    if (route !== CAMPAIGNS && route !== GROUPS && route !== KEYWORDS) {
      return send(res, 404, { error: '지원하지 않는 입찰가 원본 조회 주소예요.' });
    }
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      return send(res, 405, { error: '입찰가 원본은 조회(GET)만 할 수 있어요.' });
    }

    const controller = new AbortController();
    const onClose = () => controller.abort();
    res.once('close', onClose);
    let status = 200;
    let payload;
    try {
      const account = currentAccount(options);
      if (!account) throw missingAccount();
      const binding = bindingFor(account);
      if (route !== CAMPAIGNS) {
        const supplied = oneParam(u.searchParams, 'account');
        if (!supplied) throw new BidRawError(400, '광고 계정 확인값이 없거나 중복됐어요. 캠페인 목록을 다시 불러와 주세요.');
        if (supplied !== binding) throw staleAccount();
      }
      const reader = createAccountReader({ adRequest, accountId: options.accountId, account, signal: controller.signal, retryRateLimit: false });

      if (route === CAMPAIGNS) {
        const { campaigns, otherCampaignCount } = await reader.campaigns();
        payload = { account: binding, campaigns, otherCampaignCount };
      } else if (route === GROUPS) {
        const campaign = oneParam(u.searchParams, 'campaign');
        if (!validId(campaign, 'cmp-')) throw new BidRawError(400, '올바른 캠페인을 하나 선택해 주세요.');
        payload = { groups: await reader.groups(campaign) };
      } else {
        const group = oneParam(u.searchParams, 'group');
        if (!validId(group, 'grp-')) throw new BidRawError(400, '올바른 광고그룹을 하나 선택해 주세요.');
        payload = { rows: await reader.keywords(group) };
      }
      reader.assertCurrent();
    } catch (error) {
      if (controller.signal.aborted || res.destroyed || res.writableEnded) return;
      const safe = readableError(error);
      status = safe.status;
      payload = { error: safe.message };
    } finally {
      res.removeListener('close', onClose);
    }
    if (!controller.signal.aborted && !res.destroyed && !res.writableEnded) return send(res, status, payload);
  };
}

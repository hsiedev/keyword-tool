// 계정 스냅샷 + 운영 원장 (2026-12-11 재설계 Phase 1)
// - 스냅샷: 네이버 검색광고 계정의 파워링크 캠페인·광고그룹·키워드를 조회만(GET) 해서 새 파일로 쌓아요. 계정에는 아무것도 쓰지 않아요.
//   API 조회는 bid-raw.mjs의 공용 조회 함수(1,000개씩 페이지 넘김 · 매 페이지 계정 확인 · 이상한 응답이면 전체 폐기)를 그대로 써요.
//   하나라도 실패하거나 중간에 계정이 바뀌면 그 스냅샷은 저장하지 않고 이전 스냅샷을 그대로 둬요.
// - 운영 원장: 키워드 ID마다 현재 정보(스냅샷에서 다시 만들 수 있는 부분)와 앱이 붙인 정보(그룹 기기 범위 등)를 나눠 저장해요.
//   스냅샷에서 사라진 키워드·그룹은 지우지 않고 '삭제됨(스냅샷 기준)' 시각을 남겨요. 버전 번호로 동시 수정을 막아요.
// 저장 위치: data/ledger/ (GitHub 자동 백업 대상 아님)
//   accounts.json · <계정>.json(원장) · snapshots/<계정>/<시각>.json(최근 20개, 30일) · <계정>-events-YYYYMM.jsonl · checks/<계정>/<id>.json
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import KwKey from './public/kw-key.js';
import { createAccountReader, snapshotGroupRow, snapshotKeywordRow, readableError } from './bid-raw.mjs';

export const SNAPSHOT_KEEP = 20, SNAPSHOT_DAYS = 30, CHECKS_KEEP = 200, MAX_IMPORT_ROWS = 200000;
export const LEDGER_ROUTES = ['/api/ledger', '/api/ledger/fetch', '/api/ledger/job', '/api/ledger/stop', '/api/ledger/import', '/api/ledger/scope', '/api/ledger/checks'];
const GID = /^grp-[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/, KID = /^nkw-[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/;
const SCOPES = ['pc', 'mo', 'all'];
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const str = (v, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const posInt = (v) => (Number.isSafeInteger(v) && v > 0 ? v : null);
const httpUrl = (v) => (typeof v === 'string' && /^https?:\/\/[^\s\x00-\x1f\x7f\\]+$/i.test(v) && v.length <= 2000 ? v : '');
export const accountKey = (id) => 'acc-' + crypto.createHash('sha256').update(String(id)).digest('hex').slice(0, 12);
const stamp = (t) => new Date(t).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
// 조회 실패 이유: 계정이 바뀐 경우(409)는 bid-raw 문구('캠페인 목록을 다시…') 대신 원장에 맞는 문구로
const jobError = (e) => (e?.status === 409 ? '조회 중 검색광고 계정이 바뀌었어요.' : readableError(e).message.replace('RAW 파일을 불러와 주세요', '광고다운로드 파일을 가져와 주세요'));

function writeJsonAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data));
  try { fs.renameSync(tmp, file); } catch (e) { try { fs.unlinkSync(tmp); } catch {} throw e; }
}
function readJson(file, fallback) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return fallback; throw e; }
  try { return JSON.parse(raw); } catch { fail(503, `${path.basename(file)} 파일을 읽을 수 없어 바꾸지 않았어요.`); }
}

// API 응답·파일 행을 같은 모양의 스냅샷으로
export function buildSnapshot({ source, fileName = '', scope = 'full', fetchedAt, startedAt, campaigns, groups, keywords, otherCampaignCount = 0 }) {
  const ks = keywords.map((k) => ({ id: k.id, gid: k.gid, kw: k.kw, k1: KwKey.k1(k.kw), bid: k.bid ?? null, bidMode: k.bidMode || '', on: typeof k.on === 'boolean' ? k.on : null, status: k.status || '', inspect: k.inspect || '', ...(k.pcUrl ? { pcUrl: k.pcUrl } : {}), ...(k.mobileUrl ? { mobileUrl: k.mobileUrl } : {}) }));
  const counts = { campaigns: campaigns.length, groups: groups.length, keywords: ks.length, on: ks.filter((k) => k.on === true).length, off: ks.filter((k) => k.on === false).length, unknown: ks.filter((k) => k.on == null).length };
  return { schema: 1, id: stamp(fetchedAt) + '-' + crypto.randomBytes(3).toString('hex'), source, fileName, scope, fetchedAt: new Date(fetchedAt).toISOString(), ...(startedAt ? { startedAt: new Date(startedAt).toISOString() } : {}), counts, otherCampaignCount, campaigns, groups, keywords: ks };
}

// API 전체 조회: 파워링크 캠페인 → 광고그룹 → 키워드 순서로 (GET만)
export async function fetchAccountSnapshot({ adRequest, accountId, signal, onProgress = () => {}, pause = 0, now = Date.now }) {
  const reader = createAccountReader({ adRequest, accountId, signal, retryRateLimit: true });
  const startedAt = now();
  const { campaigns, otherCampaignCount } = await reader.campaigns();
  onProgress({ phase: '광고그룹', done: 0, total: campaigns.length, groups: 0, keywords: 0 });
  const groups = [];
  for (const [i, c] of campaigns.entries()) {
    for (const g of await reader.groups(c.id, snapshotGroupRow)) groups.push({ ...g, campaignId: c.id, campaignName: c.name });
    onProgress({ phase: '광고그룹', done: i + 1, total: campaigns.length, groups: groups.length });
    if (pause) await sleep(pause);
  }
  const keywords = [];
  for (const [i, g] of groups.entries()) {
    keywords.push(...(await reader.keywords(g.id, snapshotKeywordRow)));
    onProgress({ phase: '키워드', done: i + 1, total: groups.length, keywords: keywords.length });
    if (pause) await sleep(pause);
  }
  reader.assertCurrent();
  return { account: reader.account, snapshot: buildSnapshot({ source: 'api', scope: 'full', fetchedAt: now(), startedAt, campaigns, groups, keywords, otherCampaignCount }) };
}

// 광고다운로드 파일(화면에서 BidMatch.inspectRaw로 읽은 행) → 스냅샷. 한 행이라도 이상하면 전체를 가져오지 않아요.
export function snapshotFromFile({ fileName, rows, fetchedAt = Date.now() }) {
  if (!Array.isArray(rows) || !rows.length) fail(400, '가져올 키워드 행이 없어요.');
  if (rows.length > MAX_IMPORT_ROWS) fail(413, `한 번에 ${MAX_IMPORT_ROWS.toLocaleString('ko-KR')}행까지 가져올 수 있어요.`);
  const groups = new Map(), campaigns = new Map(), keywords = [], seen = new Set();
  rows.forEach((r, i) => {
    const line = Number.isSafeInteger(r?.line) ? r.line : i + 1;
    const gid = str(r?.gid, 128), id = str(r?.id, 128), kw = typeof r?.kw === 'string' ? r.kw : '';
    if (!GID.test(gid) || !KID.test(id) || !KwKey.k1(kw) || kw.length > 300 || /[\x00-\x1f\x7f\ufffd]/.test(kw)) fail(400, `파일 ${line}행의 광고그룹ID·키워드ID·키워드를 확인해 주세요. 일부 행만 가져오지 않아요.`);
    if (seen.has(id)) fail(400, `파일 ${line}행: 같은 키워드ID(${id})가 두 번 나왔어요.`);
    seen.add(id);
    const campaignName = str(r.campaign), groupName = str(r.group);
    if (!groups.has(gid)) groups.set(gid, { id: gid, name: groupName || gid, bid: null, on: null, status: '', devices: null, campaignId: null, campaignName });
    if (campaignName && !campaigns.has(campaignName)) campaigns.set(campaignName, { id: null, name: campaignName });
    keywords.push({ id, gid, kw: KwKey.k0(kw), bid: posInt(r.bid), bidMode: r.bidMode === 'group' || r.bidMode === 'keyword' ? r.bidMode : '', on: typeof r.on === 'boolean' ? r.on : null, pcUrl: httpUrl(r.pcUrl), mobileUrl: httpUrl(r.mobileUrl) });
  });
  return buildSnapshot({ source: 'file', fileName: str(fileName), scope: 'groups', fetchedAt, campaigns: [...campaigns.values()], groups: [...groups.values()], keywords });
}

const emptyLedger = (key) => ({ schema: 1, accountKey: key, version: 0, updatedAt: '', snapshot: null, groups: {}, keywords: {}, app: { groups: {} } });
// 새 스냅샷을 원장에 반영. API(전체) 스냅샷은 값을 그대로 바꾸고 빠진 행은 삭제됨으로 표시해요.
// 파일 스냅샷은 파일에 있는 광고그룹만 갱신하고, 파일에 없는 값(상태·그룹 입찰가 등)은 이전 값을 지워 버리지 않아요.
export function applySnapshot(ledger, snap) {
  const at = snap.fetchedAt, full = snap.scope === 'full';
  const keep = (prev, next) => { if (full || !prev) return { ...next }; const out = { ...prev }; for (const [k, v] of Object.entries(next)) if (v != null && v !== '') out[k] = v; return out; };
  const snapGroups = new Set(snap.groups.map((g) => g.id)), snapKw = new Set(snap.keywords.map((k) => k.id));
  for (const g of snap.groups) { const prev = ledger.groups[g.id]; ledger.groups[g.id] = { ...keep(prev, g), firstSeenAt: prev?.firstSeenAt || at, lastSeenAt: at, goneAt: null, src: snap.source }; }
  for (const k of snap.keywords) { const prev = ledger.keywords[k.id]; ledger.keywords[k.id] = { ...keep(prev, k), firstSeenAt: prev?.firstSeenAt || at, lastSeenAt: at, goneAt: null, src: snap.source }; }
  for (const [id, g] of Object.entries(ledger.groups)) if (full && !snapGroups.has(id) && !g.goneAt) g.goneAt = at;
  for (const [id, k] of Object.entries(ledger.keywords)) if (!snapKw.has(id) && !k.goneAt && (full || snapGroups.has(k.gid))) k.goneAt = at;
  ledger.snapshot = { id: snap.id, source: snap.source, fileName: snap.fileName || '', scope: snap.scope, fetchedAt: at, counts: snap.counts, otherCampaignCount: snap.otherCampaignCount || 0 };
  return ledger;
}

export function createLedger({ dir, adRequest, accountId, pause = 120, now = Date.now }) {
  const apiAccount = () => { try { const v = typeof accountId === 'function' ? accountId() : accountId; return v ? String(v) : ''; } catch { return ''; } };
  const currentKey = () => { const id = apiAccount(); return id ? accountKey(id) : 'file-default'; };
  const ledgerFile = (key) => path.join(dir, key + '.json');
  const snapDir = (key) => path.join(dir, 'snapshots', key);
  const checksDir = (key) => path.join(dir, 'checks', key);
  const readLedger = (key) => readJson(ledgerFile(key), null) || emptyLedger(key);
  function appendEvent(key, ev) {
    const t = new Date(now()), file = path.join(dir, `${key}-events-${t.toISOString().slice(0, 7).replace('-', '')}.jsonl`);
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(file, JSON.stringify({ at: t.toISOString(), ...ev }) + '\n');
  }
  function upsertAccount(key, source) {
    const file = path.join(dir, 'accounts.json');
    const list = readJson(file, { accounts: [] }).accounts || [];
    const at = new Date(now()).toISOString(), hit = list.find((a) => a.key === key);
    if (hit) { hit.lastSnapshotAt = at; hit.sources = [...new Set([...(hit.sources || []), source])]; }
    else list.push({ key, name: key === 'file-default' ? '파일로 가져온 계정' : '검색광고 계정 (API)', sources: [source], createdAt: at, lastSnapshotAt: at });
    writeJsonAtomic(file, { accounts: list });
  }
  function listSnapshots(key) {
    try { return fs.readdirSync(snapDir(key)).filter((f) => /^\d{8}T\d{6}Z-[0-9a-f]{6}\.json$/.test(f)).sort(); } catch { return []; }
  }
  // 최근 20개만 남기고, 그중 30일이 지난 것도 지워요 (가장 최근 1개는 항상 남김)
  function prune(key) {
    const files = listSnapshots(key), cut = now() - SNAPSHOT_DAYS * 86400000;
    files.forEach((f, i) => {
      const newest = i === files.length - 1, inKeep = i >= files.length - SNAPSHOT_KEEP;
      const t = Date.parse(f.slice(0, 4) + '-' + f.slice(4, 6) + '-' + f.slice(6, 11) + ':' + f.slice(11, 13) + ':' + f.slice(13, 15) + 'Z');
      if (!newest && (!inKeep || (Number.isFinite(t) && t < cut))) { try { fs.unlinkSync(path.join(snapDir(key), f)); } catch {} }
    });
  }
  function commitSnapshot(key, snap) {
    const file = path.join(snapDir(key), snap.id + '.json');
    if (fs.existsSync(file)) fail(409, '같은 이름의 스냅샷이 이미 있어요. 잠시 뒤 다시 받아 주세요.');
    writeJsonAtomic(file, snap); // 새 파일만 추가
    const ledger = applySnapshot(readLedger(key), snap);
    ledger.version++; ledger.updatedAt = new Date(now()).toISOString();
    writeJsonAtomic(ledgerFile(key), ledger);
    upsertAccount(key, snap.source);
    appendEvent(key, { type: 'snapshot', id: snap.id, source: snap.source, fileName: snap.fileName || '', counts: snap.counts });
    prune(key);
    return ledger;
  }

  // ------------------------------------------------ API 스냅샷 작업 (진행 상황 · 중지)
  let job = null;
  const publicJob = () => (job ? { id: job.id, running: job.running, key: job.key, startedAt: job.startedAt, elapsedMs: (job.finishedAt || now()) - job.startedAtMs, phase: job.phase, done: job.done, total: job.total, groups: job.groups, keywords: job.keywords, error: job.error, result: job.result, snapshotId: job.snapshotId || '' } : null);
  function startFetch() {
    if (job?.running) fail(409, '스냅샷을 이미 받고 있어요. 끝나거나 중지한 뒤 다시 눌러 주세요.');
    const id = apiAccount();
    if (!id) fail(503, '네이버 검색광고 API가 설정되지 않았어요. 광고다운로드 파일을 가져오거나 설정에서 연결해 주세요.');
    const key = accountKey(id), ctl = new AbortController();
    const mine = job = { id: crypto.randomUUID(), running: true, key, startedAt: new Date(now()).toISOString(), startedAtMs: now(), phase: '캠페인', done: 0, total: 0, groups: 0, keywords: 0, error: '', result: null, ctl };
    mine.promise = (async () => {
      try {
        const { snapshot } = await fetchAccountSnapshot({ adRequest, accountId, signal: ctl.signal, pause, now, onProgress: (p) => Object.assign(mine, p) });
        if (currentKey() !== key) fail(409, '조회 중 검색광고 계정이 바뀌었어요.');
        commitSnapshot(key, snapshot);
        mine.result = snapshot.counts; mine.snapshotId = snapshot.id; mine.phase = '완료';
      } catch (e) {
        mine.phase = '실패';
        mine.error = ctl.signal.aborted ? '중지했어요. 받던 스냅샷은 저장하지 않고 이전 스냅샷을 그대로 둬요.' : `${jobError(e)} 받던 스냅샷은 저장하지 않고 이전 스냅샷을 그대로 둬요.`;
      } finally { mine.running = false; mine.finishedAt = now(); }
    })();
    return publicJob();
  }
  function stopFetch() { if (job?.running) job.ctl.abort(); return publicJob(); }

  function importFile(body) {
    if (job?.running) fail(409, 'API 스냅샷을 받는 중이에요. 끝난 뒤 파일을 가져와 주세요.');
    const snap = snapshotFromFile({ fileName: body?.fileName, rows: body?.rows, fetchedAt: now() });
    const key = currentKey();
    // 다른 계정 파일을 잘못 넣는 것 막기: API로 만든 원장에 이 파일의 광고그룹이 하나도 없으면 사용자가 확인해야 가져와요
    const prev = readJson(ledgerFile(key), null);
    if (body?.force !== true && prev?.snapshot?.source === 'api' && Object.keys(prev.groups || {}).length && !snap.groups.some((g) => prev.groups[g.id])) {
      throw Object.assign(new Error('이 파일의 광고그룹이 지금 연결된 계정의 원장에 하나도 없어요. 다른 광고 계정에서 받은 파일인지 확인해 주세요.'), { status: 409, code: 'foreign' });
    }
    const ledger = commitSnapshot(key, snap);
    return { ok: true, snapshot: ledger.snapshot, version: ledger.version };
  }
  function setScope(body) {
    const key = currentKey(), ledger = readJson(ledgerFile(key), null);
    if (!ledger) fail(404, '운영 원장이 아직 없어요. 스냅샷을 먼저 받아 주세요.');
    if (body?.version !== ledger.version) fail(409, '다른 창에서 원장이 바뀌었어요. 화면을 다시 읽은 뒤 정해 주세요.');
    const gid = str(body?.gid, 128);
    if (!ledger.groups[gid]) fail(404, '원장에 없는 광고그룹이에요.');
    const scope = body?.scope == null || body.scope === '' ? null : body.scope;
    if (scope !== null && !SCOPES.includes(scope)) fail(400, '기기 범위는 PC · 모바일 · PC+모바일 중에서 골라 주세요.');
    ledger.app ??= { groups: {} }; ledger.app.groups ??= {};
    if (scope) ledger.app.groups[gid] = { scope, at: new Date(now()).toISOString() }; else delete ledger.app.groups[gid];
    ledger.version++; ledger.updatedAt = new Date(now()).toISOString();
    writeJsonAtomic(ledgerFile(key), ledger);
    appendEvent(key, { type: 'scope', gid, scope });
    return { ok: true, version: ledger.version };
  }
  function saveCheck(body) {
    const key = currentKey(), ledger = readJson(ledgerFile(key), null);
    if (!ledger?.snapshot) fail(409, '운영 원장 스냅샷이 없어 결과를 저장하지 않았어요.');
    const rows = Array.isArray(body?.rows) ? body.rows.slice(0, 20000).map((r) => ({ keyword: str(r?.keyword, 300), verdict: str(r?.verdict, 40), action: str(r?.action, 20), reason: str(r?.reason, 300), decision: str(r?.decision, 10), match: str(r?.match, 300) })) : [];
    if (!rows.length) fail(400, '저장할 결과가 없어요.');
    const id = stamp(now()) + '-' + crypto.randomBytes(3).toString('hex');
    const t = body.target || {};
    const record = { id, at: new Date(now()).toISOString(), snapshotAt: str(body.snapshotAt, 40), target: { groupId: str(t.groupId, 128), groupName: str(t.groupName), scope: SCOPES.includes(t.scope) ? t.scope : null }, counts: body.counts && typeof body.counts === 'object' ? Object.fromEntries(Object.entries(body.counts).slice(0, 30).map(([k, v]) => [str(k, 40), Number(v) || 0])) : {}, rows };
    writeJsonAtomic(path.join(checksDir(key), id + '.json'), record);
    appendEvent(key, { type: 'final-dedup', id, target: record.target, counts: record.counts });
    let files = []; try { files = fs.readdirSync(checksDir(key)).filter((f) => f.endsWith('.json')).sort(); } catch {}
    for (const f of files.slice(0, Math.max(0, files.length - CHECKS_KEEP))) { try { fs.unlinkSync(path.join(checksDir(key), f)); } catch {} }
    return { ok: true, id };
  }
  function listChecks(key = currentKey(), limit = 10) {
    let files = []; try { files = fs.readdirSync(checksDir(key)).filter((f) => f.endsWith('.json')).sort().reverse().slice(0, limit); } catch {}
    return files.map((f) => { try { const r = JSON.parse(fs.readFileSync(path.join(checksDir(key), f), 'utf8')); return { id: r.id, at: r.at, snapshotAt: r.snapshotAt, target: r.target, counts: r.counts, rows: r.rows.length }; } catch { return null; } }).filter(Boolean);
  }
  function state() {
    const key = currentKey(), L = readLedger(key);
    const scopes = L.app?.groups || {};
    const kws = Object.values(L.keywords);
    const per = new Map();
    for (const k of kws) { if (k.goneAt) continue; const c = per.get(k.gid) || { n: 0, on: 0 }; c.n++; if (k.on !== false) c.on++; per.set(k.gid, c); }
    const groups = Object.values(L.groups).map((g) => ({ ...g, scope: scopes[g.id]?.scope || null, keywordCount: per.get(g.id)?.n || 0, onCount: per.get(g.id)?.on || 0 }));
    const live = kws.filter((k) => !k.goneAt);
    const counts = { campaigns: new Set(groups.filter((g) => !g.goneAt).map((g) => g.campaignId || g.campaignName)).size, groups: groups.filter((g) => !g.goneAt).length, keywords: live.length, on: live.filter((k) => k.on === true).length, off: live.filter((k) => k.on === false).length, unknown: live.filter((k) => k.on == null).length, gone: kws.length - live.length };
    return { account: { key, apiConfigured: !!apiAccount(), name: key === 'file-default' ? '파일로 가져온 계정' : '검색광고 계정 (API)' }, ledger: { version: L.version, updatedAt: L.updatedAt, snapshot: L.snapshot, counts, groups, keywords: kws }, snapshots: listSnapshots(key).slice(-10).reverse(), checks: listChecks(key), job: job?.key === key || job?.running ? publicJob() : null };
  }

  // ------------------------------------------------ HTTP
  async function handle(req, res, u, send, readBody) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.headers?.['sec-fetch-site'] === 'cross-site') return send(res, 403, { error: '다른 사이트에서 온 원장 요청을 막았어요.' });
    const p = u.pathname, get = req.method === 'GET', post = req.method === 'POST';
    try {
      if (p === '/api/ledger' && get) return send(res, 200, state());
      if (p === '/api/ledger/job' && get) return send(res, 200, { job: publicJob() });
      if (p === '/api/ledger/checks' && get) return send(res, 200, { checks: listChecks() });
      const getOnly = p === '/api/ledger' || p === '/api/ledger/job';
      if (!post || getOnly) { res.setHeader('Allow', getOnly ? 'GET' : p === '/api/ledger/checks' ? 'GET, POST' : 'POST'); return send(res, 405, { error: '지원하지 않는 요청 방식이에요.' }); }
      if (p === '/api/ledger/fetch') return send(res, 202, { job: startFetch() });
      if (p === '/api/ledger/stop') return send(res, 200, { job: stopFetch() });
      const body = await readBody(req);
      if (p === '/api/ledger/import') return send(res, 200, importFile(body));
      if (p === '/api/ledger/scope') return send(res, 200, setScope(body));
      if (p === '/api/ledger/checks') return send(res, 200, saveCheck(body));
      return send(res, 404, { error: '지원하지 않는 원장 주소예요.' });
    } catch (e) {
      const status = [400, 403, 404, 405, 409, 413, 503].includes(e?.status) ? e.status : 500;
      return send(res, status, { error: status === 500 ? '운영 원장을 처리하지 못했어요: ' + String(e?.message || e).slice(0, 200) : e.message, ...(e?.code === 'foreign' ? { code: 'foreign' } : {}) });
    }
  }
  return { handle, state, startFetch, stopFetch, importFile, setScope, saveCheck, listChecks, get job() { return job; } };
}

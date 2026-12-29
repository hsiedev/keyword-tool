import fs from 'node:fs';
import path from 'node:path';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { ALL_VIEWS, DEFAULT_SETTINGS, HIDEABLE_BUTTONS, normalizeSettings } from './settings-defaults.mjs';

export const BACKUP_ROUTE = '/api/local-backup';
export const BACKUP_FORMAT = 'keyword-tool.local-backup';
export const BACKUP_VERSION = 1;
export const MAX_BACKUP_BYTES = 20 * 1024 * 1024;
const PREVIEW_TTL = 15 * 60_000;
const BAD_KEYS = /^(?:__proto__|prototype|constructor|authorization|cookie|setcookie|credentials?|password|passwd|secret|privatekey|(?:.*(?:api|subscription|encryption))key|.*token|.*secret)$/i;
const SECRET_TEXT = /\b(?:github_pat_[\w-]{12,}|gh[pousr]_[\w-]{16,}|AIza[\w-]{35}|sk-(?:ant-)?[\w-]{16,}|AKIA[A-Z0-9]{16}|xox[baprs]-[\w-]{12,}|eyJ[\w-]{8,}\.eyJ[\w-]{8,}\.[\w-]{6,})\b|-----BEGIN [A-Z ]*PRIVATE KEY-----|\bBearer\s+[\w.\-+/=]{12,}|https?:\/\/[^/\s@]+:[^/\s@]+@|\b(?:api[_ -]?key|password|passwd|client[_ -]?secret|access[_ -]?token)\s*[:=]\s*["']?[^\s"'&,;<>]{8,}/i;
const idOk = v => typeof v === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(v);
const obj = v => v !== null && typeof v === 'object' && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
const own = (v, k) => Object.hasOwn(v, k);
const json = v => JSON.stringify(v);
const hash = v => createHash('sha256').update(v).digest('hex');
const validDate = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v) && Number.isFinite(Date.parse(v));
const stamp = v => Number.isSafeInteger(v) && v >= 0 && v <= 8.64e15;
const str = (v, n) => typeof v === 'string' && v.length <= n;
const arr = (v, n) => Array.isArray(v) && v.length <= n;
function fail(message, status = 400) { throw Object.assign(new Error(message), { status }); }
function check(ok, field) { if (!ok) fail(`백업 파일 형식이 올바르지 않아요: ${field}`); }
function exact(v, keys, field) { check(obj(v) && Object.keys(v).every(k => keys.includes(k)), field); }
function size(text) { if (Buffer.byteLength(text) > MAX_BACKUP_BYTES) fail('백업 또는 합친 데이터가 20MB를 넘어요.', 413); }
function stable(v) {
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
  if (obj(v)) return '{' + Object.keys(v).sort().map(k => json(k) + ':' + stable(v[k])).join(',') + '}';
  return json(v);
}
// Work text is arbitrary. Fail closed on known credentials, credential-shaped fields and common token formats;
// do not redact silently or echo any matching content. Config values are passed in by the host only for screening.
function audit(value, secrets) {
  let n = 0;
  const known = [...new Set(secrets.filter(s => typeof s === 'string' && s.length > 0))];
  const test = s => {
    if (SECRET_TEXT.test(s) || known.some(k => k.length >= 8 ? s.includes(k) : s === k))
      fail('작업 내용에서 인증정보로 보이는 값을 발견했어요. 해당 값을 원본 작업에서 지운 뒤 다시 시도해 주세요.');
  };
  (function visit(v, depth) {
    check(++n <= 450_000 && depth <= 30, '데이터 구조 한도');
    if (typeof v === 'string') { check(v.length <= 128_000, '텍스트 길이'); test(v); }
    else if (Array.isArray(v)) { check(v.length <= 100_000, '배열 길이'); for (const x of v) visit(x, depth + 1); }
    else if (obj(v)) { for (const [k, x] of Object.entries(v)) {
      if (BAD_KEYS.test(k.replace(/[-_\s]/g, '')) || k === '__proto__') fail('백업에 허용되지 않는 필드가 있어요.');
      check(k.length <= 160, '필드 길이'); test(k); visit(x, depth + 1);
    } }
    else check(v === null || typeof v === 'boolean' || Number.isFinite(v), 'JSON 값');
  })(value, 0);
}

const UI_ENUM = { density: ['compact','normal','roomy'], startView: ALL_VIEWS, numberStyle: ['short','full'] };
// v1 백업에 남아 있는 폐지 설정은 검사만 하고 복원 대상에서는 제외한다.
const BACKUP_SETTINGS_SHAPE = { ...DEFAULT_SETTINGS, rules: { ...DEFAULT_SETTINGS.rules, powerlink: { runs: 4, gapMs: 1200 } } };
function settingsShape(value, shape = BACKUP_SETTINGS_SHAPE, at = 'settings') {
  if (obj(shape)) {
    exact(value, Object.keys(shape), at);
    for (const k of Object.keys(value)) settingsShape(value[k], shape[k], `${at}.${k}`);
  } else if (Array.isArray(shape)) {
    if (at === 'settings.ui.hideButtons') check(arr(value, HIDEABLE_BUTTONS.length) && new Set(value).size === value.length && value.every(x => HIDEABLE_BUTTONS.includes(x)), at);
    else check(arr(value, shape.length) && value.length === shape.length && value.every(x => Number.isFinite(x) && x >= 0 && x <= 1e9), at);
  } else if (typeof shape === 'number') {
    check(Number.isFinite(value) && Math.abs(value) <= 1e9, at);
    const ranges = { zoom: [50,200], relPage: [1,1000], bulkPage: [1,1000], runs: [1,5], gapMs: [0,60_000], temperature: [0,2], simThreshold: [0,1] };
    const r = ranges[at.split('.').at(-1)];
    if (r) check(value >= r[0] && value <= r[1] && (!['relPage','bulkPage','runs'].includes(at.split('.').at(-1)) || Number.isInteger(value)), at);
  } else if (typeof shape === 'string') {
    check(str(value, 64_000), at);
    const k = at.split('.').at(-1);
    if (at.startsWith('settings.ui.') && UI_ENUM[k]) check(UI_ENUM[k].includes(value), at);
    if (k === 'accent') check(/^#[0-9a-f]{6}$/i.test(value), at);
  } else check(typeof value === 'boolean', at);
}
const SOURCE_KEYS = ['id','name','keywords','addedAt'];
function sourcesShape(v) {
  check(arr(v, 2000), '기존 키워드 목록');
  const ids = new Set();
  for (const s of v) {
    exact(s, SOURCE_KEYS, '키워드 목록');
    check(idOk(s.id) && !ids.has(s.id) && str(s.name, 2000) && s.name.trim().length > 0 && (s.addedAt === undefined || stamp(s.addedAt)), '키워드 목록 이름·ID·날짜');
    check(arr(s.keywords, 100_000) && s.keywords.every(k => str(k, 4096) && k.trim().length > 0), '키워드 목록의 키워드');
    ids.add(s.id);
  }
}
const optional = (v, k, test) => !own(v, k) || test(v[k]);
const isBool = v => typeof v === 'boolean';
const isString = v => str(v, 128_000);
const itemText = ['intent','reason','source','status','kind','match','discovery','via','fit','tail','seed','foundAt'];
const textList = v => arr(v, 5000) && v.every(isString);
function safeWebUrl(v) {
  if (!str(v, 4096) || !/^https?:\/\//i.test(v)) return false;
  try { const u = new URL(v); return !!u.hostname && !u.username && !u.password; } catch { return false; }
}
function planShape(p) {
  if (p === null) return true;
  return obj(p) && ['angles','seeds','avoid','webFindings','webTerms'].every(k => optional(p,k,textList)) &&
    optional(p,'webSources',v => arr(v,500) && v.every(safeWebUrl)) &&
    optional(p,'personas',v => arr(v,200) && v.every(x => obj(x) && optional(x,'seeds',textList) && optional(x,'angles',textList))) &&
    optional(p,'data',x => obj(x) && Number.isFinite(x.kt) && Number.isFinite(x.sug));
}
function sessionsShape(v, { allowVolatile = false } = {}) {
  check(arr(v, 1000), 'AI 작업 탭');
  const ids = new Set();
  for (const s of v) {
    // Older app revisions may have extra working metadata. Audit it, but type-check values consumed by the current UI.
    check(obj(s) && idOk(s.id) && !ids.has(s.id) && str(s.name, 2000) && (!own(s, 'draft') || s.draft === false), 'AI 작업 탭 이름·ID');
    for (const k of ['custom','pinned','srcNone']) check(optional(s, k, isBool), 'AI 작업 탭 상태');
    for (const k of ['createdAt','updatedAt']) check(optional(s, k, stamp), 'AI 작업 탭 날짜');
    check(obj(s.form) && arr(s.items, 30_000), 'AI 작업 탭 입력과 결과');
    check(optional(s, 'srcOff', x => arr(x, 2000) && x.every(idOk)), 'AI 기존 목록 설정');
    check(optional(s,'plan',planShape) && optional(s,'personaPlan',planShape), 'AI 탐색 계획 및 출처');
    for (const k of ['topic','examples','extra','refMode','pos','neg','method','briefMode']) check(optional(s.form, k, isString), 'AI 작업 탭 입력');
    for (const k of ['banN','banG','autoVerify','dataHop','dataGap']) check(optional(s.form, k, isBool), 'AI 작업 탭 옵션');
    for (const k of ['minLen','maxLen','minVol']) check(optional(s.form, k, Number.isFinite), 'AI 작업 탭 범위');
    for (const k of ['count','poolMax']) check(optional(s.form, k, x => Number.isFinite(x) || str(x, 20)), 'AI 작업 탭 설정');
    check(optional(s.form, 'briefV1', obj), 'AI 브리프');
    check(optional(s, 'rejected', x => arr(x, 30_000) && x.every(r => obj(r) && str(r.keyword, 4096) && optional(r, 'reason', isString))), 'AI 제외 목록');
    check(optional(s, 'feedback', x => arr(x, 1000) && x.every(f => obj(f) && isString(f.text) && optional(f, 'result', isString) && optional(f, 'liked', a => arr(a, 10_000) && a.every(isString)))), 'AI 의견 기록');
    for (const i of s.items) {
      check(obj(i) && str(i.keyword, 4096) && i.keyword.trim().length > 0 && (allowVolatile || !own(i, '_sel')), 'AI 결과 키워드');
      for (const k of itemText) check(optional(i, k, x => x === null || isString(x)), 'AI 결과 텍스트');
      check(optional(i, 'vol', x => x === null || obj(x)), 'AI 검색량');
      check(optional(i, 'sem', x => x === null || obj(x)), 'AI 의미 중복');
      check(optional(i, 'checks', x => arr(x, 2000) && x.every(c => obj(c) && optional(c, 'reason', isString) && optional(c,'pass',isBool))), 'AI 판정 기록');
      check(optional(i,'decision',x => x === null || (obj(x) && isBool(x.pass) && optional(x,'reason',isString))), 'AI 직접 판정');
      check(optional(i, 'personas', x => arr(x, 200) && x.every(p => obj(p) && optional(p, 'name', isString))), 'AI 페르소나');
    }
    ids.add(s.id);
  }
}
const checksum = ({ checksum: _, ...payload }) => hash(stable(payload));
function validate(v, secrets) {
  exact(v, ['format','version','createdAt','settings','sources','aiSessions','checksum'], '백업 헤더');
  check(v.format === BACKUP_FORMAT && v.version === BACKUP_VERSION && validDate(v.createdAt), '백업 종류·버전·날짜');
  audit({ settings:v.settings, sources:v.sources, aiSessions:v.aiSessions }, secrets);
  settingsShape(v.settings);
  sourcesShape(v.sources);
  sessionsShape(v.aiSessions);
  size(json(v));
  check(typeof v.checksum === 'string' && v.checksum === checksum(v), '파일 검사값이 일치하지 않아요');
}

function readStore(file) {
  let fd;
  try {
    const info = fs.lstatSync(file);
    if (!info.isFile() || info.size > MAX_BACKUP_BYTES) fail('기존 데이터 파일에 안전하게 접근할 수 없거나 20MB를 넘어요.', 409);
    fd = fs.openSync(file, 'r');
    const raw = Buffer.allocUnsafe(Math.min(info.size + 1, MAX_BACKUP_BYTES + 1));
    let n = 0;
    while (n < raw.length) { const got = fs.readSync(fd, raw, n, raw.length - n); if (!got) break; n += got; }
    if (n > info.size || n > MAX_BACKUP_BYTES) fail('기존 파일이 읽는 동안 바뀌었어요. 다시 시도해 주세요.', 409);
    const text = new TextDecoder('utf-8', { fatal: true }).decode(raw.subarray(0,n));
    const value = JSON.parse(text);
    if (!obj(value)) throw new Error('shape');
    return { file, raw: Buffer.from(raw.subarray(0,n)), value };
  } catch (err) {
    if (err.code === 'ENOENT' && fd === undefined) return { file, raw: null, value: null };
    if (err.status) throw err;
    fail('기존 데이터 파일을 읽지 못했어요. 원본은 변경하지 않았어요.', 409);
  } finally { if (fd !== undefined) fs.closeSync(fd); }
}
const paths = (o, base = '') => Object.entries(o).flatMap(([k,v]) => obj(v) ? paths(v, base+k+'.') : [[base+k,v]]);
const get = (o, k) => k.split('.').reduce((a, x) => a?.[x], o);
function put(o, k, v) {
  const parts = k.split('.'), leaf = parts.pop();
  for (const p of parts) { if (!obj(o[p])) o[p] = {}; o = o[p]; }
  o[leaf] = v;
}
const sourceView = s => Object.fromEntries(SOURCE_KEYS.filter(k => own(s,k)).map(k => [k, k === 'id' && Number.isSafeInteger(s[k]) ? String(s[k]) : s[k]]));
function currentSources(store) {
  const entries = store.value ? store.value.sources : [];
  if (!Array.isArray(entries) || entries.some(s => !obj(s) || !idOk(String(s.id)) || s.id === undefined || s.id === null)) fail('기존 키워드 목록 파일을 확인해 주세요. 원본은 변경하지 않았어요.', 409);
  return entries;
}
function makePlan(incoming, settings, sources, active, writable) {
  const nextSettings = settings.value ?? {};
  const summary = { settings: { add: [], conflicts: [] }, sources: { add: [], same: [], conflicts: [] }, serverBlocked: false };
  for (const [k,v] of paths(incoming.settings)) {
    if (k.startsWith('rules.powerlink.')) continue;
    const base = get(DEFAULT_SETTINGS,k), cur = get(active,k);
    if (stable(v) === stable(base) || stable(v) === stable(cur)) continue;
    if (stable(cur) !== stable(base)) { summary.settings.conflicts.push(k); continue; }
    // Preserve stored custom or unrecognized data even if the server normalized it to default.
    const raw = get(settings.value,k);
    if (raw !== undefined && stable(raw) !== stable(base)) { summary.settings.conflicts.push(k); continue; }
    const parents = k.split('.').slice(0,-1);
    let parent = nextSettings, malformed = false;
    for (const p of parents) { if (own(parent,p) && !obj(parent[p])) { malformed = true; break; } parent = parent[p] || {}; }
    if (malformed) { summary.settings.conflicts.push(k); continue; }
    summary.settings.add.push(k);
    put(nextSettings,k,v);
  }
  const nowSources = currentSources(sources), byId = new Map();
  for (const s of nowSources) { const key = String(s.id); byId.set(key, byId.has(key) ? null : s); }
  const additions = [];
  for (const s of incoming.sources) {
    if (byId.has(s.id)) summary.sources[byId.get(s.id) && stable(sourceView(byId.get(s.id))) === stable(s) ? 'same' : 'conflicts'].push(s.id);
    else { additions.push(s); summary.sources.add.push(s.id); }
  }
  summary.serverBlocked = !writable && !!(summary.settings.add.length || additions.length);
  const writes = [];
  if (!summary.serverBlocked && summary.settings.add.length) writes.push({ ...settings, text: json(nextSettings) });
  if (!summary.serverBlocked && additions.length) writes.push({ ...sources, text: json({ ...sources.value, updatedAt: new Date().toISOString(), sources: [...nowSources,...additions] }) });
  for (const w of writes) size(w.text);
  return { summary, nextSettings, writes };
}
// Prepare both replacements before committing. Roll back a completed rename if the next one fails.
function commitFiles(writes) {
  const temp = [], done = [];
  let keep = false;
  function pending(file, content) {
    const p = `${file}.backup-${randomBytes(10).toString('hex')}.tmp`;
    const fd = fs.openSync(p, 'wx', 0o600);
    temp.push(p);
    try { fs.writeFileSync(fd, content); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    return p;
  }
  try {
    const prepared = writes.map(w => {
      fs.mkdirSync(path.dirname(w.file), { recursive:true });
      return { ...w, next: pending(w.file,w.text), old: w.raw === null ? null : pending(w.file,w.raw) };
    });
    for (const w of prepared) { fs.renameSync(w.next,w.file); done.push(w); }
  } catch {
    for (const w of done.reverse()) {
      try { if (w.old) fs.renameSync(w.old,w.file); else fs.unlinkSync(w.file); }
      catch { keep = true; }
    }
    fail(keep ? '저장과 자동 되돌리기에 실패했어요. 서버 데이터 폴더에 기존 사본(.tmp)을 남겼어요.' : '서버 파일을 저장하지 못했어요. 기존 파일은 그대로예요.', 500);
  } finally {
    if (!keep) for (const p of temp) try { fs.unlinkSync(p); } catch {}
  }
}

// Mount after the existing local Host/Origin guard. All file planning and committing after readBody are synchronous.
export function createLocalBackup({ settingsPath, sourcesPath, getSettings, setSettings, getSecrets, canWriteServer }) {
  if (![getSettings,setSettings,getSecrets,canWriteServer].every(f => typeof f === 'function')) throw new TypeError('Local backup requires settings, secrets and offline-write callbacks');
  const key = randomBytes(32);
  const sign = (expiry,fingerprint) => createHmac('sha256',key).update(`${expiry}:${fingerprint}`).digest('hex');
  return async function handle(req,res,u,readBody,send) {
    if (req.method !== 'POST') return send(res,405,{ error:'POST로 보내 주세요.' });
    try {
      // Browser uses a same-origin JSON request, never a form or a remote URL.
      if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) fail('JSON 요청이 필요해요.',415);
      const origin = req.headers.origin;
      if (origin && ![`http://${req.headers.host}`,`https://${req.headers.host}`].includes(origin)) fail('이 화면과 같은 주소에서 요청해 주세요.',403);
      const body = await readBody(req);
      const secrets = getSecrets();
      if (!Array.isArray(secrets)) fail('인증정보 확인을 완료하지 못했어요.',503);
      if (!obj(body)) fail('요청 형식이 올바르지 않아요.');
      const { action } = body;
      if (action === 'export') {
        exact(body,['action','aiSessions'],'내보내기 요청');
        audit(body.aiSessions,secrets);
        sessionsShape(body.aiSessions,{ allowVolatile:true });
        const aiSessions = JSON.parse(json(body.aiSessions), (k,v) => k === '_sel' ? undefined : v);
        const backup = { format:BACKUP_FORMAT, version:BACKUP_VERSION, createdAt:new Date().toISOString(), settings:normalizeSettings(getSettings()), sources:currentSources(readStore(sourcesPath)).map(sourceView), aiSessions };
        audit({ settings:backup.settings, sources:backup.sources, aiSessions },secrets);
        backup.checksum = checksum(backup);
        validate(backup,secrets);
        return send(res,200,{ backup });
      }
      if (action !== 'preview' && action !== 'apply') fail('백업 동작을 선택해 주세요.');
      exact(body, action === 'preview' ? ['action','backup'] : ['action','backup','previewToken'], '복원 요청');
      const backup = body.backup;
      validate(backup,secrets);
      const settings = readStore(settingsPath), sources = readStore(sourcesPath), active = normalizeSettings(getSettings());
      const writable = canWriteServer() === true;
      const fingerprint = hash(json([hash(stable(backup)), settings.raw && hash(settings.raw), sources.raw && hash(sources.raw), hash(stable(active)), writable]));
      const plan = makePlan(backup,settings,sources,active,writable);
      if (action === 'preview') {
        const expiry = Date.now()+PREVIEW_TTL;
        return send(res,200,{ previewToken:`${expiry}.${sign(expiry,fingerprint)}`, summary:plan.summary });
      }
      const m = typeof body.previewToken === 'string' && /^(\d{13})\.([0-9a-f]{64})$/.exec(body.previewToken);
      if (!m || Number(m[1]) < Date.now() || !timingSafeEqual(Buffer.from(m[2],'hex'),Buffer.from(sign(m[1],fingerprint),'hex'))) fail('미리보기 이후 데이터가 바뀌었거나 시간이 지났어요. 파일을 다시 미리 봐 주세요.',409);
      if (plan.writes.length) commitFiles(plan.writes);
      const savedSettings = !plan.summary.serverBlocked && plan.summary.settings.add.length ? normalizeSettings(plan.nextSettings) : null;
      if (savedSettings) setSettings(savedSettings);
      return send(res,200,{ ok:true, summary:plan.summary, settings:savedSettings });
    } catch (err) {
      return send(res,err.status || 500,{ error:err.status ? err.message : '로컬 백업을 처리하지 못했어요.' });
    }
  };
}

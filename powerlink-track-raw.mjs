// 순위 추적 RAW: 편집에만 쓰는 별도 버전과 원본 파일. 조회·순위 기록의 저장 주기와 분리한다.
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import Creative from './public/pl-creative-rules.js';

const MB = 1024 * 1024, MAX_FILE = 30 * MB, MAX_FILES = 90 * MB, MAX_SETTINGS = 25 * MB;
const MAX_REQUEST = MAX_FILES + MAX_SETTINGS + 2 * MB, MAX_SOURCES = 256;
const SCOPES = ['shared','pc','mo'];
const kinds = ['refs','keywords','ads','pairs'];
const typeOK = /\.(xlsx|xlsm|csv|tsv|txt)$/i;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const sha = /^[0-9a-f]{64}$/;
const err = (message, status = 400) => Object.assign(new Error(message), {status});
const obj = v => v != null && typeof v === 'object' && !Array.isArray(v);
export const rawVersion = t => t?.creativeRawVersion || '';
export const rawMultipart = req => /^multipart\/form-data(?:\s*;|$)/i.test(req.headers?.['content-type'] || '');

// 새 원본만 바이너리로 보낸다. 기존 원본은 현재 추적의 저장 항목 ID로 참조한다.
export async function readRawSave(req) {
  const chunks = []; let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size <= MAX_REQUEST) chunks.push(c);
    else if (size > MAX_REQUEST * 2) { req.destroy(); break; }
  }
  if (size > MAX_REQUEST) throw err('저장할 RAW 요청이 너무 커요. 추적 하나에 원본 90MB, 검증 자료 25MB까지 보관할 수 있어요.', 413);
  let form;
  try { form = await new Response(Buffer.concat(chunks), {headers:{'Content-Type':req.headers['content-type']}}).formData(); }
  catch { throw err('RAW와 설정을 읽지 못했어요. 파일을 확인하고 다시 저장해 주세요.'); }
  const settings = form.getAll('settings');
  if (settings.length !== 1 || typeof settings[0] !== 'string') throw err('저장할 순위 추적 설정을 확인해 주세요.');
  if (Buffer.byteLength(settings[0]) > MAX_SETTINGS) throw err('검증용 RAW가 너무 커요. 필요한 광고그룹만 넣어 주세요 (25MB까지).', 413);
  let body;
  try { body = JSON.parse(settings[0]); } catch { throw err('추적 설정 형식을 확인해 주세요.'); }
  if (!obj(body)) throw err('추적 설정 형식을 확인해 주세요.');
  const files = new Map(); let total = 0;
  for (const [key,file] of form) {
    if (key === 'settings') continue;
    if (!/^f\d{1,3}$/.test(key) || files.has(key) || files.size >= MAX_SOURCES || typeof file === 'string') throw err('저장할 RAW 파일 목록을 확인해 주세요.');
    const name = file.name.split(/[\\/]/).at(-1).replace(/[\x00-\x1f\x7f]/g, '_');
    if (!name || name.length > 255 || !typeOK.test(name)) throw err('원본 파일의 이름과 확장자를 확인해 주세요.');
    if (!file.size || file.size > MAX_FILE) throw err('RAW 원본은 파일 하나당 30MB까지 저장할 수 있어요.', 413);
    total += file.size;
    if (total > MAX_FILES) throw err('RAW 원본은 추적 하나에 합계 90MB까지 보관할 수 있어요.', 413);
    const bytes = Buffer.from(await file.arrayBuffer());
    const blob = createHash('sha256').update(bytes).digest('hex');
    files.set(key,{name, size:file.size, blob, bytes});
  }
  return {body, files};
}

export function rawScopes(sources, devices) {
  return Object.fromEntries(SCOPES.map(k=>[k,Creative.mergeRaw(sources.filter(s=>s.scope===k && (k==='shared'||devices.includes(k))).map(s=>s.raw))]));
}

export function createRawArchive(dirOf, writeSafe) {
  const folder = id => path.join(dirOf(id),'raw');
  const manifestOf = (id, v) => path.join(folder(id),'manifest-'+v+'.json');
  const blobOf = (id, b) => path.join(folder(id),'blob-'+b);
  function read(t) {
    const version = rawVersion(t);
    if (!version) return [];
    try {
      if (!uuid.test(version)) throw Error();
      const data = JSON.parse(fs.readFileSync(manifestOf(t.id,version),'utf8'));
      if (data.schema!==1 || !Array.isArray(data.sources) || !data.sources.length || data.sources.length>MAX_SOURCES) throw Error();
      for (const s of data.sources) {
        if (!obj(s) || !uuid.test(s.id) || !sha.test(s.blob) || !SCOPES.includes(s.scope) || !typeOK.test(s.name) || !Number.isSafeInteger(s.size) || s.size<1 || s.size>MAX_FILE) throw Error();
      }
      return data.sources;
    } catch { throw err('저장한 RAW 목록을 읽을 수 없어요. 기존 RAW를 덮어쓰지 않았어요.', 500); }
  }
  function prepare(t, requested, files) {
    if (!Array.isArray(requested) || requested.length > MAX_SOURCES) throw err('RAW 자료는 추적 하나에 256개까지 저장할 수 있어요.');
    const before = read(t), prior = new Map(before.map(s=>[s.id,s])), used = new Set(), seen = new Set(), blobs = new Map(), supplied = new Map();
    const sources = requested.map(s=>{
      if (!obj(s)) throw err('RAW 항목의 형식을 확인해 주세요.');
      if (Object.hasOwn(s,'id')) {
        const found = prior.get(s.id);
        if (!found || seen.has(found.id) || Object.keys(s).length!==1) throw err('저장된 RAW 항목이 바뀌었어요. 설정을 다시 열어 주세요.', 409);
        seen.add(found.id); blobs.set(found.blob,found.size); return found;
      }
      const f = files.get(s.file);
      if (!f || !SCOPES.includes(s.scope) || typeof s.label!=='string' || !s.label.trim() || s.label.length>512 || !obj(s.raw)) throw err('RAW 원본과 검증 자료를 함께 보내 주세요.');
      const raw = Creative.mergeRaw([s.raw]);
      if (!kinds.some(k=>raw[k].length)) throw err('보관할 키워드 또는 소재 RAW가 없어요.');
      used.add(s.file); blobs.set(f.blob,f.size); supplied.set(f.blob,f);
      return {id:randomUUID(), scope:s.scope, label:s.label, name:f.name, size:f.size, blob:f.blob, raw};
    });
    if (used.size!==files.size) throw err('저장에 사용하지 않은 원본 파일이 있어요. RAW 목록을 다시 확인해 주세요.');
    if ([...blobs.values()].reduce((a,b)=>a+b,0)>MAX_FILES) throw err('RAW 원본은 기존 파일과 합쳐 추적 하나에 90MB까지 보관할 수 있어요.', 413);
    rawScopes(sources,['pc','mo']); // 사용하지 않는 기기에도 저장 가능한 구조와 행 수인지 검사한다.
    if (Buffer.byteLength(JSON.stringify({schema:1,sources}))>MAX_SETTINGS) throw err('기존 자료를 포함한 검증용 RAW가 너무 커요 (25MB까지).', 413);
    return {before,sources,blobs,supplied};
  }
  // 새 추적에 원본 스냅샷을 독립 보관한다. 원본은 수정하지 않고 경로만 교체하는 파일이다.
  function stage(id, draft) {
    if (!draft.sources.length) return '';
    const version = randomUUID(), made = [];
    try {
      fs.mkdirSync(folder(id),{recursive:true});
      for (const [blob,size] of draft.blobs) {
        const file = blobOf(id,blob), saved = fs.statSync(file,{throwIfNoEntry:false});
        if (!saved && draft.supplied.has(blob)) { writeSafe(file,draft.supplied.get(blob).bytes); made.push(file); }
        else if (!saved && draft.from) {
          const source = blobOf(draft.from, blob), original = fs.statSync(source, {throwIfNoEntry:false});
          if (!original?.isFile() || original.size!==size) throw Error('보관 중인 원본 파일이 없거나 크기가 달라요.');
          try { fs.linkSync(source,file); }
          catch (e) {
            if (!['EXDEV','EPERM','ENOTSUP','EOPNOTSUPP','ENOSYS','EMLINK'].includes(e.code)) throw e;
            fs.copyFileSync(source,file,fs.constants.COPYFILE_EXCL);
          }
          made.push(file);
        }
        else if (!saved?.isFile() || saved.size!==size) throw Error('보관 중인 원본 파일이 없거나 크기가 달라요.');
      }
      writeSafe(manifestOf(id,version),JSON.stringify({schema:1,sources:draft.sources}));
      return version;
    } catch (e) {
      for (const file of made) { try { fs.rmSync(file,{force:true}); } catch {} }
      throw err('RAW 원본을 저장하지 못했어요. 기존 설정은 그대로예요. '+e.message, 500);
    }
  }
  // tracker.json의 원자적 교체가 끝난 다음에만 이전 스냅샷과 참조하지 않는 원본을 정리한다.
  function prune(id, version, sources) {
    const keep = new Set(sources.map(s=>'blob-'+s.blob));
    if (version) keep.add('manifest-'+version+'.json');
    try {
      for (const name of fs.readdirSync(folder(id))) {
        const m = /^manifest-(.+)\.json$/.exec(name);
        if (keep.has(name) || !(name.startsWith('blob-') && sha.test(name.slice(5)) || m && uuid.test(m[1]))) continue;
        try { fs.rmSync(path.join(folder(id),name),{force:true}); } catch {} // 잠겨 있으면 다음 저장에서 다시 시도
      }
    } catch {}
  }
  function list(t) {
    return { version:rawVersion(t), sources:read(t).map(({blob,...s})=>s) };
  }
  function download(t,id,res) {
    const entry = read(t).find(s=>s.id===id);
    if (!entry) throw err('저장한 RAW 원본이 없어요. 설정을 다시 열어 주세요.',404);
    let bytes;
    try {
      bytes = fs.readFileSync(blobOf(t.id,entry.blob));
      if (bytes.length!==entry.size || createHash('sha256').update(bytes).digest('hex')!==entry.blob) throw Error();
    } catch { throw err('보관한 RAW 원본을 읽을 수 없어요.',500); }
    const name = encodeURIComponent(entry.name).replace(/[!'()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
    res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Disposition':"attachment; filename*=UTF-8''"+name,'Content-Length':bytes.length,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
    return res.end(bytes);
  }
  function reuse(t, devices) {
    const sources = read(t).filter(s=>s.scope==='shared'||devices.includes(s.scope));
    return {sources, from:t.id, blobs:new Map(sources.map(s=>[s.blob,s.size])), supplied:new Map()};
  }
  return {read,prepare,stage,prune,list,download,reuse};
}

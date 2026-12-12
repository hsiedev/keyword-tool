import fs from 'node:fs';
import path from 'node:path';
import NaverExport from './public/naver-export.js';

const validId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(id);
const nameOf = v => typeof v === 'string' ? v.trim() : '';
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };

export function createSourceCatalog(file) {
  function read() {
    let raw;
    try { raw = fs.readFileSync(file, 'utf8'); }
    catch (e) { if (e.code === 'ENOENT') return []; throw e; }
    let sources;
    try { sources = JSON.parse(raw)?.sources; } catch {}
    if (!Array.isArray(sources)) fail(503, '기존 키워드 목록 파일을 읽을 수 없어 변경하지 않았어요.');
    return sources;
  }
  function write(sources) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ updatedAt: new Date().toISOString(), sources }));
    try { fs.renameSync(tmp, file); }
    catch (e) { try { fs.unlinkSync(tmp); } catch {} throw e; }
  }
  function apply(op, b) {
    const id = b?.id;
    if (!validId(id)) fail(400, '키워드 목록 ID를 확인해 주세요.');
    const name = nameOf(b?.name);
    if (op !== 'delete' && (!name || name.length > 80)) fail(400, '목록 이름을 80자 이내로 입력해 주세요.');
    let keywords, dropped = [];
    if (op === 'append') {
      if (!Array.isArray(b.keywords) || b.keywords.some(k => typeof k !== 'string')) fail(400, '키워드 형식을 확인해 주세요.');
      // 네이버에서 복사·내려받은 목록의 머리글('키워드')과 요약 줄('키워드 122개 결과')은 빼고 저장해요 (재설계 Phase 0)
      const cleaned = NaverExport.cleanKeywords(b.keywords);
      dropped = cleaned.dropped;
      keywords = [...new Set(cleaned.keywords.map(k => k.trim()).filter(Boolean))];
      if (!keywords.length) fail(400, dropped.length ? '머리글·요약 줄만 있어 저장할 키워드가 없어요.' : '저장할 키워드가 없어요.');
    }
    // One synchronous read/mutation/replace. Clients never supply the entire collection.
    const sources = read();
    const at = sources.findIndex(s => String(s?.id) === id);
    if (op === 'append') {
      if (at >= 0) fail(409, '이미 존재하는 목록 ID예요.');
      const source = { id, name, keywords, addedAt: Number.isSafeInteger(b.addedAt) && b.addedAt > 0 ? b.addedAt : Date.now() };
      write([...sources, source]);
      return { ok: true, source, dropped };
    }
    if (at < 0) fail(404, '다른 창에서 이 목록을 삭제했어요.');
    const current = sources[at];
    if (typeof b.expectedName !== 'string') fail(400, '목록을 다시 읽고 시도해 주세요.');
    if (b.expectedName !== current.name) fail(409, '다른 창에서 이름을 바꿨어요. 새 이름을 확인한 뒤 다시 시도해 주세요.');
    if (op === 'rename') {
      const source = { ...current, name };
      sources[at] = source;
      write(sources);
      return { ok: true, source };
    }
    if (op === 'delete') {
      sources.splice(at, 1);
      write(sources);
      return { ok: true, id };
    }
    fail(405, '지원하지 않는 키워드 목록 작업이에요.');
  }
  return { read, write, apply };
}

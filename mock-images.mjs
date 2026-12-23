import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

export const MOCK_IMAGE_ROUTE = '/api/ad-mock/image';
const MIME = { png: 'image/png', jpg: 'image/jpeg' };
const PNG = Buffer.from('89504e470d0a1a0a', 'hex');
const JPEG = Buffer.from('ffd8ff', 'hex');

export function createMockImages(dir) {
  return async (req, res, u, readBody, send) => {
    if (req.method === 'GET') {
      const id = u.searchParams.get('id') || '';
      const match = /^[a-f0-9]{64}\.(png|jpg)$/.exec(id);
      if (!match) return send(res, 400, { error: '이미지 주소가 올바르지 않아요' });
      let data;
      try { data = await fs.readFile(path.join(dir, id)); }
      catch (e) { if (e.code !== 'ENOENT') throw e; return send(res, 404, { error: '목업 이미지를 찾지 못했어요' }); }
      res.writeHead(200, { 'Content-Type': MIME[match[1]], 'Content-Length': data.length,
        'Cache-Control': 'private, max-age=86400, immutable', 'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'same-origin' });
      return res.end(data);
    }
    if (req.method !== 'POST') return send(res, 405, { error: 'GET/POST만 돼요' });
    // 원본이 아니라 브라우저에서 크기를 줄인 미리보기만 받으므로 기존 JSON 한도 안에 들어와요.
    const body = await readBody(req);
    const m = typeof body?.preview === 'string' && /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(body.preview);
    if (!m || m[2].length % 4) return send(res, 400, { error: '이미지 변환 결과가 올바르지 않아요' });
    const data = Buffer.from(m[2], 'base64');
    const isPng = m[1] === 'png', sig = isPng ? PNG : JPEG;
    if (!data.subarray(0, sig.length).equals(sig)) return send(res, 400, { error: '이미지 형식이 올바르지 않아요' });
    const id = `${createHash('sha256').update(data).digest('hex')}.${isPng ? 'png' : 'jpg'}`;
    await fs.mkdir(dir, { recursive: true });
    const file = path.join(dir, id);
    // 동일 미리보기는 재사용해요. 여러 그룹이 참조할 수 있어서 그룹 삭제 시 파일을 지우지 않아요.
    try { await fs.access(file); }
    catch (e) {
      if (e.code !== 'ENOENT') throw e;
      const tmp = `${file}.${randomUUID()}.tmp`;
      try { await fs.writeFile(tmp, data, { flag: 'wx' }); await fs.rename(tmp, file); }
      finally { await fs.rm(tmp, { force: true }).catch(() => {}); }
    }
    return send(res, 200, { src: `${MOCK_IMAGE_ROUTE}?id=${id}` });
  };
}

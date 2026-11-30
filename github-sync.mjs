// GitHub 자동 백업: 이 폴더의 코드를 GitHub 저장소에 올림 (git 설치 없이 GitHub API로)
// - 공개 저장소일 수 있어서: 맨 위 폴더는 정한 파일만 올리고, 설정의 키(config.json · GitHub 토큰)가 들어 있는 파일은 올리지 않음
// - 설정: data\github.json { owner, repo, branch, token, includeData }  ← 이 파일은 올리지 않음
// - 서버가 켜질 때 + 파일이 바뀌면 30초 뒤 자동으로 올림. 바뀐 게 없으면 아무것도 안 함
// - 커밋 메시지: data\next-commit.txt 가 있으면 그 내용(올린 뒤 지움), 없으면 "자동 백업: 바뀐 파일 목록"
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

// 외부 요청 시간 제한: 응답이 없으면 끝없이 기다리지 않고 쉬운 말로 알려줌
function tfetch(url, opt = {}, ms = 30000) {
  const t = AbortSignal.timeout(ms);
  return fetch(url, { ...opt, signal: opt.signal ? AbortSignal.any([opt.signal, t]) : t }).catch((e) => {
    if (e?.name === 'TimeoutError' || (e?.name === 'AbortError' && t.aborted)) { let h = ''; try { h = new URL(url).host; } catch {} throw new Error(`${h || '외부 서버'}에서 ${Math.round(ms / 1000)}초 동안 응답이 없어 멈췄어요. 잠시 뒤 다시 해 주세요`); }
    throw e;
  });
}

// 맨 위 폴더에서 올리는 파일: 코드(.mjs) · 실행 파일(.bat .cmd .ps1) · 설명서 4개 · .gitignore. 이름에 키·백업·복사본 같은 말이 있으면 뺌
const RISKY = /(secret|token|credential|password|passwd|api[-_ ]?key|backup|백업|복사본|사본|\(\d+\))/i;
const rootOk = (f) => (/\.(mjs|bat|cmd|ps1)$/i.test(f) || /^(README|CHANGELOG|ARCHITECTURE|AGENTS)\.md$/i.test(f) || f === '.gitignore') && !RISKY.test(f);
// 키 모양 글자 (GitHub 토큰 · Google API 키 · OpenAI/Anthropic 키)
const KEY_RE = /(ghp_|gho_|ghs_|ghu_|github_pat_)[A-Za-z0-9_]{20,}|AIza[0-9A-Za-z_-]{35}|sk-(ant-)?[A-Za-z0-9_-]{24,}/;

export function createGitSync(root) {
  const CFG = path.join(root, 'data', 'github.json');
  const STATE = path.join(root, 'data', 'github-state.json');
  const MSG = path.join(root, 'data', 'next-commit.txt');
  let state = {};
  try { state = JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch {}
  let running = null, timer = null;
  const saveState = (s) => { state = { ...state, ...s }; try { fs.writeFileSync(STATE + '.tmp', JSON.stringify(state, null, 2)); fs.renameSync(STATE + '.tmp', STATE); } catch {} };
  const cfg = () => { try { return JSON.parse(fs.readFileSync(CFG, 'utf8')); } catch { return null; } };

  // 올릴 파일: 코드·문서·화면 + 화면/규칙 설정. 키(config.json)·캐시·내 데이터·백업은 제외
  function listFiles(includeData) {
    const out = [];
    const add = (rel) => { const abs = path.join(root, rel); try { if (fs.statSync(abs).isFile()) out.push(rel.split(path.sep).join('/')); } catch {} };
    for (const f of fs.readdirSync(root)) if (rootOk(f)) add(f);
    const walk = (dir) => { for (const f of fs.readdirSync(path.join(root, dir))) { const rel = path.join(dir, f); const st = fs.statSync(path.join(root, rel)); if (st.isDirectory()) walk(rel); else if (!/\.tmp$/i.test(f) && !RISKY.test(f)) add(rel); } };
    try { walk('public'); } catch {}
    try { walk('tests'); } catch {}
    // data/settings.json(금지 키워드 · AI 지시문 등)은 공개 저장소라 올리지 않음
    if (includeData) {
      add(path.join('data', 'existing-keywords.json'));
      try { walk(path.join('data', 'bulk-history')); } catch {}
    }
    return [...new Set(out)].sort();
  }
  // 올리기 전 검사: 설정의 키 값이나 키 모양 글자가 들어 있는 파일은 빼고, 그 목록을 따로 돌려줌
  function secretValues() {
    const out = new Set(), add = (v) => { if (typeof v === 'string' && v.trim().length >= 12) out.add(v.trim()); };
    try { const c = JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8')); for (const k of ['adApiKey', 'adSecret', 'clientSecret', 'geminiKey', 'youtubeKey']) add(c[k]); } catch {}
    add(cfg()?.token);
    return [...out];
  }
  function safeFiles(includeData) {
    const keys = secretValues(), files = [], held = [];
    for (const p of listFiles(includeData)) {
      let buf; try { buf = fs.readFileSync(path.join(root, p)); } catch { continue; }
      const s = buf.toString('utf8');
      if (keys.some((v) => s.includes(v)) || KEY_RE.test(s)) held.push(p); else files.push({ p, buf });
    }
    return { files, held };
  }
  const blobSha = (buf) => crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');

  async function api(c, method, p, body) {
    const r = await tfetch(`https://api.github.com/repos/${c.owner}/${c.repo}${p}`, {
      method,
      headers: { Authorization: `Bearer ${c.token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'keyword-tool', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const t = await r.text();
    let j; try { j = JSON.parse(t); } catch { j = { message: t }; }
    if (!r.ok) {
      const e = new Error(r.status === 401 ? 'GitHub 토큰이 만료됐거나 잘못됐어요 (설정 › API 설정 › GitHub에서 새 토큰을 넣어주세요)' : r.status === 403 || r.status === 404 ? `저장소에 쓸 권한이 없어요 (${r.status}). 토큰의 저장소·권한(Contents 읽기·쓰기)을 확인해 주세요` : `GitHub 오류 ${r.status}: ${String(j.message || '').slice(0, 160)}`);
      e.status = r.status; throw e;
    }
    return j;
  }

  // 로컬과 저장소를 비교해 바뀐 파일만 한 커밋으로 올림
  async function sync(reason = '') {
    if (running) return running;
    running = (async () => {
      const c = cfg();
      if (!c?.token || !c.owner || !c.repo) return { ok: false, skipped: '설정 없음' };
      const branch = c.branch || 'main';
      try {
        const ref = await api(c, 'GET', `/git/ref/heads/${branch}`);
        const head = ref.object.sha;
        const commit = await api(c, 'GET', `/git/commits/${head}`);
        const tree = await api(c, 'GET', `/git/trees/${commit.tree.sha}?recursive=1`);
        const remote = new Map(tree.tree.filter((x) => x.type === 'blob').map((x) => [x.path, x.sha]));
        const { files: picked, held } = safeFiles(!!c.includeData);
        const heldNote = held.length ? `키가 들어 있어 올리지 않은 파일: ${held.slice(0, 3).join(', ')}${held.length > 3 ? ` 외 ${held.length - 3}개` : ''}` : '';
        if (held.length) console.log('  GitHub 백업: ' + heldNote);
        const local = picked.map((f) => ({ ...f, sha: blobSha(f.buf) }));
        const names = new Set(local.map((f) => f.p));
        const changed = local.filter((f) => remote.get(f.p) !== f.sha);
        const removed = [...remote.keys()].filter((p) => !names.has(p));
        if (!changed.length && !removed.length) { saveState({ lastCheck: Date.now(), error: heldNote, pending: 0, held }); return { ok: true, changed: 0, held }; }
        for (const f of changed) {
          const b = await api(c, 'POST', '/git/blobs', { content: f.buf.toString('base64'), encoding: 'base64' });
          f.sha = b.sha;
        }
        const t = await api(c, 'POST', '/git/trees', { tree: local.map((f) => ({ path: f.p, mode: /\.(bat|cmd)$/i.test(f.p) ? '100644' : '100644', type: 'blob', sha: f.sha })) });
        let message = '', msgRaw = null;
        try { msgRaw = fs.readFileSync(MSG, 'utf8'); message = msgRaw.trim(); } catch {}
        const list = [...changed.map((f) => f.p), ...removed.map((p) => p + ' (삭제)')];
        if (!message) message = `자동 백업: ${list.slice(0, 6).join(', ')}${list.length > 6 ? ` 외 ${list.length - 6}개` : ''}`;
        message += `\n\n바뀐 파일 (${list.length}):\n${list.map((x) => '- ' + x).join('\n')}`;
        const nc = await api(c, 'POST', '/git/commits', { message, tree: t.sha, parents: [head] });
        await api(c, 'PATCH', `/git/refs/heads/${branch}`, { sha: nc.sha });
        // 읽은 설명만 지움 (올리는 동안 새로 쓴 설명은 다음 커밋에 씀)
        try { if (msgRaw != null && fs.readFileSync(MSG, 'utf8') === msgRaw) fs.unlinkSync(MSG); } catch {}
        saveState({ lastSync: Date.now(), lastCheck: Date.now(), lastCommit: nc.sha, lastMessage: message.split('\n')[0], lastFiles: list, error: heldNote, pending: 0, held });
        console.log(`  GitHub 백업: ${list.length}개 파일 올림 (${nc.sha.slice(0, 7)})${reason ? ' · ' + reason : ''}`);
        return { ok: true, changed: list.length, commit: nc.sha, files: list };
      } catch (e) {
        saveState({ lastCheck: Date.now(), error: e.message });
        console.log('  GitHub 백업 실패: ' + e.message);
        return { ok: false, error: e.message };
      }
    })();
    try { return await running; } finally { running = null; }
  }

  // 파일이 바뀌면 30초 뒤 올림 (연달아 고치면 마지막 수정 30초 뒤 한 번)
  function schedule(why) {
    clearTimeout(timer);
    saveState({ pending: (state.pending || 0) + 1 });
    timer = setTimeout(() => sync(why), 30000);
  }
  function watch() {
    const skip = /^(config\.json|cache\.json|github-state\.json|github\.json)$|\.tmp$/i;
    const w = (dir, filter) => { try { fs.watch(path.join(root, dir), { recursive: dir === 'public' || dir === 'tests' }, (ev, f) => { if (f && !skip.test(path.basename(String(f))) && (!filter || filter(String(f)))) schedule(path.join(dir, String(f))); }); } catch {} };
    w('.', (f) => rootOk(f));
    w('public');
    w('tests');
    w('data', (f) => f === 'settings.json' || f === 'next-commit.txt' || (cfg()?.includeData && /^(existing-keywords\.json|bulk-history)/.test(f)));
  }
  function start() {
    if (!cfg()?.token) return;
    setTimeout(() => sync('서버 시작'), 5000);
    watch();
  }
  function status() {
    const c = cfg();
    return {
      configured: !!c?.token, owner: c?.owner || '', repo: c?.repo || '', branch: c?.branch || 'main', includeData: !!c?.includeData,
      tokenHint: c?.token ? c.token.slice(0, 4) + '••••' + c.token.slice(-4) : '', expires: c?.expires || '',
      url: c?.owner ? `https://github.com/${c.owner}/${c.repo}` : '', ...state, running: !!running,
    };
  }
  function setConfig(b) {
    const c = cfg() || { branch: 'main' };
    for (const k of ['owner', 'repo', 'branch', 'expires']) if (typeof b[k] === 'string' && b[k].trim()) c[k] = b[k].trim();
    if (typeof b.token === 'string' && b.token.trim() && !b.token.includes('••••')) c.token = b.token.trim();
    if (typeof b.includeData === 'boolean') c.includeData = b.includeData;
    fs.mkdirSync(path.dirname(CFG), { recursive: true });
    fs.writeFileSync(CFG + '.tmp', JSON.stringify(c, null, 2)); fs.renameSync(CFG + '.tmp', CFG);
    return status();
  }
  return { sync, start, status, setConfig, listFiles, safeFiles };
}

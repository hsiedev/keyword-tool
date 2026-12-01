// GitHub 자동 백업: 이 폴더의 코드를 GitHub 저장소에 올림 (git 설치 없이 GitHub API로)
// - 공개 저장소일 수 있어서: 맨 위 폴더는 정한 파일만 올리고, 설정의 키(config.json · GitHub 토큰)가 들어 있는 파일은 올리지 않음
// - 설정: data\github.json { owner, repo, branch, token, includeData }  ← 이 파일은 올리지 않음
// - 서버가 켜질 때 + 파일이 바뀌면 30초 뒤 자동으로 올림. 바뀐 게 없으면 아무것도 안 함
// - 커밋 메시지: data\next-commit.txt 가 있으면 그 내용(올린 뒤 지움), 없으면 "자동 백업: 바뀐 파일 목록"
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

// 원격 파일은 삭제하지 않으며, 원격에서 변경된 파일은 이 PC가 자동으로 덮어쓰지 않음.
class SyncError extends Error {}
const isSha = (s) => typeof s === 'string' && /^[0-9a-f]{40}$/.test(s);
const isMode = (x) => x === '100644' || x === '100755';
const regular = (x) => x?.type === 'blob' && isMode(x.mode);
const branchOf = (c) => typeof c?.branch === 'string' && c.branch ? c.branch : 'main';
const targetOf = (c) => typeof c?.owner === 'string' && typeof c?.repo === 'string' && c.owner && c.repo
  ? JSON.stringify([c.owner.toLowerCase(), c.repo.toLowerCase(), branchOf(c)]) : null;
const historyError = 'GitHub 백업 보류: 이전 백업 커밋이 현재 브랜치에 있는지 확인할 수 없어요. 저장소와 브랜치를 확인해 주세요';
const PRIVATE = /^(?:config\.json|settings\.json|github(?:-state)?\.json|next-commit\.txt)$/i;

// 맨 위 폴더에서 올리는 파일: 코드(.mjs) · 실행 파일(.bat .cmd .ps1) · 설명서 4개 · .gitignore. 이름에 키·백업·복사본 같은 말이 있으면 뺌
const RISKY = /(secret|token|credential|password|passwd|api[-_ ]?key|backup|백업|복사본|사본|\(\d+\))/i;
// 백업 기능의 소스 3개만 예외. 백업 결과물과 복사본은 계속 제외.
const BACKUP_CODE = new Set(['local-backup.mjs', 'public/local-backup.js', 'tests/local-backup.mjs']);
const rootOk = (f) => BACKUP_CODE.has(f) || ((/\.(mjs|bat|cmd|ps1)$/i.test(f) || /^(README|CHANGELOG|ARCHITECTURE|AGENTS)\.md$/i.test(f) || f === '.gitignore') && !RISKY.test(f));
// 키 모양 글자 (GitHub 토큰 · Google API 키 · OpenAI/Anthropic 키)
const KEY_RE = /(ghp_|gho_|ghs_|ghu_|github_pat_)[A-Za-z0-9_]{20,}|AIza[0-9A-Za-z_-]{35}|sk-(ant-)?[A-Za-z0-9_-]{24,}/;

export function createGitSync(root) {
  const CFG = path.join(root, 'data', 'github.json');
  const STATE = path.join(root, 'data', 'github-state.json');
  const MSG = path.join(root, 'data', 'next-commit.txt');
  const cfg = () => { try { return JSON.parse(fs.readFileSync(CFG, 'utf8')); } catch { return null; } };
  let state = {};
  try { const s = JSON.parse(fs.readFileSync(STATE, 'utf8')); if (s && typeof s === 'object' && !Array.isArray(s)) state = s; } catch {}
  // 구 버전의 대상 없는 lastCommit은 시작 시 설정에만 묶고, 대상 변경 후 재사용하지 않음.
  const legacyTarget = Object.hasOwn(state, 'legacyTarget') ? state.legacyTarget : !state.trust && isSha(state.lastCommit) ? targetOf(cfg()) : null;
  let running = null, timer = null;
  const saveState = (s) => {
    const next = { legacyTarget, ...state, ...s };
    try { fs.writeFileSync(STATE + '.tmp', JSON.stringify(next, null, 2)); fs.renameSync(STATE + '.tmp', STATE); state = next; return true; } catch { return false; }
  };

  // 올릴 파일: 코드·문서·화면 + 화면/규칙 설정. 키(config.json)·캐시·내 데이터·백업은 제외
  function listFiles(includeData) {
    const out = [];
    const isDir = (rel) => { try { return fs.lstatSync(path.join(root, rel)).isDirectory(); } catch { return false; } };
    const add = (rel) => { try { if (fs.lstatSync(path.join(root, rel)).isFile()) out.push(rel.split(path.sep).join('/')); } catch {} };
    for (const f of fs.readdirSync(root)) if (rootOk(f)) add(f);
    const walk = (dir) => {
      if (!isDir(dir)) return; // 다른 폴더 또는 개인 파일을 가리키는 링크는 따라가지 않음.
      try {
        for (const f of fs.readdirSync(path.join(root, dir))) {
          const rel = path.join(dir, f);
          if (BACKUP_CODE.has(rel.split(path.sep).join('/'))) { add(rel); continue; }
          if (/\.tmp$/i.test(f) || RISKY.test(f) || PRIVATE.test(f)) continue;
          if (isDir(rel)) walk(rel); else add(rel);
        }
      } catch {}
    };
    walk('public');
    walk('tests');
    // data/settings.json(금지 키워드 · AI 지시문 등)은 includeData와 무관하게 제외.
    if (includeData && isDir('data')) {
      add(path.join('data', 'existing-keywords.json'));
      walk(path.join('data', 'bulk-history'));
    }
    return [...new Set(out)].sort();
  }
  // 올리기 전 검사: 설정의 키 값이나 키 모양 글자가 들어 있는 파일은 빼고, 그 목록을 따로 돌려줌
  function secretValues(c) {
    const out = new Set(), add = (v) => { if (typeof v === 'string' && v.trim().length >= 12) out.add(v.trim()); };
    try { const c = JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8')); for (const k of ['adApiKey', 'adSecret', 'clientSecret', 'geminiKey', 'youtubeKey']) add(c[k]); } catch {}
    add(c?.token);
    return [...out];
  }
  const sensitive = (s, keys) => keys.some((v) => s.includes(v)) || KEY_RE.test(s);
  function safeFiles(includeData, keys = secretValues(cfg())) {
    const files = [], held = [];
    for (const p of listFiles(includeData)) {
      if (sensitive(p, keys) || /[\x00-\x1f\x7f]/.test(p)) { held.push('(민감한 파일명)'); continue; }
      let buf; try { buf = fs.readFileSync(path.join(root, p)); } catch { continue; }
      if (sensitive(buf.toString('utf8'), keys)) held.push(p); else files.push({ p, buf });
    }
    return { files, held };
  }
  const blobSha = (buf) => crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');

  async function api(c, method, p, body) {
    let r;
    const signal = AbortSignal.timeout(30000);
    try {
      r = await fetch(`https://api.github.com/repos/${encodeURIComponent(c.owner)}/${encodeURIComponent(c.repo)}${p}`, {
        method, signal, redirect: 'error',
        headers: { Authorization: `Bearer ${c.token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'keyword-tool', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (r.ok) return await r.json();
    } catch {
      throw new SyncError(signal.aborted ? 'GitHub에서 30초 동안 응답이 없었어요. 잠시 뒤 다시 해 주세요' : 'GitHub 응답을 읽지 못했어요. 잠시 뒤 다시 해 주세요');
    }
    // 원격 응답이나 오류 객체에 포함된 요청 값을 화면/로그에 노출하지 않음.
    if (method === 'PATCH' && (r.status === 409 || r.status === 422)) throw new SyncError('GitHub 백업 보류: 원격 브랜치가 바뀌었거나 브랜치 규칙이 업데이트를 막았어요');
    if (r.status === 401) throw new SyncError('GitHub 토큰이 만료됐거나 잘못됐어요 (설정 › API 설정 › GitHub에서 새 토큰을 넣어주세요)');
    if (r.status === 403 || r.status === 404) throw new SyncError(`저장소나 브랜치를 읽거나 쓸 수 없어요 (${r.status}). 저장소·브랜치·토큰 권한을 확인해 주세요`);
    throw new SyncError(`GitHub 오류 (${r.status}). 잠시 뒤 다시 해 주세요`);
  }

  async function readHead(c, branchPath) {
    const ref = await api(c, 'GET', `/git/ref/heads/${branchPath}`);
    if (!isSha(ref?.object?.sha)) throw new SyncError('GitHub의 현재 커밋을 확인하지 못해 백업을 멈췄어요');
    return ref.object.sha;
  }
  async function readTree(c, head) {
    const commit = await api(c, 'GET', `/git/commits/${head}`);
    const sha = commit?.tree?.sha;
    if (!isSha(sha)) throw new SyncError('GitHub의 파일 목록을 확인하지 못해 백업을 멈췄어요');
    const tree = await api(c, 'GET', `/git/trees/${sha}?recursive=1`);
    if (tree?.truncated !== false || !Array.isArray(tree.tree)) throw new SyncError('GitHub의 전체 파일 목록을 확인하지 못해 백업을 멈췄어요');
    const entries = new Map();
    for (const x of tree.tree) {
      if (typeof x?.path !== 'string' || !x.path || !isSha(x.sha) || !['blob', 'tree', 'commit'].includes(x.type) || entries.has(x.path)) {
        throw new SyncError('GitHub의 파일 목록을 확인하지 못해 백업을 멈췄어요');
      }
      entries.set(x.path, x);
    }
    return { sha, entries };
  }
  async function anchorTree(c, anchor, head, live) {
    if (anchor === head) return live;
    let compare;
    try { compare = await api(c, 'GET', `/compare/${anchor}...${head}`); } catch { throw new SyncError(historyError); }
    if (compare?.status !== 'ahead' || compare.merge_base_commit?.sha !== anchor) throw new SyncError(historyError);
    return readTree(c, anchor);
  }
  function loadTrust(target) {
    const trust = state.trust;
    if (trust?.target !== target) return null;
    if (trust.version !== 1 || !isSha(trust.head) || !Array.isArray(trust.files)) throw new SyncError(historyError);
    const files = new Map();
    for (const item of trust.files) {
      if (!Array.isArray(item) || typeof item[0] !== 'string' || !isSha(item[1]) || !isMode(item[2]) || files.has(item[0])) throw new SyncError(historyError);
      files.set(item[0], { sha: item[1], mode: item[2] });
    }
    return { head: trust.head, files };
  }
  const trustRecord = (target, head, files) => ({ version: 1, target, head, files: [...files].map(([p, x]) => [p, x.sha, x.mode]) });

  // 로컬의 검증된 변경만 현 원격 브랜치에 한 커밋으로 올림.
  async function sync() {
    if (running) return running;
    running = (async () => {
      const c = cfg(), target = targetOf(c);
      if (typeof c?.token !== 'string' || !c.token || !target) return { ok: false, skipped: '설정 없음' };
      const branchPath = branchOf(c).split('/').map(encodeURIComponent).join('/');
      const current = () => { const d = cfg(); return targetOf(d) === target && !!d?.includeData === !!c.includeData; };
      const requireCurrent = () => { if (!current()) throw new SyncError('백업 설정이 바뀌었어요. 새 설정으로 다시 확인해 주세요'); };
      try {
        if (!Object.hasOwn(state, 'legacyTarget') && !saveState({})) throw new SyncError('이전 백업 대상을 저장하지 못해 백업을 멈췄어요');
        const head = await readHead(c, branchPath);
        const live = await readTree(c, head);
        const keys = secretValues(c);
        const { files: picked, held } = safeFiles(!!c.includeData, keys);
        const heldNote = held.length ? `키가 들어 있거나 민감한 이름이라 올리지 않은 파일 ${held.length}개` : '';
        if (held.length) console.log('  GitHub 백업: ' + heldNote);
        const local = picked.map((f) => ({ ...f, sha: blobSha(f.buf) }));
        let trusted = loadTrust(target), prior = null;
        if (trusted) {
          prior = await anchorTree(c, trusted.head, head, live);
        } else if (state.legacyTarget === target && isSha(state.lastCommit)) {
          // 구 버전의 lastCommit은 이 PC가 통째로 올린 스냅샷. 동일 커밋이나 검증한 조상만 사용.
          const anchor = state.lastCommit;
          prior = await anchorTree(c, anchor, head, live);
          const files = new Map();
          for (const { p } of local) if (regular(prior.entries.get(p))) files.set(p, prior.entries.get(p));
          trusted = { head: anchor, files };
          requireCurrent();
          if (!saveState({ legacyTarget: null, trust: trustRecord(target, anchor, files) })) throw new SyncError('이전 백업 기준을 저장하지 못해 백업을 멈췄어요');
        }
        const baseline = new Map(trusted?.files);
        const changed = [], conflicts = [];
        for (const f of local) {
          const entry = live.entries.get(f.p), before = baseline.get(f.p);
          const parts = f.p.split('/');
          const blockedParent = parts.slice(0, -1).some((_, i) => {
            const parent = live.entries.get(parts.slice(0, i + 1).join('/'));
            return parent && parent.type !== 'tree';
          });
          if (!blockedParent && regular(entry) && entry.sha === f.sha) {
            baseline.set(f.p, entry); // 실제 로컬 내용이 일치할 때만 원격 내용을 이 PC의 기준으로 삼음.
          } else if (!blockedParent && (entry ? regular(entry) && before?.sha === entry.sha && before.mode === entry.mode
            : prior && !prior.entries.has(f.p) && !before)) {
            changed.push({ ...f, mode: entry?.mode || '100644' });
          } else {
            conflicts.push(f.p);
          }
        }
        requireCurrent();
        if (conflicts.length) {
          const summary = `${conflicts.slice(0, 3).join(', ')}${conflicts.length > 3 ? ` 외 ${conflicts.length - 3}개` : ''}`;
          const error = `GitHub 백업 보류: 원격과 다른 파일을 먼저 확인해 주세요: ${summary}${heldNote ? ` · ${heldNote}` : ''}`;
          saveState({ lastCheck: Date.now(), error, conflicts, held, pending: changed.length + conflicts.length });
          console.log(`  GitHub 백업 보류: 원격과 비교가 필요한 파일 ${conflicts.length}개`);
          return { ok: false, error, conflicts, held };
        }
        if (!changed.length) {
          if (!saveState({ legacyTarget: null, trust: trustRecord(target, head, baseline), lastCheck: Date.now(), error: heldNote, pending: 0, conflicts: [], held })) throw new SyncError('백업 기준을 저장하지 못했어요');
          return { ok: true, changed: 0, held };
        }
        let message = '', msgRaw = null;
        try { msgRaw = fs.readFileSync(MSG, 'utf8'); message = msgRaw.trim(); } catch {}
        if (sensitive(message, keys)) throw new SyncError('커밋 설명에 키가 들어 있어 백업을 멈췄어요. 설명에서 키를 지워 주세요');
        const list = changed.map((f) => f.p);
        if (!message) message = `자동 백업: ${list.slice(0, 6).join(', ')}${list.length > 6 ? ` 외 ${list.length - 6}개` : ''}`;
        message += `\n\n바뀐 파일 (${list.length}):\n${list.map((x) => '- ' + x).join('\n')}`;
        const write = (method, p, body) => { requireCurrent(); return api(c, method, p, body); };
        for (const f of changed) {
          const b = await write('POST', '/git/blobs', { content: f.buf.toString('base64'), encoding: 'base64' });
          if (b?.sha !== f.sha) throw new SyncError('올린 파일을 GitHub에서 확인하지 못해 백업을 멈췄어요');
          baseline.set(f.p, f);
        }
        // 현 원격 tree 위에 변경된 파일만 얹음. 로컬에 없는 파일은 삭제하지 않음.
        const t = await write('POST', '/git/trees', { base_tree: live.sha, tree: changed.map(({ p, mode, sha }) => ({ path: p, mode, type: 'blob', sha })) });
        if (!isSha(t?.sha)) throw new SyncError('GitHub에서 새 파일 목록을 확인하지 못했어요');
        const nc = await write('POST', '/git/commits', { message, tree: t.sha, parents: [head] });
        if (!isSha(nc?.sha)) throw new SyncError('GitHub에서 새 커밋을 확인하지 못했어요');
        if (await readHead(c, branchPath) !== head) throw new SyncError('GitHub 백업 보류: 올리는 동안 원격 브랜치가 바뀌었어요');
        const updated = await write('PATCH', `/git/refs/heads/${branchPath}`, { sha: nc.sha, force: false });
        if (updated?.object?.sha !== nc.sha) throw new SyncError('GitHub에서 브랜치 업데이트를 확인하지 못했어요');
        const saved = current() && saveState({ legacyTarget: null, trust: trustRecord(target, nc.sha, baseline), lastSync: Date.now(), lastCheck: Date.now(), lastCommit: nc.sha, lastMessage: message.split('\n')[0], lastFiles: list, error: heldNote, pending: 0, conflicts: [], held });
        // 읽은 설명만 지움 (올리는 동안 새로 쓴 설명은 다음 커밋에 씀).
        if (saved) { try { if (msgRaw != null && fs.readFileSync(MSG, 'utf8') === msgRaw) fs.unlinkSync(MSG); } catch {} }
        console.log(`  GitHub 백업: ${list.length}개 파일 올림 (${nc.sha.slice(0, 7)})${saved ? '' : ' · 로컬 기준 기록 안 됨'}`);
        return { ok: true, changed: list.length, commit: nc.sha, files: list, held, ...(saved ? {} : { warning: 'GitHub에 올렸지만, 이 PC에 백업 기준을 저장하지 못했어요' }) };
      } catch (e) {
        const error = e instanceof SyncError ? e.message : 'GitHub 백업을 완료하지 못했어요. 설정과 로컬 파일을 확인해 주세요';
        if (current()) saveState({ lastCheck: Date.now(), error, conflicts: [] });
        console.log('  GitHub 백업 실패: ' + error);
        return { ok: false, error };
      }
    })();
    try { return await running; } finally { running = null; }
  }

  // 파일이 바뀌면 30초 뒤 올림 (연달아 고치면 마지막 수정 30초 뒤 한 번)
  function schedule() {
    clearTimeout(timer);
    saveState({ pending: (state.pending || 0) + 1 });
    timer = setTimeout(sync, 30000);
  }
  function watch() {
    const skip = /^(config\.json|cache\.json|github-state\.json|github\.json)$|\.tmp$/i;
    const w = (dir, filter) => { try { fs.watch(path.join(root, dir), { recursive: dir === 'public' || dir === 'tests' }, (ev, f) => { if (f && !skip.test(path.basename(String(f))) && (!filter || filter(String(f)))) schedule(); }); } catch {} };
    w('.', (f) => rootOk(f));
    w('public');
    w('tests');
    w('data', (f) => f === 'next-commit.txt' || (cfg()?.includeData && /^(?:existing-keywords\.json|bulk-history(?:[\\/].*)?)$/.test(f)));
  }
  function start() {
    if (!cfg()?.token) return;
    setTimeout(sync, 5000);
    watch();
  }
  function status() {
    const c = cfg();
    const { trust, legacyTarget, ...visible } = state;
    return {
      ...visible, configured: !!c?.token, owner: c?.owner || '', repo: c?.repo || '', branch: branchOf(c), includeData: !!c?.includeData,
      tokenHint: typeof c?.token === 'string' && c.token ? c.token.slice(0, 4) + '••••' + c.token.slice(-4) : '', expires: c?.expires || '',
      url: c?.owner ? `https://github.com/${c.owner}/${c.repo}` : '', running: !!running,
    };
  }
  function setConfig(b) {
    const c = cfg() || { branch: 'main' }, previous = targetOf(c);
    for (const k of ['owner', 'repo', 'branch', 'expires']) if (typeof b[k] === 'string' && b[k].trim()) c[k] = b[k].trim();
    if (typeof b.token === 'string' && b.token.trim() && !b.token.includes('••••')) c.token = b.token.trim();
    if (typeof b.includeData === 'boolean') c.includeData = b.includeData;
    fs.mkdirSync(path.dirname(CFG), { recursive: true });
    // 대상을 바꾸기 전에 옛 기준을 지움. 중단되어도 옛 대상의 기준을 새 대상에 적용하지 않음.
    if (previous !== targetOf(c) && !saveState({ legacyTarget: null, trust: null, lastCommit: null, lastSync: null, lastCheck: null, lastMessage: '', lastFiles: [], error: '', conflicts: [], held: [], pending: 0 })) {
      throw new SyncError('이전 저장소 설정을 정리하지 못했어요. 다시 해 주세요');
    }
    fs.writeFileSync(CFG + '.tmp', JSON.stringify(c, null, 2)); fs.renameSync(CFG + '.tmp', CFG);
    return status();
  }
  return { sync, start, status, setConfig, listFiles, safeFiles };
}

// AI 생성기 탭 저장: 같은 브라우저의 다른 창이 저장한 탭을 지우거나 되돌리지 않도록, 저장 직전에 저장소와 합쳐요.
// (2026-12-11 재설계 Phase 0, 감사 A01) 저장 형식(localStorage 'aiSessions' 배열)은 그대로예요.
// - 다른 창에서 새로 만든 탭: 이 창 목록에 더함
// - 다른 창에서만 바꾼 탭: 그 내용으로 바꿈
// - 다른 창에서만 지운 탭: 이 창에서도 지움
// - 두 창이 같은 탭을 다르게 바꿨거나, keep()이 참인 탭(작업 중·지금 보는 탭 삭제): 이 창 내용을 남기고 conflicts로 알려 줘요
// - ID가 없는 예전 탭은 합치지 않고 이 창 내용 그대로 둬요 (절대 버리지 않음)
(function () {
  'use strict';
  const idOf = (s) => (s && (typeof s.id === 'string' || typeof s.id === 'number') ? String(s.id) : null);

  function createSessionSync({ replacer, prepare } = {}) {
    const part = (t, rep = replacer) => JSON.stringify(t, rep);
    const prep = typeof prepare === 'function' ? prepare : (s) => s;
    let lastRaw = null;
    const storedPart = new Map(); // id → 마지막으로 맞춘 때 저장소에 있던 모양 (다른 창 변경 감지)
    const basePart = new Map(); // id → 그때 이 창 메모리 모양 (이 창 변경 감지)

    // 없거나 읽을 수 없는 저장 내용은 '빈 목록'이 아니라 '모름'(null)으로 봐요. 모두 지워진 것으로 오해하지 않게.
    function parse(raw) {
      if (raw == null) return null;
      try {
        const v = JSON.parse(raw === '' ? '[]' : raw);
        return Array.isArray(v) ? v.filter((s) => s && typeof s === 'object') : null;
      } catch { return null; }
    }
    // 처음 읽을 때: 저장소 모양과 (정리한 뒤) 메모리 모양을 따로 기억
    function load(raw) {
      lastRaw = raw;
      storedPart.clear(); basePart.clear();
      const list = parse(raw) || [];
      for (const s of list) { const id = idOf(s); if (id != null) storedPart.set(id, part(s)); }
      const sessions = list.map((s) => prep(s, false));
      for (const s of sessions) { const id = idOf(s); if (id != null) basePart.set(id, part(s)); }
      return sessions;
    }
    // 저장소를 다시 읽어 다른 창의 변경을 반영. keep(t, stored)가 참인 탭은 바꾸거나 지우지 않아요.
    function merge(sessions, raw, keep = () => false) {
      const none = { sessions, conflicts: [], adopted: [], removed: [], changed: false };
      if (raw === lastRaw) return none;
      const stored = parse(raw);
      if (!stored) return none; // 모르면 합치지 않고 이 창 내용으로 저장
      const byId = new Map();
      for (const s of stored) { const id = idOf(s); if (id != null && !byId.has(id)) byId.set(id, s); }
      const out = [], conflicts = [], adopted = [], removed = [];
      const nextStored = new Map(), nextBase = new Map();
      const seen = new Set();
      for (const t of sessions) {
        const id = idOf(t);
        if (id == null) { out.push(t); continue; } // ID 없는 예전 탭
        seen.add(id);
        if (!storedPart.has(id)) { // 이 창에서 새로 만든 탭 (아직 저장 전)
          out.push(t);
          if (basePart.has(id)) nextBase.set(id, basePart.get(id));
          continue;
        }
        const s = byId.get(id);
        const sp = s ? part(s) : null;
        if (sp === storedPart.get(id)) { // 다른 창은 건드리지 않음
          out.push(t); nextStored.set(id, sp); nextBase.set(id, basePart.get(id));
          continue;
        }
        const mineChanged = part(t) !== basePart.get(id);
        if (mineChanged || keep(t, s || null)) { // 양쪽이 바꿈(또는 작업 중) → 이 창 내용 유지, 다음 저장에서 이 창 내용으로 씀
          out.push(t); conflicts.push(t);
          if (s) nextStored.set(id, sp);
          nextBase.set(id, basePart.get(id));
          continue;
        }
        if (!s) { removed.push(t); continue; } // 다른 창에서 지움
        const fresh = prep(s, true);
        out.push(fresh); adopted.push({ from: t, to: fresh });
        nextStored.set(id, sp); nextBase.set(id, part(fresh));
      }
      for (const [id, s] of byId) { // 다른 창에서 새로 만든 탭 (이 창에서 지운 탭은 다시 살리지 않음)
        if (seen.has(id) || storedPart.has(id)) continue;
        const sp = part(s);
        const fresh = prep(s, true);
        out.push(fresh); adopted.push({ from: null, to: fresh });
        nextStored.set(id, sp); nextBase.set(id, part(fresh));
      }
      storedPart.clear(); basePart.clear();
      for (const [k, v] of nextStored) storedPart.set(k, v);
      for (const [k, v] of nextBase) basePart.set(k, v);
      lastRaw = raw;
      return { sessions: out, conflicts, adopted, removed, changed: adopted.length > 0 || removed.length > 0 };
    }
    // 저장 문자열 만들기. rep을 주면 그 규칙으로 줄여서(예: 추세 빼기) 써요.
    function serialize(sessions, rep = replacer) {
      const parts = sessions.map((t) => part(t, rep));
      return { raw: '[' + parts.join(',') + ']', parts };
    }
    // 저장에 성공한 뒤 호출: 이제 저장소 = 방금 쓴 내용.
    // 줄여서 썼다면(storedParts ≠ 메모리 모양) memParts에 메모리 모양을 따로 넘겨요.
    function wrote(sessions, raw, storedParts, memParts = storedParts) {
      lastRaw = raw;
      storedPart.clear(); basePart.clear();
      sessions.forEach((t, i) => {
        const id = idOf(t);
        if (id == null) return;
        storedPart.set(id, storedParts[i]);
        basePart.set(id, memParts[i] ?? part(t));
      });
    }
    return { load, merge, serialize, wrote, get lastRaw() { return lastRaw; } };
  }

  const api = { createSessionSync };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.SessionMerge = api;
})();

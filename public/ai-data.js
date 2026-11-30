// AI 키워드 생성기 · 실제 데이터 우선 방식 (화면 쪽)
// ① 씨앗마다 네이버 실제 키워드를 전부 모으고 (서버 /api/ai/pool-stream)
// ② 기존 키워드 · 제외 목록 · Negative · 금지어 · 글자 수 · 최소 검색량을 규칙으로 먼저 거른 뒤
// ③ AI는 남은 키워드마다 브리프에 맞는지 분류만 해요 (/api/ai/classify-stream, 200개씩 3개 동시, 답이 빠진 것은 한 번 더)
// ④ 핵심으로 나온 상위 키워드로 한 번 더 넓히고
// ⑤ 비어 있는 의도만 AI가 새로 지어 검색량을 확인해요 (최소 검색량에 못 미치면 버림)
(function () {
  const BATCH = 200, PAR = 3, HOP_N = 8, SEEN_MAX = 3000;
  const INTENTS = ['정보', '비교', '가입·구매', '후기', '세분화', '기타'];
  const MOD_RISK = /무조건|무심사|누구나|즉시발급|당일발급|최저가보장|확정수익|수익보장/;
  const ns = (s) => String(s ?? '').replace(/\s+/g, '');
  const key = (s) => ns(s).toLowerCase();
  const fmtN = (n) => Number(n || 0).toLocaleString('ko-KR');
  // 검색량 아래쪽 값 ('<10'은 0) · 위쪽 값 ('<10'은 9)
  const lb = (v) => (!v || v.notFound ? 0 : (v.pcLow ? 0 : Number(v.pc) || 0) + (v.moLow ? 0 : Number(v.mo) || 0));
  const hb = (v) => (v.pcLow ? 9 : Number(v.pc) || 0) + (v.moLow ? 9 : Number(v.mo) || 0);
  // 최소 검색량에 확실히 못 미치는지. '<10'은 9로 봐서 기준에 닿을 수 있으면 남기고, 검색량을 모르면(조회 실패) 남김
  const belowCut = (v, cut) => cut > 0 && !!v && (!!v.notFound || (v.known !== false && !v.error && hb(v) < cut));
  const volOf = (r) => (r.known || r.notFound ? { pc: r.pc, mo: r.mo, total: r.total, comp: r.comp, pcLow: !!r.pcLow, moLow: !!r.moLow, ...(r.checkedAt ? { checkedAt: r.checkedAt } : {}), ...(r.notFound ? { notFound: true } : {}) } : null);

  function filterPool(list, f) {
    const removed = { seen: 0, existing: 0, rejected: 0, neg: 0, len: 0, vol: 0 };
    const keep = [], got = new Set();
    for (const r of list || []) {
      const k = key(r.keyword);
      if (!k || got.has(k)) continue;
      got.add(k);
      const L = f.len(r.keyword);
      if (f.seen.has(k)) removed.seen++;
      else if (f.existing(r.keyword)) removed.existing++;
      else if (f.rejected(r.keyword)) removed.rejected++;
      else if (f.neg(r.keyword)) removed.neg++;
      else if (L < f.minLen || L > f.maxLen) removed.len++;
      else if (belowCut(r, f.minVol)) removed.vol++;
      else keep.push(r);
    }
    return { keep, removed };
  }

  // 분류 결과 한 줄 → 표의 키워드 (직접 입력 / 대화형 브리프 모양)
  function toItem(r, c, x) {
    const vol = volOf(r);
    if (!x.guided) return { keyword: r.keyword, intent: c.intent, reason: c.reason, source: r.src === 'kt' ? '검색데이터' : '자동완성', vol, fit: c.fit === 'core' ? 'core' : 'adjacent', via: 'data' };
    const tags = (c.personaIds || []).map((id) => x.personas.get(id)).filter(Boolean).map(({ name, situation, need, source }) => ({ name, situation, need, source }));
    const tail = c.tail === 'long' && r.from && key(r.from) !== key(r.keyword) ? 'long' : 'short';
    let discovery = 'candidate', reason = c.reason;
    if (x.excluded.has(x.Brief.key(r.keyword))) { discovery = 'exclude'; reason = '브리프에서 요청한 제외 의도와 같은 표현'; }
    else if (c.hold || MOD_RISK.test(r.keyword)) { discovery = 'hold'; reason = c.reason || '시간·가격·자격 등 공식 조건 확인 필요'; }
    return { keyword: r.keyword, tail, seed: tail === 'long' ? r.from : '', personas: tags, intent: c.intent, reason, discovery, fit: c.fit === 'core' ? 'core' : 'adjacent', source: r.src === 'kt' ? '네이버 키워드 도구' : (r.sugSrc || []).join('·') || '네이버 검색 표현', foundAt: r.foundAt || r.checkedAt || '', vol, via: 'data' };
  }

  // 결과가 적은 의도 (직접 입력: 의도별 3개 미만 · 대화형: 타깃×의도별 2개 미만)
  function gaps(items, x) {
    const live = (items || []).filter((it) => it.via === 'data' && it.discovery !== 'hold' && it.discovery !== 'exclude');
    if (!x.guided) return x.intents.filter((t) => t !== '기타' && live.filter((it) => it.intent === t).length < 3);
    const out = [];
    for (const p of x.plan?.personas || []) for (const t of x.Brief.INTENTS) {
      if (live.filter((it) => it.intent === t && (it.personas || []).some((q) => q.name === p.name)).length < 2) out.push(`${p.id} ${p.name} · ${t}`);
    }
    return out;
  }

  // 한 번 더 넓힐 씨앗: 이번에 핵심으로 나온 키워드 중 검색량이 큰 짧은 표현
  function hopSeeds(items, used, n = HOP_N) {
    return (items || []).filter((it) => it.fit === 'core' && it.via === 'data' && it.vol && !it.vol.notFound && ns(it.keyword).length <= 15 && !used.has(key(it.keyword)))
      .sort((a, b) => lb(b.vol) - lb(a.vol)).slice(0, n).map((it) => ns(it.keyword));
  }

  // 짧은 씨앗: 대화형 계획의 씨앗이 '카카오페이체크카드발급조건'처럼 길면 키워드 도구가 연관 키워드를 거의 주지 않아요.
  // 상품 이름(붙여 쓴 것 · 띄어쓰기 단위) · 참고 키워드 · 씨앗끼리 겹치는 앞부분(4자 이상, 많이 겹치는 것부터)을 씨앗 앞에 더해요.
  function shortSeeds(seeds, product = '', refs = [], max = 8) {
    const w = [...new Set((seeds || []).map(ns).filter(Boolean))];
    const pre = new Map();
    for (let i = 0; i < w.length; i++) for (let j = i + 1; j < w.length; j++) {
      let k = 0;
      while (k < w[i].length && k < w[j].length && w[i][k] === w[j][k]) k++;
      if (k >= 4) { const p = w[i].slice(0, k); if (p !== w[i] || p !== w[j]) pre.set(p, (pre.get(p) || 0) + 1); }
    }
    const prod = String(product || '').split(/[\s,/()·]+/).map(ns).filter((x) => x.length >= 2);
    const out = [...(prod.length > 1 ? [ns(product)] : []), ...prod, ...(refs || []).map(ns), ...[...pre.entries()].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length).map(([p]) => p)];
    return [...new Set(out.filter((x) => x.length >= 2 && x.length <= 20 && x !== '미정'))].filter((x) => !w.includes(x)).slice(0, max);
  }

  async function parallel(list, par, fn) {
    let i = 0;
    const worker = async () => { while (i < list.length) { const j = i++; await fn(list[j], j); } };
    await Promise.all(Array.from({ length: Math.min(par, list.length) }, worker));
  }

  // c: ai.js가 넘기는 값과 도우미 (generate 안에서 부름)
  async function run(c) {
    const t0 = Date.now(), S = c.session;
    const st = { at: t0, mode: c.guided ? 'guided' : 'direct', minVol: c.minVol, poolMax: c.poolMax, seeds: 0, collected: 0, removed: {}, sent: 0, rest: 0, core: 0, adjacent: 0, no: 0, hold: 0, missing: 0, failed: 0, hop: null, gap: null, calls: 0, added: 0, model: '', errors: [] };
    const x = { guided: c.guided, Brief: c.Brief, intents: c.intents || INTENTS, plan: c.plan, personas: new Map((c.plan?.personas || []).map((p) => [p.id, p])), excluded: new Set(c.excluded || []) };
    const seen = new Set(c.more ? (S.dataSeen || []) : []);
    for (const k of c.keepKeys || []) seen.add(key(k));
    const classified = new Set(seen), noSet = new Set(), added = [];
    const span = (a, b) => [c.span[0] + (c.span[1] - c.span[0]) * a, c.span[0] + (c.span[1] - c.span[0]) * b];
    const aborted = () => c.signal?.aborted;
    let first = true;
    const add = (list) => {
      if (!list.length) return;
      if (first) { first = false; c.onFirst?.(); }
      const r = c.addItems(list);
      st.added += r.added;
      added.push(...r.keys);
      c.onAdded?.(st.added);
    };
    const filters = (skip) => ({ seen: skip, existing: c.isExisting, rejected: c.isRejected, neg: c.isNeg, len: c.charLen, minLen: c.minLen, maxLen: c.maxLen, minVol: c.minVol });
    const sum = (a, b) => { for (const k of Object.keys(b)) a[k] = (a[k] || 0) + b[k]; return a; };

    // AI 분류: 200개씩 3개 동시. 답이 빠진 키워드는 한 번 더 보냄
    const classify = async (rows, at, label) => {
      if (!rows.length || aborted()) return;
      const byKey = new Map(rows.map((r) => [key(r.keyword), r]));
      let todo = rows, done = 0;
      c.P.stage(at[0], at[1], rows.length, label);
      for (let round = 0; round < 2 && todo.length && !aborted(); round++) {
        // 3개가 한 번에 끝나게 고르게 나눔 (대화형은 답이 길어서 한 묶음 120개까지)
        const size = Math.min(x.guided ? 120 : BATCH, Math.max(60, Math.ceil(todo.length / PAR)));
        const parts = [];
        for (let i = 0; i < todo.length; i += size) parts.push(todo.slice(i, i + size));
        const missed = [];
        if (round) c.P.phase(`답이 빠진 ${fmtN(todo.length)}개를 한 번 더 분류하는 중`, undefined, true);
        await parallel(parts, PAR, async (part) => {
          let j;
          st.calls++;
          try {
            j = await c.streamPost('/api/ai/classify-stream', { ...c.common, keywords: part.map((r) => ({ keyword: r.keyword, from: r.from })) }, (ev) => { if (ev.type === 'status') c.P.event(ev); }, c.signal);
          } catch (e) {
            if (aborted() || e.name === 'AbortError') throw e;
            st.failed += part.length;
            st.errors.push(String(e.message || e).slice(0, 120));
            return;
          }
          st.model = j.model || st.model;
          const items = [];
          for (const r of j.results || []) {
            const row = byKey.get(key(r.keyword));
            if (!row) continue;
            classified.add(key(r.keyword));
            if (r.fit === 'no') { st.no++; noSet.add(key(r.keyword)); continue; }
            const it = toItem(row, r, x);
            if (it.discovery === 'hold' || it.discovery === 'exclude') st.hold++;
            else st[it.fit === 'core' ? 'core' : 'adjacent']++;
            items.push(it);
          }
          for (const k of j.missing || []) { const row = byKey.get(key(k)); if (row) missed.push(row); }
          items.sort((a, b) => (a.fit === 'core' ? 0 : 1) - (b.fit === 'core' ? 0 : 1) || lb(b.vol) - lb(a.vol));
          add(items);
          if (!round) {
            done += part.length;
            c.P.setBase(done);
            c.P.phase(`${label} ${fmtN(done)} / ${fmtN(rows.length)}개`, Math.round((100 * done) / rows.length));
          }
        });
        todo = missed;
      }
      st.missing += todo.length;
    };

    // ① 모으기
    c.P.stage(...span(0, 0.14), 1, '실제 키워드 모으는 중');
    c.P.phase('씨앗마다 네이버 키워드 도구 · 자동완성 · 관련 검색어를 전부 모으는 중', 0, true);
    const pool = await c.streamPost('/api/ai/pool-stream', { seeds: c.seeds, refs: c.refs, persona: c.guided }, (ev) => c.P.event(ev), c.signal, c.holder);
    st.seeds = pool.seeds.length;
    st.collected = pool.list.length;
    st.errors.push(...(pool.errors || []).slice(0, 5));
    // ② 거르기 → ③ 분류
    const f1 = filterPool(pool.list, filters(seen));
    st.removed = f1.removed;
    const send1 = f1.keep.slice(0, c.poolMax);
    st.sent = send1.length;
    st.rest = f1.keep.length - send1.length;
    await classify(send1, span(0.14, 0.66), 'AI 분류');

    // ④ 한 번 더 넓히기
    if (c.hop && !aborted()) {
      const used = new Set([...pool.seeds, ...(S.dataHops || [])].map(key));
      const hs = hopSeeds(c.items().filter((it) => added.includes(it.keyword)), used);
      if (hs.length) {
        c.P.stage(...span(0.66, 0.72), 1, '핵심 키워드로 한 번 더 넓히는 중');
        const pool2 = await c.streamPost('/api/ai/pool-stream', { seeds: hs, persona: c.guided, sugN: 0 }, (ev) => c.P.event(ev), c.signal, c.holder);
        const skip = new Set([...seen, ...pool.list.map((r) => key(r.keyword))]);
        const f2 = filterPool(pool2.list, filters(skip));
        const send2 = f2.keep.slice(0, Math.round(c.poolMax / 2));
        const before = st.core + st.adjacent + st.hold;
        st.hop = { seeds: hs, collected: pool2.list.length, fresh: pool2.list.length - f2.removed.seen, sent: send2.length, rest: f2.keep.length - send2.length, added: 0 };
        sum(st.removed, { ...f2.removed, seen: 0 });
        S.dataHops = [...(S.dataHops || []), ...hs].slice(-60);
        await classify(send2, span(0.72, 0.88), '넓힌 키워드 AI 분류');
        st.hop.added = st.core + st.adjacent + st.hold - before;
      }
    }

    // ⑤ 빈 의도만 AI가 새로 짓고, 검색량을 확인해서 기준을 넘는 것만 넣음
    if (c.gap && !aborted()) {
      const g = gaps(c.items(), x);
      if (g.length) {
        c.P.stage(...span(0.88, 0.97), 1, 'AI가 빈 의도를 채우는 중');
        const n = Math.min(20, Math.max(10, g.length * 4));
        const avoid = [...[...noSet].slice(-300), ...c.items().map((it) => it.keyword)].slice(-600);
        st.calls++;
        st.gap = { asked: g, made: 0, kept: 0, dropped: 0 };
        let j = null;
        try { j = await c.streamPost('/api/ai/generate-stream', { ...c.genBody, count: n, avoid, gap: g, seeds: [], suggest: [] }, (ev) => c.P.event(ev), c.signal, c.holder); }
        catch (e) { if (aborted() || e.name === 'AbortError') throw e; st.gap.error = String(e.message || e).slice(0, 120); }
        const made = (j?.items || []).filter((it) => it && it.keyword && it.discovery !== 'exclude');
        st.gap.made = made.length;
        const fresh = made.filter((it) => {
          const k = key(it.keyword), L = c.charLen(it.keyword);
          return !classified.has(k) && !c.isExisting(it.keyword) && !c.isRejected(it.keyword) && !c.isNeg(it.keyword) && L >= c.minLen && L <= c.maxLen;
        });
        if (fresh.length) {
          c.P.phase(`AI가 지은 ${fmtN(fresh.length)}개 검색량 확인 중`, 60, true);
          const vols = await c.volumes(fresh.map((it) => it.keyword));
          const keep = [];
          for (const it of fresh) {
            const v = vols[it.keyword];
            if (v && !v.error && belowCut(v, c.minVol)) { st.gap.dropped++; continue; }
            keep.push({ ...it, source: 'AI', via: 'gap', vol: v && !v.error ? v : null });
          }
          const n0 = st.added;
          add(keep);
          st.gap.kept = st.added - n0;
        }
      }
    }

    // 정리: 새로 들어온 키워드는 핵심 → 주변 → AI 새 표현, 같은 묶음 안에서는 검색량 큰 순
    const nk = new Set(added);
    const rank = (it) => (it.via === 'gap' ? 2 : it.fit === 'core' ? 0 : 1);
    S.items = [...S.items.filter((it) => !nk.has(it.keyword)), ...S.items.filter((it) => nk.has(it.keyword)).sort((a, b) => rank(a) - rank(b) || lb(b.vol) - lb(a.vol))];
    S.dataSeen = [...classified].slice(-SEEN_MAX);
    st.keys = added.length;
    st.ms = Date.now() - t0;
    const runs = Array.isArray(S.dataRuns) ? S.dataRuns : [];
    S.dataRuns = [...runs, { ...st, errors: st.errors.slice(0, 5) }].slice(-5);
    return st;
  }

  // 끝난 뒤 알림 문구
  function summary(st) {
    const r = st.removed || {};
    const cut = [r.seen && `이미 분류 ${fmtN(r.seen)}`, r.existing && `기존 키워드 ${fmtN(r.existing)}`, r.rejected && `제외 목록 ${fmtN(r.rejected)}`, r.neg && `Negative·금지어 ${fmtN(r.neg)}`, r.len && `글자 수 ${fmtN(r.len)}`, r.vol && `검색량 ${fmtN(st.minVol)} 미만 ${fmtN(r.vol)}`].filter(Boolean);
    const cutN = Object.values(r).reduce((a, b) => a + (b || 0), 0);
    return [
      `실제 키워드 ${fmtN(st.collected + (st.hop?.fresh || 0))}개 모음 (씨앗 ${st.seeds}개${st.hop ? ` + 넓히기 씨앗 ${st.hop.seeds.length}개` : ''})`,
      cutN ? `규칙으로 ${fmtN(cutN)}개 거름 (${cut.join(' · ')})` : '',
      `AI가 ${fmtN(st.sent + (st.hop?.sent || 0))}개 분류 → 핵심 ${fmtN(st.core)} · 주변 ${fmtN(st.adjacent)} · 관련 없음 ${fmtN(st.no)}${st.hold ? ` · 보류 ${fmtN(st.hold)}` : ''}${st.missing ? ` · 답 없음 ${fmtN(st.missing)}` : ''}${st.failed ? ` · 분류 실패 ${fmtN(st.failed)}` : ''}`,
      st.hop ? `한 번 더 넓혀서 +${fmtN(st.hop.added)}` : '',
      st.gap ? (st.gap.error ? `빈 의도 채우기 실패(${st.gap.error})` : `빈 의도에 AI가 ${fmtN(st.gap.made)}개 지어서 ${fmtN(st.gap.kept)}개 넣음${st.gap.dropped ? ` (검색량 ${fmtN(st.minVol)} 미만 ${fmtN(st.gap.dropped)}개는 버림)` : ''}`) : '',
      st.rest + (st.hop?.rest || 0) ? `아직 분류 안 한 ${fmtN(st.rest + (st.hop?.rest || 0))}개는 [이어서 더 생성]으로 이어서 분류해요` : '',
      `AI 호출 ${st.calls}번(탐색 계획 빼고) · ${Math.round(st.ms / 1000)}초${st.model ? ` · ${st.model}` : ''}`,
    ].filter(Boolean).join(' · ');
  }

  window.AiData = { INTENTS, run, summary, filterPool, toItem, gaps, hopSeeds, shortSeeds, belowCut, volOf };
})();

// 광고 목업: 네이버 검색 결과 모양 그대로 미리 보는 전용 화면
// - 캠페인·그룹 생성, URL, 계정 연동, 검토 요청, 일정, 이미지 크기/비율/용량, 최상급/주의어 등 불필요한 제한 없음
// - 오직 글자 수(최대)만 확인하고, 최종 그림이 네이버 라이브 노출과 최대한 같게 보이도록 함
// - 기존 data\ad-mock\ 저장 파일(캠페인·그룹 구조, 숨은 필드, 이미지 참조)은 그대로 호환·보존
// - 모양은 실제 네이버 화면 기준 (2026-12 PC/모바일 실검색 + 공식 제작가이드)
(function () {
  // 그림 주소 안전하게: 공용 Dom.safeImgUrl 사용 (전역 누수 방지)
  const safeUrl = (u) => {
    if (window.Dom?.safeImgUrl) return window.Dom.safeImgUrl(u);
    u = String(u || '').trim();
    if (!/^(data:image\/|https?:\/\/|\/(?!\/)|blob:)/i.test(u)) return '';
    return u.replace(/["'<>\\()\s]/g, (c) => encodeURIComponent(c));
  };
  const S = window.CopySpec, R = window.PLMockRegistration;
  if (!S || !R) return;
  const uid = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const H = { list: [], cur: null, cache: new Map(), err: '', ready: null, loading: false, nav: 0, busy: false, query: '' };
  const M = { group: null, device: 'pc', rank: 1, comp: {}, combo: 0, showComp: true, mark: false, compBusy: false, adId: null, baseOnly: false, mobileInline: false, fit: false };
  const CH = { pl: '파워링크', bs: '브랜드검색', np: '신제품검색광고' };
  const EXT = R.EXT;
  // 그림에 실제로 보이는 파워링크 확장 소재
  const VISUAL_EXT = ['addtitle', 'adddesc', 'promo', 'sublink', 'imgsub', 'plimg'];
  const ACTION_EXT = ['phone', 'reserve', 'calc', 'talk'];

  // ---------------------------------------------------------------- 템플릿 규격 (글자 수 + 화면 구성만)
  const T = (key, label, max, o = {}) => ({ key, t: 'text', label, max, ...o });
  const I = (key, label, w, h, o = {}) => ({ key, t: 'img', label, w, h, ...o });
  const SEC = (label) => ({ t: 'sec', label });
  const SEL = (key, label, options, o = {}) => ({ key, t: 'sel', label, options, ...o });
  const LIST = (key, label, min, max, item, o = {}) => ({ key, t: 'list', label, min, max, item, ...o });
  const is = (k, val) => (v) => v[k] === val;
  const visible = (f, root, item) => !f.when || f.when(root, item);
  const HOME_AUTO = '자동 (기존 입력 기준)';
  const HOME_TYPES = { '브랜드명 + 홈페이지': ['name', 'home'], '브랜드명 + 슬로건': ['name', 'slogan'], '로고 + 홈페이지': ['logo', 'home'], '로고 + 슬로건': ['logo', 'slogan'], '로고 + 브랜드명': ['logo', 'name'] };
  const homeParts = (v) => Object.hasOwn(HOME_TYPES, v.homeType) ? HOME_TYPES[v.homeType] : null;
  const homeUses = (part) => (v) => !homeParts(v) || homeParts(v).includes(part);
  const HOME = (dev) => [
    SEC('홈링크'),
    SEL('homeType', '홈링크 유형', [HOME_AUTO, ...Object.keys(HOME_TYPES)]),
    I('logo', '로고', 80, 88, { opt: true, when: homeUses('logo'), note: '투명 PNG 권장' }),
    T('brandName', '브랜드명', 7, { when: homeUses('name') }),
    T('slogan', '홈페이지/슬로건', dev === 'pc' ? 28 : 11, { when: homeUses('slogan'), note: '자동 유형에서 비우면 "홈페이지"로 표시' }),
    SEC('브랜드소식'),
    SEL('newsPrefix', '말머리', ['사용 안 함', ...S.NEWS_PREFIX]),
    T('newsText', '브랜드소식', dev === 'pc' ? 36 : 18, { when: (v) => v.newsPrefix && v.newsPrefix !== '사용 안 함' }),
  ];
  const LEGAL = [SEC('법적고지문'), { key: 'legal', t: 'area', label: '법적고지문' }];
  const thumbSpec = (w, h, max, second = false) => [I('img', '이미지', w, h), ...(second ? [I('imgAlt', '전환 이미지 (선택)', w, h, { opt: true })] : []), T('text', '텍스트', max)];
  const thumb2Spec = (second) => [I('img', '이미지', 222, 222), ...(second ? [I('imgAlt', '전환 이미지 (선택)', 222, 222, { opt: true })] : []), T('sub', '서브타이틀', 14), T('title', '타이틀', 12), T('desc1', '설명 1줄', 13), T('desc2', '설명 2줄', 13)];
  const SUB2 = LIST('sub2', '2구 섬네일', 2, 2, thumb2Spec(true), { when: is('subType', '2구 섬네일') });
  const SUB5 = LIST('sub5', '5구 섬네일', 5, 5, thumbSpec(232, 166, 8, true), { when: is('subType', '5구 섬네일') });
  const SUBT = T('subTitle', '서브 콘텐츠 메인타이틀', 30, { when: (v) => /섬네일/.test(v.subType || '') });
  const PCTAB = LIST('pcTabs', '탭 (탭마다 2구 또는 5구)', 2, 3, [T('name', '탭 이름', 12), SEL('layout', '섬네일 구성', ['2구 섬네일', '5구 섬네일']),
    LIST('sub2', '2구 섬네일', 2, 2, thumb2Spec(false), { when: (_, x) => x.layout === '2구 섬네일' }),
    LIST('sub5', '5구 섬네일', 5, 5, thumbSpec(232, 166, 8), { when: (_, x) => x.layout === '5구 섬네일' }),
  ], { when: is('subType', '탭') });
  const MO3 = LIST('thumbs3', '3구 섬네일', 3, 3, thumbSpec(240, 240, 7, true), { when: is('subType', '3구 섬네일') });
  const MOTAB = LIST('tabs', '탭 (탭마다 섬네일 3개)', 2, 3, [T('name', '탭 이름', 7), ...[1, 2, 3].flatMap(n => [I('img' + n, `섬네일 ${n}`, 240, 240), T('text' + n, `텍스트 ${n}`, 7)])], { when: is('subType', '탭') });
  const MOFL = LIST('flick', '플리킹 섬네일', 4, 5, thumbSpec(240, 240, 7), { when: is('subType', '플리킹') });
  const MOCOMBO = [
    LIST('comboCats', '콤보 · 카테고리 섬네일', 3, 3, thumbSpec(214, 120, 7), { when: is('subType', '콤보') }),
    T('comboBadge', '첫 추천 섬네일 배지 (선택)', 7, { when: is('subType', '콤보') }),
    LIST('comboItems', '콤보 · 추천 섬네일', 4, 5, thumbSpec(256, 256, 10), { when: is('subType', '콤보') }),
  ];
  const pcSubs = () => [SEC('서브 콘텐츠'), SEL('subType', '서브 콘텐츠', ['버튼', '탭', '5구 섬네일', '2구 섬네일']), LIST('buttons', '서브 버튼', 2, 3, [T('text', '버튼', 20)], { when: is('subType', '버튼'), maxBy: { 2: 20, 3: 12 } }), PCTAB, SUB5, SUB2];
  const moSubs = (premium) => [SEC('서브 콘텐츠'), SEL('subType', '서브 콘텐츠', ['3구 섬네일', '탭', '버튼', '플리킹', ...(premium ? ['콤보'] : [])]), MO3, MOTAB,
    LIST('buttons', '서브 버튼', premium ? 2 : 1, premium ? 3 : 4, [T('text', '버튼', premium ? 10 : 19)], { when: is('subType', '버튼'), maxBy: premium ? { 2: 10, 3: 7 } : { 1: 19, 2: 9, 3: 7, 4: 9 } }), MOFL, ...(premium ? MOCOMBO : [])];
  const COLORS = (required = false) => [
    ...(required ? [] : [SEL('colorMode', '브랜드컬러 사용', ['사용 안 함', '사용'])]),
    { key: 'brandColor', t: 'color', label: '브랜드컬러', when: v => required || v.colorMode === '사용' },
    SEL('brandInk', '브랜드컬러 위 글자색', ['흰색', '검정'], { when: v => required || v.colorMode === '사용' }),
  ];
  const overlay = (v) => v.heroMode !== '제작형';
  const heroFields = (w, h, dmax, bmax) => [
    SEL('heroMode', '이미지 위 텍스트', ['텍스트 입력형', '제작형']),
    SEL('heroInk', '이미지 위 글자색', ['흰색', '검정'], { when: overlay }),
    LIST('slides', '메인이미지', 1, 5, [I('img', '이미지', w, h),
      T('title1', '타이틀 1줄', 12, { when: overlay }), T('title2', '타이틀 2줄 (선택)', 12, { when: overlay }),
      T('desc1', '설명 1줄', dmax, { when: overlay }), T('desc2', '설명 2줄 (선택)', dmax, { when: overlay }), T('button', '메인 버튼', bmax, { when: overlay }),
    ]), ...COLORS(),
  ];
  const NP_MODES = ['이미지 1개', '이미지 3개 (전환효과)', '동영상형 (정지 화면)'];
  const NP_LABELS = ['신제품 소개', '신규 출시', '개정 출시', '신작 소개', '신규 모집'];
  const NP_FIRST_LINK = ['상세보기', '신제품 리뷰'];
  const npMode = (i) => is('npMode', NP_MODES[i]);
  // 신제품검색광고: URL 입력 없이 그림에 보이는 항목만 표시 (기존 JSON의 URL 값은 보존)
  const NP_FIELDS = [
    SEC('소재 설정'), SEL('npMode', '소재 유형', NP_MODES), SEL('intro', '상단 소개 문구', NP_LABELS),
    { key: 'release', t: 'date', label: '출시일', note: '미리보기에는 연.월 출시로 표시' },
    SEC('메인 이미지'), I('mainImg', '제품 이미지', 228, 228),
    I('mainImg2', '전환 이미지 2', 228, 228, { when: npMode(1) }),
    I('mainImg3', '전환 이미지 3', 228, 228, { when: npMode(1) }),
    SEL('videoRatio', '영상 비율', ['16:9', '21:9'], { when: npMode(2) }),
    I('poster', '영상 대표 이미지 (선택)', 480, 270, { opt: true, when: npMode(2), note: '동영상 재생 없이 정지 화면으로 표시' }),
    SEC('메인 문구'), T('sub', '서브타이틀', 14), T('title', '타이틀', 12), T('desc1', '설명 1줄', 14), T('desc2', '설명 2줄', 14),
    SEC('서브링크'), SEL('firstLink', '서브링크 1 이름', NP_FIRST_LINK),
    T('secondLink', '서브링크 2 이름', 6),
    T('thirdLink', '서브링크 3 이름 (선택)', 6),
  ];
  const TPL = {
    np_mobile: { name: '모바일 신제품검색광고', dev: 'mo', fields: NP_FIELDS },
    pc_light: { name: 'PC 라이트형', dev: 'pc', fields: [...HOME('pc'), SEC('메인 콘텐츠 · 베이직'), I('mainImg', '메인이미지', 472, 472), T('imgText', '이미지 하단 텍스트 (선택)', 15), SEL('imgTextColor', '하단 텍스트 색', ['흰색', '검정'], { when: (v) => !!v.imgText }), T('title', '타이틀', 18), T('desc1', '설명 1줄', 23), T('desc2', '설명 2줄', 23), LIST('sublinks', '서브링크', 2, 4, [T('text', '이름', 21)]), LIST('thumbs', '섬네일', 3, 3, thumbSpec(232, 152, 8)), SEC('서브 콘텐츠'), SEL('subType', '서브 콘텐츠', ['사용 안 함', '2구 섬네일', '5구 섬네일']), SUBT, SUB2, SUB5, ...LEGAL] },
    pc_premium: { name: 'PC 프리미엄 이미지', dev: 'pc', fields: [...HOME('pc'), SEC('메인 콘텐츠 · 이미지'), ...heroFields(1340, 600, 22, 8), ...pcSubs(), ...LEGAL] },
    pc_video: { name: 'PC 프리미엄 동영상', dev: 'pc', video: true, fields: [...HOME('pc'), SEC('메인 콘텐츠 · 동영상 (정지 화면)'), ...COLORS(true), I('videoBanner', '브랜딩 배너', 1340, 200), T('videoButton', '배너 버튼', 8), I('poster', '스틸이미지', 1264, 712), ...pcSubs(), ...LEGAL] },
    mo_light: { name: '모바일 라이트형', dev: 'mo', fields: [...HOME('mo'), SEC('메인 콘텐츠'), SEL('mainType', '메인 유형', ['베이직', '리스팅']), I('mainImg', '메인이미지', 208, 208, { when: is('mainType', '베이직') }), T('sub', '서브타이틀', 15, { when: is('mainType', '베이직') }), T('main', '메인타이틀', 14, { when: is('mainType', '베이직') }), T('desc1', '설명 1줄', 17, { when: is('mainType', '베이직') }), T('desc2', '설명 2줄', 17, { when: is('mainType', '베이직') }), T('ltitle', '타이틀', 30, { when: is('mainType', '리스팅') }), T('ldesc1', '설명 1줄', 30, { when: is('mainType', '리스팅') }), T('ldesc2', '설명 2줄', 30, { when: is('mainType', '리스팅') }), SEL('lbtn', '버튼 아이콘', ['전화', '계산기', '상세', '이벤트'], { when: is('mainType', '리스팅') }), ...moSubs(false), ...LEGAL] },
    mo_story: { name: '모바일 프리미엄 스토리', dev: 'mo', fields: [...HOME('mo'), SEC('메인 콘텐츠 · 스토리'), ...heroFields(786, 496, 16, 7), ...moSubs(true), ...LEGAL] },
    mo_wide: { name: '모바일 프리미엄 와이드', dev: 'mo', fields: [...HOME('mo'), SEC('메인 콘텐츠 · 와이드 이미지'), I('wideImg', '와이드 이미지', 1464, 548), LIST('heroButtons', '메인 버튼', 2, 2, [T('text', '버튼', 7)]), ...COLORS(), ...moSubs(true), ...LEGAL] },
    mo_video: { name: '모바일 프리미엄 동영상', dev: 'mo', video: true, fields: [...HOME('mo'), SEC('메인 콘텐츠 · 동영상 (정지 화면)'), SEL('videoType', '메인 유형', ['오토플레이', '동영상']), ...COLORS(true), I('videoBg', '배경이미지', 786, 443, { when: is('videoType', '오토플레이') }), I('autoPoster', '오토플레이 스틸이미지', 378, 213, { when: is('videoType', '오토플레이') }), I('videoBanner', '브랜딩 배너', 786, 184, { when: is('videoType', '동영상') }), I('poster', '스틸이미지', 754, 424, { when: is('videoType', '동영상') }), ...moSubs(true), ...LEGAL] },
  };
  function defaults(fields) {
    const v = {};
    for (const f of fields) {
      if (f.t === 'sec') continue;
      if (f.t === 'sel') v[f.key] = f.options[0];
      else if (f.t === 'list') v[f.key] = Array.from({ length: f.min }, () => defaults(f.item));
      else if (f.t === 'color') v[f.key] = '#0c43b7';
      else if (f.t === 'img') v[f.key] = null;
      else v[f.key] = '';
    }
    return v;
  }
  function withDefaults(fields, saved = {}) {
    const v = { ...defaults(fields), ...saved };
    for (const f of fields) if (f.t === 'list' && Array.isArray(saved?.[f.key])) v[f.key] = saved[f.key].map(item => withDefaults(f.item, item));
    return v;
  }
  function bsValues(tpl, saved) {
    const v = withDefaults(TPL[tpl].fields, saved);
    if (saved?.colorMode === undefined && /^#[0-9a-f]{6}$/i.test(saved?.brandColor || '') && v.colorMode !== undefined) v.colorMode = '사용';
    return v;
  }
  const BS_SHARED = new Set(['homeType', 'logo', 'brandName', 'slogan', 'newsPrefix', 'newsText', 'legal']);
  function setBSTemplate(g, tpl) {
    if (!TPL[tpl] || tpl === 'np_mobile' || g.tpl === tpl) return;
    const common = {}, own = {};
    for (const [key, val] of Object.entries(g.v || {})) (BS_SHARED.has(key) ? common : own)[key] = val;
    const drafts = { ...g.tplDrafts, [g.tpl]: own };
    g.tpl = tpl;
    g.v = bsValues(tpl, { ...drafts[tpl], ...common });
    delete drafts[tpl];
    g.tplDrafts = drafts;
  }

  // ---------------------------------------------------------------- 데이터 (기존 저장소 구조 호환)
  const newAd = (site = '', dispUrl = '') => ({ id: uid('a'), on: true, type: 'single', site, dispUrl, titles: [''], descs: [''], tags: ['', '', ''], favicon: null });
  const newExt = (kind) => ({ id: uid('x'), on: true, kind, text: '', prefix: '선택 안 함', position: 'all', schedule: R.emptySchedule(), links: EXT[kind].links ? Array.from({ length: EXT[kind].links[0] }, () => ({ name: '', url: '', img: null })) : [], img: null });
  const newGroup = (type, name, tpl = type === 'np' ? 'np_mobile' : 'pc_light') => (type === 'pl' ? { id: uid('g'), name, on: true, keyword: '', ads: [newAd()], ext: [] } : { id: uid('g'), name, on: true, keyword: '', tpl, v: defaults(TPL[tpl].fields) });
  const newCampaign = (type, name, tpl) => ({ id: uid('m'), name, type, on: true, custom: true, pinned: false, createdAt: Date.now(), updatedAt: Date.now(), groups: [newGroup(type, name, tpl)] });
  const D = () => H.cur;
  const G = () => D()?.groups.find((g) => g.id === M.group) || D()?.groups[0] || null;
  function ensureProfile(g) {
    if (!g.plChannel || typeof g.plChannel !== 'object') {
      const p = R.profile(g, g.ads?.[0]);
      g.plChannel = { site: p.site || '', pc: p.pc || '', mo: p.mo && p.mo !== p.pc ? p.mo : '' };
    }
    return g.plChannel;
  }
  function activeAd(g) {
    if (!g.ads?.length) g.ads = [newAd(g.plChannel?.site || '', g.plChannel?.pc || '')];
    let ad = g.ads.find(a => a.id === M.adId);
    if (!ad) { ad = g.ads.find(a => a.on) || g.ads[0]; M.adId = ad.id; }
    return ad;
  }

  async function api(body) {
    const r = await fetch('/api/ad-mock', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) throw new Error(j.error || (r.status === 404 ? '서버가 예전 버전이에요 (서버를 다시 시작해 주세요)' : '저장 실패 ' + r.status));
    return j;
  }
  const saveQueue = new Map();
  function setMockSaveError(message) { const el = $('#mkSaveStatus'); if (el) { el.textContent = message; el.hidden = !message; } }
  function save(now, doc = D()) {
    if (!doc) return;
    doc.updatedAt = Date.now();
    const q = saveQueue.get(doc.id) || { timer: null, pending: Promise.resolve() };
    saveQueue.set(doc.id, q);
    clearTimeout(q.timer);
    const run = () => {
      q.timer = null;
      const current = q.pending.then(async () => {
        try {
          const { meta } = await api({ doc });
          H.list = [meta, ...H.list.filter(m => m.id !== doc.id)];
          H.cache.set(doc.id, doc); setMockSaveError(''); return true;
        } catch (e) { setMockSaveError('저장하지 못했어요: ' + e.message); return false; }
        finally { paintHomeList(); }
      });
      q.pending = current;
      current.finally(() => { if (!q.timer && q.pending === current) saveQueue.delete(doc.id); });
      return current;
    };
    if (now) return run();
    q.timer = setTimeout(run, 600);
  }
  async function loadList() {
    if (H.loading) return;
    H.loading = true; paintHomeList();
    try { const r = await fetch('/api/ad-mock?overview=1'); const j = await r.json(); if (!r.ok || j.error) throw new Error(j.error); H.list = j.list || []; H.err = ''; }
    catch { H.err = '목업 목록을 읽지 못했어요.'; }
    finally { H.loading = false; paintHomeList(); }
    return !H.err;
  }
  function restoreList() {
    if (!H.ready) H.ready = loadList().then(ok => { if (!ok) H.ready = null; });
    return H.ready;
  }
  async function getDoc(id, fresh = false) {
    if (!fresh && H.cache.has(id)) return H.cache.get(id);
    const r = await fetch('/api/ad-mock?id=' + encodeURIComponent(id)); const j = await r.json();
    if (!r.ok || !j.doc) throw new Error(j.error || '목업을 읽지 못했어요.');
    H.cache.set(id, j.doc); return j.doc;
  }
  async function openDoc(id, groupId = null) {
    const nav = ++H.nav; let d;
    try { d = await getDoc(id); } catch (e) { if (nav === H.nav) toast(e.message, 'err'); return false; }
    if (nav !== H.nav) return false;
    if (!d.groups?.length) d.groups = [newGroup(d.type, d.name || '새 목업')];
    const g = (groupId && d.groups.find(x => x.id === groupId)) || d.groups[0];
    H.cur = d; M.group = g.id; M.adId = g.ads?.[0]?.id || null;
    if (d.type !== 'pl' && TPL[g.tpl]) M.device = TPL[g.tpl].dev;
    draw(); window.scrollTo(0, 0); return true;
  }

  // ---------------------------------------------------------------- 글자 수 검사 (그 외 제한 없음)
  function checkMax(val, max, label, out) {
    const n = S.len(val);
    if (max && n > max) out.push({ level: 'err', msg: `${label}: ${n}자 (최대 ${max}자)` });
  }
  function checkAd(ad, g) {
    const out = [], p = R.profile(g, ad);
    checkMax(p.site, 10, '사이트 이름', out);
    const resp = ad.type === 'resp';
    const titles = (ad.titles || []).slice(0, resp ? undefined : 1);
    const descs = (ad.descs || []).slice(0, resp ? undefined : 1);
    titles.forEach((v, i) => checkMax(R.fallback(v), R.title.max, resp ? `제목 ${i + 1}` : '제목', out));
    descs.forEach((v, i) => checkMax(R.fallback(v), R.desc.max, resp ? `설명 ${i + 1}` : '설명', out));
    return out;
  }
  function checkExt(x) {
    const out = [], sp = EXT[x?.kind];
    if (!sp) return out;
    if (sp.max && !sp.links) checkMax(x.text, sp.max, sp.name, out);
    if (sp.links) (x.links || []).forEach((l, i) => checkMax(l.name, sp.max, `${sp.name} ${i + 1} 링크이름`, out));
    return out;
  }
  function checkBS(g) {
    const tpl = TPL[g.tpl], v = bsValues(g.tpl, g.v), out = [];
    const walk = (fields, obj, prefix, lc) => {
      for (const f of fields) {
        if (f.t === 'sec' || !visible(f, v, obj)) continue;
        if (f.t === 'text') checkMax(obj[f.key], lc?.maxBy?.[lc.count] ?? f.max, prefix + f.label, out);
        if (f.t === 'list') {
          const arr = obj[f.key] || [];
          arr.forEach((it, i) => {
            const p = `${prefix}${f.label.replace(/\s*\(.*\)$/, '')} ${i + 1}`;
            walk(f.item, it, `${p} · `, { maxBy: f.maxBy, count: arr.length });
          });
        }
      }
    };
    walk(tpl.fields, v, '', null);
    return out;
  }
  function groupIssues(g) {
    if (!g) return [];
    if (D()?.type !== 'pl') return checkBS(g);
    return [...(g.ads || []).filter(a => a.on).flatMap(a => checkAd(a, g)), ...(g.ext || []).filter(x => x.on).flatMap(x => checkExt(x))];
  }
  const charBadge = (iss) => iss.length
    ? `<span class="mk-v bad" title="${e2(iss.map((i) => i.msg).join('\n'))}">글자 수 초과 ${iss.length}</span>`
    : '<span class="mk-v ok">글자 수 OK</span>';
  const charIssues = (iss) => iss.length ? `<div class="cp-iss">${iss.map((i) => `<span class="iss err">${e2(i.msg)}</span>`).join('')}</div>` : '';

  // ---------------------------------------------------------------- 네이버 모양 (렌더)
  const MOCK_CSS = `
.nvm{box-sizing:border-box;flex:none;width:720px;padding:16px 24px 20px;background:#f5f6f8;color:#1c1c1c;font-family:-apple-system,BlinkMacSystemFont,"Malgun Gothic","맑은 고딕",helvetica,"Apple SD Gothic Neo",sans-serif;line-height:1.35;letter-spacing:-.2px;-webkit-font-smoothing:antialiased;text-align:left}
.nvm *{box-sizing:border-box}
.nvm button{color:inherit;background:none;font:inherit;letter-spacing:inherit;cursor:pointer;margin:0;border:0;padding:0}
.nvm button:focus-visible{outline:2px solid #0c43b7;outline-offset:-2px}
.nvm.mo{width:375px;padding:10px 0 14px;background:#f2f3f5}
/* 모바일 라이트형 베이직: 415px 통합검색 예시의 한 줄 제목 폭 */
.nvm.mo.bs-basic-frame{width:415px}
.nvm.mini{width:auto;max-width:100%;padding:10px;border-radius:10px}
.nvm.mini.mo{width:375px;padding:6px 0}
.nvm .sbar{display:flex;align-items:center;gap:12px;height:56px;border-radius:28px;background:#fff;border:2px solid #03c75a;padding:0 20px;margin:0 0 14px;font-size:20px;font-weight:700;overflow:hidden;white-space:nowrap}
.nvm.mo .sbar{height:46px;margin:0 12px 10px;font-size:17px;border-width:1.5px}
.nvm .nlogo{width:22px;height:22px;border-radius:4px;background:#03c75a;color:#fff;font-size:15px;font-weight:900;display:grid;place-items:center;flex:none}
.nvm .pl-section{background:#fff;border:1px solid #e3e7ee;border-radius:16px;margin:0 0 12px;overflow:hidden}
.nvm.mo .pl-section{border:0;border-radius:0;margin:0 0 10px}
.nvm .pl-h{padding:18px 19px 16px;font-size:18px;line-height:24px;font-weight:600;display:flex;align-items:center;gap:6px;border-bottom:1px solid #f1f1f1}
.nvm.mo .pl-h{padding:16px 16px 12px}
.nvm .pl-h small{margin-left:auto;font-size:14px;font-weight:400;color:#737373;white-space:nowrap}
.nvm .pl-li{padding:16px 19px;border-top:1px solid #f1f1f1;position:relative}
.nvm .pl-h + .pl-li{border-top:0}
.nvm.mo .pl-li{padding:16px}
.nvm .pl-u{display:flex;align-items:center;gap:8px;margin-bottom:8px;min-width:0}
.nvm .pl-id{min-width:0}
.nvm.mo .inline .pl-id{display:flex;align-items:center;gap:4px;white-space:nowrap}
.nvm .pl-name{display:flex;align-items:center}
.nvm .fav{width:32px;height:32px;border-radius:50%;background:#f6f7f8;border:1px solid #ededed;display:grid;place-items:center;overflow:hidden;flex:none}
.nvm .fav img{width:22px;height:22px;border-radius:50%;object-fit:cover}
.nvm .fav.generic:before{content:"";width:12px;height:12px;border:1px solid #a4a9b0;border-radius:50%;background:linear-gradient(0deg,transparent 44%,#a4a9b0 44% 56%,transparent 56%),linear-gradient(90deg,transparent 44%,#a4a9b0 44% 56%,transparent 56%)}
.nvm.mo .inline .fav{width:24px;height:24px}
.nvm.mo .inline .fav img{width:16px;height:16px}
.nvm .site,.nvm .url{display:block;font-size:14px;line-height:19px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.nvm .site{font-weight:600}
.nvm .url{color:#737373}
.nvm.mo .inline .site,.nvm.mo .inline .url,.nvm .pl-dot{font-size:13px;line-height:18px;font-weight:400;color:#767676}
.nvm.mo .inline .site{flex:none;max-width:120px}
.nvm .adm{display:inline-block;flex:none;font-size:11px;line-height:16px;color:#767676;border:1px solid #dedede;border-radius:99px;padding:0 5px;margin-left:5px;font-weight:400;white-space:nowrap}
.nvm .pl-core,.nvm .pl-desc-row{display:flex;align-items:flex-start;gap:16px;min-width:0}
.nvm .pl-main,.nvm .dsc{flex:1;min-width:0}
.nvm:not(.mo) .with-isubs .pl-main{flex:0 1 286px}
.nvm .tit,.nvm .dsc{display:-webkit-box;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}
.nvm .tit{font-size:18px;line-height:24px;color:#0c43b7;-webkit-line-clamp:2}
.nvm.mo .tit{font-size:18px;line-height:24px;color:#1463b8}
.nvm .tit b,.nvm .dsc b{font-weight:700}
.nvm .pl-desc-row{margin-top:2px}
.nvm .dsc{font-size:16px;line-height:24px;color:#424242;-webkit-line-clamp:3}
.nvm.mo .pl-desc-row{margin-top:6px;gap:12px}
.nvm.mo .with-img .dsc{-webkit-line-clamp:4}
.nvm .promo{margin-top:8px;border:1px solid #dedfe3;border-radius:12px;min-height:44px;padding:0 12px;display:flex;align-items:center;gap:6px;font-size:15px;background:#fff;color:#424242;white-space:nowrap;overflow:hidden}
.nvm .promo.blue{border-color:#a7c3f2;--mark:#5088e5}
.nvm .promo.red{border-color:#f1a9a9;--mark:#fc4c4e;--icon-deep:#e35454;--icon-soft:#eb8787;--icon-light:#f7cccc;--icon-cut:#f1a9a9}
.nvm .promo[data-promo="sale"]{--icon-cut:#f7f7f7}
.nvm .promo.talk{border-color:transparent;background:#f5f6f8;--mark:#5088e5}
.nvm .promo .pf,.nvm .promo-ic{color:var(--mark,#737373);flex:none}
.nvm .promo-ic{width:19px;height:20px;display:block}
.nvm .promo-t,.nvm .bs-news-t{min-width:0;overflow:hidden;text-overflow:ellipsis}
.nvm .chev{margin-left:auto;color:#8c8c8c;flex:none;display:block}
.nvm .subs{margin-top:8px;display:flex;flex-wrap:wrap;gap:6px}
.nvm.mo .subs{flex-wrap:nowrap;gap:4px}
.nvm .subs>span,.nvm .bs-sl span{border:1px solid #e3e5e8;border-radius:100px;padding:0 12px;font-size:14px;line-height:30px;color:#0c43b7;white-space:nowrap;flex:none}
.nvm.mo .subs>span{color:#1664b8}
.nvm .subs>span[data-action]{display:inline-flex;align-items:center;gap:5px}
.nvm .subs>span[data-action="reserve"]{color:#17a44c}
.nvm .action-ic{width:14px;height:14px;flex:none;display:block}
.nvm .ext-sample{background:#fff}
.nvm .ext-sample .promo,.nvm .ext-sample .subs{margin-top:0}
.nvm .th{border-radius:12px;background:#e9edf3 center/cover no-repeat;display:flex;align-items:center;justify-content:center;color:#8490a0;font-size:11px;overflow:hidden}
.nvm .isubs{display:flex;gap:8px;flex:0 1 328px;min-width:0;max-width:100%}
.nvm.mo .isubs{margin-top:10px;gap:12px}
.nvm .isub{width:104px;min-width:0;flex:none}
.nvm.mo .isub{width:calc((100% - 24px)/3)}
.nvm .isub .th{width:100%;aspect-ratio:1}
.nvm .isub .n{font-size:14px;line-height:19px;text-align:center;margin-top:8px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.nvm .plimg{width:104px;height:104px;flex:none}
.nvm:not(.mo) .with-img .plimg{position:absolute;right:19px;top:16px}
.nvm:not(.mo) .with-img :is(.pl-core,.pl-u){padding-right:120px}
.nvm:not(.mo) .with-img .pl-core{min-height:58px}
.nvm .mk-scroll{overflow-x:auto;scrollbar-width:none}
.nvm .mk-scroll::-webkit-scrollbar{display:none}
.nvm .mk-scroll>*{transform:translateX(var(--mock-shift, 0px))}
.nvm .me{box-shadow:inset 0 0 0 2px #03c75a}
.nvm .me-tag{position:absolute;top:6px;right:8px;font-size:11px;background:#03a44a;color:#fff;border-radius:4px;padding:1px 6px;z-index:2}
.nvm .ph{color:#818896}
.nvm .bs{background:#fff;border:1px solid #e3e7ee;border-radius:16px;overflow:hidden;margin:0 0 12px}
.nvm.mo .bs{border:0;border-radius:0;margin:0 0 10px}
.nvm .bs-home{display:flex;align-items:center;gap:8px;height:59px;padding:0 19px}
.nvm.mo .bs-home{height:60px;padding:0 16px}
.nvm .bs-home img{height:auto;max-height:24px;max-width:150px;object-fit:contain}
.nvm .bs-home .bn,.nvm .bs-home .sl{font-size:18px;line-height:24px;color:#0c43b7;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.nvm .bs-home .bn{font-weight:700}
.nvm .bs-home .bn+.sl{margin-left:-4px}
.nvm.mo .bs-home .sl,.nvm.mo .bs-home .bn{color:#0068c3}
.nvm .bs-home .adm{margin-left:auto;flex:none}
.nvm .bs-news{display:flex;align-items:center;gap:6px;margin:0 19px 10px;min-height:44px;border-block:1px solid #f1f2f4;font-size:15px;color:#424242;white-space:nowrap;overflow:hidden}
.nvm.mo .bs-news{margin:0 16px 10px;font-size:14px}
.nvm .bs-news.blue{--mark:#1565c5;--disc:#568ee4}
.nvm .bs-news.red{--mark:#ee4c50;--disc:#ef5557}
.nvm .bs-news .pf{color:var(--mark,#737373);flex:none}
.nvm .bs-news-ic{display:block;width:22px;height:22px;flex:none;color:var(--disc);--icon-cut:var(--disc)}
.nvm.mo .bs-news-ic{width:20px;height:20px}
.nvm .bs-main{display:flex;gap:24px;padding:0 19px 16px}
.nvm .bs-mi{width:236px;height:236px;border-radius:16px;flex:none;position:relative}
.nvm .bs-mi .it{position:absolute;left:0;right:0;bottom:0;padding:26px 10px 12px;font-size:15px;font-weight:600;text-align:center}
.nvm .bs-mi .it.w{color:#fff;background:linear-gradient(transparent,rgba(0,0,0,.55))}
.nvm .bs-mi .it.k{color:#111}
.nvm .bs-r{flex:1;min-width:0}
.nvm .bs-t{font-size:20px;line-height:25px;font-weight:600;color:#0c43b7}
.nvm .bs-d{font-size:16px;line-height:21px;color:#424242;margin-top:4px}
.nvm .bs-sl{display:flex;gap:6px;margin-top:12px}
.nvm .bs-sl span{font-size:15px;line-height:34px;padding:0 14px}
.nvm .bs-th{display:flex;gap:12px;margin-top:14px}
.nvm .bs-th>div{flex:1;min-width:0}
.nvm .bs-th .th{width:100%;aspect-ratio:232/152}
.nvm .tx{font-size:15px;line-height:20px;text-align:center;margin-top:8px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.nvm .bs-sub{padding:18px 19px;border-top:1px solid #f0f0f0}
.nvm .bs-sub h4{font-size:17px;line-height:22px;font-weight:600;margin:0 0 12px}
.nvm .bs-2g{display:grid;grid-template-columns:1fr 1fr;gap:16px}
.nvm .bs-2g>div{display:flex;gap:14px;min-width:0}
.nvm .bs-gtext{min-width:0}
.nvm .bs-2g .th{width:111px;height:111px;flex:none}
.nvm .hl{color:#e25454;font-size:14px;line-height:19px}
.nvm .t2{font-size:16px;line-height:24px;font-weight:500}
.nvm .d2{font-size:15px;line-height:20px;color:#525252}
.nvm .bs-5g{display:flex;gap:10px}
.nvm .bs-5g>div{flex:1;min-width:0}
.nvm .bs-5g .th{width:100%;aspect-ratio:232/166}
.nvm .bs-legal{border-top:1px solid #f0f0f0;padding:12px 19px;font-size:11px;line-height:15px;color:#777;white-space:pre-wrap;overflow-wrap:anywhere}
.nvm.mo .bs-legal{padding:12px 16px}
.nvm .mo-main,.nvm .mo-list{display:flex;gap:12px;padding:16px;align-items:center}
.nvm .mo-mi{width:104px;height:104px;flex:none}
.nvm .mo-r{flex:1;min-width:0}
.nvm .mo-sub{font-size:14px;line-height:19px;color:#e25055;margin-bottom:2px}
.nvm .mo-t{font-size:20px;line-height:25px;font-weight:600;color:#111;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-bottom:4px}
.nvm .mo-d{font-size:16px;line-height:21px;color:#424242;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.nvm .mo-ic{width:48px;height:48px;border-radius:12px;background:#f3f6fa;display:flex;flex-direction:column;justify-content:center;align-items:center;gap:2px;font-size:11px;color:#52647d;flex:none}
.nvm .bs-tabs{display:flex;background:#f4f5f7;color:inherit;margin:0}
.nvm .bs-tabs>button,.nvm .bs-tabs>span{flex:1;min-width:0;text-align:center;font-size:15px;line-height:44px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding:0 6px}
.nvm .bs-tabs>.on{background:#fff;font-weight:700;border-radius:12px 12px 0 0}
.nvm .mo-3,.nvm .mo-fl{display:flex;gap:12px;padding:0 16px 16px}
.nvm .bs-tabs+.mo-3,.nvm .bs-prem .mo-3,.nvm .bs-prem .mo-fl{padding-top:14px}
.nvm .mo-3>div{flex:1;min-width:0}
.nvm .mo-3 .th{width:100%;aspect-ratio:1}
.nvm .mo-fl>div{width:104px;flex:none;position:relative}
.nvm .mo-fl .th{width:100%;aspect-ratio:1}
.nvm .combo-cats .th{aspect-ratio:214/120}
.nvm .combo-items{border-top:1px solid #8884}
.nvm .combo-badge{position:absolute;top:5px;left:5px;max-width:94px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;border-radius:6px;padding:2px 6px;background:#333c;color:#fff;font-size:12px}
.nvm .combo-more{margin:0 16px 16px;border:1px solid #8884;border-radius:9px;padding:9px;text-align:center;font-size:14px}
.nvm .mo-btns,.nvm .pc-btns{display:flex;gap:8px;padding:12px 16px 16px}
.nvm .pc-btns{padding:16px 19px}
.nvm .mo-btns span,.nvm .pc-btns span{flex:1;min-width:0;border:1px solid #e3e7ee;border-radius:9px;line-height:42px;text-align:center;font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.nvm .mo-btns:has(>span:nth-child(4)){display:grid;grid-template-columns:1fr 1fr}
.nvm .bs-prem.colored{background:var(--bs-bc);color:var(--bs-ink)}
.nvm .bs-prem.colored :is(.bs-tabs,.mo-btns span,.pc-btns span){background:rgba(128,128,128,.15)}
.nvm .bs-prem.colored .bs-tabs>.on{background:var(--bs-bc)}
.nvm .bs-prem.colored .bs-sub{border:0}
.nvm .bs-prem.colored :is(.hl,.d2){color:inherit}
.nvm .pm{position:relative;width:100%;aspect-ratio:1340/600;overflow:hidden}
.nvm.mo .pm{aspect-ratio:786/496}
.nvm .pm>.th{position:absolute;inset:0;border-radius:0}
.nvm .pm-tx{position:absolute;left:9.4%;right:9.4%;top:50%;transform:translateY(-50%);color:#fff;text-shadow:0 1px 2px #0006}
.nvm.mo .pm-tx{left:6.1%;right:6.1%}
.nvm .pm-tx.dark-ink{color:#111;text-shadow:0 1px 2px #fff6}
.nvm .pm-t{font-size:28px;line-height:36px;font-weight:700;overflow-wrap:anywhere}
.nvm.mo .pm-t{font-size:22px;line-height:28px}
.nvm .pm-d{font-size:17px;line-height:24px;margin-top:2px;overflow-wrap:anywhere}
.nvm.mo .pm-d{font-size:15px;line-height:21px}
.nvm .pm-b{display:inline-block;margin-top:12px;background:#ffffffc2;color:#111;border-radius:99px;padding:0 18px;line-height:36px;font-size:15px;font-weight:600;text-shadow:none;white-space:nowrap}
.nvm.mo .pm-b{margin-top:8px;line-height:33px;font-size:14px}
.nvm .pm-prev,.nvm .pm-next{position:absolute;top:50%;transform:translateY(-50%);width:34px;height:34px;border:1px solid #fff8;border-radius:50%;background:#0004;color:#fff;font-size:23px;display:grid;place-items:center;line-height:1}
.nvm .pm-prev{left:8px}.nvm .pm-next{right:8px}
.nvm.mo .pm-prev,.nvm.mo .pm-next{top:auto;bottom:4px;width:24px;height:24px;transform:none;font-size:17px}
.nvm .pm-dots{position:absolute;left:50%;transform:translateX(-50%);bottom:4px;display:flex;gap:1px}
.nvm .pm-dots>button,.nvm .pm-dots>span{height:24px;padding:0 4px;display:grid;place-items:center}
.nvm .pm-dots i{width:6px;height:6px;border-radius:9px;background:#fff8}
.nvm .pm-dots .on i{width:24px;background:#fff}
.nvm.mo .pm-wide{aspect-ratio:393/208}
.nvm .pm-wide .th{background-position:center}
.nvm .wide-btns{position:absolute;left:6%;bottom:8%;display:flex;align-items:center;gap:8px;border-radius:99px;background:#ffffffbd;color:#111;padding:0 14px;line-height:36px;font-size:14px;white-space:nowrap}
.nvm .wide-btns i{font-style:normal;opacity:.65}
.nvm .bs-video{padding:0 19px 16px}
.nvm.mo .bs-video{padding:0 8px 8px}
.nvm .bs-banner{position:relative;margin:0 -19px}
.nvm.mo .bs-banner{margin:0 -8px}
.nvm .bs-banner .th{aspect-ratio:1340/200;background-color:transparent;border-radius:0}
.nvm.mo .bs-banner .th{aspect-ratio:786/184}
.nvm .bs-banner .pm-b{position:absolute;top:50%;transform:translateY(-50%);right:19px;margin:0;background:white}
.nvm .bs-still{position:relative;border-radius:12px;overflow:hidden}
.nvm .bs-still .th{aspect-ratio:16/9}
.nvm .bs-play{position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);width:42px;height:42px;display:grid;place-items:center;background:#0008;border-radius:50%}
.nvm .bs-play:after{content:"";border-style:solid;border-width:8px 0 8px 12px;border-color:transparent transparent transparent white;margin-left:3px}
.nvm.mo .bs-auto{aspect-ratio:786/443}
.nvm .bs-auto-still{position:absolute;right:4%;top:23%;width:48%;overflow:hidden;border-radius:12px}
.nvm .bs-auto-still .bs-still{border-radius:0}
.nvm .bs-auto-label{text-align:center;padding:5px;font-size:12px}
.nvm .np-ad{padding:15px 16px 18px;background:#fff;margin:0 0 10px}
.nvm .np-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:3px 0 19px;font-size:16px}
.nvm .np-head span{color:#737373;font-size:13px;white-space:nowrap}
.nvm .np-head i{font-style:normal;font-size:11px;border:1px solid #dfe1e5;border-radius:30px;padding:1px 5px;color:#67696d}
.nvm .np-main{display:grid;grid-template-columns:min(33.3%,114px) minmax(0,1fr);gap:13px;align-items:start}
.nvm .np-media{position:relative}
.nvm .np-image,.nvm .np-poster{aspect-ratio:1;background-color:#eceeef;background-position:center;background-size:cover;border-radius:12px;overflow:hidden;font-size:12px}
.nvm .np-text{min-width:0;padding-top:3px;line-height:1.4}
.nvm .np-text>*{overflow-wrap:anywhere}
.nvm .np-sub{color:#e75a54;font-size:13px;font-weight:600}
.nvm .np-title{font-size:17px;font-weight:750;color:#151515;margin:4px 0 5px}
.nvm .np-desc{color:#4d5053;font-size:14px}
.nvm .np-links{display:flex;overflow:hidden;border:1px solid #dddfe3;border-radius:8px;margin-top:15px}
.nvm .np-links>span{flex:1;min-width:0;padding:9px 3px;text-align:center;color:#286ea4;font-weight:650;font-size:13px;overflow-wrap:anywhere}
.nvm .np-links>span+span{border-left:1px solid #e9eaec}
.nvm .np-play{position:absolute;inset:0;margin:auto;border-radius:50%;height:28px;width:28px;display:grid;place-items:center;color:#fff;background:#18181bbf;font-size:13px;padding-left:2px}
.nvm .np-expanded{position:relative;margin-bottom:8px}
.nvm .np-expanded>span{position:absolute;bottom:7px;right:7px;background:#202123da;color:#fff;border-radius:4px;font-size:10px;padding:3px 5px}
.nvm .np-poster{aspect-ratio:16/9}.nvm .np-poster.is-wide{aspect-ratio:21/9}
`;
  const st = document.createElement('style');
  st.id = 'mockCss';
  st.textContent = MOCK_CSS;
  document.head.appendChild(st);

  const e2 = (s) => esc(s ?? '');
  const ph = (text, fallback) => (String(text ?? '').trim() ? e2(text) : `<span class="ph">${e2(fallback)}</span>`);
  const bg = (im) => (im?.src ? ` style="background-image:url('${safeUrl(im.src)}')"` : '');
  const thumb = (im, cls, label) => `<div class="th ${cls || ''}"${bg(im)}>${im?.src ? '' : e2(label || '')}</div>`;
  function hl(text, kw) {
    const s = String(text ?? '');
    const words = [...new Set([kw, ...String(kw || '').split(/\s+/)].map(w => String(w || '').trim()).filter(w => w.length >= 2))].sort((a, b) => b.length - a.length);
    if (!words.length) return e2(s);
    const r = new RegExp('(' + words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'g');
    return s.split(r).map((piece, i) => i % 2 ? `<b>${e2(piece)}</b>` : e2(piece)).join('');
  }
  const adMark = '<span class="adm">광고</span>';
  const plLimit = (dev) => dev === 'mo' ? 5 : 10;
  const modulo = (i, n) => n ? (i % n + n) % n : 0;
  const cycle = (a, i) => a[modulo(i, a.length)];

  // 공개 노출과 가이드에서 확인한 실루엣을 SVG로 그려 오프라인 내보내기에도 사용해요.
  const chev = '<svg class="chev" width="7" height="12" viewBox="0 0 7 12" fill="none" aria-hidden="true"><path d="M1 1l5 5-5 5" stroke="currentColor"/></svg>';
  const glyph = {
    notice: '<path fill="currentColor" d="M2.3 6.6 13.3 4.4v11l-6-1.2v1.7a1.2 1.2 0 0 1-2.4 0v-2.2l-1.8-.4a1.5 1.5 0 0 1-1.2-1.5V8a1.5 1.5 0 0 1 .4-1.4zm12.7-1a.9.9 0 0 1 1.8 0v9a.9.9 0 1 1-1.8 0z"/>',
    sale: '<path fill="currentColor" d="m9.5.8 2.6 2.6 3.6-.2-.1 3.6 2.6 2.7-2.6 2.6.1 3.6-3.6-.1-2.6 2.6-2.6-2.6-3.6.1.1-3.6L.8 9.5l2.6-2.7-.1-3.6 3.6.2z"/><path d="m7.1 11.5 4.8-4" stroke="var(--icon-cut,#fff)" stroke-width="1.45" stroke-linecap="round"/><circle cx="7" cy="7" r="1.05" fill="var(--icon-cut,#fff)"/><circle cx="12" cy="12" r="1.05" fill="var(--icon-cut,#fff)"/>',
    gift: '<g fill="var(--icon-soft,currentColor)"><circle cx="7.1" cy="4.4" r="2.1"/><circle cx="11.9" cy="4.4" r="2.1"/></g><rect x="3.2" y="7.8" width="12.6" height="8.7" rx="1" fill="var(--icon-deep,currentColor)"/><rect x="1.9" y="5" width="15.2" height="4" rx="1" fill="var(--icon-deep,currentColor)" stroke="var(--icon-cut,#fff)" stroke-width=".6"/><path d="M9.5 5v11.5" stroke="var(--icon-cut,#fff)" stroke-width="1.6"/>',
    bag: '<path d="m3.7 5.4 3.5-3.2 3.3 3.6-3.9 3.7z" fill="var(--icon-light,currentColor)"/><circle cx="12.6" cy="6.2" r="3.2" fill="var(--icon-soft,currentColor)"/><rect x="1.8" y="7" width="15.4" height="10" rx="1.5" fill="var(--icon-deep,currentColor)"/><path d="M7 9.1a2.5 2.5 0 0 0 5 0" stroke="var(--disc,#fff)" fill="none" stroke-width="1.3" stroke-linecap="round"/>',
    new: '<circle cx="9.5" cy="9.5" r="9" fill="currentColor"/><path d="M7 13V6l5 7V6" stroke="#fff" stroke-width="1.35" fill="none" stroke-linejoin="round"/>',
    hot: '<circle cx="9.5" cy="10.1" r="5.9" fill="none" stroke="currentColor" stroke-width="1.85"/><path d="M9.5 6.8v3.7h-2M4 14.8l-1.3 1.6m12.3-1.6 1.3 1.6M2.2 4.7l2.6-2m12 2-2.6-2" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" fill="none"/>',
    talk: '<rect x="3.2" y="3.8" width="12.6" height="13.5" rx="2" fill="currentColor"/><rect x="6.6" y="2.1" width="5.8" height="3.5" rx="1.1" fill="currentColor"/><path d="M6 7.8h7m-7 3h7m-7 3h4" stroke="#fff" stroke-width="1.2" stroke-linecap="round"/>',
  };
  const PL_MARKS = { '': ['default', 'blue', 'notice'], '할인': ['sale', 'red', 'sale'], '사은품': ['gift', 'red', 'gift'], '추가선물증정': ['gift-more', 'red', 'gift'], '이벤트': ['event', 'red', 'bag'], '신상품': ['new', 'blue', 'new'] };
  const BS_MARKS = { '새소식': ['notice', 'blue', 'notice'], '기획전': ['exhibit', 'blue', 'bag'], '이벤트': ['event', 'blue', 'gift'], '할인': ['sale', 'red', 'sale'], '핫딜': ['hot', 'red', 'hot'] };
  const promoLabel = (prefix) => !prefix || ['없음', '선택 안 함'].includes(prefix) ? '' : prefix === '추가할인' ? '할인' : String(prefix);
  const promoIcon = (art) => art ? `<svg class="promo-ic" viewBox="0 0 19 19" aria-hidden="true">${glyph[art]}</svg>` : '';
  function plPromoRow(promo) {
    const label = promoLabel(promo.prefix);
    const [kind, tone, art] = Object.hasOwn(PL_MARKS, label) ? PL_MARKS[label] : ['unverified', '', ''];
    return `<div class="promo ${tone}" data-promo="${kind}">${promoIcon(art)}${label ? `<b class="pf">${e2(label)}</b>` : ''}<span class="promo-t">${ph(promo.text, '홍보문구')}</span>${chev}</div>`;
  }
  function plTalkRow(text) {
    const t = String(text ?? '').trim();
    return `<div class="promo talk">${promoIcon('talk')}<b class="pf">톡톡 상담</b><span class="promo-t${t ? '' : ' ph'}">${e2(t || '궁금한 점 톡톡으로 물어보세요')}</span>${chev}</div>`;
  }
  const ACTION_MARKS = {
    phone: '<path fill="currentColor" d="m2.3 1 3.5 3.5-1.4 1.8a12 12 0 0 0 5.3 5.3l1.8-1.4 3.5 3.5-1.6 1.7c-.7.7-1.7.6-2.6.3a15.2 15.2 0 0 1-10.5-10.5c-.3-1-.4-1.9.3-2.6z"/>',
    calc: '<rect width="15" height="15" x=".5" y=".5" rx="1.5" fill="currentColor"/><path d="M3 5h3m4 0h3m-1.5-1.5v3m-8 4 3 3m0-3-3 3m6-1h3m-3-2h3" stroke="#fff" stroke-width=".85" stroke-linecap="round"/>',
    reserve: '<path fill="none" stroke="currentColor" stroke-width="1.3" d="M1.4 3.3h13.2v11H1.4zM1.4 4.8h13.2M4.5 1v3.6m7-3.6v3.6"/><path d="M5.8 12.4v-5l4.3 5v-5" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/>',
  };
  function plChip(x) {
    const icon = Object.hasOwn(ACTION_MARKS, x.kind) ? `<svg class="action-ic" viewBox="0 0 16 16" aria-hidden="true">${ACTION_MARKS[x.kind]}</svg>` : '';
    return `<span${icon ? ` data-action="${e2(x.kind)}"` : ''}>${icon}${ph(x.label, '서브링크')}</span>`;
  }
  function extAppearance(e) {
    let content, note;
    if (e.kind === 'promo') {
      content = plPromoRow(e);
      note = Object.hasOwn(PL_MARKS, promoLabel(e.prefix)) ? 'PC·모바일 통합검색 스타일' : '이전 말머리의 실제 아이콘·색을 확인하지 못해 문구만 보여줘요.';
    } else if (e.kind === 'talk') {
      content = plTalkRow(e.text); note = 'PC·모바일 모양 예시';
    } else if (Object.hasOwn(ACTION_MARKS, e.kind)) {
      content = `<div class="subs">${plChip({ kind: e.kind, label: EXT[e.kind].action })}</div>`;
      note = e.kind === 'reserve' ? '모바일 전용 · 파워링크 이미지와 함께 표시 가능' : '모바일 전용 · 파워링크 이미지와 분리 표시';
    } else return '';
    return `<section class="reg-pv-card"><h4>노출 모양</h4><div class="nvm mini"><div class="ext-sample">${content}</div></div><div class="muted">${note}</div></section>`;
  }

  // PC는 사진을 우측 영역에, 모바일은 설명 옆이나 카드 아래에 배치해요.
  function plItem(a, kw, dev) {
    const mobile = dev === 'mo';
    const isubs = a.isubs?.length ? `<div class="isubs mk-scroll">${a.isubs.map(x => `<div class="isub">${thumb(x.img ? { src: x.img } : null, '', '이미지')}<div class="n">${ph(x.name, '이름')}</div></div>`).join('')}</div>` : '';
    const image = !isubs && a.image != null ? thumb(a.image ? { src: a.image } : null, 'plimg', '이미지') : '';
    const actions = a.actions || [];
    const promo = a.promo ? plPromoRow(a.promo) : actions.some(x => x.kind === 'talk') ? plTalkRow(a.talkText) : '';
    const links = [...actions.filter(x => x.kind !== 'talk'), ...(a.sublinks || []).map(label => ({ label }))];
    const subs = links.length ? `<div class="subs mk-scroll">${links.map(plChip).join('')}</div>` : '';
    const fav = safeUrl(a.fav);
    const site = `<span class="site">${ph(a.site, '사이트 이름')}</span>`, url = `<span class="url">${ph(a.url, 'example.com')}</span>`;
    const inline = mobile && M.mobileInline;
    const title = (a.titles?.length ? a.titles : ['']).map(t => String(t).trim() ? hl(t, kw) : '<span class="ph">제목</span>').join(' · ');
    return `<div class="pl-li${a.mine && M.mark ? ' me' : ''}${isubs ? ' with-isubs' : ''}${image ? ' with-img' : ''}">${a.mine && M.mark ? '<span class="me-tag">내 광고</span>' : ''}
      <div class="pl-u${inline ? ' inline' : ''}"><span class="fav${fav ? '' : ' generic'}">${fav ? `<img src="${fav}" alt="">` : ''}</span><div class="pl-id">${inline ? `${site}<span class="pl-dot">·</span>${url}${adMark}` : `<div class="pl-name">${site}${adMark}</div>${url}`}</div></div>
      <div class="pl-core"><div class="pl-main"><div class="tit">${title}</div>
        <div class="pl-desc-row"><div class="dsc">${String(a.desc || '').trim() ? hl(a.desc, kw) : '<span class="ph">설명 문구</span>'}</div>${mobile ? image : ''}</div>
        ${mobile || image ? '' : promo + subs}</div>${mobile ? '' : isubs || image}</div>
      ${mobile || image ? promo + subs : ''}${mobile ? isubs : ''}</div>`;
  }
  const plSection = (items, kw, dev) => `<div class="pl-section"><div class="pl-h"><span>${e2(kw || '키워드')}</span> 관련 광고<small>등록 안내</small></div>${items.map(a => plItem(a, kw, dev)).join('') || '<div class="pl-li"><span class="ph">소재가 없어요</span></div>'}</div>`;
  const searchBar = (kw) => `<div class="sbar"><span class="nlogo">N</span>${e2(kw || '검색어')}</div>`;

  // 브랜드검색: 소재 탐색 상태와 저장 데이터 분리
  const views = new WeakMap();
  function bsView(g) {
    if (!views.has(g)) views.set(g, new Map());
    const byTpl = views.get(g);
    if (!byTpl.has(g.tpl)) byTpl.set(g.tpl, { slide: 0, tab: 0, thumb: 0 });
    return byTpl.get(g.tpl);
  }
  function brandPaint(v) {
    const c = /^#[\da-f]{6}$/i.test(v.brandColor || '') && v.colorMode !== '사용 안 함' ? v.brandColor : '';
    return { color: c, ink: c && v.brandInk !== '검정' ? '#fff' : '#1c1c1c' };
  }
  function bsHome(v) {
    const logo = safeUrl(v.logo?.src);
    const name = String(v.brandName || '').trim(), slogan = String(v.slogan || '').trim();
    const parts = homeParts(v);
    const brand = name ? `<span class="bn">${e2(name)}</span>` : '';
    const image = logo ? `<img src="${logo}" alt="">` : '';
    const secondary = (s) => s ? `<span class="sl">${e2(s)}</span>` : '';
    const home = parts
      ? (parts[0] === 'logo' ? image : brand) + (parts[1] === 'name' ? brand : secondary(parts[1] === 'slogan' ? slogan : '홈페이지'))
      : (image || brand) + secondary(slogan || '홈페이지');
    const label = v.newsPrefix;
    const [kind, tone, art] = Object.hasOwn(BS_MARKS, label) ? BS_MARKS[label] : ['unverified', '', ''];
    const badge = art ? `<svg class="bs-news-ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="12" fill="currentColor"/><g transform="translate(4.4 4.4) scale(.8)" color="#fff">${glyph[art]}</g></svg>` : '';
    return `<div class="bs-home">${home}${adMark}</div>
      ${label && label !== '사용 안 함' ? `<div class="bs-news ${tone}" data-news="${kind}">${badge}<b class="pf">${e2(label)}</b><span class="bs-news-t">${ph(v.newsText, '브랜드소식')}</span>${chev}</div>` : ''}`;
  }
  const legal = (v) => String(v.legal || '').trim() ? `<div class="bs-legal">ⓘ ${e2(v.legal)}</div>` : '';
  const altImg = (x, alt) => (alt ? x.imgAlt : null) || x.img;
  function tabBar(items, active) {
    return `<div class="bs-tabs" aria-label="서브 콘텐츠 탭">${items.map((x, i) => `<button type="button" data-bs-nav="tab" data-index="${i}" aria-pressed="${i === active}" class="${i === active ? 'on' : ''}">${ph(x.name, `탭 ${i + 1}`)}</button>`).join('')}</div>`;
  }
  function pcThumbs(type, v, view, caption) {
    const h = caption ? `<h4>${ph(v.subTitle, '서브 메인타이틀')}</h4>` : '';
    if (type === '2구 섬네일') return `<div class="bs-sub">${h}<div class="bs-2g">${(v.sub2 || []).map(x => `<div>${thumb(altImg(x, view.thumb), '', '222×222')}<div class="bs-gtext"><div class="hl">${ph(x.sub, '서브타이틀')}</div><div class="t2">${ph(x.title, '타이틀')}</div><div class="d2">${ph(x.desc1, '설명 1줄')}</div><div class="d2">${ph(x.desc2, '설명 2줄')}</div></div></div>`).join('')}</div></div>`;
    if (type === '5구 섬네일') return `<div class="bs-sub">${h}<div class="bs-5g">${(v.sub5 || []).map(x => `<div>${thumb(altImg(x, view.thumb), '', '232×166')}<div class="tx">${ph(x.text, '텍스트')}</div></div>`).join('')}</div></div>`;
    return '';
  }
  function pcSub(v, view = {}, premium = false) {
    if (v.subType === '버튼') return `<div class="pc-btns">${(v.buttons || []).map(x => `<span>${ph(x.text, '버튼')}</span>`).join('')}</div>`;
    if (v.subType === '탭' && v.pcTabs?.length) {
      const i = modulo(view.tab || 0, v.pcTabs.length), t = v.pcTabs[i];
      return tabBar(v.pcTabs, i) + pcThumbs(t.layout, t, {}, false);
    }
    return pcThumbs(v.subType, v, view, !premium);
  }
  const thumbGrid = (items, cls, size, alt = false, badgeText = '') => `<div class="${cls}">${items.map((x, i) => `<div>${thumb(altImg(x, alt), '', size)}${i === 0 && badgeText ? `<span class="combo-badge">${e2(badgeText)}</span>` : ''}<div class="tx">${ph(x.text, '텍스트')}</div></div>`).join('')}</div>`;
  function moSub(v, view) {
    if (v.subType === '3구 섬네일') return thumbGrid(v.thumbs3 || [], 'mo-3', '240×240', view.thumb && v.thumbs3.every(x => x.imgAlt?.src));
    if (v.subType === '탭' && v.tabs?.length) {
      const i = modulo(view.tab || 0, v.tabs.length), t = v.tabs[i];
      return tabBar(v.tabs, i) + thumbGrid([1, 2, 3].map(n => ({ img: t['img' + n], text: t['text' + n] })), 'mo-3', '240×240');
    }
    if (v.subType === '버튼') return `<div class="mo-btns">${(v.buttons || []).map(x => `<span>${ph(x.text, '버튼')}</span>`).join('')}</div>`;
    if (v.subType === '플리킹') return thumbGrid(v.flick || [], 'mo-fl mk-scroll', '240×240');
    if (v.subType === '콤보') return `<div class="mo-combo">${thumbGrid(v.comboCats || [], 'mo-3 combo-cats', '214×120')}${thumbGrid(v.comboItems || [], 'mo-fl combo-items mk-scroll', '256×256', false, v.comboBadge)}<div class="combo-more">더보기 <span aria-hidden="true">›</span></div></div>`;
    return '';
  }
  function slideHTML(v, dev, view) {
    const slides = v.slides || [], n = slides.length, i = modulo(view.slide || 0, n), s = slides[i] || {};
    const t = [s.title1, s.title2].filter(x => String(x || '').trim());
    const d = [s.desc1, s.desc2].filter(x => String(x || '').trim());
    const { color, ink } = brandPaint(v);
    const layer = overlay(v) ? `<div class="pm-tx${v.heroInk === '검정' ? ' dark-ink' : ''}"><div class="pm-t">${t.length ? t.map(e2).join('<br>') : '<span class="ph">타이틀</span>'}</div>${d.length ? `<div class="pm-d">${d.map(e2).join('<br>')}</div>` : ''}<span class="pm-b"${color ? ` style="background:${color};color:${ink}"` : ''}>${ph(s.button, '버튼')}</span></div>` : '';
    const nav = n > 1 ? `<button type="button" class="pm-prev" data-bs-nav="slide" data-index="${modulo(i - 1, n)}" aria-label="이전 이미지">‹</button><button type="button" class="pm-next" data-bs-nav="slide" data-index="${modulo(i + 1, n)}" aria-label="다음 이미지">›</button><div class="pm-dots">${slides.map((_, k) => `<button type="button" class="${k === i ? 'on' : ''}" data-bs-nav="slide" data-index="${k}" aria-label="이미지 ${k + 1}/${n}" aria-pressed="${k === i}"><i></i></button>`).join('')}</div>` : '';
    return `<div class="pm">${thumb(s.img, '', dev === 'pc' ? '1340×600' : '786×496')}${layer}${nav}</div>`;
  }
  function wideHTML(v) {
    const { color, ink } = brandPaint(v);
    return `<div class="pm pm-wide">${thumb(v.wideImg, '', '1464×548')}<div class="wide-btns"${color ? ` style="background:${color};color:${ink}"` : ''}>${(v.heroButtons || []).map(x => `<span>${ph(x.text, '버튼')}</span>`).join('<i aria-hidden="true">·</i>')}</div></div>`;
  }
  function videoHTML(v, dev) {
    const { color, ink } = brandPaint(v);
    const fill = ` style="background:${color || '#0c43b7'};color:${ink}"`;
    const still = (im, size) => `<div class="bs-still">${thumb(im, '', size)}<span class="bs-play" aria-label="동영상 정지 화면"></span></div>`;
    if (dev === 'mo' && v.videoType === '오토플레이') return `<div class="bs-auto pm"${fill}>${thumb(v.videoBg, '', '786×443')}<div class="bs-auto-still">${still(v.autoPoster, '378×213')}<div class="bs-auto-label"${fill}>전체 영상 보기</div></div></div>`;
    return `<div class="bs-video"${fill}><div class="bs-banner">${thumb(v.videoBanner, '', dev === 'pc' ? '1340×200' : '786×184')}${dev === 'pc' ? `<span class="pm-b">${ph(v.videoButton, '버튼')}</span>` : ''}</div>${still(v.poster, dev === 'pc' ? '1264×712' : '754×424')}</div>`;
  }
  const listingIcons = {
    '전화': '<path d="M22 17v3a2 2 0 0 1-2 2C10 21 3 14 2 4a2 2 0 0 1 2-2h3l2 6-2 2c1 3 4 6 7 7l2-2z" fill="currentColor" stroke="none"/>',
    '계산기': '<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M7 6h10M8 11h2m-1-1v2m5-1h2m-8 6 2-2m0 2-2-2m6 0h2m-2 2h2"/>',
    '상세': '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 8h10M7 12h10m-10 4h7"/>',
    '이벤트': '<path d="M4 11V5h16v6zm1 0v10h14V11M12 5v16M12 5c-7 0-5-6-2-3zm0 0c7 0 5-6 2-3z"/>',
  };
  function listingIcon(label) {
    if (!listingIcons[label]) label = '상세';
    return `<span class="mo-ic"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">${listingIcons[label]}</svg>${label}</span>`;
  }
  function npBlock(v, view) {
    const triple = v.npMode === NP_MODES[1], video = v.npMode === NP_MODES[2];
    const im = triple ? [v.mainImg, v.mainImg2, v.mainImg3][view.slide || 0] : v.mainImg;
    const release = /^\d{4}-\d{2}-\d{2}$/.test(v.release || '') ? v.release.slice(0, 7).replace('-', '.') + ' 출시' : '';
    const intro = NP_LABELS.includes(v.intro) ? v.intro : NP_LABELS[0];
    const desc = `<div class="np-text"><div class="np-sub">${ph(v.sub, '서브타이틀')}</div><div class="np-title">${ph(v.title, '타이틀')}</div><div class="np-desc">${ph(v.desc1, '설명 1줄')}<br>${ph(v.desc2, '설명 2줄')}</div></div>`;
    const cards = video && view.thumb
      ? `<div class="np-expanded">${thumb(v.poster || v.mainImg, 'np-poster' + (v.videoRatio === '21:9' ? ' is-wide' : ''), '영상 대표 이미지')}<span>동영상 정지 화면</span></div>${desc}`
      : `<div class="np-main"><div class="np-media">${thumb(im, 'np-image', '228×228')}${video ? '<span class="np-play" aria-hidden="true">&#9654;</span>' : ''}</div>${desc}</div>`;
    const first = NP_FIRST_LINK.includes(v.firstLink) ? v.firstLink : NP_FIRST_LINK[0];
    return `<section class="np-ad" aria-label="신제품검색광고"><div class="np-head"><b>${e2(intro)}</b><span>${e2(release)} <i>광고</i></span></div>${cards}<div class="np-links"><span>${e2(first)}</span><span>${ph(v.secondLink, '서브링크 2')}</span>${v.thirdLink ? `<span>${e2(v.thirdLink)}</span>` : ''}</div></section>`;
  }
  function npControls(g) {
    const v = g.v, view = bsView(g);
    if (v.npMode === NP_MODES[1]) return `<div class="mk-tools" role="group" aria-label="전환 이미지 미리보기">${[0, 1, 2].map(i => `<button class="btn sm" type="button" data-bs-nav="slide" data-index="${i}" aria-pressed="${(view.slide || 0) === i}">이미지 ${i + 1}</button>`).join('')}</div>`;
    if (v.npMode === NP_MODES[2]) return `<button class="btn sm" type="button" data-bs-nav="thumb" data-index="${view.thumb ? 0 : 1}">${view.thumb ? '기본 화면 보기' : '영상 펼친 화면 보기'}</button>`;
    return '';
  }
  function bsBlock(tplKey, saved, view = {}) {
    const tpl = TPL[tplKey], dev = tpl.dev, v = bsValues(tplKey, saved);
    if (tplKey === 'np_mobile') return npBlock(v, view);
    if (tplKey === 'pc_light') {
      return `<div class="bs">${bsHome(v)}<div class="bs-main"><div class="th bs-mi"${bg(v.mainImg)}>${v.mainImg?.src ? '' : '472×472'}${v.imgText ? `<div class="it ${v.imgTextColor === '검정' ? 'k' : 'w'}">${e2(v.imgText)}</div>` : ''}</div>
        <div class="bs-r"><div class="bs-t">${ph(v.title, '타이틀 (18자)')}</div><div class="bs-d">${ph(v.desc1, '설명 1줄 (23자)')}<br>${ph(v.desc2, '설명 2줄 (23자)')}</div>
        <div class="bs-sl mk-scroll">${(v.sublinks || []).map(x => `<span>${ph(x.text, '서브링크')}</span>`).join('')}</div>
        ${thumbGrid(v.thumbs, 'bs-th', '232×152')}</div></div>${pcSub(v, view)}${legal(v)}</div>`;
    }
    if (tplKey === 'mo_light') {
      const main = v.mainType === '리스팅'
        ? `<div class="mo-list"><div class="mo-r"><div class="mo-t">${ph(v.ltitle, '타이틀 (30자)')}</div><div class="mo-d">${ph(v.ldesc1, '설명 1줄')}</div><div class="mo-d">${ph(v.ldesc2, '설명 2줄')}</div></div>${listingIcon(v.lbtn)}</div>`
        : `<div class="mo-main">${thumb(v.mainImg, 'mo-mi', '208×208')}<div class="mo-r"><div class="mo-sub">${ph(v.sub, '서브타이틀')}</div><div class="mo-t">${ph(v.main, '메인타이틀 (14자)')}</div><div class="mo-d">${ph(v.desc1, '설명 1줄')}</div><div class="mo-d">${ph(v.desc2, '설명 2줄')}</div></div></div>`;
      return `<div class="bs">${bsHome(v)}${main}${moSub(v, view)}${legal(v)}</div>`;
    }
    const { color, ink } = brandPaint(v);
    const main = tpl.video ? videoHTML(v, dev) : tplKey === 'mo_wide' ? wideHTML(v) : slideHTML(v, dev, view);
    const sub = dev === 'pc' ? pcSub(v, view, true) : moSub(v, view);
    return `<div class="bs">${bsHome(v)}${main}<div class="bs-prem${color ? ' colored' : ''}"${color ? ` style="--bs-bc:${color};--bs-ink:${ink}"` : ''}>${sub}</div>${legal(v)}</div>`;
  }
  function thumbToggle(g) {
    if (g.tpl === 'np_mobile') return npControls(g);
    const v = g.v;
    const items = v.subType === '2구 섬네일' ? v.sub2 : v.subType === '5구 섬네일' ? v.sub5 : v.subType === '3구 섬네일' ? v.thumbs3 : null;
    if (!items?.length || !(v.subType === '3구 섬네일' ? items.every(x => x.imgAlt?.src) : items.some(x => x.imgAlt?.src))) return '';
    const i = bsView(g).thumb;
    return `<button class="btn sm" type="button" data-bs-nav="thumb" data-index="${i ? 0 : 1}">섬네일 ${i ? '원본' : '전환'} 보기</button>`;
  }
  function bindBSNav(root, g, redraw) {
    root.querySelectorAll('button[data-bs-nav]').forEach(b => b.onclick = () => {
      const { bsNav: kind, index } = b.dataset;
      bsView(g)[kind] = +index;
      redraw();
      const next = root.querySelector(`button[data-bs-nav="${kind}"][data-index="${index}"][aria-pressed="true"]`) || root.querySelector(`button[data-bs-nav="${kind}"]`);
      next?.focus({ preventScroll: true });
    });
  }

  // 내 소재 미리보기는 예시 조합이에요.
  function rnd(seed) { let s = (seed * 9301 + 49297) % 233280 || 7; return () => ((s = (s * 9301 + 49297) % 233280) / 233280); }
  function shuffle(a, r) { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
  function myAd(g, ad, { dev = 'pc', combo = M.combo, baseOnly = false } = {}) {
    if (!ad) return null;
    const on = (k) => baseOnly ? [] : (g.ext || []).filter(x => x.on && x.kind === k);
    const get = (k, i = combo) => cycle(on(k), i);
    const r = rnd(combo + 1);
    let titles, desc;
    const profile = R.profile(g, ad), apply = (v, spec) => R.assetText(v, g.keyword, spec);
    const reorder = a => combo ? shuffle(a, r) : a;
    if (ad.type === 'resp') {
      titles = R.pickAssets(ad.titles, ad.pins?.titles, 3, reorder).map(t => apply(t, R.title));
      desc = R.pickAssets(ad.descs, ad.pins?.descs, 2, reorder).map(t => apply(t, R.desc)).join(' ');
    } else {
      const pool = on('addtitle'), first = cycle(pool.filter(x => x.position === 'p1'), combo), second = cycle(pool.filter(x => x.position === 'p2'), combo);
      const flexible = pool.filter(x => !x.position || x.position === 'all');
      const extensions = [first, second]; const add = cycle(flexible, combo);
      if (add && !extensions.every(Boolean)) extensions[extensions.findIndex(x => !x)] = add;
      titles = [apply(ad.titles?.[0], R.title), ...extensions.filter(Boolean).map(x => x.text)];
      desc = [apply(ad.descs?.[0], R.desc), get('adddesc')?.text].filter(Boolean).join(' ');
    }
    const promos = on('promo'), sl = get('sublink');
    const talkExt = get('talk');
    const promo = cycle(talkExt ? [...promos, null] : promos, combo);
    const media = cycle([...on('imgsub'), ...on('plimg')], combo);
    const image = media?.kind === 'plimg' ? media.img?.src || '' : null;
    const isubs = media?.kind === 'imgsub' ? (media.links || []).map(l => ({ name: l.name, img: l.img?.src })) : null;
    const actions = (dev === 'mo' ? (image != null ? ['reserve', 'talk'] : ['phone', 'reserve', 'calc', 'talk']) : ['talk']).flatMap(k => get(k) ? [{ kind: k, label: EXT[k].action }] : []);
    return {
      site: profile.site, url: profile[dev], fav: ad.favicon?.src, titles, desc, mine: true,
      promo: promo ? { prefix: promo.prefix, text: promo.text } : null,
      talkText: talkExt?.text || '',
      sublinks: sl?.links?.map(l => l.name) || [], isubs, image, actions,
    };
  }
  const compAd = (a) => ({ site: a.site, url: a.url, titles: a.titles, desc: a.desc, promo: a.promo, sublinks: a.sublinks, isubs: null, image: null });

  // ---------------------------------------------------------------- 저장 (PNG · HTML)
  function freezeFrame(el) {
    const frame = el.cloneNode(true);
    const scrollers = frame.querySelectorAll('.mk-scroll');
    el.querySelectorAll('.mk-scroll').forEach((x, i) => {
      if (x.scrollLeft) scrollers[i].style.setProperty('--mock-shift', `${-x.scrollLeft}px`);
    });
    frame.querySelectorAll('button[data-bs-nav]').forEach(btn => {
      const label = document.createElement('span');
      label.className = btn.className;
      label.innerHTML = btn.innerHTML;
      btn.replaceWith(label);
    });
    return frame;
  }
  const localImage = src => typeof src === 'string' && /^\/api\/ad-mock\/image\?id=[a-f0-9]{64}\.(png|jpg)$/.test(src);
  async function snapshotFrame(el) {
    const frame = freezeFrame(el), cache = new Map();
    function dataUrl(src) {
      if (!cache.has(src)) cache.set(src, (async () => {
        const response = await fetch(src);
        if (!response.ok) throw new Error('목업 이미지를 읽지 못했어요');
        const blob = await response.blob();
        return await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(new Error('목업 이미지를 내보내지 못했어요'));
          reader.readAsDataURL(blob);
        });
      })());
      return cache.get(src);
    }
    await Promise.all([...frame.querySelectorAll('img[src], [style]')].map(async node => {
      const src = node.getAttribute('src');
      if (localImage(src)) node.setAttribute('src', await dataUrl(src));
      const bgStyle = /^url\(["']?(.*?)["']?\)$/.exec(node.style.backgroundImage || '')?.[1];
      if (localImage(bgStyle)) node.style.backgroundImage = `url("${await dataUrl(bgStyle)}")`;
    }));
    return frame;
  }

  async function toPng(el, name) {
    const w = el.offsetWidth, h = el.offsetHeight;
    if (!w || !h) throw new Error('미리보기를 먼저 열어 주세요');
    const wrap = document.createElement('div');
    const s = document.createElement('style'); s.textContent = MOCK_CSS; wrap.appendChild(s);
    wrap.appendChild(await snapshotFrame(el));
    const xml = new XMLSerializer().serializeToString(wrap);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><foreignObject x="0" y="0" width="100%" height="100%">${xml}</foreignObject></svg>`;
    const img = new Image();
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    await img.decode();
    const k = 2;
    const cv = document.createElement('canvas'); cv.width = w * k; cv.height = h * k;
    const c2 = cv.getContext('2d');
    if (!c2) throw new Error('브라우저가 이미지를 그릴 수 없어요');
    c2.scale(k, k); c2.drawImage(img, 0, 0);
    const blob = await new Promise(res => cv.toBlob(res, 'image/png'));
    if (!blob?.size) throw new Error('이미지 용량이 너무 커요');
    dl(blob, name + '.png');
  }
  async function toHtml(el, name) {
    const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e2(name)}</title><style>body{margin:0;padding:20px;background:#e9ebef}${MOCK_CSS}</style></head><body>${(await snapshotFrame(el)).outerHTML}</body></html>`;
    dl(new Blob([html], { type: 'text/html;charset=utf-8' }), name + '.html');
  }
  function dl(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name.replace(/[\\/:*?"<>|]/g, ''); document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 3000); }

  // 원본 용량과 상관없이 읽고, 최대 1600px 미리보기만 로컬에 저장
  async function readImg(file) {
    const src = URL.createObjectURL(file);
    try {
      const im = new Image();
      im.src = src;
      try { await im.decode(); }
      catch { throw new Error('이미지를 읽지 못했어요. 브라우저에서 열리는 이미지인지 확인해 주세요.'); }
      const w = im.naturalWidth, h = im.naturalHeight;
      if (!w || !h) throw new Error('이미지 크기를 읽지 못했어요');
      const k = Math.min(1, 1600 / Math.max(w, h));
      const cv = document.createElement('canvas');
      cv.width = Math.max(1, Math.round(w * k)); cv.height = Math.max(1, Math.round(h * k));
      const ctx = cv.getContext('2d');
      if (!ctx) throw new Error('브라우저가 이미지를 그릴 수 없어요');
      ctx.drawImage(im, 0, 0, cv.width, cv.height);
      const preview = cv.toDataURL(/^image\/(jpeg|jpg)$/i.test(file.type) ? 'image/jpeg' : 'image/png', 0.9);
      const r = await fetch('/api/ad-mock/image', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ preview }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !localImage(j.src)) throw new Error(r.status === 404 ? '서버를 다시 시작한 다음 이미지를 넣어 주세요' : j.error || '미리보기 이미지를 저장하지 못했어요');
      return { src: j.src, w, h, name: file.name.slice(0, 60), bytes: file.size, mime: file.type || preview.slice(5, preview.indexOf(';')) };
    } finally { URL.revokeObjectURL(src); }
  }

  // ---------------------------------------------------------------- 화면 틀 (평면 목록 + 즉시 편집/미리보기)
  function mount() {
    const v = document.createElement('div'); v.id = 'mockView'; v.className = 'hidden';
    v.innerHTML = '<div class="ai-wrap"><main class="ai-main mk-shell"><p class="mk-home-error" id="mkSaveStatus" role="status" hidden></p><div id="mBody"></div></main></div>';
    $('#main').after(v);
  }
  function goHome() {
    H.nav++; H.cur = null; M.group = null; M.adId = null;
    draw(); window.scrollTo(0, 0);
    if (!saveQueue.size) void loadList();
  }
  const mockType = type => CH[type] || '파워링크';
  function flatRows() {
    const q = (H.query || '').trim().toLocaleLowerCase('ko');
    const has = value => String(value ?? '').toLocaleLowerCase('ko').includes(q);
    const out = [];
    for (const c of H.list) {
      const gs = c.groupRows || [];
      const multi = gs.length > 1;
      if (!gs.length) {
        if (!q || has(c.name) || has(mockType(c.type))) out.push({ id: c.id, groupId: null, multi: false, type: c.type, title: c.name, keyword: '', updatedAt: c.updatedAt });
        continue;
      }
      for (const g of gs) {
        const title = multi ? `${c.name} · ${g.name}` : (c.name || g.name);
        if (!q || has(title) || has(g.keyword) || has(mockType(c.type))) {
          out.push({ id: c.id, groupId: g.id, multi, type: c.type, title, keyword: g.keyword || '', updatedAt: c.updatedAt });
        }
      }
    }
    return out;
  }
  function paintHomeList() {
    const box = $('#mkHomeList');
    if (!box) return;
    const rows = flatRows();
    const count = $('#mkHomeCount');
    if (count) count.textContent = `${rows.length}개 목업`;
    box.innerHTML = `${H.err ? `<p class="mk-home-error" role="status">${e2(H.err)} <button class="btn sm" data-mock-retry>다시 읽기</button></p>` : ''}${rows.length
      ? `<div class="card mk-home-card"><div class="tbl-wrap"><table class="mk-tbl"><thead><tr><th>유형</th><th>목업 이름</th><th>미리보기 키워드</th><th class="mk-ra">관리</th></tr></thead><tbody>${rows.map(r => `<tr data-row-id="${e2(r.id)}" data-row-g="${e2(r.groupId || '')}" data-multi="${r.multi ? '1' : '0'}"><td><span class="mk-type ${e2(r.type)}">${e2(mockType(r.type))}</span></td><td><button class="mk-home-group-name" data-home-open>${e2(r.title)}</button></td><td class="muted">${e2(r.keyword || '-')}</td><td class="mk-ra"><button class="btn sm" data-home-open>열기</button><button class="btn sm mk-home-del" data-home-del>삭제</button></td></tr>`).join('')}</tbody></table></div></div>`
      : `<p class="muted mk-home-empty">${H.loading ? '목업 목록을 읽는 중이에요.' : H.query ? '일치하는 목업이 없어요.' : '저장된 목업이 없어요. 위에서 유형을 골라 바로 시작해 보세요.'}</p>`}`;
    $('[data-mock-retry]', box)?.addEventListener('click', loadList);
    $$('tr[data-row-id]', box).forEach(tr => {
      const id = tr.dataset.rowId, gid = tr.dataset.rowG || null, multi = tr.dataset.multi === '1';
      $$('[data-home-open]', tr).forEach(btn => (btn.onclick = () => openDoc(id, gid)));
      $('[data-home-del]', tr).onclick = () => deleteFlatRow(id, gid, multi);
    });
    $$('button', box).forEach(b => { if (H.busy) b.disabled = true; });
  }
  async function deleteFlatRow(id, groupId, multi) {
    if (H.busy) return;
    H.busy = true; paintHomeList();
    try {
      const q = saveQueue.get(id);
      if (q) { clearTimeout(q.timer); q.timer = null; await q.pending; saveQueue.delete(id); }
      const d = await getDoc(id, true);
      if (!multi || !groupId || (d.groups || []).length <= 1) {
        if (!await uiConfirm(`'${d.name}' 목업을 삭제할까요?`, { ok: '삭제', danger: true })) return;
        await api({ delete: id });
        H.list = H.list.filter(m => m.id !== id);
        H.cache.delete(id);
        toast('목업을 삭제했어요.', 'ok');
      } else {
        const g = d.groups.find(x => x.id === groupId);
        if (!g) throw new Error('목업을 찾지 못했어요.');
        if (!await uiConfirm(`'${d.name} · ${g.name}' 목업을 삭제할까요?`, { ok: '삭제', danger: true })) return;
        const doc = { ...d, groups: d.groups.filter(x => x.id !== groupId), updatedAt: Math.max(Date.now(), (Number(d.updatedAt) || 0) + 1) };
        const { meta } = await api({ doc, expectedUpdatedAt: d.updatedAt ?? null });
        H.cache.set(id, doc);
        H.list = [meta, ...H.list.filter(m => m.id !== id)];
        toast('목업을 삭제했어요.', 'ok');
      }
    } catch (e) {
      toast(e.message, 'err');
      await loadList();
    } finally {
      H.busy = false; paintHomeList();
    }
  }
  const QUICK_NEW = [
    ['pl', 'pc_light', '파워링크', 'PC · 모바일 제목·설명·확장 소재를 네이버 모양 그대로 확인해요.'],
    ['bs', 'pc_light', '브랜드검색 · PC 라이트형', '홈링크·브랜드소식·베이직·서브 콘텐츠'],
    ['bs', 'pc_premium', '브랜드검색 · PC 프리미엄', '와이드 배너 슬라이드·버튼·탭·섬네일'],
    ['bs', 'pc_video', '브랜드검색 · PC 동영상', '브랜딩 배너·스틸이미지 정지 화면'],
    ['bs', 'mo_light', '브랜드검색 · 모바일 라이트형', '베이직(415px)·리스팅·서브 콘텐츠'],
    ['bs', 'mo_story', '브랜드검색 · 모바일 스토리', '스토리 슬라이드·서브 콘텐츠'],
    ['bs', 'mo_wide', '브랜드검색 · 모바일 와이드', '와이드 이미지·메인 버튼·서브 콘텐츠'],
    ['bs', 'mo_video', '브랜드검색 · 모바일 동영상', '오토플레이/동영상 정지 화면'],
    ['np', 'np_mobile', '신제품검색광고 (모바일)', '이미지 1/3장 전환·동영상 정지 화면'],
  ];
  function drawHome(body) {
    body.innerHTML = `<div class="sec mk-home">
      <header class="mk-home-top"><div><h2>광고 목업</h2><p class="muted">캠페인·그룹·URL 없이 유형만 고르고 네이버 라이브 모양으로 바로 확인해요. 글자 수만 체크해요.</p></div></header>
      <section class="mk-home-new" style="border-top:0;margin-top:0;padding-top:0">
        ${window.WorkTitle.field('mkTitle')}
        <div class="mk-start">${QUICK_NEW.map(([type, tpl, label, desc]) => `<button type="button" class="mk-big" data-new="${type}" data-new-tpl="${tpl}"><span class="mk-type ${type}">${mockType(type)}</span><b>${e2(label)}</b><span>${e2(desc)}</span></button>`).join('')}</div>
      </section>
      <section class="mk-home-saved">
        <div class="mk-home-filter"><h3>저장한 목업</h3><label><input type="search" class="inp" id="mkHomeSearch" placeholder="이름 또는 키워드 검색" value="${e2(H.query || '')}"></label><span class="muted" id="mkHomeCount"></span></div>
        <div class="mk-home-list" id="mkHomeList"></div>
      </section>
    </div>`;
    $('#mkHomeSearch').oninput = e => { H.query = e.target.value; paintHomeList(); };
    $$('[data-new]', body).forEach(b => (b.onclick = async () => {
      if (H.busy) return;
      H.busy = true; $$('[data-new]', body).forEach(btn => (btn.disabled = true));
      try { await createMockup(b.dataset.new, b.dataset.newTpl, $('#mkTitle').value); }
      finally { H.busy = false; $$('[data-new]', body).forEach(btn => (btn.disabled = false)); paintHomeList(); }
    }));
    paintHomeList();
  }
  async function createMockup(type, tpl, title) {
    const name = window.WorkTitle.resolve(title);
    const d = newCampaign(type, name, tpl);
    if (type !== 'pl' && TPL[tpl]) M.device = TPL[tpl].dev;
    if (!await save(true, d)) return;
    await openDoc(d.id, d.groups[0].id);
  }
  async function deleteCurrent() {
    const d = D(), g = G();
    if (!d) return;
    if (d.groups.length > 1 && g) {
      if (!await uiConfirm(`'${d.name} · ${g.name}' 목업을 삭제할까요?`, { ok: '삭제', danger: true })) return;
      const doc = { ...d, groups: d.groups.filter(x => x.id !== g.id), updatedAt: Math.max(Date.now(), (Number(d.updatedAt) || 0) + 1) };
      try { const { meta } = await api({ doc, expectedUpdatedAt: d.updatedAt ?? null }); H.cache.set(d.id, doc); H.list = [meta, ...H.list.filter(m => m.id !== d.id)]; goHome(); }
      catch (err) { toast('삭제하지 못했어요: ' + err.message, 'err'); }
      return;
    }
    if (!await uiConfirm(`'${d.name}' 목업을 삭제할까요?`, { ok: '삭제', danger: true })) return;
    const q = saveQueue.get(d.id);
    if (q) { clearTimeout(q.timer); q.timer = null; await q.pending; saveQueue.delete(d.id); }
    try { await api({ delete: d.id }); H.list = H.list.filter(m => m.id !== d.id); H.cache.delete(d.id); goHome(); }
    catch (err) { toast('삭제하지 못했어요: ' + err.message, 'err'); }
  }
  async function duplicateCurrent() {
    const d = D(), g = G();
    if (!d || !g) return;
    const ng = JSON.parse(JSON.stringify(g));
    ng.id = uid('g');
    (ng.ads || []).forEach(a => { a.id = uid('a'); });
    (ng.ext || []).forEach(x => { x.id = uid('x'); });
    const title = (d.groups.length > 1 ? `${d.name} · ${g.name}` : d.name) + ' 복사본';
    const copyDoc = { id: uid('m'), name: title.slice(0, 60), type: d.type, on: true, custom: true, pinned: false, createdAt: Date.now(), updatedAt: Date.now(), groups: [ng] };
    if (!await save(true, copyDoc)) return;
    await openDoc(copyDoc.id, ng.id);
    toast('목업을 복제했어요.', 'ok');
  }

  // ---------------------------------------------------------------- 스튜디오 (좌 입력 / 우 실시간 네이버 미리보기)
  function draw() {
    const body = $('#mBody'); if (!body) return;
    const d = D(); if (!d) return drawHome(body);
    const g = G(); if (!g) return drawHome(body);
    drawStudio(body, d, g);
  }
  function studioTitle(d, g) { return d.groups.length > 1 ? `${d.name} · ${g.name}` : d.name; }
  function drawStudio(body, d, g) {
    const isPL = d.type === 'pl';
    const nameVal = d.groups.length > 1 ? g.name : d.name;
    body.innerHTML = `<div class="mk-studio-top">
      <button type="button" class="btn sm" id="mkBackList">← 목록</button>
      <span class="mk-type ${d.type} lg">${mockType(d.type)}</span>
      <input class="mk-name" id="mkName" value="${e2(nameVal)}" maxlength="60" aria-label="목업 이름">
      <label class="mk-kw">미리보기 키워드 <input class="hsel" id="mkKw" value="${e2(g.keyword)}" placeholder="예: 운전자보험" maxlength="40"></label>
      <span id="mkBadge">${charBadge(groupIssues(g))}</span>
      <span class="cp-sp"></span>
      <button type="button" class="btn sm" id="mkDup">복제</button>
      <button type="button" class="btn sm mk-home-del" id="mkDel">삭제</button>
    </div>
    <div class="mk-edit mk-studio">
      <div class="mk-form" id="mkEditor"></div>
      <div class="mk-live" id="mkLivePane"></div>
    </div>`;
    $('#mkBackList').onclick = goHome;
    $('#mkDup').onclick = duplicateCurrent;
    $('#mkDel').onclick = deleteCurrent;
    $('#mkName').onchange = e => {
      const v = e.target.value.trim();
      if (!v) { e.target.value = nameVal; return; }
      if (d.groups.length > 1) g.name = v;
      else { d.name = v; d.custom = true; }
      save();
    };
    $('#mkKw').oninput = e => { g.keyword = e.target.value; save(); drawLive(); };
    drawEditor();
    drawLive();
    if (!isPL && g.tpl === 'np_mobile') return;
    if (isPL && g.keyword.trim() && (M.device === 'mo' ? M.showCompMo : M.showComp) && !M.comp[g.keyword.trim()] && !M.compBusy) {
      setTimeout(() => loadComp(g.keyword.trim()), 0);
    }
  }
  function refreshHeadBadge() {
    const g = G(), el = $('#mkBadge');
    if (el && g) el.innerHTML = charBadge(groupIssues(g));
    const issEl = $('#mkLiveIss');
    if (issEl && g) issEl.innerHTML = charIssues(groupIssues(g));
  }
  function drawEditor() {
    const box = $('#mkEditor'), d = D(), g = G();
    if (!box || !d || !g) return;
    if (d.type === 'pl') drawPLEditor(box, g);
    else drawBSEditor(box, g);
  }

  // ---------------------------------------------------------------- 이미지 선택 (공용 드롭존 1종)
  const cnt = (s, max) => { const n = S.len(s); return `<span class="cp-n ${n > max ? 'bad' : 'ok'}">${n}/${max}</span>`; };
  function imgPick(im, key, spec) {
    return `<div class="mk-img"><label class="mk-img-btn" data-file-drop title="이미지 파일을 놓거나 눌러 선택하세요">${im?.src ? `<img src="${safeUrl(im.src)}" alt="">` : '<span>이미지 선택<br>또는 드롭</span>'}<input type="file" accept="image/*" data-img="${e2(key)}" hidden></label>
      <div class="mk-img-i"><span role="status" data-mk-img-status></span>${im ? `<span class="muted">${im.w}×${im.h}px</span>` : ''}${spec ? `<div class="muted">${e2(spec)}</div>` : ''}${im ? `<button type="button" class="btn sm" data-imgdel="${e2(key)}">지우기</button>` : ''}</div></div>`;
  }
  function bindImg(box, set) {
    $$('[data-img]', box).forEach(inp => (inp.onchange = async () => {
      const f = inp.files[0]; inp.value = '';
      if (!f || box.querySelector('[data-mk-image-busy]')) return;
      const slot = inp.closest('.mk-img');
      const status = slot.querySelector('[data-mk-img-status]');
      slot.dataset.mkImageBusy = '1'; inp.disabled = true;
      status.textContent = '이미지 처리 중…';
      try {
        const image = await readImg(f);
        if (inp.isConnected) set(inp.dataset.img, image);
      } catch (e) { if (inp.isConnected) toast(e.message, 'err'); }
      finally { delete slot.dataset.mkImageBusy; status.textContent = ''; inp.disabled = false; }
    }));
    $$('[data-imgdel]', box).forEach(b => (b.onclick = e => { e.preventDefault(); if (!b.closest('[data-mk-image-busy]')) set(b.dataset.imgdel, null); }));
  }

  // ---------------------------------------------------------------- 파워링크 인라인 편집기 (제한 없음 · 글자 수만)
  function drawPLEditor(box, g) {
    const ad = activeAd(g);
    const p = R.profile(g, ad);
    const resp = ad.type === 'resp';
    const titles = Array.isArray(ad.titles) && ad.titles.length ? ad.titles : [''];
    const descs = Array.isArray(ad.descs) && ad.descs.length ? ad.descs : [''];
    ad.titles = titles; ad.descs = descs;
    const exts = g.ext || (g.ext = []);
    const extCard = (x, idx) => {
      const sp = EXT[x.kind];
      if (!sp || !VISUAL_EXT.includes(x.kind)) return '';
      let inner = '';
      if (x.kind === 'addtitle') {
        inner = `<div class="mk-f row"><input class="inp" data-ext-t="${idx}" value="${e2(x.text)}" placeholder="추가제목">${cnt(x.text, sp.max)}<select class="hsel" data-ext-pos="${idx}" aria-label="노출 위치">${Object.entries(R.POS).map(([k, lbl]) => `<option value="${k}" ${(x.position || 'all') === k ? 'selected' : ''}>${lbl}</option>`).join('')}</select></div>`;
      } else if (x.kind === 'adddesc') {
        inner = `<div class="mk-f row"><textarea class="inp" rows="2" data-ext-t="${idx}" placeholder="추가설명">${e2(x.text)}</textarea>${cnt(x.text, sp.max)}</div>`;
      } else if (x.kind === 'promo') {
        const cur = !x.prefix || x.prefix === '없음' ? '선택 안 함' : x.prefix;
        const choices = [...new Set([...S.PL_PROMO_TYPES, cur])];
        inner = `<div class="mk-f row"><select class="hsel" data-ext-pre="${idx}" aria-label="홍보종류">${choices.map(o => `<option value="${e2(o)}" ${o === cur ? 'selected' : ''}>${e2(o)}</option>`).join('')}</select><input class="inp" data-ext-t="${idx}" value="${e2(x.text)}" placeholder="홍보문구">${cnt(x.text, sp.max)}</div>`;
      } else if (x.kind === 'sublink' || x.kind === 'imgsub') {
        const links = x.links || (x.links = []);
        inner = links.map((l, li) => `<div class="mk-li">${x.kind === 'imgsub' ? imgPick(l.img, `x:${idx}:${li}`, '') : ''}<div class="mk-f row"><input class="inp" data-xl="${idx}:${li}" value="${e2(l.name)}" placeholder="링크이름 ${li + 1}">${cnt(l.name, sp.max)}<button type="button" class="btn sm" data-xldel="${idx}:${li}" aria-label="링크 삭제">×</button></div></div>`).join('')
          + `<button type="button" class="btn sm" data-xladd="${idx}">+ 링크 추가</button>`;
      } else if (x.kind === 'plimg') {
        inner = imgPick(x.img, `x:${idx}:main`, '정사각형 권장');
      }
      return `<div class="mk-xrow" data-x="${e2(x.id)}"><div class="mk-xh"><label class="cp-chk"><input type="checkbox" data-xon="${idx}" ${x.on ? 'checked' : ''}> <b>${e2(sp.name)}</b></label><span class="cp-sp"></span><button type="button" class="btn sm" data-xdel="${idx}">삭제</button></div>${inner}</div>`;
    };
    const talkObj = exts.find(x => x.kind === 'talk');
    box.innerHTML = `
      <div class="card">
        <h3>표시 정보</h3>
        <label class="mk-f"><span>사이트 이름</span><input class="inp" id="mkSite" value="${e2(p.site)}" placeholder="예: 네이버보험">${cnt(p.site, 10)}</label>
        <label class="mk-f col"><span>표시 URL</span><input class="inp" id="mkDispUrl" value="${e2(p.pc)}" placeholder="example.com (선택 · 형식 제한 없음)"></label>
        <div class="mk-f col"><span>파비콘</span>${imgPick(ad.favicon, 'fav', '원형 표시 (선택)')}</div>
      </div>
      <div class="card">
        <div class="mk-tools" style="margin-bottom:8px">
          <b style="font-size:14px">소재</b>
          <div class="mk-ad-chips">${g.ads.map((a, i) => `<button type="button" class="btn sm ${a === ad ? 'pri' : ''}" data-pick-ad="${e2(a.id)}">소재 ${i + 1}</button>`).join('')}<button type="button" class="btn sm" id="mkAddAd">+ 추가</button></div>
          <span class="cp-sp"></span>
          <label class="cp-chk"><input type="checkbox" id="mkAdOn" ${ad.on ? 'checked' : ''}> 표시</label>
          <button type="button" class="btn sm" id="mkDupAd">복제</button>
          ${g.ads.length > 1 ? '<button type="button" class="btn sm" id="mkDelAd">삭제</button>' : ''}
        </div>
        <div class="seg" style="margin-bottom:10px">
          <button type="button" data-ad-type="single" class="${!resp ? 'on' : ''}">단일형</button>
          <button type="button" data-ad-type="resp" class="${resp ? 'on' : ''}">반응형</button>
        </div>
        <div class="mk-sub">제목</div>
        ${(resp ? titles : [titles[0]]).map((t, i) => `<div class="mk-f row"><input class="inp" data-ad-t="${i}" value="${e2(t)}" placeholder="${resp ? `제목 ${i + 1}` : '제목'}">${cnt(R.fallback(t), R.title.max)}${resp && titles.length > 1 ? `<button type="button" class="btn sm" data-tdel="${i}" aria-label="제목 삭제">×</button>` : ''}</div>`).join('')}
        ${resp ? '<button type="button" class="btn sm" id="mkAddTitle">+ 제목 추가</button>' : ''}
        <div class="mk-sub" style="margin-top:8px">설명</div>
        ${(resp ? descs : [descs[0]]).map((t, i) => `<div class="mk-f row"><textarea class="inp" rows="2" data-ad-d="${i}" placeholder="${resp ? `설명 ${i + 1}` : '설명'}">${e2(t)}</textarea>${cnt(R.fallback(t), R.desc.max)}${resp && descs.length > 1 ? `<button type="button" class="btn sm" data-ddel="${i}" aria-label="설명 삭제">×</button>` : ''}</div>`).join('')}
        ${resp ? '<button type="button" class="btn sm" id="mkAddDesc">+ 설명 추가</button>' : ''}
      </div>
      <div class="card mk-ext">
        <div class="mk-tools" style="margin-bottom:6px"><b style="font-size:14px">확장 소재</b><span class="muted">미리보기에 바로 반영돼요</span></div>
        <div class="mk-tools" style="margin-bottom:8px">${VISUAL_EXT.map(k => `<button type="button" class="btn sm" data-add-ext="${k}">+ ${e2(EXT[k].name)}</button>`).join('')}</div>
        <div class="mk-action-toggles">${ACTION_EXT.map(k => {
          const hit = exts.find(x => x.kind === k);
          return `<label class="cp-chk"><input type="checkbox" data-act-ext="${k}" ${hit?.on ? 'checked' : ''}> ${e2(EXT[k].action || EXT[k].name)}${k === 'talk' ? '' : ' (모바일)'}</label>`;
        }).join('')}</div>
        ${talkObj?.on ? `<label class="mk-f col" style="margin-top:6px"><span>톡톡 문구</span><input class="inp" id="mkTalkText" value="${e2(talkObj.text || '')}" placeholder="궁금한 점 톡톡으로 물어보세요"></label>` : ''}
        ${exts.map(extCard).join('')}
      </div>`;

    const patchCnt = (el, val, max) => {
      const c = el.parentElement.querySelector('.cp-n');
      if (c) c.outerHTML = cnt(val, max);
    };
    $('#mkSite').oninput = e => {
      const ch = ensureProfile(g);
      ch.site = e.target.value; ad.site = e.target.value;
      patchCnt(e.target, e.target.value, 10);
      save(); drawLive(); refreshHeadBadge();
    };
    $('#mkDispUrl').oninput = e => {
      const ch = ensureProfile(g);
      const val = e.target.value;
      if (!ch.mo || ch.mo === ch.pc) ch.mo = '';
      ch.pc = val; ad.dispUrl = val;
      save(); drawLive();
    };
    $$('[data-pick-ad]', box).forEach(b => (b.onclick = () => { M.adId = b.dataset.pickAd; drawEditor(); drawLive(); }));
    $('#mkAddAd').onclick = () => { const a = newAd(p.site, p.pc); g.ads.push(a); M.adId = a.id; save(); drawEditor(); drawLive(); refreshHeadBadge(); };
    $('#mkDupAd').onclick = () => { const c = JSON.parse(JSON.stringify(ad)); c.id = uid('a'); g.ads.push(c); M.adId = c.id; save(); drawEditor(); drawLive(); refreshHeadBadge(); };
    $('#mkDelAd')?.addEventListener('click', () => { g.ads = g.ads.filter(x => x !== ad); M.adId = g.ads[0]?.id || null; save(); drawEditor(); drawLive(); refreshHeadBadge(); });
    $('#mkAdOn').onchange = e => { ad.on = e.target.checked; save(); drawLive(); refreshHeadBadge(); };
    $$('[data-ad-type]', box).forEach(b => (b.onclick = () => { ad.type = b.dataset.adType; save(); drawEditor(); drawLive(); refreshHeadBadge(); }));
    $$('[data-ad-t]', box).forEach(inp => (inp.oninput = () => {
      ad.titles[+inp.dataset.adT] = inp.value;
      patchCnt(inp, R.fallback(inp.value), R.title.max);
      save(); drawLive(); refreshHeadBadge();
    }));
    $$('[data-ad-d]', box).forEach(inp => (inp.oninput = () => {
      ad.descs[+inp.dataset.adD] = inp.value;
      patchCnt(inp, R.fallback(inp.value), R.desc.max);
      save(); drawLive(); refreshHeadBadge();
    }));
    $('#mkAddTitle')?.addEventListener('click', () => { ad.titles.push(''); save(); drawEditor(); });
    $('#mkAddDesc')?.addEventListener('click', () => { ad.descs.push(''); save(); drawEditor(); });
    $$('[data-tdel]', box).forEach(b => (b.onclick = () => { ad.titles.splice(+b.dataset.tdel, 1); save(); drawEditor(); drawLive(); refreshHeadBadge(); }));
    $$('[data-ddel]', box).forEach(b => (b.onclick = () => { ad.descs.splice(+b.dataset.ddel, 1); save(); drawEditor(); drawLive(); refreshHeadBadge(); }));
    $$('[data-add-ext]', box).forEach(b => (b.onclick = () => { exts.push(newExt(b.dataset.addExt)); save(); drawEditor(); drawLive(); refreshHeadBadge(); }));
    $$('[data-act-ext]', box).forEach(cb => (cb.onchange = () => {
      const k = cb.dataset.actExt;
      let hit = exts.find(x => x.kind === k);
      if (cb.checked) { if (!hit) exts.push(newExt(k)); else hit.on = true; }
      else if (hit) hit.on = false;
      save(); drawEditor(); drawLive(); refreshHeadBadge();
    }));
    $('#mkTalkText')?.addEventListener('input', e => { if (talkObj) { talkObj.text = e.target.value; save(); drawLive(); } });
    $$('[data-xon]', box).forEach(cb => (cb.onchange = () => { exts[+cb.dataset.xon].on = cb.checked; save(); drawLive(); refreshHeadBadge(); }));
    $$('[data-xdel]', box).forEach(b => (b.onclick = () => { exts.splice(+b.dataset.xdel, 1); save(); drawEditor(); drawLive(); refreshHeadBadge(); }));
    $$('[data-ext-t]', box).forEach(inp => (inp.oninput = () => {
      const x = exts[+inp.dataset.extT]; x.text = inp.value;
      patchCnt(inp, inp.value, EXT[x.kind].max);
      save(); drawLive(); refreshHeadBadge();
    }));
    $$('[data-ext-pos]', box).forEach(sel => (sel.onchange = () => { exts[+sel.dataset.extPos].position = sel.value; save(); drawLive(); }));
    $$('[data-ext-pre]', box).forEach(sel => (sel.onchange = () => { exts[+sel.dataset.extPre].prefix = sel.value; save(); drawLive(); }));
    $$('[data-xl]', box).forEach(inp => (inp.oninput = () => {
      const [xi, li] = inp.dataset.xl.split(':').map(Number);
      exts[xi].links[li].name = inp.value;
      patchCnt(inp, inp.value, EXT[exts[xi].kind].max);
      save(); drawLive(); refreshHeadBadge();
    }));
    $$('[data-xladd]', box).forEach(b => (b.onclick = () => { exts[+b.dataset.xladd].links.push({ name: '', url: '', img: null }); save(); drawEditor(); drawLive(); }));
    $$('[data-xldel]', box).forEach(b => (b.onclick = () => { const [xi, li] = b.dataset.xldel.split(':').map(Number); exts[xi].links.splice(li, 1); save(); drawEditor(); drawLive(); refreshHeadBadge(); }));
    bindImg(box, (key, im) => {
      if (key === 'fav') ad.favicon = im;
      else if (key.startsWith('x:')) {
        const [, xi, part] = key.split(':');
        const x = exts[+xi];
        if (!x) return;
        if (part === 'main') x.img = im;
        else if (x.links?.[+part]) x.links[+part].img = im;
      }
      const sy = scrollY;
      save(); drawEditor(); drawLive();
      scrollTo(0, sy);
    });
  }

  // ---------------------------------------------------------------- 브랜드검색 / 신제품검색광고 편집기
  function drawBSEditor(box, g) {
    g.v = bsValues(g.tpl, g.v);
    const tpl = TPL[g.tpl];
    if (g.tpl === 'np_mobile') {
      box.innerHTML = `<div class="card" id="mkBSForm">${formHTML(tpl.fields, g.v, '', g.v)}</div>`;
      bindForm($('#mkBSForm'), g);
      return;
    }
    box.innerHTML = `<div class="card"><div class="mk-tools" style="margin-bottom:8px"><label>템플릿 <select class="hsel" id="mkTpl">${['pc', 'mo'].map(dev => `<optgroup label="${dev === 'pc' ? 'PC' : '모바일'}">${Object.entries(TPL).filter(([k, t]) => k !== 'np_mobile' && t.dev === dev).map(([k, t]) => `<option value="${k}" ${g.tpl === k ? 'selected' : ''}>${e2(t.name)}${t.video ? ' (정지 화면)' : ''}</option>`).join('')}</optgroup>`).join('')}</select></label>
      <span class="muted">템플릿을 바꿔도 입력한 문구·이미지는 남아 있어요</span></div></div>
      <div class="card" id="mkBSForm">${formHTML(tpl.fields, g.v, '', g.v)}</div>`;
    $('#mkTpl').onchange = e => { setBSTemplate(g, e.target.value); M.device = TPL[g.tpl].dev; save(); drawEditor(); drawLive(); refreshHeadBadge(); };
    bindForm($('#mkBSForm'), g);
  }
  const getP = (obj, p) => p.split('.').reduce((o, k) => (o == null ? o : o[k]), obj);
  function setP(obj, p, val) { const ks = p.split('.'); const last = ks.pop(); const o = ks.reduce((x, k) => x[k], obj); o[last] = val; }
  function formHTML(fields, obj, prefix, root, lc) {
    return fields.map((f) => {
      if (!visible(f, root, obj)) return '';
      const p = prefix + (f.key || '');
      if (f.t === 'sec') return `<div class="mk-sec">${e2(f.label)}</div>`;
      const note = f.note ? `<div class="muted mk-note">${e2(f.note)}</div>` : '';
      if (f.t === 'text') { const max = lc?.maxBy?.[lc.count] ?? f.max; return `<label class="mk-f"><span>${e2(f.label)}</span><input class="inp" data-p="${p}" data-max="${max}" value="${e2(obj[f.key] || '')}" maxlength="${max + 40}">${cnt(obj[f.key] || '', max)}</label>${note}`; }
      if (f.t === 'date') return `<label class="mk-f"><span>${e2(f.label)}</span><input class="inp" type="date" data-p="${p}" value="${e2(obj[f.key] || '')}"></label>${note}`;
      if (f.t === 'area') return `<label class="mk-f col"><span>${e2(f.label)}</span><textarea class="inp" rows="3" data-p="${p}">${e2(obj[f.key] || '')}</textarea></label>${note}`;
      if (f.t === 'sel') return `<label class="mk-f"><span>${e2(f.label)}</span><select class="hsel" data-p="${p}" data-re="1">${f.options.map((o) => `<option ${o === obj[f.key] ? 'selected' : ''}>${e2(o)}</option>`).join('')}</select></label>${note}`;
      if (f.t === 'color') return `<label class="mk-f"><span>${e2(f.label)}</span><input type="color" data-p="${p}" value="${e2(obj[f.key] || '#0c43b7')}"><span class="muted">${e2(obj[f.key] || '')}</span></label>${note}`;
      if (f.t === 'img') return `<div class="mk-f"><span>${e2(f.label)}</span>${imgPick(obj[f.key], p, `${f.w}×${f.h}px 비율 권장`)}</div>${note}`;
      if (f.t === 'list') {
        const arr = obj[f.key] || [];
        return `<div class="mk-list"><div class="mk-list-h">${e2(f.label)} <span class="muted">${arr.length}개${f.min === f.max ? ` · 기본 ${f.min}개` : ` · 보통 ${f.min}~${f.max}개`}</span><button type="button" class="btn sm" data-ladd="${p}">+ 추가</button></div>
          ${arr.map((it, i) => `<div class="mk-li"><div class="mk-li-h">${i + 1}${arr.length > 1 ? `<button type="button" class="btn sm" data-ldel="${p}.${i}">×</button>` : ''}</div>${formHTML(f.item, it, `${p}.${i}.`, root, { maxBy: f.maxBy, count: arr.length })}</div>`).join('')}</div>${note}`;
      }
      return '';
    }).join('');
  }
  function findField(fields, path) {
    const ks = path.split('.');
    let fs = fields, f = null;
    for (let i = 0; i < ks.length; i++) { f = fs.find((x) => x.key === ks[i]); if (!f) return null; if (f.t === 'list') { fs = f.item; i++; } }
    return f;
  }
  function bindForm(form, g) {
    const tplKey = g.tpl, tpl = TPL[tplKey];
    $$('[data-p]', form).forEach((inp) => {
      const ev = inp.tagName === 'SELECT' || inp.type === 'color' ? 'onchange' : 'oninput';
      inp[ev] = () => {
        const before = getP(g.v, inp.dataset.p);
        setP(g.v, inp.dataset.p, inp.value);
        save();
        if (inp.dataset.re || (['imgText', 'thirdLink'].includes(inp.dataset.p) && !!before !== !!inp.value)) {
          const sy = scrollY, p = inp.dataset.p, start = inp.selectionStart, end = inp.selectionEnd;
          drawEditor(); drawLive();
          const next = $$('[data-p]', $('#mkBSForm')).find(x => x.dataset.p === p);
          next?.focus({ preventScroll: true });
          if (start != null) next?.setSelectionRange(start, end);
          scrollTo(0, sy); return;
        }
        if (inp.dataset.max) { const c = inp.parentElement.querySelector('.cp-n'); if (c) c.outerHTML = cnt(inp.value, +inp.dataset.max); }
        if (inp.type === 'color') inp.nextElementSibling.textContent = inp.value;
        drawLive(); refreshHeadBadge();
      };
    });
    $$('[data-ladd]', form).forEach((b) => (b.onclick = () => { const f = findField(tpl.fields, b.dataset.ladd); getP(g.v, b.dataset.ladd).push(defaults(f.item)); save(); const sy = scrollY; drawEditor(); drawLive(); refreshHeadBadge(); scrollTo(0, sy); }));
    $$('[data-ldel]', form).forEach((b) => (b.onclick = () => { const ks = b.dataset.ldel.split('.'); const i = +ks.pop(); getP(g.v, ks.join('.')).splice(i, 1); save(); const sy = scrollY; drawEditor(); drawLive(); refreshHeadBadge(); scrollTo(0, sy); }));
    bindImg(form, (p, im) => { if (g.tpl !== tplKey) return; setP(g.v, p, im); save(false, D()?.groups.includes(g) ? D() : null); const sy = scrollY; if (G() === g) { drawEditor(); drawLive(); } scrollTo(0, sy); });
  }

  // ---------------------------------------------------------------- 실시간 네이버 미리보기 패널
  async function loadComp(kw, force) {
    if (!kw) return;
    if (M.comp[kw] && !force) return;
    M.compBusy = true; drawLive();
    try {
      const r = await fetch('/api/copy/competitors?keyword=' + encodeURIComponent(kw));
      const j = r.status === 404 ? { error: '서버가 예전 버전이에요 (서버를 다시 시작해 주세요)' } : await r.json();
      if (j.error) throw new Error(j.error);
      M.comp[kw] = j.ads || [];
    } catch (e) { toast('경쟁 광고를 못 읽었어요: ' + e.message, 'err'); M.comp[kw] = M.comp[kw] || []; }
    M.compBusy = false;
    drawLive();
  }
  const deviceBtns = (dev) => `<div class="seg mk-device" aria-label="미리보기 기기"><button type="button" data-dev="pc" class="${dev === 'pc' ? 'on' : ''}" aria-pressed="${dev === 'pc'}">PC</button><button type="button" data-dev="mo" class="${dev === 'mo' ? 'on' : ''}" aria-pressed="${dev === 'mo'}">모바일</button></div>`;
  const previewClass = (dev, bsGroup) => dev !== 'mo' ? 'nvm'
    : 'nvm mo' + (bsGroup?.tpl === 'mo_light' && bsGroup.v?.mainType !== '리스팅' ? ' bs-basic-frame' : '');
  function drawLive() {
    const pane = $('#mkLivePane'), d = D(), g = G();
    if (!pane || !d || !g) return;
    const kw = (g.keyword || '').trim(), isPL = d.type === 'pl', isNP = d.type === 'np';
    const dev = isPL ? M.device : TPL[g.tpl].dev, mobile = dev === 'mo', cap = plLimit(dev);
    const showComp = !isNP && (isPL ? M.showComp : false);
    const ad = isPL ? activeAd(g) : null;
    const comp = (M.comp[kw] || []).map(compAd), list = showComp ? comp.slice(0, cap - (ad ? 1 : 0)) : [];
    const rankMax = Math.min(list.length + 1, cap), rank = Math.min(M.rank, rankMax);
    let inner;
    if (isPL) {
      const mine = myAd(g, ad, { dev, baseOnly: M.baseOnly });
      if (mine) list.splice(rank - 1, 0, mine);
      inner = searchBar(kw) + plSection(list, kw, dev);
    } else {
      inner = searchBar(kw) + bsBlock(g.tpl, g.v, bsView(g));
    }
    const zoomStyle = !mobile && M.fit ? ' style="zoom:.78"' : '';
    pane.innerHTML = `<div class="mk-tools mk-pvbar">
      ${isPL ? deviceBtns(dev) : `<span class="muted">${e2(TPL[g.tpl].name)}</span>${thumbToggle(g)}`}
      ${!mobile ? `<button type="button" class="btn sm" id="mkFit" aria-pressed="${M.fit}">${M.fit ? '100% 보기' : '화면에 맞추기'}</button>` : ''}
      ${isPL ? `<label class="cp-chk"><input type="checkbox" id="mkShowComp" ${showComp ? 'checked' : ''}> 경쟁 광고</label>` : ''}
      ${isPL && showComp && rankMax > 1 ? `<label>위치 <select class="hsel" id="mkRank">${Array.from({ length: rankMax }, (_, i) => `<option ${i + 1 === rank ? 'selected' : ''}>${i + 1}</option>`).join('')}</select></label>` : ''}
      ${isPL ? `<label class="cp-chk"><input type="checkbox" id="mkBaseOnly" ${M.baseOnly ? 'checked' : ''}> 기본만</label>${mobile ? `<label class="cp-chk"><input type="checkbox" id="mkMoInline" ${M.mobileInline ? 'checked' : ''}> 한 줄 URL</label>` : ''}<label class="cp-chk"><input type="checkbox" id="mkMark" ${M.mark ? 'checked' : ''}> 표시</label><button type="button" class="btn sm" id="mkCombo">다른 조합</button>` : ''}
      ${isPL && kw && showComp ? `<button type="button" class="btn sm" id="mkReComp">경쟁 광고 갱신</button>` : ''}
      <span class="cp-sp"></span>
      <button type="button" class="btn sm pri" id="mkPng">PNG 저장</button>
      <button type="button" class="btn sm" id="mkHtml">HTML 저장</button>
    </div>
    <div id="mkLiveIss">${charIssues(groupIssues(g))}</div>
    <div class="mk-stage"><div class="${previewClass(dev, isPL ? null : g)}" id="mkFrame"${zoomStyle}>${inner}</div></div>
    ${isPL && showComp && M.compBusy ? '<div class="muted mk-pv-note">경쟁 광고를 읽는 중…</div>' : ''}`;
    const name = `목업_${studioTitle(d, g)}_${mobile ? '모바일' : 'PC'}`;
    $('#mkFit')?.addEventListener('click', () => { M.fit = !M.fit; drawLive(); });
    $('#mkPng').onclick = async e => {
      const btn = e.currentTarget; btn.disabled = true;
      const frame = $('#mkFrame');
      const prevZoom = frame.style.zoom;
      frame.style.zoom = '';
      try { await toPng(frame, name); }
      catch (err) { toast('PNG로 저장하지 못했어요: ' + err.message + ' (HTML로 저장할 수 있어요)', 'err'); }
      finally { frame.style.zoom = prevZoom; btn.disabled = false; }
    };
    $('#mkHtml').onclick = async e => {
      const btn = e.currentTarget; btn.disabled = true;
      const frame = $('#mkFrame');
      const prevZoom = frame.style.zoom;
      frame.style.zoom = '';
      try { await toHtml(frame, name); }
      catch (err) { toast('HTML로 저장하지 못했어요: ' + err.message, 'err'); }
      finally { frame.style.zoom = prevZoom; btn.disabled = false; }
    };
    if (isPL) {
      pane.querySelectorAll('[data-dev]').forEach(b => (b.onclick = () => { M.device = b.dataset.dev; drawLive(); }));
      $('#mkShowComp').onchange = e => { M.showComp = e.target.checked; if (M.showComp && kw && !M.comp[kw] && !M.compBusy) loadComp(kw); else drawLive(); };
      $('#mkRank') && ($('#mkRank').onchange = e => { M.rank = +e.target.value; drawLive(); });
      $('#mkBaseOnly').onchange = e => { M.baseOnly = e.target.checked; drawLive(); };
      $('#mkMoInline') && ($('#mkMoInline').onchange = e => { M.mobileInline = e.target.checked; drawLive(); });
      $('#mkMark').onchange = e => { M.mark = e.target.checked; drawLive(); };
      $('#mkCombo').onclick = () => { M.combo++; drawLive(); };
      $('#mkReComp')?.addEventListener('click', () => loadComp(kw, true));
    } else {
      bindBSNav(pane, g, drawLive);
    }
  }

  // ---------------------------------------------------------------- 카피 생성기 → 목업
  function miniPreview(fmt, f, brand = {}, kw = '') {
    const site = brand.site || brand.name || '';
    const base = { site, url: brand.url || '', titles: [site ? `${site} ${kw}`.trim() : '(기본 제목)'], desc: '(기본 설명)', promo: null, sublinks: [], isubs: null, image: null };
    const pc = (inner) => `<div class="nvm mini">${inner}</div>`;
    const mo = (inner) => `<div class="nvm mini mo">${inner}</div>`;
    switch (fmt) {
      case 'pl_ad': return pc(plItem({ ...base, titles: [f.title], desc: f.desc }, kw, 'pc'));
      case 'pl_addtitle': return pc(plItem({ ...base, titles: [...base.titles, f.text] }, kw, 'pc'));
      case 'pl_promo': return pc(plItem({ ...base, promo: { prefix: f.prefix && f.prefix !== '없음' ? f.prefix : '', text: f.text } }, kw, 'pc'));
      case 'pl_sublink': return pc(plItem({ ...base, sublinks: [f.text, '서브링크', '서브링크'] }, kw, 'pc'));
      case 'bs_pc_basic': return `<div class="nvm mini" style="width:720px;zoom:.72">${bsBlock('pc_light', { ...defaults(TPL.pc_light.fields), brandName: brand.name, title: f.title, desc1: f.desc1, desc2: f.desc2 })}</div>`;
      case 'bs_mo_basic': return mo(bsBlock('mo_light', { ...defaults(TPL.mo_light.fields), brandName: brand.name, sub: f.sub, main: f.main, desc1: f.desc1, desc2: f.desc2 }));
      case 'bs_mo_listing': return mo(bsBlock('mo_light', { ...defaults(TPL.mo_light.fields), brandName: brand.name, mainType: '리스팅', ltitle: f.title, ldesc1: f.desc1, ldesc2: f.desc2 }));
      case 'bs_pc_premium': return `<div class="nvm mini" style="width:720px;zoom:.72">${bsBlock('pc_premium', { ...defaults(TPL.pc_premium.fields), brandName: brand.name, slides: [{ title1: f.title, desc1: f.desc, button: f.button }] })}</div>`;
      case 'bs_mo_story': return mo(bsBlock('mo_story', { ...defaults(TPL.mo_story.fields), brandName: brand.name, slides: [{ title1: f.title, desc1: f.desc, button: f.button }] }));
      case 'bs_2gu': return `<div class="nvm mini" style="width:720px;zoom:.72"><div class="bs">${pcSub({ subType: '2구 섬네일', subTitle: '', sub2: [{ sub: f.sub, title: f.title, desc1: f.desc1, desc2: f.desc2 }, {}] })}</div></div>`;
      case 'bs_news': return `<div class="nvm mini" style="width:720px;zoom:.72"><div class="bs">${bsHome({ brandName: brand.name, newsPrefix: f.prefix, newsText: f.pc }, 'pc')}</div></div>` + mo(`<div class="bs">${bsHome({ brandName: brand.name, newsPrefix: f.prefix, newsText: f.mo }, 'mo')}</div>`);
      case 'bs_slogan': return `<div class="nvm mini" style="width:720px;zoom:.72"><div class="bs">${bsHome({ brandName: brand.name, slogan: f.pc }, 'pc')}</div></div>` + mo(`<div class="bs">${bsHome({ brandName: brand.name, slogan: f.mo }, 'mo')}</div>`);
      case 'bs_sublink': return `<div class="nvm mini"><div class="bs-sl" style="margin:0"><span>${e2(f.text)}</span></div></div>`;
      case 'bs_label': return mo(`<div class="bs"><div class="mo-3"><div>${thumb(null, '', '240×240')}<div class="tx">${e2(f.text)}</div></div><div></div><div></div></div></div>`);
      default: return '';
    }
  }
  const BS_MAP = { bs_pc_basic: 'pc_light', bs_sublink: 'pc_light', bs_2gu: 'pc_light', bs_mo_basic: 'mo_light', bs_mo_listing: 'mo_light', bs_label: 'mo_light', bs_pc_premium: 'pc_premium', bs_mo_story: 'mo_story' };
  async function addFromCopy(items, brand = {}, kw = '') {
    if (!items.length) return { ok: false, msg: '넣을 카피가 없어요' };
    const type = S.FORMATS[items[0].format].ch;
    if (items.some((x) => S.FORMATS[x.format].ch !== type)) return { ok: false, msg: '파워링크와 브랜드검색 카피는 따로 넣어주세요' };
    await restoreList();
    const want0 = type === 'bs' ? BS_MAP[items[0].format] || 'pc_light' : undefined;
    let d = D() && D().type === type ? D() : null;
    if (!d) { d = newCampaign(type, kw || window.WorkTitle.dateTitle(), want0); d.groups[0].keyword = kw; H.cur = d; }
    let g = d.groups.find((x) => x.id === M.group) || d.groups[0];
    if (!g) { g = newGroup(type, kw || 'AI 카피', want0); d.groups.push(g); }
    if (!g.keyword && kw) g.keyword = kw;
    let n = 0;
    if (type === 'pl') {
      const site = brand.site || brand.name || '';
      const links = [];
      for (const it of items) {
        if (it.format === 'pl_ad') { const a = newAd(g.ads?.[0]?.site || site, g.ads?.[0]?.dispUrl || brand.url || ''); a.titles = [it.f.title]; a.descs = [it.f.desc]; g.ads.push(a); n++; }
        if (it.format === 'pl_addtitle' || it.format === 'pl_promo') { const kind = it.format === 'pl_promo' ? 'promo' : 'addtitle'; const x = newExt(kind); x.text = it.f.text; if (kind === 'promo') x.prefix = it.f.prefix || '선택 안 함'; g.ext.push(x); n++; }
        if (it.format === 'pl_sublink') links.push(it.f.text);
      }
      if (links.length) { const x = newExt('sublink'); x.links = links.map((name) => ({ name, url: '', img: null })); g.ext.push(x); n += links.length; }
      if (!g.ads.length) g.ads.push(newAd(site));
      M.adId = g.ads[g.ads.length - 1]?.id || null;
    } else {
      const want = BS_MAP[items[0].format];
      if (want && g.tpl !== want) setBSTemplate(g, want);
      const v = g.v = bsValues(g.tpl, g.v);
      if (!v.brandName && brand.name) v.brandName = String(brand.name).slice(0, 7);
      const done = new Set();
      for (const it of items) {
        const f = it.f, key = it.format;
        const once = (fn) => { if (!done.has(key)) { done.add(key); fn(); n++; } };
        if (key === 'bs_pc_basic' && g.tpl === 'pc_light') once(() => Object.assign(v, { title: f.title, desc1: f.desc1, desc2: f.desc2 }));
        if (key === 'bs_mo_basic' && g.tpl === 'mo_light') once(() => Object.assign(v, { mainType: '베이직', sub: f.sub, main: f.main, desc1: f.desc1, desc2: f.desc2 }));
        if (key === 'bs_mo_listing' && g.tpl === 'mo_light') once(() => Object.assign(v, { mainType: '리스팅', ltitle: f.title, ldesc1: f.desc1, ldesc2: f.desc2 }));
        if ((key === 'bs_pc_premium' && g.tpl === 'pc_premium') || (key === 'bs_mo_story' && g.tpl === 'mo_story')) { const s = v.slides.find((x) => !x.title1) || (v.slides.push(defaults(TPL[g.tpl].fields.find((x) => x.key === 'slides').item)), v.slides[v.slides.length - 1]); Object.assign(s, { title1: f.title, desc1: f.desc, button: f.button }); n++; }
        if (key === 'bs_2gu' && g.tpl === 'pc_light') { v.subType = '2구 섬네일'; v.sub2 = v.sub2?.length ? v.sub2 : defaults(TPL.pc_light.fields).sub2; const s = v.sub2.find((x) => !x.title) || (v.sub2.push(defaults(TPL.pc_light.fields.find(x => x.key === 'sub2').item)), v.sub2[v.sub2.length - 1]); Object.assign(s, { sub: f.sub, title: f.title, desc1: f.desc1, desc2: f.desc2 }); n++; }
        if (key === 'bs_sublink' && g.tpl === 'pc_light') { const s = v.sublinks.find((x) => !x.text); if (s) s.text = f.text; else v.sublinks.push({ text: f.text }); n++; }
        if (key === 'bs_label' && g.tpl === 'mo_light') { const s = (v.thumbs3 || []).find((x) => !x.text); if (s) s.text = f.text; else (v.thumbs3 ||= []).push({ img: null, text: f.text }); n++; }
        if (key === 'bs_news') once(() => Object.assign(v, { newsPrefix: f.prefix, newsText: TPL[g.tpl].dev === 'pc' ? f.pc : f.mo }));
        if (key === 'bs_slogan') once(() => (v.slogan = TPL[g.tpl].dev === 'pc' ? f.pc : f.mo));
      }
      M.device = TPL[g.tpl].dev;
    }
    M.group = g.id;
    save(true, d);
    draw();
    return { ok: n > 0, msg: n ? `광고 목업 › ${d.name}에 ${n}개 넣었어요. 왼쪽 메뉴 '광고 목업'에서 바로 볼 수 있어요.` : '넣을 항목이 없었어요' };
  }

  // ---------------------------------------------------------------- 보이기 · 숨기기
  window.__RESET_mock = () => {
    if (!H.cur) return '초기화했어요';
    const name = H.cur.name;
    H.cur = null; M.group = null; M.adId = null; localStorage.removeItem('mockCur');
    draw(); scrollTo(0, 0);
    return `'${name}' 목업을 닫았어요. 저장한 목업 목록에서 다시 열 수 있어요.`;
  };
  function showMock(on) {
    if (on) { $('#aiView')?.classList.add('hidden'); window.__hideDup?.(); window.__hideBulk?.(); window.__hideCopy?.(); }
    $('#mockView').classList.toggle('hidden', !on);
    if (on) {
      $('#main').classList.add('hidden'); $('#banners').classList.add('hidden'); $('#tabs').classList.add('hidden');
      history.replaceState(null, '', location.pathname + location.search + '#mock');
      void restoreList();
      draw();
    }
  }
  window.showMock = showMock;
  window.__hideMock = () => {
    if ($('#mockView').classList.contains('hidden')) return;
    $('#mockView').classList.add('hidden');
    $('#main').classList.remove('hidden'); $('#banners').classList.remove('hidden');
    try { $('#tabs').classList.toggle('hidden', !STATE); } catch {}
    if (location.hash === '#mock') history.replaceState(null, '', location.pathname + location.search);
  };
  const watch = new MutationObserver(() => { if (!$('#mockView').classList.contains('hidden') && ['aiView', 'dupView', 'bulkView', 'copyView', 'main'].some((id) => { const el = document.getElementById(id); return el && !el.classList.contains('hidden'); })) $('#mockView').classList.add('hidden'); });
  window.__MOCK = { addFromCopy, miniPreview, TPL, EXT, checkBS, checkAd, plItem, bsBlock, MOCK_CSS };

  mount();
  ['aiView', 'dupView', 'bulkView', 'copyView', 'main'].forEach((id) => { const el = document.getElementById(id); if (el) watch.observe(el, { attributes: true, attributeFilter: ['class'] }); });
  draw();
})();

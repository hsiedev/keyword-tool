// 키워드 키: 화면·서버·테스트가 같은 규칙으로 "같은 키워드"를 판단해요. (2026-12-11 재설계 Phase 0)
// - K0 표시 원문: 앞뒤 공백 제거 + 유니코드 NFC (맥에서 만든 파일처럼 자모를 풀어 쓴 한글도 같은 글자로)
// - compact: K0에서 모든 공백·보이지 않는 문자 제거 (대소문자는 그대로) → 네이버 API에 보낼 때
// - K1 등록 키: compact + 영문 대소문자 무시. 원장·스냅샷·등록·추적·입찰 매칭은 모두 이 키를 써요
// - K1U: K1과 같은 규칙인데 대문자로 표기. 예전부터 대문자로 저장된 순위 추적·소재 연결·키워드 도구 응답과 맞출 때만
// - K2 비교 키: K1 + 설정의 무시 기호 제거 + 동의어 치환. '확인 필요' 판단에만 쓰고, 같은 키워드로 확정하는 데는 쓰지 않아요
// 브라우저에서는 window.KwKey, Node에서는 require/import로 써요.
(function () {
  'use strict';
  const INVISIBLE = /[\u00ad\u200b-\u200d\u2060]/g; // 소프트 하이픈·폭 없는 공백 (BOM은 \s에 포함)
  const DEFAULT_IGNORE = "-_.,·/()[]{}'\"!?~:;+|#*";
  const str = (v) => (v == null ? '' : String(v));
  const nfc = (s) => { try { return s.normalize('NFC'); } catch { return s; } };
  const base = (v) => nfc(str(v)).replace(INVISIBLE, '');
  const k0 = (v) => base(v).trim();
  const compact = (v) => base(v).replace(/\s+/g, '');
  const k1 = (v) => compact(v).toLowerCase();
  const k1u = (v) => compact(v).toUpperCase();
  const same = (a, b) => { const x = k1(a); return x !== '' && x === k1(b); };

  // 설정 › 규칙·알고리즘 › 중복 검사의 무시 기호·대소문자·동의어로 K2 함수를 만들어요.
  function makeK2(opt) {
    const o = opt || {};
    const lower = o.ignoreCase !== false;
    const chars = str(o.ignoreChars ?? DEFAULT_IGNORE).replace(/[\\\]\[^-]/g, '\\$&');
    const re = new RegExp('[\\s' + chars + ']+', 'g');
    const syn = [];
    for (const line of str(o.synonyms).split(/\r?\n/)) {
      const parts = line.split('=').map((x) => compact(x)).filter(Boolean);
      if (parts.length < 2) continue;
      const to = lower ? parts[0].toLowerCase() : parts[0];
      for (const f of parts.slice(1)) syn.push([lower ? f.toLowerCase() : f, to]);
    }
    syn.sort((a, b) => b[0].length - a[0].length);
    return (v) => {
      let x = base(v);
      if (lower) x = x.toLowerCase();
      x = x.replace(re, '');
      for (const [f, to] of syn) if (x.includes(f)) x = x.split(f).join(to);
      return x;
    };
  }

  const api = { k0, compact, k1, k1u, same, makeK2, DEFAULT_IGNORE };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.KwKey = api;
})();

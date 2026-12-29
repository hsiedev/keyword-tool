// 공용 DOM 안전 유틸 (브라우저: window.Dom, Node: module.exports)
// - esc: HTML 본문·속성용 이스케이프 (& < > " ')
// - safeHref: 외부·내부 링크 href 전용. http/https 또는 안전한 상대 경로(/...)만 허용하고 javascript:/data:/vbscript:/file: 등은 빈 문자열 반환
// - safeImgUrl: 이미지 src · CSS url() 전용. data:image/ · http(s) · blob: · 같은 사이트 상대 경로(/...)만 허용
(function () {
  'use strict';
  const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC_MAP[c]);
  const hasBadCtrl = (s) => /[\u0000-\u001f\u007f]/.test(s);
  function safeHref(u) {
    const s = String(u ?? '').trim();
    if (!s || hasBadCtrl(s)) return '';
    if (/^\/(?!\/)/.test(s)) return s;
    try {
      const p = new URL(s);
      if (p.protocol === 'https:' || p.protocol === 'http:') return s;
    } catch {}
    return '';
  }
  function safeImgUrl(u) {
    const s = String(u ?? '').trim();
    if (!s || hasBadCtrl(s)) return '';
    if (!/^(data:image\/|https?:\/\/|\/(?!\/)|blob:)/i.test(s)) return '';
    return s.replace(/["'<>\\()\s]/g, (c) => encodeURIComponent(c));
  }
  const api = { esc, safeHref, safeImgUrl };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.Dom = api;
})();

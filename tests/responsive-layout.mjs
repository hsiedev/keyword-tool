// Guard the layout wiring. Actual narrow/wide dimensions are also checked in Chromium.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=name=>readFileSync(new URL('../public/'+name,import.meta.url),'utf8');
const css=read('app.css'), review=read('search-review.js'), pl=read('pl.js'), index=read('index.html');
assert.match(css, /#termsView\{[^}]*container:terms \/ inline-size/);
assert.match(css, /@container terms \(max-width:800px\)/);
assert.match(css, /#termsView \.st-table[^{}]*\{display:block;width:100%;min-width:0\}/);
assert.match(review, /stPagePick'\)\.onchange=\$\('stCompactPick'\)\.onchange/);
assert.match(review, /class="l st-reason"/);
assert.match(index, /class="analysis-links"[\s\S]+class="analysis-actions"/);
assert.match(pl, /ctx\.after\(el\)/);
assert.match(css, /\.top>\.pl-top:not\(\.hidden\)\{order:3;flex:1 0 100%\}/);
assert.match(css, /\.app-side\{overflow-y:auto;overscroll-behavior:contain/);
console.log('반응형 구조: 검색어 표/카드 선택 공유, 분석 동작 분리, 파워링크 내역 줄, 모바일 사이드바 통과');

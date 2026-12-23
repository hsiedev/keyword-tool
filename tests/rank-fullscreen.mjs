import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../public/rank-track-view.js', import.meta.url), 'utf8');
function setup(nativeAllowed) {
  const bus = new EventTarget(), root = new EventTarget(), selectors = new Map();
  const state = { mounts: 0, exits: 0, requests: 0, modal: false };
  const el = () => {
    const classes = new Set();
    return { classList: { add: k => classes.add(k), remove: k => classes.delete(k), contains: k => classes.has(k), toggle(k,v) { if(v) classes.add(k); else classes.delete(k); } },
      querySelector: s => selectors.get(s), querySelectorAll: () => [], appendChild() {}, setAttribute() {}, addEventListener() {}, focus() {} };
  };
  for (const s of ['#main','#banners','#tabs','#pltFullscreen','#pltAvg','#pltRoot','#plFindQ','#plFindN','#plFindScope']) selectors.set(s, el());
  selectors.get('#main').after = v => { v.classList.add('hidden'); selectors.set('#rankTrackView',v); };
  const page = { async requestFullscreen() {
    state.requests++;
    if (!nativeAllowed) throw new Error('blocked');
    root.fullscreenElement = page; root.dispatchEvent(new Event('fullscreenchange'));
  } };
  Object.assign(root, { body: el(), documentElement: page, fullscreenEnabled: true, fullscreenElement: null,
    createElement: el, querySelector: s => selectors.get(s), getElementById: id => selectors.get('#'+id),
    querySelectorAll: () => state.modal ? [{ getClientRects: () => [1] }] : [], async exitFullscreen() {
      state.exits++; this.fullscreenElement = null; this.dispatchEvent(new Event('fullscreenchange'));
    } });
  const win = { dispatchEvent: e => bus.dispatchEvent(e), __PLT: { mount: () => state.mounts++ } };
  runInNewContext(source, {window:win, document:root, Event, addEventListener:(...args)=>bus.addEventListener(...args),
    history:{replaceState(){}}, location:{hash:'#plt',pathname:'/',search:''}, STATE:null, MutationObserver:class{disconnect(){}}, toast(){} });
  win.RankTrackView.show();
  const button = selectors.get('#pltFullscreen');
  const expanded = () => root.body.classList.contains('rank-track-full');
  const esc = () => bus.dispatchEvent(Object.assign(new Event('keydown',{cancelable:true}),{key:'Escape'}));
  return { state, root, win, button, expanded, esc };
}

const native = setup(true);
await native.button.onclick();
assert(native.expanded()); assert.equal(native.root.fullscreenElement,native.root.documentElement);
await native.button.onclick();
assert(!native.expanded()); assert.equal(native.state.exits,1);
await native.button.onclick();
await native.root.exitFullscreen(); // 브라우저에서 자체적으로 종료한 경우
assert(!native.expanded()); assert.equal(native.button.textContent,'전체 화면');
await native.button.onclick();
native.win.RankTrackView.hide();
assert(!native.expanded()); assert.equal(native.root.fullscreenElement,null); assert.equal(native.state.mounts,1);

const fallback = setup(false);
await fallback.button.onclick();
assert(fallback.expanded()); assert.equal(fallback.root.fullscreenElement,null);
fallback.state.modal = true; fallback.esc(); assert(fallback.expanded());
fallback.state.modal = false; fallback.esc(); assert(!fallback.expanded());
assert.equal(fallback.state.mounts,1); assert.equal(fallback.state.exits,0);
console.log('순위 추적: 브라우저 전체 화면, 지원하지 않을 때 앱 전체 화면, 버튼·Esc·다른 메뉴로 복귀 통과');

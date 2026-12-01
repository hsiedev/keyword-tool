import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const listeners = {};
const node = (isText=false) => {
  const classes = new Set();
  return { tabIndex:0, isConnected:true, children:[], classList:{add(k){classes.add(k)},remove(k){classes.delete(k)},contains:k=>classes.has(k)},
    set className(v){for(const c of v.split(' '))classes.add(c)}, setAttribute(){}, style:{}, offsetWidth:160, offsetHeight:38,
    getClientRects:()=>[{}], getBoundingClientRect:()=>({left:32,bottom:82}), closest:s=>s.startsWith('textarea')?(isText?{}:null):null,
    replaceChildren(...xs){this.children=xs;this.firstElementChild=xs[0]}, focus(){doc.activeElement=this}, contains(el){return this.children.includes(el)} };
};
const doc = {body:{append(x){this.menu=x}},createElement:()=>node(),addEventListener:(type,fn)=>{listeners[type]=fn},querySelectorAll:()=>[]};
const box = {document:doc, addEventListener(){}, innerWidth:280, innerHeight:240}; box.window=box;
vm.runInNewContext(readFileSync(new URL('../public/context-actions.js',import.meta.url),'utf8'),box);
const menu=doc.body.menu;
const item=node();
const e=(target,extra={})=>({target,clientX:275,clientY:239,defaultPrevented:false,preventDefault(){this.defaultPrevented=true},...extra});
let calls=0;
const action=[{label:'이 항목 삭제',run:()=>{calls++}}];
assert.equal(box.ContextActions.open(e(node(true)),item,action),false);
assert.equal(box.ContextActions.open(e(item,{defaultPrevented:true}),item,action),false);
assert.equal(box.ContextActions.open(e(item),item,action),true);
assert.equal(menu.firstElementChild.textContent,'이 항목 삭제');
assert.equal(menu.style.left,'114px');assert.equal(menu.style.top,'196px');
assert.equal(calls,0);
listeners.keydown(e(menu.firstElementChild,{key:'Escape'}));
assert.equal(menu.classList.contains('hidden'),true);assert.equal(doc.activeElement,item);assert.equal(calls,0);
box.ContextActions.open(e(item),item,action);menu.firstElementChild.onclick();await new Promise(queueMicrotask);
assert.equal(calls,1);assert.equal(menu.classList.contains('hidden'),true);
item.isConnected=false;assert.equal(box.ContextActions.open(e(item),item,action),false);
console.log('우클릭 메뉴: 입력란/기존 메뉴 보존, 화면 안 배치, Esc, 명시적 선택만 실행 통과');

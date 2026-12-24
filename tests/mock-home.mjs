import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {createStore,mockMeta} from '../copy-core.mjs';

test('mock overview hydrates old campaigns read-only and never returns ad bodies or images',async()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'mock-home-'));
  const store=createStore(tmp,mockMeta,mockMeta), req=(query='',post)=>store.handle({method:post?'POST':'GET'},new URL('http://localhost/api/ad-mock'+query),async()=>post);
  try {
    const group={id:'gOld',name:'기존 그룹',keyword:'키워드',on:true,ads:[{title:'private ad'}],v:{mainImg:{src:'data:image/png;base64,private-image'}}};
    const legacy={id:'mOld',type:'bs',name:'기존 캠페인',groups:[group]};
    const json=JSON.stringify(legacy), index=JSON.stringify({list:[{id:'mOld',type:'bs',groups:1}]});
    fs.writeFileSync(path.join(tmp,'mOld.json'),json);fs.writeFileSync(path.join(tmp,'index.json'),index);
    const [status,list]=await req('?overview=1');assert.equal(status,200);
    assert.deepEqual(list.list[0].groupRows,[{id:'gOld',name:'기존 그룹',keyword:'키워드',on:true}]);
    assert.doesNotMatch(JSON.stringify(list.list),/private ad|private-image/);
    assert.equal(fs.readFileSync(path.join(tmp,'mOld.json'),'utf8'),json);assert.equal(fs.readFileSync(path.join(tmp,'index.json'),'utf8'),index);
    const np={id:'mNp',type:'np',name:'신제품 테스트',groups:[{...group,id:'gNp',tpl:'np_mobile'}]};
    assert.equal((await req('',{doc:np}))[1].meta.type,'np');
    assert.equal((await req('?id=mNp'))[1].doc.groups[0].tpl,'np_mobile');
    assert.equal((await req('?overview=1'))[1].list.find(c=>c.id==='mNp').groupRows[0].id,'gNp');
    const saved=(await req('?id=mNp'))[1].doc;
    assert.equal((await req('',{doc:{...np,groups:[]},expectedUpdatedAt:-1}))[0],409);
    assert.equal((await req('?id=mNp'))[1].doc.groups.length,1);
    assert.equal((await req('',{doc:{...np,groups:[]},expectedUpdatedAt:saved.updatedAt}))[1].meta.groups,0);
    const [_,after]=await req('?overview=1');assert.deepEqual(after.list.find(c=>c.id==='mNp').groupRows,[]);
    assert.equal((await req('?id=mOld'))[1].doc.groups[0].id,'gOld');
  } finally {fs.rmSync(tmp,{recursive:true,force:true});}
});

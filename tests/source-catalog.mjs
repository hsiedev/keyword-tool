import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSourceCatalog } from '../source-catalog.mjs';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'source-catalog-'));
try {
  const file=path.join(dir,'sources.json'), store=createSourceCatalog(file);
  assert.deepEqual(store.read(),[]);
  const one={id:'legacy',name:'이전 목록',keywords:['카드발급'],addedAt:7};
  assert.deepEqual(store.apply('append',one).source,one);
  const original=fs.readFileSync(file,'utf8');
  assert.throws(()=>store.apply('delete',{id:'legacy',expectedName:'오래된 이름'}),{status:409});
  assert.equal(fs.readFileSync(file,'utf8'),original);
  fs.writeFileSync(file,'broken');
  assert.throws(()=>store.apply('append',{...one,id:'new'}),{status:503});
  assert.equal(fs.readFileSync(file,'utf8'),'broken');
} finally { fs.rmSync(dir,{recursive:true,force:true}); }
console.log('기존 목록: 새 항목·기존 ID 보존, 충돌·손상 파일 유지');

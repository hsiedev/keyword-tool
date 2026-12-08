import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import drop from '../public/file-drop.js';

const file = (name,type='') => ({name,type});
const transfer = (...files) => ({types:['Files'],files,items:[],dropEffect:'none'});
function mock(){
  const handlers={}, warnings=[];
  const doc={addEventListener:(name,fn)=>handlers[name]=fn};
  const make=(multiple=false,accept='.txt')=>{
    const classes=new Set(), sent=[];
    const z={inputs:[],closest:()=>z,contains:n=>n===z||n?.zone===z,querySelectorAll:()=>z.inputs,
      classList:{remove:(...xs)=>xs.forEach(x=>classes.delete(x)),toggle:(name,on)=>on?classes.add(name):classes.delete(name)}};
    const i={zone:z,multiple,accept,disabled:false,files:[],matches:()=>i.disabled,closest:()=>z,dispatchEvent:e=>sent.push(e.type)};
    z.inputs.push(i);
    return {z,i,classes,sent};
  };
  drop.attach(doc,msg=>warnings.push(msg));
  const fire=(type,target,data,extras={})=>{
    const e={type,target,dataTransfer:data,cancelled:false,preventDefault(){this.cancelled=true;},...extras};
    handlers[type](e);return e;
  };
  return {make,fire,warnings};
}

test('드롭 형식은 확장자(대소문자 무시) 또는 MIME을 사용하고 폴더·여러 파일을 구분',()=>{
  assert.equal(drop.accepts(file('대상.TXT'),' .txt, .xlsx '),true);
  assert.equal(drop.accepts(file('소재.png','image/png'),'image/*'),true);
  assert.equal(drop.accepts(file('소재.png','text/plain'),'image/*'),false);
  assert.equal(drop.accepts(file('킵','text/tab-separated-values; charset=utf-8'),'text/plain,text/tab-separated-values'),true);
  assert.equal(drop.accepts(file('대상.txt.exe'),'.txt'),false);
  const d=transfer(file('folder.txt'));d.items=[{kind:'file',webkitGetAsEntry:()=>({isDirectory:true})}];
  assert.match(drop.dropError(d,{accept:'.txt',matches:()=>false}),/폴더/);
});

test('한 번의 드롭만 기존 input과 change를 발생시키고 그 영역에만 파일을 넘김',()=>{
  const {fire,make,warnings}=mock(), pc=make(true), mo=make(true), dt=transfer(file('pc.txt'),file('pc2.TXT'));
  pc.z.inputs.push(mo.i); // 중첩 영역의 입력은 다른 대상이다.
  assert.equal(fire('dragover',pc.z,dt).cancelled,true);
  assert.equal(dt.dropEffect,'copy'); assert.ok(pc.classes.has('fd-over'));
  fire('drop',pc.z,dt);
  assert.deepEqual(pc.i.files,dt.files); assert.deepEqual(pc.sent,['input','change']);
  assert.equal(mo.i.files.length,0);assert.equal(mo.sent.length,0);
  assert.equal(pc.classes.size,0);assert.equal(warnings.length,0);
});

test('파일 제한·비활성·잘못된 형식은 조용히 기존 선택을 바꾸지 않으며 오류를 표시',()=>{
  const {fire,make,warnings}=mock(), a=make(false), old=[file('보존.txt')];a.i.files=old;
  fire('drop',a.z,transfer(file('신규.txt'),file('또다른.txt')));
  fire('drop',a.z,transfer(file('틀림.xlsx')));
  a.i.disabled=true;const d=transfer(file('신규.txt'));
  fire('dragover',a.z,d);assert.equal(d.dropEffect,'none');assert.ok(a.classes.has('fd-block'));
  fire('drop',a.z,d);
  assert.equal(a.i.files,old);assert.equal(a.sent.length,0);
  assert.deepEqual(warnings.map(w=>w.includes('하나')?'single':w.includes('형식')?'format':'disabled'),['single','format','disabled']);
});

test('행·열 순서의 텍스트 드래그는 손대지 않고, 파일이 칸 밖에 떨어져도 페이지 이동하지 않음',()=>{
  const {fire,make,warnings}=mock(), a=make(), b=make(), outside={}, d=transfer(file('검증.txt'));
  fire('dragenter',a.z,d);assert.ok(a.classes.has('fd-over'));
  fire('dragover',b.z,d);assert.ok(!a.classes.has('fd-over')&&b.classes.has('fd-over'));
  assert.equal(fire('drop',outside,d).cancelled,true);assert.equal(b.classes.size,0);
  const text={types:['text/plain'],files:[]};
  assert.equal(fire('dragover',a.z,text).cancelled,false);assert.equal(fire('drop',a.z,text).cancelled,false);
  assert.equal(a.sent.length+b.sent.length+warnings.length,0);
});

test('앱은 공통 드롭을 한 번만 불러오며 파일 입력을 다루는 화면은 전용 영역을 표시',()=>{
  const code=f=>fs.readFileSync(new URL('../public/'+f,import.meta.url),'utf8');
  const html=code('index.html'); assert.equal((html.match(/src="file-drop\.js"/g)||[]).length,1);
  const surfaces={ 'admock.js':1,'ai.js':1,'bid.js':2,'bulk.js':1,'dedup.js':1,'google.js':2,'local-backup.js':1,'pl-creative-ui.js':1,'pl-track.js':1,'pl.js':3,'search-review.js':1,'settings.js':1,'track-average.js':2 };
  for(const [f,n] of Object.entries(surfaces)){
    const s=code(f), pickers=s.match(/type\s*[:=]\s*['"]file['"]/g)||[];
    assert.equal(pickers.length,n,f+' pickers');
    assert.equal((s.match(/\bdata-file-drop\b/g)||[]).length,n,f+' drop zones');
    assert.doesNotMatch(s,/dataTransfer\.files/,f+' must not also process files outside the shared listener');
  }
});

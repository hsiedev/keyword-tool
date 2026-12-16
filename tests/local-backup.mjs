import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { createLocalBackup, BACKUP_ROUTE, MAX_BACKUP_BYTES } from '../local-backup.mjs';
import { normalizeSettings } from '../settings-defaults.mjs';

const root = fs.mkdtempSync(fileURLToPath(new URL('./.local-backup-fixture-',import.meta.url)));
const j = JSON.stringify;
const write = (file,v) => fs.writeFileSync(file,j(v));
const read = file => JSON.parse(fs.readFileSync(file,'utf8'));
const fixtureSource = (id,...keywords) => ({ id, name:'키워드 목록', keywords, addedAt:1700000000000 });
const fixtureAI = (id,keyword) => ({ id, name:'자동차보험 주제', form:{ topic:'자동차보험', briefMode:'guided', briefV1:{ v:1, adaptive:{ questions:[], fields:{ vehicle:{ value:'자동차', status:'known' } } } } }, items:[{ keyword, checks:[{ reason:'유효', pass:true }], personas:[{ name:'차량 구입 예정' }] }], rejected:[], feedback:[{ text:'짧게', liked:[keyword], result:'완료' }], srcOff:[] });
const stable = v => Array.isArray(v) ? '[' + v.map(stable).join(',') + ']' : v && typeof v === 'object' ? '{' + Object.keys(v).sort().map(k=>j(k)+':'+stable(v[k])).join(',') + '}' : j(v);
const withChecksum = ({ checksum,...payload }) => ({ ...payload, checksum:createHash('sha256').update(stable(payload)).digest('hex') });
function fixture(dir,initial = {}) {
  const base = path.join(root,dir);
  fs.mkdirSync(base);
  const settingsPath = path.join(base,'settings.json'), sourcesPath = path.join(base,'existing-keywords.json');
  if (initial.settings) write(settingsPath,initial.settings);
  if (initial.sources) write(sourcesPath,initial.sources);
  let active = normalizeSettings(initial.settings), writable = true;
  const fakeCredential = 'mock-disallowed-credential-917';
  const handle = createLocalBackup({ settingsPath,sourcesPath,getSettings:()=>active,setSettings:s=>{active=s;},getSecrets:()=>[fakeCredential],canWriteServer:()=>writable });
  let calls = 0;
  const api = (body,options={}) => handle({ method:'POST', headers:{ host:'localhost:1234', origin:'http://localhost:1234','content-type':'application/json', ...options.headers }, ...options.req },{},new URL(`http://localhost:1234${BACKUP_ROUTE}`),async () => { calls++; if (options.bodyError) throw options.bodyError; return JSON.parse(j(body)); },(_res,status,data)=>({status,data}));
  return {api,base,settingsPath,sourcesPath,fakeCredential,calls:()=>calls,getActive:()=>active,disableServer:()=>{writable=false;}};
}
try {
  const origin = fixture('origin',{ settings:{ ui:{ brand:'백업 브랜드',accent:'#ff7700' },rules:{dedup:{order:false}} }, sources:{ sources:[fixtureSource('s-new','자동차보험'),fixtureSource('s-hit','충돌키워드'),fixtureSource('s-same','그대로')], ignored:'no' } });
  const confuser = { ...fixtureAI('a-new','자동차보험료'), items:[{ ...fixtureAI('a-new','자동차보험료').items[0], _sel:true }] };
  const exported = await origin.api({ action:'export',aiSessions:[confuser] });
  assert.equal(exported.status,200,j(exported.data));
  const { backup } = exported.data;
  assert.equal(backup.format,'keyword-tool.local-backup'); assert.equal(backup.version,1);
  assert.equal(backup.checksum,withChecksum(backup).checksum);
  assert.equal(backup.aiSessions[0].items[0]._sel,undefined);
  assert.equal(backup.aiSessions[0].form.briefV1.adaptive.fields.vehicle.value,'자동차');
  assert.equal(backup.ignored,undefined);

  const target = fixture('target',{ settings:{ ui:{brand:'현재 브랜드'}, customLegacy:{ keep:true } }, sources:{ unowned:'keep',sources:[fixtureSource('s-hit','현재키워드'),fixtureSource('s-same','그대로')] } });
  const originalSettings = fs.readFileSync(target.settingsPath), originalSources = fs.readFileSync(target.sourcesPath);
  assert.equal('powerlink' in backup.settings.rules,false);
  const legacy = withChecksum({ ...backup, settings:{...backup.settings,rules:{...backup.settings.rules,powerlink:{runs:2,gapMs:1200}}} });
  const legacyTarget = fixture('legacy');
  const legacyPlan = await legacyTarget.api({action:'preview',backup:legacy});
  assert.equal(legacyPlan.status,200);
  assert.ok(!legacyPlan.data.summary.settings.add.some(k=>k.startsWith('rules.powerlink.')));
  assert.equal((await legacyTarget.api({action:'apply',backup:legacy,previewToken:legacyPlan.data.previewToken})).status,200);
  assert.equal('powerlink' in JSON.parse(fs.readFileSync(legacyTarget.settingsPath,'utf8')).rules,false);
  const preview = await target.api({ action:'preview',backup });
  assert.equal(preview.status,200,j(preview.data));
  assert.deepEqual(preview.data.summary,{ settings:{add:['ui.accent','rules.dedup.order'],conflicts:['ui.brand']}, sources:{ add:['s-new'],same:['s-same'],conflicts:['s-hit'] }, serverBlocked:false });
  assert.deepEqual(fs.readFileSync(target.settingsPath),originalSettings); assert.deepEqual(fs.readFileSync(target.sourcesPath),originalSources);
  assert.equal((await target.api({action:'apply',backup,previewToken:'bad'})).status,409);
  const stale = await target.api({ action:'preview',backup });
  write(target.sourcesPath,{ ...read(target.sourcesPath), touched:true });
  assert.equal((await target.api({action:'apply',backup,previewToken:stale.data.previewToken})).status,409);
  fs.writeFileSync(target.sourcesPath,originalSources);
  const changedBackup = withChecksum({ ...backup, settings:{...backup.settings,ui:{...backup.settings.ui,zoom:105}} });
  assert.equal((await target.api({action:'apply',backup:changedBackup,previewToken:preview.data.previewToken})).status,409);
  const applied = await target.api({action:'apply',backup,previewToken:preview.data.previewToken});
  assert.equal(applied.status,200,j(applied.data));
  assert.equal(target.getActive().ui.brand,'현재 브랜드'); assert.equal(target.getActive().ui.accent,'#ff7700');
  assert.deepEqual(read(target.settingsPath).customLegacy,{keep:true});
  assert.equal(read(target.sourcesPath).unowned,'keep');
  assert.deepEqual(read(target.sourcesPath).sources,[fixtureSource('s-hit','현재키워드'),fixtureSource('s-same','그대로'),fixtureSource('s-new','자동차보험')]);
  assert.equal((await target.api({action:'apply',backup,previewToken:preview.data.previewToken})).status,409);
  const repeated = await target.api({ action:'preview',backup });
  assert.equal(repeated.status,200);
  assert.deepEqual(repeated.data.summary.sources.add,[]);

  const locked = fixture('offline'); locked.disableServer();
  const offline = await locked.api({action:'preview',backup});
  assert.equal(offline.data.summary.serverBlocked,true);
  assert.equal((await locked.api({action:'apply',backup,previewToken:offline.data.previewToken})).status,200);
  assert.equal(fs.existsSync(locked.sourcesPath),false); assert.equal(fs.existsSync(locked.settingsPath),false);
  const noCfg = fixture('empty'); const emptyPlan = await noCfg.api({action:'preview',backup});
  assert.equal((await noCfg.api({action:'apply',backup,previewToken:emptyPlan.data.previewToken})).status,200);
  assert.equal(noCfg.getActive().ui.brand,'백업 브랜드');

  // Stage files in the first destination, then force the second rename to fail. Rollback restores bytes.
  const rollback = fixture('rollback',{settings:{ui:{zoom:100}},sources:{sources:[]}});
  const rb = await rollback.api({action:'preview',backup}), old = fs.readFileSync(rollback.settingsPath);
  const rename = fs.renameSync;
  fs.renameSync = (from,to) => { if (to === rollback.sourcesPath) throw new Error('mock rename failure'); return rename(from,to); };
  try { assert.equal((await rollback.api({action:'apply',backup,previewToken:rb.data.previewToken})).status,500); }
  finally { fs.renameSync = rename; }
  assert.deepEqual(fs.readFileSync(rollback.settingsPath),old);
  assert.deepEqual(read(rollback.sourcesPath),{sources:[]});
  assert.equal(fs.readdirSync(rollback.base).some(x=>x.endsWith('.tmp')),false);

  const malformed = [
    { ...backup,version:2 },
    { ...backup,checksum:'invalid' },
    withChecksum({ ...backup, settings:{ ui:{accent:'url(x)' } } }),
    withChecksum({ ...backup, settings:{ rules:{powerlink:{runs:12}} } }),
    withChecksum({ ...backup, sources:[fixtureSource('../settings','키워드')] }),
    withChecksum({ ...backup, sources:[...backup.sources,...backup.sources] }),
    withChecksum({ ...backup, aiSessions:[{...fixtureAI('a-x','키워드'), feedback:{}}] }),
    withChecksum({ ...backup, aiSessions:[{...fixtureAI('a-x','키워드'), items:[{keyword:null}]}] }),
    withChecksum({ ...backup, aiSessions:[{...fixtureAI('a-x','키워드'), form:JSON.parse('{"__proto__":{"polluted":true}}')}] }),
    withChecksum({ ...backup, aiSessions:[{...fixtureAI('a-x','키워드'), form:{localApiKey:'mockval'}}] }),
    withChecksum({ ...backup, aiSessions:[{...fixtureAI('a-x','키워드'), form:{topic:`pasted ${noCfg.fakeCredential}`}}] }),
    withChecksum({ ...backup, settings:{config:{anything:12}} }),
  ];
  for (const item of malformed) assert.equal((await noCfg.api({action:'preview',backup:item})).status,400);
  assert.equal({}.polluted,undefined);
  const authText = await noCfg.api({action:'export',aiSessions:[{...fixtureAI('a-x','키워드'), form:{topic:`pasted ${noCfg.fakeCredential}`}}]});
  assert.equal(authText.status,400); assert.equal(j(authText).includes(noCfg.fakeCredential),false);
  const tooBig = path.join(noCfg.base,'existing-keywords.json');
  fs.writeFileSync(tooBig,Buffer.alloc(MAX_BACKUP_BYTES+1,32));
  assert.equal((await noCfg.api({action:'export',aiSessions:[]})).status,409);
  fs.writeFileSync(tooBig,'bad json');
  assert.equal((await noCfg.api({action:'preview',backup})).status,409);
  assert.equal(fs.readFileSync(tooBig,'utf8'),'bad json');
  assert.equal((await noCfg.api({action:'preview',backup},{headers:{origin:'http://localhost:4321'}})).status,403);
  assert.equal((await noCfg.api({action:'preview',backup},{headers:{'content-type':'text/plain'}})).status,415);
  assert.equal((await noCfg.api({action:'preview',backup},{req:{method:'GET'}})).status,405);
  assert.equal((await noCfg.api({action:'preview',backup},{bodyError:Object.assign(new Error('too much'),{status:413})})).status,413);

  const browser = { window:{}, navigator:{} };
  vm.runInNewContext(fs.readFileSync(new URL('../public/local-backup.js',import.meta.url),'utf8'),browser);
  const a = fixtureAI('a-one','자동차보험'), b = fixtureAI('a-two','신규키워드');
  const current = { stored:[a],live:[structuredClone(a)] };
  const copy = structuredClone(current);
  let result = browser.window.LocalBackup.planSessions(current,[{...a,items:[{ keyword:'충돌' }]},b]);
  assert.deepEqual(JSON.parse(j(result)),{ add:[b],same:[],conflicts:['a-one'] });
  assert.deepEqual(current,copy);
  result = browser.window.LocalBackup.planSessions(current,[{...a,items:[{...a.items[0],_sel:true}]}]);
  assert.deepEqual(JSON.parse(j(result)),{ add:[],same:['a-one'],conflicts:[] });
  assert.throws(()=>browser.window.LocalBackup.planSessions(current,[b,b]));
  console.log('PASS: isolated local backup export, validation/checksum, conflict handling, stale preview, rollback, offline mode, and browser merge');
} finally { fs.rmSync(root,{recursive:true,force:true}); }

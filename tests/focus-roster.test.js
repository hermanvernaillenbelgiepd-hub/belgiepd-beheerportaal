import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {once} from 'node:events';
import {focusRankCode,focusPersonnel,focusRow,focusRestrictionKeys} from '../src/focus-roster-policy.js';
import {installFocusRosterRoutes,focusIntegrationStatus} from '../src/focus-roster-routes.js';
const id='111111111111111111',other='222222222222222222';
const p={dept:'politie',personId:id,name:'Test agent',call:'419',
 rank:'Inspecteur van Politie (INP)',seriesRaw:'3',status:'Verlof',
 specialties:[{label:'Radio BM',value:'Ja'},{label:'Motor',value:'INSTRUCTEUR'},
 {label:'SIV/WPR',value:'Ja'},{label:'K9',value:'Nee'}],
 privateNote:'secret',hours:42};
const snapshot={source:'firestore-primary',stale:false,data:[p,
 {...p,personId:other,lifecycleState:'archived'},
 {...p,dept:'brandweer',personId:other}]};
const key='a'.repeat(48),old='b'.repeat(48);
test('All exact FOCUS grade codes, no guesses or contradictory grade labels',()=>{
 for(const [name,code] of [['Agent van Politie','AP'],['Aspirant Inspecteur van Politie (A-INP)','AINP'],
 ['Inspecteur','INP'],['Eerste Inspecteur','1INP'],['Aspirant Hoofdinspecteur (A-HINP)','AHINP'],
 ['Hoofdinspecteur','HINP'],['Eerste Hoofdinspecteur','1HINP'],['Aspirant Commissaris','ACP'],
 ['Commissaris','CP'],['Eerste Commissaris','1CP'],['Hoofdcommissaris','HCP'],['Eerste Hoofdcommissaris','1HCP']]){
  assert.equal(focusRankCode(name),code);assert.equal(focusRankCode(code),code);
 }
 assert.equal(focusRankCode('Technisch beheer'),'UNKNOWN');
 assert.equal(focusRankCode('Inspecteur (CP)'),'UNKNOWN');
});
test('Canonical export keeps Discord ID as text, excludes archived and private data',()=>{
 const rows=focusPersonnel(snapshot,'politie');
 assert.equal(rows.length,1);
 const result=focusRow(rows[0],['siv_wpr']);
 assert.equal(result.discordId,id);assert.equal(result.rank,'INP');
 assert.equal(result.series,'3');assert.equal(result.status,'Verlof');
 assert.deepEqual(result.specialties.map(x=>x.key),['radio_bm','motor','siv_wpr']);
 assert.deepEqual(result.restrictedSpecialties,['siv_wpr']);
 assert.equal(result.privateNote,undefined);assert.equal(result.hours,undefined);
 assert.throws(()=>focusPersonnel({...snapshot,stale:true},'politie'));
 assert.throws(()=>focusPersonnel({...snapshot,source:'legacy-backup'},'politie'));
 assert.throws(()=>focusPersonnel({...snapshot,data:[p,p]},'politie'));
 assert.equal(focusRow({...p,call:'—'}).call,null);
});
test('Active restriction dates and course completion; no reasons exported',()=>{
 const today='2026-12-02',row={label:'Motor',status:'active',startDate:'2026-12-01',
 endDate:'2026-12-02',reason:'Private'};
 const sanction={type:'sanctie',sanctionType:'Tijdelijke beperking',eventDate:'2026-12-01',
 endDate:'2026-12-30',restrictedSpecialties:['SIV/WPR'],details:'Opleiding Prioritair rijden'};
 assert.deepEqual(focusRestrictionKeys({stored:{abcdefgh:row},sanctions:[sanction]},today),['motor','siv_wpr']);
 assert.deepEqual(focusRestrictionKeys({stored:{abcdefgh:row},sanctions:[sanction],
 trainings:[{result:'geslaagd',rosterStatus:'klaar_voor_manuele_invoer',
 eventDate:today,courseName:'Prioritair rijden'}]},today),['motor']);
 assert.deepEqual(focusRestrictionKeys({stored:{abcdefgh:{...row,endDate:'2026-12-01'}}},today),[]);
});
async function withServer(run,{env={FOCUS_ROSTER_ENABLED:'true',FOCUS_API_KEY:key,FOCUS_API_KEY_OLD:old},load=async()=>snapshot}={}){
 const app=express(),events=[];
 installFocusRosterRoutes(app,{getSnapshot:load,env,isHttps:req=>req.get('X-Test-TLS')==='1',
  dbFactory:()=>null,loadRestrictions:async(_db,_dept,people)=>new Map(people.map(p=>[p.personId,['siv_wpr']])),
  log:e=>events.push(e),now:()=>new Date('2026-12-02T00:00:00Z')});
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');
 const url='http://127.0.0.1:'+server.address().port+'/api/fivem/roster';
 const api=async({path='',token=key,method='GET',tls=true,origin}={})=>{
  const res=await fetch(url+path,{method,headers:{...(token?{'X-FOCUS-Key':token}:{}),
   ...(tls?{'X-Test-TLS':'1'}:{}),...(origin?{Origin:origin}:{})}});
  return {status:res.status,body:await res.json().catch(()=>({})),headers:res.headers};
 };
 try{await run(api,events)}finally{await new Promise(ok=>server.close(ok))}
}
test('GET only, HTTPS only, private key rotation, safe response, per-key 60/minute limit',async()=>{
 await withServer(async(api,events)=>{
  assert.equal((await api({token:null})).status,401);
  assert.equal((await api({token:'x'.repeat(48)})).status,401);
  assert.equal((await api({tls:false})).status,403);
  assert.equal((await api({origin:'https://example.org'})).status,403);
  assert.equal((await api({method:'POST'})).status,405);
  const a=await api();assert.equal(a.status,200);assert.equal(a.body.personnel.length,1);
  assert.equal(a.headers.get('cache-control'),'no-store');
  assert.equal(a.headers.get('access-control-allow-origin'),null);
  assert.equal((await api({path:'?dept=brandweer'})).status,404);
  assert.equal((await api({path:'?dept=xyz'})).status,404);
  for(let i=0;i<57;i++)assert.equal((await api()).status,200);
  assert.equal((await api()).status,429);
  assert.equal((await api({token:old})).status,200);
  assert.doesNotMatch(JSON.stringify(events),new RegExp(key+'|'+old+'|'+id));
 });
});
test('Disabled configuration or source errors never yield an empty successful list',async()=>{
 await withServer(async api=>assert.equal((await api()).status,503),{env:{}});
 await withServer(async api=>{
  const a=await api();assert.equal(a.status,503);assert.equal(a.body.personnel,undefined);
 },{load:async()=>{throw Error('DB failed')}});
 await withServer(async api=>assert.equal((await api()).status,503),{load:async()=>({...snapshot,stale:true})});
});

test('Confirmed service mapping isolates simultaneous service requests and retains police codes',async()=>{
 const ambulance={...p,dept:'ambulance',personId:other,rank:'Verpleegkundige',call:'AMB-12',specialties:[]};
 const mixed={...snapshot,data:[p,ambulance]};
 const env={FOCUS_ROSTER_ENABLED:'true',FOCUS_API_KEY:key,FOCUS_SERVICE_RANK_CODES:JSON.stringify({ambulance:{Verpleegkundige:'TEST_VPK'}})};
 let reads=0;
 await withServer(async(api,events)=>{
  const [police,ems,secondEms]=await Promise.all([api(),api({path:'?dept=ambulance'}),api({path:'?dept=ambulance'})]);
  assert.equal(police.status,200);assert.equal(police.body.dept,'politie');
  assert.equal(police.body.personnel.length,1);assert.equal(police.body.personnel[0].rank,'INP');
  assert.equal(police.body.personnel[0].discordId,id);
  for(const a of [ems,secondEms]){
   assert.equal(a.status,200);assert.equal(a.body.dept,'ambulance');
   assert.equal(a.body.personnel.length,1);assert.equal(a.body.personnel[0].discordId,other);
   assert.equal(a.body.personnel[0].rank,'TEST_VPK');assert.equal(a.body.personnel[0].rankDisplay,'Verpleegkundige');
   assert.equal(a.body.personnel[0].series,null);assert.equal(a.body.personnel[0].call,'AMB-12');
  }
  assert.equal(reads,2);
  assert.ok(events.some(e=>e.dept==='ambulance'&&e.status===200&&typeof e.durationMs==='number'));
  assert.equal((await api({path:'?dept=brandweer'})).status,404);
 },{env,load:async()=>{reads++;await new Promise(resolve=>setTimeout(resolve,80));return mixed}});
});
test('Unconfirmed service mappings and missing ranks fail closed',async()=>{
 const mixed={...snapshot,data:[p,{...p,dept:'ambulance',rank:'Onbekende functie'}]};
 for(const [mapping,status] of [['{bad json',404],['{"ambulance":{"Onbekende functie":"UNKNOWN"}}',404],['{"ambulance":{"Verpleegkundige":"TEST_VPK"}}',503]]){
  await withServer(async api=>{
   const a=await api({path:'?dept=ambulance'});
   assert.equal(a.status,status);assert.equal(a.body.personnel,undefined);
   assert.equal((await api()).status,200);
  },{env:{FOCUS_ROSTER_ENABLED:'true',FOCUS_API_KEY:key,FOCUS_SERVICE_RANK_CODES:mapping},load:async()=>mixed});
 }
});

test('Integration status distinguishes configured, unconfigured and failed service calls',async()=>{
 const now=Date.parse('2026-12-02T00:00:00Z');
 const env={FOCUS_ROSTER_ENABLED:'true',FOCUS_API_KEY:key};
 await withServer(async api=>{
  assert.equal((await api()).status,200);
  assert.equal((await api({path:'?dept=ambulance'})).status,404);
  const summary=focusIntegrationStatus(env,now);
  const police=summary.services.find(s=>s.dept==='politie');
  const ambulance=summary.services.find(s=>s.dept==='ambulance');
  assert.equal(summary.state,'connected');
  assert.equal(police.state,'connected');assert.equal(police.lastCount,1);
  assert.equal(ambulance.state,'disabled');assert.equal(ambulance.lastCode,404);
  assert.equal(summary.services.length,5);
  assert.doesNotMatch(JSON.stringify(summary),new RegExp(key+'|'+id));
  const configured={...env,FOCUS_SERVICE_RANK_CODES:'{"ambulance":{"Verpleegkundige":"TEST_VPK"}}'};
  assert.equal(focusIntegrationStatus(configured,now).services.find(s=>s.dept==='ambulance').state,'error');
  assert.equal(focusIntegrationStatus(env,now+16*60000).services.find(s=>s.dept==='politie').state,'waiting');
 },{env});
});

import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {once} from 'node:events';
import {focusRankCode,focusPersonnel,focusRow,focusRestrictionKeys,focusServiceRanks} from '../src/focus-roster-policy.js';
import {installFocusRosterRoutes} from '../src/focus-roster-routes.js';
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

test('Non-police grade mapping is explicit and never interprets police series',()=>{
 const env={FOCUS_SERVICE_RANKS:JSON.stringify({ambulance:{Verpleegkundige:'VPK'}})};
 const ranks=focusServiceRanks(env).get('ambulance');
 const person={...p,dept:'ambulance',rank:'Verpleegkundige'};
 assert.equal(focusRow(person,[],ranks).rank,'VPK');
 assert.equal(focusRow(person,[],ranks).rankDisplay,'Verpleegkundige');
 assert.equal(focusRow(person,[],ranks).series,null);
 assert.equal(focusRow({...person,rank:'Inspecteur'},[],ranks).rank,'UNKNOWN');
 assert.throws(()=>focusServiceRanks({FOCUS_SERVICE_RANKS:'{"politie":{"INP":"CP"}}'}));
 assert.throws(()=>focusServiceRanks({FOCUS_SERVICE_RANKS:'{"ambulance":{}}'}));
});
test('Parallel requests are isolated per department, including dual-service identities',async()=>{
 const maps={ambulance:{Verpleegkundige:'VPK'},brandweer:{Sergeant:'SGT'},depannage:{LSRA:'LSRA'},burger:{Burger:'BURGER'}};
 const ranks={ambulance:'Verpleegkundige',brandweer:'Sergeant',depannage:'LSRA',burger:'Burger'};
 const depts=Object.keys(maps);
 const data=[p,...depts.map(dept=>({...p,dept,rank:ranks[dept],call:dept+'-1',specialties:[]}))];
 const env={FOCUS_ROSTER_ENABLED:'true',FOCUS_API_KEY:key,FOCUS_SERVICE_RANKS:JSON.stringify(maps)};
 await withServer(async(api,events)=>{
  const all=['politie',...depts];
  const responses=await Promise.all(all.map(dept=>api({path:'?dept='+dept})));
  for(const [i,response] of responses.entries()){
   const dept=all[i];assert.equal(response.status,200);assert.equal(response.body.dept,dept);
   assert.equal(response.body.personnel.length,1);
   const person=response.body.personnel[0];
   assert.equal(person.discordId,id);
   assert.equal(person.rank,dept==='politie'?'INP':maps[dept][ranks[dept]]);
   assert.equal(person.call,dept==='politie'?'419':dept+'-1');
   assert.equal(person.privateNote,undefined);
   if(dept!=='politie')assert.equal(person.series,null);
  }
  assert.equal((await api({path:'?dept=ambulance',token:null})).status,401);
  assert.equal((await api({path:'?dept=ambulance',method:'POST'})).status,405);
  assert.equal((await api({path:'?dept=invalid'})).status,404);
  assert.deepEqual(new Set(events.filter(e=>e.status===200).map(e=>e.dept)),new Set(all));
  assert.ok(events.every(e=>typeof e.durationMs==='number'));
 },{env,load:async()=>{await new Promise(r=>setTimeout(r,30));return {...snapshot,data}}});
});
test('Invalid optional service configuration fails closed without breaking police',async()=>{
 await withServer(async api=>{
  assert.equal((await api({path:'?dept=ambulance'})).status,503);
  assert.equal((await api()).status,200);
 },{env:{FOCUS_ROSTER_ENABLED:'true',FOCUS_API_KEY:key,FOCUS_SERVICE_RANKS:'invalid json'}});
});

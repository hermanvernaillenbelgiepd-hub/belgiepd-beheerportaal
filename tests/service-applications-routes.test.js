import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {once} from 'node:events';
import {installServiceApplicationRoutes} from '../src/service-applications-routes.js';
import {publicApplicationQuestions} from '../src/application-quiz.js';
const id='298799630458552323',other='298799630458552324',guild='298799630458552325';
const now=new Date('2026-11-24T14:15:00.000Z'),secret='r'.repeat(44);
const env={DISCORD_GUILD_ID:guild,BPD_ENABLE_SERVICE_APPLICATIONS:'true',
 BPD_ENABLE_FIVEM_EVIDENCE_INGEST:'true',BPD_FIVEM_EVIDENCE_SECRET:secret};
const officer='298799630458552326';
const roster=[{dept:'depannage',personId:officer,call:'AWV21',rank:'AWV Leiding'}];
const leader={uid:'discord:'+officer,discordId:officer,role:'officierenkader',
 departments:['depannage'],departmentRoles:{depannage:'officierenkader'},
 reportServiceRoles:{depannageAwv:true}};
function mockDb(){
 const docs=new Map();let serial=0;
 function snapshot(key){
  return {exists:docs.has(key),data:()=>docs.get(key),get:field=>docs.get(key)?.[field]};
 }
 function doc(key){
  return {path:key,get:async()=>snapshot(key),collection:name=>collection(key+'/'+name)};
 }
 function collection(path){
  const rows=()=>[...docs.entries()].filter(([key])=>
   key.startsWith(path+'/')&&!key.slice(path.length+1).includes('/'));
  return {
   doc(id){return doc(path+'/'+(id||'a'+(++serial)))},
   where(field,op,value){
    return {limit(max){
     return {async get(){
      const matches=rows().filter(([key,data])=>op==='=='&&data[field]===value).slice(0,max);
      return {docs:matches.map(([key,data])=>({id:key.split('/').at(-1),data:()=>data})),
       size:matches.length};
     }};
    }};
   },
   orderBy(_field,_direction){
    return {limit(max){
     return {async get(){
      const matches=rows().slice(0,max).reverse();
      return {docs:matches.map(([key,data])=>({id:key.split('/').at(-1),data:()=>data})),
       size:matches.length};
     }};
    }};
   }
  };
 }
 return {docs,collection,async runTransaction(callback){
  return callback({
   get:async ref=>snapshot(ref.path),
   create(ref,data){if(docs.has(ref.path))throw Error('Already exists');
    docs.set(ref.path,data)},
   update(ref,data){if(!docs.has(ref.path))throw Error('Not found');
    docs.set(ref.path,{...docs.get(ref.path),...data})},
   set(ref,data){docs.set(ref.path,data)}
  });
 }};
}
async function withServer(options,run){
 const app=express();app.use('/api/service-applications',express.json({limit:'8kb',strict:true}));
 installServiceApplicationRoutes(app,options);
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');
 const base='http://127.0.0.1:'+server.address().port+'/api/service-applications/';
 const api=async(path,method='GET',body,token='candidate')=>{
  // Existing submission-flow tests supply valid interactive answers by default.
  // Explicit trainingWilling values (including null) pass through unchanged.
  if(path==='submit'&&body?.department&&body.trainingWilling===undefined){
   const questions=publicApplicationQuestions(body.department,body.track).questions;
   body={applicantName:'Test Kandidaat',applicantAge:25,
    introduction:'Ik woon in België. Ik werk graag samen. Ik luister naar anderen. Ik wil nieuwe dingen leren. Ik neem verantwoordelijkheid.',
    followsYoungerLeader:true,respectsHierarchy:true,experienceLevel:'none',
    experienceDetails:'',expectations:'',strengths:'',trainingWilling:true,
    scenarioAnswer:'Ik verduidelijk eerst de afspraken met de ploeg en leg ze uit aan de betrokken speler.',
    quizAnswers:Object.fromEntries(questions.map(q=>[q.id,q.options[0].value])),...body};
  }
  const response=await fetch(base+path,{method,headers:{Authorization:'Bearer '+token,
   ...(body?{'Content-Type':'application/json'}:{})},
   ...(body?{body:JSON.stringify(body)}:{})});
  return {status:response.status,data:await response.json().catch(()=>({}))};
 };
 try{await run(api)}finally{await new Promise(ok=>server.close(ok))}
}
const actor=()=>leader;
const defaultMember=id=>({data:()=>({guildId:guild,roleIds:[],verifiedAt:now.valueOf()-60000})});
const auth=token=>({uid:'discord:'+(token==='second'?other:id),
 bpdDiscord:true,bpdGuildId:guild,auth_time:Math.floor(now.getTime()/1000)-3600,
 firebase:{sign_in_provider:'custom'}});
function options({active=true,db=mockDb(),getActor=actor}={}){
 if(active&&!db.docs.has('bpd_service_application_openings/depannage'))
  db.docs.set('bpd_service_application_openings/depannage',{
   track:'depannage',department:'depannage',open:true,revision:1});
 return {
  requireReviewer:(req,_res,next)=>{req.bpd=getActor();next()},
  requireManager:(req,_res,next)=>{req.bpd=getActor();next()},
  getSnapshot:async()=>({stale:false,data:roster}),
  verifyToken:async token=>auth(token),
  getMember:async candidate=>defaultMember(candidate),
  getAccount:async()=>({data:()=>null}),
  dbFactory:()=>db,
  env:active?env:{...env,BPD_ENABLE_SERVICE_APPLICATIONS:'false'},
  now:()=>now
 };
}
test('MAIN-default OFF: no submissions, decisions or telemetry writes at any endpoint',async()=>{
 const db=mockDb();
 await withServer(options({active:false,db}),async api=>{
  let r=await api('status');
  assert.equal(r.status,200);assert.equal(r.data.enabled,false);
  assert.equal(r.data.ingestConfigured,false);
  r=await api('me');assert.equal(r.status,200);assert.deepEqual(r.data.cases,[]);
  r=await api('review?dept=depannage');assert.equal(r.status,200);
  assert.equal(r.data.reviewer,false);assert.deepEqual(r.data.cases,[]);
  r=await api('submit','POST',{department:'depannage',motivation:'a'.repeat(60)});
  assert.equal(r.status,503);
  r=await api('depannage/'+id+'/decision','POST',{
   action:'accept',reason:'Beoordeling op basis van dossier',expectedRevision:1});
  assert.equal(r.status,503);
  r=await api('telemetry','POST',{discordId:id,totalPlaySeconds:36000,
   firstServerJoinAt:'2026-11-01T00:00:00.000Z'},secret);
  assert.equal(r.status,503);
 });
 assert.equal(db.docs.size,0);
});
test('intake uses only signed FiveM proofs, one document per service, separate audit',async()=>{
 const db=mockDb();
 await withServer(options({db}),async api=>{
  const motivation='Ik wil de depannagedienst versterken en alle nodige opleidingen volgen.';
  let r=await api('submit','POST',{department:'depannage',motivation});
  assert.equal(r.status,422);
  assert.equal([...db.docs.keys()].filter(k=>k.startsWith('bpd_service_applications/')).length,0);
  const telemetry={discordId:id,totalPlaySeconds:36000,
   firstServerJoinAt:'2026-11-01T00:00:00.000Z'};
  r=await api('telemetry','POST',telemetry,'wrong-token');
  assert.equal(r.status,401);
  assert.equal([...db.docs.keys()].filter(k=>k.startsWith('bpd_fivem_verified_playtime/')).length,0);
  r=await api('telemetry','POST',telemetry,secret);
  assert.equal(r.status,202);
  assert.equal(db.docs.has('bpd_fivem_verified_playtime/'+id),true);
  r=await api('submit','POST',{department:'depannage',motivation});
  assert.equal(r.status,201);assert.equal(r.data.automaticPersonnelEntry,false);
  assert.equal(db.docs.has('bpd_service_applications/depannage_'+id),true);
  const stored=db.docs.get('bpd_service_applications/depannage_'+id);
  assert.equal(stored.status,'submitted');
  assert.equal(stored.revision,1);
  assert.equal(stored.motivation,motivation);
  r=await api('submit','POST',{department:'depannage',motivation});
  assert.equal(r.status,409);
  r=await api('me');
  assert.equal(r.status,200);assert.equal(r.data.cases.length,1);
  assert.equal(r.data.cases[0].department,'depannage');
  assert.ok([...db.docs.keys()].some(x=>x.startsWith('bpd_service_applications/depannage_'+id+'/audit/')));
  assert.equal([...db.docs.keys()].some(x=>x.startsWith('bpd_portal_users/')),false);
  assert.equal([...db.docs.keys()].some(x=>x.startsWith('bpd_personnel/')),false);
 });
});
test('service reviews enforce independent duty leadership, no self-approval, revisions and transitions',async()=>{
 const db=mockDb();let reviewer=leader;
 const opt=options({db,getActor:()=>reviewer});
 await withServer(opt,async api=>{
  const motivation='Ik wil de depannagedienst versterken en de nodige opleidingen volgen.';
  await api('telemetry','POST',{discordId:id,totalPlaySeconds:38000,
   firstServerJoinAt:'2026-11-01T00:00:00.000Z'},secret);
  assert.equal((await api('submit','POST',{department:'depannage',motivation})).status,201);
  let result=await api('review?dept=depannage');
  assert.equal(result.status,200);assert.equal(result.data.cases.length,1);
  assert.equal(result.data.canDecide,true);
  result=await api('review?dept=ambulance');assert.equal(result.status,403);
  // A distinct MK without a linked AWV roster entry or verified AWV role.
  reviewer={...leader,uid:'discord:'+other,discordId:other,
   reportServiceRoles:{depannageAwv:false},role:'middenkader',
   departmentRoles:{depannage:'middenkader'}};
  result=await api('review?dept=depannage');assert.equal(result.status,403);
  reviewer={uid:'discord:'+id,discordId:id,role:'beheerder',departments:[],
   portalTechnicalMode:true,profileTechnicalAvailable:true};
  result=await api('depannage/'+id+'/decision','POST',{action:'start_review',
   reason:'Kandidaat wordt verder onderzocht',expectedRevision:1});
  assert.equal(result.status,403);
  reviewer=leader;
  result=await api('depannage/'+id+'/decision','POST',{action:'accept',
   reason:'Kandidaat is voldoende voorbereid',expectedRevision:1});
  assert.equal(result.status,409);
  result=await api('depannage/'+id+'/decision','POST',{action:'start_review',
   reason:'Aanvraag wordt verder gecontroleerd',expectedRevision:1});
  assert.equal(result.status,200);assert.equal(result.data.status,'reviewing');
  result=await api('depannage/'+id+'/decision','POST',{action:'accept',
   reason:'Kandidaat voldoet aan de instroomcriteria',expectedRevision:1});
  assert.equal(result.status,409);
  result=await api('depannage/'+id+'/decision','POST',{action:'accept',
   reason:'Kandidaat voldoet aan de instroomcriteria',expectedRevision:2});
  assert.equal(result.status,200);assert.equal(result.data.status,'accepted');
  assert.equal(result.data.personnelCreated,false);
  assert.equal(result.data.discordRolesChanged,false);
  result=await api('depannage/'+id+'/history');
  assert.equal(result.status,200);
  assert.equal(result.data.history.length,3);
  assert.equal(db.docs.get('bpd_service_applications/depannage_'+id).revision,3);
 });
});
test('personal withdrawal is permitted before decision and creates no appointment',async()=>{
 const db=mockDb();
 await withServer(options({db}),async api=>{
  await api('telemetry','POST',{discordId:other,totalPlaySeconds:42000,
   firstServerJoinAt:'2026-11-01T00:00:00.000Z'},secret);
  const motivation='Ik wil als medewerker bijdragen aan de depannagedienst en bijleren.';
  assert.equal((await api('submit','POST',{department:'depannage',motivation},'second')).status,201);
  let r=await api('withdraw','POST',{department:'depannage'},'second');
  assert.equal(r.status,200);
  assert.equal(r.data.automaticPersonnelEntry,false);
  r=await api('withdraw','POST',{department:'depannage'},'second');
  assert.equal(r.status,409);
  const state=db.docs.get('bpd_service_applications/depannage_'+other);
  assert.equal(state.status,'withdrawn');
 });
});

test('Department opening controls are scoped, audited, fail closed and do not auto-provision',async()=>{
 const db=mockDb();
 const optionsForService=options({db});
 await withServer(optionsForService,async api=>{
  let r=await api('openings?track=depannage');
  assert.equal(r.status,200);assert.equal(r.data.open,true);
  assert.equal(r.data.revision,1);
  r=await api('openings?track=politie_to');
  assert.equal(r.status,403);
  r=await api('openings?track=burger');
  assert.equal(r.status,403);
  r=await api('openings','POST',{track:'depannage',open:false,expectedRevision:1,
   reason:'De selectieperiode is beëindigd'});
  assert.equal(r.status,200);assert.equal(r.data.open,false);
  assert.equal(db.docs.get('bpd_service_application_openings/depannage').revision,2);
  const again=await api('openings','POST',{track:'depannage',open:true,expectedRevision:1,
   reason:'Deze aanvraag is te laat'});
  assert.equal(again.status,409);
  r=await api('submit','POST',{department:'depannage',motivation:'x'.repeat(80)});
  assert.equal(r.status,409,'Closed track never accepts even a valid identity');
  r=await api('openings','POST',{track:'depannage',open:true,expectedRevision:2,
   reason:'De selectie start opnieuw'});
  assert.equal(r.status,200);assert.equal(r.data.open,true);
  assert.ok([...db.docs.keys()].some(k=>
   k.startsWith('bpd_service_application_openings/depannage/audit/')));
  assert.equal([...db.docs.keys()].some(k=>k.startsWith('bpd_portal_users/')),false);
 });
});
test('Unknown and unapproved tracks remain closed by default',async()=>{
 const db=mockDb();
 await withServer(options({db}),async api=>{
  let r=await api('status');
  assert.equal(r.status,200);
  assert.equal(r.data.openings.burger.open,false);
  assert.equal(r.data.openings.politie_to.open,false);
  assert.equal(r.data.openings.depannage.open,true);
  r=await api('submit','POST',{department:'burger',track:'burger',
    motivation:'Ik wil als burger graag bijdragen aan de servergemeenschap en regels leren.'});
  assert.equal(r.status,409);
  assert.equal([...db.docs.keys()].some(x=>x.startsWith('bpd_service_applications/')),false);
 });
});

test('Police command backup sees all service queues and can auditably override decisions',async()=>{
 const db=mockDb();let reviewer=leader;
 const officerActor={uid:'discord:'+officer,discordId:officer,
   role:'officierenkader',departments:['politie'],
   departmentRoles:{politie:'officierenkader'},
   discordPoliceRank:'officierenkader'};
 await withServer(options({db,getActor:()=>reviewer}),async api=>{
  await api('telemetry','POST',{discordId:id,totalPlaySeconds:38000,
    firstServerJoinAt:'2026-11-01T00:00:00.000Z'},secret);
  let r=await api('submit','POST',{department:'depannage',
    motivation:'Ik wil de depannagedienst versterken en de interne opleidingen volgen.'});
  assert.equal(r.status,201);
  reviewer=leader;
  r=await api('review?dept=depannage');
  assert.equal(r.status,200);assert.equal(r.data.canDecide,true);
  assert.equal(r.data.canOverride,false);
  r=await api('depannage/'+id+'/decision','POST',{action:'start_review',
    reason:'Kandidaat eerst controleren',expectedRevision:1});
  assert.equal(r.status,200);
  r=await api('depannage/'+id+'/decision','POST',{action:'accept',
    reason:'Personeelsinstroom goedgekeurd',expectedRevision:2});
  assert.equal(r.status,200);
  r=await api('depannage/'+id+'/override','POST',{
    targetStatus:'rejected',reason:'Onvoldoende gecontroleerde kwalificaties en motivatie',
    expectedRevision:3});
  assert.equal(r.status,403,'Service leadership cannot override');
  reviewer=officerActor;
  for(const dept of ['politie','brandweer','ambulance','depannage','burger']){
    r=await api('review?dept='+dept);
    assert.equal(r.status,200,dept);
    assert.equal(r.data.canOverride,true,dept);
    assert.equal(r.data.canDecide,true,dept);
  }
  r=await api('depannage/'+id+'/override','POST',{
    targetStatus:'rejected',reason:'Na controle is de instroom voorlopig niet geschikt.',
    expectedRevision:3});
  assert.equal(r.status,200);assert.equal(r.data.status,'rejected');
  assert.equal(r.data.overridden,true);
  r=await api('depannage/'+id+'/override','POST',{
    targetStatus:'accepted',reason:'De documenten zijn inmiddels gevalideerd.',
    expectedRevision:3});
  assert.equal(r.status,409,'Stale revision rejected');
  r=await api('depannage/'+id+'/override','POST',{
    targetStatus:'accepted',reason:'Na onafhankelijke controle zijn alle documenten geldig.',
    expectedRevision:4});
  assert.equal(r.status,200);assert.equal(r.data.status,'accepted');
  r=await api('depannage/'+id+'/history');
  assert.equal(r.status,200);assert.ok(r.data.history.some(x=>x.action==='override'));
  const stored=db.docs.get('bpd_service_applications/depannage_'+id);
  assert.equal(stored.status,'accepted');assert.equal(stored.revision,5);
  assert.equal([...db.docs.keys()].filter(k=>k.startsWith('bpd_portal_users/')).length,0);
  assert.equal([...db.docs.keys()].filter(k=>k.startsWith('bpd_personnel/')).length,0);
  reviewer={...officerActor,discordPoliceRank:null};
  r=await api('depannage/'+id+'/override','POST',{
    targetStatus:'rejected',reason:'Geen actuele politieofficierenverificatie voor deze beslissing',
    expectedRevision:5});
  assert.equal(r.status,403,'Stale role does not give central override');
 });
});
test('Forged department query cannot bypass dossier-specific review scope',async()=>{
 const db=mockDb();let reviewer=leader;
 await withServer(options({db,getActor:()=>reviewer}),async api=>{
  reviewer={uid:'discord:'+officer,discordId:officer,role:'basiskader',
    departments:['burger'],departmentRoles:{burger:'basiskader'},
    citizenCouncilVerified:true};
  let r=await api('depannage/'+id+'/history?dept=burger');
  assert.equal(r.status,403);
  r=await api('depannage/'+id+'/decision?dept=burger','POST',{
    action:'accept',reason:'Onbevoegde aanvraag',expectedRevision:1});
  assert.equal(r.status,403);
 });
});

test('Exact candidate search reaches dossiers beyond the first 100 without cross-service disclosure',async()=>{
 const db=mockDb();
 const record=(discordId,department='depannage')=>({
  department,track:department,discordId,motivation:'Ik wil helpen binnen de dienst.',
  status:'submitted',revision:1,createdAt:now.toISOString(),updatedAt:now.toISOString()
 });
 for(let i=0;i<110;i++){
  const candidate=String(300000000000000000n+BigInt(i));
  db.docs.set('bpd_service_applications/depannage_'+candidate,record(candidate));
 }
 db.docs.set('bpd_service_applications/depannage_'+id,record(id));
 db.docs.set('bpd_service_applications/ambulance_'+id,record(id,'ambulance'));
 await withServer(options({db}),async api=>{
  let r=await api('review?dept=depannage');
  assert.equal(r.status,200);assert.equal(r.data.limited,true);
  assert.equal(r.data.cases.some(x=>x.discordId===id),false);
  r=await api('review?dept=depannage&discordId='+id);
  assert.equal(r.status,200);assert.equal(r.data.exactSearch,true);
  assert.equal(r.data.limited,false);
  assert.equal(r.data.cases.length,1);
  assert.equal(r.data.cases[0].discordId,id);
  assert.equal(r.data.cases[0].department,'depannage');
  r=await api('review?dept=depannage&discordId='+other);
  assert.equal(r.status,200);assert.deepEqual(r.data.cases,[]);
  r=await api('review?dept=depannage&discordId=invalid');
  assert.equal(r.status,400);
  r=await api('review?dept=ambulance&discordId='+id);
  assert.equal(r.status,403);
 });
});

test('Candidate gets no quiz score or key; NEE is automatically rejected with a private audit',async()=>{
 const db=mockDb();
 await withServer(options({db}),async api=>{
  let r=await api('questions?department=depannage');
  assert.equal(r.status,200);assert.equal(r.data.questions.length,8);
  assert.equal(JSON.stringify(r.data).includes('correctCount'),false);
  assert.equal(JSON.stringify(r.data).includes('"correct"'),false);
  const quizAnswers=Object.fromEntries(r.data.questions.map(q=>[q.id,'A']));
  r=await api('telemetry','POST',{discordId:id,totalPlaySeconds:40000,
   firstServerJoinAt:'2026-11-01T00:00:00.000Z'},secret);
  assert.equal(r.status,202);
  const application={department:'depannage',
   motivation:'Ik wil helpen en ben benieuwd naar de procedures van de depannagedienst.',
   applicantName:'Test Kandidaat',experienceLevel:'none',experienceDetails:'',
   expectations:'',strengths:'',quizAnswers,trainingWilling:false};
  r=await api('submit','POST',{...application,trainingWilling:null});
  assert.equal(r.status,400);
  r=await api('submit','POST',application);
  assert.equal(r.status,201);assert.equal(r.data.status,'rejected');
  assert.equal(r.data.automaticRejection,true);
  assert.equal(r.data.quizSummary,undefined);
  assert.equal(r.data.quiz,undefined);
  const stored=db.docs.get('bpd_service_applications/depannage_'+id);
  assert.equal(stored.status,'rejected');
  assert.equal(stored.trainingWilling,false);
  assert.equal(stored.decidedBy,'system:training_requirement');
  assert.equal(stored.quiz,null);
  assert.equal([...db.docs.values()].some(d=>d.action==='auto_rejected_training'),true);
  r=await api('me');
  assert.equal(r.status,200);assert.equal(r.data.cases[0].status,'rejected');
  assert.equal(r.data.cases[0].quiz,undefined);
  assert.equal(r.data.cases[0].quizSummary,undefined);
  assert.equal(JSON.stringify(r.data).includes('quizAnswers'),false);
  r=await api('review?dept=depannage');
  assert.equal(r.status,200);assert.equal(r.data.cases[0].applicantName,'Test Kandidaat');
  assert.equal(r.data.cases[0].quizSummary,null);
  assert.equal(r.data.cases[0].trainingWilling,false);
  assert.equal(db.docs.has('bpd_personnel/'+id),false);
  assert.equal(db.docs.has('bpd_portal_users/'+id),false);
 });
});

test('Interview invitations are visible to candidates, private notes stay restricted',async()=>{
 const db=mockDb();
 await withServer(options({db}),async api=>{
  let r=await api('telemetry','POST',{discordId:id,totalPlaySeconds:40000,
   firstServerJoinAt:'2026-11-01T00:00:00.000Z'},secret);
  assert.equal(r.status,202);
  r=await api('submit','POST',{department:'depannage',
   motivation:'Ik wil graag voor de depannagedienst werken en relevante opleidingen volgen.'});
  assert.equal(r.status,201);
  const stored=db.docs.get('bpd_service_applications/depannage_'+id);
  assert.equal(stored.applicantAge,25);
  assert.equal(stored.followsYoungerLeader,true);
  assert.equal(stored.respectsHierarchy,true);
  assert.match(stored.introduction,/verantwoordelijkheid/);
  r=await api('depannage/'+id+'/decision','POST',{
   action:'start_review',reason:'Ik bekijk het dossier eerst',expectedRevision:1});
  assert.equal(r.status,200);assert.equal(r.data.status,'reviewing');
  const at='2026-12-01T19:00:00.000Z';
  r=await api('depannage/'+id+'/decision','POST',{
   action:'start_interview',reason:'Uitnodiging voor een persoonlijke gespreksronde',
   interviewAt:at,interviewChannel:'Discord – wachtkamer',
   expectedRevision:2});
  assert.equal(r.status,200);assert.equal(r.data.status,'interview');
  r=await api('me');
  assert.equal(r.status,200);assert.equal(r.data.cases[0].status,'interview');
  assert.equal(r.data.cases[0].interviewAt,at);
  assert.equal(r.data.cases[0].interviewChannel,'Discord – wachtkamer');
  assert.equal(r.data.cases[0].applicantAge,undefined);
  assert.equal(r.data.cases[0].interviewNotes,undefined);
  r=await api('depannage/'+id+'/decision','POST',{
   action:'complete_interview',
   reason:'Interne evaluatie: kandidaat communiceert rustig, opvolging aanbevolen.',
   expectedRevision:3});
  assert.equal(r.status,200);assert.equal(r.data.status,'reviewing');
  r=await api('me');
  assert.equal(r.status,200);
  assert.equal(r.data.cases[0].interviewNotes,undefined);
  assert.doesNotMatch(JSON.stringify(r.data),/Interne evaluatie/);
  r=await api('review?dept=depannage');
  assert.equal(r.status,200);
  assert.match(r.data.cases[0].interviewNotes,/Interne evaluatie/);
  assert.equal(r.data.cases[0].applicantAge,25);
  assert.equal(r.data.cases[0].followsYoungerLeader,true);
  r=await api('depannage/'+id+'/decision','POST',{
   action:'accept',reason:'Kandidaat kan naar gecontroleerde instroom',
   expectedRevision:4});
  assert.equal(r.status,200);assert.equal(r.data.status,'accepted');
  assert.equal(db.docs.has('bpd_personnel/'+id),false);
  assert.equal([...db.docs.values()].filter(x=>x.action==='start_interview').length,1);
  assert.equal([...db.docs.values()].filter(x=>x.action==='complete_interview').length,1);
 });
});

test('MOTARD instructor reviews only own specialization; role removal revokes access',async()=>{
 const db=mockDb();
 const instructor={uid:'discord:'+officer,discordId:officer,role:'basiskader',
  departments:['politie'],departmentRoles:{politie:'basiskader'}};
 const ownRecord={department:'politie',track:'politie_motard',discordId:id,
  status:'submitted',revision:1,createdAt:now.toISOString(),applicantName:'MOTARD kandidaat'};
 db.docs.set('bpd_service_applications/politie_motard_'+id,ownRecord);
 db.docs.set('bpd_service_applications/politie_k9_'+id,{...ownRecord,track:'politie_k9'});
 db.docs.set('bpd_service_applications/politie_motard_'+officer,{...ownRecord,discordId:officer});
 let currentRoles=['1359656762289946755'];
 const opts=options({db,getActor:()=>instructor});
 opts.getSnapshot=async()=>({stale:false,data:[{dept:'politie',personId:officer,call:'303',status:'ACTIEF'}]});
 opts.verifyInstructorRoles=async()=>({status:'ok',roleIds:currentRoles});
 await withServer(opts,async api=>{
  let r=await api('review?dept=politie');
  assert.equal(r.status,200);assert.equal(r.data.instructorTrack,'politie_motard');
  assert.equal(r.data.canDecide,true);assert.equal(r.data.canOverride,false);
  assert.deepEqual(r.data.cases.map(x=>x.track),['politie_motard']);
  r=await api('review?dept=politie&discordId='+id);
  assert.deepEqual(r.data.cases.map(x=>x.track),['politie_motard']);
  r=await api('review?dept=politie&discordId='+officer);
  assert.deepEqual(r.data.cases,[]);
  r=await api('politie_k9/'+id+'/history');
  assert.equal(r.status,403);
  r=await api('politie_motard/'+officer+'/history');
  assert.equal(r.status,403);
  r=await api('review?dept=brandweer');
  assert.equal(r.status,403);
  r=await api('openings?track=politie_motard');
  assert.equal(r.status,403);
  const review={action:'start_review',reason:'Ik behandel deze MOTARD-sollicitatie',expectedRevision:1};
  r=await api('politie_k9/'+id+'/decision','POST',review);
  assert.equal(r.status,403);
  r=await api('politie_motard/'+officer+'/decision','POST',review);
  assert.equal(r.status,403);
  r=await api('politie_motard/'+id+'/decision','POST',review);
  assert.equal(r.status,200);
  r=await api('politie_motard/'+id+'/decision','POST',{
    action:'accept',reason:'Kandidaat aanvaard voor opleiding',expectedRevision:2});
  assert.equal(r.status,200);assert.equal(r.data.personnelCreated,false);
  assert.equal(r.data.discordRolesChanged,false);
  r=await api('politie_motard/'+id+'/override','POST',{
    targetStatus:'rejected',reason:'Onbevoegde override van de instructeur',expectedRevision:3});
  assert.equal(r.status,403);
  currentRoles=[];
  r=await api('review?dept=politie');
  assert.equal(r.status,403);
  assert.equal(db.docs.get('bpd_service_applications/politie_k9_'+id).status,'submitted');
 });
});

test('TESTMODUS is independent of real openings, restricted to verified police OK/KL and never persists',async()=>{
 const db=mockDb();let reviewer={uid:'discord:'+officer,discordId:officer,role:'officierenkader',
  departments:['politie'],departmentRoles:{politie:'officierenkader'},discordPoliceRank:'officierenkader'};
 const opt=options({active:false,db,getActor:()=>reviewer});
 // Any accidental database access must break the simulation test.
 opt.dbFactory=()=>{throw Error('Sandbox must not access application storage')};
 opt.getSnapshot=async()=>{throw Error('Sandbox must not use a personnel roster')};
 const valid=reviewer;
 await withServer(opt,async api=>{
  let r=await api('test-mode');
  assert.equal(r.status,200);assert.equal(r.data.simulation,true);
  assert.equal(r.data.scenarios.length,11);
  const simulate=(scenario,history=[])=>api('test-mode','POST',{scenario,history});
  const step=action=>({action,reason:'Fictieve testbeslissing voor dit scenario.'});
  for(const scenario of ['low_hours','low_days','unverified','closed','duplicate']){
   r=await simulate(scenario);assert.equal(r.status,200);assert.equal(r.data.status,'blocked');
   assert.equal(r.data.actions.length,0);assert.equal(r.data.persisted,false);
  }
  r=await simulate('no_training');assert.equal(r.data.status,'rejected');assert.equal(r.data.candidate.quizScore,null);
  r=await simulate('low_quiz');assert.equal(r.data.status,'submitted');assert.ok(r.data.candidate.quizScore<4);
  r=await simulate('hierarchy');assert.equal(r.data.status,'submitted');assert.equal(r.data.candidate.respectsHierarchy,false);
  r=await simulate('regular',[step('start_review'),{...step('start_interview'),interviewAt:'2026-12-03T10:00:00Z',interviewChannel:'TEST'},step('complete_interview'),step('accept_conditional')]);
  assert.equal(r.status,200);assert.equal(r.data.status,'conditional');assert.equal(r.data.projected.specialty,'Nee');
  const accepted=[step('start_review'),step('accept_conditional'),step('accept')];
  r=await simulate('regular',accepted);assert.equal(r.data.status,'accepted');assert.equal(r.data.projected.specialty,'Stage');
  r=await simulate('regular',[...accepted,step('training_fail')]);assert.equal(r.data.projected.specialty,'Stage');
  r=await simulate('regular',[...accepted,step('training_pass')]);assert.equal(r.data.projected.specialty,'Ja');
  for(const exit of ['voluntary','dismissed']){
   r=await simulate('regular',[...accepted,step('training_pass'),step(exit)]);
   assert.equal(r.data.projected.specialty,'Nee');assert.equal(r.data.projected.pathway,'Afgesloten');
  }
  r=await simulate('regular',[...accepted,step('override_reject')]);assert.equal(r.data.status,'rejected');assert.equal(r.data.projected.specialty,'Nee');
  r=await simulate('regular',[step('withdraw')]);assert.equal(r.data.status,'withdrawn');
  for(const scenario of ['already_qualified','restricted']){
   r=await simulate(scenario,[step('start_review'),step('accept')]);assert.equal(r.status,409);
  }
  r=await simulate('regular',[step('accept')]);assert.equal(r.status,409);
  r=await api('test-mode','POST',{scenario:'regular',history:[],discordId:id});assert.equal(r.status,400);
  for(const deniedActor of [leader,{...valid,discordPoliceRank:null},{...valid,portalTechnicalMode:true},{...valid,portalDeveloperReadOnly:true},{...valid,role:'middenkader',departmentRoles:{politie:'middenkader'}}]){
   reviewer=deniedActor;
   assert.equal((await api('test-mode')).status,403);
   assert.equal((await simulate('regular')).status,403);
  }
  reviewer={...valid,role:'korpsleiding',departmentRoles:{politie:'korpsleiding'},discordPoliceRank:'korpsleiding'};
  assert.equal((await api('test-mode')).status,200);
 });
 assert.equal(db.docs.size,0);
});

test('elapsed time and AI self-disclosure are confined to authorized reviewers',async()=>{
 const db=mockDb();let reviewer=leader;
 const opts=options({db,getActor:()=>reviewer});
 let time=now;opts.now=()=>time;
 await withServer(opts,async api=>{
  const before=db.docs.size;
  let r=await api('form-timer','POST',{track:'ambulance'});
  assert.equal(r.status,409);
  r=await api('form-timer','POST',{track:'depannage'});
  assert.equal(r.status,200);assert.equal(db.docs.size,before);
  assert.deepEqual(Object.keys(r.data),['token']);
  const formTimer=r.data.token;
  r=await api('telemetry','POST',{discordId:id,totalPlaySeconds:40000,
   firstServerJoinAt:'2026-11-01T00:00:00.000Z'},secret);
  assert.equal(r.status,202);
  time=new Date(now.valueOf()+103000);
  const payload={department:'depannage',formTimer,declaredAiUse:'language',
   motivation:'Ik wil de depannagedienst versterken en alle nodige opleidingen volgen.'};
  r=await api('submit','POST',{...payload,scenarioAnswer:'te kort'});
  assert.equal(r.status,400);
  r=await api('submit','POST',payload);
  assert.equal(r.status,201);
  for(const key of ['formElapsedSeconds','declaredAiUse','scenario','formTimer'])
   assert.equal(Object.hasOwn(r.data,key),false);
  r=await api('me');
  assert.equal(r.status,200);
  for(const key of ['formElapsedSeconds','declaredAiUse','scenario','formTimer'])
   assert.equal(Object.hasOwn(r.data.cases[0],key),false);
  r=await api('review?dept=depannage');
  assert.equal(r.data.cases[0].formElapsedSeconds,103);
  assert.equal(r.data.cases[0].declaredAiUse,'language');
  assert.match(r.data.cases[0].scenario.answer,/ploeg/);
  assert.equal(Object.hasOwn(r.data.cases[0],'formTimer'),false);
  r=await api('review?dept=depannage&discordId='+id);
  assert.equal(r.data.cases[0].formElapsedSeconds,103);
  reviewer={...leader,departments:['brandweer'],departmentRoles:{brandweer:'officierenkader'}};
  r=await api('review?dept=depannage');
  assert.equal(r.status,403);
 });
});

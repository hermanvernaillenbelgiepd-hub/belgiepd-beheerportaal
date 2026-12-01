import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {once} from 'node:events';
import {installDossierGrantRoutes} from '../src/dossier-grant-routes.js';
import {DOSSIER_GRANT_COLLECTION,DOSSIER_GRANT_REQUESTS} from '../src/dossier-grants.js';

const candidateId='111111111111111111',leaderId='222222222222222222',
 otherId='333333333333333333';
const candidate={uid:'discord:'+candidateId,discordId:candidateId,role:'basiskader',
 departments:['politie'],departmentRoles:{politie:'basiskader'}};
const leader={uid:'discord:'+leaderId,discordId:leaderId,role:'korpsleiding',
 departments:['politie'],departmentRoles:{politie:'korpsleiding'},discordPoliceRank:'korpsleiding'};
const other={uid:'discord:'+otherId,discordId:otherId,role:'basiskader',
 departments:['politie'],departmentRoles:{politie:'basiskader'}};

function mockDb(){
 const docs=new Map(),seq=new Map();
 function snapshot(key){
  return {id:key.split('/').at(-1),exists:docs.has(key),
   data:()=>docs.get(key),get:field=>docs.get(key)?.[field]};
 }
 function makeDoc(key){return {path:key,
  get:async()=>snapshot(key),
  collection:name=>makeCollection(key+'/'+name)}}
 function makeCollection(path){
  return {doc(id){
    if(!id){const n=(seq.get(path)||0)+1;seq.set(path,n);id='auto-'+n}
    return makeDoc(path+'/'+id);
   },limit(max){return {async get(){
    const matches=[...docs.keys()].filter(k=>
     k.startsWith(path+'/')&&!k.slice(path.length+1).includes('/')).slice(0,max);
    return {size:matches.length,docs:matches.map(snapshot)};
   }};
   }};
 }
 return {docs,collection:makeCollection,async runTransaction(fn){
  return fn({
   get:async ref=>snapshot(ref.path),
   create(ref,data){assert.equal(docs.has(ref.path),false);docs.set(ref.path,data)},
   update(ref,data){assert.equal(docs.has(ref.path),true);
    docs.set(ref.path,{...docs.get(ref.path),...data})},
   set(ref,data){docs.set(ref.path,data)}
  });
 }};
}
async function withServer(run){
 const db=mockDb();
 for(const actor of [candidate,leader,other]){
  db.docs.set('bpd_portal_users/'+actor.discordId,{
   discordId:actor.discordId,status:'approved',role:actor.role,
   departments:['politie'],departmentRoles:{politie:actor.role},username:'Test-lid'});
 }
 const app=express();app.use(express.json({limit:'5kb'}));
 const requireUser=(req,res,next)=>{
  req.bpd={candidate,leader,other}[req.get('X-Actor')||'candidate'];
  if(!req.bpd)return res.status(401).json({error:'Not authenticated'});
  next();
 };
 installDossierGrantRoutes(app,{requireUser,accessList:()=>({}),db:()=>db});
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');
 const base='http://127.0.0.1:'+server.address().port;
 const api=async(path,{actor='candidate',method='GET',body}={})=>{
  const response=await fetch(base+path,{method,headers:{'X-Actor':actor,
   ...(body?{'Content-Type':'application/json'}:{})},
   ...(body?{body:JSON.stringify(body)}:{})});
  return {status:response.status,data:await response.json().catch(()=>({}))};
 };
 try{await run(api,db)}finally{await new Promise(ok=>server.close(ok))}
}

test('Own dossier requests never grant rights until independent approval, and always audit',async()=>{
 await withServer(async(api,db)=>{
  const path='/api/dossier-grants/requests';
  const ask={dept:'politie',level:'manage',reason:'Ik wil mijn politiedossiers kunnen aanvullen'};
  let res=await api(path,{method:'POST',body:{...ask,discordId:otherId}});
  assert.equal(res.status,400,'Requester cannot select somebody elses Discord ID');
  res=await api(path,{method:'POST',body:ask});
  assert.equal(res.status,201);assert.equal(res.data.rightsChanged,false);
  const ownKey='politie_'+candidateId;
  assert.equal(db.docs.get(DOSSIER_GRANT_REQUESTS+'/'+ownKey).status,'pending');
  assert.equal(db.docs.has(DOSSIER_GRANT_COLLECTION+'/'+ownKey),false,
   'Submitting a request may not enable any dossier right');
  res=await api(path,{method:'POST',body:ask});
  assert.equal(res.status,409);
  res=await api(path);
  assert.equal(res.status,200);assert.equal(res.data.requests.length,1);
  assert.equal(res.data.requests[0].canDecide,false);
  res=await api(path,{actor:'other'});
  assert.equal(res.status,200);assert.equal(res.data.requests.length,0,
   'A regular member cannot read somebody elses dossier request');
  res=await api(path+'/politie/'+candidateId+'/decision',
   {method:'POST',body:{decision:'approved',reason:'Eigen verzoek goedkeuren'}});
  assert.equal(res.status,403);
  res=await api(path+'/politie/'+candidateId+'/decision',
   {actor:'leader',method:'POST',body:{decision:'approved',
    reason:'Bevoegde Korpsleiding heeft de aanvraag gecontroleerd'}});
  assert.equal(res.status,200);assert.equal(res.data.rightsChanged,true);
  assert.equal(db.docs.get(DOSSIER_GRANT_COLLECTION+'/'+ownKey).status,'active');
  assert.equal(db.docs.get(DOSSIER_GRANT_COLLECTION+'/'+ownKey).level,'manage');
  assert.equal(db.docs.get(DOSSIER_GRANT_REQUESTS+'/'+ownKey).status,'approved');
  assert.equal(db.docs.get(DOSSIER_GRANT_REQUESTS+'/'+ownKey).decidedBy,leader.uid);
  assert.equal([...db.docs.values()].some(d=>d.action==='self_requested'),true);
  assert.equal([...db.docs.values()].some(d=>d.action==='approved'),true);
  res=await api(path+'/politie/'+candidateId+'/decision',
   {actor:'leader',method:'POST',body:{decision:'approved',reason:'Opnieuw beslissen'}});
  assert.equal(res.status,409,'Same approval cannot be repeated');
 });
});
test('Rejecting a request logs the decision without granting any rights',async()=>{
 await withServer(async(api,db)=>{
  const path='/api/dossier-grants/requests';
  let res=await api(path,{method:'POST',body:{dept:'politie',
   level:'full',reason:'Ik wil toegang tot politieopleidingen en dossiers'}});
  assert.equal(res.status,201);
  res=await api(path+'/politie/'+candidateId+'/decision',
   {actor:'leader',method:'POST',body:{decision:'rejected',
    reason:'Voor deze bevoegdheid is eerst een opleiding vereist'}});
  assert.equal(res.status,200);
  assert.equal(db.docs.has(DOSSIER_GRANT_COLLECTION+'/politie_'+candidateId),false);
  assert.equal(db.docs.get(DOSSIER_GRANT_REQUESTS+'/politie_'+candidateId).status,'rejected');
  res=await api('/api/dossier-grants/requests',{actor:'leader'});
  assert.equal(res.status,200);assert.equal(res.data.requests[0].status,'rejected');
 });
});

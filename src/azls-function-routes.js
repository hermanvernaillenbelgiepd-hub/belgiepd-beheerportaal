import {getFirestore,FieldValue} from 'firebase-admin/firestore';
import {personnelDataEnabled,CREATED_PERSONNEL_COLLECTION} from './personnel-create.js';
import {PERSONNEL_EDITS_COLLECTION,personnelCallClaimId,validPersonnelKey} from './personnel-editor-policy.js';
import {PERSONNEL_PRIMARY_COLLECTION} from './personnel-primary-source.js';
import {PERSONNEL_LIFECYCLE_COLLECTION} from './personnel-lifecycle-policy.js';
import {DC_TRANSFER_ALIASES,DC_TRANSFER_TARGETS} from './dc-id-transfer-policy.js';
import {PERSONNEL_ACTIVITY_COLLECTION} from './personnel-activity.js';
import {brusselsEventDate} from './personnel-event-date.js';
import {azlsFunctionChoices,canChangeAzlsFunction,validateAzlsChange,azlsTrainingMatches,azlsCallKey,azlsRoleReview,azlsRegistrationChoices,suggestAzlsCall,azlsTrainingEvidence} from './azls-function-policy.js';
import {inspectCallReservation,assignCallReservation,prepareCallRelease,releasePreparedCallClaims} from './personnel-call-ownership.js';
const fail=(status,message)=>Object.assign(Error(message),{status});
export function azlsChangesEnabled(env=process.env){
 return personnelDataEnabled(env)&&env.BPD_ENABLE_PERSONNEL_WRITES==='true'&&
  env.BPD_PERSONNEL_OVERRIDES_ACTIVE==='true'&&env.BPD_ENABLE_AZLS_FUNCTION_CHANGES==='true';
}
export async function saveAzlsFunction(db,roster,subject,input,actor){
 const dept='ambulance',id=subject.personId,key=dept+'_'+id;
 if(!canChangeAzlsFunction(actor,subject))throw fail(403,'Geen bevoegdheid');
 const change=validateAzlsChange(input,subject,actor);
 if(roster.some(p=>p.dept===dept&&p.personId!==id&&!['archived','pending'].includes(p.lifecycleState)&&azlsCallKey(p.call)===azlsCallKey(change.newCall)))
  throw fail(409,'Roepnummer reeds in gebruik');
 const ref=db.collection(PERSONNEL_EDITS_COLLECTION).doc(key);
 const primary=db.collection(PERSONNEL_PRIMARY_COLLECTION).doc(key);
 const created=db.collection(CREATED_PERSONNEL_COLLECTION).doc(key);
 const life=db.collection(PERSONNEL_LIFECYCLE_COLLECTION).doc(key);
 const alias=db.collection(DC_TRANSFER_ALIASES).doc(id),target=db.collection(DC_TRANSFER_TARGETS).doc(id);
 const cases=db.collection('bpd_cases').doc(key),entry=cases.collection('entries').doc();
 const legacy=change.trainingId?.startsWith('case_')===true;
 const training=change.trainingId?(legacy?cases.collection('entries').doc(change.trainingId.slice(5)):
  db.collection('bpd_training').doc(key).collection('records').doc(change.trainingId)):null;
 const roleReview=db.collection('bpd_azls_role_reviews').doc(key);
 const personalNotice=db.collection('bpd_azls_function_notices').doc(id).collection('events').doc();
 return db.runTransaction(async tx=>{
  const [e,b,c,l,a,t,course,review]=await Promise.all([ref,primary,created,life,alias,target].map(x=>tx.get(x)).concat(training?[tx.get(training)]:[Promise.resolve(null)],[tx.get(roleReview)]));
  const saved=e.data()||{},source=b.data()||c.data();
  if(!source||b.exists&&c.exists||a.exists||t.exists||['archived','pending'].includes(l.get('state')))
    throw fail(409,'Personeelsidentiteit vereist controle');
  if((saved.revision||0)!==change.expectedRevision||
    (saved.approvedRankEdit===true?saved.rank:source.rank)!==subject.rank||
    (l.get('reentryCall')||saved.call||source.call)!==subject.call)
    throw fail(409,'Functie of roepnummer intussen gewijzigd');
  const currentStatus=saved.status??source.status??subject.status;
  if(/^(?:ontslag|ontslagen|verwijderd|geschorst|blacklisted)$/i.test(String(currentStatus||'').trim()))
    throw fail(409,'Personeelsstatus vereist kadercontrole');
  if(change.trainingId&&(!course?.exists||!azlsTrainingMatches(azlsTrainingEvidence(course.data(),legacy?'dossier':'register',course.id),change.next)))
    throw fail(409,'De opleiding is niet geslaagd of past niet bij de gekozen functie');
  // Shared canonical call lock protects concurrent manual intake and promotion.
  const reservation=await inspectCallReservation(tx,db,dept,change.newCall);
  if(reservation.blocked.some(d=>d.get('discordId')!==id))
    throw fail(409,'Roepnummer is gereserveerd');
  const release=await prepareCallRelease(tx,db,[subject]);
  const at=FieldValue.serverTimestamp(),revision=change.expectedRevision+1;
  const name=saved.name??subject.name,rank=change.next.rank,call=change.newCall;
  const status=/^in opleiding$/i.test(currentStatus)&&change.old.code==='STAG'&&change.next.code==='AMB'?'ACTIEF':currentStatus;
  tx.set(ref,{...saved,dept,discordId:id,name,call,rank,status,approvedRankEdit:true,revision,
    updatedAt:at,updatedByUid:actor.uid,updatedByDiscordId:actor.discordId});
  if(l.get('reentryCall'))tx.update(l.ref,{reentryCall:call});
  assignCallReservation(tx,db,{...reservation,blocked:[]},dept,call,id,{updatedAt:at});
  releasePreparedCallClaims(tx,release.filter(x=>!reservation.docs.some(d=>d.ref.path===x.path)));
  const by={discordId:actor.discordId,name:actor.name||'Bevoegd kader',call:actor.call||''};
  const details=change.movement+': '+subject.rank+' ('+subject.call+') → '+rank+' ('+call+'). '+change.reason;
  tx.create(ref.collection('audit').doc(),{action:'azls_function_change',previousRank:subject.rank,newRank:rank,previousCall:subject.call,newCall:call,reason:change.reason,trainingId:change.trainingId,revision,actorUid:actor.uid,actorDiscordId:actor.discordId,at});
  tx.set(cases,{dept,discordId:id,name,rank,call,updatedAt:at},{merge:true});
  tx.create(entry,{type:'personeelsbeweging',reportCategory:'personeelsbeweging',source:'azls-function-change',dept,subjectDiscordId:id,subjectNameAtCreation:name,subjectCallAtCreation:subject.call,subjectRankAtCreation:subject.rank,eventDate:brusselsEventDate(),movement:change.movement,previousRank:subject.rank,newRank:rank,previousCall:subject.call,newCall:call,trainingId:change.trainingId,details,registeredBy:by,createdAt:at,modifiedAt:null});
  tx.create(db.collection(PERSONNEL_ACTIVITY_COLLECTION).doc(),{type:change.movement==='Promotie'?'promotion':change.movement==='Degradatie'?'demotion':'rank_changed',dept,discordId:id,name,before:subject.rank,after:rank,previousCall:subject.call,newCall:call,dossierCaseLogged:true,reason:change.reason,actorDiscordId:actor.discordId,at});
  tx.create(db.collection('bpd_notices').doc(dept).collection('events').doc(),{caseId:key,entryId:entry.id,type:'personeelsbeweging',dept,createdAt:at});
  tx.set(roleReview,{...azlsRoleReview(change.next),dept,discordId:id,rank,call,revision,updatedAt:at,previousStatus:review.get('status')||null});
  tx.create(personalNotice,{dept,discordId:id,rank,call,movement:change.movement,previousRank:subject.rank,previousCall:subject.call,createdAt:at});
  return {saved:true,rank,call,status,revision,movement:change.movement,discordRolesChanged:false,discordRoleReview:'pending_review'};
 });
}
export function installAzlsFunctionRoutes(app,{requireUser,getSnapshot}){
 const respond=(res,e)=>res.status(e.status||503).json({error:e.status?e.message:'Functiewijziging tijdelijk niet beschikbaar'});
 async function context(req){
  if(!validPersonnelKey('ambulance',req.params.discordId))throw fail(400,'Ongeldige personeelsfiche');
  const snap=await getSnapshot({forceRefresh:true,includeArchived:true});
  const fixture=process.env.BPD_TEST_FIXTURES==='true'&&process.env.FIREBASE_PROJECT_ID==='belgiepd-test';
  if(snap.stale||!fixture&&snap.source!=='firestore-primary')throw fail(503,'Primaire personeelsbron ontbreekt');
  const matches=snap.data.filter(p=>p.dept==='ambulance'&&p.personId===req.params.discordId);
  if(matches.length!==1||!canChangeAzlsFunction(req.bpd,matches[0]))throw fail(403,'Geen toegang tot functiewijziging');
  return {snap,subject:matches[0]};
 }
 app.get('/api/personnel/ambulance/:discordId/azls-function',requireUser,async(req,res)=>{
  try{
   if(!azlsChangesEnabled())throw fail(503,'AZLS-functiewijzigingen staan uit');
   const {subject,snap}=await context(req),db=getFirestore(),key='ambulance_'+subject.personId;
   const [training,legacy,review]=await Promise.all([
    db.collection('bpd_training').doc(key).collection('records').limit(301).get(),
    db.collection('bpd_cases').doc(key).collection('entries').where('type','==','opleiding').limit(301).get(),
    db.collection('bpd_azls_role_reviews').doc(key).get()]);
   if(training.size>300||legacy.size>300)throw fail(503,'Te veel resultaten; controleer de opleiding');
   const evidence=[...training.docs.map(d=>azlsTrainingEvidence(d.data(),'register',d.id)),
    ...legacy.docs.map(d=>azlsTrainingEvidence(d.data(),'dossier',d.id))].filter(Boolean);
   res.set('Cache-Control','private, no-store');
   const choices=azlsRegistrationChoices(req.bpd,subject);
   let suggestedCall=null;
   if(req.query.newFunction!==undefined){
    if(!choices.some(x=>x.code===req.query.newFunction))throw fail(400,'Ongeldige functie');
    const claims=await db.collection('bpd_personnel_call_claims').where('dept','==','ambulance').limit(1001).get();
    if(claims.size>1000)throw fail(503,'Roepnummercontrole onvolledig');
    suggestedCall=suggestAzlsCall(subject,req.query.newFunction,snap.data,claims.docs.map(d=>d.data()));
   }
   return res.json({choices,training:evidence.map(d=>({id:d.evidenceId,name:String(d.courseName||'').slice(0,120),date:d.eventDate||null,
     functions:choices.filter(x=>azlsTrainingMatches(d,x)).map(x=>x.code)})),
    trainingSummary:{registered:training.size,passed:evidence.length,dossierNotesWithoutResult:legacy.docs.filter(d=>!azlsTrainingEvidence(d.data(),'dossier',d.id)).length},suggestedCall,roleReview:review.get('status')||null});
  }catch(e){return respond(res,e)}
 });
 app.post('/api/personnel/ambulance/:discordId/azls-function',requireUser,async(req,res)=>{
  try{
   if(!azlsChangesEnabled())throw fail(503,'AZLS-functiewijzigingen staan uit');
   const {snap,subject}=await context(req);
   try{validateAzlsChange(req.body,subject,req.bpd)}catch(e){throw fail(400,e.message)}
   const result=await saveAzlsFunction(getFirestore(),snap.data,subject,req.body,req.bpd);
   return res.json(result);
  }catch(e){return respond(res,e)}
 });
}

// Native, atomic fixed callsign approval. Sheets remain an immutable backup.
import {FieldValue} from 'firebase-admin/firestore';
import {isDiscordId,temporaryPoliceCall} from './callsign-utils.js';
import {readPoliceCallOccupation} from './police-call-availability.js';
import {PERSONNEL_EDITS_COLLECTION} from './personnel-editor-policy.js';
import {CREATED_PERSONNEL_COLLECTION,personnelCreationEnabled} from './personnel-create.js';
import {PERSONNEL_PRIMARY_COLLECTION} from './personnel-primary-source.js';
import {PERSONNEL_LIFECYCLE_COLLECTION} from './personnel-lifecycle-policy.js';
import {DC_TRANSFER_ALIASES,DC_TRANSFER_TARGETS} from './dc-id-transfer-policy.js';
import {PERSONNEL_IDENTITY_NAMES,normalizedIdentityName} from './personnel-identity-policy.js';
import {activeCallPersonnel,sameServiceCall,inspectCallReservation,assignCallReservation,prepareCallRelease,releasePreparedCallClaims} from './personnel-call-ownership.js';
import {reservePoliceSeriesWithinTransaction} from './police-series-store.js';
import {initialFixedCallSpecialties,PERSONNEL_SPECIALIZATIONS_COLLECTION} from './specialization-policy.js';
import {focusRankCode} from './focus-roster-policy.js';
import {brusselsDay} from './activity-return-policy.js';

const fail=(status,message)=>Object.assign(Error(message),{status});
const blocked=p=>['archived','pending'].includes(p?.lifecycleState)||
 /^(?:ontslag|ontslagen|verwijderd|geschorst|blacklisted)$/i.test(String(p?.status||'').trim());
export function nativeCallsignReady(env){
 return env.BPD_ENABLE_NATIVE_CALLSIGN_APPROVAL==='true'&&
  personnelCreationEnabled(env)&&env.BPD_PERSONNEL_OVERRIDES_ACTIVE==='true';
}
export function nativeCallsignSubject(records,request){
 if(!Array.isArray(records)||!isDiscordId(request?.discordId))
  throw fail(400,'Ongeldige aanvraagidentiteit');
 const id=request.discordId,police=records.filter(p=>p.dept==='politie');
 const matches=police.filter(p=>p.personId===id);
 if(matches.length>1||matches.some(blocked))
  throw fail(409,'Bestaande identiteit vereist kadercontrole');
 const subject=matches[0]||null;
 const name=String(subject?.name||request.name||'').trim();
 if(name.length<2||name.length>120||/[<>\x00-\x1f\x7f]/.test(name))
  throw fail(409,'Ongeldige personeelsnaam');
 if(!subject&&police.some(p=>blocked(p)&&normalizedIdentityName(p.name)===normalizedIdentityName(name)))
  throw fail(409,'Mogelijk eerder dossier; controleer DC-ID-overdracht of herinstroom');
 const temporaryCall=subject?temporaryPoliceCall(subject.call):temporaryPoliceCall(request.temporaryCall);
 if(subject&&(!temporaryCall||focusRankCode(subject.rank)!=='AP'))
  throw fail(409,'Personeelslid heeft al een vast nummer of een afwijkende rang');
 if(request.temporaryCall&&(!temporaryPoliceCall(request.temporaryCall)||
  temporaryPoliceCall(request.temporaryCall)!==temporaryCall))
  throw fail(409,'Tijdelijk roepnummer wijkt af van het dossier');
 if(temporaryCall&&activeCallPersonnel(police).some(p=>p.personId!==id&&sameServiceCall('politie',p.call,temporaryCall)))
  throw fail(409,'Tijdelijk roepnummer is in gebruik door een andere identiteit');
 return {subject,name,temporaryCall};
}
export function selectNativeCall(occupation,preferred){
 if(preferred!==undefined&&preferred!==null&&String(preferred).trim()!==''){
  const value=Number(preferred);
  if(!Number.isInteger(value)||value<200||value>299||occupation.occupied.has(value))
   throw fail(409,'Gevraagd roepnummer is niet vrij in de 200-reeks');
  return value;
 }
 if(occupation.suggested===null||occupation.suggested===undefined)
  throw fail(409,'Geen vrij roepnummer in de 200-reeks');
 return occupation.suggested;
}
export async function planNativeCallsign(db,snapshot,request,preferred,env=process.env){
 if(snapshot?.stale!==false||(! (env.BPD_TEST_FIXTURES==='true'&&env.FIREBASE_PROJECT_ID==='belgiepd-test')&&snapshot.source!=='firestore-primary'))
  throw fail(503,'Gevalideerde primaire personeelsbron ontbreekt');
 const {subject,name,temporaryCall}=nativeCallsignSubject(snapshot.data,request);
 const occupation=await readPoliceCallOccupation(snapshot.data,db);
 return {call:selectNativeCall(occupation,preferred),discordId:request.discordId,name,
  temporaryCall,rank:subject?.rank||'Agent',source:'firestore',
  internalLink:'/personeelsbeheer.html?dept=politie&discordId='+encodeURIComponent(request.discordId)};
}
export async function approveNativeCallsign(db,snapshot,request,plan,actor,actorUid){
 const {subject,name,temporaryCall}=nativeCallsignSubject(snapshot.data,request);
 const id=plan.discordId,key='politie_'+id,call=String(plan.call);
 if(id!==request.discordId||!/^2\d{2}$/.test(call)||actor.discordId===id)
  throw fail(409,'Ongeldige toekenning');
 const ref=db.collection('bpd_callsign_requests').doc(id);
 const created=db.collection(CREATED_PERSONNEL_COLLECTION).doc(key);
 const base=db.collection(PERSONNEL_PRIMARY_COLLECTION).doc(key);
 const edit=db.collection(PERSONNEL_EDITS_COLLECTION).doc(key);
 const life=db.collection(PERSONNEL_LIFECYCLE_COLLECTION).doc(key);
 const alias=db.collection(DC_TRANSFER_ALIASES).doc(id);
 const target=db.collection(DC_TRANSFER_TARGETS).doc(id);
 const account=db.collection('bpd_portal_users').doc(id);
 const identity=db.collection(PERSONNEL_IDENTITY_NAMES).doc(id);
 const specialty=db.collection(PERSONNEL_SPECIALIZATIONS_COLLECTION).doc(key);
 const cases=db.collection('bpd_cases').doc(key);
 const temp=temporaryCall?db.collection('bpd_temporary_call_reservations').doc(temporaryCall):null;
 return db.runTransaction(async tx=>{
  const [pending,c,b,e,l,a,t,u,n,sp,oldTemp]=await Promise.all(
   [ref,created,base,edit,life,alias,target,account,identity,specialty].map(r=>tx.get(r))
    .concat(temp?[tx.get(temp)]:[Promise.resolve(null)]));
  const req=pending.data();
  if(!pending.exists||req.status!=='verified'||req.discordId!==id||req.verification?.eligible!==true||
    req.verification?.hasFiveDays!==true||req.verification?.hasTenHours!==true||
    String(req.temporaryCall||'')!==String(request.temporaryCall||''))
   throw fail(409,'Aanvraag of verificatie is intussen gewijzigd');
  if(['archived','pending'].includes(l.get('state'))||a.exists||t.exists||u.get('status')==='blocked')
   throw fail(409,'Identiteit vereist herinstroomcontrole');
  if(c.exists&&b.exists)throw fail(409,'Dubbele personeelsbron');
  const persisted=b.data()||c.data();
  const prior=e.data();
  if(Boolean(subject)!==Boolean(persisted)&&!(subject&&!persisted&&snapshot.source!=='firestore-primary'))
   throw fail(409,'Personeelsfiche intussen gewijzigd');
  if(!subject&&e.exists)throw fail(409,'Bestaande personeelscorrectie vereist controle');
  if(subject){
   const currentCall=prior?.call??persisted?.call??subject.call;
   const rank=prior?.approvedRankEdit===true?prior.rank:(persisted?.rank??subject.rank);
   if(!sameServiceCall('politie',currentCall,temporaryCall)||focusRankCode(rank)!=='AP'||
    blocked({status:prior?.status??persisted?.status??subject.status}))
    throw fail(409,'Personeelsfiche is intussen gewijzigd');
  }
  if(oldTemp?.exists&&oldTemp.get('discordId')!==id)throw fail(409,'Tijdelijke reservering behoort toe aan andere identiteit');
  const reservation=await inspectCallReservation(tx,db,'politie',call);
  if(reservation.blocked.length)throw fail(409,'Vast roepnummer intussen bezet');
  const release=temporaryCall?await prepareCallRelease(tx,db,[{dept:'politie',personId:id,call:temporaryCall}]):[];
  // All reads above; series coordinator reads before its first write.
  const finalName=n.get('name')||prior?.name||name;
  const rawStatus=prior?.status??persisted?.status??subject?.status??'In opleiding';
  const status=/^in opleiding$/i.test(rawStatus)?'ACTIEF':rawStatus;
  const series=await reservePoliceSeriesWithinTransaction(tx,db,activeCallPersonnel(snapshot.data),
   {...subject,dept:'politie',personId:id,call,series:subject?.series||'Instroom'},
   {actorUid,actorDiscordId:actor.discordId,reason:'Eerste vast roepnummer via Firestore'});
  const at=FieldValue.serverTimestamp();
  if(!subject){
   tx.create(created,{dept:'politie',discordId:id,name:finalName,call,rank:'Agent',status,
    state:'linked',revision:0,entryRank:'Agent',exceptionalEntryRank:false,exceptionalEntryReason:null,
    createdAt:at,createdByUid:actorUid,createdByDiscordId:actor.discordId});
   tx.create(created.collection('audit').doc(),{action:'entry_rank',previousRank:null,newRank:'Agent',
    reason:'Eerste vaste roepnummertoekenning',actorUid,actorDiscordId:actor.discordId,at});
  }else{
   const revision=(Number.isSafeInteger(prior?.revision)?prior.revision:0)+1;
   tx.set(edit,{dept:'politie',discordId:id,name:finalName,call,status,revision,
    ...(prior?.approvedRankEdit===true?{rank:prior.rank,approvedRankEdit:true}:{}),
    updatedAt:at,updatedByUid:actorUid,updatedByDiscordId:actor.discordId});
   tx.create(edit.collection('audit').doc(),{action:'fixed_callsign_assigned',previous:{name:subject.name,call:subject.call,status:rawStatus},
    next:{name:finalName,call,status},revision,reason:'Goedgekeurde vaste roepnummeraanvraag',
    actorUid,actorDiscordId:actor.discordId,at});
  }
  assignCallReservation(tx,db,reservation,'politie',call,id,{updatedAt:at});
  releasePreparedCallClaims(tx,release);
  if(oldTemp?.exists)tx.delete(temp);
  const sync={call:plan.call,discordId:id,source:'firestore',internalLink:plan.internalLink};
  const defaults=initialFixedCallSpecialties({status:'approved',assignedCall:plan.call,discordId:id,sync});
  const values={...(sp.data()?.values||{})};
  const added=[];
  for(const [label,value] of Object.entries(defaults||{})){
   const old=values[label];
   if(old?.source==='manual'||old&&old.value!=null&&old.value!=='Niet ingevuld')continue;
   values[label]=value;added.push(label);
  }
  if(added.length){
   const revision=(Number.isSafeInteger(sp.get('revision'))?sp.get('revision'):0)+1;
   tx.set(specialty,{dept:'politie',discordId:id,revision,values,source:'approved_fixed_callsign',
    updatedAt:at,updatedByUid:actorUid,updatedByDiscordId:actor.discordId},{merge:true});
   for(const label of added)tx.create(specialty.collection('audit').doc(),{
    action:'initial_fixed_callsign_specialty',label,value:'Ja',source:'automatic',
    reason:'Automatisch bij vaste roepnummertoekenning',revision,actorUid,actorDiscordId:actor.discordId,at});
  }
  tx.update(ref,{status:'approved',name:finalName,assignedCall:plan.call,sync,selectedPlan:plan,
   approvedBy:actor,approvedUid:actorUid,syncedAt:at,updatedAt:at});
  tx.set(cases,{dept:'politie',discordId:id,name:finalName,call,rank:plan.rank,
   updatedAt:at},{merge:true});
  const entry=cases.collection('entries').doc();
  tx.create(entry,{type:'personeelsbeweging',reportCategory:'personeelsbeweging',
   movement:temporaryCall?'Tijdelijk naar vast roepnummer':'Eerste vaste roepnummertoekenning',
   dept:'politie',subjectDiscordId:id,subjectNameAtCreation:finalName,subjectCallAtCreation:call,
   eventDate:brusselsDay(),previousCall:temporaryCall||'',newCall:call,
   details:'Vast roepnummer: '+(temporaryCall||'—')+' → '+call+'. Zelfde dossier; geen graadpromotie.',
   registeredBy:actor,source:'approved_fixed_callsign',createdAt:at,modifiedAt:null});
  tx.create(db.collection('bpd_notices').doc('politie').collection('events').doc(),
   {type:'roepnummer_toegekend',dept:'politie',caseId:key,entryId:entry.id,createdAt:at});
  return {approved:true,...sync,series,seriesPending:false};
 });
}

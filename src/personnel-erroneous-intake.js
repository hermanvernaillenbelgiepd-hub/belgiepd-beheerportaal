// Voiding an erroneous manual temporary intake is not a resignation.
// Keep original records for technical audit, hide the roster record, and
// retire ONLY the automatically generated intake entry. Never change roles.
import {FieldValue} from 'firebase-admin/firestore';
import {CHECKRIDE_TRACKS} from './checkride-policy.js';
import {canGloballyArchivePersonnel} from './personnel-lifecycle-access.js';
import {canReadPersonnelSubject} from './personnel-editor-policy.js';
import {prepareCallRelease,releasePreparedCallClaims} from './personnel-call-ownership.js';
const ID=/^\d{15,22}$/;
const TEMP=/^1\d{2}$/;
const fail=(status,message)=>Object.assign(Error(message),{publicStatus:status});
export function canOfferVoidIntake(actor,person){
 return Boolean(person&&person.dept==='politie'&&person.createdInFirestore===true&&
  person.source==='firestore-created'&&TEMP.test(String(person.call||''))&&
  person.rank==='Agent'&&String(person.status||'').toLowerCase()==='in opleiding'&&
  !['archived','pending'].includes(person.lifecycleState)&&
  ID.test(String(person.personId||''))&&actor?.discordId!==person.personId&&
  actor?.uid==='discord:'+actor?.discordId&&actor?.portalDeveloperReadOnly!==true&&
  canReadPersonnelSubject(actor,person)&&
  (canGloballyArchivePersonnel(actor,person)||
   actor.portalTechnicalMode===true&&actor.profileTechnicalAvailable===true));
}
export function validateVoidIntake(body,id){
 if(!body||typeof body!=='object'||Array.isArray(body)||
    Object.keys(body).sort().join(',')!=='confirmDiscordId,expectedCall,reason'||
    !ID.test(id)||body.confirmDiscordId!==id||!TEMP.test(String(body.expectedCall||''))||
    typeof body.reason!=='string'||body.reason.trim().length<20||body.reason.trim().length>500||
    /[<>\x00-\x1f\x7f]/.test(body.reason))throw fail(400,'Bevestig het exacte DC-ID en roepnummer; motiveer met 20–500 tekens.');
 return {expectedCall:String(body.expectedCall),reason:body.reason.trim()};
}
export function isUnchangedManualIntake(record,event,caseRoot,entries,audits,{id,call}){
 return Boolean(record?.dept==='politie'&&record.discordId===id&&record.call===call&&record.rank==='Agent'&&
   record.state==='linked'&&record.status==='In opleiding'&&record.revision===0&&
   typeof record.createdByUid==='string'&&record.createdByUid.startsWith('discord:')&&
   event?.source==='cadre_temporary_intake'&&event.discordId===id&&event.call===call&&
   caseRoot?.createdFrom==='cadre_temporary_intake'&&caseRoot.discordId===id&&caseRoot.call===call&&
   entries.length===1&&entries[0].type==='personeelsbeweging'&&entries[0].movement==='Tijdelijke instroom'&&
   entries[0].source==='cadre_temporary_intake'&&entries[0].subjectDiscordId===id&&
   entries[0].subjectCallAtCreation===call&&entries[0].modifiedAt==null&&!entries[0].retired&&
   audits.length>=1&&audits.length<=2&&audits.some(e=>e.action==='entry_rank')&&
   audits.every(e=>['entry_rank','intake_eligibility_checked'].includes(e.action)));
}
export async function voidManualIntake(db,{actor,person,input}){
 const id=person.personId,key='politie_'+id,call=input.expectedCall;
 if(!canOfferVoidIntake(actor,person)||person.call!==call)throw fail(403,'Deze fiche is niet geschikt voor foutieve instroom wissen.');
 const ref=(c,k)=>db.collection(c).doc(k);
 const record=ref('bpd_personnel_created',key),event=ref('bpd_temporary_call_events','cadre-'+id);
 const cases=ref('bpd_cases',key),temp=ref('bpd_temporary_call_reservations',call);
 const audit= db.collection('bpd_erroneous_intake_audit').doc();
 const blockers=[
  ref('bpd_personnel_primary_baseline',key),ref('bpd_personnel_edits',key),
  ref('bpd_personnel_lifecycle',key),ref('bpd_personnel_specializations',key),
  ref('bpd_staff_dossiers',key),ref('bpd_portal_users',id),ref('bpd_discord_auth',id),
  ref('bpd_identity_transfers',id),ref('bpd_identity_transfer_targets',id),
  ref('bpd_personnel_identity_names',id),ref('bpd_police_series_assignments',id),
  ref('bpd_callsign_requests',id),
  ref('bpd_training',key).collection('records').limit(1),
  ref('bpd_staff_dossiers',key).collection('entries').limit(1),
  ref('bpd_staff_dossiers',key).collection('audit').limit(1),
  ref('bpd_case_links',key).collection('entries').limit(1),
  db.collection('bpd_basic_observations').where('subjectDiscordId','==',id).limit(1),
  db.collection('bpd_leave_requests').where('personDiscordId','==',id).limit(1),
  db.collection('bpd_training_requests').where('applicantDiscordId','==',id).limit(1),
  db.collection('bpd_personnel_activity_events').where('discordId','==',id).limit(1),
  db.collection('bpd_service_applications').where('discordId','==',id).limit(1),
  ...Object.keys(CHECKRIDE_TRACKS).map(track=>db.collection('bpd_checkride_tracks').doc(track).collection('evaluations').where('subjectDiscordId','==',id).limit(1))
 ];
 return db.runTransaction(async tx=>{
  const [r,e,c,t,entries,audits,notices,...other]=await Promise.all([
   record,event,cases,temp,cases.collection('entries').limit(2),record.collection('audit').limit(3),
   ref('bpd_notices','politie').collection('events').where('caseId','==',key).limit(20),
   ...blockers].map(x=>tx.get(x)));
  if(other.some(d=>d.exists===true||d.empty===false))throw fail(409,'Er zijn bestaande koppelingen of dossierregistraties. Wissen is geblokkeerd; laat de fiche afzonderlijk controleren.');
  if(!isUnchangedManualIntake(r.data(),e.data(),c.data(),entries.docs.map(d=>d.data()),audits.docs.map(d=>d.data()),{id,call}))
   throw fail(409,'Alleen een ongewijzigde manuele tijdelijke instroom zonder verdere historiek kan gewist worden.');
  const entry=entries.docs[0];
  if(notices.size>=20||notices.docs.some(d=>d.get('entryId')!==entry.id))
   throw fail(409,'Er zijn andere dossiermeldingen. Wissen is geblokkeerd.');
  if(t.exists&&t.get('discordId')!==id)throw fail(409,'Roepnummerreservering hoort bij een andere identiteit.');
  const claims=await prepareCallRelease(tx,db,[person]);
  const at=FieldValue.serverTimestamp();
  // Preserve the original registration and its audit. A void record cannot
  // become a normal roster record, is not a lifecycle archive, and cannot
  // be re-used by ordinary temporary intake.
  tx.update(record,{state:'void',voidedAt:at,voidedByUid:actor.uid,voidReason:input.reason});
  tx.update(entry.ref,{status:'verwijderd',retired:{at,reason:input.reason,byDiscordId:actor.discordId,source:'erroneous-intake'}});
  tx.update(event,{voided:true,voidedAt:at});
  releasePreparedCallClaims(tx,claims);
  if(t.exists)tx.delete(temp);
  for(const n of notices.docs)tx.delete(n.ref);
  tx.create(audit,{action:'void_erroneous_manual_intake',department:'politie',discordId:id,call,
    reason:input.reason,actorUid:actor.uid,actorDiscordId:actor.discordId,at,
    originalPersonnel:r.data(),originalIntakeEvent:e.data(),originalEntry:entry.data(),entryId:entry.id,
    originalNotices:notices.docs.map(n=>({id:n.id,data:n.data()})),releasedClaims:claims.map(x=>x.path)});
  return {voided:true,discordId:id,dept:'politie',call};
 });
}

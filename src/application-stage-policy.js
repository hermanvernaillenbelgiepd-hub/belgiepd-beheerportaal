// Explicit, opt-in application-to-training pilot. The specialty ledger is
// the only qualification source; admission is not a Discord-role grant.
import {FieldValue} from 'firebase-admin/firestore';
import {PERSONNEL_SPECIALIZATIONS_COLLECTION,specialtyWritesEnabled,publicSpecializations} from './specialization-policy.js';
import {PERSONNEL_ACTIVITY_COLLECTION} from './personnel-activity.js';
import {policeTrackEligibility} from './application-tracks-policy.js';
import {POLICE_APPLICATION_STAGE_MAPPINGS,policeApplicationRoles} from './specialty-role-presets.js';
export const APPLICATION_STAGE_TRACKS=POLICE_APPLICATION_STAGE_MAPPINGS;
const fail=(message,status=409)=>Object.assign(Error(message),{status});
export const applicationStageEnabled=(env,trackId='politie_motard')=>Boolean(env&&
 Object.hasOwn(APPLICATION_STAGE_TRACKS,trackId)&&specialtyWritesEnabled(env)&&
 (trackId==='politie_motard'?env.BPD_ENABLE_MOTARD_APPLICATION_STAGE==='true':env.BPD_ENABLE_POLICE_APPLICATION_STAGES==='true'));
const EMPTY=new Set(['Nee','Neen','Niet ingevuld','']);
export function stageEntry(key,acceptedAt){
 return {value:'Stage',source:'manual',applicationStage:{key,acceptedAt}};
}
export function applicationStageAt(entry,trackId='politie_motard'){
 const at=entry?.applicationStage?.acceptedAt;
 return typeof at==='string'&&Number.isFinite(Date.parse(at))&&
   typeof entry.applicationStage.key==='string'&&Object.hasOwn(APPLICATION_STAGE_TRACKS,trackId)&&entry.applicationStage.key.startsWith(trackId+'_')?at:null;
}
export function trainingAfterAdmission(record,acceptedAt,trackId='politie_motard'){
 const mapping=APPLICATION_STAGE_TRACKS[trackId];
 if(!mapping||!acceptedAt||!record||record.testRecord===true||record.status==='verwijderd'||record.department!==mapping.department||record.courseName!==mapping.course)return false;
 const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Brussels',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(acceptedAt));
 const created=record.createdAt?.toDate?.()||record.createdAt;
 const createdMs=created instanceof Date?created.getTime():typeof created==='string'?Date.parse(created):NaN;
 return typeof record.eventDate==='string'&&record.eventDate>=day&&Number.isFinite(createdMs)&&createdMs>=Date.parse(acceptedAt);
}
export function nextApplicationStage({entry,current,previousStatus,nextStatus,key,at}){
 if(previousStatus!=='accepted'&&nextStatus==='accepted'){
  // Do not re-grant an expressly removed/restricted or already held specialty.
  if((entry&&entry.value!=='Niet ingevuld'&&!(entry.value==='Nee'&&entry.source==='manual'&&entry.applicationRevokedKey===key))||!EMPTY.has(current))
   throw fail('Deze specialisatie heeft al een geregistreerde status of beperking. Laat bevoegd kader deze eerst controleren.');
  return stageEntry(key,at);
 }
 if(previousStatus==='accepted'&&nextStatus!=='accepted'&&entry?.applicationStage?.key===key){
  if(entry.value!=='Stage'||entry.source!=='manual')
   throw fail('De opleiding of specialisatiestatus is al gewijzigd. Gebruik eerst het bevoegde specialisatiebeheer.');
  return {value:'Nee',source:'manual',applicationRevokedKey:key};
 }
 return null;
}
export async function syncApplicationStage(tx,{db,env,track,discordId,previousStatus,nextStatus,actor,roster,key,at,verifyRoles,wasIntegrated=false}){
 const mapping=APPLICATION_STAGE_TRACKS[track.id];
 if(!mapping)return false;
 const {label}=mapping;
 // An existing admitted stage must not be silently reversed even if the
 // feature flag was later disabled. Without the flag, normal admissions stay read-only.
 if(previousStatus===nextStatus||previousStatus!=='accepted'&&nextStatus!=='accepted')return false;
 if(!applicationStageEnabled(env,track.id)){
  if(wasIntegrated&&previousStatus==='accepted')
   throw fail('Gekoppelde stage: activeer eerst het bevoegde specialisatiebeheer.');
  return false;
 }
 if(!policeTrackEligibility(track.id,discordId,roster).allowed)
  throw fail('Geen actuele, unieke politiepersoneelsfiche voor deze specialisatiesollicitatie.');
 const staff=roster.find(p=>p.dept==='politie'&&p.personId===discordId);
 const ref=db.collection(PERSONNEL_SPECIALIZATIONS_COLLECTION).doc('politie_'+discordId);
 const snap=await tx.get(ref),old=snap.data()||{};
 const values={...(old.values&&typeof old.values==='object'&&!Array.isArray(old.values)?old.values:{})};
 const current=staff.specialties?.find(x=>x.label===label)?.value||
   publicSpecializations(staff,old).items.find(x=>x.label===label)?.value||'Niet ingevuld';
 if(nextStatus==='accepted'){
  const proof=await verifyRoles(discordId);
  if(proof?.status!=='ok'||!Array.isArray(proof.roleIds))
   throw fail('Actuele specialisatierollen van de kandidaat zijn niet controleerbaar.',503);
  if(policeApplicationRoles(track.id).some(role=>proof.roleIds.includes(role.roleId)))
   throw fail('Kandidaat heeft al een rol voor deze specialisatie. Controleer eerst de bestaande kwalificatie.');
 }
 if(wasIntegrated&&previousStatus==='accepted'&&nextStatus!=='accepted'&&
    values[label]?.applicationStage?.key!==key&&!EMPTY.has(current))
  throw fail('De gekoppelde status werd afzonderlijk aangepast. Gebruik eerst het bevoegde specialisatiebeheer.');
 const entry=nextApplicationStage({entry:values[label],current,previousStatus,nextStatus,key,at});
 if(!entry)return false;
 const before=values[label]?.value||current,revision=Number.isSafeInteger(old.revision)?old.revision:0;
 values[label]=entry;
 const reason=entry.value==='Stage'?'Definitief aanvaarde '+label+'-sollicitatie: stage gestart.':'Aanvaarding overruled: gekoppelde '+label+'-stage afgesloten.';
 tx.set(ref,{...old,dept:'politie',discordId,values,revision:revision+1,
  updatedAt:FieldValue.serverTimestamp(),updatedByUid:actor.uid,updatedByDiscordId:actor.discordId});
 tx.create(ref.collection('audit').doc(),{action:'specialization_changed',label,
  previous:before,value:entry.value,source:'manual',applicationKey:key,reason,revision:revision+1,
  actorUid:actor.uid,actorDiscordId:actor.discordId,at:FieldValue.serverTimestamp()});
 tx.create(db.collection(PERSONNEL_ACTIVITY_COLLECTION).doc(),{type:'specialization_changed',
  dept:'politie',discordId,name:String(staff.name||'Personeelslid').slice(0,120),label,
  before,after:entry.value,applicationKey:key,reason,actorDiscordId:actor.discordId,at:FieldValue.serverTimestamp()});
 return true;
}

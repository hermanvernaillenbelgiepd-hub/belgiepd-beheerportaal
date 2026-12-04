// Authoritative temporary callsign intake, independent of fixed-call eligibility.
import {getFirestore,FieldValue} from 'firebase-admin/firestore';
import {verifyBotTelemetrySignature,BOT_TELEMETRY_MAX_AGE_MS} from './callsign-bot-telemetry.js';
import {discordBotToken,verifiedBotMember} from './discord-bot-refresh.js';
import {POLICE_MEMBER_ROLE} from './verified-police-basic-access.js';
import {CREATED_PERSONNEL_COLLECTION,personnelCreationEnabled,validateNewPersonnel} from './personnel-create.js';
import {inspectCallReservation,assignCallReservation,activeCallPersonnel,sameServiceCall} from './personnel-call-ownership.js';
import {normalizedIdentityName} from './personnel-identity-policy.js';
import {PERSONNEL_LIFECYCLE_COLLECTION} from './personnel-lifecycle-policy.js';
import {PERSONNEL_PRIMARY_COLLECTION} from './personnel-primary-source.js';
import {DC_TRANSFER_ALIASES,DC_TRANSFER_TARGETS} from './dc-id-transfer-policy.js';
import {brusselsDay} from './activity-return-policy.js';
import {temporaryPoliceCall,preferredFreeCall} from './callsign-utils.js';
import {verifiedDiscordIdentity} from './user-access.js';
import {discordSessionFresh} from './portal-session-policy.js';
import {callHeldByArchivedMember} from './police-call-availability.js';

const ID=/^\d{15,22}$/;
const fail=(status,message)=>Object.assign(Error(message),{status});
export function temporaryIntakeReady(env){
 const key=String(env.BPD_TEMPORARY_CALL_WEBHOOK_SECRET||'');
 return env.BPD_ENABLE_TEMPORARY_CALL_INTAKE==='true'&&personnelCreationEnabled(env)&&
  Buffer.byteLength(key,'utf8')>=32&&!/^(CHANGE_ME|PLACEHOLDER|YOUR_|JOUW_)/i.test(key);
}
export function parseTemporaryIntake(raw,guild,now=Date.now()){
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||
  Object.keys(raw).some(k=>!['eventId','guildId','discordId','name','temporaryCall','observedAt','source'].includes(k))||
  typeof raw.discordId!=='string'||!ID.test(raw.discordId)||typeof guild!=='string'||!ID.test(guild)||
  raw.guildId!==guild||raw.source!=='fivem-temporary-call-assigned'||
  typeof raw.eventId!=='string'||!/^[A-Za-z0-9_-]{12,64}$/.test(raw.eventId)||
  typeof raw.temporaryCall!=='string'||!/^1\d{2}$/.test(raw.temporaryCall)||
  typeof raw.observedAt!=='string'||!Number.isFinite(Date.parse(raw.observedAt))||
  Math.abs(now-Date.parse(raw.observedAt))>BOT_TELEMETRY_MAX_AGE_MS)
  throw fail(400,'Ongeldige of verouderde instroomgegevens');
 // The optional legacy FiveM name is deliberately ignored.
 return {dept:'politie',discordId:raw.discordId,call:raw.temporaryCall,rank:'Agent',
  eventId:raw.eventId,guildId:guild,observedAt:raw.observedAt};
}
export function resolveTemporaryIntakeIdentity(input,member){
 if(member?.user?.id!==input.discordId)throw fail(403,'Discord-identiteit komt niet overeen');
 // Match the existing portal OAuth naming convention, never a FiveM alias.
 const name=member.user.global_name||member.user.username;
 let proposed;
 try{proposed=validateNewPersonnel({dept:'politie',discordId:input.discordId,name,
  call:input.call,rank:'Agent',reason:'Gecontroleerde toekenning tijdelijk FiveM-roepnummer'});}
 catch{throw fail(409,'Discord-naam vereist kadercontrole');}
 return {...input,...proposed};
}
export function temporaryIntakePlan(roster,person){
 if(!Array.isArray(roster))throw fail(503,'Personeelsbron ontbreekt');
 const police=roster.filter(p=>p.dept==='politie');
 const existing=police.filter(p=>p.personId===person.discordId);
 if(existing.length){
  const row=existing[0];
  if(existing.length===1&&!['archived','pending'].includes(row.lifecycleState)&&
   !/^(?:ontslag|verwijderd|geschorst|blacklisted)$/i.test(String(row.status||''))&&
   sameServiceCall('politie',row.call,person.call))
   return 'existing';
  throw fail(409,'Bestaande identiteit vereist kadercontrole; geen nieuw dossier');
 }
 // A shared display name is not an identity. Historical matches alone
 // require human review to prevent an accidental re-entry under a new ID.
 if(police.some(p=>['archived','pending'].includes(p.lifecycleState)&&
   normalizedIdentityName(p.name)===normalizedIdentityName(person.name)))
  throw fail(409,'Mogelijk eerder dossier; controleer identiteit');
 if(activeCallPersonnel(police).some(p=>sameServiceCall('politie',p.call,person.call)))
  throw fail(409,'Tijdelijk roepnummer is al in gebruik');
 return 'create';
}
export function temporarySelfReady(env=process.env){
 return env.BPD_ENABLE_TEMPORARY_SELF_REGISTRATION==='true'&&personnelCreationEnabled(env);
}
export function temporarySelfIdentity(decoded,member,guild,now=Date.now()){
 if(!discordSessionFresh(decoded,now))return null;
 const id=verifiedDiscordIdentity(decoded,member,guild,now,15*60000);
 if(!id||!member.roleIds.includes(POLICE_MEMBER_ROLE))return null;
 const name=String(member.username||'').trim();
 if(name.length<2||name.length>120||/[<>\x00-\x1f\x7f]/.test(name))return null;
 return {discordId:id,name};
}
export function selectTemporaryCall(records,claims=[],requests=[]){
 const used=new Set();
 for(const p of activeCallPersonnel(records))if(p.dept==='politie'){
  const n=temporaryPoliceCall(p.call);if(n)used.add(Number(n));
 }
 for(const claim of claims){
  const n=temporaryPoliceCall(claim.call);
  if(n&&(claim.temporaryReservation===true||!callHeldByArchivedMember(claim,records)))used.add(Number(n));
 }
 for(const r of requests){
  const n=temporaryPoliceCall(r.temporaryCall);
  if(n&&!['approved','rejected'].includes(r.status))used.add(Number(n));
 }
 return preferredFreeCall(100,199,used);
}
export async function readTemporaryCallSuggestion(db,records){
 const [manual,fixed,temp,requests]=await Promise.all([
  db.collection('bpd_personnel_call_claims').where('dept','==','politie').get(),
  db.collection('bpd_callsign_reservations').get(),
  db.collection('bpd_temporary_call_reservations').get(),
  db.collection('bpd_callsign_requests').get()
 ]);
 const claims=[...manual.docs,...fixed.docs].map(d=>({
  call:d.get('call')??d.id,discordId:d.get('discordId')
 })).concat(temp.docs.map(d=>({call:d.id,discordId:d.get('discordId'),temporaryReservation:true})));
 return selectTemporaryCall(records,claims,requests.docs.map(d=>d.data()));
}
export async function registerTemporaryIntake(db,person,roster,{self=null,cadre=null}={}){
 if(!temporaryPoliceCall(person.call)||person.call!==temporaryPoliceCall(person.call))
  throw fail(400,'Ongeldig tijdelijk roepnummer');
 const plan=temporaryIntakePlan(roster,person);
 const id=person.discordId,key='politie_'+id;
 const record=db.collection(CREATED_PERSONNEL_COLLECTION).doc(key);
 const base=db.collection(PERSONNEL_PRIMARY_COLLECTION).doc(key);
 const life=db.collection(PERSONNEL_LIFECYCLE_COLLECTION).doc(key);
 const account=db.collection('bpd_portal_users').doc(id);
 const alias=db.collection(DC_TRANSFER_ALIASES).doc(id);
 const transferTarget=db.collection(DC_TRANSFER_TARGETS).doc(id);
 const cases=db.collection('bpd_cases').doc(key);
 const event=db.collection('bpd_temporary_call_events').doc(person.eventId);
 const temp=db.collection('bpd_temporary_call_reservations').doc(person.call);
 const memberRef=db.collection('bpd_discord_auth').doc(id);
 const reqRef=db.collection('bpd_callsign_requests').doc(id);
 return db.runTransaction(async tx=>{
  const [old,origin,lifecycle,user,transfer,targetTransfer,priorEvent,temporary,oldCase,oldEntries]=await Promise.all(
   [record,base,life,account,alias,transferTarget,event,temp,cases,cases.collection('entries').limit(1)].map(ref=>tx.get(ref)));
  const [memberDoc,requestDoc,otherRequests]=await Promise.all([
   self?tx.get(memberRef):Promise.resolve(null),tx.get(reqRef),
   tx.get(db.collection('bpd_callsign_requests').where('temporaryCall','==',person.call))
  ]);
  if(self){
   const verified=temporarySelfIdentity(self.decoded,memberDoc.data(),self.guildId);
   if(!verified||verified.discordId!==id||verified.name!==person.name)
    throw fail(403,'Actuele Discord-verificatie, naam of Politierol gewijzigd; vernieuw je profiel');
  }
  if(requestDoc.exists&&requestDoc.get('status')!=='rejected'&&
    (requestDoc.get('status')==='approved'||temporaryPoliceCall(requestDoc.get('temporaryCall'))!==person.call))
   throw fail(409,'Bestaande roepnummeraanvraag vereist kadercontrole');
  if(otherRequests.docs.some(d=>d.id!==id&&!['approved','rejected'].includes(d.get('status'))))
   throw fail(409,'Tijdelijk nummer is aangevraagd door een ander lid');
  if(priorEvent.exists){
   if(priorEvent.get('discordId')!==id||priorEvent.get('call')!==person.call)
    throw fail(409,'Event-ID behoort tot een andere registratie');
   return {created:false,duplicate:true};
  }
  if(user.get('status')==='blocked'||['archived','pending'].includes(lifecycle.get('state'))||transfer.exists||targetTransfer.exists)
   throw fail(409,'Identiteit vereist herinstroomcontrole');
  if(plan==='existing')return {created:false,existing:true};
  if(old.exists||origin.exists||oldCase.exists||!oldEntries.empty)
   throw fail(409,'Bestaande dossierhistoriek vereist controle');
  if(temporary.exists&&temporary.get('discordId')!==id)
   throw fail(409,'Tijdelijk roepnummer is gereserveerd');
  const reservation=await inspectCallReservation(tx,db,'politie',person.call);
  if(reservation.blocked.length)throw fail(409,'Roepnummer is bezet of gereserveerd');
  const source=self?'discord_self_temporary_intake':cadre?'cadre_temporary_intake':'fivem_temporary_intake';
  const uid=self?'discord:'+id:cadre?.uid||'system:temporary-call-intake';
  const actor=self?{name:person.name,call:person.call,discordId:id}:cadre?
   {name:cadre.name||'Bevoegd kader',call:cadre.call||'',discordId:cadre.discordId||null}:
   {name:'FiveM instroom',call:'',discordId:null};
  const at=FieldValue.serverTimestamp();
  tx.create(record,{dept:'politie',discordId:id,name:person.name,call:person.call,
   rank:'Agent',status:'In opleiding',state:'linked',revision:0,entryRank:'Agent',
   exceptionalEntryRank:false,exceptionalEntryReason:null,createdAt:at,
   createdByUid:uid,createdByDiscordId:actor.discordId,
   ...(cadre?.intakeEligibility?{intakeEligibility:cadre.intakeEligibility}:{})});
  assignCallReservation(tx,db,reservation,'politie',person.call,id,{updatedAt:at});
  tx.create(event,{discordId:id,call:person.call,name:person.name,source,observedAt:person.observedAt,createdAt:at});
  if(cadre?.intakeEligibility)tx.create(record.collection('audit').doc(),{action:'intake_eligibility_checked',...cadre.intakeEligibility,actorUid:uid,actorDiscordId:actor.discordId,at});
  tx.create(record.collection('audit').doc(),{action:'entry_rank',previousRank:null,newRank:'Agent',
   reason:person.reason,actorUid:uid,actorDiscordId:actor.discordId,at});
  tx.set(cases,{dept:'politie',discordId:id,name:person.name,call:person.call,rank:'Agent',
   createdFrom:source,createdAt:at},{merge:true});
  const entry=cases.collection('entries').doc();
  tx.create(entry,{type:'personeelsbeweging',reportCategory:'personeelsbeweging',
   movement:'Tijdelijke instroom',dept:'politie',subjectDiscordId:id,subjectNameAtCreation:person.name,
   subjectCallAtCreation:person.call,eventDate:brusselsDay(),details:'Instroom met tijdelijk roepnummer '+person.call,
   newCall:person.call,newRank:'Agent',registeredBy:actor,source,createdAt:at,modifiedAt:null});
  tx.create(db.collection('bpd_notices').doc('politie').collection('events').doc(),
   {caseId:key,entryId:entry.id,type:'personeelsbeweging',dept:'politie',createdAt:at});
  return {created:true};
 });
}
export function installTemporaryCallIntakeRoutes(app,{getSnapshot,env=process.env}){
 app.post('/api/callsigns/bot/temporary-intake',async(req,res)=>{
  if(!temporaryIntakeReady(env))return res.status(503).json({error:'Automatische instroom staat uit'});
  if(!verifyBotTelemetrySignature(req.bpdRawBody,req.headers,env.BPD_TEMPORARY_CALL_WEBHOOK_SECRET))
   return res.status(401).json({error:'Botverificatie mislukt'});
  try{
   const input=parseTemporaryIntake(req.body,env.DISCORD_GUILD_ID);
   const token=discordBotToken(env);
   if(!token)throw fail(503,'Discord-verificatie niet beschikbaar');
   const reply=await fetch('https://discord.com/api/v10/guilds/'+input.guildId+'/members/'+input.discordId,
    {headers:{Authorization:'Bot '+token},signal:AbortSignal.timeout(5000),redirect:'error'});
   if(reply.status===404)throw fail(409,'Discord-lid niet gevonden');
   if(!reply.ok)throw fail(503,'Discord-verificatie niet beschikbaar');
   const member=await reply.json(),verified=verifiedBotMember(member,input.discordId);
   if(member.user?.id!==input.discordId||!verified?.roleIds.includes(POLICE_MEMBER_ROLE))
    throw fail(403,'Actuele Politierol ontbreekt');
   const person=resolveTemporaryIntakeIdentity(input,member);
   const snap=await getSnapshot({forceRefresh:true,includeArchived:true});
   if(snap.stale||(!(env.BPD_TEST_FIXTURES==='true'&&env.FIREBASE_PROJECT_ID==='belgiepd-test')&&snap.source!=='firestore-primary'))
    throw fail(503,'Gevalideerde personeelsbron ontbreekt');
   const result=await registerTemporaryIntake(getFirestore(),person,snap.data);
   return res.status(result.created?201:200).json({...result,dept:'politie',call:person.call,permissionsChanged:false});
  }catch(error){
   if(error?.status)return res.status(error.status).json({error:error.message});
   console.warn('Tijdelijke instroom:',error?.code||'controle_mislukt');
   return res.status(503).json({error:'Instroom niet veilig verwerkt'});
  }
 });
}

// Read-only MOTARD roster from the same authorized BelgiumPD Discord users
// snapshot as the personnel list. Never provisions specialties, accounts,
// training results or operational rights.
import {POLICE_ROLE_PATCH_PRESETS} from './specialty-role-presets.js';
import {isCentralApplicationAuthority,policeTrackEligibility} from './application-tracks-policy.js';
import {canChangeSpecialty} from './specialization-policy.js';

const ID=/^\d{15,22}$/;
const NO_LONGER_ACTIVE=new Set(['ONTSLAG','GESCHORST','VERWIJDERD','BLACKLISTED']);
const ROLE_PRIORITY=Object.freeze({Stage:1,Ja:2,INSTRUCTEUR:3});
export const MOTOR_DISCORD_ROLES=Object.freeze(POLICE_ROLE_PATCH_PRESETS
 .filter(x=>x.label==='Motor'&&Object.hasOwn(ROLE_PRIORITY,x.value))
 .map(x=>Object.freeze({roleId:x.roleId,value:x.value,level:x.level})));
export const MOTOR_INSTRUCTOR_DISCORD_ID=MOTOR_DISCORD_ROLES
 .find(x=>x.value==='INSTRUCTEUR')?.roleId||null;

export function canViewMotorInstructorRoster(actor,verifiedRoleIds=[]){
 if(!ID.test(String(actor?.discordId||''))||
   actor?.uid!=='discord:'+actor.discordId||
   !actor?.departments?.includes('politie')||
   actor?.portalDeveloperReadOnly===true)return false;
 return isCentralApplicationAuthority(actor)||
   Array.isArray(verifiedRoleIds)&&
   verifiedRoleIds.includes(MOTOR_INSTRUCTOR_DISCORD_ID);
}

export function motorInstructorRosterFromRoles(people,snapshot){
 if(!Array.isArray(people)||snapshot?.status!=='ok'||
   !(snapshot.entries instanceof Map))return null;
 const matches=new Map(),duplicates=new Set();
 for(const person of people){
  if(person?.dept!=='politie'||!ID.test(String(person.personId||'')))continue;
  if(matches.has(person.personId))duplicates.add(person.personId);
  else matches.set(person.personId,person);
 }
 const members=[];
 for(const [id,p] of matches){
  if(duplicates.has(id)||
    ['archived','pending'].includes(String(p.lifecycleState||'').toLowerCase())||
    NO_LONGER_ACTIVE.has(String(p.status||'').trim().toUpperCase()))continue;
  const roles=snapshot.entries.get(id);
  if(!Array.isArray(roles)||roles.length>500||
    !roles.every(role=>ID.test(String(role))))continue;
  const have=new Set(roles);
  const match=MOTOR_DISCORD_ROLES
   .filter(role=>have.has(role.roleId))
   .sort((a,b)=>ROLE_PRIORITY[b.value]-ROLE_PRIORITY[a.value])[0];
  if(!match)continue;
  // A manual or training restriction always remains authoritative.
  // This is the Discord roster view, never a new qualification.
  const stored=(Array.isArray(p.specialties)?p.specialties:[])
    .find(x=>x?.label==='Motor');
  members.push({discordId:id,
   call:String(p.call||'').slice(0,30),
   name:String(p.name||'').slice(0,100),
   discordStatus:match.value,discordLevel:match.level,
   recordedStatus:stored?String(stored.value||'').slice(0,45):null,
   recordedSource:stored?String(stored.source||'').slice(0,35):null});
 }
 members.sort((a,b)=>{
  const c=x=>Number(String(x.call).match(/\d{3}/)?.[0]||0);
  return c(b)-c(a)||a.name.localeCompare(b.name,'nl');
 });
 return members;
}

/** MOTARD-only exit pilot. Never alters police membership, rank or Discord roles. */
export const motorExitEnabled=env=>env?.BPD_ENABLE_MOTARD_LIFECYCLE==='true'&&
 env?.BPD_ENABLE_PERSONNEL_SPECIALTIES==='true'&&env?.BPD_ENABLE_PERSONNEL_SPECIALTY_WRITES==='true';
const EXIT_LABELS=Object.freeze({
 voluntary:'Ontslag op eigen verzoek',
 dismissed:'Ontslagen uit MOTARD'
});
const EXITABLE=new Set(['Stage','Ja','INSTRUCTEUR','Docent','LEIDING','AANGEMELD','RESTRICTED','INACTIEF','GESCHORST']);
const PROTECTED=new Set(['INSTRUCTEUR','Docent','LEIDING']);
export function cleanMotorExit(body){
 if(!body||typeof body!=='object'||Array.isArray(body)||
    Object.keys(body).sort().join(',')!=='expectedRevision,kind,reason'||
    !Object.hasOwn(EXIT_LABELS,body.kind)||
    !Number.isSafeInteger(body.expectedRevision)||body.expectedRevision<0||
    typeof body.reason!=='string'||body.reason.trim().length<15||
    body.reason.trim().length>450||/[<>\x00-\x1f\x7f]/.test(body.reason))
  throw Error('Kies het type ontslag en een motivering van 15–450 tekens; vernieuw zo nodig het dossier.');
 return {kind:body.kind,reason:EXIT_LABELS[body.kind]+' — '+body.reason.trim(),
   expectedRevision:body.expectedRevision};
}
export function motorExitCurrent(item,verifiedRoleIds){
 if(['manual','training'].includes(item?.source)&&item.value!=='Niet ingevuld')
  return EXITABLE.has(item.value)?item.value:null;
 const roles=Array.isArray(verifiedRoleIds)?verifiedRoleIds:[];
 const match=MOTOR_DISCORD_ROLES.filter(r=>roles.includes(r.roleId))
  .sort((a,b)=>ROLE_PRIORITY[b.value]-ROLE_PRIORITY[a.value])[0];
 return match?.value||null;
}
export function canManageMotorExit(actor,subject,roster,actorProof,targetProof,item){
 if(!actor||!subject||subject.dept!=='politie'||actor.discordId===subject.personId||
    actor.portalDeveloperReadOnly===true||actor.portalTechnicalMode===true||
    !policeTrackEligibility('politie_motard',actor.discordId,roster).allowed||
    !policeTrackEligibility('politie_motard',subject.personId,roster).allowed||
    targetProof?.verified!==true||!['ok','not_in_guild'].includes(targetProof.status))
  return false;
 const targetRoles=targetProof.roleIds||[];
 const current=motorExitCurrent(item,targetRoles);
 if(!current)return false;
 if(isCentralApplicationAuthority(actor))
  return actor.dossierNativeDepartments?.includes('politie')===true&&canChangeSpecialty(actor,subject);
 // A fresh live bot proof is mandatory for every instructor write.
 // Other instructors/leaders can only be removed by authorised higher cadre.
 return actorProof?.verified===true&&actorProof.status==='ok'&&
   canViewMotorInstructorRoster(actor,actorProof.roleIds)&&
   !targetRoles.includes(MOTOR_INSTRUCTOR_DISCORD_ID)&&!PROTECTED.has(current);
}

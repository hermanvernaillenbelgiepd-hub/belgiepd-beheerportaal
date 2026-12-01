// Read-only MOTARD roster from the same authorized BelgiumPD Discord users
// snapshot as the personnel list. Never provisions specialties, accounts,
// training results or operational rights.
import {POLICE_ROLE_PATCH_PRESETS} from './specialty-role-presets.js';
import {isCentralApplicationAuthority} from './application-tracks-policy.js';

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

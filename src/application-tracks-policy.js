// Application tracks are not roles, patches or courses.
// Every opening defaults to CLOSED. A track never provisions personnel rights.
import {policeCallNumber,policeCallGrade} from './personnel-rank-policy.js';
import {roleForDepartment} from './leave-policy.js';
import {verifiedCitizenCorpsReader} from './citizen-dossier-policy.js';

const general=[
 ['ambulance','ambulance','Ambulance (AZLS) – algemene sollicitatie'],
 ['brandweer','brandweer','Brandweer – algemene sollicitatie'],
 ['depannage','depannage','Depannage – algemene sollicitatie'],
 ['burger','burger','Burger – algemene sollicitatie']
];
const police=[
 ['politie_motard','MOTARD',false],
 ['politie_k9','K9',false],
 ['politie_rago','RAGO',false],
 ['politie_dispatch','DISPATCH',false],
 ['politie_ae','Arrestatie-eenheid',false],
 ['politie_lrd','Lokale Recherche',false],
 ['politie_radio_bm','Radio BM (vrijwillig)',true],
 ['politie_signalisatie','Signalisatie (vrijwillig)',true],
 ['politie_to','Terreinondersteuner (TO) – minimaal 1-INP, reeks 500',false]
];
export const APPLICATION_TRACKS=Object.freeze([
 ...general.map(([id,department,label])=>Object.freeze({id,department,label,kind:'instroom'})),
 ...police.map(([id,label,voluntary])=>Object.freeze({
   id,department:'politie',label:'Politie – '+label,kind:'specialisatie',voluntary
 }))
]);
export const APPLICATION_DEPARTMENTS=Object.freeze([...new Set(
 APPLICATION_TRACKS.map(track=>track.department)
)]);
export const APPLICATION_OPENINGS_COLLECTION='bpd_service_application_openings';
export const applicationTrack=id=>APPLICATION_TRACKS.find(track=>track.id===id)||null;
export const trackForApplication=(department,track)=>{
 const id=track===undefined?department:track;
 const selected=applicationTrack(id);
 return selected?.department===department?selected:null;
};
const ID=/^\d{15,22}$/;
const inactive=new Set(['archived','pending']);
const DISABLED=new Set(['ONTSLAG','GESCHORST','VERWIJDERD','BLACKLISTED']);
export function policeTrackEligibility(trackId,discordId,roster){
 const track=applicationTrack(trackId);
 if(!track||track.department!=='politie')return {allowed:true};
 if(!ID.test(String(discordId||''))||!Array.isArray(roster))
   return {allowed:false,reason:'De officiële politiepersoneelsfiche is niet controleerbaar'};
 const people=roster.filter(p=>p.dept==='politie'&&p.personId===discordId&&
   !inactive.has(String(p.lifecycleState||'').toLowerCase())&&
   !DISABLED.has(String(p.status||'').trim().toUpperCase()));
 if(people.length!==1)return {allowed:false,
   reason:'Voor deze politiespecialisatie is een unieke actieve politiepersoneelsfiche vereist'};
 if(trackId==='politie_to'){
   const person=people[0],call=policeCallNumber(person.call);
   const rank=String(person.rank||'').trim().toLocaleLowerCase('nl');
   if(call===null||call<500||call>599||policeCallGrade(person.call)!==3||
      !(/eerste inspecteur|1[- ]?inp|1[- ]?ins?p/.test(rank)))
     return {allowed:false,
       reason:'TO vereist de officiële rang Eerste Inspecteur (1-INP) en een roepnummer uit de 500-reeks'};
 }
 return {allowed:true};
}
// Central backup authority is strictly an operational Police officer/corps
// appointment with independently verified guild evidence. Never infer it from
// the user's global label, a callsign, board membership or technical mode.
export function isCentralApplicationAuthority(actor){
 if(!actor||!ID.test(String(actor.discordId||''))||
   actor.uid!=='discord:'+actor.discordId||
   actor.portalDeveloperReadOnly===true||actor.portalTechnicalMode===true||
   !actor.departments?.includes('politie'))return false;
 const scoped=roleForDepartment(actor,'politie');
 return scoped==='officierenkader'&&actor.discordPoliceRank==='officierenkader'||
   scoped==='korpsleiding'&&
     (actor.discordPoliceRank==='korpsleiding'||actor.manualCorpsApproved===true);
}
// This is a SERVICE-scoped decision, NOT a global user-manager grant.
// Independently verified Police officer/corps rank is mandatory.
export function canManageTrack(actor,trackId,roster=[]){
 const track=applicationTrack(trackId);
 if(!track||!actor||actor.uid!=='discord:'+actor.discordId||
   !ID.test(String(actor.discordId||''))||actor.portalDeveloperReadOnly===true)
   return false;
 if(actor.portalTechnicalMode===true&&actor.profileTechnicalAvailable===true&&
    actor.role==='beheerder')return true;
 // Verified Police officers/corps may centrally administer opening periods
 // for all services, but this does NOT grant access to candidate dossiers.
 if(isCentralApplicationAuthority(actor))return true;
 if(track.department==='politie')return false;
 if(track.department==='burger')
   return actor.citizenCouncilVerified===true||verifiedCitizenCorpsReader(actor);
 // Remaining departments are delegated to the existing service-leadership
 // and independently verified roster policy in service-applications-policy.
 return null;
}
export function cleanOpeningChange(body){
 if(!body||typeof body!=='object'||Array.isArray(body)||
   Object.keys(body).sort().join(',')!=='expectedRevision,open,reason,track'||
   !applicationTrack(body.track)||typeof body.open!=='boolean'||
   !Number.isSafeInteger(body.expectedRevision)||body.expectedRevision<0||
   typeof body.reason!=='string'||body.reason.trim().length<10||
   body.reason.trim().length>500||/[<>\x00-\x1f\x7f]/.test(body.reason))
   throw Error('Kies een geldige sollicitatie, toestand, revisie en motivering (10–500 tekens)');
 return {track:body.track,open:body.open,expectedRevision:body.expectedRevision,
   reason:body.reason.trim()};
}

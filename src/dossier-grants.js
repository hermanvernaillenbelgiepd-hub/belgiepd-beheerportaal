import {roleForDepartment} from './leave-policy.js';
import {activeBoardAppointment} from './board-appointment-policy.js';
import {verifiedBoardCorpsDossierAdmin} from './board-corps-dossier-policy.js';
import {VERIFIED_CORPS_SESSION_MS} from './verified-police-cadre.js';
export const DOSSIER_GRANT_COLLECTION='bpd_dossier_delegations';
export const DOSSIER_GRANT_AUDIT='bpd_dossier_delegations_audit';
export const DOSSIER_GRANT_REQUESTS='bpd_dossier_delegation_requests';
export const DOSSIER_DEPTS=Object.freeze(['politie','ambulance','brandweer','depannage']);
const ID=/^\d{15,22}$/;
const BOARD_ROLE='1309532438082355251';
export const dossierGrantKey=(dept,id)=>dept+'_'+id;
export const activeDossierGrant=(data,dept,id)=>Boolean(DOSSIER_DEPTS.includes(dept)&&ID.test(id)&&
  data?.status==='active'&&data.discordId===id&&data.dept===dept&&
  ['read','manage','full'].includes(data.level));

export function dossierGrantScope(actor,boardMember,boardAppointment,dept){
  const technical=actor?.role==='beheerder';
  const board=activeBoardAppointment(boardAppointment)||boardMember===true;
  if(technical||board)return DOSSIER_DEPTS.includes(dept);
  // A ZONE commander manages fire personnel and dossiers, not delegation of
  // extra portal access. That remains exclusive to Board/technical control.
  if(dept==='brandweer'&&
      (actor?.fireZoneChief===true||roleForDepartment(actor,'brandweer')==='korpsleiding'))return false;
  // AZLS leaders can maintain their own ambulance personnel but cannot
  // issue arbitrary Firestore dossier delegations to other users.
  if(dept==='ambulance')return false;
  // Corps leadership is confined to its own authorised service; a verified
  // fire ZONE commander can manage fire delegations without policing rights.
  return DOSSIER_DEPTS.includes(dept)&&actor?.departments?.includes(dept)&&
    roleForDepartment(actor,dept)==='korpsleiding'&&
    (actor.role==='korpsleiding'||(dept==='brandweer'&&actor.fireZoneChief===true));
}
export function dossierGrantIsAdmin(actor,boardMember,boardAppointment){
  return DOSSIER_DEPTS.some(d=>dossierGrantScope(actor,boardMember,boardAppointment,d));
}
export function dossierGrantPayload(body){
  if(!body||typeof body!=='object'||Array.isArray(body)||
    Object.keys(body).some(k=>!['discordId','dept','level','reason'].includes(k)))
    throw new Error('Ongeldige aanvraag');
  const discordId=String(body.discordId||'');
  const dept=body.dept,level=body.level;
  const reason=typeof body.reason==='string'?body.reason.trim():'';
  if(!ID.test(discordId)||!DOSSIER_DEPTS.includes(dept)||!['read','manage','full'].includes(level))
    throw new Error('Kies een bestaande Discord-gebruiker, hulpdienst en toegangsniveau');
  if(reason.length<10||reason.length>300)throw new Error('Motivering van 10 tot 300 tekens verplicht');
  return {discordId,dept,level,reason};
}
export function dossierGrantReason(body){
  const reason=typeof body?.reason==='string'?body.reason.trim():'';
  if(reason.length<10||reason.length>300)throw new Error('Motivering van 10 tot 300 tekens verplicht');
  return reason;
}
export function applyDossierGrants(actor,defaults,docs=[],tester=null){
  if(verifiedBoardCorpsDossierAdmin(actor))
    return {departments:[...DOSSIER_DEPTS],manageDepartments:[...DOSSIER_DEPTS],
      fullDepartments:[...DOSSIER_DEPTS],tester:false};
  // Technical mode requires an authorised Discord ID and signed session.
  // It is intentionally separate from ordinary operational permissions.
  if(actor?.portalTechnicalMode===true&&actor?.profileTechnicalAvailable===true&&
     actor?.uid==='discord:'+actor?.discordId)
    return {departments:[...DOSSIER_DEPTS],manageDepartments:[...DOSSIER_DEPTS],
      fullDepartments:[...DOSSIER_DEPTS],tester:false};
  const id=actor?.discordId;
  const result=new Set(defaults||[]);
  if(!ID.test(id))return {departments:[...result],manageDepartments:[],fullDepartments:[],tester:false};
  const tested=process.env.FIREBASE_PROJECT_ID==='belgiepd-test'&&
    tester?.status==='active'&&tester?.discordId===id&&tester?.level==='all-read';
  if(tested)for(const d of DOSSIER_DEPTS)result.add(d);
  const manage=[],full=[];
  for(const doc of docs){
    if(!activeDossierGrant(doc,doc?.dept,id))continue;
    result.add(doc.dept);
    if(actor.departments?.includes(doc.dept)){
      if(doc.level==='manage')manage.push(doc.dept);
      if(doc.level==='full')full.push(doc.dept);
    }
  }
  return {departments:DOSSIER_DEPTS.filter(d=>result.has(d)),
    manageDepartments:[...new Set([...manage,...full])],
    fullDepartments:[...new Set(full)],tester:tested};
}
export function verifyBoardDiscordRole(member,guildId,now=Date.now()){
  if(!ID.test(String(guildId||''))||member?.guildId!==guildId||
    !Number.isSafeInteger(member.verifiedAt)||member.verifiedAt>now||
    !Array.isArray(member.roleIds)||!member.roleIds.every(x=>ID.test(x))||
    !member.roleIds.includes(BOARD_ROLE))return false;
  const age=now-member.verifiedAt;
  if(age<=15*60000)return true;
  // Only verified *dual* Bestuur + Politie Korpsleiding + Police membership
  // retains this role proof during a workday. Ordinary Board members retain
  // their former 15-minute window. Portal grants are checked separately.
  return age<=VERIFIED_CORPS_SESSION_MS&&
    member.roleIds.includes('1309532438053130326')&&
    member.roleIds.includes('1562710901080068229');
}

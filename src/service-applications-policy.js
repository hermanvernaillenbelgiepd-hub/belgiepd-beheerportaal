import {createHmac,timingSafeEqual} from 'node:crypto';
import {mayReadFortnightReport} from './fortnight-report-policy.js';
import {roleForDepartment} from './leave-policy.js';
import {APPLICATION_DEPARTMENTS,applicationTrack,trackForApplication,canManageTrack,
 isCentralApplicationAuthority}
 from './application-tracks-policy.js';
export const SERVICE_APPLICATION_DEPARTMENTS=Object.freeze(['brandweer','ambulance','depannage']);
export const SERVICE_APPLICATION_COLLECTION='bpd_service_applications';
export const SERVICE_EVIDENCE_COLLECTION='bpd_fivem_verified_playtime';
export const SERVICE_APPLICATION_HOURS=10;
export const SERVICE_APPLICATION_DAYS=5;
const ID=/^\d{15,22}$/;
const MS_DAY=86400000;
const ISO=value=>typeof value==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value)&&
 Number.isFinite(Date.parse(value))?new Date(value).toISOString():null;
const error=(message,status=400)=>Object.assign(Error(message),{status});
export const serviceApplicationsReady=env=>env?.BPD_ENABLE_SERVICE_APPLICATIONS==='true'&&
 typeof env?.BPD_FIVEM_EVIDENCE_SECRET==='string'&&env.BPD_FIVEM_EVIDENCE_SECRET.length>=32;
export const serviceEvidenceIngestReady=env=>serviceApplicationsReady(env)&&
 env.BPD_ENABLE_FIVEM_EVIDENCE_INGEST==='true';
export const applicationKey=(track,id)=>applicationTrack(track)&&ID.test(String(id||''))?
 track+'_'+id:null;
export function cleanServiceApplication(body){
 if(!body||typeof body!=='object'||Array.isArray(body)||
   Object.keys(body).some(k=>!['department','motivation','track','applicantName',
    'trainingWilling','experienceLevel','experienceDetails','expectations',
    'strengths','quizAnswers','applicantAge','introduction','followsYoungerLeader',
    'respectsHierarchy','scenarioAnswer','scenarioId','formTimer','declaredAiUse'].includes(k)))
  throw error('Onbekende velden in sollicitatie');
 const track=trackForApplication(body.department,body.track);
 if(!track)throw error('Kies een bestaande sollicitatie binnen de juiste hulpdienst');
 const motivation=typeof body.motivation==='string'?body.motivation.trim():'';
 if(motivation.length<(body.trainingWilling===false?0:40)||motivation.length>3000||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(motivation))
  throw error('Motivering moet tussen 40 en 3000 tekens bevatten');
 return {department:body.department,motivation,
   ...(body.track===undefined?{}:{track:track.id})};
}
export function cleanServiceDecision(body){
 if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!['action','reason','expectedRevision','interviewAt','interviewChannel'].includes(k)))
  throw error('Ongeldige beoordeling');
 const action=body.action;
 const reason=typeof body.reason==='string'?body.reason.trim():'';
 if(!['start_review','start_interview','complete_interview','accept','accept_conditional','reject'].includes(action)||reason.length<10||reason.length>1000||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(reason)||
    !Number.isSafeInteger(body.expectedRevision)||body.expectedRevision<1)
  throw error('Kies een geldige beslissing met motivering en correcte revisie');
 const hasInterviewFields=Object.hasOwn(body,'interviewAt')||Object.hasOwn(body,'interviewChannel');
 if(action!=='start_interview'&&hasInterviewFields)
  throw error('Gespreksgegevens zijn alleen toegestaan bij een uitnodiging');
 const interviewAt=body.interviewAt;
 if(interviewAt!==undefined&&(typeof interviewAt!=='string'||
   !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(interviewAt)||
   !Number.isFinite(Date.parse(interviewAt))))
  throw error('Ongeldig tijdstip voor de gespreksronde');
 const interviewChannel=body.interviewChannel;
 if(interviewChannel!==undefined&&(typeof interviewChannel!=='string'||
   interviewChannel.trim().length>120||
   /[<>\x00-\x1f\x7f]/.test(interviewChannel)))
  throw error('Ongeldige gesprekslocatie');
 return {action,reason,expectedRevision:body.expectedRevision,
  ...(interviewAt===undefined?{}:{interviewAt:new Date(interviewAt).toISOString()}),
  ...(interviewChannel===undefined?{}:{interviewChannel:interviewChannel.trim()})};
}
export function nextServiceApplicationStatus(status,action){
 if(status==='submitted'&&action==='start_review')return 'reviewing';
 if(status==='reviewing'&&action==='start_interview')return 'interview';
 if(status==='interview'&&action==='complete_interview')return 'reviewing';
 if((status==='submitted'||status==='reviewing'||status==='interview'||status==='conditional')&&action==='reject')return 'rejected';
 if((status==='reviewing'||status==='interview'||status==='conditional')&&action==='accept')return 'accepted';
 if((status==='reviewing'||status==='interview'||status==='conditional')&&action==='accept_conditional')return 'conditional';
 // Revisions of conditions are separate audited decisions. No personnel rights are granted.
 throw error('Deze beslissing past niet bij de huidige sollicitatiestatus',409);
}
export function canViewServiceApplications(actor,dept,roster=[]){
 if(!APPLICATION_DEPARTMENTS.includes(dept)||!actor)return false;
 if(actor.uid!=='discord:'+actor.discordId)return false;
 if(actor.portalTechnicalMode===true&&actor.profileTechnicalAvailable===true&&actor.role==='beheerder')return true;
 if(isCentralApplicationAuthority(actor))return true;
 if(dept==='burger')return actor.citizenCouncilVerified===true||
   (actor.role==='korpsleiding'&&roleForDepartment(actor,'politie')==='korpsleiding'&&
     actor.discordPoliceRank==='korpsleiding');
 if(dept==='politie')return actor.departments?.includes('politie')&&
   ['officierenkader','korpsleiding'].includes(roleForDepartment(actor,'politie'))&&
   ['officierenkader','korpsleiding'].includes(actor.discordPoliceRank);
 const fireLeader=dept==='brandweer'&&actor.departments?.includes('brandweer')&&
  actor.fireAccessLevel==='leadership'&&
  roster.filter(p=>p?.dept==='brandweer'&&p.personId===actor.discordId).length===1;
 return Boolean(fireLeader||mayReadFortnightReport(actor,dept,roster));
}
export function canReviewServiceApplications(actor,dept,roster=[]){
 if(!canViewServiceApplications(actor,dept,roster)||actor?.portalDeveloperReadOnly===true)
  return false;
 if(actor.portalTechnicalMode===true)return true;
 if(isCentralApplicationAuthority(actor))return true;
 if(dept==='politie'||dept==='burger')
   return canManageTrack(actor,dept==='politie'?'politie_motard':'burger',roster)===true;
 if(!actor.departments?.includes(dept))return false;
 const people=roster.filter(p=>p?.dept===dept&&p.personId===actor.discordId);
 if(people.length!==1)return false;
 const code=[people[0].call,people[0].rank].map(v=>String(v||'').trim().toUpperCase());
 if(dept==='brandweer')return actor.fireZoneChief===true||
  actor.fireAccessLevel==='leadership';
 if(dept==='ambulance')return actor.reportServiceRoles?.ambulanceAzls===true||
  code.some(x=>/^DIRMED(?:[- ]?\d{1,4})?$/.test(x));
 if(dept==='depannage')return actor.reportServiceRoles?.depannageAwv===true||
  code.some(x=>/^(?:AWV|ANWV)(?:[- ]?\d{1,4}|[ -]LEIDING)?$/.test(x));
 return false;
}
export function normalizeServiceEvidenceBody(data,now=new Date()){
 if(!data||typeof data!=='object'||Array.isArray(data)||
  Object.keys(data).sort().join(',')!=='discordId,firstServerJoinAt,totalPlaySeconds')
  throw error('Ongeldige FiveM-bewijslading');
 if(!ID.test(String(data.discordId||''))||!Number.isSafeInteger(data.totalPlaySeconds)||
    data.totalPlaySeconds<0||data.totalPlaySeconds>100000000||
    !ISO(data.firstServerJoinAt)||Date.parse(data.firstServerJoinAt)>now.getTime())
  throw error('Geen valide FiveM-identiteit of servergegevens');
 return {discordId:data.discordId,totalPlaySeconds:data.totalPlaySeconds,
  firstServerJoinAt:ISO(data.firstServerJoinAt)};
}
const evidenceText=e=>['bpd-evidence-v1',e.discordId,e.totalPlaySeconds,
 e.firstServerJoinAt,e.verifiedAt].join('\n');
export function signServiceEvidence(e,secret){
 if(typeof secret!=='string'||secret.length<32)throw Error('No trusted evidence secret');
 return createHmac('sha256',secret).update(evidenceText(e),'utf8').digest('hex');
}
export function evaluateSignedServiceEvidence(data,id,secret,now=new Date()){
 const output={verified:false,reason:'verification_required',metHours:false,
  metDays:false,eligible:false,verifiedAt:null};
 if(!ID.test(String(id||''))||data?.discordId!==id||!ISO(data?.verifiedAt)||
  !ISO(data?.firstServerJoinAt)||!Number.isSafeInteger(data?.totalPlaySeconds)||
  data.totalPlaySeconds<0||data.totalPlaySeconds>100000000||
  typeof data.signature!=='string'||!/^[a-f0-9]{64}$/.test(data.signature)||
  typeof secret!=='string'||secret.length<32)return output;
 const expected=signServiceEvidence(data,secret);
 if(!timingSafeEqual(Buffer.from(expected,'hex'),Buffer.from(data.signature,'hex')))return output;
 const age=now.getTime()-Date.parse(data.verifiedAt);
 if(age<0||age>24*3600000||Date.parse(data.firstServerJoinAt)>Date.parse(data.verifiedAt))
  return {...output,reason:'evidence_stale'};
 const metHours=data.totalPlaySeconds>=36000;
 const metDays=now.getTime()-Date.parse(data.firstServerJoinAt)>=5*MS_DAY;
 return {verified:true,reason:metHours&&metDays?'eligible':'not_yet_eligible',
  eligible:metHours&&metDays,metHours,metDays,verifiedAt:data.verifiedAt};
}
export function publicServiceApplication(record){
 if(!record||typeof record!=='object')return null;
 return {department:record.department,track:record.track||record.department,
   discordId:record.discordId,
  status:record.status,revision:record.revision,createdAt:record.createdAt||null,
  ...(record.stageIntegrated===true?{stageIntegrated:true}:{}),
  updatedAt:record.updatedAt||null,motivation:record.motivation||'',
  decisionReason:record.decisionReason||null,decidedBy:record.decidedBy||null,
  interviewAt:record.interviewAt||null,interviewChannel:record.interviewChannel||null};
}

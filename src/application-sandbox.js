// Stateless exercise only. No database, personnel lookup, Discord API or production credentials.
// Reuse the production validators and decision transition; downstream effects are projections.
import {cleanInteractiveApplication,publicApplicationQuestions,TRAINING_REFUSAL_REASON} from './application-quiz.js';
import {cleanServiceApplication,cleanServiceDecision,nextServiceApplicationStatus,
 evaluateSignedServiceEvidence,signServiceEvidence} from './service-applications-policy.js';
import {nextApplicationStage} from './application-stage-policy.js';
const cases=Object.freeze({
 regular:{label:'Volledig dossier – manuele beoordeling',answers:['B','C','A','D','C','B','A','D']},
 low_quiz:{label:'Lage quizscore – niet automatisch afwijzen',answers:['A','A','B','A','A','A','B','A']},
 hierarchy:{label:'Hiërarchie geweigerd – manuele beoordeling',hierarchy:false},
 no_training:{label:'Opleiding geweigerd – automatisch afgewezen',willing:false},
 low_hours:{label:'Minder dan 10 speeluren',hours:9},
 low_days:{label:'Minder dan 5 dagen lid',days:4},
 unverified:{label:'FiveM-bewijs ontbreekt',unverified:true},
 closed:{label:'Sollicitatiecategorie gesloten',closed:true},
 duplicate:{label:'Bestaande sollicitatie – dubbele aanvraag',duplicate:true},
 already_qualified:{label:'Bestaande MOTARD-kwalificatie – stage geblokkeerd',existing:'Ja'},
 restricted:{label:'Bestaande beperking – stage geblokkeerd',existing:'RESTRICTED'}
});
export const sandboxScenarios=()=>Object.entries(cases).map(([id,c])=>({id,label:c.label}));
const bad=(message,status=400)=>Object.assign(Error(message),{status});
const instant='2026-12-01T12:00:00.000Z', now=new Date(instant);
const simulatedId='000000000000000000', key='politie_motard_'+simulatedId;
const localSecret='synthetic sandbox evidence only; not a production secret';
const labels={start_review:'In behandeling genomen',start_interview:'Gesprek gepland',
 complete_interview:'Gesprek afgerond',accept:'Definitief aanvaard',accept_conditional:'Aanvaard onder voorbehoud',
 reject:'Afgewezen',withdraw:'Ingetrokken',training_pass:'Opleiding geslaagd',
 training_fail:'Opleiding niet geslaagd',voluntary:'Ontslag op eigen verzoek',dismissed:'Ontslagen uit MOTARD',
 override_reject:'Afwijzing door OK/KL'};
const decisions=['start_review','start_interview','complete_interview','accept','accept_conditional','reject'];
function allowed(state){
 if(state.status==='blocked')return [];
 if(state.status==='accepted')return ['Stage','Ja'].includes(state.specialty)?
  [...(state.specialty==='Stage'?['training_pass','training_fail','override_reject']:[]),'voluntary','dismissed']:
  [];
 if(['rejected','withdrawn'].includes(state.status))return [];
 const result=decisions.filter(action=>{try{nextServiceApplicationStatus(state.status,action);return true}catch{return false}});
 return [...result,'withdraw'];
}
export function runApplicationSandbox(body){
 if(!body||typeof body!=='object'||Array.isArray(body)||
    Object.keys(body).sort().join(',')!=='history,scenario'||
    !Object.hasOwn(cases,body.scenario)||!Array.isArray(body.history)||body.history.length>20)
  throw bad('Kies een geldig testscenario met maximaal 20 stappen.');
 const scenario=cases[body.scenario];
 const willingness=scenario.willing!==false;
 const questions=publicApplicationQuestions('politie','politie_motard').questions;
 const answers=scenario.answers||['B','C','A','D','C','B','A','D'];
 const application={department:'politie',track:'politie_motard',applicantName:'Fictieve kandidaat – TEST',
  motivation:'Ik wil in dit testscenario de MOTARD-specialisatie volgen en alle nodige opleidingen afronden.',
  applicantAge:25,introduction:'Ik woon in België. Ik werk graag samen. Ik luister naar anderen. Ik wil nieuwe dingen leren. Ik neem verantwoordelijkheid.',
  followsYoungerLeader:true,respectsHierarchy:scenario.hierarchy!==false,
  trainingWilling:willingness,experienceLevel:'limited',experienceDetails:'Fictieve ervaring in roleplay.',
  expectations:'Opleiding en praktische begeleiding.',strengths:'Samenwerking en communicatie.',
  quizAnswers:Object.fromEntries(questions.map((q,i)=>[q.id,answers[i]]))};
 cleanServiceApplication(application);
 const data=cleanInteractiveApplication(application,'politie','politie_motard');
 const evidence={discordId:simulatedId,totalPlaySeconds:(scenario.hours??18)*3600,
  firstServerJoinAt:new Date(now.getTime()-(scenario.days??12)*86400000).toISOString(),verifiedAt:instant};
 const proof=evaluateSignedServiceEvidence(scenario.unverified?null:{...evidence,signature:signServiceEvidence(evidence,localSecret)},simulatedId,localSecret,now);
 const blocked=scenario.closed?'Sollicitatiecategorie gesloten.':scenario.duplicate?'Er bestaat al een aanvraag voor deze categorie.':
  !proof.eligible?'Minimaal 10 geverifieerde FiveM-uren en 5 dagen vereist.':null;
 const state={status:blocked?'blocked':willingness?'submitted':'rejected',specialty:scenario.existing||'Nee',
  revision:blocked?0:1,reason:blocked||(!willingness?TRAINING_REFUSAL_REASON:null),
  training:'Niet toegewezen',interview:null,events:[],stageEntry:null};
 state.events.push({label:blocked?'Indiening geblokkeerd':willingness?'Ingediend':'Automatisch afgewezen',reason:state.reason});
 for(const step of body.history){
  if(!step||typeof step!=='object'||Array.isArray(step)||
    Object.keys(step).some(k=>!['action','reason','interviewAt','interviewChannel'].includes(k))||
    !allowed(state).includes(step.action)||typeof step.reason!=='string'||
    step.reason.trim().length<10||step.reason.length>250||
    /[<>\x00-\x1f\x7f]/.test(step.reason))
   throw bad('Deze testactie is niet geldig bij de huidige status.',409);
  const action=step.action,reason=step.reason.trim(),previous=state.status;
  if(decisions.includes(action)){
   const validated=cleanServiceDecision({...step,expectedRevision:state.revision});
   const next=nextServiceApplicationStatus(previous,action);
   if(next==='accepted'){
    const entry=nextApplicationStage({entry:state.stageEntry,current:state.specialty,previousStatus:previous,nextStatus:next,key,at:instant});
    state.stageEntry=entry;state.specialty=entry.value;state.training='Verplicht – nog te volgen';
   }
   if(action==='start_interview')state.interview={at:validated.interviewAt||null,channel:validated.interviewChannel||null};
   state.status=next;
  }else{
   if(Object.hasOwn(step,'interviewAt')||Object.hasOwn(step,'interviewChannel'))throw bad('Gespreksgegevens zijn niet toegestaan bij deze actie.');
   if(action==='withdraw')state.status='withdrawn';
   if(action==='training_pass'){state.specialty='Ja';state.training='Behaald';}
   if(action==='training_fail')state.training='Niet geslaagd – stage blijft';
   if(action==='override_reject'){
    if(reason.length<20)throw bad('Overrulen vereist een motivering van minimaal 20 tekens.');
    state.stageEntry=nextApplicationStage({entry:state.stageEntry,current:state.specialty,previousStatus:previous,nextStatus:'rejected',key,at:instant});
    state.status='rejected';state.specialty='Nee';state.training='Afgesloten';
   }
   if(['voluntary','dismissed'].includes(action)){state.specialty='Nee';state.training='Afgesloten';state.stageEntry=null;}
  }
  state.revision++;state.reason=reason;
  state.events.push({label:labels[action],reason});
 }
 const stage=state.specialty==='Stage',qualified=state.specialty==='Ja';
 return {simulation:true,persisted:false,scenario:body.scenario,candidate:{
  name:application.applicantName,reference:'TEST-MOTARD-01',age:data.applicantAge,
  motivation:application.motivation,trainingWilling:data.trainingWilling,respectsHierarchy:data.respectsHierarchy,
  quizScore:data.quiz?.correctCount??null,quizTotal:data.quiz?.total??null,
  hours:scenario.unverified?null:evidence.totalPlaySeconds/3600,days:scenario.unverified?null:(scenario.days??12),
  verified:proof.verified
 },status:state.status,reason:state.reason,revision:state.revision,events:state.events,
 interview:state.interview,actions:allowed(state).map(action=>({action,label:labels[action]})),
 projected:{specialty:state.specialty,pathway:state.training,patch:stage?'Stagepatch indien beschikbaar':qualified?'Volwaardige MOTARD-patch':'Geen nieuwe MOTARD-patch',
  discord:stage?'Stagerol (simulatie)':qualified?'Volwaardige rol (simulatie)':'Geen MOTARD-rol (simulatie)',
  dossier:state.revision>0?'TEST-historiek – geen echte dossierregistratie':'Geen registratie',
  notification:state.revision>0?'Gesimuleerde melding: '+state.events.at(-1).label:'Geen sollicitatiemelding',
  weekReport:'Geen echte weekrapportregistratie'}};
}

// Official AZLS personnel change: never infer a promotion from a Discord role.
import {roleForDepartment} from './leave-policy.js';
import {canReadPersonnelSubject,validPersonnelKey} from './personnel-editor-policy.js';
import {mayEditTechnicalSettings} from './technical-center-config.js';
import {isArchivedTraining} from './training-maintenance.js';
import {isRetired} from './dossier-retirement-policy.js';
export const AZLS_FUNCTIONS=Object.freeze([
 {code:'STAG',rank:'Stagiair',clinical:0},
 {code:'AMB',rank:'Ambulancier',clinical:1},
 {code:'VPK',rank:'Verpleegkundige',clinical:2},
 {code:'ARTS',rank:'Arts',clinical:3},
 {code:'HAMB',rank:'Hoofd-Ambulancier',clinical:1,lead:true},
 {code:'HVPK',rank:'Hoofd-Verpleegkundige',clinical:2,lead:true},
 {code:'HARTS',rank:'Hoofd-Arts',clinical:3,lead:true},
 {code:'DIRMED',rank:'Directeur',clinical:3,lead:true}
]);
const fold=v=>String(v||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');
const ID=/^\d{15,22}$/;
export function ambulanceCall(raw){
 const m=/^(DIR-?MED|HARTS|HVPK|HAMB|ARTS|VPK|AMB|STAG)[ ._-]?(\d{1,4})$/i.exec(String(raw||'').trim());
 return m?{code:m[1].replace('-','').toUpperCase(),number:Number(m[2]),digits:m[2]}:null;
}
export function azlsFunction(rank){
 const key=fold(rank);
 return AZLS_FUNCTIONS.find(x=>fold(x.rank)===key||fold(x.code)===key)||
  (['directeurmedisch','medischdirecteur','directeurmedische'].includes(key)?AZLS_FUNCTIONS.at(-1):null);
}
export function canChangeAzlsFunction(actor,subject){
 if(!subject||subject.dept!=='ambulance'||!validPersonnelKey('ambulance',subject.personId)||
  actor?.uid!=='discord:'+actor?.discordId||!ID.test(String(actor?.discordId||''))||
  actor.discordId===subject.personId||actor.portalDeveloperReadOnly===true||
  !canReadPersonnelSubject(actor,subject)||['archived','pending'].includes(subject.lifecycleState)||
  /^(?:ontslag|ontslagen|verwijderd|geschorst|blacklisted)$/i.test(String(subject.status||'').trim()))return false;
 if(mayEditTechnicalSettings(actor))return true;
 if(actor.dossierNativeDepartments?.includes('ambulance')&&actor.dossierAllowedDepartments?.includes('ambulance')&&
   actor.departments?.includes('ambulance')&&actor.reportServiceRoles?.ambulanceAzls===true)return true;
 const cadre=roleForDepartment(actor,'politie');
 return actor.dossierSourceFresh===true&&actor.departments?.includes('politie')&&
  actor.dossierNativeDepartments?.includes('politie')&&
  ['officierenkader','korpsleiding'].includes(cadre)&&
  (actor.discordPoliceRank===cadre||cadre==='korpsleiding'&&actor.manualCorpsApproved===true);
}
export function azlsFunctionChoices(actor,subject){
 if(!canChangeAzlsFunction(actor,subject))return [];
 const old=azlsFunction(subject.rank);
 if(!old)return [];
 // Clinical progression and leadership appointments are distinct decisions.
 // Only technical or verified police Corps may appoint/demote DIRMED.
 const director=mayEditTechnicalSettings(actor)||actor.discordPoliceRank==='korpsleiding'&&roleForDepartment(actor,'politie')==='korpsleiding';
 if(old.code==='DIRMED'&&!director)return [];
 return AZLS_FUNCTIONS.filter(x=>x.code!==old.code&&(x.code!=='DIRMED'||director));
}
export function azlsMovement(old,next){
 return next.clinical>old.clinical||next.lead&&!old.lead?'Promotie':next.clinical<old.clinical||old.lead&&!next.lead?'Degradatie':'Functiewijziging';
}
export function azlsRegistrationChoices(actor,subject){
 const old=azlsFunction(subject?.rank);
 return azlsFunctionChoices(actor,subject).map(next=>({...next,movement:azlsMovement(old,next),requiresTraining:next.clinical>old.clinical}));
}
export function suggestAzlsCall(subject,code,roster,claims=[]){
 if(!AZLS_FUNCTIONS.some(x=>x.code===code))return null;
 const used=new Set([...roster.filter(p=>p.dept==='ambulance'&&p.personId!==subject.personId&&!['archived','pending'].includes(p.lifecycleState)).map(p=>azlsCallKey(p.call)),
  ...claims.filter(p=>p.discordId!==subject.personId).map(p=>azlsCallKey(p.call))]);
 const old=ambulanceCall(subject.call);
 const nums=[...(old?.number>0?[old.number]:[]),...Array.from({length:99},(_,i)=>i+1)];
 const available=nums.find(n=>!used.has(code+'-'+n));
 return available===undefined?null:code+'-'+String(available).padStart(2,'0');
}
export function validateAzlsChange(body,subject,actor){
 if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!['expectedRank','expectedCall','expectedRevision','newFunction','newCall','reason','trainingId','expectedMovement'].includes(k)))throw Error('Ongeldige functiewijziging');
 const old=azlsFunction(subject.rank),next=azlsFunctionChoices(actor,subject).find(x=>x.code===body.newFunction);
 if(!old||!next)throw Error('Deze functiewijziging is niet toegestaan');
 if(body.expectedRank!==subject.rank||body.expectedCall!==subject.call||!Number.isSafeInteger(body.expectedRevision)||body.expectedRevision<0)throw Error('Vernieuw de actuele fiche');
 const parsed=ambulanceCall(body.newCall);
 if(!parsed||parsed.code!==next.code||parsed.number<1)throw Error('Kies een vrij roepnummer met prefix '+next.code);
 const reason=typeof body.reason==='string'?body.reason.trim():'';
 if(reason.length<20||reason.length>500||/[<>\x00-\x1f\x7f]/.test(reason))throw Error('Motivering van 20–500 tekens verplicht');
 const trainingId=body.trainingId||null;
 if(trainingId!==null&&(typeof trainingId!=='string'||!/^[A-Za-z0-9_-]{1,120}$/.test(trainingId)))throw Error('Ongeldig opleidingsresultaat');
 const movement=azlsMovement(old,next);
 if(body.expectedMovement!==undefined&&body.expectedMovement!==movement)throw Error('De nieuwe functie past niet bij de gekozen personeelsbeweging');
 const required=next.clinical>old.clinical;
 if(required&&!trainingId)throw Error('Selecteer de geregistreerde geslaagde opleiding voor deze functieverhoging');
 return {old,next,newCall:String(body.newCall).trim().toUpperCase(),reason,trainingId,required,expectedRevision:body.expectedRevision,
  movement};
}
export function azlsTrainingMatches(record,next){
 if(!record||isArchivedTraining(record)||isRetired(record)||record.testRecord===true||record.result!=='geslaagd'||!next)return false;
 const name=fold(record.courseName);
 const labels=next.clinical===3?['arts','opleidingarts','basisopleidingarts']:
  next.clinical===2?['verpleegkundige','opleidingverpleegkundige','verpleegkundigeopleiding','basisopleidingverpleegkundige','verpleegkundigevpk','vpkverpleegkundige','vpk']:
  next.clinical===1?['ambulancier','opleidingambulancier','basisopleidingambulancier','basistraining','basistr']:['stagiair'];
 return labels.includes(name);
}
export function azlsRoleReview(next){
 // Only the confirmed clinical role IDs are known. Never add AZLS leadership,
 // instructors or portal access via this personnel mutation.
 const role=next.clinical===3?'1309532437977497695':next.clinical===2?'1309532437977497696':null;
 return {status:'pending_review',desiredClinicalRoleId:role,knownClinicalRoleIds:['1309532437977497696','1309532437977497695'],leadershipRolesUnchanged:true};
}
export function azlsCallKey(value){
 const c=ambulanceCall(value);
 return c?c.code+'-'+c.number:String(value||'').trim().toUpperCase();
}

 // Only structured explicit results qualify; a completed attendance request or
 // free-text historical dossier note is never interpreted as a passed exam.
export function azlsTrainingEvidence(record,source,id){
 if(!record||isRetired(record)||isArchivedTraining(record)||record.testRecord===true)return null;
 if(source==='dossier'){
  if(record.type!=='opleiding'||record.trainingResult!=='geslaagd'||record.result&&record.result!=='geslaagd')return null;
  return {...record,result:'geslaagd',evidenceId:'case_'+id};
 }
 if(source!=='register'||record.result!=='geslaagd')return null;
 return {...record,evidenceId:id};
}

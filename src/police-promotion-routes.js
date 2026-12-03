import {getFirestore,FieldValue,FieldPath} from 'firebase-admin/firestore';
import {SERIES_LEADERS,personSeries} from './training-request-policy.js';
import {brusselsEventDate} from './personnel-event-date.js';
import {POLICE_RANK_CHOICES,policeRankByName,policeCallNumber,
  policeSubjectGradeOption,canChangePoliceGrade,allowedPoliceGradeChoices} from './personnel-rank-policy.js';
import {orderedCallNumbers} from './callsign-utils.js';
import {PERSONNEL_EDITS_COLLECTION,personnelCallClaimId} from './personnel-editor-policy.js';
import {PERSONNEL_ACTIVITY_COLLECTION} from './personnel-activity.js';
import {personnelDataEnabled} from './personnel-create.js';
import {mayWriteManagement} from './management-utils.js';
import {canReadPersonnelSubject} from './personnel-editor-policy.js';
import {PERSONNEL_LIFECYCLE_COLLECTION} from './personnel-lifecycle-policy.js';
import {isRetired} from './dossier-retirement-policy.js';
import {inspectCallReservation,assignCallReservation,prepareCallRelease,releasePreparedCallClaims} from './personnel-call-ownership.js';

// A proposal never changes grade, callsign, Discord roles or specialties.
// The approval is a single Firestore transaction and creates one effective movement.
export const POLICE_PROMOTION_PROPOSALS='bpd_police_promotion_proposals';
const validId=x=>/^\d{15,22}$/.test(String(x||''));
const validRef=x=>/^[a-zA-Z0-9_-]{12,120}$/.test(String(x||''));
const fail=(status,message)=>Object.assign(new Error(message),{status});
const respond=(res,e)=>{
 if(Number.isInteger(e?.status))return res.status(e.status).json({error:e.message});
 console.error('Politiepromoties:',e?.code||e?.message||'onbekend');
 return res.status(503).json({error:'Promotievoorstellen tijdelijk niet beschikbaar'});
};
export function nextPromotionRank(rank){
 const index=POLICE_RANK_CHOICES.findIndex(item=>item.rank===rank);
 return index<0||index>=POLICE_RANK_CHOICES.length-1?
   null:POLICE_RANK_CHOICES[index+1].rank;
}
export function recommendedPromotionCall(rank,used){
 const option=policeRankByName(rank);
 if(!option)return null;
 const busy=new Set([...used].map(Number));
 // Agent's permanent grade calls are 2xx; 1xx are temporary recruit
 // calls and must NOT be offered for an effective demotion to Agent.
 const hundreds=rank==='Agent'?[2]:option.hundreds;
 const choices=hundreds.flatMap(h=>orderedCallNumbers(h*100,h*100+99))
   .filter(n=>n!==900&&n!==910&&(Math.floor(n/100)!==9||n>=920));
 return choices.find(n=>!busy.has(n))??null;
}
export function validatePromotionDecision(body){
 if(!body||typeof body!=='object'||Array.isArray(body)||
  Object.keys(body).some(k=>!['decision','newRank','newCall','reason'].includes(k)))
  throw fail(400,'Ongeldig promotiebesluit');
 if(!['approve','reject'].includes(body.decision))throw fail(400,'Kies goedkeuren of afwijzen');
 const reason=typeof body.reason==='string'?body.reason.trim():'';
 if(reason.length<20||reason.length>500||/[<>\x00-\x1f\x7f]/.test(reason))
  throw fail(400,'Motivering moet 20 tot 500 tekens bevatten');
 if(body.decision==='reject')return {decision:'reject',reason};
 const newRank=String(body.newRank||'').trim(),newCall=String(body.newCall||'').trim();
 const option=policeRankByName(newRank),number=policeCallNumber(newCall);
 if(!option||number===null||!option.hundreds.includes(Math.floor(number/100))||
   number===900||number===910||(Math.floor(number/100)===9&&number<920))
  throw fail(400,'Kies een geldige graad met een bijpassend roepnummer');
 return {decision:'approve',reason,newRank,newCall:String(number),number};
}
export async function policeOccupiedNumbers(db,roster){
 const [claims,reservations]=await Promise.all([
  db.collection('bpd_personnel_call_claims').where('dept','==','politie').limit(1500).get(),
  db.collection('bpd_callsign_reservations').limit(1500).get()
 ]);
 if(claims.size===1500||reservations.size===1500)
  throw fail(503,'Roepnummerbron te groot om veilig een nummer te kiezen');
 const busy=new Set();
 for(const p of roster)if(p.dept==='politie'){
  const n=policeCallNumber(p.call);if(n!==null)busy.add(n);
 }
 for(const d of [...claims.docs,...reservations.docs]){
  const n=policeCallNumber(d.get('call')||d.id);
  if(n!==null)busy.add(n);
 }
 return busy;
}
const PROMOTION_NOTICES='bpd_personal_promotion_notices';
const noticePersonActive=p=>p?.dept==='politie'&&!['archived','pending'].includes(String(p.lifecycleState||'').toLowerCase())&&!['ONTSLAG','GESCHORST','VERWIJDERD','BLACKLISTED'].includes(String(p.status||'').toUpperCase());
export function promotionNoticeRecipients(proposal,person,event,roster){
 const recipients=new Map(),series=personSeries(person);
 const submitter=proposal.proposedByDiscordId;
 const active=id=>validId(id)&&roster.some(p=>p.personId===id&&noticePersonActive(p));
 for(const id of SERIES_LEADERS[series]||[])if(id!==person.personId&&active(id))recipients.set(id,'reekshoofd');
 if(active(submitter)&&submitter!==person.personId)recipients.set(submitter,'indiener');
 if(event==='approved'&&active(person.personId))recipients.set(person.personId,'personeelslid');
 return [...recipients].map(([id,role])=>({id,role}));
}
function stagePromotionNotices(tx,store,{proposalRef,proposal,person,roster,event,status,reason,rank,call,actor,at}){
 const recipients=promotionNoticeRecipients(proposal,person,event,roster);
 const eventId=event==='supplement'?store.collection(PROMOTION_NOTICES).doc().id:proposalRef.id;
 for(const {id,role} of recipients){
  const ref=store.collection(PROMOTION_NOTICES).doc(id).collection('events').doc(eventId);
  tx.create(ref,{recipientDiscordId:id,recipientRole:role,proposalId:proposalRef.id,
   subjectDiscordId:person.personId,subjectName:person.name||'Personeelslid',series:personSeries(person)||'',
   previousRank:proposal.currentRank||person.rank||'',previousCall:proposal.subjectCall||person.call||'',
   proposedRank:proposal.proposedRank||'',rank:rank||'',call:call||'',event,status,
   reason,decidedBy:actor.name||'Bevoegd kader',createdAt:at,readAt:null});
 }
}
export function promotionNoticeVisible(actor,notice,roster){
 if(!validId(actor?.discordId)||actor.uid!=='discord:'+actor.discordId||!actor.departments?.includes('politie')||
    actor.portalDeveloperReadOnly===true||actor.discordId!==notice.recipientDiscordId||
    !roster.some(p=>p.personId===actor.discordId&&noticePersonActive(p)))return false;
 if(notice.recipientRole==='reekshoofd'){
  const subject=roster.find(p=>p.dept==='politie'&&p.personId===notice.subjectDiscordId);
  const protectedRank=[subject?.call,notice.previousCall,notice.call].some(call=>{const n=policeCallNumber(call);return n!==null&&n>=900});
  return Boolean(subject&&notice.series&&personSeries(subject)===notice.series&&
    SERIES_LEADERS[notice.series]?.includes(actor.discordId)&&(!protectedRank||canReadPersonnelSubject(actor,subject)));
 }
 return notice.recipientRole==='indiener'||(notice.recipientRole==='personeelslid'&&notice.subjectDiscordId===actor.discordId);
}
const exactSubject=(snapshot,id)=>{
 const matches=snapshot.data.filter(p=>p.dept==='politie'&&p.personId===id);
 if(matches.length!==1)throw fail(409,'Politiepersoneelsfiche is niet eenduidig');
 return matches[0];
};
export function promotionOriginalGradeMatches(proposal,person){
 const previous=policeSubjectGradeOption({rank:proposal.currentRank,call:proposal.subjectCall||person.call});
 const actual=policeSubjectGradeOption(person);
 return Boolean(previous&&actual&&previous.grade===actual.grade&&policeCallNumber(proposal.subjectCall||person.call)===policeCallNumber(person.call));
}
export function installPolicePromotionRoutes(app,{requireUser,getSnapshot,onPersonnelChanged=()=>{}}){
 const db=()=>getFirestore();
 const effectivePromotionEnabled=()=>personnelDataEnabled(process.env)&&
  process.env.BPD_ENABLE_PERSONNEL_WRITES==='true'&&
  process.env.BPD_PERSONNEL_OVERRIDES_ACTIVE==='true'&&
  process.env.BPD_ENABLE_PERSONNEL_RANK_CHANGES==='true';
 const proposals=()=>db().collection(POLICE_PROMOTION_PROPOSALS);
 const requireCurrent=async()=>{
  const roster=await getSnapshot({forceRefresh:true});
  if(roster.stale)throw fail(503,'Personeelsbron moet actueel zijn');
  return roster;
 };
 // Suggestions never reserve a number, and require real approval authority.
 app.get('/api/police-promotions/suggestion',requireUser,async(req,res)=>{
  try{
   const id=String(req.query.discordId||''),rank=String(req.query.rank||'');
   if(!validId(id)||!policeRankByName(rank))throw fail(400,'Ongeldige promotievraag');
   const roster=await requireCurrent(),person=exactSubject(roster,id);
   // A verified officer may draft a movement proposal even when the
   // independent effective-rank write permission is unavailable on that fiche.
   // This read-only suggestion does not grant or perform a personnel edit.
   const effectiveAuthorized=canChangePoliceGrade(req.bpd,person);
   const managementAuthorized=mayWriteManagement(req.bpd,'politie','personeelsbeweging')&&
     canReadPersonnelSubject(req.bpd,person);
   if(!effectiveAuthorized&&!managementAuthorized)
    throw fail(403,'Geen bevoegdheid om een roepnummervoorstel op te vragen');
   const current=policeSubjectGradeOption(person),wanted=policeRankByName(rank);
   // Reading a number suggestion DOES NOT change rank or grant rank access.
   // Do not make the preview fail merely because a short-lived Discord write
   // proof expired between opening the dossier and asking for a free number.
   if(!current||!wanted||wanted.grade===current.grade)
    throw fail(400,'Selecteer een andere geldige politiegradatie');
   const choices=allowedPoliceGradeChoices(req.bpd);
   const effectivePermitted=effectiveAuthorized&&choices.includes(rank);
   // A verified case officer can preview lower-cadre numbers, but may not
   // preview protected 9xx officer/corps numbers without effective permission.
   if(!effectivePermitted&&(!managementAuthorized||wanted.grade>6))
    throw fail(403,'Deze rang vereist een actuele bevoegdheid van Korpsleiding');
   const used=await policeOccupiedNumbers(db(),roster.data);
   res.set('Cache-Control','private, no-store');
   return res.json({rank,call:recommendedPromotionCall(rank,used),
     currentRank:person.rank,currentCall:person.call,series:person.series||'',
     effectiveAuthorizationVerified:effectivePermitted});
  }catch(e){return respond(res,e)}
 });
 app.get('/api/police-promotions/pending',requireUser,async(req,res)=>{
  try{
   const roster=await requireCurrent();
   const [rows,used]=await Promise.all([
    proposals().where('status','==','pending').limit(150).get(),
    policeOccupiedNumbers(db(),roster.data)
   ]);
   const pending=[];
   for(const row of rows.docs){
    const data=row.data(),id=data.discordId;
    if(!validId(id))continue;
    const person=roster.data.find(p=>p.dept==='politie'&&p.personId===id);
    if(!person||!canChangePoliceGrade(req.bpd,person))continue;
    const current=policeSubjectGradeOption(person);
    if(!current)continue;
    const choices=allowedPoliceGradeChoices(req.bpd)
      .filter(rank=>(policeRankByName(rank)?.grade??-1)>current.grade);
    if(!choices.length)continue;
    const suggested=choices.includes(data.proposedRank)?data.proposedRank:
      (choices.includes(nextPromotionRank(current.rank))?nextPromotionRank(current.rank):choices[0]);
    pending.push({id:row.id,discordId:id,name:person.name,call:person.call,
     currentRank:person.rank,series:person.series||'',
     proposedRank:data.proposedRank,originalRank:data.currentRank||person.rank,obsolete:!promotionOriginalGradeMatches(data,person),details:String(data.details||'').slice(0,4000),
     proposedBy:String(data.proposedByName||'Bevoegd kader').slice(0,120),
     eventDate:data.eventDate,createdAt:data.createdAt?.toDate?.()?.toISOString?.()||null,
     choices,suggestedRank:suggested,suggestedCall:recommendedPromotionCall(suggested,used)});
   }
   pending.sort((a,b)=>String(b.createdAt||'').localeCompare(String(a.createdAt||'')));
   res.set('Cache-Control','private, no-store');
   return res.json({pending,limited:rows.size===150});
  }catch(e){return respond(res,e)}
 });
 // Scoped personal inbox, separate from rank-change and dossier write rights.
 app.get('/api/police-promotions/notifications',requireUser,async(req,res)=>{
  try{
   res.set('Cache-Control','private, no-store');
   const actor=req.bpd;
   if(!validId(actor?.discordId)||actor.uid!=='discord:'+actor.discordId||!actor.departments?.includes('politie')||actor.portalDeveloperReadOnly===true)
    return res.json({notifications:[],unread:0});
   const roster=await getSnapshot();
   if(roster.stale)throw fail(503,'Personeelsbron niet actueel');
   const rows=await db().collection(PROMOTION_NOTICES).doc(actor.discordId).collection('events').orderBy('createdAt','desc').limit(200).get();
   const notifications=[];
   for(const doc of rows.docs){
    const x=doc.data();
    if(!promotionNoticeVisible(actor,x,roster.data))continue;
    const subject=roster.data.find(p=>p.dept==='politie'&&p.personId===x.subjectDiscordId);
    const dossierAllowed=Boolean(subject&&canReadPersonnelSubject(actor,subject));
    notifications.push({id:doc.id,role:x.recipientRole,event:x.event,status:x.status,
     subjectName:x.subjectName,series:x.series,previousRank:x.previousRank,previousCall:x.previousCall,
     proposedRank:x.proposedRank,rank:x.rank,call:x.call,decidedBy:x.decidedBy,
     reason:(dossierAllowed||x.recipientRole==='personeelslid')?x.reason:'',
     dossierUrl:dossierAllowed?'/dossiercentrum.html?'+new URLSearchParams({dept:'politie',discordId:x.subjectDiscordId}):null,
     createdAt:x.createdAt?.toDate?.()?.toISOString?.()||null,readAt:x.readAt?.toDate?.()?.toISOString?.()||null});
   }
   return res.json({notifications,unread:notifications.filter(x=>!x.readAt).length,limited:rows.size===200});
  }catch(e){return respond(res,e)}
 });
 app.post('/api/police-promotions/notifications/:id/read',requireUser,async(req,res)=>{
  try{
   const actor=req.bpd,id=req.params.id;
   if(!validId(actor?.discordId)||actor.uid!=='discord:'+actor.discordId||!actor.departments?.includes('politie')||actor.portalDeveloperReadOnly===true)throw fail(403,'Geen toegang');
   if(!validRef(id)||Object.keys(req.body||{}).length)throw fail(400,'Ongeldige leesbevestiging');
   const roster=await getSnapshot();if(roster.stale)throw fail(503,'Personeelsbron niet actueel');
   const ref=db().collection(PROMOTION_NOTICES).doc(actor.discordId).collection('events').doc(id);
   await db().runTransaction(async tx=>{
    const row=await tx.get(ref);
    if(!row.exists||!promotionNoticeVisible(actor,row.data(),roster.data))throw fail(404,'Melding niet gevonden');
    if(!row.get('readAt'))tx.update(ref,{readAt:FieldValue.serverTimestamp()});
   });
   return res.json({saved:true});
  }catch(e){return respond(res,e)}
 });
 // Processed proposals are archived by status, never physically removed.
 app.get('/api/police-promotions/archive',requireUser,async(req,res)=>{
  try{
   const roster=await getSnapshot({forceRefresh:true,includeArchived:true});
   if(roster.stale)throw fail(503,'Personeelsbron niet actueel');
   const rows=await proposals().where('status','in',['approved','rejected']).limit(501).get();
   const archive=[];
   for(const d of rows.docs){
    const x=d.data(),matches=roster.data.filter(p=>p.dept==='politie'&&p.personId===x.discordId);
    if(matches.length!==1||!canChangePoliceGrade(req.bpd,matches[0]))continue;
    archive.push({id:d.id,discordId:x.discordId,name:matches[0].name,call:matches[0].call,
     readAt:x.readBy?.[req.bpd.uid]?.toDate?.()?.toISOString?.()||null,
     status:x.status,originalRank:x.currentRank,proposedRank:x.proposedRank,approvedRank:x.approvedRank||null,approvedCall:x.approvedCall||null,
     proposedBy:x.proposedByName||'Bevoegd kader',details:String(x.details||'').slice(0,4000),eventDate:x.eventDate,
     decisionReason:x.decisionReason||'',decidedBy:x.decidedByName||x.decidedByDiscordId||'',decidedAt:x.decidedAt?.toDate?.()?.toISOString?.()||null,
     supplements:Array.isArray(x.supplements)?x.supplements.slice(-20).map(n=>({text:n.text,by:n.byName,date:n.date})):[]});
   }
   archive.sort((a,b)=>String(b.decidedAt||'').localeCompare(String(a.decidedAt||'')));
   res.set('Cache-Control','private, no-store');return res.json({archive,limited:rows.size>500});
  }catch(e){return respond(res,e)}
 });
 // Personal read receipts only: never change the proposal or dossier decision.
 app.post('/api/police-promotions/read',requireUser,async(req,res)=>{
  try{
   const uid=req.bpd.uid,ids=req.body?.ids;
   if(!uid)throw fail(403,'Geen toegang');
   if(!Array.isArray(ids)||ids.length<1||ids.length>100||ids.some(id=>typeof id!=='string'||!validRef(id))||Object.keys(req.body).length!==1)throw fail(400,'Ongeldige leesbevestiging');
   const roster=await getSnapshot({forceRefresh:true,includeArchived:true});
   if(roster.stale)throw fail(503,'Personeelsbron niet actueel');
   const refs=[...new Set(ids)].map(id=>proposals().doc(id));
   await db().runTransaction(async tx=>{
    const rows=await Promise.all(refs.map(ref=>tx.get(ref)));
    for(const row of rows){
     if(!row.exists||!['approved','rejected'].includes(row.get('status'))||!validId(row.get('discordId')))throw fail(409,'Alleen afgehandelde voorstellen kunnen uit het overzicht');
     if(!canChangePoliceGrade(req.bpd,exactSubject(roster,row.get('discordId'))))throw fail(403,'Geen bevoegdheid');
    }
    for(let i=0;i<rows.length;i++)if(!rows[i].get('readBy')?.[uid])tx.update(refs[i],new FieldPath('readBy',uid),FieldValue.serverTimestamp());
   });
   return res.json({saved:true});
  }catch(e){return respond(res,e)}
 });
 app.post('/api/police-promotions/:id/supplement',requireUser,async(req,res)=>{
  try{
   const id=String(req.params.id||''),note=typeof req.body?.note==='string'?req.body.note.trim():'';
   if(!validRef(id)||note.length<5||note.length>1000||/[<>\x00-\x1f\x7f]/.test(note))throw fail(400,'Aanvulling moet 5–1000 tekens bevatten');
   const ref=proposals().doc(id),initial=await ref.get(),discordId=initial.get('discordId');
   if(!initial.exists||!['approved','rejected'].includes(initial.get('status'))||!validId(discordId))throw fail(409,'Geen afgehandeld voorstel');
   const roster=await getSnapshot({forceRefresh:true,includeArchived:true});
   if(roster.stale)throw fail(503,'Personeelsbron niet actueel');
   const person=exactSubject(roster,discordId);
   if(!canChangePoliceGrade(req.bpd,person))throw fail(403,'Geen bevoegdheid');
   const store=db(),caseRef=store.collection('bpd_cases').doc('politie_'+discordId).collection('entries').doc(id);
   await store.runTransaction(async tx=>{
    const [current,entry]=await Promise.all([tx.get(ref),tx.get(caseRef)]);
    if(!['approved','rejected'].includes(current.get('status'))||current.get('discordId')!==discordId||
      !entry.exists||isRetired(entry.data())||entry.get('type')!=='promotievoorstel'||entry.get('proposalStatus')!==current.get('status'))throw fail(409,'Dossier en besluit vereisen controle');
    const notes=Array.isArray(current.get('supplements'))?current.get('supplements'):[];
    if(notes.length>=20)throw fail(409,'Maximum bereikt; voeg verdere toelichting toe in het dossier');
    const item={text:note,byDiscordId:req.bpd.discordId,byName:req.bpd.name||'Bevoegd kader',date:new Date().toISOString()};
    const at=FieldValue.serverTimestamp(),supplements=[...notes,item];
    tx.update(ref,{supplements,updatedAt:at});tx.update(caseRef,{decisionSupplements:supplements,modifiedAt:at});
    stagePromotionNotices(tx,store,{proposalRef:ref,proposal:current.data(),person,roster:roster.data,event:'supplement',status:current.get('status'),
     reason:note,rank:current.get('approvedRank'),call:current.get('approvedCall'),actor:req.bpd,at});
    tx.create(ref.collection('audit').doc(),{action:'supplement',...item,at});
    tx.create(caseRef.collection('audit').doc(),{action:'promotion_supplement',...item,at});
   });return res.json({saved:true});
  }catch(e){return respond(res,e)}
 });
 app.post('/api/police-promotions/:id/decision',requireUser,async(req,res)=>{
  try{
   const id=String(req.params.id||'');
   if(!validRef(id))throw fail(400,'Ongeldige promotieverwijzing');
   const input=validatePromotionDecision(req.body);
   if(input.decision==='approve'&&!effectivePromotionEnabled())
    throw fail(503,'Effectieve rangwijzigingen staan in deze omgeving nog niet aan');
   const proposalRef=proposals().doc(id),initial=await proposalRef.get();
   if(!initial.exists||initial.get('status')!=='pending')
    throw fail(409,'Voorstel bestaat niet meer of is reeds behandeld');
   const discordId=initial.get('discordId');
   if(!validId(discordId))throw fail(409,'Personeelsidentiteit ontbreekt');
   const roster=await requireCurrent(),person=exactSubject(roster,discordId);
   if(!canChangePoliceGrade(req.bpd,person))
    throw fail(403,'Alleen bevoegd Officierenkader of Korpsleiding mag goedkeuren');
   if(req.bpd.discordId===discordId)throw fail(403,'Eigen promotie goedkeuren is niet toegestaan');
   if(input.decision==='approve'&&!promotionOriginalGradeMatches(initial.data(),person))
    throw fail(409,'Rang is sinds indiening veranderd. Het verouderde voorstel kan worden afgewezen');
   const before=policeSubjectGradeOption(person),after=policeRankByName(input.newRank);
   const allowed=allowedPoliceGradeChoices(req.bpd);
   if(input.decision==='approve'&&(!before||!after||after.grade<=before.grade||
     !allowed.includes(input.newRank)))
    throw fail(403,'De nieuwe rang is niet toegestaan voor jouw bevoegdheid');
   if(input.decision==='approve'){
    const busy=await policeOccupiedNumbers(db(),roster.data);
    // An officer's old callsign may be reused by the same officer, but
    // an approved promotion always crosses a callsign hundred.
    if(busy.has(input.number))throw fail(409,'Het gekozen roepnummer is reeds bezet of gereserveerd');
   }
   const store=db(),editRef=store.collection(PERSONNEL_EDITS_COLLECTION).doc('politie_'+discordId);
   const caseRoot=store.collection('bpd_cases').doc('politie_'+discordId);
   const caseRef=caseRoot.collection('entries').doc(id);
   const eventRef=caseRoot.collection('entries').doc();
   const notice=store.collection('bpd_notices').doc('politie').collection('events').doc();
   const activity=store.collection(PERSONNEL_ACTIVITY_COLLECTION).doc();
   const newClaim=input.decision==='approve'?store.collection('bpd_personnel_call_claims')
      .doc(personnelCallClaimId('politie',input.newCall)):null;
   const oldClaim=input.decision==='approve'?store.collection('bpd_personnel_call_claims')
      .doc(personnelCallClaimId('politie',person.call)):null;
   const reservation=input.decision==='approve'?store.collection('bpd_callsign_reservations')
      .doc(input.newCall):null;
   const lifeRef=store.collection(PERSONNEL_LIFECYCLE_COLLECTION).doc('politie_'+discordId);
   const at=FieldValue.serverTimestamp();
   const result=await store.runTransaction(async tx=>{
    const [current,entry,edit,newHold,oldHold,fixed,life]=await Promise.all([
      tx.get(proposalRef),tx.get(caseRef),tx.get(editRef),
      newClaim?tx.get(newClaim):null,
      oldClaim&&newClaim.id!==oldClaim.id?tx.get(oldClaim):null,
      reservation?tx.get(reservation):null,tx.get(lifeRef)
    ]);
    if(!current.exists||current.get('status')!=='pending'||
      current.get('discordId')!==discordId)throw fail(409,'Voorstel werd intussen behandeld');
    if(!entry.exists||isRetired(entry.data())||entry.get('type')!=='promotievoorstel'||
      entry.get('proposalStatus')!=='pending')
      throw fail(409,'Het oorspronkelijke voorstel is niet meer geldig');
    if(input.decision==='approve'){
      const data=edit.data()||{},revision=Number.isSafeInteger(data.revision)?data.revision:0;
      if(['archived','pending'].includes(life.get('state')))throw fail(409,'Dienstverband is niet actief');
      if(!promotionOriginalGradeMatches(current.data(),person))throw fail(409,'Voorstel is verouderd; wijs het gemotiveerd af');
      if((data.approvedRankEdit===true&&data.rank!==person.rank)||
        ((life.get('reentryCall')||data.call)&&policeCallNumber(life.get('reentryCall')||data.call)!==policeCallNumber(person.call)))
        throw fail(409,'De personeelsfiche is intussen gewijzigd. Vernieuw eerst');
      if(newHold?.exists&&newHold.get('discordId')!==discordId||
         fixed?.exists&&fixed.get('discordId')!==discordId)
        throw fail(409,'Roepnummer is intussen bezet of gereserveerd');
      const shared=await inspectCallReservation(tx,store,'politie',input.newCall);
      if(shared.blocked.some(d=>d.get('discordId')!==discordId))throw fail(409,'Roepnummer intussen gereserveerd');
      const release=await prepareCallRelease(tx,store,[person]);
      // Preserve the existing series for ALL grade changes; in particular
      // Aspirant Inspecteur -> Inspecteur stays in the same basiskaderreeks.
      tx.set(editRef,{dept:'politie',discordId,
        name:data.name??person.name,status:data.status??person.status,
        rank:input.newRank,call:input.newCall,approvedRankEdit:true,
        revision:revision+1,updatedAt:at,
        updatedByUid:req.bpd.uid,updatedByDiscordId:req.bpd.discordId},{merge:true});
      assignCallReservation(tx,store,{...shared,blocked:[]},'politie',input.newCall,discordId,{updatedAt:at});
      releasePreparedCallClaims(tx,release.filter(ref=>!shared.docs.some(d=>d.ref.path===ref.path)));
      if(life.get('reentryCall'))tx.update(lifeRef,{reentryCall:input.newCall});
      tx.set(caseRoot,{dept:'politie',discordId,name:person.name,rank:input.newRank,call:input.newCall,updatedAt:at},{merge:true});
      tx.create(editRef.collection('audit').doc(),{
        action:'promotion',source:'approved_promotion_proposal',
        proposalId:id,previousRank:person.rank,newRank:input.newRank,
        previousCall:person.call,newCall:input.newCall,
        reason:input.reason,revision:revision+1,actorUid:req.bpd.uid,
        actorDiscordId:req.bpd.discordId,at
      });
      tx.create(eventRef,{
        type:'personeelsbeweging',reportCategory:'personeelsbeweging',
        source:'approved-promotion-proposal',promotionProposalId:id,
        dept:'politie',subjectDiscordId:discordId,
        subjectNameAtCreation:person.name,subjectCallAtCreation:person.call,
        subjectRankAtCreation:person.rank,eventDate:brusselsEventDate(),
        movement:'Promotie',previousRank:person.rank,newRank:input.newRank,
        previousCall:person.call,newCall:input.newCall,
        details:'Promotie na goedkeuring voorstel '+id+': '+person.rank+
         ' ('+person.call+') → '+input.newRank+' ('+input.newCall+
         '). Motivering: '+input.reason+
         '. Discord-roltoewijzing afzonderlijk controleren.',
        registeredBy:{discordId:req.bpd.discordId,name:req.bpd.name||'Bevoegd kader',
          call:req.bpd.call||''},submittedBy:{uid:req.bpd.uid,email:req.bpd.email||null},
        createdAt:at,modifiedAt:null
      });
      tx.create(notice,{caseId:'politie_'+discordId,entryId:eventRef.id,
        type:'personeelsbeweging',dept:'politie',createdAt:at});
      tx.create(activity,{type:'promotion',dept:'politie',discordId,
        name:person.name,before:person.rank,after:input.newRank,
        previousCall:person.call,newCall:input.newCall,reason:input.reason,
        dossierCaseLogged:true,actorDiscordId:req.bpd.discordId,at});
      if(person.call!==input.newCall)
        tx.create(store.collection(PERSONNEL_ACTIVITY_COLLECTION).doc(),{
          type:'callsign_changed',rankMovement:true,dept:'politie',discordId,
          name:person.name,before:person.call,after:input.newCall,
          reason:input.reason,actorDiscordId:req.bpd.discordId,at});
    }
    const status=input.decision==='approve'?'approved':'rejected';
    stagePromotionNotices(tx,store,{proposalRef,proposal:current.data(),person,roster:roster.data,event:status,status,
     reason:input.reason,rank:input.newRank,call:input.newCall,actor:req.bpd,at});
    tx.update(proposalRef,{status,decidedAt:at,decidedByDiscordId:req.bpd.discordId,
      decisionReason:input.reason,decidedByName:req.bpd.name||'Bevoegd kader',updatedAt:at,
      ...(status==='approved'?{approvedRank:input.newRank,approvedCall:input.newCall,
        movementEntryId:eventRef.id}:{})});
    tx.update(caseRef,{proposalStatus:status,
      decisionReason:input.reason,decidedByDiscordId:req.bpd.discordId,decidedByName:req.bpd.name||'Bevoegd kader',
      decidedAt:at,...(status==='approved'?{
        effectiveRank:input.newRank,effectiveCall:input.newCall,
        approvedMovementEntryId:eventRef.id}:{})});
    tx.create(proposalRef.collection('audit').doc(),{
      action:status,byDiscordId:req.bpd.discordId,reason:input.reason,
      ...(status==='approved'?{rank:input.newRank,call:input.newCall}:{}),at});
    return {approved:status==='approved',status,rank:input.newRank||null,
      call:input.newCall||null,entryId:status==='approved'?eventRef.id:null};
   });
   let rosterConfirmed=null;
   if(result.approved){
    onPersonnelChanged();
    try{
     const fresh=await requireCurrent(),updated=exactSubject(fresh,discordId);
     rosterConfirmed=updated.rank===result.rank&&policeCallNumber(updated.call)===policeCallNumber(result.call);
    }catch{rosterConfirmed=false}
   }
   res.set('Cache-Control','private, no-store');
   return res.json({saved:true,...result,rosterConfirmed,dossierUrl:'/dossiercentrum.html?'+new URLSearchParams({dept:'politie',discordId}),discordRolesChanged:false,
     manualDiscordRoleReview:result.approved,
     semiAnonymousAutomatic:result.approved&&input.number>=400});
  }catch(e){return respond(res,e)}
 });
}

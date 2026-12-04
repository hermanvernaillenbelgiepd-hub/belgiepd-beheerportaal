// Flag-gated service applications. Candidate OAuth is independent of staff
// accounts; every service-lead review repeats the current dossier authorization.
// No route provisions personnel, callsigns, permissions, or Discord roles.
import {getAuth} from 'firebase-admin/auth';
import {discordSessionFresh} from './portal-session-policy.js';
import {getFirestore} from 'firebase-admin/firestore';
import {timingSafeEqual} from 'node:crypto';
import {publicApplicationQuestions,applicationReviewChoices,scenarioReviewCriteria,cleanInteractiveApplication,TRAINING_REFUSAL_REASON}
 from './application-quiz.js';
import {issueApplicationTimer,applicationElapsedSeconds,declaredApplicationAiUse} from './application-review-metadata.js';
import {APPLICATION_TRACKS,APPLICATION_DEPARTMENTS,APPLICATION_OPENINGS_COLLECTION,
 applicationTrack,trackForApplication,policeTrackEligibility,canManageTrack,
 isCentralApplicationAuthority,cleanOpeningChange}
 from './application-tracks-policy.js';
import {verifiedDiscordIdentity,USER_COLLECTION} from './user-access.js';
import {verifyGuildAuthorizationRoles} from './discord-guild-authorization.js';
import {MOTOR_INSTRUCTOR_DISCORD_ID} from './motor-instructor-roster-policy.js';
import {APPLICATION_STAGE_TRACKS,applicationStageEnabled,syncApplicationStage} from './application-stage-policy.js';
import {sandboxScenarios,runApplicationSandbox} from './application-sandbox.js';
import {
 SERVICE_APPLICATION_DEPARTMENTS,SERVICE_APPLICATION_COLLECTION,
 SERVICE_EVIDENCE_COLLECTION,serviceApplicationsReady,serviceEvidenceIngestReady,
 applicationKey,cleanServiceApplication,cleanServiceDecision,
 nextServiceApplicationStatus,canViewServiceApplications,
 canReviewServiceApplications,normalizeServiceEvidenceBody,signServiceEvidence,
 evaluateSignedServiceEvidence,publicServiceApplication
} from './service-applications-policy.js';
const ID=/^\d{15,22}$/;
const denied=(res,status,message)=>res.status(status).json({error:message});
const issue=(message,status=403)=>Object.assign(Error(message),{status});
function safeApplication(doc){
 const result=publicServiceApplication(doc);
 if(!result)return null;
 return {...result,createdAt:typeof result.createdAt==='string'?result.createdAt:result.createdAt?.toDate?.()?.toISOString()||null,
  updatedAt:typeof result.updatedAt==='string'?result.updatedAt:result.updatedAt?.toDate?.()?.toISOString()||null};
}
function safeReviewerApplication(data){
 const entry=safeApplication(data);
 if(!entry)return null;
 return {...entry,applicantName:data.applicantName||null,
  experienceLevel:data.experienceLevel||null,
  experienceDetails:data.experienceDetails||'',
  expectations:data.expectations||'',strengths:data.strengths||'',
  trainingWilling:data.trainingWilling??null,
  applicantAge:data.applicantAge??null,
  introduction:data.introduction||'',
  followsYoungerLeader:data.followsYoungerLeader??null,
  respectsHierarchy:data.respectsHierarchy??null,
  interviewNotes:data.interviewNotes||null,
  quizSummary:data.quiz?.total?{total:data.quiz.total,
   correctCount:data.quiz.correctCount,version:data.quiz.version}:null,
  quizChoices:applicationReviewChoices(data.department,data.track||data.department,data.quiz),
  stageIntegrated:data.stageIntegrated===true,
  scenario:data.scenario||null,
  scenarioCriteria:scenarioReviewCriteria(data.department,data.track||data.department,data.scenario),
  formElapsedSeconds:Number.isSafeInteger(data.formElapsedSeconds)?data.formElapsedSeconds:null,
  declaredAiUse:declaredApplicationAiUse(data.declaredAiUse)};
}
function evidenceStateFromDoc(data,id,env,now){
 return evaluateSignedServiceEvidence(data,id,env.BPD_FIVEM_EVIDENCE_SECRET,now);
}
const statusOpen=env=>serviceApplicationsReady(env);
const restricted=env=>({enabled:statusOpen(env),departments:APPLICATION_DEPARTMENTS,
 tracks:APPLICATION_TRACKS.map(x=>({...x})),
 applicationsRequireTrustedEvidence:true,automaticPersonnelEntry:false,
 automaticDiscordRoles:false});
const isOpen=doc=>doc?.open===true;
async function trackOpen(db,track){
 const doc=await db.collection(APPLICATION_OPENINGS_COLLECTION).doc(track).get();
 return isOpen(doc.data());
}
async function readOpenings(db){
 const docs=await Promise.all(APPLICATION_TRACKS.map(t=>
   db.collection(APPLICATION_OPENINGS_COLLECTION).doc(t.id).get()));
 return Object.fromEntries(APPLICATION_TRACKS.map((t,i)=>[t.id,{
   open:isOpen(docs[i].data()),revision:docs[i].data()?.revision||0
 }]));
}
export function installServiceApplicationRoutes(app,{
 requireReviewer,requireManager=requireReviewer,getSnapshot,
 verifyToken=token=>getAuth().verifyIdToken(token),
 getMember=id=>getFirestore().collection('bpd_discord_auth').doc(id).get(),
 getAccount=id=>getFirestore().collection(USER_COLLECTION).doc(id).get(),
 dbFactory=getFirestore,env=process.env,now=()=>new Date(),
 verifyInstructorRoles=id=>verifyGuildAuthorizationRoles(id,{env})
}={}){
 async function ownDiscord(req,res,next){
  res.set('Cache-Control','private, no-store');
  const bearer=/^Bearer (\S+)$/.exec(req.get('Authorization')||'')?.[1];
  if(!bearer)return denied(res,401,'Meld je aan via je eigen Discord-account');
  let decoded;
  try{decoded=await verifyToken(bearer)}
  catch{return denied(res,401,'Discord-aanmelding verlopen of ongeldig')}
  if(!discordSessionFresh(decoded,now().getTime()))
   return denied(res,401,'Je Discord-sessie van 24 uur is verlopen; meld je opnieuw aan');
  const id=decoded?.uid?.startsWith('discord:')?decoded.uid.slice(8):'';
  if(!ID.test(id))return denied(res,403,'Een persoonlijke Discord-login is vereist');
  let member,account;
  try{[member,account]=await Promise.all([getMember(id),getAccount(id)])}
  catch{return denied(res,503,'Discord-gegevens tijdelijk niet controleerbaar')}
  if(verifiedDiscordIdentity(decoded,member?.data?.(),env.DISCORD_GUILD_ID,now().getTime())!==id)
   return denied(res,403,'Discord-lidmaatschap moet opnieuw worden geverifieerd');
  if(account?.data?.()?.status==='blocked')
   return denied(res,403,'Je portaalaccount is geblokkeerd');
  req.serviceApplicant={id,uid:decoded.uid};
  return next();
 }
 async function reviewScope(req,res,next){
  res.set('Cache-Control','private, no-store');
  if(!statusOpen(env))return req.method==='GET'?
   res.json({...restricted(env),cases:[],reviewer:false}):
   denied(res,503,'Sollicitaties zijn nog gesloten');
  const routeTrack=req.params?.track?applicationTrack(req.params.track):null;
  if(req.params?.track&&!routeTrack)
   return denied(res,400,'Ongeldige sollicitatiecategorie');
  // Never let a ?dept query override the real department of a dossier path.
  // Otherwise a service manager could request another service's candidate.
  const dept=routeTrack?.department||String(req.query?.dept||req.params?.dept||'');
  if(!APPLICATION_DEPARTMENTS.includes(dept))
   return denied(res,400,'Ongeldige hulpdienst');
  let roster;
  try{
   const snap=await getSnapshot();
   if(snap?.stale||!Array.isArray(snap?.data))return denied(res,503,'Personeelsbron niet actueel');
   roster=snap.data;
  }catch{return denied(res,503,'Personeelsbron niet beschikbaar')}
  const actor=req.bpd;
  const generalView=canViewServiceApplications(actor,dept,roster);
  // A verified instructor may review only the MOTARD track; the display
  // roster API is NEVER used for authorization or decision rights.
  let instructor=false;
  if(!generalView&&dept==='politie'&&
     (!routeTrack||routeTrack.id==='politie_motard')&&
     actor?.uid==='discord:'+actor.discordId&&
     actor.departments?.includes('politie')&&
     actor.portalDeveloperReadOnly!==true&&actor.portalTechnicalMode!==true&&
     policeTrackEligibility('politie_motard',actor.discordId,roster).allowed){
   try{
    const live=await verifyInstructorRoles(actor.discordId);
    instructor=live?.status==='ok'&&
     Array.isArray(live.roleIds)&&MOTOR_INSTRUCTOR_DISCORD_ID!==null&&
     live.roleIds.includes(MOTOR_INSTRUCTOR_DISCORD_ID);
   }catch{/* Fail closed on unavailable Discord authorization. */}
  }
  if(!generalView&&!instructor)
   return denied(res,403,'Geen inzage in sollicitaties van deze hulpdienst of specialisatie');
  req.serviceReviewer={dept,roster,
   instructorTrack:instructor?'politie_motard':null,
   canDecide:instructor||canReviewServiceApplications(actor,dept,roster),
   canOverride:isCentralApplicationAuthority(actor)};
  next();
 }
 // Test mode is independent of real application openings and FiveM availability.
 // No Firestore factory or mutation is reachable from either sandbox handler.
 function sandboxAuthority(req,res,next){
  res.set('Cache-Control','private, no-store');
  if(!isCentralApplicationAuthority(req.bpd))return denied(res,403,'TESTMODUS is uitsluitend voor geverifieerd Politie OK/KL');
  return next();
 }
 app.get('/api/service-applications/test-mode',requireManager,sandboxAuthority,(_req,res)=>
  res.json({simulation:true,persisted:false,scenarios:sandboxScenarios()}));
 app.post('/api/service-applications/test-mode',requireManager,sandboxAuthority,(req,res)=>{
  try{return res.json(runApplicationSandbox(req.body))}
  catch(e){return denied(res,e.status||400,e.status?e.message:'Ongeldig testscenario')}
 });
 // Only prompts/options are public: never publish answer keys or scores.
 app.get('/api/service-applications/questions',(req,res)=>{
  res.set('Cache-Control','no-store');
  try{
   const dept=req.query?.department,track=req.query?.track;
   if(track!==undefined&&(typeof track!=='string'||!trackForApplication(dept,track)))
    return denied(res,400,'Ongeldige sollicitatiecategorie');
   return res.json(publicApplicationQuestions(dept,track,req.query?.variation==='1'));
  }
  catch{return denied(res,400,'Onbekende sollicitatiedienst')}
 });
 // Opening switches are independently audited operational decisions. They
 // do NOT bypass the technical trusted-FiveM gate or the applicant checks.
 app.get('/api/service-applications/status',async(_req,res)=>{
  res.set('Cache-Control','no-store');
  try{
   const openings=await readOpenings(dbFactory());
   return res.json({...restricted(env),openings,
     ingestConfigured:serviceEvidenceIngestReady(env)});
  }catch{return res.json({...restricted(env),openings:{},
     ingestConfigured:false,configurationAvailable:false})}
 });
 async function openingScope(req,res,next){
  const track=applicationTrack(String(req.body?.track||req.query?.track||''));
  if(!track)return denied(res,400,'Kies een geldige sollicitatie');
  let snapshot;
  try{snapshot=await getSnapshot({forceRefresh:true})}
  catch{return denied(res,503,'Personeelsbron niet bereikbaar')}
  if(snapshot?.stale||!Array.isArray(snapshot?.data))
   return denied(res,503,'Personeelsbron is niet actueel');
  const special=canManageTrack(req.bpd,track.id,snapshot.data);
  const allowed=special===null?
    canReviewServiceApplications(req.bpd,track.department,snapshot.data):special;
  if(!allowed)return denied(res,403,'Geen geverifieerde bevoegdheid voor deze sollicitatie');
  req.applicationOpeningTrack=track;next();
 }
 app.get('/api/service-applications/openings',requireManager,openingScope,async(req,res)=>{
  res.set('Cache-Control','private, no-store');
  try{
   const snap=await dbFactory().collection(APPLICATION_OPENINGS_COLLECTION)
     .doc(req.applicationOpeningTrack.id).get();
   return res.json({track:req.applicationOpeningTrack,open:isOpen(snap.data()),
     revision:snap.data()?.revision||0,technicalReady:statusOpen(env),
     ingestConfigured:serviceEvidenceIngestReady(env)});
  }catch{return denied(res,503,'Sollicitatie-instellingen niet bereikbaar')}
 });
 app.post('/api/service-applications/openings',requireManager,openingScope,async(req,res)=>{
  res.set('Cache-Control','private, no-store');
  let change;
  try{change=cleanOpeningChange(req.body)}
  catch(e){return denied(res,400,e.message)}
  try{
   const db=dbFactory(),ref=db.collection(APPLICATION_OPENINGS_COLLECTION).doc(change.track);
   const at=now().toISOString();
   const updated=await db.runTransaction(async tx=>{
    const existing=await tx.get(ref),before=existing.data();
    const revision=before?.revision||0;
    if(revision!==change.expectedRevision)
     throw issue('Instelling is ondertussen gewijzigd. Vernieuw eerst.',409);
    const next={track:change.track,department:req.applicationOpeningTrack.department,
      open:change.open,revision:revision+1,changedBy:req.bpd.discordId,
      changedAt:at};
    if(existing.exists)tx.update(ref,next);else tx.create(ref,next);
    tx.create(ref.collection('audit').doc(),{action:change.open?'opened':'closed',
      actor:req.bpd.discordId,at,reason:change.reason,
      previousOpen:isOpen(before),open:change.open,
      personnelRightsChanged:false,discordRolesChanged:false});
    return next;
   });
   return res.json({...updated,technicalReady:statusOpen(env),
     ingestConfigured:serviceEvidenceIngestReady(env)});
  }catch(e){return denied(res,e.status||503,
    e.status?e.message:'Sollicitatie-instelling niet opgeslagen')}
 });
 app.get('/api/service-applications/me',ownDiscord,async(req,res)=>{
  if(!statusOpen(env))return res.json({...restricted(env),cases:[],proof:{verified:false,reason:'disabled'}});
  try{
   const db=dbFactory(),id=req.serviceApplicant.id;
   const [evidence,openings,...records]=await Promise.all([
    db.collection(SERVICE_EVIDENCE_COLLECTION).doc(id).get(),
    readOpenings(db),
    ...APPLICATION_TRACKS.map(track=>
      db.collection(SERVICE_APPLICATION_COLLECTION).doc(applicationKey(track.id,id)).get())
   ]);
   const proof=evidenceStateFromDoc(evidence.data(),id,env,now());
   return res.json({...restricted(env),proof,openings,
    cases:records.filter(x=>x.exists).map(x=>safeApplication(x.data()))});
  }catch{return denied(res,503,'Eigen sollicitaties tijdelijk niet beschikbaar')}
 });
 // The timer is stateless; expiry or a missing timer never blocks submission.
 app.post('/api/service-applications/form-timer',ownDiscord,async(req,res)=>{
  if(!statusOpen(env))return denied(res,503,'Sollicitaties zijn nog gesloten');
  const track=applicationTrack(req.body?.track);
  if(!track)return denied(res,400,'Ongeldige sollicitatiecategorie');
  try{
   if(!await trackOpen(dbFactory(),track.id))
    return denied(res,409,'Deze sollicitatie staat momenteel gesloten');
   return res.json({token:issueApplicationTimer(req.serviceApplicant.id,track.id,now(),
    env.BPD_FIVEM_EVIDENCE_SECRET)});
  }catch{return denied(res,503,'Invulduur tijdelijk niet beschikbaar')}
 });
 app.post('/api/service-applications/submit',ownDiscord,async(req,res)=>{
  if(!statusOpen(env))return denied(res,503,'Sollicitaties zijn nog gesloten');
  let application,interactive;
  try{
   application=cleanServiceApplication(req.body);
   interactive=cleanInteractiveApplication(req.body,application.department,
    trackForApplication(application.department,application.track)?.id);
  }catch(e){return denied(res,e.status||400,e.message)}
  const id=req.serviceApplicant.id,db=dbFactory();
  const track=trackForApplication(application.department,application.track);
  try{
   if(!await trackOpen(db,track.id))
    return denied(res,409,'Deze sollicitatie staat momenteel gesloten');
   if(track.department==='politie'){
    const source=await getSnapshot({forceRefresh:true,includeArchived:true});
    if(source?.stale||!Array.isArray(source?.data))
     return denied(res,503,'De politiepersoneelsbron is niet actueel');
    const eligible=policeTrackEligibility(track.id,id,source.data);
    if(!eligible.allowed)return denied(res,403,eligible.reason);
   }
   const proofDoc=await db.collection(SERVICE_EVIDENCE_COLLECTION).doc(id).get();
   const proof=evidenceStateFromDoc(proofDoc.data(),id,env,now());
   if(!proof.eligible)return denied(res,422,
    'Minimaal 10 geverifieerde FiveM-uren en 5 dagen vereist; ontbrekende of oude bewijzen blokkeren indiening');
   const key=applicationKey(track.id,id);
   const ref=db.collection(SERVICE_APPLICATION_COLLECTION).doc(key);
   const audit=ref.collection('audit').doc();
   const submittedAt=now();
   const at=submittedAt.toISOString();
   const formElapsedSeconds=applicationElapsedSeconds(req.body.formTimer,id,track.id,
    submittedAt,env.BPD_FIVEM_EVIDENCE_SECRET);
   await db.runTransaction(async tx=>{
    const opening=await tx.get(db.collection(APPLICATION_OPENINGS_COLLECTION).doc(track.id));
    const old=await tx.get(ref);
    if(!isOpen(opening.data()))throw issue('Deze sollicitatie is intussen gesloten',409);
    if(old.exists)throw issue('Voor deze sollicitatie bestaat al een aanvraag',409);
    const rejected=interactive.trainingWilling===false;
    tx.create(ref,{department:application.department,track:track.id,discordId:id,
     motivation:application.motivation,applicantName:interactive.applicantName,
     applicantAge:interactive.applicantAge,introduction:interactive.introduction,
     followsYoungerLeader:interactive.followsYoungerLeader,
     respectsHierarchy:interactive.respectsHierarchy,
     interviewAt:null,interviewChannel:null,interviewNotes:null,
     experienceLevel:interactive.experienceLevel,
     experienceDetails:interactive.experienceDetails,
     expectations:interactive.expectations,strengths:interactive.strengths,
     trainingWilling:interactive.trainingWilling,quiz:interactive.quiz,
     scenario:interactive.scenario,formElapsedSeconds,
     declaredAiUse:declaredApplicationAiUse(req.body.declaredAiUse),
     status:rejected?'rejected':'submitted',revision:1,
     eligibilityVerifiedAt:proof.verifiedAt,createdAt:at,updatedAt:at,
     decisionReason:rejected?TRAINING_REFUSAL_REASON:null,
     decidedBy:rejected?'system:training_requirement':null});
    tx.create(audit,{action:rejected?'auto_rejected_training':'submitted',by:id,
     decidedBy:rejected?'system:training_requirement':null,at,
     reason:rejected?TRAINING_REFUSAL_REASON:'Kandidaat heeft zelf ingediend',
     evidenceCheckedAt:proof.verifiedAt,trainingWilling:interactive.trainingWilling,
     personnelRightsChanged:false,discordRolesChanged:false});
   });
   return res.status(201).json({submitted:true,department:application.department,
    track:track.id,status:interactive.trainingWilling===false?'rejected':'submitted',
    automaticRejection:interactive.trainingWilling===false,
    automaticPersonnelEntry:false,automaticDiscordRoles:false});
  }catch(e){return denied(res,e.status||503,e.status?e.message:'Sollicitatie kon niet worden opgeslagen')}
 });
 app.post('/api/service-applications/withdraw',ownDiscord,async(req,res)=>{
  if(!statusOpen(env))return denied(res,503,'Sollicitaties zijn nog gesloten');
  const fields=Object.keys(req.body||{}).sort().join(',');
  if(!['department','track'].includes(fields))
   return denied(res,400,'Kies precies één geldige sollicitatie');
  const track=applicationTrack(req.body?.track||req.body?.department);
  if(!track)return denied(res,400,'Kies de correcte sollicitatie');
  const id=req.serviceApplicant.id,db=dbFactory(),ref=db.collection(SERVICE_APPLICATION_COLLECTION)
   .doc(applicationKey(track.id,id)),at=now().toISOString();
  try{
   await db.runTransaction(async tx=>{
    const snap=await tx.get(ref),data=snap.data();
    if(!snap.exists||!['submitted','reviewing','interview','conditional'].includes(data?.status))
     throw issue('Deze sollicitatie kan niet meer worden ingetrokken',409);
    tx.update(ref,{status:'withdrawn',revision:(data.revision||0)+1,updatedAt:at});
    tx.create(ref.collection('audit').doc(),{action:'withdrawn',by:id,at,
     reason:'Op eigen verzoek ingetrokken',personnelRightsChanged:false});
   });
   return res.json({withdrawn:true,department:track.department,track:track.id,
     automaticPersonnelEntry:false});
  }catch(e){return denied(res,e.status||503,e.status?e.message:'Intrekking kon niet worden opgeslagen')}
 });
 app.get('/api/service-applications/review',requireManager,reviewScope,async(req,res)=>{
  try{
   // Exact private lookup is independent of the 100-item queue cap.
   // Always authorize the requested department first via reviewScope.
   const searchId=req.query?.discordId;
   if(searchId!==undefined){
    if(typeof searchId!=='string'||!ID.test(searchId))
     return denied(res,400,'Geef een volledig geldig Discord-ID op');
    const dept=req.serviceReviewer.dept;
    const tracks=APPLICATION_TRACKS.filter(track=>track.department===dept&&
     (!req.serviceReviewer.instructorTrack||track.id===req.serviceReviewer.instructorTrack));
    const results=await Promise.all(tracks.map(track=>dbFactory()
      .collection(SERVICE_APPLICATION_COLLECTION).doc(applicationKey(track.id,searchId)).get()));
    const rows=results.flatMap((snap,i)=>{
     if(!snap.exists||searchId===req.bpd.discordId)return [];
     const item=snap.data(),track=tracks[i];
     if(item?.department!==dept||item.discordId!==searchId||
        (item.track||item.department)!==track.id)return [];
     const result=safeReviewerApplication(item);
     return result?[result]:[];
    });
    return res.json({...restricted(env),department:dept,reviewer:true,
     canDecide:req.serviceReviewer.canDecide,
     canOverride:req.serviceReviewer.canOverride,
     instructorTrack:req.serviceReviewer.instructorTrack,cases:rows,limited:false,
     exactSearch:true});
   }
   const scope=req.serviceReviewer;
   const query=await dbFactory().collection(SERVICE_APPLICATION_COLLECTION)
    .where(scope.instructorTrack?'track':'department','==',
      scope.instructorTrack||scope.dept).limit(101).get();
   const rows=query.docs.slice(0,100).map(x=>x.data())
    .filter(item=>item?.department===scope.dept&&
      (!scope.instructorTrack||(item.track||item.department)===scope.instructorTrack))
    .filter(item=>item.discordId!==req.bpd.discordId)
    .map(safeReviewerApplication).filter(Boolean)
    .sort((a,b)=>String(b.createdAt||'').localeCompare(String(a.createdAt||'')));
   return res.json({...restricted(env),department:req.serviceReviewer.dept,
    reviewer:true,canDecide:req.serviceReviewer.canDecide,
    canOverride:req.serviceReviewer.canOverride,
    instructorTrack:req.serviceReviewer.instructorTrack,cases:rows,limited:query.size>100});
  }catch{return denied(res,503,'Beoordelingswachtrij niet beschikbaar')}
 });
 app.get('/api/service-applications/:track/:discordId/history',
  requireManager,reviewScope,async(req,res)=>{
   if(!ID.test(req.params.discordId))return denied(res,400,'Ongeldige kandidaat');
   if(req.params.discordId===req.bpd.discordId)
    return denied(res,403,'Je kunt je eigen sollicitatie enkel via het kandidaatportaal bekijken');
   try{
    const track=applicationTrack(req.params.track);
    if(!track)return denied(res,400,'Onbekende sollicitatie');
    const ref=dbFactory().collection(SERVICE_APPLICATION_COLLECTION)
     .doc(applicationKey(track.id,req.params.discordId));
    const snap=await ref.get();
    if(!snap.exists||snap.get('department')!==track.department||
       (snap.get('track')||snap.get('department'))!==track.id)
     return denied(res,404,'Sollicitatie niet gevonden');
    const events=await ref.collection('audit').orderBy('at','desc').limit(40).get();
    return res.json({department:track.department,track:track.id,
     case:safeReviewerApplication(snap.data()),
     history:events.docs.map(x=>{const v=x.data();
      return {action:v.action,by:v.by,at:v.at,reason:v.reason,
       from:v.from||null,to:v.to||null,
       previousDecidedBy:v.previousDecidedBy||null}})});
   }catch{return denied(res,503,'Sollicitatiehistoriek niet beschikbaar')}
  });
 app.post('/api/service-applications/:track/:discordId/decision',
  requireManager,reviewScope,async(req,res)=>{
   if(!req.serviceReviewer.canDecide)return denied(res,403,'Alleen bevoegde dienstleiding mag beslissen');
   const {track:trackId,discordId}=req.params;
   const track=applicationTrack(trackId);
   if(!track||!ID.test(discordId))return denied(res,400,'Ongeldige sollicitatie of kandidaat');
   const dept=track.department;
   if(req.bpd.discordId===discordId)return denied(res,403,'Je kunt je eigen sollicitatie niet beoordelen');
   let decision;
   try{decision=cleanServiceDecision(req.body)}
   catch(e){return denied(res,e.status||400,e.message)}
   try{
    const db=dbFactory(),ref=db.collection(SERVICE_APPLICATION_COLLECTION)
     .doc(applicationKey(track.id,discordId));
    const at=now().toISOString();
    const result=await db.runTransaction(async tx=>{
     const snap=await tx.get(ref),old=snap.data();
     if(!snap.exists||old?.department!==dept||old.discordId!==discordId||
       (old.track||old.department)!==track.id)
      throw issue('Sollicitatie niet gevonden',404);
     if(old.revision!==decision.expectedRevision)
      throw issue('Sollicitatie werd ondertussen gewijzigd, vernieuw eerst',409);
     const status=nextServiceApplicationStatus(old.status,decision.action);
     // Interview observations are internal; only a neutral status is sent
     // back to candidates. The audit retains the full staff reasoning.
     const internal=decision.action==='complete_interview';
     const updated={status,revision:old.revision+1,updatedAt:at,
      decisionReason:internal?'Gespreksronde afgerond; beoordeling wordt voortgezet.':decision.reason,
      decidedBy:req.bpd.discordId,
      ...(decision.action==='start_interview'?{
       interviewAt:decision.interviewAt||null,
       interviewChannel:decision.interviewChannel||null
      }:{}),
      ...(internal?{interviewNotes:decision.reason}:{})};
     const stageChanged=applicationStageEnabled(env,track.id)?
      await syncApplicationStage(tx,{db,env,track,discordId,previousStatus:old.status,nextStatus:status,
       actor:req.bpd,roster:req.serviceReviewer.roster,key:ref.id,at,verifyRoles:verifyInstructorRoles}):false;
     if(stageChanged)updated.stageIntegrated=true;
     tx.update(ref,updated);
     tx.create(ref.collection('audit').doc(),{action:decision.action,
      by:req.bpd.discordId,at,reason:decision.reason,from:old.status,to:status,
      ...(decision.action==='start_interview'?{
       interviewAt:decision.interviewAt||null,
       interviewChannel:decision.interviewChannel||null
      }:{}),
      personnelRightsChanged:false,personnelCreated:false,discordRolesChanged:false,stageChanged});
     return {department:dept,track:track.id,status,revision:updated.revision,stageChanged};
    });
    return res.json({...result,personnelCreated:false,discordRolesChanged:false});
   }catch(e){return denied(res,e.status||503,e.status?e.message:'Beoordeling kon niet worden opgeslagen')}
  });
 // Central overrides are audited, distinct from normal service decisions.
 // Applicant withdrawals remain final; no rank, role or staff record is created.
 app.post('/api/service-applications/:track/:discordId/override',
  requireManager,reviewScope,async(req,res)=>{
   res.set('Cache-Control','private, no-store');
   if(!req.serviceReviewer.canOverride)
    return denied(res,403,'Alleen geverifieerd Officierenkader of Korpsleiding mag overrulen');
   const track=applicationTrack(req.params.track),discordId=req.params.discordId;
   if(!track||!ID.test(discordId))
    return denied(res,400,'Ongeldige sollicitatie of kandidaat');
   if(req.bpd.discordId===discordId)
    return denied(res,403,'Je kunt je eigen sollicitatie niet overrulen');
   const body=req.body;
   if(!body||typeof body!=='object'||Array.isArray(body)||
      Object.keys(body).sort().join(',')!=='expectedRevision,reason,targetStatus'||
      !['reviewing','interview','conditional','accepted','rejected'].includes(body.targetStatus)||
      !Number.isSafeInteger(body.expectedRevision)||body.expectedRevision<1||
      typeof body.reason!=='string'||body.reason.trim().length<20||
      body.reason.trim().length>1000||
      /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(body.reason))
    return denied(res,400,'Motivering van 20–1000 tekens, revisie en nieuwe status vereist');
   try{
    const db=dbFactory(),ref=db.collection(SERVICE_APPLICATION_COLLECTION)
     .doc(applicationKey(track.id,discordId)),at=now().toISOString();
    const result=await db.runTransaction(async tx=>{
     const snapshot=await tx.get(ref),before=snapshot.data();
     if(!snapshot.exists||before?.department!==track.department||
        before.discordId!==discordId||(before.track||before.department)!==track.id)
      throw issue('Sollicitatie niet gevonden',404);
     if(before.revision!==body.expectedRevision)
      throw issue('Sollicitatie intussen gewijzigd; vernieuw eerst het dossier',409);
     if(!['reviewing','interview','conditional','accepted','rejected'].includes(before.status)||
        before.status===body.targetStatus)
      throw issue('Alleen een bestaande beslissing kan naar een andere status worden overruled',409);
     const updated={status:body.targetStatus,revision:before.revision+1,
      updatedAt:at,decisionReason:body.reason.trim(),decidedBy:req.bpd.discordId,
      overriddenAt:at,overriddenBy:req.bpd.discordId};
     const stageChanged=(applicationStageEnabled(env,track.id)||before.stageIntegrated===true)&&Object.hasOwn(APPLICATION_STAGE_TRACKS,track.id)?
      await syncApplicationStage(tx,{db,env,track,discordId,previousStatus:before.status,nextStatus:body.targetStatus,
       actor:req.bpd,roster:req.serviceReviewer.roster,key:ref.id,at,verifyRoles:verifyInstructorRoles,wasIntegrated:before.stageIntegrated===true}):false;
     if(stageChanged||before.stageIntegrated===true&&body.targetStatus!=='accepted')updated.stageIntegrated=body.targetStatus==='accepted';
     tx.update(ref,updated);
     tx.create(ref.collection('audit').doc(),{
      action:'override',by:req.bpd.discordId,at,reason:body.reason.trim(),
      from:before.status,to:body.targetStatus,
      previousDecidedBy:before.decidedBy||null,
      previousReason:before.decisionReason||null,
      previousRevision:before.revision,stageChanged,
      personnelRightsChanged:false,personnelCreated:false,
      discordRolesChanged:false});
     return {department:track.department,track:track.id,status:body.targetStatus,
      revision:updated.revision,overridden:true,stageChanged,
      personnelCreated:false,discordRolesChanged:false};
    });
    return res.json(result);
   }catch(e){return denied(res,e.status||503,
     e.status?e.message:'Overrulen kon niet worden opgeslagen')}
  });
 app.post('/api/service-applications/telemetry',async(req,res)=>{
  if(!serviceEvidenceIngestReady(env))return denied(res,503,'FiveM-bewijsontvangst is niet geactiveerd');
  const bearer=/^Bearer (\S+)$/.exec(req.get('Authorization')||'')?.[1]||'';
  const secret=env.BPD_FIVEM_EVIDENCE_SECRET;
  if(bearer.length!==secret.length||
    !timingSafeEqual(Buffer.from(bearer),Buffer.from(secret)))
   return denied(res,401,'Ongeldige vertrouwde FiveM-bron');
  let input;
  try{input=normalizeServiceEvidenceBody(req.body,now())}
  catch(e){return denied(res,e.status||400,e.message)}
  const stamp=now().toISOString(),payload={...input,verifiedAt:stamp};
  payload.signature=signServiceEvidence(payload,secret);
  try{
   const db=dbFactory(),ref=db.collection(SERVICE_EVIDENCE_COLLECTION).doc(input.discordId);
   await db.runTransaction(async tx=>{
    const previous=await tx.get(ref),before=previous.data();
    if(before&&before.discordId===input.discordId&&
      before.totalPlaySeconds>input.totalPlaySeconds&&
      evaluateSignedServiceEvidence(before,input.discordId,secret,now()).verified)
      throw issue('FiveM-speeltijdteller daalde; broncontrole vereist',409);
    tx.set(ref,payload);
   });
   return res.status(202).json({accepted:true,source:'trusted_fivem_server',
    verifiedAt:stamp,personnelRightsChanged:false});
  }catch(e){return denied(res,e.status||503,e.status?e.message:'FiveM-bewijs kon niet worden verwerkt')}
 });
}

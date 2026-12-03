import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import {brusselsEventDate} from './personnel-event-date.js';
import {verifiedColleagueLink,validateLinkedObservationScore,createColleagueLink,loadLinkedCaseEntries,sameDayCategories} from './dossier-linked-cases.js';
import {canReadServiceDossier,canInspectServiceDossier} from './service-dossier-access.js';
import {canReadPersonnelSubject} from './personnel-editor-policy.js';
import {SPECIALTY_LABELS} from './normalize.js';
import {roleForDepartment} from './leave-policy.js';
import {dossierAuthorityRole,verifiedBoardCorpsDossierAdmin} from './board-corps-dossier-policy.js';
import {basicObservationTargets} from './basic-observation-policy.js';
import {canRetireDossierRecord,isRetired} from './dossier-retirement-policy.js';
import {HISTORICAL_OBSERVATION_SETTINGS,HISTORICAL_OBSERVATION_SETTINGS_AUDIT,
 HISTORICAL_OBSERVATION_DOC,canManageHistoricalObservationImport,
 historicalObservationSettings,validateHistoricalObservationToggle,
 historicalObservationAllowed,historicalMigrationSettings,
 validateHistoricalMigrationToggle,historicalMigrationAllowed,
 validateHistoricalActorSelection} from './historical-observation-import-policy.js';
import { actorFromPersonnel, isCadre, isDiscordId, mayAmend, mayRead, maySubmit, canChooseSanction, permittedSanctionTypes, permittedDepartmentSanctions, canChooseDepartmentSanction, canRepresent, eligibleRepresentative, representativeFromPersonnel, safeSubject, validateAmend, validateEntry, SANCTION_REASONS } from './registrations.js';
const DEPTS=['politie','brandweer','ambulance','depannage'];
const trim=s=>String(s??'').trim();
const isoTimestamp=v=>v?.toDate?.().toISOString()||null;
const docId=(dept,id)=>`${dept}_${id}`;
function publicEntry(record) {
  // Firestore-waarden: Timestamp is geen JSON-tekst. De aangewezen velden expliciet teruggeven.
  const {createdAt,modifiedAt,submittedBy,...fields}=record; // uid/e-mail uitsluitend in afgeschermd Firestore-auditveld
  return {...fields,createdAt:isoTimestamp(createdAt),modifiedAt:isoTimestamp(modifiedAt)};
}
function handleError(res,err){
  if (err instanceof Error && /^(Vereist veld|Onbekend registratietype|Ongeldig|Gebruik een geldige|Selecteer minstens|Andere|Ernst|Einddatum tijdelijke beperking|Einddatum tijdelijke degradatie|Geef een reden)/.test(err.message))
    return res.status(400).json({error:err.message});
  console.error('Registratieopslag mislukt:',err?.code||err?.message||'onbekend');
  return res.status(503).json({error:'Beveiligde registratieopslag momenteel niet beschikbaar. Controleer Firestore-toegang van het serviceaccount.'});
}
export function installRegistrationRoutes(app,{requireUser,getSnapshot}){
  const db=()=>getFirestore();
  const writesEnabled=()=>process.env.BPD_ENABLE_REGISTRATIONS==='true';
  const historicalSettings=async()=>historicalObservationSettings((await db()
    .collection(HISTORICAL_OBSERVATION_SETTINGS).doc(HISTORICAL_OBSERVATION_DOC).get()).data());
  // Alleen bevoegd OK/KL/Technisch Beheer, afzonderlijk geaudit. Uitgeschakeld =
  // zelfs rechtstreeks API-posts namens een andere observator worden afgewezen.
  app.put('/api/registrations/historical-import',requireUser,async(req,res)=>{
    if(!canManageHistoricalObservationImport(req.bpd))
      return res.status(403).json({error:'Alleen geverifieerd Politie Officierenkader of Korpsleiding'});
    let input;
    try{input=validateHistoricalObservationToggle(req.body)}
    catch(e){return res.status(400).json({error:e.message})}
    try{
      const store=db(),ref=store.collection(HISTORICAL_OBSERVATION_SETTINGS)
        .doc(HISTORICAL_OBSERVATION_DOC);
      const config=await store.runTransaction(async tx=>{
        const current=await tx.get(ref),before=historicalObservationSettings(current.data());
        if(before.revision!==input.expectedRevision)
          throw Object.assign(Error('De instelling werd intussen gewijzigd. Vernieuw de pagina.'),{status:409});
        if(before.enabled===input.enabled)return before;
        const next={enabled:input.enabled,revision:before.revision+1};
        const at=FieldValue.serverTimestamp();
        tx.set(ref,{...next,updatedAt:at,updatedBy:req.bpd.discordId},{merge:true});
        tx.create(store.collection(HISTORICAL_OBSERVATION_SETTINGS_AUDIT).doc(),{
          dept:'politie',actorDiscordId:req.bpd.discordId,actorUid:req.bpd.uid,
          before,after:next,reason:input.reason,at
        });
        return next;
      });
      res.set('Cache-Control','private, no-store');
      return res.json({saved:true,config});
    }catch(e){
      if(e.status)return res.status(e.status).json({error:e.message});
      return res.status(503).json({error:'De instelling kon niet opgeslagen worden'});
    }
  });
  // Tijdelijke migratieschakelaar: standaard UIT en onafhankelijk van
  // de bestaande overname van historische observaties.
  app.put('/api/registrations/historical-migration',requireUser,async(req,res)=>{
    if(!canManageHistoricalObservationImport(req.bpd))
      return res.status(403).json({error:'Alleen geverifieerd Officierenkader/Korpsleiding'});
    let input;
    try{input=validateHistoricalMigrationToggle(req.body)}
    catch(e){return res.status(400).json({error:e.message})}
    try{
      const store=db(),ref=store.collection(HISTORICAL_OBSERVATION_SETTINGS)
        .doc(HISTORICAL_OBSERVATION_DOC);
      const config=await store.runTransaction(async tx=>{
        const snap=await tx.get(ref),before=historicalMigrationSettings(snap.data());
        if(before.revision!==input.expectedRevision)
          throw Object.assign(Error('De migratie-instelling is intussen gewijzigd'),{status:409});
        if(before.enabled===input.enabled)return before;
        const at=FieldValue.serverTimestamp();
        tx.set(ref,{extendedEnabled:input.enabled,
          extendedRevision:before.revision+1,extendedUpdatedAt:at,
          extendedUpdatedBy:req.bpd.discordId},{merge:true});
        tx.create(store.collection(HISTORICAL_OBSERVATION_SETTINGS_AUDIT).doc(),{
          kind:'extended-migration',dept:'politie',actorDiscordId:req.bpd.discordId,
          actorUid:req.bpd.uid,before,after:{enabled:input.enabled,
            revision:before.revision+1},reason:input.reason,at});
        return {enabled:input.enabled,revision:before.revision+1};
      });
      res.set('Cache-Control','private, no-store');
      return res.json({saved:true,config});
    }catch(e){
      if(e?.status)return res.status(e.status).json({error:e.message});
      return res.status(503).json({error:'Migratie-instelling kon niet worden opgeslagen'});
    }
  });
  // Dossierinhoud is nooit zichtbaar via subjects: zelfs basiskader ziet alleen selectievelden.
  app.get('/api/registrations/subjects',requireUser,async(req,res)=>{
    try{
      const snap=await getSnapshot();
      const subset=snap.data.filter(p=>canInspectServiceDossier(req.bpd,p.dept)||
        req.bpd.departments.includes(p.dept));
      const actor=actorFromPersonnel(req.bpd,subset);
      const importConfig=await historicalSettings();
      const migrationConfig=historicalMigrationSettings((await db()
        .collection(HISTORICAL_OBSERVATION_SETTINGS).doc(HISTORICAL_OBSERVATION_DOC).get()).data());
      const representatives=(req.bpd.portalTechnicalMode===true||['middenkader','officierenkader','korpsleiding'].includes(req.bpd.role))&&(importConfig.enabled===true||migrationConfig.enabled===true&&canManageHistoricalObservationImport(req.bpd))?subset.filter(p=>eligibleRepresentative(p,p.dept))
         .map(p=>({dept:p.dept,discordId:p.personId,name:p.name,call:p.call,rank:p.rank})):[];
       const sanctionDepartments=['politie','brandweer','ambulance','depannage'].filter(d=>
         (req.bpd.dossierNativeDepartments?.includes(d)||req.bpd.dossierFullDepartments?.includes(d))&&
         maySubmit(req.bpd,'sanctie',d)&&permittedDepartmentSanctions(d,dossierAuthorityRole(req.bpd,d),10).length>0);
       const sanctionRoles=Object.fromEntries(sanctionDepartments.map(d=>[d,dossierAuthorityRole(req.bpd,d)]));
       const sanctionOptionsByDepartment=Object.fromEntries(sanctionDepartments.map(d=>
         [d,permittedDepartmentSanctions(d,sanctionRoles[d],10)]));
       const heavySanctionDepartments=sanctionDepartments.filter(d=>sanctionRoles[d]==='korpsleiding');
       const sanctionAmendDepartments=sanctionDepartments.filter(d=>mayAmend(req.bpd,'sanctie',d) &&
         ['officierenkader','korpsleiding'].includes(sanctionRoles[d]));
       const basic=roleForDepartment(req.bpd,'politie')==='basiskader';
       const limited=basic?basicObservationTargets(req.bpd,snap.data):null;
       res.set('Cache-Control','private, no-store');
       res.json({role:req.bpd.role,departments:req.bpd.departments,writesEnabled:writesEnabled(),
         historicalObservationImport:importConfig,
         historicalMigration:migrationConfig,
         canManageHistoricalObservationImport:canManageHistoricalObservationImport(req.bpd),
         fireZoneChief:req.bpd.fireZoneChief===true,portalTechnicalMode:req.bpd.portalTechnicalMode===true,
         fullDossierDepartments:req.bpd.dossierFullDepartments||[],
         sanctionDepartments,heavySanctionDepartments,sanctionAmendDepartments,sanctionRoles,sanctionOptionsByDepartment,sanctionReasons:SANCTION_REASONS,
         restrictionSpecialtiesByDepartment:Object.fromEntries(req.bpd.departments
           .filter(dept=>Array.isArray(SPECIALTY_LABELS[dept]))
           .map(dept=>[dept,SPECIALTY_LABELS[dept]])),
         observationDepartments:DEPTS.filter(d=>(req.bpd.dossierNativeDepartments?.includes(d)||req.bpd.dossierFullDepartments?.includes(d))&&maySubmit(req.bpd,'observatie',d)),actor,representatives,
         subjects:(basic?(limited?.targets||[]):subset)
           .map(p=>({dept:p.dept,discordId:p.personId,name:p.name,call:p.call}))});
    }catch(err){return handleError(res,err)}
  });
  // Registraties zijn uitsluitend zichtbaar voor kaderleden van de juiste dienst.
  app.get('/api/registrations/entries',requireUser,async(req,res)=>{
    const dept=trim(req.query.dept), id=trim(req.query.discordId);
    if(!canInspectServiceDossier(req.bpd,dept))return res.status(403).json({error:'Geen dossierrechten'});
    if(!isDiscordId(id))return res.status(400).json({error:'Ongeldige Discord ID'});
    try{
      const snap=await getSnapshot();
      if(!safeSubject(snap.data,dept,id))return res.status(404).json({error:'Personeelslid niet gevonden'});
      const [rows,linked]=await Promise.all([
        db().collection('bpd_cases').doc(docId(dept,id)).collection('entries')
          .orderBy('createdAt','desc').limit(100).get(),
        loadLinkedCaseEntries(db(),req.bpd,snap.data,dept,id,['observatie'])
      ]);
      res.set('Cache-Control','private, no-store');
      res.json({entries:[
        ...rows.docs.filter(d=>!isRetired(d.data())).map(d=>({id:d.id,...publicEntry(d.data())})),
        ...linked.entries.map(e=>({...e,createdAt:isoTimestamp(e.createdAt)}))
      ],limited:rows.size===100||linked.limited});
    }catch(err){return handleError(res,err)}
  });

  // Read-only, same-day check for the currently selected permitted dossier.
  // Never reveal note text or authors in this notification endpoint.
  app.get('/api/registrations/date-check',requireUser,async(req,res)=>{
    const dept=trim(req.query?.dept),id=trim(req.query?.discordId);
    const date=trim(req.query?.eventDate);
    if(!DEPTS.includes(dept)||!isDiscordId(id)||
      !/^\d{4}-\d{2}-\d{2}$/.test(date)||
      Number.isNaN(Date.parse(date+'T12:00:00Z'))||
      new Date(date+'T12:00:00Z').toISOString().slice(0,10)!==date)
      return res.status(400).json({error:'Ongeldige dossierdatum'});
    if(!canReadServiceDossier(req.bpd,dept))
      return res.status(403).json({error:'Geen dossierrechten'});
    try{
      const snap=await getSnapshot();
      if(snap.stale)return res.status(503).json({error:'Personeelsgegevens niet actueel'});
      const subjects=snap.data.filter(p=>p.dept===dept&&p.personId===id);
      if(subjects.length!==1||!canReadPersonnelSubject(req.bpd,subjects[0]))
        return res.status(403).json({error:'Geen bevoegdheid om dit dossier te controleren'});
      const [own,linked]=await Promise.all([
        db().collection('bpd_cases').doc(docId(dept,id)).collection('entries')
          .where('eventDate','==',date).limit(40).get(),
        loadLinkedCaseEntries(db(),req.bpd,snap.data,dept,id,
          ['observatie','notitie','algemene_notitie'])
      ]);
      const registered=own.docs.map(x=>x.data()).concat(linked.entries)
        .filter(x=>x.eventDate===date);
      res.set('Cache-Control','private, no-store');
      res.json({...sameDayCategories(registered),limited:own.size===40||linked.limited});
    }catch(e){return handleError(res,e)}
  });
  // Alleen bevoegde sanctionerende kaderleden zien de gedetailleerde
  // wijzigingshistoriek. Nooit Firebase UID's, e-mail of andere auditgeheimen.
  app.get('/api/registrations/entries/:dept/:discordId/:entryId/audit',requireUser,async(req,res)=>{
    const {dept,discordId:id,entryId}=req.params;
    if(!isDiscordId(id)||!/^[a-zA-Z0-9]{12,30}$/.test(entryId))
      return res.status(400).json({error:'Ongeldige sanctieverwijzing'});
    if(!canReadServiceDossier(req.bpd,dept)||!mayAmend(req.bpd,'sanctie',dept))
      return res.status(403).json({error:'Geen toegang tot sanctie-audit'});
    try{
      const snap=await getSnapshot();
      if(!safeSubject(snap.data,dept,id))return res.status(404).json({error:'Personeelslid niet gevonden'});
      const ref=db().collection('bpd_cases').doc(docId(dept,id)).collection('entries').doc(entryId);
      const original=await ref.get();
      if(!original.exists||original.data()?.type!=='sanctie')
        return res.status(404).json({error:'Sanctie niet gevonden'});
      const old=original.data(),role=dossierAuthorityRole(req.bpd,dept);
      if(!canChooseSanction(role,old.sanctionType,old.severity))
        return res.status(403).json({error:'Geen bevoegdheid om deze sanctiehistoriek te bekijken'});
      const rows=await ref.collection('audit').orderBy('at','desc').limit(40).get();
      return res.json({changes:rows.docs.map(d=>{
        const item=d.data(),before=item.before||{},by=item.by||{};
        return {
          at:isoTimestamp(item.at),reason:String(item.reason||'').slice(0,1000),
          actor:{name:String(by.name||'Onbekend'),call:String(by.call||'')},
          previous:{
            sanctionType:before.sanctionType||'Onbekend',
            severity:before.severity||null,status:before.status||'onbekend',
            details:String(before.details||'').slice(0,6000),
            reasons:Array.isArray(before.reasons)?before.reasons.slice(0,12):[],
            explanation:String(before.explanation||'').slice(0,2000),
            restrictedSpecialties:Array.isArray(before.restrictedSpecialties)?before.restrictedSpecialties.slice(0,12):[],
            endDate:before.endDate||null
          }
        };
      }),limited:rows.docs.length===40});
    }catch(error){return handleError(res,error)}
  });
  // Formulierindiener wordt uitsluitend afgeleid van geverifieerde Firebase-login + server-allowlist.
  app.post('/api/registrations/entries',requireUser,async(req,res)=>{
    if(!writesEnabled())return res.status(503).json({error:'Registraties staan nog uit. Stel BPD_ENABLE_REGISTRATIONS=true in na controle van Firebase-rechten.'});
    const raw=req.body;
    const dept=trim(raw?.dept), id=trim(raw?.discordId), type=trim(raw?.type);
    if(!(req.bpd.dossierNativeDepartments?.includes(dept)||req.bpd.dossierFullDepartments?.includes(dept))||!maySubmit(req.bpd,type,dept))return res.status(403).json({error:'Geen bevoegdheid om deze registratie in te dienen'});
    if(!isDiscordId(id))return res.status(400).json({error:'Ongeldige Discord ID'});
    if(verifiedBoardCorpsDossierAdmin(req.bpd)&&id===req.bpd.discordId)
      return res.status(403).json({error:'Ook Bestuur/Korpsleiding mag het eigen dossier niet registreren'});
    try{
      const values=validateEntry(raw);
      // Records describe events that have happened; future sanctions and
      // observations must not be inserted by direct API calls.
      if(values.eventDate>brusselsEventDate())
        return res.status(400).json({error:'De gebeurtenisdatum mag niet in de toekomst liggen'});
       if(type==='sanctie' && !canChooseDepartmentSanction(
         dept,dossierAuthorityRole(req.bpd,dept),values.sanctionType,values.severity))
         return res.status(403).json({error:values.sanctionType==='Voorstel tot degradatie'?
           'Een voorstel tot degradatie is alleen toegestaan bij ernst 9 of 10 op 10.':
           'Deze sanctiemaatregel is niet toegestaan voor jouw kaderrol. Degradatie en schorsing vereisen Officierenkader of Korpsleiding; ontslag en blacklisting uitsluitend Korpsleiding.'});
       const representedId=trim(raw?.onBehalfOfDiscordId);
       if(representedId){
         const settings=await db().collection(HISTORICAL_OBSERVATION_SETTINGS)
           .doc(HISTORICAL_OBSERVATION_DOC).get();
         if(type==='observatie'){
           if(!canRepresent(req.bpd,type,dept)||!historicalObservationAllowed(
             req.bpd,dept,type,historicalObservationSettings(settings.data())))
             return res.status(403).json({error:'Historische observatie-overname is niet toegestaan'});
         }else if(!historicalMigrationAllowed(req.bpd,dept,type,historicalMigrationSettings(settings.data())))
           return res.status(403).json({error:'Historische sanctie-overname is uitgeschakeld of niet toegestaan'});
         try{validateHistoricalActorSelection(representedId,raw?.onBehalfReason,req.bpd.discordId)}
         catch(e){return res.status(400).json({error:e.message})}
         if(type==='sanctie'&&values.eventDate>brusselsEventDate())
           return res.status(400).json({error:'Historische sanctie moet een oude gebeurtenisdatum hebben'});
       }
       const onBehalfReason=representedId ? trim(raw?.onBehalfReason) : '';
       if(representedId && (onBehalfReason.length<5 || onBehalfReason.length>500))
         return res.status(400).json({error:'Geef een reden (5 tot 500 tekens) voor de registratie namens een ander'});
       const snap=await getSnapshot();
      const target=safeSubject(snap.data,dept,id);
      if(!target)return res.status(404).json({error:'Personeelslid niet gevonden of Discord ID dubbelzinnig'});
      let linkedColleague=null,linkedColleagueScore=null;
      try{
        linkedColleague=verifiedColleagueLink(raw?.linkedColleagueId,dept,id,snap.data,req.bpd,type);
        linkedColleagueScore=validateLinkedObservationScore(raw?.linkedColleagueScore,linkedColleague,type,req.bpd);
      }catch(e){return res.status(400).json({error:e.message})}
      if(linkedColleagueScore!==null&&(snap.stale===true||id===req.bpd.discordId||!canReadPersonnelSubject(req.bpd,target)))
        return res.status(403).json({error:'Geen actuele bevoegdheid voor beide observatiescores'});
      // A sanction cannot target a protected or same-ID personnel file.
      // The actual cadre role is independently verified by server middleware.
      if(type==='sanctie'&&(id===req.bpd.discordId||
          !canReadPersonnelSubject(req.bpd,target)))
        return res.status(403).json({error:'Geen sanctierechten op dit personeelsdossier of deze rang'});
      const actor=actorFromPersonnel(req.bpd,snap.data,dept);
      if(!actor)return res.status(403).json({error:'Koppel je ingelogde Google-account eerst aan je eigen Discord ID in de serverconfiguratie'});
      // Ook oudere formulieren of directe API-aanroepen kunnen deze
      // beperkingen niet omzeilen: Basiskader uitsluitend naar lagere rangen.
      if(roleForDepartment(req.bpd,'politie')==='basiskader'){
        const {author,targets}=basicObservationTargets(req.bpd,snap.data);
        if(dept!=='politie'||type!=='observatie'||representedId||!author||
           !targets.some(p=>p.personId===id)||
           (linkedColleagueScore!==null&&!targets.some(p=>p.personId===linkedColleague.personId)))
          return res.status(403).json({error:'Basiskader mag uitsluitend lagere politiegraden observeren. Sancties of registreren namens derden zijn niet toegestaan.'});
      }
      const represented=representedId?representativeFromPersonnel(snap.data,dept,representedId):null;
       // Een invoerder mag ook een eigen, eerder in de spreadsheet gemaakte
       // observatie overzetten. Verifieer de oorspronkelijke registrator via
       // de personeelsbron, maar weiger niet louter omdat het dezelfde
       // Discord-ID is. De audit bewaart registeredBy en submittedByActor
       // afzonderlijk, ook wanneer beide naar dezelfde persoon verwijzen.
       if(representedId && !represented)
         return res.status(400).json({error:'De oorspronkelijke registrator is niet geldig of niet eenduidig gevonden in de personeelslijst'});
       const collection=db().collection('bpd_cases').doc(docId(dept,id)).collection('entries');
      const newDoc=collection.doc();
      const notice=db().collection('bpd_notices').doc(dept).collection('events').doc();
      const at=FieldValue.serverTimestamp();
      const batch=db().batch();
      batch.create(newDoc,{...values,
        ...(linkedColleague?{linkedColleagueId:linkedColleague.personId}:{}),
        ...(linkedColleagueScore!==null?{linkedColleagueScore}:{}),
        ...(type==='sanctie'&&represented?{status:'historisch'}:{}),
         subjectDiscordId:id,dept,subjectNameAtCreation:target.name,subjectCallAtCreation:target.call,
         // Only record an issuance-time rank for genuinely new sanctions.
         // A historical import must not misrepresent today's rank as an old one.
         ...(type==='sanctie'&&!represented?{subjectRankAtCreation:target.rank}:{}),
        registeredBy:represented||actor,submittedByActor:actor,
        onBehalfOf:represented||null,onBehalfReason,
        historicalImport:Boolean(represented),importSource:represented?'spreadsheet':null,
        submittedBy:{uid:req.bpd.uid,email:req.bpd.email},createdAt:at,modifiedAt:null});
      // Beperkte melding zonder vertrouwelijke dossierinhoud. Wordt in dezelfde batch opgeslagen.
      batch.create(notice,{caseId:docId(dept,id),entryId:newDoc.id,type,dept,createdAt:at});
      createColleagueLink(db(),batch,{dept,primaryId:id,entryId:newDoc.id,
        type,eventDate:values.eventDate,colleague:linkedColleague,at});
      await batch.commit();
      // Basiskader krijgt alleen bevestiging, geen record of dossierinformatie terug.
      res.status(201).json({saved:true,reference:newDoc.id});
    }catch(err){return handleError(res,err)}
  });

  // Auditbare correctie: dezelfde rechten als het gemotiveerd wissen.
  app.patch('/api/registrations/observations/:dept/:discordId/:entryId',requireUser,async(req,res)=>{
    if(!writesEnabled())return res.status(503).json({error:'Registraties staan uit'});
    const {dept,discordId:id,entryId}=req.params;
    if(!DEPTS.includes(dept)||!isDiscordId(id)||!/^[A-Za-z0-9_-]{12,120}$/.test(entryId))
      return res.status(400).json({error:'Ongeldige observatieverwijzing'});
    const reason=typeof req.body?.amendmentReason==='string'?req.body.amendmentReason.trim():'';
    if(reason.length<10||reason.length>500)
      return res.status(400).json({error:'Geef een motivering van 10 tot 500 tekens'});
    if(!Object.hasOwn(req.body||{},'expectedModifiedAt')||
      req.body.expectedModifiedAt!==null&&
        (typeof req.body.expectedModifiedAt!=='string'||
         !Number.isFinite(Date.parse(req.body.expectedModifiedAt))))
      return res.status(400).json({error:'Ongeldige wijzigingsversie'});
    let fields;
    try{
      const entry=validateEntry({...req.body,type:'observatie'});
      if(!Number.isInteger(entry.score))throw Error('Kies een observatiescore van 0 tot 10');
      const {type,...validatedFields}=entry;
      fields=validatedFields;
    }catch(e){return res.status(400).json({error:e.message})}
    try{
      const snap=await getSnapshot();
      if(snap?.stale===true)return res.status(503).json({error:'Personeelsbron niet actueel'});
      const matches=snap.data.filter(p=>p.dept===dept&&p.personId===id);
      if(matches.length!==1)return res.status(404).json({error:'Personeelslid ontbreekt of is dubbel geregistreerd'});
      const subject=matches[0];
      if(!canRetireDossierRecord(req.bpd,subject))
        return res.status(403).json({error:'Geen bevoegdheid om deze observatie te wijzigen'});
      const actor=actorFromPersonnel(req.bpd,snap.data,dept);
      if(!actor)return res.status(403).json({error:'Eigen identiteit niet geverifieerd'});
      const store=db(),collection=store.collection('bpd_cases').doc(docId(dept,id)).collection('entries');
      const ref=collection.doc(entryId),audit=ref.collection('audit').doc(),report=collection.doc();
      const notice=store.collection('bpd_notices').doc(dept).collection('events').doc();
      const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Brussels'}).format(new Date());
      await store.runTransaction(async tx=>{
        const doc=await tx.get(ref);
        if(!doc.exists)throw Object.assign(Error('Observatie niet gevonden'),{status:404});
        const old=doc.data();
        if(old.type!=='observatie'||old.dept!==dept||old.subjectDiscordId!==id)
          throw Object.assign(Error('Observatie niet gevonden'),{status:404});
        if(isRetired(old))throw Object.assign(Error('Ingetrokken observaties kunnen niet gewijzigd worden'),{status:409});
        if((isoTimestamp(old.modifiedAt)||null)!==req.body.expectedModifiedAt)
          throw Object.assign(Error('Deze observatie werd intussen gewijzigd. Vernieuw het dossier.'),{status:409});
        const before=Object.fromEntries(Object.keys(fields).map(k=>[k,old[k]??null]));
        if(Object.keys(fields).every(k=>JSON.stringify(old[k]??null)===JSON.stringify(fields[k])))
          throw Object.assign(Error('Geen wijzigingen vastgesteld'),{status:400});
        const at=FieldValue.serverTimestamp();
        tx.update(ref,{...fields,modifiedAt:at,modifiedBy:actor});
        tx.create(audit,{action:'observation_amended',before,after:fields,
          originalObserver:old.registeredBy||null,reason,by:actor,
          byUid:req.bpd.uid,at});
        tx.create(report,{type:'activiteit',reportCategory:'activiteit',dept,
          subjectDiscordId:id,subjectNameAtCreation:subject.name,
          subjectCallAtCreation:subject.call,eventDate:today,registeredBy:actor,
          source:'observation-amendment',amendmentOf:{entryId,kind:'observatie'},
          details:'CORRECTIE OBSERVATIE · registratie '+entryId+
            ' · Motivering: '+reason+' · Door '+actor.name,
          createdAt:at,modifiedAt:null});
        tx.create(notice,{caseId:docId(dept,id),entryId:report.id,
          type:'activiteit',action:'observation_amended',
          originalEntryId:entryId,dept,createdAt:at});
      });
      return res.json({saved:true,auditRecorded:true,reportLogged:true});
    }catch(e){
      if([400,403,404,409].includes(e?.status))return res.status(e.status).json({error:e.message});
      return handleError(res,e);
    }
  });
  app.get('/api/registrations/observations/:dept/:discordId/:entryId/audit',requireUser,async(req,res)=>{
    const {dept,discordId:id,entryId}=req.params;
    if(!DEPTS.includes(dept)||!isDiscordId(id)||!/^[A-Za-z0-9_-]{12,120}$/.test(entryId))
      return res.status(400).json({error:'Ongeldige observatieverwijzing'});
    try{
      const snap=await getSnapshot();
      if(snap?.stale===true)return res.status(503).json({error:'Personeelsbron niet actueel'});
      const matches=snap.data.filter(p=>p.dept===dept&&p.personId===id);
      if(matches.length!==1)return res.status(404).json({error:'Personeelslid niet gevonden'});
      if(!canRetireDossierRecord(req.bpd,matches[0]))
        return res.status(403).json({error:'Geen toegang tot observatie-audit'});
      const ref=db().collection('bpd_cases').doc(docId(dept,id)).collection('entries').doc(entryId);
      const record=await ref.get();
      if(!record.exists||record.data()?.type!=='observatie')
        return res.status(404).json({error:'Observatie niet gevonden'});
      const records=await ref.collection('audit').orderBy('at','desc').limit(40).get();
      res.set('Cache-Control','private, no-store');
      return res.json({changes:records.docs.filter(d=>d.data().action==='observation_amended').map(d=>{
        const x=d.data();return {at:isoTimestamp(x.at),
          actor:{name:String(x.by?.name||'Onbekend'),call:String(x.by?.call||'')},
          reason:String(x.reason||'').slice(0,500),
          before:{eventDate:x.before?.eventDate||null,
            details:String(x.before?.details||'').slice(0,6000),
            score:Number.isInteger(x.before?.score)?x.before.score:null}};
      }),limited:records.docs.length===40});
    }catch(e){return handleError(res,e)}
  });
  // Wijziging van een sanctie vereist officierenkader/korpsleiding.
  app.patch('/api/registrations/entries/:dept/:discordId/:entryId',requireUser,async(req,res)=>{
    if(!writesEnabled())return res.status(503).json({error:'Registraties staan nog uit.'});
    const {dept,discordId:id,entryId}=req.params;
    if(!(req.bpd.dossierNativeDepartments?.includes(dept)||req.bpd.dossierFullDepartments?.includes(dept))||!canReadServiceDossier(req.bpd,dept)||!mayAmend(req.bpd,'sanctie',dept))return res.status(403).json({error:'Alleen bevoegd officierenkader en korpsleiding mogen sancties wijzigen'});
    if(!isDiscordId(id)||!/^[a-zA-Z0-9]{12,30}$/.test(entryId))return res.status(400).json({error:'Ongeldige dossierverwijzing'});
    if(verifiedBoardCorpsDossierAdmin(req.bpd)&&id===req.bpd.discordId)
      return res.status(403).json({error:'Eigen dossierwijzigingen zijn verboden'});
    try{
      const values=validateAmend(req.body);
      if(values.eventDate>brusselsEventDate())
        return res.status(400).json({error:'De sanctiedatum mag niet in de toekomst liggen'});
      const sanctionRole=dossierAuthorityRole(req.bpd,dept);
      if(!canChooseDepartmentSanction(dept,sanctionRole,values.sanctionType,values.severity))
        return res.status(403).json({error:'Geen bevoegdheid voor deze sanctiemaatregel of ernst. Degradatie en schorsing vereisen Officierenkader; ontslag en blacklisting uitsluitend Korpsleiding.'});
      const snap=await getSnapshot();
      if(!safeSubject(snap.data,dept,id))return res.status(404).json({error:'Personeelslid niet gevonden'});
      const actor=actorFromPersonnel(req.bpd,snap.data,dept);
      if(!actor)return res.status(403).json({error:'Koppel je ingelogde account eerst aan je eigen Discord ID'});
      const entries=db().collection('bpd_cases').doc(docId(dept,id)).collection('entries');
      const ref=entries.doc(entryId),audit=ref.collection('audit').doc(),
        report=entries.doc();
      const notice=db().collection('bpd_notices').doc(dept).collection('events').doc();
      const reportNotice=db().collection('bpd_notices').doc(dept).collection('events').doc();
      const today=brusselsEventDate();
      await db().runTransaction(async tx=>{
        const existing=await tx.get(ref);
        if(!existing.exists)throw Object.assign(new Error('Niet gevonden'),{status:404});
        const old=existing.data();
        if(old.type!=='sanctie'||old.subjectDiscordId!==id||old.dept!==dept)throw Object.assign(new Error('Geen sanctie'),{status:404});
        if(old.historicalImport===true&&old.status==='historisch')
          throw Object.assign(new Error('Een historisch overgenomen sanctie mag niet worden omgezet in een nieuwe actieve maatregel'),{status:403});
        // Ook de OORSPRONKELIJKE sanctie bepaalt wie ze mag wijzigen:
        // officierenkader kan nooit een degradatie/schorsing/ontslag terugdraaien.
        if(!canChooseSanction(sanctionRole,old.sanctionType,old.severity))
          throw Object.assign(new Error('Alleen Korpsleiding mag deze bestaande sanctie wijzigen'),{status:403});
        const {amendmentReason,...rest}=values;
        const at=FieldValue.serverTimestamp();
        tx.update(ref,{...rest,modifiedAt:at,modifiedBy:actor});
        // Oude waarden en reden bewaren in een afgeschermd log (geen harde delete).
        tx.create(audit,{action:'sanction_edited',
          before:{...old,submittedBy:old.submittedBy||null},
          reason:amendmentReason,by:actor,byUid:req.bpd.uid,at});
        // An amendment is an independent dated event, included exactly
        // once in the dossier and the fortnight report for its own date.
        tx.create(report,{type:'activiteit',reportCategory:'activiteit',dept,
          subjectDiscordId:id,subjectNameAtCreation:snap.data.find(p=>p.dept===dept&&p.personId===id)?.name||'Personeelslid',
          subjectCallAtCreation:snap.data.find(p=>p.dept===dept&&p.personId===id)?.call||'',
          eventDate:today,registeredBy:actor,
          source:'sanction-amendment',amendmentOf:{entryId,kind:'sanctie'},
          details:'CORRECTIE SANCTIE · registratie '+entryId+
            ' · '+String(old.sanctionType||'Sanctie')+' → '+values.sanctionType+
            ' · Motivering: '+amendmentReason,
          createdAt:at,modifiedAt:null});
        tx.create(notice,{caseId:docId(dept,id),entryId,
          type:'sanctie_gewijzigd',dept,createdAt:at});
        tx.create(reportNotice,{caseId:docId(dept,id),entryId:report.id,
          type:'activiteit',action:'sanction_amended',originalEntryId:entryId,
          dept,createdAt:at});
      });
      res.json({saved:true,auditRecorded:true,reportLogged:true});
    }catch(err){
      if(err?.status===404)return res.status(404).json({error:'Sanctie niet gevonden'});
      if(err?.status===403)return res.status(403).json({error:err.message});
      return handleError(res,err)
    }
  });
  app.get('/api/registrations/notifications',requireUser,async(req,res)=>{
    if(req.bpd.fireZoneChief!==true&&!isCadre(req.bpd.role)&&!req.bpd.dossierFullDepartments?.length)return res.status(403).json({error:'Geen toegang tot meldingen'});
    const dept=trim(req.query.dept);
    if(!DEPTS.includes(dept)||!canReadServiceDossier(req.bpd,dept))return res.status(403).json({error:'Geen toegang tot deze dienst'});
    try{
      const rows=await db().collection('bpd_notices').doc(dept).collection('events').orderBy('createdAt','desc').limit(40).get();
      res.json({events:rows.docs.map(d=>({id:d.id,type:d.get('type'),createdAt:isoTimestamp(d.get('createdAt')),caseId:d.get('caseId')}))});
    }catch(err){return handleError(res,err)}
  });
}

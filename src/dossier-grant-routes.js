import {getFirestore,FieldValue} from 'firebase-admin/firestore';
import {USER_COLLECTION,approvedManagedEntry} from './user-access.js';
import {activeBoardAppointment} from './board-appointment-policy.js';
import {
  DOSSIER_GRANT_COLLECTION,DOSSIER_GRANT_AUDIT,DOSSIER_GRANT_REQUESTS,DOSSIER_DEPTS,
  dossierGrantScope,dossierGrantIsAdmin,dossierGrantPayload,
  dossierGrantReason,dossierGrantKey,verifyBoardDiscordRole
} from './dossier-grants.js';

const idOk=id=>/^\d{15,22}$/.test(String(id||''));
const err=(status,message)=>Object.assign(new Error(message),{status});
const respond=(res,e)=>{
  if(e.status)return res.status(e.status).json({error:e.message});
  console.error('Dossiermachtigingen:',e.code||e.message||'onbekend');
  return res.status(503).json({error:'Dossiermachtigingen zijn tijdelijk niet beschikbaar'});
};
export function installDossierGrantRoutes(app,{requireUser,accessList,db=()=>getFirestore()}){
  async function context(actor){
    if(!idOk(actor?.discordId))return {canManage:[],board:false,technical:actor?.role==='beheerder'};
    const id=actor.discordId,store=db();
    const [member,board]=await Promise.all([
      store.collection('bpd_discord_auth').doc(id).get(),
      store.collection('bpd_board_appointments').doc(id).get()
    ]);
    const isBoard=verifyBoardDiscordRole(member.data(),process.env.DISCORD_GUILD_ID);
    const boardData=board.exists?board.data():null;
    return {canManage:DOSSIER_DEPTS.filter(dept=>dossierGrantScope(actor,isBoard,boardData,dept)),
      board:isBoard||activeBoardAppointment(boardData),technical:actor.role==='beheerder'};
  }
  const permitted=(context,dept)=>context.canManage.includes(dept);
  // A self-request is decided only by a different, independently verified
  // administrator. Existing direct grants retain their established policy.
  const mayDecideSelfRequest=(actor,ctx,dept)=>Boolean(
    permitted(ctx,dept)&&
    (ctx.technical||ctx.board||
     (dept==='politie'&&actor?.uid==='discord:'+actor.discordId&&
      actor.role==='korpsleiding'&&actor.departmentRoles?.politie==='korpsleiding'&&
      (actor.discordPoliceRank==='korpsleiding'||actor.manualCorpsApproved===true))));

  async function requireManager(req,res,next){
    try{
      req.dossierGrantContext=await context(req.bpd);
      if(!req.dossierGrantContext.canManage.length)return res.status(403).json({error:'Geen bevoegdheid voor beheertoegang hulpdiensten'});
      next();
    }catch(e){return respond(res,e)}
  }
  app.get('/api/dossier-grants/context',requireUser,async(req,res)=>{
    try{
      const ctx=await context(req.bpd);
      return res.json({canManageDepartments:ctx.canManage,canManage:ctx.canManage.length>0,
        canRequestOwn:req.bpd.uid==='discord:'+req.bpd.discordId,
        actorDiscordId:req.bpd.discordId,
        ownDepartments:DOSSIER_DEPTS.filter(dept=>req.bpd.departments?.includes(dept)),
        canAssignTester:ctx.technical||ctx.board,testEnvironment:process.env.FIREBASE_PROJECT_ID==='belgiepd-test'});
    }catch(e){return respond(res,e)}
  });
  app.get('/api/dossier-grants',requireUser,requireManager,async(req,res)=>{
    try{
      const snap=await db().collection(DOSSIER_GRANT_COLLECTION).limit(201).get();
      if(snap.size>200)return res.status(503).json({error:'Meer dan 200 machtigingen: beheeroverzicht vereist paginering'});
      const visible=snap.docs.map(d=>d.data()).filter(g=>permitted(req.dossierGrantContext,g.dept))
        .filter(g=>idOk(g.discordId)&&DOSSIER_DEPTS.includes(g.dept))
        .map(g=>({discordId:g.discordId,dept:g.dept,level:g.level,status:g.status,
          username:String(g.username||'').slice(0,80)}));
      const testerCanManage=req.dossierGrantContext.technical||req.dossierGrantContext.board;
      if(testerCanManage&&process.env.FIREBASE_PROJECT_ID==='belgiepd-test'){
        const t=await db().collection('bpd_dossier_testers').limit(101).get();
        if(t.size>100)return res.status(503).json({error:'Te veel TESTER-machtigingen'});
        for(const doc of t.docs)if(idOk(doc.id))visible.push({
          discordId:doc.id,dept:'alle',level:'all-read',
          status:doc.data().status,username:String(doc.data().username||'').slice(0,80)});
      }
      return res.json({grants:visible});
    }catch(e){return respond(res,e)}
  });
  // Submitting a request never creates a delegation. All rights remain
  // unchanged until an independent, authorized approver commits the decision.
  app.get('/api/dossier-grants/requests',requireUser,async(req,res)=>{
    try{
      const ctx=await context(req.bpd),selfId=req.bpd.discordId;
      if(req.bpd.uid!=='discord:'+selfId)return res.status(403).json({error:'Discord-aanmelding vereist'});
      const snap=await db().collection(DOSSIER_GRANT_REQUESTS).limit(201).get();
      if(snap.size>200)return res.status(503).json({error:'Meer dan 200 aanvragen: paginering vereist'});
      const requests=snap.docs.map(d=>d.data()).filter(item=>
        idOk(item.discordId)&&DOSSIER_DEPTS.includes(item.dept)&&
        (item.discordId===selfId||permitted(ctx,item.dept)))
        .map(item=>({
          discordId:item.discordId,dept:item.dept,level:item.level,status:item.status,
          reason:item.reason,requestedBy:item.requestedBy,
          decidedBy:item.decidedBy||null,decisionReason:item.decisionReason||null,
          canDecide:item.status==='pending'&&item.discordId!==selfId&&
            mayDecideSelfRequest(req.bpd,ctx,item.dept)
        }));
      return res.json({requests,actorDiscordId:selfId});
    }catch(e){return respond(res,e)}
  });

  app.post('/api/dossier-grants/requests',requireUser,async(req,res)=>{
    const actor=req.bpd,id=actor?.discordId;
    if(!idOk(id)||actor.uid!=='discord:'+id)
      return res.status(403).json({error:'Een geverifieerde Discord-aanmelding is vereist'});
    let payload;
    try{payload=dossierGrantPayload({...req.body,discordId:id})}
    catch(e){return res.status(400).json({error:e.message})}
    if(Object.keys(req.body||{}).some(key=>!['dept','level','reason'].includes(key)))
      return res.status(400).json({error:'Ongeldige aanvraagvelden'});
    if(!actor.departments?.includes(payload.dept))
      return res.status(403).json({error:'Vraag dossiermachtiging aan binnen je eigen hulpdienst'});
    try{
      const store=db(),ref=store.collection(DOSSIER_GRANT_REQUESTS).doc(
        dossierGrantKey(payload.dept,id));
      await store.runTransaction(async tx=>{
        const [account,prior]=await Promise.all([
          tx.get(store.collection(USER_COLLECTION).doc(id)),tx.get(ref)]);
        const approved=approvedManagedEntry(account.data(),id);
        if(!approved||!approved.departments.includes(payload.dept))
          throw err(403,'Je moet een goedgekeurd personeelsaccount voor deze hulpdienst hebben');
        if(prior.exists&&prior.get('status')==='pending')
          throw err(409,'Er loopt al een aanvraag voor deze hulpdienst');
        tx.set(ref,{dept:payload.dept,discordId:id,level:payload.level,
          status:'pending',reason:payload.reason,requestedBy:actor.uid,
          requestedAt:FieldValue.serverTimestamp(),
          decidedBy:null,decisionReason:null});
        tx.create(ref.collection('audit').doc(),{action:'self_requested',
          actorUid:actor.uid,dept:payload.dept,level:payload.level,
          reason:payload.reason,at:FieldValue.serverTimestamp()});
      });
      return res.status(201).json({submitted:true,status:'pending',rightsChanged:false});
    }catch(e){return respond(res,e)}
  });

  app.post('/api/dossier-grants/requests/:dept/:discordId/decision',
    requireUser,requireManager,async(req,res)=>{
    const {dept,discordId}=req.params;
    if(!DOSSIER_DEPTS.includes(dept)||!idOk(discordId))
      return res.status(400).json({error:'Ongeldige dossiermachtigingsaanvraag'});
    if(discordId===req.bpd.discordId||req.bpd.uid==='discord:'+discordId)
      return res.status(403).json({error:'Eigen dossierrechten kunnen niet worden goedgekeurd'});
    if(!mayDecideSelfRequest(req.bpd,req.dossierGrantContext,dept))
      return res.status(403).json({error:'Een onafhankelijk geverifieerde Korpsleiding, Bestuur of technisch beheer is vereist'});
    if(!['approved','rejected'].includes(req.body?.decision)||
      Object.keys(req.body||{}).some(k=>!['decision','reason'].includes(k)))
      return res.status(400).json({error:'Kies goedkeuren of weigeren'});
    let reason;
    try{reason=dossierGrantReason(req.body)}catch(e){return res.status(400).json({error:e.message})}
    try{
      const store=db(),request=store.collection(DOSSIER_GRANT_REQUESTS)
        .doc(dossierGrantKey(dept,discordId));
      const grant=store.collection(DOSSIER_GRANT_COLLECTION).doc(dossierGrantKey(dept,discordId));
      await store.runTransaction(async tx=>{
        const [pending,account,oldGrant]=await Promise.all([
          tx.get(request),tx.get(store.collection(USER_COLLECTION).doc(discordId)),tx.get(grant)
        ]);
        if(!pending.exists||pending.get('status')!=='pending'||
          pending.get('discordId')!==discordId||pending.get('dept')!==dept)
          throw err(409,'Er is geen actuele aanvraag om te beoordelen');
        if(pending.get('requestedBy')!=='discord:'+discordId)
          throw err(409,'De aanvraag komt niet van de betrokken Discord-gebruiker');
        if(req.body.decision==='approved'){
          const approved=approvedManagedEntry(account.data(),discordId);
          if(!approved||!approved.departments.includes(dept))
            throw err(409,'De medewerker is niet meer goedgekeurd voor deze hulpdienst');
          const level=pending.get('level');
          if(!['read','manage','full'].includes(level))throw err(409,'Ongeldig aangevraagd niveau');
          tx.set(grant,{dept,discordId,level,status:'active',
            username:String(account.get('username')||'').slice(0,80),
            grantedBy:req.bpd.uid,updatedAt:FieldValue.serverTimestamp()});
          tx.create(store.collection(DOSSIER_GRANT_AUDIT).doc(),{
            action:oldGrant.exists?'approved_update':'approved_grant',
            dept,discordId,level,reason,requestedBy:pending.get('requestedBy'),
            actorUid:req.bpd.uid,at:FieldValue.serverTimestamp()});
        }
        tx.update(request,{status:req.body.decision,decidedBy:req.bpd.uid,
          decisionReason:reason,decidedAt:FieldValue.serverTimestamp()});
        tx.create(request.collection('audit').doc(),{action:req.body.decision,
          actorUid:req.bpd.uid,dept,discordId,reason,
          previousStatus:'pending',at:FieldValue.serverTimestamp()});
      });
      return res.json({status:req.body.decision,rightsChanged:req.body.decision==='approved'});
    }catch(e){return respond(res,e)}
  });

  app.post('/api/dossier-grants',requireUser,requireManager,async(req,res)=>{
    let payload;
    try{payload=dossierGrantPayload(req.body)}catch(e){return res.status(400).json({error:e.message})}
    const {dept,discordId,level,reason}=payload;
    if(!permitted(req.dossierGrantContext,dept))return res.status(403).json({error:'Je mag deze hulpdienst niet beheren'});
    if(discordId===req.bpd.discordId)return res.status(403).json({error:'Eigen reguliere beheerrechten kunnen niet worden toegekend'});
    try{
      const store=db(),ref=store.collection(DOSSIER_GRANT_COLLECTION).doc(dossierGrantKey(dept,discordId));
      const user=store.collection(USER_COLLECTION).doc(discordId);
      await store.runTransaction(async tx=>{
        const [subject,previous]=await Promise.all([tx.get(user),tx.get(ref)]);
        let username='';
        if(subject.exists){
          const approved=approvedManagedEntry(subject.data(),discordId);
          if(!approved)throw err(409,'De gebruiker heeft geen goedgekeurd portaalaccount');
          if(['manage','full'].includes(level)&&!approved.departments.includes(dept))throw err(409,'Voor dossierbeheer moet de medewerker tot de hulpdienst behoren');
          username=String(subject.get('username')||'').slice(0,80);
        }else{
          const legacy=Object.values(accessList()).filter(x=>x?.discordId===discordId);
          if(legacy.length!==1||!['basiskader','middenkader','officierenkader','korpsleiding','beheerder'].includes(legacy[0].role)||
             !Array.isArray(legacy[0].departments)||!legacy[0].departments.length||
             (['manage','full'].includes(level)&&!legacy[0].departments.includes(dept)))
            throw err(409,'Keur het Discord-portaalaccount eerst goed');
          username='Bestaand portaalaccount';
        }
        tx.set(ref,{dept,discordId,level,status:'active',username,
          grantedBy:req.bpd.uid,updatedAt:FieldValue.serverTimestamp()});
        tx.create(store.collection(DOSSIER_GRANT_AUDIT).doc(),{action:previous.exists?'update':'grant',
          dept,discordId,level,reason,actorUid:req.bpd.uid,at:FieldValue.serverTimestamp()});
      });
      return res.json({saved:true,dept,discordId,level});
    }catch(e){return respond(res,e)}
  });
  app.post('/api/dossier-grants/:dept/:discordId/revoke',requireUser,requireManager,async(req,res)=>{
    const {dept,discordId}=req.params;
    if(!DOSSIER_DEPTS.includes(dept)||!idOk(discordId))return res.status(400).json({error:'Ongeldige machtiging'});
    if(!permitted(req.dossierGrantContext,dept))return res.status(403).json({error:'Geen toegang tot deze hulpdienst'});
    if(discordId===req.bpd.discordId)return res.status(403).json({error:'Eigen beheerrechten kunnen niet worden gewijzigd'});
    let reason;try{reason=dossierGrantReason(req.body)}catch(e){return res.status(400).json({error:e.message})}
    try{
      const store=db(),ref=store.collection(DOSSIER_GRANT_COLLECTION).doc(dossierGrantKey(dept,discordId));
      await store.runTransaction(async tx=>{
        const previous=await tx.get(ref);
        if(!previous.exists||previous.get('status')!=='active')throw err(409,'Geen actieve machtiging');
        tx.update(ref,{status:'revoked',updatedAt:FieldValue.serverTimestamp(),updatedBy:req.bpd.uid});
        tx.create(store.collection(DOSSIER_GRANT_AUDIT).doc(),{
          action:'revoke',dept,discordId,reason,actorUid:req.bpd.uid,at:FieldValue.serverTimestamp()});
      });
      return res.json({revoked:true});
    }catch(e){return respond(res,e)}
  });
  // Read-only tester is deliberately confined to TEST and technical administrators/Bestuur.
  // Authorized Bestuur/technical administrators may assign approved testers, never manage/edit rights.
  app.post('/api/dossier-grants/tester',requireUser,async(req,res)=>{
    if(process.env.FIREBASE_PROJECT_ID!=='belgiepd-test')return res.status(403).json({error:'TESTER is uitsluitend voor TEST'});
    let ctx;try{ctx=await context(req.bpd)}catch(e){return respond(res,e)}
    if(!ctx.technical&&!ctx.board)return res.status(403).json({error:'Alleen Bestuur of technisch beheer mag TESTER-toegang activeren'});
    if(typeof req.body?.enabled!=='boolean')return res.status(400).json({error:'Kies activeren of intrekken'});
    let reason;try{reason=dossierGrantReason(req.body)}catch(e){return res.status(400).json({error:e.message})}
    const discordId=req.body.discordId===undefined?req.bpd.discordId:String(req.body.discordId);
    if(!idOk(discordId))return res.status(400).json({error:'Vul een geldige Discord-ID in'});
    try{
      const store=db(),ref=store.collection('bpd_dossier_testers').doc(discordId);
      await store.runTransaction(async tx=>{
        const person=await tx.get(store.collection(USER_COLLECTION).doc(discordId));
        let username='TESTER';
        if(person.exists){
          if(!approvedManagedEntry(person.data(),discordId))throw err(409,'Het gekozen account is niet goedgekeurd');
          username=String(person.get('username')||'TESTER').slice(0,80);
        }else{
          const legacy=Object.values(accessList()).filter(e=>e?.discordId===discordId);
          if(legacy.length!==1||!Array.isArray(legacy[0].departments)||!legacy[0].departments.length||
             !['basiskader','middenkader','officierenkader','korpsleiding','beheerder'].includes(legacy[0].role))
            throw err(409,'Keur het Discord-account eerst goed');
        }
        const existing=await tx.get(ref);
        tx.set(ref,{discordId,level:'all-read',status:req.body.enabled?'active':'revoked',
          username,
          updatedBy:req.bpd.uid,updatedAt:FieldValue.serverTimestamp()});
        tx.create(store.collection(DOSSIER_GRANT_AUDIT).doc(),{
          action:req.body.enabled?'tester_enabled':'tester_revoked',discordId,
          reason,actorUid:req.bpd.uid,at:FieldValue.serverTimestamp()});
      });
      return res.json({saved:true,enabled:req.body.enabled,readOnly:true});
    }catch(e){return respond(res,e)}
  });
}

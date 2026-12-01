import {getFirestore,FieldValue} from 'firebase-admin/firestore';
import {USER_COLLECTION} from './user-access.js';
import {isVerifiedTechnicalRoleApprover} from './manual-role-decision-policy.js';
import {verifyBoardDiscordRole} from './dossier-grants.js';
import {
  BOARD_COLLECTION,boardEnabled,boardWritesEnabled,validBoardId,isTechnicalBoardApprover,
  mayNominateForBoard,mayDecideBoard,boardDecisionMethod,hasBoardPermission,
  isVerifiedCorpsBoardApprover,validateBoardNomination,
  validateBoardDecision,validateBoardRevocation,serializeBoardAppointment
} from './board-appointment-policy.js';

const denied=(res,code,message)=>res.status(code).json({error:message});
const fault=(status,message)=>Object.assign(new Error(message),{publicStatus:status});
function fail(res,e){
  if(e.publicStatus)return denied(res,e.publicStatus,e.message);
  console.error('Bestuursbeheer:',e.code||e.message||'onbekend');
  return denied(res,503,'Bestuursregister tijdelijk niet beschikbaar');
}
const collection=()=>getFirestore().collection(BOARD_COLLECTION);
function guard(req,res,next){
  return boardEnabled(process.env)?next():denied(res,503,'Bestuursbeheer is nog niet geactiveerd');
}
function requireBoardWrites(req,res,next){
  return boardWritesEnabled(process.env)?next():denied(res,503,'Bestuursbesluiten zijn nog niet geactiveerd');
}
export function installBoardAppointmentRoutes(app,{requireUser}){
  app.get('/api/board/status',(_req,res)=>
    res.json({enabled:boardEnabled(process.env),writesEnabled:boardWritesEnabled(process.env),separateFromOperationalRank:true}));

  app.get('/api/board/me',requireUser,guard,async(req,res)=>{
    try{
      if(!validBoardId(req.bpd.discordId))
        return res.json({appointment:null,discordBoardVerified:false});
      const [snap,member]=await Promise.all([
        collection().doc(req.bpd.discordId).get(),
        getFirestore().collection('bpd_discord_auth').doc(req.bpd.discordId).get()
      ]);
      const entry=snap.exists?serializeBoardAppointment(snap.id,snap.data()):null;
      // Same recent, guild-bound Discord-role verification used by dossier management.
      // This is display-only; no board-registry or operational permission is granted.
      const discordBoardVerified=verifyBoardDiscordRole(
        member.data(),process.env.DISCORD_GUILD_ID);
      return res.json({appointment:entry?.status==='approved'?entry:null,
        discordBoardVerified});
    }catch(e){return fail(res,e)}
  });

  app.get('/api/board/overview',requireUser,guard,async(req,res)=>{
    try{
      const own=req.bpd.discordId&&validBoardId(req.bpd.discordId)
        ?(await collection().doc(req.bpd.discordId).get()).data():null;
      const manager=mayNominateForBoard(req.bpd,own);
      const reader=hasBoardPermission(own,'board_registry_read');
      const actorId=req.bpd.discordId;
      const selfApplicant=validBoardId(actorId)&&req.bpd.uid==='discord:'+actorId;
      if(!manager&&!reader&&!selfApplicant)
        return denied(res,403,'Geen bevoegdheid voor het bestuursregister');
      const snap=await collection().limit(101).get();
      if(snap.size>100)return denied(res,503,'Te veel bestuursregistraties voor dit overzicht');
      // Leadership sees only its own nominations; explicitly approved board
      // readers see active members. Technical beheer sees the entire audit queue.
      const records=snap.docs.filter(doc=>
        isTechnicalBoardApprover(req.bpd)||
        (reader&&doc.get('status')==='approved')||
        (manager&&doc.get('requestedByUid')===req.bpd.uid)||
        (selfApplicant&&doc.id===actorId))
        .map(doc=>{
          const item=serializeBoardAppointment(doc.id,doc.data());
          // Only the existing Board-approver scope can see who submitted a
          // nomination, never expose arbitrary proposer identities.
          if(item&&(isTechnicalBoardApprover(req.bpd)||isVerifiedCorpsBoardApprover(req.bpd)))
            item.requestedBySelf=doc.get('requestedByUid')===req.bpd.uid;
          return item;
        }).filter(Boolean);
      return res.json({appointments:records,canNominate:manager||selfApplicant,
        canNominateOthers:manager,actorDiscordId:actorId,
        canDecide:isTechnicalBoardApprover(req.bpd)||isVerifiedCorpsBoardApprover(req.bpd),
        canSoloDecide:isVerifiedTechnicalRoleApprover(req.bpd)});
    }catch(e){return fail(res,e)}
  });

  // Nominations can be submitted by corps leaders or specifically delegated
  // board members. They have zero effect until independent admin approval.
  app.post('/api/board/nominations',requireUser,guard,requireBoardWrites,async(req,res)=>{
    let payload;
    try{payload=validateBoardNomination(req.body)}catch(e){return denied(res,400,e.message)}
    try{
      const db=getFirestore(),ref=collection().doc(payload.discordId);
      const own=req.bpd.discordId&&validBoardId(req.bpd.discordId)
        ?(await collection().doc(req.bpd.discordId).get()).data():null;
      const selfNomination=req.bpd.discordId===payload.discordId&&
        req.bpd.uid==='discord:'+payload.discordId;
      if(!selfNomination&&!mayNominateForBoard(req.bpd,own))
        return denied(res,403,'Voordrachten voor anderen vereisen geverifieerde Korpsleiding of een machtiging');
      await db.runTransaction(async tx=>{
        const [candidate,previous]=await Promise.all([
          tx.get(db.collection(USER_COLLECTION).doc(payload.discordId)),tx.get(ref)]);
        if(!candidate.exists||candidate.get('status')!=='approved')
          throw fault(409,'De kandidaat moet eerst een goedgekeurd portaalaccount hebben');
        if(previous.exists&&['pending','approved'].includes(previous.get('status')))
          throw fault(409,'Voor dit account bestaat al een open of actieve bestuursaanstelling');
        const data={discordId:payload.discordId,username:String(candidate.get('username')||'').slice(0,80),
          status:'pending',title:'Bestuur',selfRequested:selfNomination,
          requestedPermissions:payload.permissions,
          permissions:[],nominationReason:payload.reason,proposedAt:FieldValue.serverTimestamp(),
          requestedByUid:req.bpd.uid,requestedByDiscordId:req.bpd.discordId||null,
          decidedAt:null,revokedAt:null};
        tx.set(ref,data);
        tx.create(ref.collection('audit').doc(),{action:selfNomination?'self_nominated':'nominated',
          requestedPermissions:payload.permissions,reason:payload.reason,
          actorUid:req.bpd.uid,actorDiscordId:req.bpd.discordId||null,
          at:FieldValue.serverTimestamp()});
      });
      return res.status(201).json({submitted:true,status:'pending',operationalRoleChanged:false});
    }catch(e){return fail(res,e)}
  });

  app.post('/api/board/:discordId/decision',requireUser,guard,requireBoardWrites,async(req,res)=>{
    if(!validBoardId(req.params.discordId))return denied(res,400,'Ongeldige bestuurskandidaat');
    let payload;
    try{payload=validateBoardDecision(req.body)}catch(e){return denied(res,400,e.message)}
    try{
      if(!isTechnicalBoardApprover(req.bpd)&&!isVerifiedCorpsBoardApprover(req.bpd))
        return denied(res,403,'Bestuursaanstellingen vereisen onafhankelijk technisch beheer of geverifieerde Korpsleiding');
      const ref=collection().doc(req.params.discordId);
      await getFirestore().runTransaction(async tx=>{
        const [snap,member]=await Promise.all([
          tx.get(ref),tx.get(getFirestore().collection(USER_COLLECTION).doc(req.params.discordId))
        ]);
        const data=snap.data();
        if(!mayDecideBoard(req.bpd,req.params.discordId,data))
          throw fault(403,'Je kunt jezelf niet aanstellen. Bij een eigen voordracht voor iemand anders is geverifieerd Technisch beheer vereist.');
        const approvalMethod=boardDecisionMethod(req.bpd,req.params.discordId,data);
        if(payload.decision==='approved'&&(!member.exists||member.get('status')!=='approved'))
          throw fault(409,'Het personeelsaccount van de kandidaat is niet meer goedgekeurd');
        tx.update(ref,{status:payload.decision,
          permissions:payload.decision==='approved'?[...data.requestedPermissions]:[],
          decisionReason:payload.reason,
          approvedByUid:req.bpd.uid,approvedByDiscordId:req.bpd.discordId||null,
          decisionMethod:approvalMethod,
          decidedAt:FieldValue.serverTimestamp()});
        tx.create(ref.collection('audit').doc(),{action:payload.decision,
          actorUid:req.bpd.uid,actorDiscordId:req.bpd.discordId||null,
          reason:payload.reason,
          requestedByUid:data.requestedByUid,
          decisionMethod:approvalMethod,
          permissions:payload.decision==='approved'?[...data.requestedPermissions]:[],
          at:FieldValue.serverTimestamp()});
      });
      return res.json({saved:true,status:payload.decision,operationalRoleChanged:false});
    }catch(e){return fail(res,e)}
  });

  app.post('/api/board/:discordId/revoke',requireUser,guard,requireBoardWrites,async(req,res)=>{
    if(!validBoardId(req.params.discordId))return denied(res,400,'Ongeldige Discord-ID');
    let payload;
    try{payload=validateBoardRevocation(req.body)}catch(e){return denied(res,400,e.message)}
    if(!isTechnicalBoardApprover(req.bpd)||req.bpd.discordId===req.params.discordId||
      req.bpd.uid==='discord:'+req.params.discordId)
      return denied(res,403,'Alleen technisch beheer kan andermans bestuursaanstelling intrekken');
    try{
      const ref=collection().doc(req.params.discordId);
      await getFirestore().runTransaction(async tx=>{
        const current=await tx.get(ref);
        if(current.get('status')!=='approved')
          throw fault(409,'Er is geen actieve bestuursaanstelling');
        tx.update(ref,{status:'revoked',permissions:[],revocationReason:payload.reason,
          revokedAt:FieldValue.serverTimestamp(),revokedByUid:req.bpd.uid});
        tx.create(ref.collection('audit').doc(),{action:'revoked',reason:payload.reason,
          actorUid:req.bpd.uid,actorDiscordId:req.bpd.discordId||null,
          at:FieldValue.serverTimestamp()});
      });
      return res.json({revoked:true,operationalRoleChanged:false});
    }catch(e){return fail(res,e)}
  });
}

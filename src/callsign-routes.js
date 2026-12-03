import { getFirestore, FieldValue, FieldPath } from 'firebase-admin/firestore';
import {nativeCallsignReady,planNativeCallsign,approveNativeCallsign} from './native-callsign-approval.js';
import {canDecide, canReview, checkApplicant, eligibility, isDiscordId} from './callsign-utils.js';

import {actorFromPersonnel} from './registrations.js';
const s=x=>String(x??'').trim();
const timestamp=x=>x?.toDate?.().toISOString()||null;
const enabled=()=>process.env.BPD_ENABLE_CALLSIGN_REQUESTS==='true';
const syncEnabled=()=>nativeCallsignReady(process.env);
const fail=(res,error)=>{console.error('Roepnummeraanvraag:',error?.code||error?.message||'onbekend');return res.status(503).json({error:'De aanvraag kon niet worden verwerkt. Controleer de serverlog en de Firestore-personeelsbron.'});};
export function installCallsignRoutes(app,{requireUser,getSnapshot,onPersonnelChanged=()=>{}}) {
  const permit=(req)=>req.bpd.departments.includes('politie')&&(req.bpd.portalTechnicalMode===true||canReview(req.bpd.role));
  const officer=(req)=>req.bpd.departments.includes('politie')&&(req.bpd.portalTechnicalMode===true||canDecide(req.bpd.role));
  const actor=async req=>actorFromPersonnel(req.bpd,(await getSnapshot()).data);
  const collection=()=>getFirestore().collection('bpd_callsign_requests');
  // Preview and approval share the same validated Firestore roster.
  const planFirstFree=async(data,preferredCall)=>{
    const snap=await getSnapshot({forceRefresh:true,includeArchived:true});
    return planNativeCallsign(getFirestore(),snap,data,preferredCall);
  };
  app.get('/api/callsigns/settings',requireUser,(req,res)=>{
    if(!permit(req))return res.status(403).json({error:'Alleen bevoegd politiekader heeft toegang'});
    res.json({role:req.bpd.role,requestsEnabled:enabled(),sheetSyncEnabled:syncEnabled(),nativeApprovalEnabled:syncEnabled(),approvalSource:'firestore',canApprove:officer(req)});
  });
  // Informational only: no approval or role change is possible here.
  app.get('/api/callsigns/temporary-intakes',requireUser,async(req,res)=>{
    if(!officer(req))return res.status(403).json({error:'Geen toegang'});
    try{
      const events=await getFirestore().collection('bpd_temporary_call_events').orderBy('createdAt','desc').limit(30).get();
      res.set('Cache-Control','private, no-store');
      return res.json({rows:events.docs.map(d=>{const x=d.data();return {
       id:d.id,discordId:x.discordId,call:x.call,name:x.name||'Personeelslid',source:x.source||'fivem_temporary_intake',
       createdAt:timestamp(x.createdAt),readAt:timestamp(x.readBy?.[req.bpd.uid])};})});
    }catch(e){return fail(res,e)}
  });
  app.post('/api/callsigns/temporary-intakes/:id/read',requireUser,async(req,res)=>{
    if(!officer(req)||!req.bpd.uid)return res.status(403).json({error:'Geen toegang'});
    const id=req.params.id;
    if(!/^[A-Za-z0-9_-]{1,120}$/.test(id)||Object.keys(req.body||{}).length)return res.status(400).json({error:'Ongeldige leesbevestiging'});
    try{
      const store=getFirestore(),ref=store.collection('bpd_temporary_call_events').doc(id);
      const found=await store.runTransaction(async tx=>{
        const row=await tx.get(ref);if(!row.exists)return false;
        if(!row.get('readBy')?.[req.bpd.uid])tx.update(ref,new FieldPath('readBy',req.bpd.uid),FieldValue.serverTimestamp());
        return true;
      });
      return found?res.json({saved:true}):res.status(404).json({error:'Melding niet gevonden'});
    }catch(e){return fail(res,e)}
  });
  app.get('/api/callsigns/requests',requireUser,async(req,res)=>{
    if(!permit(req))return res.status(403).json({error:'Geen toegang'});
    try{const snaps=await collection().orderBy('createdAt','desc').limit(80).get();res.json({requests:snaps.docs.map(d=>{const x=d.data();return {discordId:d.id,name:x.name,temporaryCall:x.temporaryCall,status:x.status,joinedOn:x.verification?.joinedOn||null,playHours:x.verification?.playHours??null,assignedCall:x.assignedCall||null,verifiedBy:x.verification?.by?.name||(x.verification?.source==='fivem-bot-en-discord-api'?'DC-bot + Discord API':null),verificationSource:x.verification?.source||null,createdAt:timestamp(x.createdAt),lastError:x.status==='sync_needs_review'?'Synchronisatie vraagt handmatige controle. Niet opnieuw goedkeuren.':null};})});}catch(e){fail(res,e)}
  });
  // Eerste fase: intake door kader op basis van /info member. Aanvragers-selfservice volgt na geverifieerde Discord OAuth.
  app.post('/api/callsigns/requests',requireUser,async(req,res)=>{
    if(!permit(req))return res.status(403).json({error:'Geen bevoegdheid'});
    if(!enabled())return res.status(503).json({error:'Aanvraagmodule staat nog uit (BPD_ENABLE_CALLSIGN_REQUESTS)'});
    let details;try{details=checkApplicant(req.body||{});}catch(e){return res.status(400).json({error:e.message})}
    try{const a=await actor(req);if(!a)return res.status(403).json({error:'Koppel je aanmeldaccount eerst aan je eigen Discord ID'});
      // Document-ID is de Discord ID: geen twee gelijktijdige dossiers per kandidaat.
      await collection().doc(details.discordId).create({...details,status:'submitted',submittedBy:a,submittedUid:req.bpd.uid,createdAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp()});
      res.status(201).json({created:true,discordId:details.discordId,status:'submitted'});
    }catch(e){if(e.code===6||e.code==='already-exists')return res.status(409).json({error:'Deze Discord ID heeft al een aanvraag'});fail(res,e)}
  });
  app.post('/api/callsigns/requests/:discordId/verify',requireUser,async(req,res)=>{
    if(!permit(req))return res.status(403).json({error:'Geen controlebevoegdheid'});
    if(!enabled())return res.status(503).json({error:'Aanvraagmodule staat uit'});
    const id=req.params.discordId;if(!isDiscordId(id))return res.status(400).json({error:'Ongeldige Discord ID'});
    let result;try{result=eligibility(req.body||{});}catch(e){return res.status(400).json({error:e.message})}
    try{const a=await actor(req);if(!a)return res.status(403).json({error:'Geen gekoppeld personeelslid'});const ref=collection().doc(id);await getFirestore().runTransaction(async tx=>{const d=await tx.get(ref);if(!d.exists)throw Object.assign(new Error('Aanvraag niet gevonden'),{status:404});if(!['submitted','needs_verification','verified'].includes(d.get('status')))throw Object.assign(new Error('Aanvraag kan niet meer worden gewijzigd'),{status:409});tx.update(ref,{status:result.eligible?'verified':'needs_verification',verification:{...result,source:'/info member (handmatig gecontroleerd)',by:a,verifiedByUid:req.bpd.uid,checkedAt:new Date().toISOString()},updatedAt:FieldValue.serverTimestamp()});});res.json({verified:result.eligible,...result});}
    catch(e){if(e.status)return res.status(e.status).json({error:e.message});fail(res,e)}
  });
  app.post('/api/callsigns/requests/:discordId/reject',requireUser,async(req,res)=>{
    if(!officer(req))return res.status(403).json({error:'Alleen officierenkader en korpsleiding mogen afwijzen'});
    if(!enabled())return res.status(503).json({error:'Aanvraagmodule staat uit'});
    const id=req.params.discordId,reason=s(req.body?.reason);
    if(!isDiscordId(id)||reason.length<8||reason.length>1000)return res.status(400).json({error:'Discord ID of motivering ongeldig (minimaal 8 tekens)'});
    try{const by=await actor(req);if(!by)return res.status(403).json({error:'Geen gekoppeld personeelslid'});
      await getFirestore().runTransaction(async tx=>{const ref=collection().doc(id),doc=await tx.get(ref);
        if(!doc.exists)throw Object.assign(new Error('Aanvraag niet gevonden'),{status:404});
        if(!['submitted','needs_verification','verified'].includes(doc.get('status')))throw Object.assign(new Error('Aanvraag is al verwerkt'),{status:409});
        const temp=String(doc.get('temporaryCall')||'');
        const reservation=/^\d{3}$/.test(temp)?
          getFirestore().collection('bpd_temporary_call_reservations').doc(temp):null;
        const reserved=reservation?await tx.get(reservation):null;
        tx.update(ref,{status:'rejected',decision:{type:'afgewezen',reason,by,byUid:req.bpd.uid,at:new Date().toISOString()},updatedAt:FieldValue.serverTimestamp()});
        if(reserved?.exists&&reserved.get('discordId')===id)tx.delete(reservation);
      });res.json({rejected:true});
    }catch(e){if(e.status)return res.status(e.status).json({error:e.message});fail(res,e)}
  });
  app.get('/api/callsigns/requests/:discordId/preview',requireUser,async(req,res)=>{
    if(!officer(req))return res.status(403).json({error:'Alleen officierenkader en korpsleiding mogen een toekenning voorbereiden'});
    const id=req.params.discordId;if(!isDiscordId(id))return res.status(400).json({error:'Ongeldige Discord ID'});
    try{const d=await collection().doc(id).get();if(!d.exists)return res.status(404).json({error:'Aanvraag niet gevonden'});if(d.get('status')!=='verified')return res.status(409).json({error:'Voorwaarden zijn nog niet bevestigd'});
      const plan=await planFirstFree(d.data());res.json({preview:plan,sheetSyncEnabled:syncEnabled(),nativeApprovalEnabled:syncEnabled(),approvalSource:'firestore'});}
    catch(e){if(e.status)return res.status(e.status).json({error:e.message});if(/Discord ID bestaat|Personeelsnaam bestaat|Geen vrij|onvolledig/i.test(e.message))return res.status(409).json({error:e.message});fail(res,e)}
  });
  app.post('/api/callsigns/requests/:discordId/approve',requireUser,async(req,res)=>{
    if(!officer(req))return res.status(403).json({error:'Uitsluitend officierenkader en korpsleiding mogen goedkeuren'});
    if(!enabled()||!syncEnabled())return res.status(503).json({error:'Native Firestore-goedkeuring staat nog uit'});
    const id=req.params.discordId;
    if(!isDiscordId(id))return res.status(400).json({error:'Ongeldige Discord ID'});
    try{
      const current=await collection().doc(id).get();
      if(!current.exists)return res.status(404).json({error:'Aanvraag niet gevonden'});
      if(current.get('status')!=='verified')return res.status(409).json({error:'Aanvraag is niet gecontroleerd of reeds verwerkt'});
      const approvedBy=await actor(req);
      if(!approvedBy)return res.status(403).json({error:'Account is niet aan een personeelsfiche gekoppeld'});
      const snapshot=await getSnapshot({forceRefresh:true,includeArchived:true});
      const plan=await planNativeCallsign(getFirestore(),snapshot,current.data(),req.body?.preferredCall);
      if(plan.discordId!==id)return res.status(409).json({error:'Aanvraagidentiteit komt niet overeen'});
      const result=await approveNativeCallsign(getFirestore(),snapshot,current.data(),plan,approvedBy,req.bpd.uid);
      onPersonnelChanged();
      return res.json(result);
    }catch(e){if(e.status)return res.status(e.status).json({error:e.message});return fail(res,e)}
  });
}

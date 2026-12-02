import {getFirestore,FieldValue} from 'firebase-admin/firestore';
import {extraSpecialtyLabels} from './roster-column-config.js';
import {validPersonnelKey} from './personnel-editor-policy.js';
import {PERSONNEL_ACTIVITY_COLLECTION} from './personnel-activity.js';
import {verifiedPoliceLrdSubject,LRD_SPECIALTY_LABEL} from './police-lrd-policy.js';
import {canReadServiceDossier} from './service-dossier-access.js';
import {PERSONNEL_SPECIALIZATIONS_COLLECTION,specialtyReadEnabled,
  specialtyWritesEnabled,canChangeSpecialty,canShowPoliceStatusEditButton,validateSpecialtyChange,
  publicSpecializations,applyVerifiedSpecialtyRoleDisplay} from './specialization-policy.js';
import {defaultSpecialtyRoleLinks,POLICE_PATCH_PRESET_VERSION} from './specialty-role-presets.js';
import {verifiedRagoQualification,overlayVerifiedRagoItems} from './rago-qualification-display.js';
import {verifyLiveSpecialtyRoles} from './specialty-live-discord-sync.js';
import {getBelgiumPdDisplayRoles} from './bpd-discord-users-display.js';
import {canViewMotorInstructorRoster,motorInstructorRosterFromRoles,MOTOR_INSTRUCTOR_DISCORD_ID,
 motorExitEnabled,cleanMotorExit,motorExitCurrent,canManageMotorExit}
 from './motor-instructor-roster-policy.js';
import {isCentralApplicationAuthority} from './application-tracks-policy.js';
const error=(res,status,message)=>res.status(status).json({error:message});
const failure=(code,message)=>Object.assign(new Error(message),{httpStatus:code});
function handleError(res,e){
  if(e?.httpStatus)return error(res,e.httpStatus,e.message);
  console.error('Specialisaties:',e?.code||e?.message||'onbekende fout');
  return error(res,503,'Specialisatieregister tijdelijk niet beschikbaar');
}
export function installSpecializationRoutes(app,{requireUser,getSnapshot}){
  // The instructor roster is derived on demand, from verifiable role IDs.
  // Never write it into personnel records or confer qualifications.
  app.get('/api/training-specialty/motard/roster',requireUser,async(req,res)=>{
    res.set('Cache-Control','private, no-store');
    if(!specialtyReadEnabled(process.env))
      return error(res,503,'Specialisatielijst tijdelijk niet beschikbaar');
    const actor=req.bpd;
    if(actor?.uid!=='discord:'+actor?.discordId||
       !actor?.departments?.includes('politie'))
      return error(res,403,'Een geverifieerd Politie-account is vereist');
    try{
      const now=Date.now(),db=getFirestore();
      const auth=await db.collection('bpd_discord_auth').doc(actor.discordId).get();
      const data=auth.data()||{};
      const validAuth=data.guildId===process.env.DISCORD_GUILD_ID&&
        Number.isSafeInteger(data.verifiedAt)&&data.verifiedAt<=now+60000&&
        now-data.verifiedAt<=60000&&
        Array.isArray(data.roleIds)&&data.roleIds.every(x=>/^\d{15,22}$/.test(x));
      const live=await verifyLiveSpecialtyRoles(actor.discordId);
      const roleIds=live.verified?
        (live.status==='ok'?live.roleIds:[]):
        (validAuth?data.roleIds:[]);
      if(!canViewMotorInstructorRoster(actor,roleIds))
        return error(res,403,'Alleen de geverifieerde MOTARD-instructeur of bevoegd Politiekader kan dit overzicht zien');
      const [personnel,roles]=await Promise.all([getSnapshot(),getBelgiumPdDisplayRoles()]);
      if(personnel?.stale||!Array.isArray(personnel?.data))
        return error(res,503,'Personeelsgegevens zijn momenteel niet actueel');
      const members=motorInstructorRosterFromRoles(personnel.data,roles);
      if(!members)return error(res,503,'De officiële Discord-rollen zijn tijdelijk niet controleerbaar');
      return res.json({
        specialization:'MOTARD',roleId:MOTOR_INSTRUCTOR_DISCORD_ID,
        source:'verified_belgiepd_discord_api',
        displayOnly:true,personnelCreated:false,
        qualificationsChanged:false,discordRolesChanged:false,
        lifecycleEnabled:motorExitEnabled(process.env)&&actor.portalTechnicalMode!==true&&
          (isCentralApplicationAuthority(actor)||live.verified===true&&live.status==='ok'&&
            canViewMotorInstructorRoster(actor,live.roleIds)),
        count:members.length,members:members.map(member=>({...member,
          canExit:motorExitEnabled(process.env)&&canManageMotorExit(actor,
            personnel.data.find(p=>p.dept==='politie'&&p.personId===member.discordId),
            personnel.data,live,{verified:true,status:'ok',roleIds:roles.entries.get(member.discordId)},
            {source:member.recordedSource,value:member.recordedStatus})
        }))
      });
    }catch(e){return handleError(res,e)}
  });

  // Independent of application openings; manage only the existing MOTARD ledger.
  // This separately gated pilot never edits the police personnel record or roles.
  async function motorExitContext(req){
    const actor=req.bpd;
    if(!motorExitEnabled(process.env))throw failure(503,'MOTARD-uitstroom is nog niet geactiveerd');
    const id=req.params.discordId;
    if(!validPersonnelKey('politie',id))throw failure(400,'Ongeldige MOTARD-personeelsreferentie');
    if(actor?.portalDeveloperReadOnly===true||actor?.portalTechnicalMode===true||
       actor?.uid!=='discord:'+actor?.discordId||actor?.discordId===id)
      throw failure(403,'Geen bevoegdheid voor deze MOTARD-wijziging');
    const actorProof=await verifyLiveSpecialtyRoles(actor.discordId);
    if(!canViewMotorInstructorRoster(actor,
      actorProof.verified===true&&actorProof.status==='ok'?actorProof.roleIds:[]))
      throw failure(403,'Alleen bevoegde MOTARD-instructeur of Politiekader');
    const snapshot=await getSnapshot({forceRefresh:true});
    if(snapshot?.stale||!Array.isArray(snapshot?.data))
      throw failure(503,'Personeelsgegevens zijn momenteel niet actueel');
    const matches=snapshot.data.filter(p=>p.dept==='politie'&&p.personId===id);
    if(matches.length!==1)throw failure(403,'Geen beheerbare MOTARD-personeelsfiche');
    const staff=matches[0];
    const targetProof=await verifyLiveSpecialtyRoles(id);
    if(targetProof.verified!==true||!['ok','not_in_guild'].includes(targetProof.status))
      throw failure(503,'Discord-specialisatierollen zijn tijdelijk niet controleerbaar');
    const db=getFirestore(),ref=db.collection(PERSONNEL_SPECIALIZATIONS_COLLECTION).doc('politie_'+id);
    const entry=await ref.get();
    const item=publicSpecializations(staff,entry.data()).items.find(x=>x.label==='Motor');
    if(!canManageMotorExit(actor,staff,snapshot.data,actorProof,targetProof,item))
      throw failure(403,'Geen bevoegdheid voor deze MOTARD-wijziging of lid reeds uitgetreden');
    return {actor,staff,roster:snapshot.data,actorProof,targetProof,db,ref,
      revision:publicSpecializations(staff,entry.data()).revision,
      current:motorExitCurrent(item,targetProof.roleIds)};
  }
  app.get('/api/training-specialty/motard/roster/:discordId/exit',requireUser,async(req,res)=>{
    res.set('Cache-Control','private, no-store');
    try{
      const ctx=await motorExitContext(req);
      return res.json({specialization:'MOTARD',status:ctx.current,revision:ctx.revision});
    }catch(e){return handleError(res,e)}
  });
  app.post('/api/training-specialty/motard/roster/:discordId/exit',requireUser,async(req,res)=>{
    res.set('Cache-Control','private, no-store');
    let proposal;
    try{proposal=cleanMotorExit(req.body)}
    catch(e){return error(res,400,e.message)}
    try{
      const {actor,staff,roster,actorProof,targetProof,db,ref}=await motorExitContext(req);
      const revision=await db.runTransaction(async tx=>{
        const entry=await tx.get(ref),data=entry.data()||{};
        const state=publicSpecializations(staff,data);
        if(state.revision!==proposal.expectedRevision)
          throw failure(409,'De specialisatie is intussen gewijzigd. Vernieuw eerst.');
        const item=state.items.find(x=>x.label==='Motor');
        if(!canManageMotorExit(actor,staff,roster,actorProof,targetProof,item))
          throw failure(403,'Geen bevoegdheid voor deze MOTARD-wijziging of lid reeds uitgetreden');
        const previous=motorExitCurrent(item,targetProof.roleIds);
        const values={...(data.values&&typeof data.values==='object'&&!Array.isArray(data.values)?data.values:{})};
        values.Motor={value:'Nee',source:'manual'};
        tx.set(ref,{dept:'politie',discordId:staff.personId,revision:state.revision+1,
          values,updatedAt:FieldValue.serverTimestamp(),
          updatedByUid:actor.uid,updatedByDiscordId:actor.discordId});
        tx.create(ref.collection('audit').doc(),{
          action:'specialization_changed',label:'Motor',previous,value:'Nee',
          exitKind:proposal.kind,source:'manual',reason:proposal.reason,
          revision:state.revision+1,actorUid:actor.uid,actorDiscordId:actor.discordId,
          at:FieldValue.serverTimestamp()
        });
        tx.create(db.collection(PERSONNEL_ACTIVITY_COLLECTION).doc(),{
          type:'specialization_changed',dept:'politie',discordId:staff.personId,
          name:String(staff.name||'Personeelslid').slice(0,120),label:'Motor',
          before:previous,after:'Nee',exitKind:proposal.kind,reason:proposal.reason,
          actorDiscordId:actor.discordId,at:FieldValue.serverTimestamp()
        });
        return state.revision+1;
      });
      return res.json({saved:true,revision,specialization:'MOTARD',status:'Nee',
        exitKind:proposal.kind,personnelStatusChanged:false,discordRoleChanged:false});
    }catch(e){return handleError(res,e)}
  });
  async function subject(req){
    const {dept,discordId}=req.params;
    if(!validPersonnelKey(dept,discordId))throw failure(400,'Ongeldige personeelsreferentie');
    if(!canReadServiceDossier(req.bpd,dept))throw failure(403,'Geen inzagerecht voor dit dienstdossier');
    const snap=await getSnapshot();
    const matches=snap.data.filter(p=>p.dept===dept&&p.personId===discordId);
    if(matches.length!==1)throw failure(404,'Geen eenduidige personeelsfiche gevonden');
    return matches[0];
  }
  app.get('/api/personnel/:dept/:discordId/specializations',requireUser,async(req,res)=>{
    if(!specialtyReadEnabled(process.env))return error(res,503,'Specialisatieregister is nog uitgeschakeld');
    try{
      const staff=await subject(req);
      const ref=getFirestore().collection(PERSONNEL_SPECIALIZATIONS_COLLECTION)
        .doc(staff.dept+'_'+staff.personId);
      const [entry,history,customLabels]=await Promise.all([
        ref.get(),ref.collection('audit').orderBy('at','desc').limit(40).get(),
        extraSpecialtyLabels(staff.dept)
      ]);
      const state=publicSpecializations(staff,entry.data(),customLabels);
      if(staff.dept==='politie'){
        // Only verified guild roles may influence displayed specializations.
        // Never write such derived data to Firestore or the weekreport.
        try{
          const db=getFirestore();
          const [identity,linksDoc]=await Promise.all([
            db.collection('bpd_discord_auth').doc(staff.personId).get(),
            db.collection('bpd_specialty_role_links').doc('politie').get()
          ]);
          const savedRoles=identity.data()||{},now=Date.now();
          const cachedVerified=savedRoles.guildId===process.env.DISCORD_GUILD_ID&&
            Number.isSafeInteger(savedRoles.verifiedAt)&&
            savedRoles.verifiedAt<=now+60000&&now-savedRoles.verifiedAt<=7*86400000&&
            Array.isArray(savedRoles.roleIds)&&
            savedRoles.roleIds.every(x=>/^\d{15,22}$/.test(x));
          const live=await verifyLiveSpecialtyRoles(staff.personId);
          const liveVerified=live.verified&&live.status==='ok';
          const verified=liveVerified||(!live.verified&&cachedVerified);
          const roles=liveVerified?{guildId:process.env.DISCORD_GUILD_ID,
            verifiedAt:now,roleIds:live.roleIds}:savedRoles;
          if(verified){
            const saved=Array.isArray(linksDoc.get('links'))?linksDoc.get('links'):[];
            const links=defaultSpecialtyRoleLinks('politie',saved,
              linksDoc.get('presetVersion')===POLICE_PATCH_PRESET_VERSION);
            applyVerifiedSpecialtyRoleDisplay(state,roles.roleIds,links);
            const rago=verifiedRagoQualification(roles,process.env.DISCORD_GUILD_ID,now);
            if(rago)state.items=overlayVerifiedRagoItems(state.items,rago);
          }
        }catch(e){
          // Degraded Discord verification must not fabricate qualifications.
          console.error('Visuele Discord-specialisaties:',e?.code||'niet beschikbaar');
        }
        // LRD is optional. An absent/failed bot verification must not leave a
        // fake "Niet gecontroleerd" specialty on every police dossier.
        // No manual or Sheets value can activate this Discord-only function.
        let hasLrd=false;
        try{hasLrd=await verifiedPoliceLrdSubject(staff.personId);}
        catch(error){
          console.error('LRD-verificatie niet beschikbaar:',
            error?.code||'Discord-role lookup');
        }
        if(hasLrd)state.items.push({
          label:LRD_SPECIALTY_LABEL,value:'Ja',source:'discord-bot',readOnly:true
        });
      }
      const editEnabled=specialtyWritesEnabled(process.env)&&
        req.bpd.dossierNativeDepartments?.includes(staff.dept)&&
        canChangeSpecialty(req.bpd,staff);
      return res.json({...state,canEdit:editEnabled,
        canShowPoliceStatusEditButton:editEnabled&&canShowPoliceStatusEditButton(req.bpd,staff),
        history:history.docs.map(doc=>{
          const d=doc.data();
          return {label:String(d.label||'').slice(0,64),
            previous:String(d.previous||'').slice(0,90),
            value:String(d.value||'').slice(0,90),
            source:d.source==='manual'?'manual':'unknown',
            reason:String(d.reason||'').slice(0,500),
            byDiscordId:/^\d{15,22}$/.test(d.actorDiscordId||'')?d.actorDiscordId:null,
            at:d.at?.toDate?.()?.toISOString?.()||null};
        }),historyLimited:history.size===40
      });
    }catch(e){return handleError(res,e)}
  });
  app.post('/api/personnel/:dept/:discordId/specializations',requireUser,async(req,res)=>{
    if(!specialtyWritesEnabled(process.env))
      return error(res,503,'Specialisatiewijzigingen zijn nog niet geactiveerd');
    let proposal,customLabels;
    try{
      customLabels=await extraSpecialtyLabels(req.params.dept);
      proposal=validateSpecialtyChange(req.body,req.params.dept,customLabels);
    }catch(e){
      if(e.code)return handleError(res,e);
      return error(res,400,e.message);
    }
    try{
      const staff=await subject(req);
      if(!req.bpd.dossierNativeDepartments?.includes(req.params.dept)||!canChangeSpecialty(req.bpd,staff))
        return error(res,403,'Alleen bevoegd officierenkader of korpsleiding kan deze specialisatie wijzigen');
      const ref=getFirestore().collection(PERSONNEL_SPECIALIZATIONS_COLLECTION)
        .doc(staff.dept+'_'+staff.personId);
      const revision=await getFirestore().runTransaction(async tx=>{
        const previous=await tx.get(ref);
        const data=previous.data()||{};
        const current=Number.isSafeInteger(data.revision)?data.revision:0;
        if(current!==proposal.expectedRevision)
          throw failure(409,'De specialisaties zijn intussen gewijzigd. Vernieuw het dossier.');
        const existing=publicSpecializations(staff,data,customLabels).items.find(x=>x.label===proposal.label);
        if(!existing||existing.value===proposal.value)
          throw failure(409,'Geen nieuwe specialisatiestatus om te registreren');
        const values={...(data.values&&typeof data.values==='object'&&!Array.isArray(data.values)
          ?data.values:{})};
        values[proposal.label]={value:proposal.value,source:'manual'};
        tx.set(ref,{dept:staff.dept,discordId:staff.personId,
          revision:current+1,values,updatedAt:FieldValue.serverTimestamp(),
          updatedByUid:req.bpd.uid,updatedByDiscordId:req.bpd.discordId||null});
        tx.create(ref.collection('audit').doc(),{
          action:'specialization_changed',label:proposal.label,
          previous:existing.value,value:proposal.value,source:'manual',
          reason:proposal.reason,revision:current+1,actorUid:req.bpd.uid,
          actorDiscordId:req.bpd.discordId||null,at:FieldValue.serverTimestamp()
        });
        tx.create(getFirestore().collection(PERSONNEL_ACTIVITY_COLLECTION).doc(),{
          type:'specialization_changed',dept:staff.dept,discordId:staff.personId,
          name:String(staff.name||'Personeelslid').slice(0,120),
          label:proposal.label,before:existing.value,after:proposal.value,
          reason:proposal.reason,actorDiscordId:req.bpd.discordId||null,
          at:FieldValue.serverTimestamp()
        });
        return current+1;
      });
      return res.json({saved:true,revision,source:'manual',discordRoleChanged:false,
        sourceSheetsChanged:false});
    }catch(e){return handleError(res,e)}
  });
}

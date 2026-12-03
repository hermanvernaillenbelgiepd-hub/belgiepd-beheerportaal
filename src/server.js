import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { google } from 'googleapis';
import { initializeApp, applicationDefault, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import {firebaseDiagnostic} from './firebase-diagnostics.js';
import { discordConfig } from './discord-utils.js';
import {discordBotToken} from './discord-bot-refresh.js';
import {verifyGuildAuthorizationRoles,invalidateGuildAuthorizationRoles} from './discord-guild-authorization.js';
import {verifySignedDiscordRoleEvent} from './discord-role-event-hook.js';
import {recordSignedDiscordRoleEvent,persistVerifiedDiscordRoles} from './discord-role-audit.js';
import {createGuildSessionRoleResolver} from './discord-session-roles.js';
import {probeBelgiumPdDiscordUsers} from './bpd-discord-users-probe.js';
import { discordPortalAccess } from './discord-portal-access.js';
import {portalSessionAllowed} from './portal-session-policy.js';
import {ensureVerifiedMiddleAccess,stillEligibleAutoCadre,AUTO_CADRE_SOURCE} from './verified-mid-cadre-access.js';
import {ensureVerifiedRegularAccess,stillEligibleAutoRegular,AUTO_REGULAR_SOURCE} from './verified-regular-personnel-access.js';
import {verifiedPoliceBasicRole,ensureVerifiedPoliceBasicAccess,autoPoliceBasicActive,hideUnverifiedAutoPoliceBasic} from './verified-police-basic-access.js';
import { planPersonnelMigration } from './personnel-migration.js';
import { dossierLinksFromGrid, mayOpenLegacyDossierLink } from './dossier-links.js';
import { ALLOWED_ROLES } from './registrations.js';
import { installRegistrationRoutes } from './registration-routes.js';
import {installSanctionOverviewRoutes} from './sanction-overview-routes.js';
import {installBasicObservationRoutes} from './basic-observation-routes.js';
import {basicObservationJsonParser} from './basic-observation-json.js';
import {scheduleBasicObservationAutoArchive} from './basic-observation-auto-archive.js';
import {installTechnicalCenterRoutes,mayOpenTechnicalCenter} from './technical-center-config.js';
import {installTechnicalIntegrationStatusRoutes} from './technical-integration-status.js';
import {installFocusRosterRoutes} from './focus-roster-routes.js';
import {installOwnDutyTimesRoutes} from './bpd-own-duty-times.js';
import {installScopedDutyTimesRoutes} from './bpd-duty-service-scope.js';
import {installScopedPlayerActivityRoutes} from './bpd-player-activity-scope.js';
import {installCandidatePrecheckRoutes} from './candidate-precheck-routes.js';
import {installServiceApplicationRoutes} from './service-applications-routes.js';
import {installActivityRecoveryRoutes} from './activity-recovery-routes.js';
import {installActivityPingReviewRoutes} from './activity-ping-review-routes.js';
import {installVisualDesignRoutes} from './visual-design-routes.js';
import {installVisualDesignPageRoutes} from './visual-design-page-routes.js';
import {DESIGN_GRANTS_COLLECTION} from './visual-design-grants.js';
import {isDesignOnlyApiPath,developerDesignActor} from './visual-design-developer-policy.js';
import {developerViewerEligible,readOnlyDeveloperActor,readOnlyDeveloperRequestAllowed}
 from './developer-readonly-profile.js';
import {DEVELOPER_VIEWER_COLLECTION} from './developer-viewer-grants.js';
import {installPortalLabelRoutes} from './portal-labels.js';
import {basicObservationTargets,mayReadBasicInbox,basicObservationAccessChecks} from './basic-observation-policy.js';
import { installCallsignRoutes } from './callsign-routes.js';
import {installCallsignBotRoutes} from './callsign-bot-routes.js';
import {installTemporaryCallIntakeRoutes} from './temporary-call-intake.js';
import {installActivityTelemetryRoutes} from './activity-telemetry-routes.js';
import {installActivityCenterRoutes} from './activity-center-routes.js';
import {installCadreActivityRoutes} from './cadre-activity-routes.js';
import {scheduleAutomaticActivityPings} from './activity-ping-runner.js';
import {installActivityReturnRoutes,scheduleLeaveReturnChecks} from './activity-return-routes.js';
import {projectLeaveReturnChecking} from './personnel-return-status-projection.js';
import {installCallsignSelfServiceRoutes} from './callsign-selfservice-routes.js';
import {installMemberDashboardRoutes} from './member-dashboard-routes.js';
import {canSeeDashboardManagement,canSeeAdvancedDashboard,isFireZoneDashboard,ambulanceDashboardTier} from './dashboard-admin-policy.js';
import {portalNavigationCapabilities} from './portal-navigation-policy.js';
import {mayReadFortnightReport} from './fortnight-report-policy.js';
import { installManagementRoutes } from './management-routes.js';
import { installDiscordOAuth } from './discord-oauth.js';
import {installDiscordPersonalProfileRoutes} from './discord-personal-profile.js';
import {installDiscordDiagnosticRoutes,discordDiagnosticsPageAllowed,
  discordDiagnosticsMainOnly} from './discord-role-diagnostics-routes.js';
import { installRoleRoutes } from './role-routes.js';
import {installRoleArtworkRoutes} from './role-artwork-routes.js';
import {installUniformManagementRoutes} from './uniform-management-routes.js';
import {installUniformAssignmentRoutes} from './uniform-assignment-routes.js';
import {installVisualLayerRoutes} from './visual-layer-routes.js';
import {installUniformLibraryRoutes} from './uniform-library-routes.js';
import {installUniformGradeRoutes} from './uniform-grade-routes.js';
import {installUniformCompositionRoutes} from './uniform-composition-routes.js';
import {installTrainingRequestRoutes} from './training-request-routes.js';
import {installTrainingPathwayRoutes} from './training-pathway-routes.js';
import {installTrainingPlanningRoutes} from './training-planning-routes.js';
import {installCheckrideRoutes} from './checkride-routes.js';
import {installCheckrideDossierRoutes} from './checkride-dossier-routes.js';
import {installDocumentCenterRoutes} from './document-center-routes.js';
import {installDcIdTransferRoutes} from './dc-id-transfer-routes.js';
import {DC_TRANSFER_ALIASES,applyCompletedDcAliases} from './dc-id-transfer-policy.js';
import { createTestPersonnel } from './test-personnel.js';
import { installLeaveRoutes } from './leave-routes.js';
import {installPolicePromotionRoutes} from './police-promotion-routes.js';
import { installUserRoutes } from './user-routes.js';
import {installManualRoleRoutes} from './manual-role-routes.js';
import {activeManualCitizenCouncil,verifiedCitizenCouncil,verifiedManualCitizenCouncil}
 from './citizen-dossier-policy.js';
import {installBoardAppointmentRoutes} from './board-appointment-routes.js';
import { USER_COLLECTION, approvedManagedEntry, verifiedDiscordIdentity } from './user-access.js';
import {reconcileLegacyPoliceOfficer} from './legacy-officer-reconciliation.js';
import {eligibleForTechnicalProfile,verifiedPoliceRank,verifiedPoliceMembership,technicalCookieIsValid,technicalActor} from './portal-profile-mode.js';
import {installPersonnelEditorRoutes} from './personnel-editor-routes.js';
import {requiresExistingPersonnelSubject} from './personnel-subject-route-policy.js';
import {readPoliceSeriesAssignments} from './police-series-store.js';
import {overlayPoliceSeriesAssignments} from './police-series-policy.js';
import {installPersonnelLifecycleRoutes} from './personnel-lifecycle-routes.js';
import {PERSONNEL_IDENTITY_NAMES,projectCanonicalPersonnelNames} from './personnel-identity-policy.js';
import {readPrimaryPersonnelSource,createPrimaryPersonnelSource} from './personnel-primary-source.js';
import {installPersonnelReturnReviewRoutes} from './personnel-return-review-routes.js';
import {PERSONNEL_LIFECYCLE_COLLECTION,lifecycleKey,overlayPersonnelLifecycle} from './personnel-lifecycle-policy.js';
import {installPersonnelActivityRoutes} from './personnel-activity-routes.js';
import {installSpecializationRoutes} from './specialization-routes.js';
import {installSpecialtyRestrictionRoutes} from './specialty-restriction-routes.js';
import {installSivTrainingRestrictionRoutes,scheduleSivTrainingRestrictions}
 from './siv-training-restriction-routes.js';
import {installSpecialtyRoleLinkRoutes} from './specialty-role-link-routes.js';
import {installRosterColumnRoutes,loadRosterConfigs} from './roster-column-config.js';
import {installPersonnelGroupSettingsRoutes} from './personnel-group-settings-routes.js';
import {installFunctionChangeRoutes} from './function-change-routes.js';
import {installReceivedRegistrationRoutes} from './received-registration-routes.js';
import {PERSONNEL_SPECIALIZATIONS_COLLECTION,specialtyReadEnabled,applySpecialtyOverlays,allSpecialtyLabels,SPECIALTY_STATES} from './specialization-policy.js';
import {getBelgiumPdDisplayRoles} from './bpd-discord-users-display.js';
import {overlayVerifiedRosterSpecialties} from './specialty-roster-display.js';
import {defaultSpecialtyRoleLinks,POLICE_PATCH_PRESET_VERSION} from './specialty-role-presets.js';
import {SPECIALTY_ROLE_LINKS} from './specialty-role-link-routes.js';
import {ROLE_CATALOG} from './role-catalog.js';
import {RAGO_DISPLAY_ROLE_IDS,overlayVerifiedRagoRoster} from './rago-qualification-display.js';
import {installStaffDossierRoutes} from './staff-dossier-routes.js';
import {installDossierRetirementRoutes} from './dossier-retirement-routes.js';
import {installDossierCenterRoutes} from './dossier-center-routes.js';
import {installOrganogramPlacementRoutes} from './organogram-placement-routes.js';
import {installPersonnelDecorationRoutes} from './personnel-decoration-routes.js';
import {installFireDossierRoutes} from './fire-dossier-routes.js';
import {installCitizenDossierRoutes} from './citizen-dossier-routes.js';
import {installTechnicalTestCleanupRoutes} from './technical-test-cleanup-routes.js';
import {installTechnicalSimulatorRoutes,technicalSimulatorOnlyTest} from './technical-access-simulator.js';
import {installDossierGrantRoutes} from './dossier-grant-routes.js';
import {applyDossierGrants,DOSSIER_GRANT_COLLECTION,dossierGrantKey,DOSSIER_DEPTS,
  verifyBoardDiscordRole} from './dossier-grants.js';
import {activeBoardAppointment} from './board-appointment-policy.js';
import {verifiedBoardCorpsDossierAdmin,BOARD_CORPS_DOSSIER_DEPTS} from './board-corps-dossier-policy.js';
import {deriveServiceDossierDepartments,verifiedFireZoneChief,verifiedServiceReportRoles,verifiedDepannageDisplayFunction} from './service-dossier-access.js';
import {verifiedFireRoles,fireActorClass,FIRE_ROLES} from './fire-dossier-policy.js';
import {installTOBoardRoutes,createFirestoreTOStore} from './to-board-routes.js';
import {installTORadioRoutes} from './to-radio-routes.js';
import {publicDeploymentInfo} from './deployment-info.js';
import {PERSONNEL_EDITS_COLLECTION,mergePersonnelEdits,canReadPersonnelSubject,isCorpsLeadershipPersonnel} from './personnel-editor-policy.js';
import {isPolice9xx,verifiedOfficerCadre,verifiedCorpsSelfDossier} from './verified-police-cadre.js';
import {CREATED_PERSONNEL_COLLECTION,asCreatedPersonnel,personnelDataEnabled} from './personnel-create.js';
import {publicStaticCacheControl} from './static-cache-policy.js';
import {slowApiLogEntry} from './request-performance.js';
import {applyPortalSecurityHeaders} from './security-headers-policy.js';
const dir=path.dirname(fileURLToPath(import.meta.url));
const app=express();
app.disable('x-powered-by');
app.use((_req,res,next)=>{applyPortalSecurityHeaders(res);next();});
// Log only the service category and elapsed time of slow API responses.
// Full paths may contain Discord IDs and must never be logged.
app.use((req,res,next)=>{
 const started=process.hrtime.bigint();
 res.once('finish',()=>{
  if(!req.path.startsWith('/api/'))return;
  const elapsedMs=Number(process.hrtime.bigint()-started)/1e6;
  const message=slowApiLogEntry({path:req.path,method:req.method,
   elapsedMs,statusCode:res.statusCode});
  if(message)console.warn(message);
 });
 next();
});
// Applicant intake has been retired from this deployment. Keep historical
// Firestore data intact for audit; the retired public HTML cannot be served.
app.get(['/burgerdossier.html','/solliciteren.html'],(_req,res)=>
  res.status(410).type('text/plain').send('Deze pagina is buiten gebruik.'));
// One canonical personnel entry. Keep the old read-only document available
// ONLY as the sandboxed same-origin directory embedded in that entry.
// Block direct access to the technical HTML before express.static.
app.get('/discord-diagnose.html',(req,res,next)=>{
 if(!discordDiagnosticsMainOnly(process.env))
  return res.status(404).type('text/plain').send('Technische diagnose alleen beschikbaar op MAIN.');
 if(!discordDiagnosticsPageAllowed(req.headers.cookie,process.env))
  return res.status(403).type('text/plain').send('Alleen toegankelijk in geverifieerde Technisch Beheer-modus. Activeer die in Gebruikersbeheer.');
 next();
});

app.get('/technische-rollen-simulatie.html',(req,res,next)=>{
 if(!technicalSimulatorOnlyTest(process.env))
   return res.status(404).type('text/plain').send('Uitsluitend TEST');
 const cookie=String(req.headers.cookie||'');
 if(cookie.length>2048)return res.status(403).type('text/plain').send('Geen technische sessie');
 const raw=cookie.split(';').map(x=>x.trim()).find(x=>x.startsWith('bpd_portal_profile='));
 if(!raw)return res.status(403).type('text/plain').send('Activeer eerst Technisch Beheer');
 try{
  const token=raw.slice('bpd_portal_profile='.length).split('.')[0];
  if(token.length>512)return res.sendStatus(403);
  const parsed=JSON.parse(Buffer.from(token,'base64url').toString('utf8'));
  const id=String(parsed.id||''),uid=String(parsed.uid||'');
  if(!/^\d{15,22}$/.test(id)||uid!=='discord:'+id||
    !String(process.env.BPD_TECHNICAL_ADMIN_DISCORD_IDS||'').split(',').map(x=>x.trim()).includes(id)||
    !technicalCookieIsValid(cookie,uid,id,process.env.BPD_PORTAL_PROFILE_SIGNING_KEY))
    return res.status(403).type('text/plain').send('Technisch profiel niet geverifieerd');
  next();
 }catch{return res.sendStatus(403)}
});
app.get('/personeelslijst.html',(req,res,next)=>{
 if(req.query.embed==='1')return next();
 const search=typeof req.query.zoek==='string'?req.query.zoek.trim():'';
 const suffix=search&&search.length<=110?'?zoek='+encodeURIComponent(search):'';
 res.redirect(302,'/personeelsbeheer.html'+suffix);
});
// HTML and private data are never cached. Immutable public code/assets can be
// retained locally, but must revalidate after deployment so stale JS is not used.
app.use(express.static(path.resolve(dir,'../public'),{index:'index.html',
 setHeaders:(res,filename)=>res.set('Cache-Control',publicStaticCacheControl(filename))}));
app.use('/api/citizens',(_req,res)=>res.status(410).json({error:'Burgerdossiers zijn buiten gebruik'}));
app.use('/api/registrations',express.json({limit:'24kb',strict:true}));
app.use('/api/sanctieoverzicht',express.json({limit:'4kb',strict:true}));
// Basiskaderobservaties have their OWN POST route. Without a JSON parser,
// req.body is undefined and every selected Discord subject is rejected.
app.use('/api/basic-observations',basicObservationJsonParser);
app.use('/api/callsigns',express.json({limit:'12kb',strict:true,
  verify:(req,_res,raw)=>{req.bpdRawBody=Buffer.from(raw)}}));
// The signed FiveM activity endpoint must retain the exact HMAC body bytes.
app.use('/api/activity',express.json({limit:'4kb',strict:true,
  verify:(req,_res,raw)=>{req.bpdRawBody=Buffer.from(raw)}}));
app.use('/api/management',express.json({limit:'24kb',strict:true}));
// Promotion decisions, supplements and personal read receipts require a parsed JSON body.
app.use('/api/police-promotions',express.json({limit:'8kb',strict:true}));
app.use('/api/technical-center',express.json({limit:'3kb',strict:true}));
app.use('/api/visual-design',express.json({limit:'2kb',strict:true}));
app.use('/api/technical-cleanup',express.json({limit:'4kb',strict:true}));
app.use('/api/roles',express.json({limit:'4kb',strict:true}));
app.use('/api/role-artwork',express.json({limit:'230kb',strict:true}));
app.use('/api/uniform-management',express.json({limit:'4kb',strict:true}));
app.use('/api/uniform-library',express.json({limit:'6mb',strict:true}));
app.use('/api/uniform-assignments',express.json({limit:'4kb',strict:true}));
app.use('/api/uniform-compositions',express.json({limit:'16kb',strict:true}));
app.use('/api/visual-layers',express.json({limit:'4kb',strict:true}));
app.use('/api/training',express.json({limit:'8kb',strict:true}));
app.use('/api/training-requests',express.json({limit:'4kb',strict:true}));
app.use('/api/training-specialty',express.json({limit:'4kb',strict:true}));
// The longer written answers can exceed the old 8KB cap in Unicode.
app.use('/api/service-applications/submit',express.json({limit:'48kb',strict:true}));
app.use('/api/service-applications',express.json({limit:'8kb',strict:true}));
app.use('/api/training-pathway',express.json({limit:'4kb',strict:true}));
app.use('/api/training-planning',express.json({limit:'8kb',strict:true}));
app.use('/api/training-calendar',express.json({limit:'4kb',strict:true}));
app.use('/api/checkrides',express.json({limit:'5kb',strict:true}));
app.use('/api/document-center',express.json({limit:'36mb',strict:true}));
app.use('/api/dc-id-transfer',express.json({limit:'5kb',strict:true}));
app.use('/api/leave',express.json({limit:'4kb',strict:true}));
app.use('/api/member',express.json({limit:'3kb',strict:true}));
app.use('/api/users',express.json({limit:'4kb',strict:true}));
app.use('/api/dossier-grants',express.json({limit:'4kb',strict:true}));
app.use('/api/fire-dossiers',express.json({limit:'6kb',strict:true}));
app.use('/api/board',express.json({limit:'4kb',strict:true}));
app.use('/api/organogram',express.json({limit:'4kb',strict:true}));
app.use('/api/personnel',express.json({limit:'4kb',strict:true}));
app.use('/api/personnel-lifecycle',express.json({limit:'4kb',strict:true}));
app.use('/api/roster-columns',express.json({limit:'16kb',strict:true}));
app.use('/api/specialty-links',express.json({limit:'28kb',strict:true}));
app.use('/api/personnel-awards',express.json({limit:'180kb',strict:true}));
app.use('/api/staff-dossiers',express.json({limit:'4kb',strict:true}));
app.use('/api/citizen-staff',express.json({limit:'4kb',strict:true}));
// Dossier intrekkingen verwachten uitsluitend een gecontroleerde JSON-motivering.
app.use('/api/dossier-retirement',express.json({limit:'4kb',strict:true}));
// Parse TO commands before installing TO routes, retaining strict size limits.
app.use('/api/to',express.json({limit:'24kb',strict:true}));
app.locals.discordJsonParser=express.json({limit:'2kb',strict:true});
installDiscordOAuth(app);
// A transfer revocation must also protect modules that authenticate outside
// requireUser (training, role management and historical endpoints). This check
// only blocks an actually signed former identity and never grants permissions.
app.use('/api',async(req,res,next)=>{
 const token=/^Bearer (\S+)$/.exec(req.get('Authorization')||'')?.[1];
 if(!token)return next();
 try{
  if(!getApps().length)
    initializeApp({credential:applicationDefault(),projectId:process.env.FIREBASE_PROJECT_ID});
  const decoded=await getAuth().verifyIdToken(token);
  let id=null;
  if(decoded.firebase?.sign_in_provider==='custom'&&decoded.bpdDiscord===true&&
      /^discord:\d{15,22}$/.test(decoded.uid||''))
    id=decoded.uid.slice(8);
  else if(decoded.firebase?.sign_in_provider==='google.com'&&decoded.email_verified)
    id=String(accessList()?.[String(decoded.email||'').toLowerCase()]?.discordId||'');
  if(/^\d{15,22}$/.test(id||'')){
    const alias=await cachedAuthDoc(DC_TRANSFER_ALIASES,id);
    if(alias.exists&&alias.get('status')==='completed')
      return res.status(403).json({error:'Dit Discord-account werd overgedragen. Gebruik het nieuwe account.'});
  }
  next();
 }catch(e){
  // Invalid tokens remain the responsibility of the original endpoint's
  // authentication middleware. Infrastructure failures fail closed.
  if(typeof e?.code==='string'&&e.code.startsWith('auth/'))return next();
  return res.status(503).json({error:'DC-ID identiteitscontrole tijdelijk niet beschikbaar'});
 }
});
installRoleRoutes(app,{getSnapshot,onSpecialtyChanged:()=>{cache.expires=0;}});
// Firestore is the permanent primary source. The historical normalized
 // sheet baseline is adopted ONCE without overwriting existing Firestore edits.
 // Including citizens in the snapshot does NOT re-enable retired dossiers.
const allDepts=['politie','brandweer','ambulance','depannage','burger'];
const docs={
  politie:'POLITIE!A3:R300', ambulance:'AMBULANCE!A3:K150',
  brandweer:'BRANDWEER!A3:N150', depannage:'DEPANNAGE!A3:H120',
  burger:'BURGERS!A3:H180'
};
const auxiliaryPersonnelRanges={brandweerInfo:'BrandweerInfo!A1:M150'};
const cache={expires:0,data:null,fetchedAt:null,pending:null,primary:false};
// Coalesce concurrent, independently authorized read-only roster projections.
// No completed result is cached here: a subsequent request always sees
// current Firestore overlays. Explicit forceRefresh calls bypass this queue.
const snapshotInFlight=new Map();
const personnelLifecycleCache={until:0,docs:null,pending:null};
function invalidatePersonnelLifecycle(){
 personnelLifecycleCache.until=0;personnelLifecycleCache.docs=null;
 for(const key of authDocCache.keys())if(key.startsWith(PERSONNEL_LIFECYCLE_COLLECTION+':'))
  authDocCache.delete(key);
}
async function getPersonnelLifecycleDocs(){
 const now=Date.now();
 if(personnelLifecycleCache.docs&&personnelLifecycleCache.until>now)
  return personnelLifecycleCache.docs;
 if(personnelLifecycleCache.pending)return personnelLifecycleCache.pending;
 personnelLifecycleCache.pending=getFirestore().collection(PERSONNEL_LIFECYCLE_COLLECTION)
  .limit(1200).get().then(snapshot=>{
   if(snapshot.size===1200)throw Error('Personeelsarchief overschrijdt veilige limiet');
   personnelLifecycleCache.docs=snapshot.docs;
   personnelLifecycleCache.until=Date.now()+15000;
   return snapshot.docs;
  }).finally(()=>{personnelLifecycleCache.pending=null});
 return personnelLifecycleCache.pending;
}
const cacheMs=Math.max(1,Math.min(60,Number(process.env.SYNC_CACHE_MINUTES)||15))*60*1000;
function accessList(){
  try {
    const parsed=JSON.parse(process.env.BPD_ACCESS_JSON||'{}');
    if (!parsed || Array.isArray(parsed) || typeof parsed!=='object') return {};
    return parsed;
  } catch {throw new Error('BPD_ACCESS_JSON bevat ongeldige JSON.');}
}
// Reduce Firestore reads across the separate 5-second board and radio polls.
// Authorization documents are cached for at most 15 seconds (never negative-
// cached on failure); Firebase ID tokens are still verified on every request.
// Security tradeoff: revocations may take up to 15 seconds to take effect.
// Do not cache sensitive role or approval changes longer than this.
const authDocCache=new Map();
const currentDiscordMember=createGuildSessionRoleResolver({
 verify:id=>verifyGuildAuthorizationRoles(id),
 onRoleChange:async(id,roles,memberExists)=>{
   // This writes only verified Discord membership and its private audit.
   // Explicit portal role grants and manual overrides remain unchanged.
   await persistVerifiedDiscordRoles(getFirestore(),{
     discordId:id,guildId:process.env.DISCORD_GUILD_ID,
     roles,memberExists
   });
   authDocCache.delete('bpd_discord_auth:'+id);
 }
});
// Optional bot event bridge. Disabled until a distinct secret has been set in
// Render AND the actual Discord gateway bot is configured to forward events.
// This endpoint only revokes cached proofs, NEVER accepts or assigns role IDs.
app.post('/api/discord/role-event',express.raw({type:'application/json',limit:'2kb'}),async(req,res)=>{
 res.set('Cache-Control','no-store');
 const secret=String(process.env.BPD_DISCORD_ROLE_EVENT_SECRET||'');
 if(secret.length<32)return res.sendStatus(404);
 const guildId=String(process.env.DISCORD_GUILD_ID||'');
 const notice=verifySignedDiscordRoleEvent({
  rawBody:req.body,
  signature:req.get('X-BPD-Role-Event-Signature'),
  timestamp:req.get('X-BPD-Role-Event-Timestamp'),
  secret,guildId
 });
 if(!notice){
   console.warn('DISCORD_ROLE_EVENT_REJECTED invalid_signature_or_event');
   return res.sendStatus(401);
 }
 // Revoke cached proofs immediately on a signed event, even if logging fails.
 // A failed private audit returns 503 so the bot can retry the notification.
 invalidateGuildAuthorizationRoles(notice.discordId,guildId);
 currentDiscordMember.invalidate(notice.discordId);
 authDocCache.delete('bpd_discord_auth:'+notice.discordId);
 try{
   await recordSignedDiscordRoleEvent(getFirestore(),{
     discordId:notice.discordId,guildId,event:notice.event
   });
   return res.sendStatus(204);
 }catch{
   console.warn('DISCORD_ROLE_EVENT_AUDIT_FAILED');
   return res.sendStatus(503);
 }
});
async function cachedAuthDoc(collection,id){
  const key=collection+':'+id,now=Date.now(),old=authDocCache.get(key);
  if(old?.snapshot&&old.expires>now)return old.snapshot;
  if(old?.pending)return old.pending;
  const pending=getFirestore().collection(collection).doc(id).get();
  authDocCache.set(key,{pending});
  try{
    const snapshot=await pending;
    if(authDocCache.size>750)authDocCache.clear();
    authDocCache.set(key,{snapshot,expires:Date.now()+15000});
    return snapshot;
  }catch(error){authDocCache.delete(key);throw error}
}
async function requireUser(req,res,next){
  const bearer=req.get('Authorization')||'';
  const token=/^Bearer (\S+)$/.exec(bearer)?.[1];
  if (!token) return res.status(401).json({error:'Aanmelding vereist'});
  try {
    if (!getApps().length) initializeApp({credential:applicationDefault(),projectId:process.env.FIREBASE_PROJECT_ID});
    const verified=await getAuth().verifyIdToken(token);
    // Firebase refreshes ID tokens automatically: enforce the ORIGINAL
    // Discord auth_time, not the refreshed token's issued-at timestamp.
    if(!portalSessionAllowed(verified))
      return res.status(401).json({error:'Je Discord-sessie van 24 uur is verlopen. Meld je opnieuw aan met Discord.'});
    // Google-noodtoegang blijft bestaan. Discord krijgt enkel de bestaande,
    // persoonlijk gemapte rechten uit de allowlist; geen rollen op basis van ID alleen.
    let email,entry,discordId,discordMember=null,manualRoleRecovery=null,
      citizenCouncilApproved=false;
    if(verified.email_verified && verified.firebase?.sign_in_provider==='google.com'){
      email=String(verified.email||'').toLowerCase();
      entry=accessList()[email];
      discordId=String(entry?.discordId||'');
      // Once a Firestore decision exists it also governs legacy Google sessions:
      // a blocked user may never fall back to their old Render allowlist entry.
      if(entry && /^\d{15,22}$/.test(discordId)){
        const managed=await cachedAuthDoc(USER_COLLECTION,discordId);
        if(managed.exists){
          if([AUTO_CADRE_SOURCE,AUTO_REGULAR_SOURCE].includes(managed.get('approvalSource')))
            return res.status(403).json({error:'Automatisch goedgekeurde kaderrechten vereisen je eigen Discord-login'});
          entry=approvedManagedEntry(managed.data(),discordId);
          if(!entry)return res.status(403).json({error:'Deze portaaltoegang is geblokkeerd of niet goedgekeurd'});
        }
      }
    }else if(process.env.BPD_ENABLE_DISCORD_PORTAL_LOGIN==='true'
      && verified.firebase?.sign_in_provider==='custom' && verified.bpdDiscord===true){
      const id=String(verified.uid||'').replace(/^discord:/,'');
      if(!/^\d{15,22}$/.test(id))return res.status(403).json({error:'Discord-identiteit ongeldig'});
      const storedMember=(await cachedAuthDoc('bpd_discord_auth',id)).data();
      // Share a single independent guild proof for concurrent page requests.
      // Permissions are recalculated from the live roles, not cached 24h.
      const member=await currentDiscordMember(id,storedMember,process.env.DISCORD_GUILD_ID);
      discordMember=member;
      if(!verifiedDiscordIdentity(verified,member,process.env.DISCORD_GUILD_ID))
        return res.status(403).json({error:'Discord-verificatie verlopen. Meld je opnieuw aan met Discord.'});
      const store=getFirestore(),ref=store.collection(USER_COLLECTION).doc(id);
      let managed=await cachedAuthDoc(USER_COLLECTION,id);
      // A temporary read-only developer gets a synthetic VIEW of technical
      // modules, but may save ONLY validated visual-design settings.
      // Evaluate BEFORE any automatic role provisioning; do not create a staff
      // account or modify operational permissions for this identity.
      const developerGrant=(await cachedAuthDoc(DEVELOPER_VIEWER_COLLECTION,id)).data();
      if(developerViewerEligible(verified,member,managed.data(),
       process.env,Date.now(),developerGrant)){
       req.bpd=readOnlyDeveloperActor(verified.uid,id);
       if(!readOnlyDeveloperRequestAllowed(req.method,req.path))
        return res.status(403).json({error:'Developer-profiel: alleen lezen. Uitsluitend Vormgeving mag worden opgeslagen.'});
       return next();
      }
      if(!managed.exists||managed.get('status')==='pending'){
        const provisioned=await ensureVerifiedMiddleAccess(store,verified,member,
          process.env.DISCORD_GUILD_ID,process.env);
        if(provisioned){authDocCache.delete(USER_COLLECTION+':'+id);managed=await cachedAuthDoc(USER_COLLECTION,id);}
      }
      // Regular rank-and-file members may be approved only with a unique
      // active personnel record in each verified service; never auto-approve
      // leadership, Board or technical identities.
      const legacy=Object.values(accessList()).some(x=>x?.discordId===id);
      if((!managed.exists||managed.get('status')==='pending')&&!legacy){
        try{
          const snap=await getSnapshot();
          if(!snap.stale){
            const result=await ensureVerifiedRegularAccess(store,verified,member,
              process.env.DISCORD_GUILD_ID,snap.data,process.env);
            if(result.changed){
              authDocCache.delete(USER_COLLECTION+':'+id);
              managed=await cachedAuthDoc(USER_COLLECTION,id);
            }
          }
        }catch(error){
          console.warn('Automatische reguliere personeelsgoedkeuring niet beschikbaar:',
            typeof error?.code==='string'?error.code.slice(0,40):'controle');
        }
      }
      // Automatically approve Police Basiskader only when fresh Discord
      // roles AND one active 3xx-5xx Police roster entry agree.
      // Never overwrite legacy allowlist grants or any explicit Police role.
      const canAutoBasic=(!managed.exists&&!legacy)||
        managed.get('status')==='pending'||
        (managed.get('status')==='approved'&&
          !managed.get('departments')?.includes('politie'));
      if(canAutoBasic&&verifiedPoliceBasicRole(verified,member,process.env.DISCORD_GUILD_ID)){
        try{
          const snap=await getSnapshot();
          if(!snap.stale){
            const result=await ensureVerifiedPoliceBasicAccess(store,verified,member,
              process.env.DISCORD_GUILD_ID,snap.data);
            if(result.changed){
              authDocCache.delete(USER_COLLECTION+':'+id);
              managed=await cachedAuthDoc(USER_COLLECTION,id);
            }
          }
        }catch(error){
          // Automated role sync must fail closed without breaking login.
          console.warn('Automatische Basiskadertoegang niet beschikbaar:',
            typeof error?.code==='string'?error.code.slice(0,40):'controle');
        }
      }
      // Design-only helpers never pass normal personnel-role authorization.
      // Always re-read the grant: revocation must be effective immediately.
      if(isDesignOnlyApiPath(req.path)&&
       !approvedManagedEntry(managed.data(),id)&&
       managed.get('status')!=='blocked'){
       const design=await cachedAuthDoc(DESIGN_GRANTS_COLLECTION,id);
       const developer=developerDesignActor(verified.uid,id,design.data());
       if(developer){req.bpd=developer;return next()}
      }
      if(managed.exists){
        manualRoleRecovery=managed.data()?.manualRoleRecovery||null;
        citizenCouncilApproved=activeManualCitizenCouncil(managed.data(),id);
        entry=approvedManagedEntry(managed.data(),id);
        if(!entry)return res.status(403).json({error:'Je portaaltoegang is nog niet goedgekeurd of werd geblokkeerd. Open Gebruikersbeheer.'});
        if(!autoPoliceBasicActive(verified,member,process.env.DISCORD_GUILD_ID,managed.data())){
          entry=hideUnverifiedAutoPoliceBasic(entry);
          if(!entry)return res.status(403).json({error:
            'Je automatisch gekoppelde Politie-Basiskaderrol moet opnieuw via Discord worden geverifieerd.'});
        }
        if(!stillEligibleAutoCadre(verified,member,process.env.DISCORD_GUILD_ID,
          process.env,managed.data()))
          return res.status(403).json({error:'Je automatische Middenkader-toegang vereist een nieuwe Discord-verificatie. Vernieuw je rollen in Mijn Discord.'});
        if(!stillEligibleAutoRegular(verified,member,process.env.DISCORD_GUILD_ID,
          managed.data(),process.env))
          return res.status(403).json({error:'Je automatische personeelskoppeling vereist opnieuw geverifieerde Discord-dienstrollen. Vernieuw je Discord-verificatie of vraag een manuele controle.'});
        discordId=id;
        email=Object.entries(accessList()).find(([,value])=>value?.discordId===id)?.[0]||'';
      }else{
        const mapped=discordPortalAccess(verified,accessList(),member,process.env.DISCORD_GUILD_ID);
        if(!mapped)return res.status(403).json({error:'Je Discord-account heeft nog geen goedgekeurde toegang. Open Gebruikersbeheer om toegang aan te vragen.'});
        ({email,entry,discordId}=mapped);
        // A historical cross-field mismatch cannot be blindly elevated.
        // Repair ONLY after independent, fresh Discord and personnel evidence.
        if(entry.role==='officierenkader' && entry.departmentRoles?.politie==='middenkader'){
          try{
            const snap=await getSnapshot();
            const corrected=reconcileLegacyPoliceOfficer(entry,discordId,member,
              snap.data,process.env.DISCORD_GUILD_ID);
            if(corrected)entry=corrected;
          }catch(err){
            console.error('Dienstrolcontrole niet beschikbaar:',err?.code||err?.message||'fout');
          }
        }
      }
    }else return res.status(403).json({error:'Gebruik de toegelaten Google- of Discord-aanmelding'});
    if (!entry || !Array.isArray(entry.departments) || !ALLOWED_ROLES.includes(entry.role)) return res.status(403).json({error:'Account is niet gemachtigd voor de koppeling'});
    // A departed employee cannot regain their former service access just
    // because CMS restores their historical Discord roles on guild rejoin.
    // The audited lifecycle decision takes precedence over the role cache.
    const departments=[];
    for(const dept of entry.departments.filter(d=>allDepts.includes(d))){
      const key=lifecycleKey(dept,discordId);
      if(key){
        const lifecycle=await cachedAuthDoc(PERSONNEL_LIFECYCLE_COLLECTION,key);
        if(lifecycle.exists&&['archived','pending'].includes(lifecycle.get('state')))continue;
      }
      departments.push(dept);
    }
    if (!departments.length) return res.status(403).json({error:'Geen toegelaten hulpdienst'});
    // Een rol geldt alleen voor de gekoppelde hulpdienst; geen algemene verhoging.
    const rawDepartmentRoles =
      entry.departmentRoles && typeof entry.departmentRoles === 'object' && !Array.isArray(entry.departmentRoles)
        ? entry.departmentRoles
        : {};
    const departmentRoles = Object.fromEntries(
      Object.entries(rawDepartmentRoles).filter(([dept, role]) =>
        departments.includes(dept) && ALLOWED_ROLES.includes(role)
      )
    );
    const actor={email,uid:verified.uid,role:String(entry.role),departments,
      discordId,departmentRoles};
    // Dedicated Burgerraad manual recovery: never promote global cadre or
    // bypass the fresh independent Discord membership check at each dossier.
    actor.manualCitizenCouncilApproved=Boolean(citizenCouncilApproved&&
      verified.uid==='discord:'+discordId&&departments.includes('burger')&&
      departmentRoles.burger==='basiskader');
    // Alleen een apart goedgekeurde, geauditeerde manuele Korpsleiding-machtiging
    // kan bij ontbrekende Discord-rolverificatie de beschermde dossiers openen.
    actor.manualCorpsApproved=Boolean(manualRoleRecovery?.dept==='politie'&&
      manualRoleRecovery?.role==='korpsleiding'&&
      actor.role==='korpsleiding'&&departmentRoles.politie==='korpsleiding'&&
      typeof manualRoleRecovery.approvedBy==='string'&&
      manualRoleRecovery.approvedBy!==actor.uid&&verified.uid==='discord:'+discordId);
    actor.manualFireRole=(manualRoleRecovery?.dept==='brandweer'&&
      verified.uid==='discord:'+discordId&&
      actor.departments.includes('brandweer')&&
      actor.departmentRoles.brandweer===manualRoleRecovery.role&&
      typeof manualRoleRecovery.approvedBy==='string'&&
      manualRoleRecovery.approvedBy!==actor.uid)
        ?({middenkader:'middle',officierenkader:'leadership',
          korpsleiding:'zone'}[manualRoleRecovery.role]||null):null;
    // Technical privilege is enabled only for the separately configured
    // Discord ID, an approved portal login and a valid signed server cookie.
    // An active bot can recheck the SAME logged-in guild member automatically,
    // avoiding repeated OAuth prompts for each management screen.
    let canSwitch=eligibleForTechnicalProfile(verified,actor,discordMember,process.env);
    const technicalIds=String(process.env.BPD_TECHNICAL_ADMIN_DISCORD_IDS||'')
     .split(',').map(s=>s.trim());
    if(verified.uid==='discord:'+discordId&&technicalIds.includes(discordId)&&
       String(process.env.BPD_PORTAL_PROFILE_SIGNING_KEY||'').length>=32){
     const guildProof=await verifyGuildAuthorizationRoles(discordId);
     if(guildProof.status==='ok'){
      canSwitch=eligibleForTechnicalProfile(verified,actor,{
       guildId:process.env.DISCORD_GUILD_ID,verifiedAt:Date.now(),
       roleIds:guildProof.roleIds
      },process.env);
     }else if(guildProof.status==='not_member')canSwitch=false;
     // A failing bot never extends an expired OAuth role proof.
    }
    actor.profileTechnicalAvailable=canSwitch;
    actor.discordPoliceRank=verifiedPoliceRank(discordMember,process.env.DISCORD_GUILD_ID);
    // Burgerraad lifecycle rights require the same fresh, guild-bound
    // membership evidence as citizen dossier writes. A saved portal title
    // or the user's callsign is never sufficient.
    actor.citizenCouncilVerified=Boolean(
      verifiedCitizenCouncil(actor,discordMember,process.env.DISCORD_GUILD_ID)||
      verifiedManualCitizenCouncil(actor,discordMember,process.env.DISCORD_GUILD_ID)
    );
    // Personnel rank decisions use the independently verified operational
    // Discord role. A member's existing role snapshot can outlive the short
    // privileged-role window while the portal login remains active. Refresh
    // ONLY the same signed Discord identity, directly from the guild bot;
    // never infer promotion rights from callsign, Board or portal role alone.
    const personnelRankAction=req.path==='/api/personnel/overview'||
      /^\/api\/personnel\/politie\/\d{15,22}\/rank-change$/.test(req.path)||
      req.path.startsWith('/api/police-promotions/')||
      req.path.startsWith('/api/personnel-lifecycle/')||
      req.path.startsWith('/api/service-applications/')||
      /^\/api\/training-specialty\/motard\/roster(?:\/\d{15,22}\/exit)?$/.test(req.path)||
      req.path.startsWith('/api/board/')||
      (req.path==='/api/dossier-grants/requests'||
       req.path.startsWith('/api/dossier-grants/requests/'));
    const policeScoped=departmentRoles.politie;
    // An approved Police service role is the scope. The independent guild
    // proof is refreshed even for a Board/technical dual appointment whose
    // global account label differs from the Police service role.
    // The final rank policy still rejects unverified and out-of-scope actors.
    // Read-only proposals and effective changes share ONE fresh role check.
    // The stored session's Discord proof can expire between opening the
    // personnel overview and clicking "suggest". Always revalidate the same
    // signed Discord identity when a Police cadre action is requested.
    // The 45-second guild-bot cache prevents a new Discord request per click.
    // A bot outage never manufactures a verified cadre role.
    const possiblePoliceCadre=['officierenkader','korpsleiding'].includes(policeScoped)||
      ['officierenkader','korpsleiding'].includes(actor.role);
    if(personnelRankAction&&verified.uid==='discord:'+discordId&&
      departments.includes('politie')&&possiblePoliceCadre){
      const guild=await verifyGuildAuthorizationRoles(discordId);
      actor.policeRankVerificationStatus=guild.status;
      if(guild.status==='ok'){
        actor.discordPoliceRank=verifiedPoliceRank({
          guildId:process.env.DISCORD_GUILD_ID,verifiedAt:Date.now(),
          roleIds:guild.roleIds
        },process.env.DISCORD_GUILD_ID);
      }else if(guild.status==='not_member'){
        actor.discordPoliceRank=null;
      }
      // On bot_unavailable, only an existing *unexpired* signed guild proof
      // may be used. An expired role never gains authority from the account.
    }
    // Scoped read-only proof, used ONLY for writing lower-rank Police observations.
    actor.discordPoliceMemberVerified=Boolean(verified.uid==='discord:'+discordId&&
      verifiedPoliceMembership(discordMember,process.env.DISCORD_GUILD_ID));
    // Identical verified officer proof as the shared personnel-list layout
    // editor (up to 24 hours), not the much shorter 15-minute dossier freshness
    // marker. Neither a callsign nor a saved role grants this permission.
    actor.discordRosterEditorVerified=Boolean(
      discordId&&verified.uid==='discord:'+discordId&&
      verifiedOfficerCadre(discordMember,process.env.DISCORD_GUILD_ID)
    );
    req.bpd=canSwitch&&technicalCookieIsValid(req.headers.cookie,verified.uid,discordId,
      process.env.BPD_PORTAL_PROFILE_SIGNING_KEY)?technicalActor(actor):actor;
    next();
  } catch(e) {
    if(e.message?.includes('BPD_ACCESS_JSON'))
      return res.status(503).json({error:'Rechtenconfiguratie ongeldig'});
    // Only log a short, recognized Firebase/backend error code, never
    // bearer tokens, IDs, e.message, or private Firestore contents.
    const rawCode=typeof e?.code==='string'?e.code:'';
    const diagnostic=firebaseDiagnostic(e);
    console.warn('Portaal-aanmeldcontrole:',diagnostic.code,diagnostic.category);
    const infra=diagnostic.category!=='unexpected_error'||
      diagnostic.code.startsWith('app/')||
      diagnostic.code==='auth/invalid-credential';
    return res.status(infra?503:401).json({error:
      diagnostic.category==='firestore_quota_exhausted'?
        'Firebase Firestore-gebruikslimiet bereikt. De server kan de toegang momenteel niet bevestigen. Controleer Firestore Usage en quota.':
      infra?'De server kan de aanmelding tijdelijk niet controleren. Probeer opnieuw.':
      'Ongeldige of verlopen aanmelding. Meld opnieuw aan met Discord of Google.'});
  }
}
async function queryLive(){

  if (process.env.BPD_TEST_FIXTURES === 'true') {
    if (process.env.FIREBASE_PROJECT_ID !== 'belgiepd-test') {
      throw new Error(
        'Fictieve testdata alleen toegestaan voor belgiepd-test'
      );
    }

    return createTestPersonnel();
  }
  if (!process.env.PERSONNEL_SPREADSHEET_ID || !process.env.ACTIVITY_SPREADSHEET_ID) throw new Error('Bronbestand-ID ontbreekt');
  const auth=new google.auth.GoogleAuth({scopes:['https://www.googleapis.com/auth/spreadsheets.readonly']});
  const sheets=google.sheets({version:'v4',auth});
  const [p,a]=await Promise.all([
    sheets.spreadsheets.values.batchGet({spreadsheetId:process.env.PERSONNEL_SPREADSHEET_ID,
      ranges:[...Object.values(docs),...Object.values(auxiliaryPersonnelRanges)],
      valueRenderOption:'FORMATTED_VALUE'}),
    sheets.spreadsheets.values.get({spreadsheetId:process.env.ACTIVITY_SPREADSHEET_ID,range:'ACTIVITEITSCHECK!A2:Z300',valueRenderOption:'FORMATTED_VALUE'})
  ]);
  const personnel={};
  Object.keys(docs).forEach((name,i)=>personnel[name]=p.data.valueRanges?.[i]?.values||[]);
  const activityRows=a.data.values||[];
  // The migration planner is read-only. It links BrandweerInfo names and
  // old-name aliases to genuine Discord IDs, and rejects ambiguous/duplicate
  // entries instead of attaching somebody else's dossier. The original Sheet
  // and existing Firestore audit/history are never rewritten.
  const brandweerInfo=p.data.valueRanges?.[Object.keys(docs).length]?.values||[];
  const plan=planPersonnelMigration(personnel,activityRows,null,{brandweerInfo});
  if(!plan.records.length)throw Error('Personeelsbron bevat geen geldige dossiers');
  if(plan.duplicates.length||plan.unmatched.length)
    console.warn('Personeelsynchronisatie vraagt broncontrole:',JSON.stringify({
      unmatched:plan.unmatched.length,duplicates:plan.duplicates.length,
      byReason:Object.fromEntries([...new Set(plan.unmatched.map(x=>x.reason))].sort().map(reason=>
        [reason,plan.unmatched.filter(x=>x.reason===reason).length])),
      byDepartment:Object.fromEntries(Object.entries(plan.statistics).map(([dept,x])=>
        [dept,{linked:x.records,unmatched:x.unmatched,duplicates:x.duplicates}]))
    }));
  // Only normalized, validated fields reach authenticated portal endpoints.
  // Never expose raw sourceCells, auxiliary aliases, or migration notes.
  return plan.records.map(row=>({...row.personnel,source:'google-sheets',
    sourceRow:row.sourceRow}));
}
async function queryPreferredPersonnelSource(){
  // Fictitious fixtures never migrate into production Firestore.
  if(process.env.BPD_TEST_FIXTURES==='true')
    return {rows:await queryLive(),primary:false};
  const db=getFirestore(),existing=await readPrimaryPersonnelSource(db,{
    verifyLegacy:queryLive
  });
  if(existing)return existing;
  // Only for the first, validated adoption. The retired Sheet is read-only
  // and is NEVER queried again after the complete Firestore manifest exists.
  const legacy=await queryLive();
  try{
    const adopted=await createPrimaryPersonnelSource(db,legacy);
    console.info('Firestore-personeelsbasis gecontroleerd en geactiveerd',
      'records='+adopted.count);
    return adopted;
  }catch(error){
    // Concurrent first requests may race to create the same atomic batch.
    // Re-read the winner before allowing any fallback to the old source.
    try{
      const winner=await readPrimaryPersonnelSource(db);
      if(winner)return winner;
    }catch{/* Incomplete or unavailable data must never be treated as primary. */}
    console.warn('Firestore-personeelsbasis nog niet geactiveerd:',
      typeof error?.code==='string'?error.code.slice(0,40):'broncontrole');
    // Keep serving the unchanged overlay-aware roster; no half migration.
    return {rows:legacy,primary:false};
  }
}
async function getSourceSnapshot(forceRefresh=false){
  // The committed Firestore historical baseline is immutable. A protected
  // mutation still re-reads CURRENT Firestore edits/lifecycle in getSnapshot;
  // forceRefresh must not re-download an unmaintained Google sheet.
  if(cache.data && Date.now()<cache.expires &&
     (!forceRefresh||cache.primary))
    return {data:cache.data,fetchedAt:cache.fetchedAt,
      source:cache.primary?'firestore-primary':'legacy-backup',stale:false};
  if(!cache.pending){
    cache.pending=queryPreferredPersonnelSource().then(result=>{
      cache.data=result.rows;
      cache.primary=result.primary===true;
      cache.fetchedAt=new Date().toISOString();
      cache.expires=Date.now()+cacheMs;
    }).finally(()=>{cache.pending=null});
  }
  try{
    await cache.pending;
    return {data:cache.data,fetchedAt:cache.fetchedAt,
      source:cache.primary?'firestore-primary':'legacy-backup',stale:false};
  }catch(err){
    console.warn('Personeelsbasis niet beschikbaar:',
      typeof err?.code==='string'?err.code.slice(0,40):'broncontrole');
    if(cache.data)return {data:cache.data,fetchedAt:cache.fetchedAt,
      source:cache.primary?'firestore-primary':'legacy-backup',stale:true};
    throw err;
  }
}
// Only read Firestore edits into shared personnel snapshots after the pilot is approved.
// Read-only Sheets remain intact for rollback and comparison.
async function getSnapshot(options={}){
 const opts={forceRefresh:options?.forceRefresh===true,
   includeArchived:options?.includeArchived===true};
 if(opts.forceRefresh)return buildSnapshot(opts);
 const key=opts.includeArchived?'archive':'active';
 const existing=snapshotInFlight.get(key);
 if(existing)return existing;
 const pending=buildSnapshot(opts).finally(()=>{
   if(snapshotInFlight.get(key)===pending)snapshotInFlight.delete(key);
 });
 snapshotInFlight.set(key,pending);
 return pending;
}
async function buildSnapshot({forceRefresh=false,includeArchived=false,focusReadOnly=false}={}){
  // FOCUS never initiates a legacy migration or serves a Sheets fallback.
  const primary=focusReadOnly?await readPrimaryPersonnelSource(getFirestore()):null;
  if(focusReadOnly&&!primary)throw Error('FOCUS: geen gevalideerde Firestore-personeelsbasis');
  const base=focusReadOnly?{data:primary.rows,fetchedAt:primary.fetchedAt,
    source:'firestore-primary',stale:false}:await getSourceSnapshot(forceRefresh);
  const on=personnelDataEnabled(process.env);
  const [created,edits,specialties,rosterConfigs,identityAliases,policeSeries,identityNames]=await Promise.all([
    on?getFirestore().collection(CREATED_PERSONNEL_COLLECTION).limit(500).get():null,
    process.env.BPD_PERSONNEL_OVERRIDES_ACTIVE==='true'
      ?getFirestore().collection(PERSONNEL_EDITS_COLLECTION).limit(400).get():null,
    specialtyReadEnabled(process.env)
      ?getFirestore().collection(PERSONNEL_SPECIALIZATIONS_COLLECTION).limit(600).get():null,
    specialtyReadEnabled(process.env)?loadRosterConfigs():null,
    getFirestore().collection(DC_TRANSFER_ALIASES).limit(201).get(),
    readPoliceSeriesAssignments(),
    getFirestore().collection(PERSONNEL_IDENTITY_NAMES).limit(1001).get()
  ]);
  if(created?.size===500||edits?.size===400||specialties?.size===600||
     identityAliases.size===201||identityNames.size===1001)
    throw Error('Te veel personeelsrecords; migratiecontrole nodig');
  const added=(created?.docs||[]).map(d=>asCreatedPersonnel(d.data())).filter(Boolean);
  // Never silently override or duplicate an original service+Discord ID.
  const canonicalBase=applyCompletedDcAliases(base.data,identityAliases.docs);
  const canonicalAdded=applyCompletedDcAliases(added,identityAliases.docs);
  const keys=new Set(canonicalBase.map(p=>p.dept+':'+p.personId));
  const extra=canonicalAdded.filter(p=>!keys.has(p.dept+':'+p.personId));
  const combined=canonicalBase.concat(extra);
  const edited=edits?mergePersonnelEdits(combined,edits.docs.map(d=>d.data())):combined;
  const personnel=overlayPoliceSeriesAssignments(edited,policeSeries);
  const named=projectCanonicalPersonnelNames(personnel,identityNames.docs);
  let visible=specialties?applySpecialtyOverlays(named,specialties.docs,rosterConfigs):named;
  // Reuse the already-authorized BelgiumPD members API to project fresh,
  // verified Discord specializations across the personnel roster. Display
  // only: no Firestore writes, role grants, cadre or dossier-right changes.
  // The same cached upstream snapshot also powers the organogram.
  let verifiedRosterApplied=false;
  if(specialties&&/^\d{15,22}$/.test(String(process.env.DISCORD_GUILD_ID||''))){
    try{
      const upstream=await getBelgiumPdDisplayRoles();
      if(upstream.status==='ok'){
        const depts=['politie','brandweer','ambulance','depannage'];
        const docs=await getFirestore().getAll(...depts.map(dept=>
          getFirestore().collection(SPECIALTY_ROLE_LINKS).doc(dept)));
        const linked=new Map(docs.map((doc,index)=>{
          const dept=depts[index];
          const extra=(rosterConfigs?.[dept]?.customSpecialties||[]).map(x=>x.label);
          const labels=new Set(allSpecialtyLabels(dept,extra));
          const catalog=new Set(ROLE_CATALOG.filter(x=>x.dept===dept||
            dept==='politie'&&x.dept==='dispatch'||
            dept==='ambulance'&&x.id==='1508506242299985980').map(x=>x.id));
          const saved=Array.isArray(doc.get('links'))?doc.get('links'):[];
          const links=defaultSpecialtyRoleLinks(dept,saved,
            doc.get('presetVersion')===POLICE_PATCH_PRESET_VERSION)
            .filter(x=>x&&catalog.has(x.roleId)&&labels.has(x.label)&&
              SPECIALTY_STATES.includes(x.value));
          return [dept,links];
        }));
        // RAGO has a separate, long-standing verified-role projection that
        // must continue to work even if its editable patch link was removed.
        const at=Date.now(),ragoProof=visible.filter(p=>p.dept==='politie'&&
          /^\d{15,22}$/.test(String(p.personId||''))&&
          upstream.entries.has(p.personId)).map(p=>({
            id:p.personId,data:()=>({guildId:process.env.DISCORD_GUILD_ID,
              verifiedAt:at,roleIds:upstream.entries.get(p.personId)})
          }));
        visible=overlayVerifiedRagoRoster(visible,ragoProof,process.env.DISCORD_GUILD_ID,at);
        visible=overlayVerifiedRosterSpecialties(visible,upstream,linked);
        verifiedRosterApplied=true;
      }
    }catch(err){
      console.warn('Discord-personeelsweergave niet beschikbaar:',
        err?.code||'verificatie');
    }
  }
  // When the dedicated API is unavailable, retain the previous safe OAuth
  // RAGO fallback. Never let an older OAuth snapshot override fresher API roles.
  if(process.env.DISCORD_GUILD_ID){
    if(!verifiedRosterApplied){
      try{
        const roleDocs=await getFirestore().collection('bpd_discord_auth')
          .where('roleIds','array-contains-any',RAGO_DISPLAY_ROLE_IDS)
          .limit(500).get();
        if(roleDocs.size<500)
          visible=overlayVerifiedRagoRoster(visible,roleDocs.docs,process.env.DISCORD_GUILD_ID);
        else console.warn('RAGO-specialisaties: limiet bereikt, toon geregistreerde basisstatus');
      }catch(err){
        console.warn('RAGO-status niet recent verifieerbaar:',err?.code||'databasecontrole');
      }
    }
  }
  // Firestore lifecycle is authoritative for ACTIVE roster visibility even
  // when a departed member remains in the old Google spreadsheet.
  // Protected archive routes explicitly request includeArchived=true.
  const lifecycleDocs=await getPersonnelLifecycleDocs();
  visible=overlayPersonnelLifecycle(visible,lifecycleDocs,{includeArchived});
  // Display CHECKING on the roster only when the matching approved leave
  // really ended. It remains a review overlay, not a persisted personnel
  // status, and active extensions take precedence. Fail closed on outages.
  if(process.env.BPD_ENABLE_LEAVE_RETURN_CHECKS==='true'&&!includeArchived){
    try{
      const [open,approved]=await Promise.all([
        getFirestore().collection('bpd_leave_return_checks')
          .where('status','==','CHECKING').limit(501).get(),
        getFirestore().collection('bpd_leave_requests')
          .where('status','==','approved').limit(1501).get()
      ]);
      if(open.size<=500&&approved.size<=1500){
        const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Brussels',
          year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
        visible=projectLeaveReturnChecking(visible,
          open.docs.map(d=>d.data()),approved.docs.map(d=>d.data()),today);
      }else if(focusReadOnly)throw Error('FOCUS: verlofcontrole onvolledig');
    }catch(e){
      if(focusReadOnly)throw Error('FOCUS: verlofcontrole niet beschikbaar');
      console.warn('CHECKING-roosterweergave niet beschikbaar:',e?.code||'gegevenscontrole')
    }
  }
  if(focusReadOnly&&(!on||process.env.BPD_PERSONNEL_OVERRIDES_ACTIVE!=='true'||
    !specialties||!verifiedRosterApplied))
    throw Error('FOCUS: volledige personeels- en specialisatiebron niet beschikbaar');
  return {...base,data:visible};
}
app.get('/api/client-config',(_req,res)=>{
  const {FIREBASE_PROJECT_ID,FIREBASE_API_KEY,FIREBASE_AUTH_DOMAIN}=process.env;
  res.json({enabled:Boolean(FIREBASE_PROJECT_ID&&FIREBASE_API_KEY&&FIREBASE_AUTH_DOMAIN),discordPortalLoginReady:process.env.BPD_ENABLE_DISCORD_PORTAL_LOGIN==='true'&&discordConfig(process.env).ready,firebaseConfig:{projectId:FIREBASE_PROJECT_ID||'',apiKey:FIREBASE_API_KEY||'',authDomain:FIREBASE_AUTH_DOMAIN||''}});
});
app.get('/api/data',requireUser,async(req,res)=>{
  if(req.bpd.role==='basiskader')return res.status(403).json({error:'Basiskader heeft geen toegang tot het personeelsbeheer'});
  try{
    const snap=await getSnapshot();
    res.json({mode:'live-readonly',role:req.bpd.role,departments:req.bpd.departments,
      fetchedAt:snap.fetchedAt,stale:snap.stale,
      employees:snap.data.filter(p=>req.bpd.departments.includes(p.dept))});
  }catch(_err){res.status(503).json({error:'De personeelsbron is momenteel niet beschikbaar. Controleer de Firestore-basis.'});}
});
// Dossierlinks zijn gevoeliger dan gewone personeelsgegevens.
// Nooit meesturen met /api/data. Alleen rollen met expliciet beheerrecht mogen de link opvragen.
const dossierCache={expires:0,index:null,pending:null};
async function policeDossierIndex(){
  if(dossierCache.index && Date.now()<dossierCache.expires) return dossierCache.index;
  if(!dossierCache.pending) {
    dossierCache.pending=(async()=>{
      const auth=new google.auth.GoogleAuth({scopes:['https://www.googleapis.com/auth/spreadsheets.readonly']});
      const sheets=google.sheets({version:'v4',auth});
      const resp=await sheets.spreadsheets.get({
        spreadsheetId:process.env.PERSONNEL_SPREADSHEET_ID,
        ranges:['PolitieInfo!P1:P658'],includeGridData:true,
        fields:'sheets(data(rowData(values(formattedValue,hyperlink))))'
      });
      const index=dossierLinksFromGrid(resp.data);
      dossierCache.index=index;
      dossierCache.expires=Date.now()+cacheMs;
      return index;
    })().finally(()=>{dossierCache.pending=null});
  }
  return dossierCache.pending;
}
app.get('/api/dossiers/:dept/:discordId',requireUser,async(req,res)=>{
  const {dept,discordId}=req.params;
  // Alleen expliciet geautoriseerde hogere rollen én dezelfde hulpdienst;
  // legacy Google Sheets heeft geen tabblad-specifieke toegangscontrole.
  if(!mayOpenLegacyDossierLink(req.bpd,dept))
    return res.status(403).json({error:'Geen bevoegdheid voor deze Google-dossierlink'});
  if(!/^\d{15,22}$/.test(discordId)) return res.status(400).json({error:'Ongeldige Discord ID'});
  if(dept!=='politie') return res.json({status:'niet_ingesteld'});
  try {
    const snap=await getSnapshot();
    const subject=snap.data.filter(p=>p.dept===dept&&p.personId===discordId);
    if(subject.length!==1)
      return res.status(404).json({error:'Geen eenduidig personeelslid gevonden'});
    const verifiedTechnical=req.bpd.portalTechnicalMode===true&&
      req.bpd.profileTechnicalAvailable===true&&
      req.bpd.uid==='discord:'+req.bpd.discordId;
    // Even a legacy Google dossier link is sensitive. Never bypass the 9xx
    // role check through this older route, whether by direct URL or via UI.
    if(isPolice9xx(subject[0].call)&&!verifiedTechnical){
      const member=await cachedAuthDoc('bpd_discord_auth',discordId);
      const subjectRole=member.exists?verifiedOfficerCadre(member.data(),
        process.env.DISCORD_GUILD_ID,Date.now(),15*60*1000):null;
      const selfCorps=member.exists&&verifiedCorpsSelfDossier(req.bpd,
        discordId,member.data(),process.env.DISCORD_GUILD_ID);
      const genuineChief=req.bpd.uid==='discord:'+req.bpd.discordId&&
        req.bpd.role==='korpsleiding'&&req.bpd.departmentRoles?.politie==='korpsleiding'&&
        req.bpd.discordPoliceRank==='korpsleiding';
      if(subjectRole!=='Officierenkader'&&!genuineChief&&!selfCorps)
        return res.status(403).json({error:'Dit dossier is afgeschermd'});
    }else if(isCorpsLeadershipPersonnel(subject[0])&&!verifiedTechnical){
      if(req.bpd.uid!=='discord:'+req.bpd.discordId||
        req.bpd.role!=='korpsleiding'||req.bpd.discordPoliceRank!=='korpsleiding')
        return res.status(403).json({error:'Dit dossier is afgeschermd'});
    }
    const index=await policeDossierIndex();
    if(index.ambiguous.has(discordId)) return res.json({status:'controle_nodig'});
    const link=index.links.get(discordId);
    return res.json(link?{status:'gekoppeld',url:link}:{status:'niet_gekoppeld'});
  }catch(err){
    console.error('Dossierlink raadplegen mislukt:',err?.code||err?.message||'fout');
    return res.status(503).json({error:'Dossierlink momenteel niet beschikbaar'});
  }
});
// Sensitive dossier scopes are determined ONLY on the server after standard
// portal approval. Never grant them from client-supplied rank or radio name.
const requireDossierUser=(req,res,next)=>requireUser(req,res,async()=>{
  try{
    const id=req.bpd?.discordId;
    const valid=/^\d{15,22}$/.test(String(id||''));
    const db=getFirestore();
    const [snapshot,member,appointment,grants,tester,toNavigationGrant]=await Promise.all([
      getSnapshot(),
      valid?db.collection('bpd_discord_auth').doc(id).get():Promise.resolve(null),
      valid?db.collection('bpd_board_appointments').doc(id).get():Promise.resolve(null),
      valid?Promise.all(DOSSIER_DEPTS.map(d=>db.collection(DOSSIER_GRANT_COLLECTION)
        .doc(dossierGrantKey(d,id)).get())):Promise.resolve([]),
      valid&&process.env.FIREBASE_PROJECT_ID==='belgiepd-test'
        ?db.collection('bpd_dossier_testers').doc(id).get():Promise.resolve(null),
      valid&&req.bpd?.uid==='discord:'+id&&
        req.path==='/api/dashboard/admin-visibility'
        ?cachedAuthDoc('bpd_to_access',id):Promise.resolve(null)
    ]);
    // Restrict exceptional cross-service dossier WRITES if the official roster is stale.
    req.bpd.dossierSourceFresh=snapshot.stale!==true;
    const roster=snapshot.stale?[]:snapshot.data;
    // Navigation hint only; the API rechecks identity, rank and target on submission.
    req.bpd.basicObservationCanSubmit=Boolean(basicObservationTargets(req.bpd,roster).author);
    // Inform only the holder of a verified login that a personal Police
    // dossier entry exists; no inferred Police authority is granted.
    const ownPolice=basicObservationAccessChecks(req.bpd,roster);
    req.bpd.basicObservationPoliceRecord=ownPolice.discordIdentityVerified===true&&
      ownPolice.policeRosterMatch===true&&ownPolice.policeCadreRecognized===true;
    // This verifies a basic Ambulance employee's own OFFICIAL roster
    // mapping for dashboard presentation only. It must never unlock
    // protected service dossiers, report endpoints or grants.
    req.bpd.ambulancePersonnelVerified=Boolean(valid&&
      req.bpd.uid==='discord:'+id&&req.bpd.departments?.includes('ambulance')&&
      roster.filter(p=>p.dept==='ambulance'&&p.personId===id).length===1);
    // Server-only, freshly checked ZONE leadership, scoped exclusively to fire.
    req.bpd.fireZoneChief=verifiedFireZoneChief(req.bpd,roster,
      member?.exists?member.data():null,process.env.DISCORD_GUILD_ID)||
      (req.bpd.manualFireRole==='zone');
    req.bpd.fireAccessLevel=fireActorClass(req.bpd,
      verifiedFireRoles(member?.data(),process.env.DISCORD_GUILD_ID));
    // This is evidence of an actual medical/AWV Discord leadership role.
    // Police officer status or a generic portal cadre never grants access.
    req.bpd.reportServiceRoles=verifiedServiceReportRoles(req.bpd,
      member?.exists?member.data():null,process.env.DISCORD_GUILD_ID);
    // Report access is based on independent guild verification and a unique
    // ambulance staff record; a portal rank is not sufficient by itself.
    req.bpd.ambulanceReportVerified=mayReadFortnightReport(req.bpd,'ambulance',roster);
    const original=deriveServiceDossierDepartments(req.bpd,
      roster,member?.exists?member.data():null,
      appointment?.exists?appointment.data():null,process.env.DISCORD_GUILD_ID);
    const native=deriveServiceDossierDepartments(req.bpd,
      roster,member?.exists?member.data():null,
      null,process.env.DISCORD_GUILD_ID,Date.now(),false);
    // Set independently verified Board status BEFORE scope derivation.
    // Otherwise a verified dual-office holder would incorrectly retain
    // read-only Board status for the full dossier scope.
    req.bpd.boardPersonnelAdmin=Boolean(valid&&req.bpd.uid==='discord:'+id&&(
      verifyBoardDiscordRole(member?.exists?member.data():null,process.env.DISCORD_GUILD_ID)||
      activeBoardAppointment(appointment?.exists?appointment.data():null)
    ));
    const scope=applyDossierGrants(req.bpd,original,
      grants.filter(d=>d.exists).map(d=>d.data()),tester?.exists?tester.data():null);
    // Both Board and operational Korpsleiding are independently server-verifiable.
    // This exception affects protected dossier work only, not portal or Discord roles.
    req.bpd.boardCorpsDossierAdmin=verifiedBoardCorpsDossierAdmin(req.bpd);
    req.bpd.dossierNativeDepartments=req.bpd.boardCorpsDossierAdmin?
      [...BOARD_CORPS_DOSSIER_DEPTS]:native;
    req.bpd.dossierAllowedDepartments=scope.departments;
    req.bpd.dossierManageDepartments=scope.manageDepartments;
    req.bpd.dossierFullDepartments=scope.fullDepartments;
    req.bpd.dossierTester=scope.tester;
    // Sidebar-only scope, based on the same fully verified actor as the API.
    // A revoked TO document overrides legacy allowlist entries.
    if(req.path==='/api/dashboard/admin-visibility'){
      if(toNavigationGrant?.exists){
        const grant=toNavigationGrant.data();
        req.bpd.toAccessLevel=grant?.status==='active'&&
          ['read','operate'].includes(grant?.level)?grant.level:'revoked';
      }
      req.bpd.portalNavigation=portalNavigationCapabilities(req.bpd,roster);
    }
    // Read only after dossier scopes are resolved; a foreign service-leader
    // role must never promote the holder's Police Basiskader permissions.
    req.bpd.basicObservationCanReview=mayReadBasicInbox(req.bpd);
    // A fresh, guild-bound role snapshot for each fire subject. A missing role
    // snapshot can never be treated as ordinary Brandweer membership.
    req.bpd.fireSubjectRoleSets=new Map();
    const fireEndpoint=scope.departments.includes('brandweer')&&
      (req.path==='/api/dossiercentrum/overview'||
       req.path.startsWith('/api/fire-dossiers')||
       req.params?.dept==='brandweer'||req.query?.dept==='brandweer'||
       req.body?.dept==='brandweer');
    if(fireEndpoint&&!snapshot.stale){
      const fireIds=[...new Set(roster.filter(p=>p.dept==='brandweer'&&
        /^[0-9]{15,22}$/.test(String(p.personId||''))).map(p=>p.personId))];
      for(let i=0;i<fireIds.length;i+=30){
        const group=fireIds.slice(i,i+30);
        const [roles,accounts]=await Promise.all([
          Promise.all(group.map(fireId=>cachedAuthDoc('bpd_discord_auth',fireId))),
          Promise.all(group.map(fireId=>cachedAuthDoc(USER_COLLECTION,fireId)))
        ]);
        group.forEach((fireId,index)=>{
          const proven=verifiedFireRoles(roles[index].data(),process.env.DISCORD_GUILD_ID);
          const account=accounts[index].exists?
            approvedManagedEntry(accounts[index].data(),fireId):null;
          // An approved higher staff classification also protects the target
          // when their Discord grade failed to synchronize.
          const grade=account?.departmentRoles?.brandweer;
          if(proven&&['middenkader','officierenkader','korpsleiding'].includes(grade))
            proven.add(grade==='middenkader'?FIRE_ROLES.middle:FIRE_ROLES.leadership);
          req.bpd.fireSubjectRoleSets.set(fireId,proven);
        });
      }
    }
    // Best-effort display-only service function for authorised roster pages.
    // Uses cached auth snapshots; never grants dossier or manager permissions.
    req.bpd.depannageSubjectFunctions=Object.create(null);
    const depannageRosterEndpoint=scope.departments.includes('depannage')&&
      !snapshot.stale&&(req.path==='/api/dossiercentrum/overview'||
        req.path==='/api/personnel/overview');
    if(depannageRosterEndpoint){
      const ids=[...new Set(roster.filter(p=>p.dept==='depannage'&&
        /^\d{15,22}$/.test(String(p.personId||''))).map(p=>p.personId))];
      for(let i=0;i<ids.length;i+=25){
        const chunk=ids.slice(i,i+25);
        const members=await Promise.all(chunk.map(subjectId=>
          cachedAuthDoc('bpd_discord_auth',subjectId)));
        for(let j=0;j<chunk.length;j++){
          const label=members[j]?.exists?
            verifiedDepannageDisplayFunction(members[j].data(),
              process.env.DISCORD_GUILD_ID):null;
          if(label)req.bpd.depannageSubjectFunctions[chunk[j]]=label;
        }
      }
    }
    // Trust a 9xx subject's verified Discord role, never the shared callsign
    // or a possibly historical Sheets rank. Missing/stale guild evidence
    // means protected dossier, while the visible staff roster remains intact.
    req.bpd.verifiedPoliceSubjectRoles=Object.create(null);
    if(scope.departments.includes('politie')&&!snapshot.stale){
      const ids=[...new Set(roster.filter(p=>p.dept==='politie'&&
        isPolice9xx(p.call)&&/^\d{15,22}$/.test(String(p.personId||'')))
        .map(p=>p.personId))];
      for(let i=0;i<ids.length;i+=25){
        const group=ids.slice(i,i+25);
        const found=await Promise.all(group.map(subjectId=>
          cachedAuthDoc('bpd_discord_auth',subjectId)));
        for(let j=0;j<group.length;j++){
          const subjectId=group[j];
          const freshRole=found[j]?.exists?
            verifiedOfficerCadre(found[j].data(),process.env.DISCORD_GUILD_ID,
              Date.now(),15*60*1000):null;
          // Never relax the 15-minute check for someone else's 9xx dossier.
          // Only a verified Corps leader's OWN 9xx subject may reuse the
          // independently validated eight-hour workday role proof.
          const ownCorps=found[j]?.exists&&verifiedCorpsSelfDossier(req.bpd,
            subjectId,found[j].data(),process.env.DISCORD_GUILD_ID);
          const label=freshRole||(ownCorps?'Korpsleiding':null);
          if(label)req.bpd.verifiedPoliceSubjectRoles[subjectId]=label;
        }
      }
    }
    // Brandweer heeft zijn eigen, beperkt gegevensmodel. Andere oude dossier-
    // endpoints mogen vertrouwelijke leidinggevende registraties nooit vrijgeven
    // aan Brandweer Middenkader of Brandweerleiding.
    const restrictedFire=scope.departments.includes('brandweer')&&
      req.bpd.boardPersonnelAdmin!==true&&req.bpd.fireZoneChief!==true&&
      req.bpd.fireAccessLevel!=='leadership'&&
      req.bpd.portalTechnicalMode!==true;
    if(restrictedFire&&new RegExp('^/api/(personnel|staff-dossiers|registrations|management|specializations|function-changes)(/|$)').test(req.path)){
      const dept=req.params?.dept||req.query?.dept||req.body?.dept;
      if(!dept||dept==='brandweer')
        return res.status(403).json({error:'Gebruik het afgeschermde Brandweerdossier in het Dossiercentrum'});
    }
    // Beveilig elk rechtstreeks geopend individueel dossier, ook met een
    // bekend Discord-ID. Een verborgen rij in de browser is geen toegangscontrole.
    const subjectPath=requiresExistingPersonnelSubject(req.path);
    const subjectDept=req.params?.dept||req.query?.dept||req.body?.dept;
    const subjectId=req.params?.discordId||req.query?.discordId||req.body?.discordId;
    if(subjectPath&&subjectDept&&/^\d{15,22}$/.test(String(subjectId||''))){
      if(snapshot.stale)
        return res.status(503).json({error:'De personeelsbron moet actueel zijn om een beschermd dossier te openen'});
      const target=snapshot.data.filter(p=>p.dept===subjectDept&&p.personId===subjectId);
      if(target.length!==1)
        return res.status(404).json({error:'Geen eenduidige personeelsfiche gevonden'});
      if(!canReadPersonnelSubject(req.bpd,target[0]))
        return res.status(403).json({error:'Dit personeelsdossier is afgeschermd voor jouw kaderrol'});
    }
    next();
  }catch(e){
    console.error('Dossierrechten konden niet geverifieerd worden:',e?.code||e?.message||'onbekend');
    res.status(503).json({error:'De dossierrechten kunnen momenteel niet gecontroleerd worden'});
  }
});
installRegistrationRoutes(app,{requireUser:requireDossierUser,getSnapshot});
installSanctionOverviewRoutes(app,{requireUser:requireDossierUser,getSnapshot});
installBasicObservationRoutes(app,{requireUser:requireDossierUser,getSnapshot});
const weekreportArchiver=installManagementRoutes(app,{requireUser:requireDossierUser,requireMemberUser:requireUser,getSnapshot});
installPolicePromotionRoutes(app,{requireUser:requireDossierUser,getSnapshot,onPersonnelChanged:()=>{cache.expires=0;dossierCache.expires=0;invalidatePersonnelLifecycle();}});
installCallsignRoutes(app,{requireUser,getSnapshot,onPersonnelChanged:()=>{cache.expires=0;dossierCache.expires=0;}});
installCallsignBotRoutes(app);
installTemporaryCallIntakeRoutes(app,{getSnapshot});
installActivityTelemetryRoutes(app);
installCallsignSelfServiceRoutes(app,{getSnapshot,onPersonnelChanged:()=>{cache.expires=0;dossierCache.expires=0;}});
installMemberDashboardRoutes(app,{getSnapshot,accessList,requireUser});
installRosterColumnRoutes(app,{requireUser});
installPersonnelGroupSettingsRoutes(app,{requireUser,requireDossierUser,getSnapshot});
installTrainingRequestRoutes(app,{getSnapshot,accessList});
installTrainingPathwayRoutes(app,{requireUser:requireDossierUser,getSnapshot});
installTrainingPlanningRoutes(app,{requireUser:requireDossierUser,getSnapshot});
installCheckrideRoutes(app,{requireUser,getSnapshot});
installCheckrideDossierRoutes(app,{requireUser:requireDossierUser,getSnapshot});
installDocumentCenterRoutes(app,{requireUser:requireDossierUser,getSnapshot});
installDcIdTransferRoutes(app,{requireUser:requireDossierUser,getSnapshot,
  onCompleted:id=>{
    authDocCache.delete(DC_TRANSFER_ALIASES+':'+id);
    authDocCache.delete(USER_COLLECTION+':'+id);
  }});
installLeaveRoutes(app,{requireUser,requireDossierUser,getSnapshot,accessList});
installUserRoutes(app,{requireUser,accessList,getSnapshot});
installTechnicalCenterRoutes(app,{requireUser});
installTechnicalIntegrationStatusRoutes(app,{requireUser});
installFocusRosterRoutes(app,{getSnapshot:()=>buildSnapshot({focusReadOnly:true})});
installOwnDutyTimesRoutes(app,{requireUser});
installScopedDutyTimesRoutes(app,{requireUser:requireDossierUser,getSnapshot});
installScopedPlayerActivityRoutes(app,{requireUser:requireDossierUser,getSnapshot});
installCandidatePrecheckRoutes(app);
installServiceApplicationRoutes(app,{
 requireReviewer:requireDossierUser,requireManager:requireUser,getSnapshot
});
installActivityRecoveryRoutes(app,{requireUser:requireDossierUser,getSnapshot});
installActivityPingReviewRoutes(app,{requireUser:requireDossierUser,getSnapshot});
installVisualDesignRoutes(app,{requireUser});
installVisualDesignPageRoutes(app,{requireUser});
installPortalLabelRoutes(app,{requireUser:requireDossierUser});
installTechnicalTestCleanupRoutes(app,{requireUser,getSnapshot});
installTechnicalSimulatorRoutes(app,{requireUser});
installRoleArtworkRoutes(app,{requireUser,getSnapshot});
installUniformManagementRoutes(app,{requireUser});
installUniformAssignmentRoutes(app,{requireUser});
installVisualLayerRoutes(app,{requireUser});
installUniformLibraryRoutes(app,{requireUser});
installUniformGradeRoutes(app,{requireUser});
installUniformCompositionRoutes(app,{requireUser});
installManualRoleRoutes(app,{requireUser,getSnapshot});
// Dashboard visibility uses server-confirmed operational or board authorisation.
app.get('/api/dashboard/admin-visibility',requireDossierUser,(req,res)=>{
  res.set('Cache-Control','no-store');
  res.json({developerReadOnly:req.bpd.portalDeveloperReadOnly===true,
    visible:canSeeDashboardManagement(req.bpd),
    technicalCenterVisible:mayOpenTechnicalCenter(req.bpd),
    showAdvancedDashboard:canSeeAdvancedDashboard(req.bpd),
    navigationCapabilities:req.bpd.portalNavigation||{},
    dashboardProfile:isFireZoneDashboard(req.bpd)?'brandweer-zone':
      ambulanceDashboardTier(req.bpd)?'ambulance-azls':null,
    zoneVerified:req.bpd.fireZoneChief===true,
    ambulanceTier:ambulanceDashboardTier(req.bpd),
    ambulanceReportVerified:req.bpd.ambulanceReportVerified===true,
    ambulanceCanOpenDossier:req.bpd.dossierAllowedDepartments?.includes('ambulance')===true,
    ambulanceCanManagePersonnel:req.bpd.ambulanceReportVerified===true&&
      ['officierenkader','korpsleiding'].includes(ambulanceDashboardTier(req.bpd))&&
      req.bpd.dossierNativeDepartments?.includes('ambulance')===true&&
      req.bpd.dossierAllowedDepartments?.includes('ambulance')===true,
    allowedDepartments:req.bpd.dossierAllowedDepartments||[],
    basicObservationCanSubmit:req.bpd.basicObservationCanSubmit===true,
    basicObservationCanReview:req.bpd.basicObservationCanReview===true,
    basicObservationPoliceRecord:req.bpd.basicObservationPoliceRecord===true});
});
installDossierGrantRoutes(app,{requireUser:requireDossierUser,accessList});
installBoardAppointmentRoutes(app,{requireUser});
// Read-only, rate-bounded Discord bot health for independently verified Board.
// No user-list identities or secrets leave the service.
installDiscordDiagnosticRoutes(app,{requireUser});
installDiscordPersonalProfileRoutes(app,{getSnapshot});
// More-specific activity endpoints MUST precede /api/personnel/:dept/:discordId.
// That broad POST edit route otherwise intercepts retrospective audit submissions.
installPersonnelActivityRoutes(app,{requireUser,getSnapshot});
// Isolated legacy activity read: no automated pings or personnel changes.
installActivityCenterRoutes(app,{requireUser:requireDossierUser,getSnapshot});
installCadreActivityRoutes(app,{requireUser:requireDossierUser,getSnapshot});
installActivityReturnRoutes(app,{requireUser:requireDossierUser,getSnapshot});
installPersonnelEditorRoutes(app,{requireUser,requireDossierUser,getSnapshot});
installPersonnelReturnReviewRoutes(app,{requireUser:requireDossierUser,getSnapshot});
installPersonnelLifecycleRoutes(app,{requireUser:requireDossierUser,
  getSnapshot,invalidateLifecycle:invalidatePersonnelLifecycle,
  invalidateUserAccess:id=>{
    authDocCache.delete(USER_COLLECTION+':'+id);
    authDocCache.delete('bpd_discord_auth:'+id);
  }});
installSpecializationRoutes(app,{requireUser:requireDossierUser,getSnapshot});
installSpecialtyRestrictionRoutes(app,{requireUser:requireDossierUser,getSnapshot});
installSivTrainingRestrictionRoutes(app,{requireUser:requireDossierUser,getSnapshot});
installSpecialtyRoleLinkRoutes(app,{requireUser:requireDossierUser,getSnapshot});
installFunctionChangeRoutes(app,{requireUser:requireDossierUser,getSnapshot});
installReceivedRegistrationRoutes(app,{requireUser:requireDossierUser,getSnapshot});
installStaffDossierRoutes(app,{requireUser:requireDossierUser,getSnapshot});
installDossierRetirementRoutes(app,{requireUser:requireDossierUser,getSnapshot});
installDossierCenterRoutes(app,{requireUser:requireDossierUser,getSnapshot});
installOrganogramPlacementRoutes(app,{requireUser,getSnapshot});
installPersonnelDecorationRoutes(app,{requireUser:requireDossierUser,getSnapshot});
installFireDossierRoutes(app,{requireUser:requireDossierUser,getSnapshot});
installCitizenDossierRoutes(app,{requireUser,getSnapshot});
// TO duty board uses MAIN Firestore data and the existing authenticated actor.
const getVerifiedTemporaryTORequest=async discordId=>{
  if(!/^\d{15,22}$/.test(discordId))return null;
  const snapshot=await getFirestore().collection('bpd_callsign_requests').doc(discordId).get();
  return snapshot.exists?{...snapshot.data(),discordId}:null;
};
// TO-specific Firebase grants, retrieved only AFTER normal portal login.
// Revoked records override the limited legacy ENV TO allowlist.
const requireTOUser=(req,res,next)=>requireUser(req,res,async()=>{
  try{
    const id=req.bpd?.discordId;
    if(req.bpd?.uid==='discord:'+id&&/^\d{15,22}$/.test(String(id))){
      const snap=await cachedAuthDoc('bpd_to_access',id);
      if(snap.exists){
        const grant=snap.data();
        req.bpd.toAccessLevel=grant?.status==='active'&&['read','operate'].includes(grant?.level)?grant.level:'revoked';
      }
    }
    next();
  }catch(error){console.error('TO-machtigingen tijdelijk niet beschikbaar');
    res.status(503).json({error:'TO-toegangscontrole tijdelijk niet beschikbaar'});}
});
const toBoardStore=createFirestoreTOStore();
installTOBoardRoutes(app,{requireUser:requireTOUser,store:toBoardStore,getSnapshot,getTemporaryRequest:getVerifiedTemporaryTORequest});
installTORadioRoutes(app,{requireUser:requireTOUser,store:toBoardStore});
app.get('/api/health',(_req,res)=>res.json({
  status:'ok',integration:cache.fetchedAt?'cache-present':'not-yet-loaded',
  deployment:publicDeploymentInfo()
}));
app.use('/api',(_req,res)=>res.status(404).json({error:'Niet gevonden'}));
// Non-sensitive read-only health probe: one impossible document ID,
// performed at startup so missing Firestore configuration is diagnosable
// even before a member attempts login. No new user data is ever written.
async function probeDiscordFirestore(){
  try{
    if(!getApps().length)
      initializeApp({credential:applicationDefault(),projectId:process.env.FIREBASE_PROJECT_ID});
    const check=getFirestore().collection('bpd_discord_auth').doc('000000000000000000').get();
    const timeout=new Promise((_,reject)=>setTimeout(()=>
      reject(Object.assign(new Error('Firestore health timeout'),{code:4})),12000));
    await Promise.race([check,timeout]);
    console.info('Discord Firebase-databasecontrole: verbonden');
  }catch(error){
    const diagnostic=firebaseDiagnostic(error);
    console.warn('Discord Firebase-databasecontrole:',diagnostic.code,diagnostic.category);
  }
}
app.listen(Number(process.env.PORT)||8080,()=>{
  console.log('BelgiumPD op poort '+(process.env.PORT||8080));
  // Public project identifier (not a credential): verify Storage belongs to MAIN.
  console.info('BelgiumPD Firebase-project-ID:',String(process.env.FIREBASE_PROJECT_ID||'niet ingesteld'));

  // Startup diagnosis contains only booleans, NEVER the Discord IDs or bot token.
  const guildConfigured=/^\d{15,22}$/.test(String(process.env.DISCORD_GUILD_ID||''));
  const botConfigured=Boolean(discordBotToken(process.env));
  console.info('Discord-botconfiguratie:',
   guildConfigured?'server-ID geldig':'server-ID ontbreekt of ongeldig',
   botConfigured?'bot-token ingesteld':'bot-token ontbreekt of ongeldig');
  // Independent read-only check: never log member IDs, names, roles or tokens.
  void probeBelgiumPdDiscordUsers().then(result=>{
   console.info('BelgiumPD Discord-leden-API:',result.status,
    result.status==='ok'?
     'leden='+result.memberCount+' roltoewijzingen='+result.roleCount:
    result.status==='unexpected_schema'?JSON.stringify(result.shape):'');
  }).catch(()=>console.warn('BelgiumPD Discord-leden-API: connection_failed'));
  void probeDiscordFirestore();
  // Opt-in only. Missing configuration keeps automatic activity alerts OFF.
  scheduleAutomaticActivityPings({getSnapshot});
  scheduleLeaveReturnChecks({getSnapshot});
  scheduleSivTrainingRestrictions();
  // Independent, reversible 30-day retention for submitted Police observations.
  scheduleBasicObservationAutoArchive();
  weekreportArchiver.scheduleAutomaticWeekReportArchives();
});

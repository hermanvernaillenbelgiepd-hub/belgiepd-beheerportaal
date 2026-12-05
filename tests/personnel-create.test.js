import test from 'node:test';
import assert from 'node:assert/strict';
import {testCreateEnabled,personnelDataEnabled,personnelCreationEnabled,
  STANDARD_ENTRY_RANK,ENTRY_POLICE_RANKS,allowedPoliceEntryRanks,canAuthorisePoliceEntryRank,exceptionalPoliceRank,canAuthoriseExceptionalPoliceRank,
  nextPoliceRank,validatePolicePromotion,
  canCreatePersonnel,validateNewPersonnel,
  asCreatedPersonnel,uniqueNewPerson,visiblePendingPersonnel} from '../src/personnel-create.js';

const person={dept:'politie',discordId:'444444444444444444',
  name:'Nieuw Fictief Lid',call:'TEST-P404',rank:'Agent',
  reason:'TEST nieuwe personeelsfiche registreren'};
const actor={role:'officierenkader',departments:['politie','ambulance'],
  departmentRoles:{politie:'officierenkader',ambulance:'middenkader'}};
const env={BPD_TEST_FIXTURES:'true',FIREBASE_PROJECT_ID:'belgiepd-test',
  BPD_ENABLE_PERSONNEL_CREATION:'true'};

test('New personnel creation is never active in production',()=>{
  assert.equal(testCreateEnabled(env),true);
  assert.equal(testCreateEnabled({...env,BPD_TEST_FIXTURES:'false'}),false);
  assert.equal(testCreateEnabled({...env,FIREBASE_PROJECT_ID:'belgiepd-prod'}),false);
  assert.equal(testCreateEnabled({...env,BPD_ENABLE_PERSONNEL_CREATION:'false'}),false);
});
test('MAIN intake has independent explicit enablement and safe read-only pause',()=>{
 const prod={FIREBASE_PROJECT_ID:'belgiepd-production',BPD_TEST_FIXTURES:'false'};
 assert.equal(personnelDataEnabled(prod),false);
 assert.equal(personnelCreationEnabled(prod),false);
 const visible={...prod,BPD_PRODUCTION_PERSONNEL_DATA:'true'};
 assert.equal(personnelDataEnabled(visible),true);
 assert.equal(personnelCreationEnabled(visible),false);
 assert.equal(personnelCreationEnabled({...visible,BPD_PRODUCTION_PERSONNEL_CREATION:'true'}),true);
 assert.equal(personnelDataEnabled({...visible,FIREBASE_PROJECT_ID:'belgiepd-test'}),false);
 assert.equal(personnelCreationEnabled({...visible,BPD_TEST_FIXTURES:'true'}),false);
 assert.equal(personnelDataEnabled({...visible,BPD_TEST_FIXTURES:'true'}),false);
 assert.equal(personnelCreationEnabled({...env,BPD_ENABLE_PERSONNEL_WRITES:'true'}),true);
 assert.equal(personnelCreationEnabled(env),false);
});
test('Validated limited intake cannot inject rank privileges or extra properties',()=>{
  assert.deepEqual(validateNewPersonnel(person),{...person,exceptionalRank:false,exceptionReason:null});
  for(const extra of [{role:'beheerder'},{departmentRoles:{politie:'korpsleiding'}},
    {status:'Actief'},{source:'google-sheets'}]){
    assert.throws(()=>validateNewPersonnel({...person,...extra}));
  }
  assert.throws(()=>validateNewPersonnel({...person,rank:'Commissaris'}));
  assert.throws(()=>validateNewPersonnel({...person,rank:'Inspecteur'}));
  assert.throws(()=>validateNewPersonnel({...person,discordId:'not-an-id'}));
  assert.throws(()=>validateNewPersonnel({...person,reason:'te kort'}));
  assert.throws(()=>validateNewPersonnel({...person,name:'<script>alert(1)</script>'}));
  assert.throws(()=>validateNewPersonnel({...person,call:'TEST-\nX'}));
});
test('Police starts as Agent unless leadership independently authorises and logs an exceptional entry rank',()=>{
  assert.equal(STANDARD_ENTRY_RANK.politie,'Agent');
  assert.equal(exceptionalPoliceRank('Agent','politie'),false);
  assert.equal(exceptionalPoliceRank('Inspecteur','politie'),true);
  assert.equal(exceptionalPoliceRank('Ambulancier','ambulance'),false);
  assert.equal(canAuthoriseExceptionalPoliceRank(actor,'politie'),false);
  assert.deepEqual(allowedPoliceEntryRanks(actor),['Agent','Aspirant Inspecteur']);
  assert.equal(canAuthorisePoliceEntryRank(actor,'politie','Aspirant Inspecteur'),true);
  assert.equal(canAuthorisePoliceEntryRank(actor,'politie','Inspecteur'),false);
  const chief={role:'korpsleiding',departments:['politie'],departmentRoles:{politie:'korpsleiding'}};
  const admin={role:'beheerder',departments:['politie'],departmentRoles:{politie:'beheerder'}};
  assert.equal(canAuthoriseExceptionalPoliceRank(chief,'politie'),true);
  assert.equal(allowedPoliceEntryRanks(chief).includes('Aspirant Commissaris'),true);
  assert.equal(canAuthorisePoliceEntryRank(chief,'politie','Eerste Hoofdinspecteur'),true);
  assert.equal(canAuthoriseExceptionalPoliceRank(admin,'politie'),true);
  assert.equal(canAuthoriseExceptionalPoliceRank({...chief,departmentRoles:{politie:'officierenkader'}},'politie'),false);
  assert.equal(canAuthoriseExceptionalPoliceRank(admin,'ambulance'),false);
  const upgrade={...person,rank:'Inspecteur',exceptionalRank:true,
    exceptionReason:'Uitzonderlijk instapniveau wegens aantoonbare opleiding en beslissing korpsleiding.'};
  assert.deepEqual(validateNewPersonnel(upgrade),{...upgrade});
  assert.throws(()=>validateNewPersonnel({...upgrade,exceptionalRank:false}));
  assert.throws(()=>validateNewPersonnel({...upgrade,exceptionReason:'te kort'}));
  assert.throws(()=>validateNewPersonnel({...person,exceptionalRank:true}));
  assert.throws(()=>validateNewPersonnel({...person,exceptionReason:'Ongevraagd'}));
});
test('Only high cadre in the subject service can create',()=>{
  assert.equal(canCreatePersonnel(actor,'politie'),true);
  assert.equal(canCreatePersonnel(actor,'ambulance'),false);
  assert.equal(canCreatePersonnel({...actor,role:'middenkader'},'politie'),false);
  assert.equal(canCreatePersonnel({...actor,departments:['ambulance']},'politie'),false);
  assert.equal(canCreatePersonnel({...actor,role:'beheerder'},'politie'),false);
  const admin={role:'beheerder',departments:['politie'],
    departmentRoles:{politie:'beheerder'}};
  assert.equal(canCreatePersonnel(admin,'politie'),true);
  assert.equal(canCreatePersonnel(admin,'ambulance'),false);
});
test('Creation projects a strictly non-privileged personnel record',()=>{
  const record=asCreatedPersonnel({...person,status:'In opleiding'});
  assert.equal(record.personId,person.discordId);
  assert.equal(record.id,'politie:'+person.discordId);
  assert.equal(record.source,'firestore-created');
  assert.equal(record.status,'In opleiding');
  assert.equal(record.rank,'Agent');
  assert.equal(Object.hasOwn(record,'departments'),false);
  assert.equal(Object.hasOwn(record,'role'),false);
  assert.equal(asCreatedPersonnel({...person,status:'Gepromoveerd'}),null);
  assert.equal(asCreatedPersonnel({...person,rank:'Korpschef',status:'Actief'}),null);
});
test('Avoid duplicate Discord IDs and callsign within the same service',()=>{
  const existing=[{dept:'politie',personId:'111111111111111111',call:'TEST-P202'},
    {dept:'ambulance',personId:person.discordId,call:person.call}];
  assert.doesNotThrow(()=>uniqueNewPerson(existing,person));
  assert.throws(()=>uniqueNewPerson([...existing,{dept:'politie',personId:person.discordId,call:'OTHER'}],person));
  assert.throws(()=>uniqueNewPerson(existing,{...person,call:'test-p202'}));
});

test('New personnel can be registered without Discord ID, with no account privileges',()=>{
  const pending=validateNewPersonnel({...person,discordId:''});
  assert.equal(pending.discordId,null);
  assert.equal(pending.dept,'politie');
  assert.equal(asCreatedPersonnel({...pending,status:'In opleiding'}),null);
  assert.doesNotThrow(()=>uniqueNewPerson([],pending));
  const draft=visiblePendingPersonnel('aBcDefGhiJKlmNop1234',{
    ...pending,discordId:null,state:'awaiting_discord'
  });
  assert.equal(draft?.status,'Wacht op Discord-koppeling');
  assert.equal(draft?.internalId,'aBcDefGhiJKlmNop1234');
  assert.equal(Object.hasOwn(draft,'role'),false);
  assert.equal(Object.hasOwn(draft,'discordId'),false);
  assert.equal(visiblePendingPersonnel('bad/ref',{
    ...pending,state:'awaiting_discord'}),null);
  assert.equal(visiblePendingPersonnel('aBcDefGhiJKlmNop1234',{
    ...pending,state:'linked'}),null);
});
test('A missing Discord ID never bypasses the service-specific callsign check',()=>{
  assert.throws(()=>uniqueNewPerson([{dept:'politie',personId:'111111111111111111',call:'TEST-P404'}],
    validateNewPersonnel({...person,discordId:''})));
});

test('Police promotions advance only one grade and require a recorded reason',()=>{
  assert.equal(nextPoliceRank('Agent'),'Aspirant Inspecteur');
  assert.equal(nextPoliceRank('Aspirant Inspecteur'),'Inspecteur');
  assert.equal(nextPoliceRank('Inspecteur'),'Hoofdinspecteur');
  assert.equal(nextPoliceRank('Hoofdinspecteur'),null);
  assert.equal(nextPoliceRank('Niet gekend'),null);
  const change={expectedRank:'Agent',newRank:'Aspirant Inspecteur',
    reason:'Promotie goedgekeurd na controle van opleiding en functioneren.'};
  assert.deepEqual(validatePolicePromotion(change),change);
  assert.throws(()=>validatePolicePromotion({...change,newRank:'Inspecteur'}));
  assert.throws(()=>validatePolicePromotion({...change,reason:'kort'}));
  assert.throws(()=>validatePolicePromotion({...change,discordId:person.discordId}));
  assert.throws(()=>validatePolicePromotion({...change,expectedRank:'Hoofdinspecteur'}));
  assert.equal(asCreatedPersonnel({...person,status:'In opleiding'}).createdInFirestore,true);
});

test('A-INP entry is allowed for officer; higher ranks only for corps with matching call',()=>{
 const officer={role:'officierenkader',departments:['politie'],
  departmentRoles:{politie:'officierenkader'}};
 const chief={...officer,role:'korpsleiding',
  departmentRoles:{politie:'korpsleiding'}};
 const reason='Uitdrukkelijke kaderbeslissing en controle van voorafgaande opleiding.';
 const entry={dept:'politie',discordId:'444444444444444444',
  name:'Nieuw inspecteur',call:'315',rank:'Aspirant Inspecteur',
  exceptionalRank:true,exceptionReason:reason,
  reason:'Nieuwe inschrijving met correcte rang'};
 assert.equal(canAuthorisePoliceEntryRank(officer,'politie',entry.rank),true);
 assert.equal(canAuthorisePoliceEntryRank(officer,'politie','Inspecteur'),false);
 assert.equal(canAuthorisePoliceEntryRank(chief,'politie','Inspecteur'),true);
 assert.equal(validateNewPersonnel(entry).rank,entry.rank);
 assert.throws(()=>validateNewPersonnel({...entry,call:'215'}),/[Rr]oepnummer/);
 assert.equal(asCreatedPersonnel({...entry,status:'In opleiding'}).rank,entry.rank);
 assert.equal(ENTRY_POLICE_RANKS.includes('Aspirant Commissaris'),true);
});

test('Higher corps entry with temporarily unlinked Discord remains visible for approval',()=>{
 const pending={dept:'politie',discordId:null,name:'Hogere instroom',
  call:'531',rank:'Eerste Inspecteur',state:'awaiting_discord'};
 const res=visiblePendingPersonnel('aBcDefGhiJKlmNop1234',pending);
 assert.equal(res?.rank,'Eerste Inspecteur');
 assert.equal(res?.call,'531');
});

test('A-INP intake never grants officer promotion or unrestricted exceptional approvals',()=>{
 const officer={role:'officierenkader',departments:['politie'],
  departmentRoles:{politie:'officierenkader'}};
 const corps={...officer,role:'korpsleiding',departmentRoles:{politie:'korpsleiding'}};
 assert.deepEqual(allowedPoliceEntryRanks(officer),['Agent','Aspirant Inspecteur']);
 assert.equal(canAuthorisePoliceEntryRank(officer,'politie','Aspirant Inspecteur'),true);
 assert.equal(canAuthorisePoliceEntryRank(officer,'politie','Inspecteur'),false);
 assert.equal(canAuthoriseExceptionalPoliceRank(officer,'politie'),false);
 assert.equal(canAuthoriseExceptionalPoliceRank(corps,'politie'),true);
});

import {parseTemporaryIntake,resolveTemporaryIntakeIdentity,temporaryIntakePlan,temporaryIntakeReady} from '../src/temporary-call-intake.js';
test('Verified temporary intake uses the same native identity before fixed-call eligibility',()=>{
 const now=Date.parse('2026-12-03T10:00:00Z'),guild='123456789012345678';
 const payload={eventId:'temporary-event-001',guildId:guild,discordId:person.discordId,
  name:'Nieuwe Agent',temporaryCall:'112',observedAt:new Date(now).toISOString(),
  source:'fivem-temporary-call-assigned'};
 const parsed=parseTemporaryIntake(payload,guild,now);
 assert.equal(Object.hasOwn(parsed,'name'),false);
 const discord={user:{id:person.discordId,global_name:'Jente',username:'jente_test'}};
 const input=resolveTemporaryIntakeIdentity(parsed,discord);
 assert.equal(input.name,'Jente');
 const {name,...withoutName}=payload;
 assert.deepEqual(parseTemporaryIntake(withoutName,guild,now),parsed);
 assert.throws(()=>resolveTemporaryIntakeIdentity(parsed,{user:{...discord.user,id:guild}}));
 assert.throws(()=>resolveTemporaryIntakeIdentity(parsed,{user:{id:person.discordId}}));
 assert.equal(resolveTemporaryIntakeIdentity(parsed,{user:{id:person.discordId,username:'jente_test'}}).name,'jente_test');
 assert.equal(input.call,'112');assert.equal(input.rank,'Agent');assert.equal(input.dept,'politie');
 assert.equal(temporaryIntakePlan([],input),'create');
 const existing={dept:'politie',personId:input.discordId,name:input.name,call:'S-112',status:'In opleiding'};
 assert.equal(temporaryIntakePlan([existing],input),'existing');
 assert.equal(temporaryIntakePlan([{...existing,name:'Vorige naam'}],input),'existing');
 assert.equal(temporaryIntakePlan([{...existing,personId:'555555555555555555',call:'113'}],input),'create');
 assert.throws(()=>temporaryIntakePlan([{...existing,personId:'555555555555555555',call:'113',lifecycleState:'archived'}],input));
 for(const conflict of [
  {...existing,call:'205'},{...existing,lifecycleState:'archived'},
  {...existing,status:'GESCHORST'},{...existing,personId:'555555555555555555'},
  {...existing,name:'Andere Agent',personId:'555555555555555555'}
 ])assert.throws(()=>temporaryIntakePlan([conflict],input));
 for(const bad of [{...payload,temporaryCall:'099'},{...payload,temporaryCall:'205'},
  {...payload,rank:'Inspecteur'},{...payload,discordId:1234567890},
  {...payload,observedAt:'2026-12-02T10:00:00Z'}])
  assert.throws(()=>parseTemporaryIntake(bad,guild,now));
 assert.equal(temporaryIntakeReady({}),false);
 assert.equal(temporaryIntakeReady({...env,BPD_ENABLE_PERSONNEL_WRITES:'true',BPD_ENABLE_TEMPORARY_CALL_INTAKE:'true',
  BPD_TEMPORARY_CALL_WEBHOOK_SECRET:'temporary-intake-test-key-of-sufficient-length'}),true);
 assert.equal(temporaryIntakeReady({...env,BPD_ENABLE_PERSONNEL_WRITES:'true',BPD_ENABLE_TEMPORARY_CALL_INTAKE:'true',
  BPD_TEMPORARY_CALL_WEBHOOK_SECRET:'short'}),false);
});

import {nativeCallsignReady,nativeCallsignSubject,selectNativeCall,approveNativeCallsign} from '../src/native-callsign-approval.js';
import {temporaryPoliceCall} from '../src/callsign-utils.js';
import {personnelCallClaimId,mergePersonnelEdits} from '../src/personnel-editor-policy.js';
import {focusRow} from '../src/focus-roster-policy.js';
import {readFileSync} from 'node:fs';
const nativeEnv={...env,BPD_ENABLE_PERSONNEL_WRITES:'true',BPD_ENABLE_NATIVE_CALLSIGN_APPROVAL:'true',BPD_PERSONNEL_OVERRIDES_ACTIVE:'true'};
const recruit={dept:'politie',personId:person.discordId,name:'Nieuwe Agent',call:'S-130',rank:'Agent',status:'In opleiding',series:'Instroom',specialties:[]};
const req={discordId:person.discordId,name:'Andere weergavenaam',temporaryCall:'130',status:'verified',
 verification:{eligible:true,hasFiveDays:true,hasTenHours:true}};
test('Native approval requires explicit enablement, canonical identity and valid free number',()=>{
 assert.equal(nativeCallsignReady(nativeEnv),true);
 assert.equal(nativeCallsignReady({...nativeEnv,BPD_ENABLE_NATIVE_CALLSIGN_APPROVAL:'false'}),false);
 assert.equal(nativeCallsignReady({...nativeEnv,BPD_PERSONNEL_OVERRIDES_ACTIVE:'false'}),false);
 assert.equal(temporaryPoliceCall('S 130'),'130');
 assert.equal(temporaryPoliceCall('100'),'100');
 assert.equal(nativeCallsignSubject([recruit],req).name,recruit.name);
 assert.throws(()=>nativeCallsignSubject([{...recruit,call:'205'}],req));
 assert.throws(()=>nativeCallsignSubject([{...recruit,rank:'Inspecteur'}],req));
 assert.throws(()=>nativeCallsignSubject([{...recruit,lifecycleState:'archived'}],req));
 assert.throws(()=>nativeCallsignSubject([recruit],{...req,temporaryCall:'131'}));
 const o={occupied:new Set([200]),suggested:210};
 assert.equal(selectNativeCall(o),210);
 assert.equal(selectNativeCall(o,215),215);
 assert.throws(()=>selectNativeCall(o,200));
 assert.throws(()=>selectNativeCall(o,130));
 const self=readFileSync(new URL('../src/callsign-selfservice-routes.js',import.meta.url),'utf8');
 assert.ok(self.includes('name:known.length===1?known[0].name:'));
 assert.ok(self.includes('recentVerifiedProof(proof.data(),id)'));
 assert.ok(self.includes("!['rejected','approved'].includes(doc.get('status'))"));
 const route=readFileSync(new URL('../src/callsign-routes.js',import.meta.url),'utf8');
 assert.ok(route.includes('approveNativeCallsign(getFirestore()'));
 assert.ok(!route.includes('performPoliceSync'));
});
function fakeCallStore(seed){
 const rows=new Map(Object.entries(seed));let seq=0,commits=0;
 const ref=path=>({path,id:path.split('/').pop(),collection:n=>collection(path+'/'+n)});
 const collection=path=>({path,doc:(id='auto'+(++seq))=>ref(path+'/'+id),
  limit:()=>({query:path}),where:(key,op,value)=>({query:path,key,value,limit:()=>({query:path,key,value})})});
 const snap=(r,source=rows)=>({ref:r,id:r.id,exists:source.has(r.path),
  data:()=>source.get(r.path),get:k=>source.get(r.path)?.[k]});
 return {rows,commits:()=>commits,collection,
  runTransaction:async cb=>{
   const staged=new Map(rows);let written=false;
   const tx={get:async r=>{
    assert.equal(written,false,'transaction must read before writes');
    if(r.query){
     const docs=[...rows.keys()].filter(k=>k.startsWith(r.query+'/')&&k.split('/').length===r.query.split('/').length+1&&(!r.key||rows.get(k)?.[r.key]===r.value)).map(k=>snap(ref(k)));
     return {docs,size:docs.length,empty:!docs.length};
    }
    return snap(r);
   },create:(r,value)=>{written=true;assert.ok(!staged.has(r.path),'duplicate create');staged.set(r.path,value);},
   set:(r,value,opts)=>{written=true;staged.set(r.path,opts?.merge?{...staged.get(r.path),...value}:value);},
   update:(r,value)=>{written=true;assert.ok(staged.has(r.path));staged.set(r.path,{...staged.get(r.path),...value});},
   delete:r=>{written=true;staged.delete(r.path);}};
   const result=await cb(tx);rows.clear();for(const [k,v] of staged)rows.set(k,v);commits++;return result;
  }};
}
test('Approval moves a native recruit in one transaction, preserves dossier and exports fixed call via FOCUS',async()=>{
 const id=recruit.personId,key='politie_'+id,oldClaim='bpd_personnel_call_claims/'+personnelCallClaimId('politie','130');
 const newClaim='bpd_personnel_call_claims/'+personnelCallClaimId('politie','210');
 const casePath='bpd_cases/'+key;
 const requestPath='bpd_callsign_requests/'+id;
 const edits='bpd_personnel_edits/'+key;
 const seed={
  [requestPath]:req,
  ['bpd_personnel_created/'+key]:{...recruit,discordId:id},
  [oldClaim]:{dept:'politie',discordId:id,call:'130'},
  ['bpd_temporary_call_reservations/130']:{discordId:id},
  [casePath]:{discordId:id,call:'130',createdAt:'original'},
  [casePath+'/entries/old']:{type:'observatie',score:9},
  ['bpd_personnel_specializations/'+key]:{dept:'politie',discordId:id,revision:1,values:{'Radio BM':{value:'Nee',source:'manual'}}}
 };
 const db=fakeCallStore(seed);
 const snapshot={data:[recruit],source:'firestore-primary',stale:false};
 const plan={discordId:id,call:210,rank:'Agent',internalLink:'/personeelsbeheer.html?dept=politie&discordId='+id};
 const officer={discordId:'999999999999999999',name:'Test Officier',call:'930'};
 const result=await approveNativeCallsign(db,snapshot,req,plan,officer,'discord:'+officer.discordId);
 assert.equal(result.approved,true);assert.equal(result.series,1);assert.equal(db.commits(),1);
 assert.equal(db.rows.get(requestPath).status,'approved');
 assert.equal(db.rows.get(edits).call,'210');assert.equal(db.rows.get(edits).status,'ACTIEF');
 assert.equal(db.rows.get(casePath).createdAt,'original');assert.equal(db.rows.get(casePath+'/entries/old').score,9);
 assert.equal(db.rows.get(newClaim).discordId,id);assert.equal(db.rows.has(oldClaim),false);
 assert.equal(db.rows.has('bpd_temporary_call_reservations/130'),false);
 const next=mergePersonnelEdits([recruit],[db.rows.get(edits)])[0];
 const exported=focusRow(next);
 assert.equal(exported.discordId,id);assert.equal(exported.call,'210');assert.equal(exported.rank,'AP');
 await assert.rejects(()=>approveNativeCallsign(db,snapshot,req,plan,officer,'discord:'+officer.discordId));
 assert.equal(db.commits(),1);
 const conflict=fakeCallStore({...seed,[newClaim]:{dept:'politie',discordId:officer.discordId,call:'210'}});
 await assert.rejects(()=>approveNativeCallsign(conflict,snapshot,req,plan,officer,'discord:'+officer.discordId));
 assert.equal(conflict.commits(),0);assert.equal(conflict.rows.get(requestPath).status,'verified');
});

import {selectTemporaryCall,temporarySelfIdentity,temporarySelfReady} from '../src/temporary-call-intake.js';
test('Temporary self-registration uses 100–199 priority and fresh Police role only',()=>{
 assert.equal(selectTemporaryCall([],[],[]),100);
 assert.equal(selectTemporaryCall([{dept:'politie',call:'S-100'}],[{call:'110'}],[{temporaryCall:'120',status:'verified'}]),130);
 assert.equal(selectTemporaryCall(Array.from({length:10},(_,i)=>({dept:'politie',call:String(100+10*i)}))),105);
 assert.equal(selectTemporaryCall(Array.from({length:100},(_,i)=>({dept:'politie',call:String(100+i)}))),null);
 const guild='123456789012345678',now=Date.now(),id=person.discordId;
 const decoded={uid:'discord:'+id,firebase:{sign_in_provider:'custom'},bpdDiscord:true,bpdGuildId:guild,auth_time:Math.floor(now/1000)};
 const member={guildId:guild,roleIds:['1309532438053130326'],username:'Test Agent',verifiedAt:now};
 assert.deepEqual(temporarySelfIdentity(decoded,member,guild,now),{discordId:id,name:'Test Agent'});
 assert.equal(temporarySelfIdentity(decoded,{...member,roleIds:[]},guild,now),null);
 assert.equal(temporarySelfIdentity({...decoded,auth_time:Math.floor(now/1000)-86401},member,guild,now),null);
 assert.equal(temporarySelfIdentity(decoded,{...member,verifiedAt:now-16*60000},guild,now),null);
 assert.equal(temporarySelfReady({...nativeEnv,BPD_ENABLE_TEMPORARY_SELF_REGISTRATION:'true'}),true);
 assert.equal(temporarySelfReady(nativeEnv),false);
 const page=readFileSync(new URL('../public/discord-status.html',import.meta.url),'utf8');
 assert.ok(page.includes('registerTemporaryCall'));
});

import {registerTemporaryIntake} from '../src/temporary-call-intake.js';
test('Self-intake atomically writes personnel, dossier and claim without granting access',async()=>{
 const id=person.discordId,guild='123456789012345678',now=Date.now();
 const decoded={uid:'discord:'+id,firebase:{sign_in_provider:'custom'},bpdDiscord:true,bpdGuildId:guild,auth_time:Math.floor(now/1000)};
 const member={guildId:guild,roleIds:['1309532438053130326'],username:'Test Agent',verifiedAt:now};
 const input={dept:'politie',discordId:id,call:'100',rank:'Agent',name:member.username,
  eventId:'discord-self-'+id,observedAt:new Date(now).toISOString(),reason:'Test zelfregistratie'};
 const memberPath='bpd_discord_auth/'+id,seed={[memberPath]:member};
 const db=fakeCallStore(seed);
 const result=await registerTemporaryIntake(db,input,[],{self:{decoded,guildId:guild}});
 assert.equal(result.created,true);assert.equal(db.commits(),1);
 assert.equal(db.rows.get('bpd_personnel_created/politie_'+id).status,'In opleiding');
 assert.equal(db.rows.get('bpd_cases/politie_'+id).call,'100');
 assert.equal(db.rows.get('bpd_personnel_call_claims/'+personnelCallClaimId('politie','100')).discordId,id);
 assert.equal(db.rows.get('bpd_temporary_call_events/'+input.eventId).source,'discord_self_temporary_intake');
 assert.equal(db.rows.has('bpd_portal_users/'+id),false);
 assert.equal((await registerTemporaryIntake(db,input,[],{self:{decoded,guildId:guild}})).duplicate,true);
 for(const blocked of [
  {...seed,[memberPath]:{...member,roleIds:[]}},
  {...seed,['bpd_portal_users/'+id]:{status:'blocked'}},
  {...seed,['bpd_personnel_lifecycle/politie_'+id]:{state:'archived'}},
  {...seed,['bpd_temporary_call_reservations/100']:{discordId:'111111111111111111'}},
  {...seed,['bpd_personnel_call_claims/'+personnelCallClaimId('politie','100')]:{dept:'politie',call:'100',discordId:'111111111111111111'}}
 ]){
  const failed=fakeCallStore(blocked);
  await assert.rejects(()=>registerTemporaryIntake(failed,input,[],{self:{decoded,guildId:guild}}));
  assert.equal(failed.commits(),0);
 }
});

import {AZLS_FUNCTIONS,canChangeAzlsFunction,validateAzlsChange,azlsTrainingMatches,azlsCallKey,azlsRoleReview} from '../src/azls-function-policy.js';
import {saveAzlsFunction,azlsChangesEnabled} from '../src/azls-function-routes.js';
import {ambulanceOrganogramRank} from '../public/assets/organogram-hierarchie-model.js';
const azlsPerson={dept:'ambulance',personId:person.discordId,name:'Test Ambulancier',rank:'Ambulancier',call:'AMB-07',status:'Actief'};
const azlsActor={discordId:'999999999999999999',uid:'discord:999999999999999999',name:'AZLS Test',role:'officierenkader',departments:['ambulance'],departmentRoles:{ambulance:'officierenkader'},dossierNativeDepartments:['ambulance'],dossierAllowedDepartments:['ambulance'],reportServiceRoles:{ambulanceAzls:true}};
const azlsInput={expectedRank:'Ambulancier',expectedCall:'AMB-07',expectedRevision:0,newFunction:'VPK',newCall:'VPK-07',trainingId:'course1',reason:'Opleiding verpleegkundige succesvol afgerond'};
test('AZLS official function change needs verified leadership, matching CALL and passed course',()=>{
 assert.equal(canChangeAzlsFunction(azlsActor,azlsPerson),true);
 assert.equal(canChangeAzlsFunction({...azlsActor,reportServiceRoles:{}},azlsPerson),false);
 assert.equal(canChangeAzlsFunction({...azlsActor,portalDeveloperReadOnly:true},azlsPerson),false);
 assert.equal(canChangeAzlsFunction(azlsActor,{...azlsPerson,personId:azlsActor.discordId}),false);
 assert.equal(canChangeAzlsFunction(azlsActor,{...azlsPerson,lifecycleState:'archived'}),false);
 assert.equal(validateAzlsChange(azlsInput,azlsPerson,azlsActor).next.rank,'Verpleegkundige');
 assert.throws(()=>validateAzlsChange({...azlsInput,newCall:'AMB-07'},azlsPerson,azlsActor));
 assert.throws(()=>validateAzlsChange({...azlsInput,trainingId:null},azlsPerson,azlsActor));
 assert.throws(()=>validateAzlsChange({...azlsInput,newFunction:'DIRMED',newCall:'DIRMED-01'},azlsPerson,azlsActor));
 const vpk=AZLS_FUNCTIONS.find(x=>x.code==='VPK');
 assert.equal(azlsTrainingMatches({courseName:'Opleiding Verpleegkundige',result:'geslaagd'},vpk),true);
 assert.equal(azlsTrainingMatches({courseName:'Verpleegkundige',result:'niet_geslaagd'},vpk),false);
 assert.equal(azlsCallKey('VPK 007'),azlsCallKey('VPK-7'));
 assert.equal(azlsRoleReview(vpk).desiredClinicalRoleId,'1309532437977497696');
 assert.equal(azlsChangesEnabled({...nativeEnv,BPD_ENABLE_AZLS_FUNCTION_CHANGES:'true'}),true);
});
test('AZLS promotion changes authoritative roster, organogram and call claim without inventing training or roles',async()=>{
 const id=azlsPerson.personId,key='ambulance_'+id,casePath='bpd_cases/'+key;
 const editPath='bpd_personnel_edits/'+key,trainingPath='bpd_training/'+key+'/records/course1';
 const claim='bpd_personnel_call_claims/'+personnelCallClaimId('ambulance','VPK-7');
 const seed={['bpd_personnel_primary_baseline/'+key]:azlsPerson,
 [casePath]:{createdAt:'original',rank:'Ambulancier',call:'AMB-07'},
 [casePath+'/entries/old']:{type:'observatie',score:8},
 [trainingPath]:{courseName:'Verpleegkundige',result:'geslaagd'}};
 const db=fakeCallStore(seed);
 const result=await saveAzlsFunction(db,[azlsPerson],azlsPerson,azlsInput,azlsActor);
 assert.equal(result.rank,'Verpleegkundige');assert.equal(result.call,'VPK-07');
 assert.equal(result.discordRolesChanged,false);assert.equal(db.commits(),1);
 assert.equal(db.rows.get(casePath).createdAt,'original');assert.equal(db.rows.get(casePath+'/entries/old').score,8);
 assert.deepEqual(db.rows.get(trainingPath),seed[trainingPath]);
 assert.equal(db.rows.get(claim).discordId,id);
 const next=mergePersonnelEdits([azlsPerson],[db.rows.get(editPath)])[0];
 assert.equal(ambulanceOrganogramRank(next),'VPK');assert.equal(next.rank,'Verpleegkundige');
 assert.equal(db.rows.get('bpd_azls_role_reviews/'+key).status,'pending_review');
 assert.equal(db.rows.has('bpd_portal_users/'+id),false);
 for(const conflict of [{...seed,[trainingPath]:{courseName:'Verpleegkundige',result:'niet_geslaagd'}},{...seed,[claim]:{dept:'ambulance',call:'VPK-7',discordId:azlsActor.discordId}}]){
  const rejected=fakeCallStore(conflict);
  await assert.rejects(()=>saveAzlsFunction(rejected,[azlsPerson],azlsPerson,azlsInput,azlsActor));
  assert.equal(rejected.commits(),0);
 }
});

import {azlsRegistrationChoices,suggestAzlsCall} from '../src/azls-function-policy.js';
test('Existing personnel movement form supports AZLS promotions with matching passed training',()=>{
 const choices=azlsRegistrationChoices(azlsActor,azlsPerson);
 const vpk=choices.find(x=>x.code==='VPK');
 assert.equal(vpk.movement,'Promotie');assert.equal(vpk.requiresTraining,true);
 assert.equal(choices.find(x=>x.code==='STAG').movement,'Degradatie');
 assert.throws(()=>validateAzlsChange({...azlsInput,expectedMovement:'Degradatie'},azlsPerson,azlsActor));
 assert.equal(suggestAzlsCall(azlsPerson,'VPK',[]),'VPK-07');
 assert.equal(suggestAzlsCall(azlsPerson,'VPK',[{dept:'ambulance',personId:'888888888888888888',call:'VPK 7'}],[{discordId:'777777777777777777',call:'VPK-01'}]),'VPK-02');
 const page=readFileSync(new URL('../public/personeelsbeheer.html',import.meta.url),'utf8');
 assert.ok(page.includes("if(gradeMove&&person.dept==='ambulance')"));
 assert.ok(page.includes('staffAzlsTraining'));
 assert.ok(page.includes('expectedMovement:movement'));
});

import {azlsTrainingEvidence} from '../src/azls-function-policy.js';
test('AZLS only accepts active structured passed results, including valid historical dossier results',()=>{
 const choice=AZLS_FUNCTIONS.find(x=>x.code==='VPK');
 const row={courseName:'Verpleegkundige (VPK)',result:'geslaagd'};
 assert.equal(azlsTrainingMatches(azlsTrainingEvidence(row,'register','abc'),choice),true);
 assert.equal(azlsTrainingEvidence({...row,status:'verwijderd'},'register','abc'),null);
 assert.equal(azlsTrainingEvidence({...row,testRecord:true},'register','abc'),null);
 assert.equal(azlsTrainingEvidence({type:'opleiding',courseName:'VERPLEEGKUNDIGE',details:'Geslaagd'},'dossier','abc'),null);
 assert.equal(azlsTrainingEvidence({type:'opleiding',courseName:'VERPLEEGKUNDIGE',trainingRequestId:'req',reportCategory:'opleiding'},'dossier','abc'),null);
 const legacy=azlsTrainingEvidence({type:'opleiding',courseName:'VERPLEEGKUNDIGE',trainingResult:'geslaagd'},'dossier','abc');
 assert.equal(legacy.evidenceId,'case_abc');assert.equal(azlsTrainingMatches(legacy,choice),true);
 const page=readFileSync(new URL('../public/personeelsbeheer.html',import.meta.url),'utf8');
 assert.ok(page.includes('staffAzlsTrainingRefresh'));
 assert.ok(page.includes("if(p.dept==='ambulance')await refreshStaffAzlsTraining(p)"));
});

import {fixedIntakeNeedsEligibility,normalizeIntakeEligibility,intakeEligibilityDecision,readIntakeEligibility,canOverrideIntakeEligibility} from '../src/personnel-intake-eligibility.js';
test('Manual personnel intake checks fresh FiveM thresholds; only verified OK/KL may override fixed calls',async()=>{
 const now=new Date('2026-12-04T12:00:00Z'),id=person.discordId;
 const ok=normalizeIntakeEligibility({status:'verified_api',playTimeMinutes:600,firstConnectionAt:'2026-11-29T12:00:00Z'},now);
 const low=normalizeIntakeEligibility({status:'verified_api',playTimeMinutes:599,firstConnectionAt:'2026-11-29T12:00:00Z'},now);
 const recent=normalizeIntakeEligibility({status:'verified_api',playTimeMinutes:600,firstConnectionAt:'2026-11-29T12:01:00Z'},now);
 const unknown=normalizeIntakeEligibility({status:'upstream_unavailable'},now);
 assert.equal(ok.eligible,true);assert.equal(ok.elapsedDays,5);
 assert.equal(low.eligible,false);assert.equal(recent.eligible,false);
 assert.equal(unknown.eligible,null);assert.equal(unknown.playMinutes,null);
 assert.equal(fixedIntakeNeedsEligibility('politie','S-200'),true);
 assert.equal(fixedIntakeNeedsEligibility('politie','S-199'),false);
 assert.equal(fixedIntakeNeedsEligibility('brandweer','200'),false);
 const verified={...actor,uid:'discord:111111111111111111',discordId:'111111111111111111',discordPoliceRank:'officierenkader'};
 const args={dept:'politie',call:'200',discordId:id,actor:verified,proof:ok};
 assert.equal(canOverrideIntakeEligibility(verified,id),true);
 assert.equal(intakeEligibilityDecision(args).allowed,true);
 assert.equal(intakeEligibilityDecision({...args,proof:low}).status,409);
 assert.equal(intakeEligibilityDecision({...args,proof:unknown}).status,503);
 assert.equal(intakeEligibilityDecision({...args,call:'100',proof:low}).allowed,true);
 assert.equal(intakeEligibilityDecision({...args,dept:'ambulance',proof:low}).allowed,true);
 assert.equal(intakeEligibilityDecision({...args,discordId:null,proof:null}).audit,null);
 const reason='Bevoegde afwijking met gemotiveerde beslissing.';
 const override=intakeEligibilityDecision({...args,proof:low,overrideReason:reason});
 assert.equal(override.allowed,true);assert.equal(override.audit.override,true);assert.equal(override.audit.overrideReason,reason);
 assert.equal(intakeEligibilityDecision({...args,actor,proof:low,overrideReason:reason}).status,403);
 assert.equal(intakeEligibilityDecision({...args,actor:{...verified,portalDeveloperReadOnly:true},proof:low,overrideReason:reason}).status,403);
 assert.equal(intakeEligibilityDecision({...args,proof:low,overrideReason:'kort'}).status,400);
 assert.equal(intakeEligibilityDecision({...args,call:'100',proof:low,overrideReason:reason}).status,403);
 assert.equal(intakeEligibilityDecision({...args,proof:ok,overrideReason:reason}).audit.override,false);
 assert.equal(intakeEligibilityDecision({...args,actor:{...verified,discordId:id,uid:'discord:'+id},proof:low,overrideReason:reason}).status,403);
 assert.equal((await readIntakeEligibility(id,async()=>{throw Error('offline')},now)).eligible,null);
 assert.equal(validateNewPersonnel({...person,eligibilityOverrideReason:reason}).eligibilityOverrideReason,reason);
});

import {canOfferVoidIntake,validateVoidIntake,isUnchangedManualIntake,voidManualIntake} from '../src/personnel-erroneous-intake.js';
test('Void erroneous manual intake only, not a resignation, preserving audit and correct separate identity',async()=>{
 const id=person.discordId,key='politie_'+id,otherId='4444444444444444448',call='130';
 const cadre={uid:'discord:111111111111111111',discordId:'111111111111111111',role:'officierenkader',
  discordPoliceRank:'officierenkader',departments:['politie'],departmentRoles:{politie:'officierenkader'},
  dossierNativeDepartments:['politie'],dossierAllowedDepartments:['politie']};
 const intake={dept:'politie',discordId:id,call,rank:'Agent',name:'Test dubbel',
  eventId:'cadre-'+id,observedAt:'2026-12-05T08:00:00Z',reason:'Foutieve manuele inschrijving'};
 const db=fakeCallStore({});
 assert.equal((await registerTemporaryIntake(db,intake,[],{cadre})).created,true);
 const path='bpd_personnel_created/'+key,record=db.rows.get(path);
 const subject=asCreatedPersonnel(record),reason='Foutief DC-ID; bestaande correcte personeelsfiche behouden.';
 const input=validateVoidIntake({confirmDiscordId:id,expectedCall:call,reason},id);
 assert.equal(canOfferVoidIntake(cadre,subject),true);
 assert.equal(canOfferVoidIntake({...cadre,portalDeveloperReadOnly:true},subject),false);
 assert.equal(canOfferVoidIntake({...cadre,discordPoliceRank:'middenkader'},subject),false);
 assert.equal(canOfferVoidIntake(cadre,{...subject,call:'225'}),false);
 assert.throws(()=>validateVoidIntake({confirmDiscordId:otherId,expectedCall:call,reason},id));
 const correctPath='bpd_personnel_created/politie_'+otherId;
 const correct={...record,discordId:otherId,call:'225',status:'Actief'};
 db.rows.set(correctPath,correct);
 const seed=Object.fromEntries(db.rows);
 for(const [path,value] of [
  ['bpd_cases/'+key+'/entries/observation',{type:'observatie',score:8}],
  ['bpd_training/'+key+'/records/course',{result:'geslaagd'}],
  ['bpd_discord_auth/'+id,{verifiedAt:Date.now()}],
  ['bpd_case_links/'+key+'/entries/linked',{type:'observatie'}],
  ['bpd_leave_requests/example',{personDiscordId:id}],
  ['bpd_checkride_tracks/k9/evaluations/example',{subjectDiscordId:id}],
  ['bpd_personnel_edits/'+key,{revision:1}]
 ]){
  const blocked=fakeCallStore({...seed,[path]:value});
  await assert.rejects(()=>voidManualIntake(blocked,{actor:cadre,person:subject,input}));
  assert.equal(blocked.commits(),0);
 }
 const result=await voidManualIntake(db,{actor:cadre,person:subject,input});
 assert.equal(result.voided,true);
 assert.equal(db.rows.get(path).state,'void');
 assert.equal(asCreatedPersonnel(db.rows.get(path)),null);
 assert.deepEqual(db.rows.get(correctPath),correct);
 assert.equal(db.rows.has('bpd_personnel_lifecycle/'+key),false);
 assert.equal(db.rows.has('bpd_personnel_call_claims/'+personnelCallClaimId('politie',call)),false);
 const entry=[...db.rows].find(([k])=>k.startsWith('bpd_cases/'+key+'/entries/'))[1];
 assert.equal(entry.status,'verwijderd');
 assert.equal([...db.rows.keys()].filter(k=>k.startsWith('bpd_erroneous_intake_audit/')).length,1);
 await assert.rejects(()=>voidManualIntake(db,{actor:cadre,person:subject,input}));
});

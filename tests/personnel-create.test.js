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
 for(const bad of [{...payload,temporaryCall:'100'},{...payload,temporaryCall:'205'},
  {...payload,rank:'Inspecteur'},{...payload,discordId:1234567890},
  {...payload,observedAt:'2026-12-02T10:00:00Z'}])
  assert.throws(()=>parseTemporaryIntake(bad,guild,now));
 assert.equal(temporaryIntakeReady({}),false);
 assert.equal(temporaryIntakeReady({...env,BPD_ENABLE_PERSONNEL_WRITES:'true',BPD_ENABLE_TEMPORARY_CALL_INTAKE:'true',
  BPD_TEMPORARY_CALL_WEBHOOK_SECRET:'temporary-intake-test-key-of-sufficient-length'}),true);
 assert.equal(temporaryIntakeReady({...env,BPD_ENABLE_PERSONNEL_WRITES:'true',BPD_ENABLE_TEMPORARY_CALL_INTAKE:'true',
  BPD_TEMPORARY_CALL_WEBHOOK_SECRET:'short'}),false);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {MOTOR_DISCORD_ROLES,MOTOR_INSTRUCTOR_DISCORD_ID,
 canViewMotorInstructorRoster,motorInstructorRosterFromRoles,
 motorExitEnabled,cleanMotorExit,motorExitCurrent,canManageMotorExit}
 from '../src/motor-instructor-roster-policy.js';

const id='111111111111111111',leaderId='222222222222222222',
 other='333333333333333333',invalid='444444444444444444';
const byStatus=value=>MOTOR_DISCORD_ROLES.find(r=>r.value===value)?.roleId;
const actor={discordId:id,uid:'discord:'+id,role:'basiskader',
 departments:['politie'],departmentRoles:{politie:'basiskader'}};
const roster=[
 {dept:'politie',personId:id,call:'303',name:'Rune',status:'ACTIEF',
  specialties:[{label:'Motor',value:'Niet ingevuld',source:'legacy'}]},
 {dept:'politie',personId:other,call:'204',name:'Sandwich',status:'ACTIEF',
  specialties:[{label:'Motor',value:'RESTRICTED',source:'manual'}]},
 {dept:'politie',personId:leaderId,call:'211',name:'Lukas',status:'ACTIEF',
  specialties:[{label:'Motor',value:'Stage',source:'manual'}]},
 {dept:'brandweer',personId:invalid,call:'B01',name:'Other',
  specialties:[{label:'Motor',value:'Stage'}]}
];
test('MOTARD role IDs reuse the existing presets, not guessed role names',()=>{
 assert.equal(MOTOR_DISCORD_ROLES.length,3);
 assert.equal(byStatus('Stage'),'1365602771855740958');
 assert.equal(byStatus('Ja'),'1358148694297415741');
 assert.equal(MOTOR_INSTRUCTOR_DISCORD_ID,'1359656762289946755');
});
test('Only a verified MOTARD instructor or separately verified Corps/Officer can view roster',()=>{
 assert.equal(canViewMotorInstructorRoster(actor,[MOTOR_INSTRUCTOR_DISCORD_ID]),true);
 assert.equal(canViewMotorInstructorRoster(actor,[]),false);
 assert.equal(canViewMotorInstructorRoster(actor,[byStatus('Ja')]),false);
 assert.equal(canViewMotorInstructorRoster({...actor,uid:'discord:'+other},
  [MOTOR_INSTRUCTOR_DISCORD_ID]),false);
 assert.equal(canViewMotorInstructorRoster({...actor,departments:[]},
  [MOTOR_INSTRUCTOR_DISCORD_ID]),false);
 const corps={...actor,role:'korpsleiding',departmentRoles:{politie:'korpsleiding'},
  discordPoliceRank:'korpsleiding'};
 assert.equal(canViewMotorInstructorRoster(corps,[]),true);
 assert.equal(canViewMotorInstructorRoster({...corps,discordPoliceRank:null},[]),false);
});
test('MOTARD member list is populated by verified role IDs without changing personnel records',()=>{
 const raw=JSON.stringify(roster);
 const snapshot={status:'ok',entries:new Map([
  [id,[byStatus('Stage')]],
  [other,[byStatus('Ja')]],
  [leaderId,[byStatus('Stage'),MOTOR_INSTRUCTOR_DISCORD_ID]],
  [invalid,[MOTOR_INSTRUCTOR_DISCORD_ID]]
 ])};
 const rows=motorInstructorRosterFromRoles(roster,snapshot);
 assert.equal(rows.length,3);
 assert.equal(rows.find(x=>x.discordId===id).discordStatus,'Stage');
 assert.equal(rows.find(x=>x.discordId===other).discordStatus,'Ja');
 assert.equal(rows.find(x=>x.discordId===leaderId).discordStatus,'INSTRUCTEUR');
 assert.equal(rows.find(x=>x.discordId===other).recordedStatus,'RESTRICTED');
 assert.equal(JSON.stringify(roster),raw,'Discord roles must not modify personnel data');
 assert.equal(motorInstructorRosterFromRoles(roster,{status:'connection_failed'}),null);
 assert.deepEqual(motorInstructorRosterFromRoles(roster,{status:'ok',
  entries:new Map([[id,[]]])}),[]);
});
test('Duplicate, archived and cross-service memberships never produce invented staff',()=>{
 const snap={status:'ok',entries:new Map([
  [id,[byStatus('Ja')]],
  [other,[byStatus('Stage')]]
 ])};
 assert.deepEqual(motorInstructorRosterFromRoles([
  ...roster,{...roster[0]},
  {...roster[1],lifecycleState:'archived'}
 ],snap),[]);
});
test('MOTARD instructor roster remains read-only and training results are separate',()=>{
 const route=readFileSync(new URL('../src/specialization-routes.js',import.meta.url),'utf8');
 const page=readFileSync(new URL('../public/opleidingscentrum.html',import.meta.url),'utf8');
 assert.match(route,/app.get\('\/api\/training-specialty\/motard\/roster',requireUser/);
 assert.match(route,/canViewMotorInstructorRoster\(actor,roleIds\)/);
 assert.match(route,/now-data\.verifiedAt<=60000/);
 assert.doesNotMatch(route,/now-data\.verifiedAt<24\*3600000/);
 assert.match(route,/getBelgiumPdDisplayRoles\(\)/);
 assert.match(route,/motorInstructorRosterFromRoles\(personnel.data,roles\)/);
 assert.match(route,/qualificationsChanged:false,discordRolesChanged:false/);
 assert.match(page,/id="motorRosterPanel"/);
 assert.match(page,/hasMotorRoster=await loadMotorRoster\(\)/);
 assert.doesNotMatch(page,/Motor-opleiding automatisch geslaagd/);
});

test('MOTARD uitstroom is apart gated and reasons distinguish the two exit types',()=>{
 const env={BPD_ENABLE_PERSONNEL_SPECIALTIES:'true',BPD_ENABLE_PERSONNEL_SPECIALTY_WRITES:'true'};
 assert.equal(motorExitEnabled(env),false);
 assert.equal(motorExitEnabled({...env,BPD_ENABLE_MOTARD_LIFECYCLE:'true'}),true);
 assert.equal(motorExitEnabled({BPD_ENABLE_MOTARD_LIFECYCLE:'true'}),false);
 for(const kind of ['voluntary','dismissed']){
  const reason='Bevoegde instructeur heeft de uitstroom gecontroleerd';
  const decision=cleanMotorExit({kind,reason,expectedRevision:0});
  assert.equal(decision.kind,kind);
  assert.match(decision.reason,kind==='voluntary'?/^Ontslag op eigen verzoek/:/^Ontslagen uit MOTARD/);
  assert.throws(()=>cleanMotorExit({kind,reason:'kort',expectedRevision:0}));
  assert.throws(()=>cleanMotorExit({kind,reason,expectedRevision:-1}));
  assert.throws(()=>cleanMotorExit({kind,reason,expectedRevision:0,dept:'brandweer'}));
 }
 assert.throws(()=>cleanMotorExit({kind:'promotion',reason:'Een voldoende lange motivering',expectedRevision:0}));
});
test('MOTARD exit requires live scoped proof, active unique police subjects and no self/peer-instructor changes',()=>{
 const live={verified:true,status:'ok',roleIds:[MOTOR_INSTRUCTOR_DISCORD_ID]};
 const target={verified:true,status:'ok',roleIds:[byStatus('Ja')]};
 const item={source:'manual',value:'RESTRICTED'};
 const subject=roster[1];
 assert.equal(canManageMotorExit(actor,subject,roster,live,target,item),true);
 assert.equal(canManageMotorExit(actor,subject,roster,{...live,verified:false},target,item),false);
 assert.equal(canManageMotorExit(actor,subject,roster,live,{...target,verified:false},item),false);
 assert.equal(canManageMotorExit(actor,subject,roster,{...live,roleIds:[byStatus('Ja')]},target,item),false);
 assert.equal(canManageMotorExit(actor,subject,roster,live,{...target,roleIds:[MOTOR_INSTRUCTOR_DISCORD_ID]},item),false);
 assert.equal(canManageMotorExit(actor,subject,roster,live,target,{source:'manual',value:'INSTRUCTEUR'}),false);
 assert.equal(canManageMotorExit(actor,subject,roster,live,target,{source:'manual',value:'Nee'}),false);
 assert.equal(canManageMotorExit(actor,roster[0],roster,live,target,item),false);
 assert.equal(canManageMotorExit(actor,roster[3],roster,live,target,item),false);
 assert.equal(canManageMotorExit(actor,subject,[...roster,subject],live,target,item),false);
 assert.equal(canManageMotorExit({...actor,portalDeveloperReadOnly:true},subject,roster,live,target,item),false);
 assert.equal(canManageMotorExit({...actor,portalTechnicalMode:true},subject,roster,live,target,item),false);
 assert.equal(motorExitCurrent({source:'manual',value:'Nee'},[byStatus('Ja')]),null);
 assert.equal(motorExitCurrent({source:'google-sheets',value:'Ja'},[byStatus('Stage')]),'Stage');
});
test('Exit transaction writes only the MOTARD ledger and audited personnel activity',()=>{
 const route=readFileSync(new URL('../src/specialization-routes.js',import.meta.url),'utf8');
 const block=route.slice(route.indexOf("app.post('/api/training-specialty/motard/roster/:discordId/exit'"),route.indexOf('async function subject(req)'));
 assert.match(block,/canManageMotorExit/);
 assert.match(block,/state\.revision!==proposal\.expectedRevision/);
 assert.match(block,/values\.Motor=\{value:'Nee',source:'manual'\}/);
 assert.match(block,/exitKind:proposal\.kind/);
 assert.match(block,/PERSONNEL_ACTIVITY_COLLECTION/);
 assert.match(block,/personnelStatusChanged:false,discordRoleChanged:false/);
 const page=readFileSync(new URL('../public/opleidingscentrum.html',import.meta.url),'utf8');
 assert.match(page,/data\.lifecycleEnabled===true&&person\.canExit===true/);
 assert.match(page,/Ontslag op eigen verzoek/);
 assert.match(page,/Ontslaan uit MOTARD/);
});

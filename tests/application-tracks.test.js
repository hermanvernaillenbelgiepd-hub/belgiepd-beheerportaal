import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {APPLICATION_TRACKS,APPLICATION_DEPARTMENTS,applicationTrack,
 trackForApplication,policeTrackEligibility,canManageTrack,
 isCentralApplicationAuthority,cleanOpeningChange}
 from '../src/application-tracks-policy.js';
import {applicationKey,cleanServiceApplication} from '../src/service-applications-policy.js';
const id='298799630458552323',now='Eerste Inspecteur';
const person={dept:'politie',personId:id,call:'505',rank:now,status:'Actief'};
const policeOfficer={uid:'discord:'+id,discordId:id,role:'officierenkader',
 departments:['politie'],departmentRoles:{politie:'officierenkader'},
 discordPoliceRank:'officierenkader'};
const corps={...policeOfficer,role:'korpsleiding',
 departmentRoles:{politie:'korpsleiding'},discordPoliceRank:'korpsleiding'};
const source=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');

test('Every requested service and police specialization has one independent closed-by-default track',()=>{
 assert.deepEqual(new Set(APPLICATION_TRACKS.map(x=>x.id)).size,13);
 assert.deepEqual(new Set(APPLICATION_DEPARTMENTS),new Set(['ambulance','brandweer','depannage','burger','politie']));
 for(const id of ['politie_motard','politie_k9','politie_rago','politie_dispatch',
  'politie_ae','politie_lrd','politie_radio_bm','politie_signalisatie',
  'politie_to','ambulance','brandweer','depannage','burger'])assert.ok(applicationTrack(id));
 assert.equal(applicationTrack('politie_arts'),null);
 assert.equal(trackForApplication('politie','ambulance'),null);
 assert.equal(applicationKey('politie_to',id),'politie_to_'+id);
 assert.equal(applicationKey('politie',id),null);
 assert.equal(applicationKey('burger',id),'burger_'+id);
 const candidate=cleanServiceApplication({department:'politie',track:'politie_to',motivation:'x'.repeat(60)});
 assert.equal(candidate.track,'politie_to');
 assert.throws(()=>cleanServiceApplication({department:'brandweer',track:'politie_to',motivation:'x'.repeat(60)}));
});

test('Police specialization applications require a unique active verified police member',()=>{
 assert.deepEqual(policeTrackEligibility('politie_motard',id,[person]),{allowed:true});
 assert.equal(policeTrackEligibility('politie_k9',id,[]).allowed,false);
 assert.equal(policeTrackEligibility('politie_lrd',id,[person,{...person}]).allowed,false);
 assert.equal(policeTrackEligibility('politie_radio_bm',id,[{...person,lifecycleState:'archived'}]).allowed,false);
 assert.equal(policeTrackEligibility('politie_ae',id,[{...person,status:'ONTSLAG'}]).allowed,false);
 assert.equal(policeTrackEligibility('ambulance',id,[]).allowed,true);
});
test('TO alone requires both 1-INP official rank and 500-reeks call',()=>{
 assert.equal(policeTrackEligibility('politie_to',id,[person]).allowed,true);
 for(const wrong of [
  {...person,call:'409'}, {...person,call:'600'},
  {...person,rank:'Inspecteur'}, {...person,call:'515',rank:'Aspirant Inspecteur'}
 ])assert.equal(policeTrackEligibility('politie_to',id,[wrong]).allowed,false);
 assert.equal(policeTrackEligibility('politie_motard',id,[{...person,call:'201',rank:'Agent'}]).allowed,true);
});

test('Police officer/corps only in their own service can operate specialist openings',()=>{
 assert.equal(canManageTrack(policeOfficer,'politie_motard',[person]),true);
 assert.equal(canManageTrack(corps,'politie_to',[person]),true);
 assert.equal(canManageTrack({...policeOfficer,discordPoliceRank:null},'politie_to',[person]),false);
 assert.equal(canManageTrack({...policeOfficer,discordPoliceRank:null},'ambulance',[]),null);
 assert.equal(canManageTrack({...policeOfficer,departmentRoles:{politie:'basiskader'}},'politie_to',[person]),false);
 assert.equal(canManageTrack({...policeOfficer,portalDeveloperReadOnly:true},'politie_to',[person]),false);
 assert.equal(canManageTrack({...policeOfficer,uid:'discord:'+id+'0'},'politie_to',[person]),false);
 assert.equal(canManageTrack(policeOfficer,'ambulance',[person]),true);
 assert.equal(canManageTrack(policeOfficer,'burger',[person]),true);
 const raad={uid:'discord:'+id,discordId:id,departments:['burger'],
   role:'basiskader',departmentRoles:{burger:'basiskader'},citizenCouncilVerified:true};
 assert.equal(canManageTrack(raad,'burger',[]),true);
 assert.equal(canManageTrack({...raad,citizenCouncilVerified:false},'burger',[]),false);
});
test('Opening changes require a real known track, bool, revision and audited motivation',()=>{
 assert.deepEqual(cleanOpeningChange({track:'politie_to',open:true,expectedRevision:0,
   reason:'Nieuwe selectieperiode'}),{track:'politie_to',open:true,expectedRevision:0,
   reason:'Nieuwe selectieperiode'});
 for(const x of [
  {track:'unknown',open:true,expectedRevision:0,reason:'voldoende reden'},
  {track:'burger',open:'true',expectedRevision:0,reason:'voldoende reden'},
  {track:'burger',open:true,expectedRevision:-1,reason:'voldoende reden'},
  {track:'burger',open:true,expectedRevision:0,reason:'kort'},
  {track:'burger',open:true,expectedRevision:0,reason:'Voldoende reden',grant:true}
 ])assert.throws(()=>cleanOpeningChange(x));
});
test('No opening action can bypass the trusted FiveM technical gate or create personnel',()=>{
 const routes=source('src/service-applications-routes.js');
 const ui=source('public/sollicitatiebeheer.html'),home=source('public/index.html');
 assert.match(routes,/if\(!await trackOpen\(db,track\.id\)\)/);
 assert.match(routes,/if\(!isOpen\(opening\.data\(\)\)\)/);
 assert.match(routes,/APP(LICATION_OPENINGS_COLLECTION)/);
 assert.match(routes,/cleanOpeningChange\(req\.body\)/);
 assert.match(routes,/personnelRightsChanged:false,discordRolesChanged:false/);
 assert.match(routes,/policeTrackEligibility\(track\.id,id,source\.data\)/);
 assert.match(ui,/openingToggle/);
 assert.match(home,/href="\/sollicitatiecentrum\.html"/);
});

test('Central backup control requires current verified officer/corps role and signed Police identity',()=>{
 assert.equal(isCentralApplicationAuthority(policeOfficer),true);
 assert.equal(isCentralApplicationAuthority(corps),true);
 for(const unauthorized of [
  {...policeOfficer,discordPoliceRank:null},
  {...policeOfficer,uid:'discord:'+id+'0'},
  {...policeOfficer,departmentRoles:{politie:'middenkader'}},
  {...policeOfficer,portalDeveloperReadOnly:true},
  {...policeOfficer,portalTechnicalMode:true},
  {...policeOfficer,departments:['ambulance']}
 ])assert.equal(isCentralApplicationAuthority(unauthorized),false);
 assert.equal(canManageTrack(policeOfficer,'ambulance',[]),true);
 assert.equal(canManageTrack(policeOfficer,'brandweer',[]),true);
 assert.equal(canManageTrack(policeOfficer,'depannage',[]),true);
 assert.equal(canManageTrack(policeOfficer,'burger',[]),true);
});

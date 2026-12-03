import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {nextPromotionRank,recommendedPromotionCall,validatePromotionDecision}
 from '../src/police-promotion-routes.js';
import {automaticPoliceSpecialties} from '../src/specialization-policy.js';
import {policeSubjectGradeOption,POLICE_RANK_CHOICES,
  allowedPoliceGradeChoices,canChangePoliceGrade} from '../src/personnel-rank-policy.js';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('a promotion recommends the immediate next police grade',()=>{
 assert.equal(nextPromotionRank('Aspirant Inspecteur'),'Inspecteur');
 assert.equal(nextPromotionRank('Inspecteur'),'Eerste Inspecteur');
 assert.equal(nextPromotionRank('Eerste Hoofdinspecteur'),'Aspirant Commissaris');
 assert.equal(nextPromotionRank('Aspirant Commissaris'),null);
 assert.equal(nextPromotionRank('Onbekend'),null);
});
test('the suggestion chooses a grade-compatible free callsign without reserving it',()=>{
 assert.equal(recommendedPromotionCall('Inspecteur',new Set()),400);
 assert.equal(recommendedPromotionCall('Inspecteur',new Set([400,410,420])),430);
 assert.equal(recommendedPromotionCall('Aspirant Inspecteur',new Set([300,310])),320);
 assert.equal(recommendedPromotionCall('Hoofdinspecteur',new Set([700])),710);
 assert.equal(recommendedPromotionCall('Inspecteur',new Set(
  Array.from({length:100},(_,i)=>400+i))),null);
});
test('approval cannot use a callsign from the wrong grade or 900/910',()=>{
 assert.deepEqual(validatePromotionDecision({
  decision:'approve',newRank:'Inspecteur',newCall:'400',
  reason:'Goedgekeurd na grondige beoordeling van het voorstel'
 }),{decision:'approve',newRank:'Inspecteur',newCall:'400',number:400,
  reason:'Goedgekeurd na grondige beoordeling van het voorstel'});
 assert.throws(()=>validatePromotionDecision({decision:'approve',
  newRank:'Inspecteur',newCall:'500',
  reason:'Goedgekeurd na grondige beoordeling van het voorstel'}),/bijpassend/);
 assert.throws(()=>validatePromotionDecision({decision:'approve',
  newRank:'Aspirant Commissaris',newCall:'900',
  reason:'Goedgekeurd na grondige beoordeling van het voorstel'}),/bijpassend/);
 assert.equal(validatePromotionDecision({decision:'reject',
  reason:'Afgewezen na zorgvuldige beoordeling van het personeelsdossier'}).decision,'reject');
});
test('an Inspector automatically gets Semi-ano. from callsign unless a manual restriction overrides',()=>{
 const base={dept:'politie',call:'400'};
 assert.equal(automaticPoliceSpecialties({...base,call:'316'})['Semi-ano.'],undefined);
 assert.equal(automaticPoliceSpecialties(base)['Semi-ano.'],'Ja');
 const policy=read('src/specialization-policy.js');
 assert.match(policy,/savedManual\(saved\)\?saved/);
 assert.match(policy,/\.\.\.\(call>=400\?\{'Semi-ano\.':'Ja'\}/);
});
test('police proposal submission, audit and approval are linked by the SAME original entry',()=>{
 const manager=read('src/management-routes.js');
 const approval=read('src/police-promotion-routes.js');
 assert.match(manager,/proposalStatus:'pending'/);
 assert.match(manager,/POLICE_PROMOTION_PROPOSALS/);
 assert.match(approval,/const caseRef=caseRoot\.collection\('entries'\)\.doc\(id\)/);
 assert.match(approval,/tx\.update\(caseRef,\{proposalStatus:status/);
 assert.match(approval,/source:'approved-promotion-proposal'/);
 assert.match(approval,/tx\.set\(editRef,\{dept:'politie'/);
 assert.match(approval,/releasePreparedCallClaims\(tx,release/);
 assert.match(approval,/approvedRankEdit:true/);
 assert.match(approval,/canChangePoliceGrade\(req\.bpd,person\)/);
 assert.match(approval,/current\.get\('status'\)!=='pending'/);
 assert.match(approval,/newHold\?\.exists/);
 assert.match(approval,/!allowed\.includes\(input\.newRank\)/);
 assert.doesNotMatch(approval,/discordRolesChanged:true/);
});
test('manual decision is effective by default, historical import remains explicitly selectable',()=>{
 const p=read('public/personeelsbeheer.html');
 assert.match(p,/<option value="effective">Nieuwe beslissing/);
 assert.match(p,/\$\('staffMovementMode'\)\.value='effective'/);
 assert.match(p,/\$\('staffMovementMode'\)\.value==='effective'/);
 assert.match(p,/\/api\/personnel\/politie\/.*rank-change/);
 assert.match(p,/\/api\/police-promotions\/suggestion/);
});
test('notifications has the actionable approvals and role selection',()=>{
 const html=read('public/meldingen.html');
 assert.match(html,/id="policePromotionPanel"/);
 assert.match(html,/loadPolicePromotions/);
 assert.match(html,/Promotie goedkeuren/);
 assert.match(html,/Voorstel afwijzen/);
 assert.match(html,/\/api\/police-promotions\/pending/);
 assert.match(html,/\/api\/police-promotions\/.*\/decision/);
 const start=html.indexOf('<script type="module">');
 const end=html.indexOf('</script><script defer',start);
 assert.ok(start>0&&end>start,'Expected module script in notifications');
 const script=html.slice(start+'<script type="module">'.length,end);
 const checked=spawnSync(process.execPath,['--input-type=module','--check'],{
  input:script,encoding:'utf8',timeout:10000});
 assert.equal(checked.status,0,checked.stderr);
});

test('a new effective movement never silently skips next-free number suggestion',()=>{
 const ui=read('public/personeelsbeheer.html');
 const start=ui.indexOf('async function suggestPromotionCall(');
 const end=ui.indexOf("$('staffMovementNewRank').addEventListener",start);
 assert.ok(start>0&&end>start);
 const suggestion=ui.slice(start,end);
 assert.doesNotMatch(suggestion,/person\.canChangeRank\s*!==\s*true/);
 assert.match(suggestion,/\/api\/police-promotions\/suggestion/);
 assert.match(suggestion,/result\.call===null/);
 assert.match(suggestion,/field\.value=String\(result\.call\)/);
 assert.match(suggestion,/Automatisch voorstellen mislukt/);
 assert.match(ui,/id="staffMovementCallSuggestion"/);
 assert.match(ui,/id="staffMovementCallRefresh"/);
 assert.match(ui,/Voorgesteld vrij roepnummer/);
 assert.match(ui,/grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
 const route=read('src/police-promotion-routes.js');
 assert.match(route,/mayWriteManagement\(req\.bpd,'politie','personeelsbeweging'\)/);
 assert.match(route,/canReadPersonnelSubject\(req\.bpd,person\)/);
 assert.match(route,/const effectiveAuthorized=canChangePoliceGrade/);
});

test('degradation to Agent proposes the next free permanent 2xx callsign',()=>{
 assert.equal(recommendedPromotionCall('Agent',new Set()),200);
 assert.equal(recommendedPromotionCall('Agent',new Set([200])),210);
 assert.equal(recommendedPromotionCall('Agent',new Set(
   Array.from({length:10},(_,i)=>200+10*i))),205);
 assert.equal(recommendedPromotionCall('Agent',new Set(
   [...Array.from({length:10},(_,i)=>200+10*i),
    ...Array.from({length:10},(_,i)=>205+10*i)])),201);
 assert.equal(recommendedPromotionCall('Agent',new Set(
   Array.from({length:100},(_,i)=>200+i))),null);
 // Temporary 1xx numbers must never be suggested for effective demotion.
 assert.equal(recommendedPromotionCall('Agent',new Set(
   Array.from({length:100},(_,i)=>200+i))),null);
});
test('the manual effective movement recommends an adjacent grade in either direction',()=>{
 const ui=read('public/personeelsbeheer.html');
 assert.match(ui,/const adjacent=POLICE_GRADE_SEQUENCE\[current\+\(kind==='Promotie'\?1:-1\)\]/);
 assert.match(ui,/\$\('staffMovement'\)\.onchange=\(\)=>\{/);
 assert.match(ui,/\$\('staffMovementNewCall'\)\.value='';\s*updateStaffMovementFields\(\)/);
 assert.match(ui,/tientallen, vijftallen, daarna overige nummers/);
 const route=read('src/police-promotion-routes.js');
 assert.match(route,/const hundreds=rank==='Agent'\?\[2\]:option\.hundreds/);
 assert.match(route,/wanted\.grade===current\.grade/);
 assert.doesNotMatch(route,/wanted\.grade<=current\.grade/);
});

test('3xx police personnel with a legacy long rank name can propose a 4xx promotion',()=>{
 const person={dept:'politie',rank:'Aspirant Inspecteur van Politie (A-INP)',call:'316'};
 const current=policeSubjectGradeOption(person);
 assert.equal(current?.grade,1);
 assert.equal(current?.rank,'Aspirant Inspecteur');
 assert.equal(nextPromotionRank(current.rank),'Inspecteur');
 assert.equal(recommendedPromotionCall('Inspecteur',new Set()),400);
 assert.equal(policeSubjectGradeOption({...person,rank:'Inspecteur'}),null,
   'A canonical rank conflicting with the official callsign must fail closed');
 assert.equal(policeSubjectGradeOption({...person,call:'900'}),null,
   'Protected 900 is not a valid promotion source');
 const officer={uid:'discord:111111111111111111',discordId:'111111111111111111',
  role:'officierenkader',departments:['politie'],
  departmentRoles:{politie:'officierenkader'},discordPoliceRank:'officierenkader'};
 assert.ok(allowedPoliceGradeChoices(officer).includes('Inspecteur'));
 assert.ok(!allowedPoliceGradeChoices(officer).includes('Aspirant Commissaris'));
 assert.equal(POLICE_RANK_CHOICES[1].rank,'Aspirant Inspecteur');
});
test('legacy-grade normalization is shared by proposals, previews and approvals',()=>{
 const policy=read('src/personnel-rank-policy.js');
 const manager=read('src/management-routes.js');
 const routes=read('src/police-promotion-routes.js');
 assert.match(policy,/export function policeSubjectGradeOption/);
 assert.match(manager,/const currentPoliceGrade=proposalType\?policeSubjectGradeOption\(subject\):null/);
 assert.match(routes,/const current=policeSubjectGradeOption\(person\),wanted=policeRankByName\(rank\)/);
 assert.match(routes,/const before=policeSubjectGradeOption\(person\),after=policeRankByName\(input\.newRank\)/);
 const ui=read('public/personeelsbeheer.html');
 assert.match(ui,/function currentPoliceGradeIndex\(person\)/);
 assert.match(ui,/const idx=currentPoliceGradeIndex\(selected\)/);
 assert.match(ui,/const before=currentPoliceGradeIndex\(person\),\s*after=POLICE_GRADE_SEQUENCE\.indexOf\(newRank\)/);
 const names=['Agent','Aspirant Inspecteur','Inspecteur','Eerste Inspecteur',
  'Aspirant Hoofdinspecteur','Hoofdinspecteur','Eerste Hoofdinspecteur'];
 const start=ui.indexOf('function currentPoliceGradeIndex(person)');
 const end=ui.indexOf('function updateStaffCaseFields(){',start);
 assert.ok(start>0&&end>start);
 const lookup=Function('POLICE_GRADE_SEQUENCE','rankChoices',
   ui.slice(start,end)+';return currentPoliceGradeIndex;')(names,names);
 assert.equal(lookup({dept:'politie',rank:'Aspirant Inspecteur van Politie (A-INP)',call:'316'}),1);
 assert.equal(names[lookup({dept:'politie',rank:'Aspirant Inspecteur van Politie (A-INP)',call:'316'})+1],'Inspecteur');
 assert.equal(lookup({dept:'politie',rank:'Aspirant Inspecteur van Politie (A-INP)',call:'900'}),-1);
});

test('verified Police Officierenkader can process a lower-rank 316 movement',()=>{
 const officerId='111111111111111111';
 const officer={uid:'discord:'+officerId,discordId:officerId,
  role:'officierenkader',departments:['politie'],
  departmentRoles:{politie:'officierenkader'},
  dossierNativeDepartments:['politie'],dossierAllowedDepartments:['politie'],
  discordPoliceRank:'officierenkader'};
 const subject={dept:'politie',personId:'222222222222222222',
  rank:'Aspirant Inspecteur van Politie (A-INP)',call:'316'};
 assert.equal(canChangePoliceGrade(officer,subject),true);
 assert.equal(allowedPoliceGradeChoices(officer).includes('Inspecteur'),true);
 const insufficient={...officer,discordPoliceRank:null};
 assert.equal(canChangePoliceGrade(insufficient,subject),false,
  'A saved portal role alone is insufficient without Discord verification');
 const self={...subject,personId:officerId};
 assert.equal(canChangePoliceGrade(officer,self),false);
});

test('effective promotion submits to server even if an overview permission flag was stale',()=>{
 const ui=read('public/personeelsbeheer.html');
 const from=ui.indexOf("$('staffCaseForm').onsubmit=async event=>");
 const until=ui.indexOf("$('staffCaseForm').",from+35);
 const flow=ui.slice(from,until>from?until:from+11000);
 assert.ok(flow.includes("await request('/api/personnel/politie/'"));
 assert.doesNotMatch(flow,/person\.canChangeRank\s*!==\s*true/);
 assert.match(flow,/if\(person\.dept!=='politie'\|\|!rankChangesEnabled\)/);
});
test('a technically switched operational Police leader retains only independently verified rank power',async()=>{
 const {canChangePoliceGrade,allowedPoliceGradeChoices,verifiedPoliceRankAuthority}=
   await import('../src/personnel-rank-policy.js');
 const person={dept:'politie',personId:'222222222222222222',
   call:'316',rank:'Aspirant Inspecteur van Politie (A-INP)'};
 const source={uid:'discord:111111111111111111',
   discordId:'111111111111111111',role:'beheerder',
   operationalRole:'korpsleiding',
   departments:['politie'],departmentRoles:{politie:'korpsleiding'},
   operationalDepartmentRoles:{politie:'korpsleiding'},
   portalTechnicalMode:true,profileTechnicalAvailable:true,
   dossierNativeDepartments:['politie'],dossierAllowedDepartments:['politie'],
   discordPoliceRank:'korpsleiding',boardPersonnelAdmin:true};
 assert.equal(verifiedPoliceRankAuthority(source),'korpsleiding');
 assert.equal(canChangePoliceGrade(source,person),true);
 assert.ok(allowedPoliceGradeChoices(source).includes('Aspirant Commissaris'));
 assert.equal(canChangePoliceGrade({...source,discordPoliceRank:null},person),false);
 assert.equal(canChangePoliceGrade({...source,operationalRole:'beheerder'},person),false);
 assert.equal(canChangePoliceGrade({...source,profileTechnicalAvailable:false},person),false);
 const officer={...source,operationalRole:'officierenkader',
   operationalDepartmentRoles:{politie:'officierenkader'},
   discordPoliceRank:'officierenkader'};
 assert.equal(canChangePoliceGrade(officer,person),true);
 assert.ok(!allowedPoliceGradeChoices(officer).includes('Aspirant Commissaris'));
 assert.equal(canChangePoliceGrade({...source,discordId:person.personId,
   uid:'discord:'+person.personId},person),false);
});

test('Sander 485 has a real rank selector, and 5xx number preview is not a write grant',()=>{
 const ui=read('public/personeelsbeheer.html');
 assert.match(ui,/<select id="staffMovementGradeSelect"/);
 assert.match(ui,/id="staffMovementCustomRankField" hidden/);
 assert.match(ui,/const POLICE_GRADE_SEQUENCE=Object\.freeze/);
 assert.match(ui,/const options=effectivePoliceGradeChoices\(selected,kind\)/);
 assert.match(ui,/select\.replaceChildren\(option\('','Kies nieuwe graad…'\)/);
 assert.match(ui,/select\.required=grades&&effective/);
 assert.match(ui,/gradeField\.required=grades&&!effective/);
 assert.match(ui,/\$\('staffMovementGradeSelect'\)\.addEventListener\('change'/);
 assert.match(ui,/const before=currentPoliceGradeIndex\(person\),\s*after=POLICE_GRADE_SEQUENCE\.indexOf\(newRank\)/);
 const grades=['Agent','Aspirant Inspecteur','Inspecteur','Eerste Inspecteur',
  'Aspirant Hoofdinspecteur','Hoofdinspecteur','Eerste Hoofdinspecteur','Aspirant Commissaris'];
 const start=ui.indexOf('function currentPoliceGradeIndex(person)');
 const end=ui.indexOf('function updateStaffCaseFields()',start);
 assert.ok(start>0&&end>start);
 const evaluate=Function('POLICE_GRADE_SEQUENCE','rankChoices',ui.slice(start,end)+
  ';return {currentPoliceGradeIndex,effectivePoliceGradeChoices};');
 const {currentPoliceGradeIndex,effectivePoliceGradeChoices}=evaluate(grades,grades.slice(0,7));
 const person={dept:'politie',rank:'Inspecteur van Politie (INP)',call:'485'};
 assert.equal(currentPoliceGradeIndex(person),2);
 const promotions=effectivePoliceGradeChoices(person,'Promotie');
 assert.equal(promotions[0],'Eerste Inspecteur');
 assert.ok(promotions.includes('Hoofdinspecteur'));
 assert.ok(!promotions.includes('Aspirant Inspecteur'));
 assert.deepEqual(effectivePoliceGradeChoices({dept:'politie',
   rank:'Aspirant Inspecteur van Politie (A-INP)',call:'316'},'Degradatie'),['Agent']);
 const noPreviewRights=evaluate(grades,[]);
 assert.equal(noPreviewRights.effectivePoliceGradeChoices(person,'Promotie')[0],
   'Eerste Inspecteur');
 assert.equal(recommendedPromotionCall('Eerste Inspecteur',new Set()),500);
 assert.equal(recommendedPromotionCall('Eerste Inspecteur',new Set([500])),510);
 assert.equal(recommendedPromotionCall('Eerste Inspecteur',new Set(
  Array.from({length:10},(_,i)=>500+i*10))),505);
 const route=read('src/police-promotion-routes.js');
 assert.match(route,/const effectivePermitted=effectiveAuthorized&&choices\.includes\(rank\)/);
 assert.match(route,/!effectivePermitted&&\(!managementAuthorized\|\|wanted\.grade>6\)/);
 assert.match(route,/effectiveAuthorizationVerified:effectivePermitted/);
});
test('the real personnel module script parses after the select replaces the datalist',()=>{
 const html=read('public/personeelsbeheer.html');
 const sections=[...html.matchAll(/<script[^>]*type="module"[^>]*>([\s\S]*?)<\/script>/g)];
 assert.ok(sections.length,'Personnel page must have a module script');
 for(const match of sections){
  if(!match[1].trim())continue;
  const parsed=spawnSync(process.execPath,['--input-type=module','--check'],{
   input:match[1],encoding:'utf8',timeout:10000});
  assert.equal(parsed.status,0,parsed.stderr);
 }
});

test('Promotion archive and post-commit confirmation preserve both dossier and decision',()=>{
 const route=read('src/police-promotion-routes.js'),ui=read('public/meldingen.html');
 assert.match(route,/promotionOriginalGradeMatches/);
 assert.match(route,/rosterConfirmed=updated.rank===result.rank/);
 assert.match(route,/tx.update\(lifeRef,\{reentryCall:input.newCall\}\)/);
 assert.ok(route.includes("where('status','in',['approved','rejected'])"));
 assert.ok(route.includes('decisionSupplements:supplements'));
 assert.ok(ui.includes('window.location.assign(dossier.href)'));
 assert.ok(ui.includes('policePromotionArchive'));
});

test('Informational notice archives preserve pending action and use scoped server read receipts',()=>{
 const ui=read('public/meldingen.html');
 assert.ok(ui.includes("notificationArchiveRow(list,card,x.state!=='pending'&&Boolean(x.readAt))"));
 assert.ok(ui.includes("notificationArchiveRow(root,item,Boolean(record.readAt))"));
 assert.ok(ui.includes("notificationArchiveRow(list,row,entry.status==='read')"));
 assert.ok(ui.includes("notificationArchiveRow(target,row,['uitgevoerd','gegeven'].includes(r.status)&&Boolean(r.readAt))"));
 const member=read('src/member-dashboard-routes.js'),calls=read('src/callsign-routes.js');
 assert.ok(member.includes("'/api/member/azls-function-notices/:id/read',memberIdentity"));
 assert.ok(member.includes("row.get('discordId')!==id"));
 assert.ok(calls.includes("new FieldPath('readBy',req.bpd.uid)"));
 assert.ok(calls.includes("'/api/callsigns/temporary-intakes/:id/read',requireUser"));
});

test('personal promotion decision notices are deduplicated and series scoped',async()=>{
 const {promotionNoticeRecipients,promotionNoticeVisible}=await import('../src/police-promotion-routes.js');
 const {SERIES_LEADERS}=await import('../src/training-request-policy.js');
 const leader=SERIES_LEADERS['01'][0],other=SERIES_LEADERS['02'][0];
 const subject='123456789012345678',submitter='223456789012345678';
 const person={dept:'politie',personId:subject,series:'01',call:'316',rank:'Aspirant Inspecteur',status:'ACTIEF'};
 const roster=[person,...[leader,other,submitter].map(personId=>({dept:'politie',personId,status:'ACTIEF'}))];
 const proposal={proposedByDiscordId:submitter};
 const approved=promotionNoticeRecipients(proposal,person,'approved',roster);
 assert.deepEqual(new Set(approved.map(x=>x.id)),new Set([leader,subject,submitter]));
 assert.deepEqual(new Set(promotionNoticeRecipients(proposal,person,'rejected',roster).map(x=>x.id)),new Set([leader,submitter]));
 assert.deepEqual(new Set(promotionNoticeRecipients(proposal,person,'supplement',roster).map(x=>x.id)),new Set([leader,submitter]));
 assert.equal(promotionNoticeRecipients({proposedByDiscordId:leader},person,'approved',roster).length,2);
 const actor=id=>({discordId:id,uid:'discord:'+id,departments:['politie']});
 const notice={recipientDiscordId:leader,recipientRole:'reekshoofd',subjectDiscordId:subject,series:'01',previousCall:'316',call:'400'};
 assert.equal(promotionNoticeVisible(actor(leader),notice,roster),true);
 assert.equal(promotionNoticeVisible(actor(other),notice,roster),false);
 assert.equal(promotionNoticeVisible(actor(leader),notice,[{...person,series:'02'},...roster.slice(1)]),false);
 assert.equal(promotionNoticeVisible({...actor(leader),portalDeveloperReadOnly:true},notice,roster),false);
 assert.equal(promotionNoticeVisible(actor(leader),{...notice,call:'920'},roster),false);
});
test('promotion inbox and navigation include private read receipts without decision privileges',()=>{
 const route=read('src/police-promotion-routes.js'),ui=read('public/meldingen.html'),nav=read('public/bpd-navigation.js');
 assert.ok(route.includes("collection(PROMOTION_NOTICES).doc(actor.discordId).collection('events')"));
 assert.ok(route.includes('stagePromotionNotices(tx,store'));
 assert.ok(ui.includes('loadPersonalPromotionNotices'));
 assert.ok(ui.includes('notificationArchiveRow(list,row,Boolean(p.readAt))'));
 assert.ok(nav.includes("queue.add('promotion-decision:'+x.id)"));
});

test('production promotion JSON middleware parses decisions and read receipts over HTTP',async()=>{
 const express=(await import('express')).default;
 const source=read('src/server.js');
 const parserLine=source.match(/^app\.use\('\/api\/police-promotions',express\.json\(\{limit:'8kb',strict:true\}\)\);$/m);
 assert.ok(parserLine,'Production must mount the scoped JSON parser');
 assert.ok(parserLine.index<source.indexOf('installPolicePromotionRoutes(app,'));
 const app=express();
 // Execute only the exact, statically matched production middleware registration.
 Function('app','express',parserLine[0])(app,express);
 app.post('/api/police-promotions/:id/decision',(req,res)=>{
  try{res.json(validatePromotionDecision(req.body))}catch(e){res.status(e.status||400).json({error:e.message})}
 });
 app.post('/api/police-promotions/read',(req,res)=>res.json({ids:req.body?.ids}));
 app.post('/api/police-promotions/:id/supplement',(req,res)=>res.json({note:req.body?.note}));
 const server=await new Promise(resolve=>{const listener=app.listen(0,'127.0.0.1',()=>resolve(listener))});
 try{
  const base='http://127.0.0.1:'+server.address().port+'/api/police-promotions';
  const post=async(path,body)=>{
   const response=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
   assert.equal(response.status,200);return response.json();
  };
  const reason='Gemotiveerde beslissing na beoordeling van het dossier.';
  assert.deepEqual(await post('/testproposal123/decision',{decision:'reject',reason}),{decision:'reject',reason});
  assert.equal((await post('/testproposal123/decision',{decision:'approve',newRank:'Inspecteur',newCall:'400',reason})).newCall,'400');
  assert.deepEqual(await post('/read',{ids:['testproposal123']}),{ids:['testproposal123']});
  assert.deepEqual(await post('/testproposal123/supplement',{note:'Aanvullende informatie'}),{note:'Aanvullende informatie'});
 }finally{server.closeAllConnections?.();await new Promise(resolve=>server.close(resolve))}
});

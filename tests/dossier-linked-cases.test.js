import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {verifiedColleagueLink,sameDayCategories,createColleagueLink,loadLinkedCaseEntries,validateLinkedObservationScore}
 from '../src/dossier-linked-cases.js';
const source=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const A='333333333333333333',B='444444444444444444',C='555555555555555555';
const people=[{personId:A,dept:'politie',name:'Primair',call:'450',rank:'Inspecteur'},
 {personId:B,dept:'politie',name:'Collega',call:'455',rank:'Inspecteur'},
 {personId:C,dept:'ambulance',name:'Verpleger',call:'AMB-01'}];
const actor={uid:'discord:111111111111111111',discordId:'111111111111111111',
 role:'officierenkader',departments:['politie'],
 departmentRoles:{politie:'officierenkader'},
 dossierAllowedDepartments:['politie'],dossierNativeDepartments:['politie']};
test('Gekoppelde collega moet uniek zijn, in dezelfde dienst, en leesbaar voor de actor',()=>{
 assert.equal(verifiedColleagueLink(B,'politie',A,people,actor,'observatie').personId,B);
 assert.equal(verifiedColleagueLink('', 'politie',A,people,actor,'observatie'),null);
 assert.throws(()=>verifiedColleagueLink(A,'politie',A,people,actor,'observatie'),/Ongeldige/);
 assert.throws(()=>verifiedColleagueLink(C,'politie',A,people,actor,'observatie'),/Geen dossierbevoegdheid/);
 assert.throws(()=>verifiedColleagueLink(B,'politie',A,people,actor,'sanctie'),/Ongeldige/);
 assert.throws(()=>verifiedColleagueLink(B,'politie',A,[...people,people[1]],actor,'observatie'),/Geen dossierbevoegdheid/);
});
test('Gekoppelde fiche ontvangt een indexverwijzing, geen extra score of weekrapportitem',()=>{
 const calls=[],db={collection:name=>({doc:id=>({
  collection:child=>({doc:entryId=>({path:name+'/'+id+'/'+child+'/'+entryId})})
 })})};
 const batch={create:(ref,data)=>calls.push({ref,data})};
 createColleagueLink(db,batch,{dept:'politie',primaryId:A,entryId:'AbCdEf01234567890123',
  type:'observatie',eventDate:'2026-11-19',colleague:people[1],at:'timestamp'});
 assert.equal(calls.length,1);
 assert.deepEqual(calls[0].data,{dept:'politie',sourceDiscordId:A,
  sourceEntryId:'AbCdEf01234567890123',type:'observatie',
  eventDate:'2026-11-19',createdAt:'timestamp'});
 assert.equal(sameDayCategories([{type:'observatie',eventDate:'2026-11-19'},
  {type:'algemene_notitie',eventDate:'2026-11-19'},
  {type:'sanctie',status:'verwijderd'}]).count,2);
 const ui=source('public/personeelsbeheer.html');
 assert.ok(ui.includes("item.linked===true"));
 assert.ok(ui.includes("row.linked===true"));
 assert.ok(ui.includes('scheduleDossierDateWarning()'));
 const api=source('src/registration-routes.js');
 assert.ok(api.includes("'/api/registrations/date-check'"));
});

test('Linked score follows the original including zero, without becoming an independent score',async()=>{
 const entryId='AbCdEf01234567890123';
 const link={dept:'politie',sourceDiscordId:A,sourceEntryId:entryId,type:'observatie'};
 const original={dept:'politie',subjectDiscordId:A,linkedColleagueId:B,type:'observatie',
   eventDate:'2026-11-19',details:'Gedeelde observatie',score:9};
 const db={collection:name=>({doc:()=>({collection:()=>name==='bpd_case_links'?
  {limit:()=>({get:async()=>({docs:[{id:entryId,data:()=>link}],size:1})})}:
  {doc:()=>({get:async()=>({exists:true,id:entryId,data:()=>original})})}})})};
 const get=async()=>(await loadLinkedCaseEntries(db,actor,people,'politie',B,['observatie'])).entries;
 for(const [input,expected] of [[9,9],[0,0],['10',10],[null,null],[11,null],['',null]]){
  original.score=input;
  const [row]=await get();
  assert.equal(row.linked,true);assert.equal(row.score,null);assert.equal(row.linkedScore,expected);
 }
 original.score=8;
 for(const score of [0,6,10]){
  original.linkedColleagueScore=score;
  const [row]=await get();
  assert.equal(row.score,score);
  assert.equal(row.linkedScore,score);
  assert.equal(row.linkedOwnScore,true);
  assert.equal(original.score,8);
  const {threeMonthObservationScore}=await import('../public/observation-score-trend.js');
  const summary=threeMonthObservationScore([row],{today:'2026-11-20'});
  assert.equal(summary.count,1);assert.equal(summary.average,score);
 }
 original.testRecord=true;
 assert.equal((await get())[0].testRecord,true);
 delete original.testRecord;
 delete original.linkedColleagueScore;
 assert.equal((await get())[0].score,null);
 original.retired={at:'2026-11-20T12:00:00Z'};assert.equal((await get()).length,0);
 const ui=source('public/personeelsbeheer.html');
 assert.ok(ui.includes('score:row.linked===true?row.linkedScore:row.score'));
 assert.ok(ui.includes('makeScoreBadge(row.linked===true?row.linkedScore:row.score)'));
});

test('Separate linked observation score is opt-in and requires a valid colleague and integer',()=>{
 assert.equal(validateLinkedObservationScore(undefined,people[1],'observatie',actor),null);
 for(const score of [0,5,10])assert.equal(validateLinkedObservationScore(score,people[1],'observatie',actor),score);
 for(const score of [-1,11,5.5,'6',true,'',{}])assert.throws(()=>validateLinkedObservationScore(score,people[1],'observatie',actor),/Ongeldige/);
 assert.throws(()=>validateLinkedObservationScore(6,null,'observatie',actor),/Ongeldige/);
 assert.throws(()=>validateLinkedObservationScore(6,people[1],'sanctie',actor),/Ongeldige/);
 assert.throws(()=>validateLinkedObservationScore(6,{personId:actor.discordId},'observatie',actor),/Ongeldige/);
 const ui=source('public/personeelsbeheer.html'),route=source('src/registration-routes.js');
 assert.ok(ui.includes('formalSeparateScore'));
 assert.ok(ui.includes('data.linkedColleagueScore=linked'));
 assert.ok(route.includes('validateLinkedObservationScore(raw?.linkedColleagueScore'));
 assert.ok(route.includes('...(linkedColleagueScore!==null?{linkedColleagueScore}:{}),'));
});

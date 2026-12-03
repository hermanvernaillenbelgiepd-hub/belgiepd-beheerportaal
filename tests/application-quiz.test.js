import {APPLICATION_TRACKS} from '../src/application-tracks-policy.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {publicApplicationQuestions,evaluateApplicationAnswers,cleanInteractiveApplication,
 TRAINING_REFUSAL_REASON,countIntroductionSentences,applicationReviewChoices} from '../src/application-quiz.js';

const departments=['politie','brandweer','ambulance','depannage','burger'];
test('each department exposes exactly eight questions but never answer keys or scoring',()=>{
 for(const department of departments){
  const payload=publicApplicationQuestions(department);
  assert.equal(payload.questions.length,8);
  assert.equal(new Set(payload.questions.map(q=>q.id)).size,8);
  assert.equal(payload.questions.every(q=>q.options.length===4),true);
  assert.equal(JSON.stringify(payload).includes('correctCount'),false);
  assert.equal(JSON.stringify(payload).includes('"correct"'),false);
  assert.equal(JSON.stringify(payload).includes('answerKey'),false);
 }
});
test('answers are validated and scored on server only',()=>{
 for(const department of departments){
  const questions=publicApplicationQuestions(department).questions;
  const answers=Object.fromEntries(questions.map(q=>[q.id,'A']));
  const result=evaluateApplicationAnswers(department,answers);
  assert.equal(result.total,8);
  assert.equal(result.answers.q1,'A');
  assert.ok(result.correctCount>=0&&result.correctCount<=8);
  for(const payload of [{...answers,q1:'X'},{...answers,q9:'A'},{}])
   assert.throws(()=>evaluateApplicationAnswers(department,payload));
 }
});
test('training willingness is an explicit boolean and refusal reason is deterministic',()=>{
 const quizAnswers=Object.fromEntries(publicApplicationQuestions('depannage').questions
  .map(q=>[q.id,'B']));
 const body={applicantName:'Test Kandidaat',applicantAge:25,
  introduction:'Ik woon in België. Ik werk graag samen. Ik luister naar anderen. Ik wil nieuwe dingen leren. Ik neem verantwoordelijkheid.',
  followsYoungerLeader:true,respectsHierarchy:true,experienceLevel:'none',
  experienceDetails:'',expectations:'',strengths:'',scenarioAnswer:'Ik bespreek de afspraken eerst met de ploeg en communiceer rustig met de speler.',quizAnswers,trainingWilling:false};
 let cleaned=cleanInteractiveApplication(body,'depannage');
 assert.equal(cleaned.trainingWilling,false);
 assert.equal(cleaned.quiz,null);
 assert.match(TRAINING_REFUSAL_REASON,/automatisch geweigerd/i);
 cleaned=cleanInteractiveApplication({...body,trainingWilling:true},'depannage');
 assert.equal(cleaned.trainingWilling,true);
 assert.throws(()=>cleanInteractiveApplication({...body,trainingWilling:null},'depannage'));
 assert.throws(()=>cleanInteractiveApplication({...body,applicantName:'x'},'depannage'));
 assert.throws(()=>cleanInteractiveApplication({...body,trainingWilling:true,quizAnswers:{}},'depannage'));
 assert.equal(cleanInteractiveApplication({applicantName:'Test Kandidaat',trainingWilling:false},'depannage').quiz,null);
});

test('Five-sentence presentation and age are validated; hierarchy answers are human-reviewed',()=>{
 const quizAnswers=Object.fromEntries(publicApplicationQuestions('depannage').questions
  .map(q=>[q.id,'B']));
 const body={trainingWilling:true,applicantName:'Roleplay Kandidaat',applicantAge:19,
  introduction:'Ik ben een nieuwe speler. Ik speel graag samen. Ik luister naar anderen. Ik kan rustig communiceren. Ik volg graag opleidingen.',
  followsYoungerLeader:false,respectsHierarchy:false,
  experienceLevel:'none',experienceDetails:'',expectations:'',strengths:'',scenarioAnswer:'Ik bespreek de afspraken eerst met de ploeg en communiceer rustig met de speler.',quizAnswers};
 assert.equal(countIntroductionSentences(body.introduction),5);
 const record=cleanInteractiveApplication(body,'depannage');
 assert.equal(record.applicantAge,19);
 assert.equal(record.followsYoungerLeader,false);
 assert.equal(record.respectsHierarchy,false);
 assert.equal(record.quiz.total,8);
 for(const invalid of [
  {...body,applicantAge:1.5},
  {...body,applicantAge:0},
  {...body,applicantAge:121},
  {...body,introduction:'Ik ben een speler. Ik leer veel. Ik werk graag samen.'},
  {...body,followsYoungerLeader:null},
  {...body,respectsHierarchy:undefined}
 ])assert.throws(()=>cleanInteractiveApplication(invalid,'depannage'));
 const refused=cleanInteractiveApplication({
  applicantName:'Roleplay Kandidaat',trainingWilling:false},'depannage');
 assert.equal(refused.applicantAge,null);
 assert.equal(refused.introduction,'');
 assert.equal(refused.quiz,null);
});

test('MOTARD uses distinct specialty questions without reinterpreting historical Police results',()=>{
 const original=publicApplicationQuestions('politie');
 const selected=publicApplicationQuestions('politie','politie_motard');
 assert.equal(original.version,'2026-11-v1');
 assert.equal(selected.version,'2026-12-motard-v1');
 assert.deepEqual(selected.questions.slice(0,4),original.questions.slice(0,4));
 assert.deepEqual(selected.questions.slice(4).map(q=>q.id),['m5','m6','m7','m8']);
 const oldAnswers=Object.fromEntries(original.questions.map(q=>[q.id,'A']));
 const newAnswers=Object.fromEntries(selected.questions.map(q=>[q.id,'A']));
 assert.throws(()=>evaluateApplicationAnswers('politie',oldAnswers,'politie_motard'));
 assert.throws(()=>evaluateApplicationAnswers('politie',newAnswers));
 assert.equal(evaluateApplicationAnswers('politie',newAnswers,'politie_motard').version,selected.version);
 assert.equal(evaluateApplicationAnswers('politie',oldAnswers).version,original.version);
 assert.equal(JSON.stringify(selected).includes('correctCount'),false);
});

test('every configured specialization has its own question series and historical police answers remain readable',()=>{
 const old=publicApplicationQuestions('politie');
 const specialized=APPLICATION_TRACKS.filter(t=>t.department==='politie');
 const seen=new Set();
 for(const track of specialized){
  const bank=publicApplicationQuestions('politie',track.id);
  assert.equal(bank.questions.length,8);
  assert.ok(bank.version!=='2026-11-v1');
  for(const question of bank.questions.slice(4)){
   assert.equal(seen.has(question.id),false);
   seen.add(question.id);
  }
  const oldAnswers=Object.fromEntries(old.questions.map(q=>[q.id,'D']));
  const historical=applicationReviewChoices('politie',track.id,{version:old.version,answers:oldAnswers});
  assert.equal(historical[4].question,old.questions[4].prompt);
  assert.equal(historical[4].answer,old.questions[4].options[3].label);
  const evaluated=evaluateApplicationAnswers('politie',Object.fromEntries(bank.questions.map(q=>[q.id,'A'])),track.id);
  assert.equal(applicationReviewChoices('politie',track.id,evaluated)[4].question,bank.questions[4].prompt);
 }
});
test('fictional open scenarios are present for the requested categories',()=>{
 for(const category of ['politie_ae','politie_k9','politie_to','brandweer','ambulance','depannage','burger']){
  const dept=category.startsWith('politie_')?'politie':category;
  const bank=publicApplicationQuestions(dept,category);
  assert.equal(typeof bank.scenario,'string');
  assert.match(bank.scenario,/FiveM|fictieve/);
  const body={trainingWilling:true,applicantName:'Roleplay Kandidaat',applicantAge:19,
   introduction:'Ik ben een nieuwe speler. Ik speel graag samen. Ik luister naar anderen. Ik kan rustig communiceren. Ik volg graag opleidingen.',
   followsYoungerLeader:true,respectsHierarchy:true,experienceLevel:'none',
   quizAnswers:Object.fromEntries(bank.questions.map(q=>[q.id,'A']))};
  assert.throws(()=>cleanInteractiveApplication(body,dept,category),/Scenarioantwoord/);
  const answer='Ik overleg eerst met de andere deelnemers zodat iedereen weet wat is afgesproken.';
  assert.deepEqual(cleanInteractiveApplication({...body,scenarioAnswer:answer},dept,category).scenario,{prompt:bank.scenario,answer});
 }
 assert.match(publicApplicationQuestions('burger','burger').scenario,/origineel FiveM-burgerscenario/);
 assert.equal(publicApplicationQuestions('politie','politie_motard').scenario,null);
});

test('randomized banks vary for every track, keep eight questions and preserve historical scoring',()=>{
 for(const track of APPLICATION_TRACKS){
  const variants=new Set();
  for(let i=0;i<20;i++){
   const payload=publicApplicationQuestions(track.department,track.id,true);
   assert.match(payload.version,/-v2$/);
   assert.equal(payload.questions.length,8);
   assert.equal(new Set(payload.questions.map(q=>q.id)).size,8);
   assert.ok(payload.questions.every(q=>q.options.length===4));
   assert.ok(!JSON.stringify(payload).includes('correctCount'));
   variants.add(payload.questions.map(q=>q.id).sort().join(','));
   const answers=Object.fromEntries(payload.questions.map(q=>[q.id,q.options[0].value]));
   const result=evaluateApplicationAnswers(track.department,answers,track.id);
   assert.equal(result.total,8);
   const review=applicationReviewChoices(track.department,track.id,result);
   assert.equal(review.length,8);
   for(const q of payload.questions){
    assert.ok(review.some(r=>r.question===q.prompt&&r.answer===q.options[0].label));
   }
   const invalid={...answers};delete invalid[payload.questions[0].id];invalid.fake='A';
   assert.throws(()=>evaluateApplicationAnswers(track.department,invalid,track.id));
  }
  assert.ok(variants.size>1,'Expected varied questions for '+track.id);
 }
});

test('randomized scenarios preserve exact server-owned prompt and reject cross-track references',async()=>{
 const {scenarioReviewCriteria}=await import('../src/application-quiz.js');
 const {applicationScenarioPrompts}=await import('../src/application-specialty-questions.js');
 for(const [category,prompts] of Object.entries(applicationScenarioPrompts)){
  const dept=category.startsWith('politie_')?'politie':category;
  assert.equal(prompts.length,3);
  assert.equal(new Set(prompts).size,3);
  const legacy=publicApplicationQuestions(dept,category);
  assert.equal(legacy.scenario,prompts[0]);
  const bank=publicApplicationQuestions(dept,category,true);
  assert.ok(bank.scenarioId.startsWith(category+'-v1-'));
  assert.ok(!Object.hasOwn(bank,'scenarioCriteria'));
  const base={trainingWilling:true,applicantName:'Roleplay Kandidaat',applicantAge:19,
   introduction:'Ik ben een nieuwe speler. Ik speel graag samen. Ik luister naar anderen. Ik kan rustig communiceren. Ik volg graag opleidingen.',
   followsYoungerLeader:true,respectsHierarchy:true,experienceLevel:'none',
   quizAnswers:Object.fromEntries(bank.questions.map(q=>[q.id,q.options[0].value])),
   scenarioAnswer:'Ik bespreek de afspraken eerst met alle betrokken spelers.'};
  for(let i=0;i<prompts.length;i++){
   const id=category+'-v1-'+(i+1);
   const record=cleanInteractiveApplication({...base,scenarioId:id},dept,category);
   assert.deepEqual(record.scenario,{id,prompt:prompts[i],answer:base.scenarioAnswer});
   assert.equal(scenarioReviewCriteria(dept,category,record.scenario).length,4);
  }
  assert.equal(cleanInteractiveApplication(base,dept,category).scenario.prompt,prompts[0]);
  assert.throws(()=>cleanInteractiveApplication({...base,scenarioId:'ander-v1-1'},dept,category),/Ongeldige scenarioreferentie/);
  assert.throws(()=>cleanInteractiveApplication({...base,scenarioId:category+'-v1-9'},dept,category),/Ongeldige scenarioreferentie/);
  assert.deepEqual(scenarioReviewCriteria(dept,category,{prompt:'onbekend'}),[]);
 }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {publicApplicationQuestions,evaluateApplicationAnswers,cleanInteractiveApplication,
 TRAINING_REFUSAL_REASON,countIntroductionSentences} from '../src/application-quiz.js';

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
  experienceDetails:'',expectations:'',strengths:'',quizAnswers,trainingWilling:false};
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
  experienceLevel:'none',experienceDetails:'',expectations:'',strengths:'',quizAnswers};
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

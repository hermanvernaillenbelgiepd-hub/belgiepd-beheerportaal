import test from 'node:test';
import assert from 'node:assert/strict';
import {publicApplicationQuestions,evaluateApplicationAnswers,cleanInteractiveApplication,
 TRAINING_REFUSAL_REASON} from '../src/application-quiz.js';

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

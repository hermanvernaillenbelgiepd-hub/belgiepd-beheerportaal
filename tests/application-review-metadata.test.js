import test from 'node:test';
import assert from 'node:assert/strict';
import {issueApplicationTimer,applicationElapsedSeconds,declaredApplicationAiUse} from '../src/application-review-metadata.js';

test('elapsed time is signed, bound to candidate and track, and fails safely',()=>{
 const start=new Date('2026-12-03T08:00:00Z'),at=new Date('2026-12-03T08:02:13Z');
 const track='politie_to',id='123456789012345678',secret='x'.repeat(32);
 const token=issueApplicationTimer(id,track,start,secret);
 assert.equal(applicationElapsedSeconds(token,id,track,at,secret),133);
 assert.equal(applicationElapsedSeconds(token,id,'politie_ae',at,secret),null);
 assert.equal(applicationElapsedSeconds(token,id+'9',track,at,secret),null);
 assert.equal(applicationElapsedSeconds(token,id,track,new Date(start-1),secret),null);
 assert.equal(applicationElapsedSeconds(token,id,track,new Date(+start+9*3600000),secret),null);
 assert.equal(applicationElapsedSeconds(token.replace(/^\d/, '9'),id,track,at,secret),null);
 assert.equal(applicationElapsedSeconds(null,id,track,at,secret),null);
 assert.equal(applicationElapsedSeconds(token,id,track,at,'y'.repeat(32)),null);
});
test('AI self-disclosure never interprets free text or caller claims as detection',()=>{
 for(const value of ['none','language','content'])assert.equal(declaredApplicationAiUse(value),value);
 for(const value of ['detected','',null,true,100])assert.equal(declaredApplicationAiUse(value),null);
});

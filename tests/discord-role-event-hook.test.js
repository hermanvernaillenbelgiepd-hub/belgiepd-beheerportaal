import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {verifySignedDiscordRoleEvent} from '../src/discord-role-event-hook.js';
import {createGuildSessionRoleResolver} from '../src/discord-session-roles.js';
import {verifyGuildAuthorizationRoles,invalidateGuildAuthorizationRoles}
 from '../src/discord-guild-authorization.js';
const guild='123456789012345678',id='298799630458552323',secret='only-for-tests-long-independent-event-secret';
const now=Date.parse('2026-11-30T14:00:00Z');
const sign=(payload,time=Math.floor(now/1000))=>{
 const rawBody=Buffer.from(JSON.stringify(payload));
 return {rawBody,timestamp:String(time),signature:'sha256='+
  createHmac('sha256',secret).update(String(time)+'.').update(rawBody).digest('hex'),
  secret,guildId:guild,now};
};
test('Only authenticated current-guild member events invalidate local role proofs',()=>{
 const event={event:'GUILD_MEMBER_UPDATE',guildId:guild,discordId:id};
 assert.deepEqual(verifySignedDiscordRoleEvent(sign(event)),
  {discordId:id,event:'GUILD_MEMBER_UPDATE'});
 assert.equal(verifySignedDiscordRoleEvent({...sign(event),signature:'sha256='+'0'.repeat(64)}),null);
 assert.equal(verifySignedDiscordRoleEvent({...sign(event),secret:'wrong-independent-but-valid-secret-value'}),null);
 assert.equal(verifySignedDiscordRoleEvent({...sign(event),guildId:'222222222222222222'}),null);
 assert.equal(verifySignedDiscordRoleEvent(sign(event,Math.floor(now/1000)-91)),null);
 assert.equal(verifySignedDiscordRoleEvent(sign({...event,roleIds:['111111111111111111']})),null);
 assert.equal(verifySignedDiscordRoleEvent(sign({...event,event:'GRANT_ADMIN'})),null);
 assert.equal(verifySignedDiscordRoleEvent({...sign(event),rawBody:Buffer.from('bad')}),null);
 assert.equal(verifySignedDiscordRoleEvent({...sign(event),secret:''}),null);
});
test('Authenticated event invalidates cached roles; outage cannot revive stale privileges',async()=>{
 let time=now,calls=0,mode='ok',roles=['111111111111111111'];
 const resolve=createGuildSessionRoleResolver({
  now:()=>time,verify:async()=>{calls++;return mode==='ok'?{status:'ok',roleIds:roles}:{status:'bot_unavailable',roleIds:[]}}
 });
 const stored={guildId:guild,roleIds:['111111111111111111']};
 assert.deepEqual((await resolve(id,stored,guild)).roleIds,roles);
 roles=['222222222222222222'];
 assert.deepEqual((await resolve(id,stored,guild)).roleIds,stored.roleIds);
 assert.equal(resolve.invalidate('bad'),false);
 assert.equal(resolve.invalidate(id),true);
 mode='outage';
 assert.equal(await resolve(id,stored,guild),null,'No cached grant after role-change notification');
 mode='ok';time+=16000;
 assert.deepEqual((await resolve(id,stored,guild)).roleIds,roles);
 assert.equal(calls,3);
});
test('In-flight old membership checks cannot overwrite notification invalidation',async()=>{
 let firstResolve,calls=0;
 const resolve=createGuildSessionRoleResolver({
  verify:async()=>{calls++;if(calls===1)return new Promise(done=>{firstResolve=done});
   return {status:'ok',roleIds:['222222222222222222']};}
 });
 const stored={guildId:guild,roleIds:['111111111111111111']};
 const pending=resolve(id,stored,guild);
 await Promise.resolve();
 resolve.invalidate(id);
 firstResolve({status:'ok',roleIds:['111111111111111111']});
 const value=await pending;
 assert.deepEqual(value.roleIds,['222222222222222222']);
 assert.equal(calls,2);
});
test('Discord REST cache is invalidated independently of session cache',async()=>{
 let calls=0,roles=['111111111111111111'];
 const fetchImpl=async()=>{calls++;return {ok:true,status:200,json:async()=>({roles,joined_at:'2026-01-01T10:00:00Z',user:{id}})}};
 const env={DISCORD_GUILD_ID:guild,BPD_DISCORD_BOT_TOKEN:'test-bot-token-is-longer-than-thirty-five-chars'};
 const options={env,fetchImpl,now:()=>now};
 assert.deepEqual((await verifyGuildAuthorizationRoles(id,options)).roleIds,roles);
 roles=['222222222222222222'];
 assert.deepEqual((await verifyGuildAuthorizationRoles(id,options)).roleIds,['111111111111111111']);
 assert.equal(invalidateGuildAuthorizationRoles(id,guild),true);
 assert.deepEqual((await verifyGuildAuthorizationRoles(id,options)).roleIds,roles);
 assert.equal(calls,2);
});
test('Endpoint accepts events only to invalidate both caches, never to grant roles',()=>{
 const server=readFileSync(new URL('../src/server.js',import.meta.url),'utf8');
 const start=server.indexOf("app.post('/api/discord/role-event'");
 const end=server.indexOf('async function cachedAuthDoc',start);
 assert.ok(start>0&&end>start);
 const block=server.slice(start,end);
 assert.match(block,/verifySignedDiscordRoleEvent/);
 assert.match(block,/invalidateGuildAuthorizationRoles/);
 assert.match(block,/currentDiscordMember.invalidate/);
 assert.match(block,/recordSignedDiscordRoleEvent/);
 assert.doesNotMatch(block,/roleIds:|bpd_portal_users|bpd_permission_overrides|tx\.set\(|tx\.update\(|\.collection\(/);
});

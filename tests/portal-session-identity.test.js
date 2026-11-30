import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Script} from 'node:vm';
import {discordSessionFresh,portalSessionAllowed,
 PORTAL_DISCORD_SESSION_MS} from '../src/portal-session-policy.js';
import {createGuildSessionRoleResolver} from '../src/discord-session-roles.js';
const source=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const now=Date.parse('2026-11-30T14:00:00.000Z');
const id='298799630458552323',guild='123456789012345678';
const token=(age,props={})=>({uid:'discord:'+id,bpdDiscord:true,
 auth_time:Math.floor((now-age)/1000),
 firebase:{sign_in_provider:'custom'},...props});
test('Discord session is measured from authenticated sign-in, never refreshed iat',()=>{
 assert.equal(PORTAL_DISCORD_SESSION_MS,86400000);
 assert.equal(discordSessionFresh(token(5000,{iat:Math.floor(now/1000)}),now),true);
 assert.equal(discordSessionFresh(token(86399000,{iat:Math.floor(now/1000)}),now),true);
 assert.equal(discordSessionFresh(token(86400000,{iat:Math.floor(now/1000)}),now),false);
 assert.equal(discordSessionFresh(token(86400000+1000),now),false);
 assert.equal(portalSessionAllowed(token(86400000+10),now),false);
 assert.equal(portalSessionAllowed({...token(0),auth_time:undefined},now),false);
 assert.equal(portalSessionAllowed({...token(0),bpdDiscord:false},now),false);
 assert.equal(portalSessionAllowed({uid:'google-user',
   firebase:{sign_in_provider:'google.com'}},now),true);
});
test('Shared guild check is coalesced, stale changes are applied and departured users are denied',async()=>{
 let time=now,calls=0,writes=0,roles=['111111111111111111'];
 const resolve=createGuildSessionRoleResolver({
  now:()=>time,
  verify:async()=>{calls++;return {status:'ok',roleIds:[...roles]}},
  onRoleChange:async()=>{writes++}
 });
 const stored={guildId:guild,roleIds:[...roles],verifiedAt:now-120000};
 const [one,two,three]=await Promise.all([
   resolve(id,stored,guild),resolve(id,stored,guild),resolve(id,stored,guild)]);
 assert.equal(calls,1);assert.equal(writes,0);
 assert.deepEqual(one.roleIds,roles);
 assert.deepEqual(two.roleIds,roles);
 assert.deepEqual(three.roleIds,roles);
 roles=['222222222222222222'];
 time+=60001;
 const changed=await resolve(id,stored,guild);
 assert.deepEqual(changed.roleIds,roles);
 assert.equal(calls,2);assert.equal(writes,1);
 assert.equal(await resolve(id,null,guild),null);
 assert.equal(calls,2);
});
test('Guild departure expires same session regardless of cached member roles',async()=>{
 const resolve=createGuildSessionRoleResolver({
  verify:async()=>({status:'not_member',roleIds:[]})
 });
 assert.equal(await resolve(id,{guildId:guild,roleIds:['111111111111111111']},guild),null);
});
test('Navigation remains a presentation cache and never carries authority',()=>{
 const nav=source('public/bpd-navigation.js');
 assert.doesNotThrow(()=>new Script(nav));
 assert.match(nav,/getIdTokenResult\(\)/);
 assert.match(nav,/clearNavView\(\)/);
 assert.match(nav,/renderVerifiedNavigation\(auth\.currentUser\)/);
 assert.match(nav,/noticeCacheKey/);
 assert.match(nav,/setTimeout\(\(\)=>\{if\(authenticated===user\)void poll\(\)\},1400\)/);
 const server=source('src/server.js');
 assert.match(server,/portalSessionAllowed\(verified\)/);
 assert.match(server,/currentDiscordMember\(id,storedMember,process\.env\.DISCORD_GUILD_ID\)/);
 const member=source('src/member-dashboard-routes.js');
 assert.match(member,/discordSessionFresh\(decoded\)/);
 const applicants=source('src/service-applications-routes.js');
 assert.match(applicants,/discordSessionFresh\(decoded,now\(\)\.getTime\(\)\)/);
});

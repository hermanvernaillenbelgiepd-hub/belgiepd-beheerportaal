import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DISCORD_ROLE_AUDIT_COLLECTION,recordSignedDiscordRoleEvent,
  persistVerifiedDiscordRoles} from '../src/discord-role-audit.js';
const guild='123456789012345678',discordId='298799630458552323';
function mockDb(){
 const docs=new Map(),seq=new Map();
 const collection=name=>({doc:id=>{
   const number=(seq.get(name)||0)+1;
   if(!id){seq.set(name,number);id='auto-'+number;}
   return {path:name+'/'+id,create:async value=>{if(docs.has(name+'/'+id))throw Error('exists');docs.set(name+'/'+id,value)}};
 }});
 return {docs,collection,runTransaction:async fn=>fn({
   get:async ref=>({exists:docs.has(ref.path),data:()=>docs.get(ref.path)}),
   set:(ref,value,{merge}={})=>docs.set(ref.path,merge?{...docs.get(ref.path),...value}:value),
   create:(ref,value)=>{if(docs.has(ref.path))throw Error('exists');docs.set(ref.path,value)}
 })};
}
test('A signed event creates a private append-only audit without role assignments',async()=>{
 const db=mockDb();
 await recordSignedDiscordRoleEvent(db,{discordId,guildId:guild,event:'GUILD_MEMBER_UPDATE'});
 const event=db.docs.get(DISCORD_ROLE_AUDIT_COLLECTION+'/auto-1');
 assert.equal(event.action,'signed_guild_event_received');
 assert.equal(event.authorizationChanged,false);
 assert.equal(event.manualGrantChanged,false);
 assert.equal([...db.docs.keys()].filter(x=>x.startsWith('bpd_portal_users/')).length,0);
 await assert.rejects(recordSignedDiscordRoleEvent(db,{discordId,guildId:guild,event:'GRANT_ADMIN'}));
});
test('Verified Discord change and its audit are one transaction; duplicates do not create extra audits',async()=>{
 const db=mockDb(),member='bpd_discord_auth/'+discordId;
 db.docs.set(member,{roleIds:['111111111111111111'],verifiedAt:12345});
 db.docs.set('bpd_portal_users/'+discordId,{status:'approved',role:'officierenkader',departmentRoles:{politie:'officierenkader'}});
 db.docs.set('bpd_permission_overrides/'+discordId,{departments:{politie:{'training.log':'allow'}}});
 const options={discordId,guildId:guild,roles:['222222222222222222'],memberExists:true,now:1700000000000};
 assert.deepEqual(await persistVerifiedDiscordRoles(db,options),{changed:true});
 const audit=db.docs.get(DISCORD_ROLE_AUDIT_COLLECTION+'/auto-1');
 assert.equal(audit.action,'verified_discord_roles_changed');
 assert.deepEqual(audit.previousRoleIds,['111111111111111111']);
 assert.deepEqual(audit.nextRoleIds,['222222222222222222']);
 assert.equal(audit.manualGrantChanged,false);
 assert.equal(db.docs.get('bpd_portal_users/'+discordId).role,'officierenkader');
 assert.ok(db.docs.get('bpd_permission_overrides/'+discordId));
 assert.deepEqual(await persistVerifiedDiscordRoles(db,options),{changed:false});
 assert.equal([...db.docs.keys()].filter(x=>x.startsWith(DISCORD_ROLE_AUDIT_COLLECTION+'/')).length,1);
});
test('Guild removal is logged, does not remove manually granted portal records',async()=>{
 const db=mockDb(); db.docs.set('bpd_discord_auth/'+discordId,{roleIds:['111111111111111111'],verifiedAt:9999});
 db.docs.set('bpd_portal_users/'+discordId,{status:'approved',role:'middenkader'});
 assert.deepEqual(await persistVerifiedDiscordRoles(db,{discordId,guildId:guild,roles:[],memberExists:false,now:1700000000000}),{changed:true});
 assert.equal(db.docs.get('bpd_discord_auth/'+discordId).verifiedAt,0);
 assert.equal(db.docs.get('bpd_portal_users/'+discordId).role,'middenkader');
});
test('Manual grant and manual override audit routes stay untouched',()=>{
 const manual=readFileSync(new URL('../src/manual-role-routes.js',import.meta.url),'utf8');
 const overrides=readFileSync(new URL('../src/role-routes.js',import.meta.url),'utf8');
 assert.match(manual,/tx\.create\(ref\.collection\('audit'\)\.doc\(\),\{action:own\?'self_requested':'requested'/);
 assert.match(manual,/action:'manual_role_recovery'/);
 assert.match(manual,/action:'manual_citizen_council_revoked'/);
 assert.match(overrides,/bpd_permission_audit/);
 const server=readFileSync(new URL('../src/server.js',import.meta.url),'utf8');
 assert.match(server,/persistVerifiedDiscordRoles\(getFirestore\(\)/);
 assert.match(server,/recordSignedDiscordRoleEvent\(getFirestore\(\)/);
});

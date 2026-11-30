import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PORTAL_LOGIN_AUDIT_COLLECTION,portalDiscordLoginAudit}
 from '../src/portal-login-audit-policy.js';
import {slowApiLogEntry,safeApiGroup} from '../src/request-performance.js';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('Completed Discord OAuth produces a minimal private event, never FiveM playtime',()=>{
 const at=new Date('2026-11-30T12:00:00.000Z');
 const e=portalDiscordLoginAudit('298799630458552323','123456789012345678',at);
 assert.equal(PORTAL_LOGIN_AUDIT_COLLECTION,'bpd_portal_login_audit');
 assert.deepEqual(Object.keys(e).sort(),[
  'at','discordId','discordRolesChanged','event','expiresAt',
  'fiveMConnection','guildId','personnelRightsChanged','source'].sort());
 assert.equal(e.event,'discord_oauth_verified');
 assert.equal(e.fiveMConnection,false);
 assert.equal(e.personnelRightsChanged,false);
 assert.equal(e.expiresAt.getTime()-at.getTime(),90*86400000);
 assert.throws(()=>portalDiscordLoginAudit('bad','123456789012345678',at));
 const oauth=read('src/discord-oauth.js');
 const start=oauth.indexOf('const db=getFirestore(),loginAt=new Date(now),batch=db.batch();');
 const end=oauth.indexOf('await batch.commit();',start);
 assert.ok(start>=0&&end>start,'audit is committed with the original membership write');
 const block=oauth.slice(start,end);
 assert.match(block,/batch\.set\(db\.collection\('bpd_discord_auth'\)/);
 assert.match(block,/lastPortalDiscordLoginAt:FieldValue\.serverTimestamp\(\)/);
 assert.match(block,/batch\.create\(db\.collection\(PORTAL_LOGIN_AUDIT_COLLECTION\)/);
 assert.doesNotMatch(block,/access_token|refresh_token|client_secret|req\.headers|request\.body/);
});

test('Slow API diagnostics never include IDs, query strings, tokens or page contents',()=>{
 const path='/api/service-applications/politie_to/298799630458552323/history';
 const entry=slowApiLogEntry({path,elapsedMs:1819.7,statusCode:200,method:'GET'});
 assert.equal(entry,'PORTAL_SLOW_API module=service-applications duration_ms=1820 status=200 method=GET');
 assert.doesNotMatch(entry,/298799630458552323|politie_to|history|Bearer|token/);
 assert.equal(slowApiLogEntry({path,elapsedMs:800,statusCode:200,method:'GET'}),null);
 assert.equal(slowApiLogEntry({path:'/auth/discord/start?token=leak',
  elapsedMs:9000,statusCode:302,method:'GET'}),null);
 assert.equal(safeApiGroup('/api/298799630458552323/download'),'other');
 assert.equal(safeApiGroup('/api/personnel/politie/298799630458552323'),'personnel');
 const server=read('src/server.js');
 assert.match(server,/PORTAL_SLOW_API|slowApiLogEntry/);
 assert.match(server,/process\.hrtime\.bigint\(\)/);
});

import {FieldValue} from 'firebase-admin/firestore';

// Private, append-only audit. Manual grants stay in bpd_portal_users and
// bpd_permission_overrides. Neither bot events nor REST role proofs touch them.
export const DISCORD_ROLE_AUDIT_COLLECTION='bpd_discord_role_audit';
const ID=/^\d{15,22}$/;
const VALID_EVENTS=new Set(['GUILD_MEMBER_UPDATE','GUILD_MEMBER_REMOVE','GUILD_MEMBER_ADD']);
const normalizeRoles=roles=>[...new Set(roles)].sort();

export async function recordSignedDiscordRoleEvent(db,{discordId,guildId,event}){
 if(!ID.test(String(discordId||''))||!ID.test(String(guildId||''))||
    !VALID_EVENTS.has(event))throw Error('Ongeldige Discord-rolmelding');
 await db.collection(DISCORD_ROLE_AUDIT_COLLECTION).doc().create({
   action:'signed_guild_event_received',actor:'verified_discord_gateway_bot',
   targetDiscordId:discordId,guildId,botEvent:event,
   authorizationChanged:false,manualGrantChanged:false,
   at:FieldValue.serverTimestamp()
 });
}

// The live Discord REST verification (not the event payload) is the ONLY
// source of role differences. Store role proof and audit in one transaction.
// Retries with identical data never produce duplicate "change" audit events.
export async function persistVerifiedDiscordRoles(db,{
 discordId,guildId,roles,memberExists,now=Date.now()
}){
 if(!ID.test(String(discordId||''))||!ID.test(String(guildId||''))||
    !Array.isArray(roles)||roles.length>500||roles.some(x=>!ID.test(String(x)))||
    typeof memberExists!=='boolean'||!Number.isSafeInteger(now)||now<=0)
   throw Error('Ongeldige geverifieerde Discord-rolwijziging');
 const next=memberExists?normalizeRoles(roles):[];
 const memberRef=db.collection('bpd_discord_auth').doc(discordId);
 return db.runTransaction(async tx=>{
   const snapshot=await tx.get(memberRef);
   const before=snapshot.exists?snapshot.data()||{}:{};
   // Invalid stored roles are ignored as a source of authority.
   const previous=Array.isArray(before.roleIds)&&before.roleIds.every(x=>ID.test(String(x)))
     ?normalizeRoles(before.roleIds):[];
   const wasMember=snapshot.exists&&Number.isSafeInteger(before.verifiedAt)&&before.verifiedAt>0;
   const changed=previous.length!==next.length||
      previous.some((x,i)=>x!==next[i])||wasMember!==memberExists;
   if(!changed)return {changed:false};
   tx.set(memberRef,{roleIds:next,verifiedAt:memberExists?now:0,
     botRefreshedAt:now},{merge:true});
   const audit=db.collection(DISCORD_ROLE_AUDIT_COLLECTION).doc();
   tx.create(audit,{action:'verified_discord_roles_changed',
     actor:'discord_authenticated_bot_rest',targetDiscordId:discordId,guildId,
     previousRoleIds:previous,nextRoleIds:next,
     memberBefore:wasMember,memberAfter:memberExists,
     manualGrantChanged:false,at:FieldValue.serverTimestamp()});
   return {changed:true};
 });
}

// Minimal server-side audit of a completed Discord OAuth verification.
// Not an observation of FiveM connections or playtime; never logs tokens/IPs.
export const PORTAL_LOGIN_AUDIT_COLLECTION='bpd_portal_login_audit';
const ID=/^\d{15,22}$/;
const DAY=86400000;
export function portalDiscordLoginAudit(discordId,guildId,at=new Date()){
 if(!ID.test(String(discordId||''))||!ID.test(String(guildId||''))||
   !(at instanceof Date)||!Number.isFinite(at.getTime()))
  throw Error('Discord login audit requires a verified guild identity and timestamp');
 return {
  discordId,guildId,event:'discord_oauth_verified',source:'portal_discord_oauth',
  at,expiresAt:new Date(at.getTime()+90*DAY),
  fiveMConnection:false,personnelRightsChanged:false,discordRolesChanged:false
 };
}

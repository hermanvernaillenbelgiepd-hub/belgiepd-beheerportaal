// A Firebase refresh token keeps the browser signed in. Limit actual Discord
// portal sessions by the last authenticated sign-in ("auth_time"), not "iat":
// iat refreshes automatically and must never extend the 24-hour session.
// This is an identity rule. Personnel/Discord permissions remain server-side.
export const PORTAL_DISCORD_SESSION_MS=24*60*60*1000;
const MAX_CLOCK_SKEW_MS=60*1000;
export function isDiscordPortalIdentity(decoded){
 return decoded?.bpdDiscord===true &&
   decoded?.firebase?.sign_in_provider==='custom' &&
   /^discord:\d{15,22}$/.test(String(decoded.uid||''));
}
export function discordSessionFresh(decoded,now=Date.now()){
 if(!isDiscordPortalIdentity(decoded))return false;
 const signedAt=decoded.auth_time;
 if(!Number.isSafeInteger(signedAt)||signedAt<=0||!Number.isFinite(now))return false;
 const elapsed=now-signedAt*1000;
 return elapsed>=-MAX_CLOCK_SKEW_MS&&elapsed<PORTAL_DISCORD_SESSION_MS;
}
// Only custom Discord sessions get this fixed expiry. Existing verified
// emergency Google logins are a separate provider and unchanged.
export function portalSessionAllowed(decoded,now=Date.now()){
 const discord=decoded?.bpdDiscord===true||
   typeof decoded?.uid==='string'&&decoded.uid.startsWith('discord:');
 return !discord||discordSessionFresh(decoded,now);
}

import {createHmac,timingSafeEqual} from 'node:crypto';
// This is an authenticated invalidation signal, NOT a source of authority.
// The portal re-fetches membership and roles directly from Discord.
const ID=/^\d{15,22}$/;
const ALLOWED=new Set(['GUILD_MEMBER_UPDATE','GUILD_MEMBER_REMOVE','GUILD_MEMBER_ADD']);
const MAX_AGE_MS=90*1000;
export function verifySignedDiscordRoleEvent({rawBody,timestamp,signature,secret,guildId,now=Date.now()}){
 if(typeof secret!=='string'||secret.length<32||!ID.test(String(guildId||''))||
    !Buffer.isBuffer(rawBody)||rawBody.length<2||rawBody.length>2048||
    !/^\d{10}$/.test(String(timestamp||''))||
    !Number.isFinite(now))return null;
 const sentAt=Number(timestamp)*1000;
 if(Math.abs(now-sentAt)>MAX_AGE_MS)return null;
 const encoded=String(signature||'');
 if(!/^sha256=[a-f0-9]{64}$/.test(encoded))return null;
 const digest=createHmac('sha256',secret)
  .update(String(timestamp)+'.').update(rawBody).digest();
 const received=Buffer.from(encoded.slice(7),'hex');
 if(received.length!==digest.length||!timingSafeEqual(received,digest))return null;
 let event;
 try{event=JSON.parse(rawBody.toString('utf8'))}catch{return null}
 if(!event||Array.isArray(event)||typeof event!=='object'||
    event.guildId!==guildId||!ID.test(String(event.discordId||''))||
    !ALLOWED.has(event.event)||Object.hasOwn(event,'roleIds')||
    Object.hasOwn(event,'roles'))return null;
 return {discordId:String(event.discordId),event:event.event};
}

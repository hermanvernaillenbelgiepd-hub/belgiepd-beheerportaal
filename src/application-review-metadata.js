import {createHmac,timingSafeEqual} from 'node:crypto';
const maxMs=8*60*60*1000;
const signature=(userId,track,start,secret)=>createHmac('sha256',secret)
 .update(JSON.stringify(['bpd:application-form-timing:v1',userId,track,start])).digest('base64url');

export function issueApplicationTimer(userId,track,date,secret){
 if(!secret)return null;
 const start=String(date.getTime());
 return start+'.'+signature(userId,track,start,secret);
}

export function applicationElapsedSeconds(token,userId,track,date,secret){
 if(!secret||typeof token!=='string')return null;
 const match=/^(\d{13})\.([\w-]{43})$/.exec(token);
 if(!match)return null;
 const [,start,supplied]=match;
 const expected=signature(userId,track,start,secret);
 if(!timingSafeEqual(Buffer.from(expected),Buffer.from(supplied)))return null;
 const elapsed=date.getTime()-Number(start);
 return Number.isFinite(elapsed)&&elapsed>=0&&elapsed<=maxMs?Math.round(elapsed/1000):null;
}
export const declaredApplicationAiUse=value=>['none','language','content'].includes(value)?value:null;

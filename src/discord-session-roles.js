// A single in-process guild role check is shared by concurrent page API
// requests. The verified Discord ID is fixed by the Firebase session; no page
// may supply or override the target ID. Permission checks still happen on each
// protected API call, including independently checked elevated operations.
const ID=/^\d{15,22}$/;
export const PORTAL_GUILD_REFRESH_MS=60*1000;
const FAIL_MS=15*1000;
export function createGuildSessionRoleResolver({verify,now=Date.now,onRoleChange}){
 if(typeof verify!=='function')throw Error('Verified Discord guild lookup required');
 const cache=new Map();
 const generations=new Map(),urgent=new Set();
 // A signed bot notification only invalidates a proof. Never accept role IDs
 // from a notification: the next protected API request verifies with Discord.
 function invalidate(id){
  if(!ID.test(String(id||'')))return false;
  generations.set(id,(generations.get(id)||0)+1);
  cache.delete(id);urgent.add(id);
  if(generations.size>400)generations.delete(generations.keys().next().value);
  return true;
 }
 async function lookup(id){
  const time=now(),hit=cache.get(id);
  if(hit?.expires>time&&hit.result)return hit.result;
  if(hit?.pending)return hit.pending;
  const generation=generations.get(id)||0;
  const pending=Promise.resolve().then(()=>verify(id))
   .then(result=>{
    // An event may arrive while a REST request is in flight. Its outdated
    // response must not re-populate the cache or authorize stale roles.
    if(generation!==(generations.get(id)||0))return lookup(id);
    const verified=result?.status==='ok'&&Array.isArray(result.roleIds)&&
      result.roleIds.every(x=>ID.test(String(x)));
    const safe=verified?{status:'ok',roleIds:[...new Set(result.roleIds)]}:
      result?.status==='not_member'?{status:'not_member',roleIds:[]}:
      {status:'bot_unavailable',roleIds:[]};
    cache.set(id,{result:safe,expires:now()+
      (['ok','not_member'].includes(safe.status)?PORTAL_GUILD_REFRESH_MS:FAIL_MS)});
    if(cache.size>400)cache.delete(cache.keys().next().value);
    return safe;
   }).catch(()=>{
    if(generation!==(generations.get(id)||0))return lookup(id);
    const safe={status:'bot_unavailable',roleIds:[]};
    cache.set(id,{result:safe,expires:now()+FAIL_MS});return safe});
  cache.set(id,{pending});
  return pending;
 }
 const currentMember=async function currentMember(id,stored,guildId){
  if(!ID.test(String(id||''))||!ID.test(String(guildId||''))||
     stored?.guildId!==guildId||!Array.isArray(stored.roleIds))return null;
  const proof=await lookup(id);
  if(proof.status==='not_member'){
   urgent.delete(id);
   // An explicit guild removal immediately revokes the active session.
   await onRoleChange?.(id,[],false);
   return null;
  }
  // If a member-change event was received, a Discord outage must NOT allow
  // the old Firestore role snapshot to regain access while verification fails.
  if(proof.status!=='ok')return urgent.has(id)?null:stored;
  urgent.delete(id);
  const roles=proof.roleIds;
  const changed=roles.length!==stored.roleIds.length||
   roles.some(id=>!stored.roleIds.includes(id));
  // Persist only actual role changes, not a Firestore write every minute.
  if(changed)await onRoleChange?.(id,roles,true);
  return {...stored,guildId,roleIds:roles,verifiedAt:now()};
 };
 currentMember.invalidate=invalidate;
 return currentMember;
}

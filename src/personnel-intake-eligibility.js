// Read-only source data is independently retrieved again at personnel intake.
// The admission check grants no Discord role, account or personnel permission.
import {readPersonalBpdAppHours,fivemEligibility} from './bpd-app-hours.js';
import {verifiedPoliceRankAuthority} from './personnel-rank-policy.js';
export const fixedIntakeNeedsEligibility=(dept,call)=>dept==='politie'&&/^(?:S[- ]?)?[2-9]\d{2}$/i.test(String(call||'').trim());
export function canOverrideIntakeEligibility(actor,id){
 return Boolean(actor?.discordId!==id&&actor?.portalDeveloperReadOnly!==true&&verifiedPoliceRankAuthority(actor));
}
export function normalizeIntakeEligibility(result,now=new Date()){
 const proof=result?.status==='verified_api'?fivemEligibility(result,now):null;
 const eligible=proof?.eligible??null;
 return {source:'bpd-app-server-player',status:eligible===true?'eligible':eligible===false?'not_yet_eligible':'verification_required',
  eligible,playMinutes:proof?.playHoursMet==null?null:result.playTimeMinutes,
  firstConnectionAt:proof?.fiveDaysMet==null?null:result.firstConnectionAt,
  elapsedDays:proof?.fiveDaysMet==null?null:Math.floor((now.getTime()-Date.parse(result.firstConnectionAt))/86400000),
  playHoursMet:proof?.playHoursMet??null,fiveDaysMet:proof?.fiveDaysMet??null,checkedAt:now.toISOString()};
}
export async function readIntakeEligibility(id,readPlayer=readPersonalBpdAppHours,now=new Date()){
 try{return normalizeIntakeEligibility(await readPlayer(id),now)}
 catch{return normalizeIntakeEligibility(null,now)}
}
export function intakeEligibilityDecision({dept,call,discordId,actor,proof,overrideReason}){
 const required=fixedIntakeNeedsEligibility(dept,call);
 const reason=typeof overrideReason==='string'?overrideReason.trim():'';
 const invalid=overrideReason!==undefined&&(typeof overrideReason!=='string'||reason.length<20||reason.length>500||/[\x00-\x1f\x7f<>]/.test(reason));
 if(invalid)return {allowed:false,status:400,message:'Motivering uitzondering moet 20–500 geldige tekens bevatten'};
 if(reason&&(!required||!discordId||!canOverrideIntakeEligibility(actor,discordId)))
  return {allowed:false,status:403,message:'Alleen bevoegd Officierenkader of Korpsleiding mag deze uitzondering toestaan'};
 if(!discordId)return {allowed:true,audit:null}; // draft only; check again when linking.
 const override=required&&proof.eligible!==true&&Boolean(reason);
 if(required&&proof.eligible!==true&&!override)
  return {allowed:false,status:proof.eligible===false?409:503,message:proof.eligible===false?
   'Vast roepnummer vereist minimaal 10 speeluren én 5 dagen. Gebruik een tijdelijk roepnummer of motiveer een bevoegde uitzondering.':
   'FiveM-voorwaarden zijn niet verifieerbaar. Gebruik een tijdelijk roepnummer of motiveer een bevoegde uitzondering.'};
 return {allowed:true,audit:{...proof,required,override,overrideReason:override?reason:null}};
}

// FOCUS export is a strict, read-only projection of the canonical roster.
import {policeOfficialRankLabel} from './personnel-rank-policy.js';
import {policeSeriesNumber} from './police-series-policy.js';
import {safeRestrictionEntry,restrictionToday} from './specialty-restriction-policy.js';
import {isRetired} from './dossier-retirement-policy.js';
import {isSivTrainingSanction,sivRestrictionStatus} from './siv-training-restriction-policy.js';
const ID=/^\d{15,22}$/;
const norm=v=>String(v??'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase();
const compact=v=>norm(v).replace(/[^a-z0-9]/g,'');
const RANKS=Object.freeze({
 ap:'AP',agent:'AP',agentvanpolitie:'AP',
 ainp:'AINP',aspirantinspecteur:'AINP',aspirantinspecteurvanpolitie:'AINP',
 inp:'INP',inspecteur:'INP',inspecteurvanpolitie:'INP',
 '1inp':'1INP',eersteinspecteur:'1INP',eersteinspecteurvanpolitie:'1INP',
 ahinp:'AHINP',aspiranthoofdinspecteur:'AHINP',aspiranthoofdinspecteurvanpolitie:'AHINP',
 hinp:'HINP',hoofdinspecteur:'HINP',hoofdinspecteurvanpolitie:'HINP',
 '1hinp':'1HINP',eerstehoofdinspecteur:'1HINP',eerstehoofdinspecteurvanpolitie:'1HINP',
 acp:'ACP',aspirantcommissaris:'ACP',aspirantcommissarisvanpolitie:'ACP',
 cp:'CP',commissaris:'CP',commissarisvanpolitie:'CP',
 '1cp':'1CP',eerstecommissaris:'1CP',eerstecommissarisvanpolitie:'1CP',
 hcp:'HCP',hoofdcommissaris:'HCP',hoofdcommissarisvanpolitie:'HCP',
 '1hcp':'1HCP',eerstehoofdcommissaris:'1HCP',eerstehoofdcommissarisvanpolitie:'1HCP'
});
export function focusRankCode(rank){
 const raw=String(rank??'').trim();
 const m=/^(.*?)\s*\(([^()]*)\)\s*$/.exec(raw);
 if(m){
  const name=RANKS[compact(m[1])],code=RANKS[compact(m[2])];
  // Contradictory or unrecognized labels are never interpreted as a grade.
  return name&&name===code?name:'UNKNOWN';
 }
 return RANKS[compact(raw)]||'UNKNOWN';
}
const LABEL_KEYS=Object.freeze({
 'radio bm':'radio_bm','siv/wpr':'siv_wpr','siv':'siv_wpr','wpr':'siv_wpr',
 'motor':'motor','motard':'motor','semi-ano.':'semi_ano','semi-anoniem':'semi_ano'
});
export function focusSpecialtyKey(label){
 const name=norm(label);
 const key=LABEL_KEYS[name]||name.replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'');
 if(!key||key.length>100)throw Error('FOCUS: ongeldige specialisatie');
 return key;
}
const OMIT=new Set(['','nee','neen','niet ingevuld','niet gecontroleerd','onbekend','n.v.t.','nvt','-','—','ontslag','inactief','geschorst','blacklisted']);
const REMOVED=new Set(['verwijderd','blacklisted']);
const text=(v,max)=>typeof v==='string'?v.trim().slice(0,max):'';
const isoDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&
 Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
export function focusPersonnel(snapshot,dept){
 if(snapshot?.stale!==false||snapshot.source!=='firestore-primary'||!Array.isArray(snapshot.data))
  throw Error('FOCUS: geen actuele primaire personeelsbron');
 const rows=[],ids=new Set();
 for(const p of snapshot.data){
  if(p?.dept!==dept||['archived','pending'].includes(p.lifecycleState)||REMOVED.has(norm(p.status)))continue;
  if(typeof p.personId!=='string'||!ID.test(p.personId)||ids.has(p.personId)||
     typeof p.status!=='string'||!p.status.trim()||!Array.isArray(p.specialties))
   throw Error('FOCUS: onvolledige of dubbele personeelsfiche');
  ids.add(p.personId);rows.push(p);
 }
 return rows;
}
export function focusRestrictionKeys({stored={},sanctions=[],trainings=[]},today=restrictionToday()){
 if(!stored||typeof stored!=='object'||Array.isArray(stored)||!Array.isArray(sanctions)||!Array.isArray(trainings))
  throw Error('FOCUS: ongeldige beperkingsbron');
 const keys=new Set();
 for(const [id,entry] of Object.entries(stored)){
  const valid=safeRestrictionEntry(entry,id,today);
  if(!valid)throw Error('FOCUS: ongeldige tijdelijke beperking');
  if(valid.status==='actief')keys.add(focusSpecialtyKey(valid.label));
 }
 for(const row of sanctions){
  if(row?.type!=='sanctie'||row.sanctionType!=='Tijdelijke beperking'||
    row.testRecord===true||isRetired(row)||row.retired===true||row.retiredAt||
    ['ingetrokken','verwijderd','verlopen'].includes(norm(row.status)))continue;
  if(!Array.isArray(row.restrictedSpecialties)||!row.restrictedSpecialties.length)continue;
  if(!isoDate(row.eventDate)||!isoDate(row.endDate)||row.endDate<row.eventDate)
   throw Error('FOCUS: ongeldige sanctietermijn');
  if(row.eventDate>today||row.endDate<today)continue;
  const releasedSiv=isSivTrainingSanction(row)&&sivRestrictionStatus(row,trainings,today).state!=='actief';
  for(const label of row.restrictedSpecialties){
   if(typeof label!=='string')throw Error('FOCUS: ongeldige beperkte specialisatie');
   const key=focusSpecialtyKey(label);
   if(!(releasedSiv&&key==='siv_wpr'))keys.add(key);
  }
 }
 return [...keys].sort();
}
export function focusRow(p,restrictions=[],serviceRanks=null){
 const specialties=[],keys=new Set(),restricted=new Set(restrictions);
 for(const item of p.specialties){
  if(!item||typeof item.label!=='string'||typeof item.value!=='string')
   throw Error('FOCUS: ongeldige specialisatiegegevens');
  const key=focusSpecialtyKey(item.label),value=item.value.trim(),v=norm(value);
  if(keys.has(key))throw Error('FOCUS: dubbele specialisatiesleutel');
  keys.add(key);
  if(v==='restricted'){restricted.add(key);continue;}
  if(OMIT.has(v))continue;
  specialties.push({key,label:text(item.label,100),value:text(value,100)});
 }
 const police=p.dept==='politie';
 const rawRank=text(p.rank,120),rawCall=text(p.call,40);
 const rank=police?focusRankCode(p.rank):(serviceRanks?.get(norm(rawRank))||'UNKNOWN');
 const series=police?(policeSeriesNumber(p.seriesRaw)??policeSeriesNumber(p.series)):null;
 return {discordId:p.personId,name:text(p.name,150),
  call:!rawCall||['—','-','onbekend','niet ingevuld'].includes(norm(rawCall))?null:rawCall,
  rank,rankDisplay:police?policeOfficialRankLabel(rawRank):rawRank,
  series:series===null?null:String(series),status:text(p.status,100),
  specialties,restrictedSpecialties:[...restricted].sort()};
}

// Explicit, operator-validated mappings only. No guessed game grades.
export function focusServiceRanks(env=process.env){
 const result=new Map();
 if(!env.FOCUS_SERVICE_RANKS)return result;
 const input=JSON.parse(env.FOCUS_SERVICE_RANKS);
 if(!input||typeof input!=='object'||Array.isArray(input))throw Error('FOCUS: ongeldige dienstconfiguratie');
 for(const [dept,entries] of Object.entries(input)){
  if(!['ambulance','brandweer','depannage','burger'].includes(dept)||!entries||typeof entries!=='object'||Array.isArray(entries))throw Error('FOCUS: ongeldige dienstconfiguratie');
  const map=new Map();
  for(const [label,code] of Object.entries(entries)){
   const key=norm(label);
   if(!key||key.length>120||typeof code!=='string'||! /^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(code)||code==='UNKNOWN'||map.has(key))throw Error('FOCUS: ongeldige graadconfiguratie');
   map.set(key,code);
  }
  if(!map.size)throw Error('FOCUS: lege graadconfiguratie');
  result.set(dept,map);
 }
 return result;
}

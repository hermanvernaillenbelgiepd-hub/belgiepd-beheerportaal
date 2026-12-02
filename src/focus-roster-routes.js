import {createHash,timingSafeEqual} from 'node:crypto';
import {getFirestore} from 'firebase-admin/firestore';
import {isIP} from 'node:net';
import {focusPersonnel,focusRow,focusRestrictionKeys} from './focus-roster-policy.js';
import {SPECIALTY_RESTRICTION_COLLECTION,restrictionToday} from './specialty-restriction-policy.js';
import {isSivTrainingSanction} from './siv-training-restriction-policy.js';
const DEPTS=new Set(['politie','brandweer','ambulance','depannage','burger']);
// Additional services require an explicit, confirmed Qbox/FOCUS rank mapping.
function serviceRankCodes(env,dept){
 if(dept==='politie')return null;
 try{
  const config=JSON.parse(env.FOCUS_SERVICE_RANK_CODES||'{}');
  if(!config||typeof config!=='object'||Array.isArray(config)||!Object.hasOwn(config,dept))return null;
  const mapping=config[dept];
  if(!mapping||typeof mapping!=='object'||Array.isArray(mapping))return null;
  const entries=Object.entries(mapping);
  if(!entries.length||entries.some(([rank,code])=>!rank||rank!==rank.trim()||
   typeof code!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/.test(code)||code.toUpperCase()==='UNKNOWN'))return null;
  return new Map(entries);
 }catch{return null;}
}
const enabled=env=>env.FOCUS_ROSTER_ENABLED==='true';
const validKey=v=>typeof v==='string'&&v.length>=32&&v.length<=512&&
 !/^(?:CHANGE_ME|PLACEHOLDER|YOUR_|JOUW_)/i.test(v)&&!/[\s\x00-\x1f]/.test(v);
const hash=v=>createHash('sha256').update(v,'utf8').digest();
const eq=(a,b)=>timingSafeEqual(hash(a),hash(b));
const ready=env=>enabled(env)&&validKey(env.FOCUS_API_KEY);
const serviceStates=new Map();
const serviceTitles={politie:'Politie',ambulance:'Ambulance',brandweer:'Brandweer',depannage:'Depannage',burger:'Burger'};
export function focusIntegrationStatus(env=process.env,now=Date.now()){
 const active=ready(env);
 const services=Object.keys(serviceTitles).map(dept=>{
  const configured=dept==='politie'||Boolean(serviceRankCodes(env,dept));
  const s=serviceStates.get(dept)||{};
  const age=s.lastSuccessAt?now-Date.parse(s.lastSuccessAt):Infinity;
  const state=!active||!configured?'disabled':s.lastCode!=null&&s.lastCode!==200?'error':
   age>=0&&age<=15*60000?'connected':'waiting';
  const detail=!active?'FOCUS niet actief':!configured?'Functiecodes niet ingesteld':
   s.lastCode==null?'Nog geen geauthenticeerde oproep':
   'HTTP '+s.lastCode+(s.lastCount==null?'':' · '+s.lastCount+' leden')+
    (s.durationMs==null?'':' · '+s.durationMs+' ms')+
    (state==='waiting'?' · geen recente synchronisatie':'');
  return {dept,title:serviceTitles[dept],state,configured,detail,lastReceivedAt:s.lastReceivedAt??null,
   lastSuccessAt:s.lastSuccessAt??null,lastCode:s.lastCode??null,lastCount:s.lastCount??null,durationMs:s.durationMs??null};
 });
 const enabledServices=services.filter(s=>s.configured&&active);
 const status=!active?'disabled':enabledServices.some(s=>s.state==='error')?'error':
  enabledServices.every(s=>s.state==='connected')?'connected':'waiting';
 const lastReceivedAt=enabledServices.map(s=>s.lastReceivedAt).filter(Boolean).sort().at(-1)??null;
 const detail=(!enabled(env)?'FOCUS-export uitgeschakeld. ':
  !validKey(env.FOCUS_API_KEY)?'Geheime sleutel ontbreekt of is ongeldig. ':'')+
  services.map(s=>s.title+': '+s.detail).join(' | ')+'. Status sinds laatste serverstart.';
 return {id:'focus',title:'FOCUS · personeelsrooster',state:status,detail,lastReceivedAt,services};
}
function https(req,env){
 // Render terminates TLS at its ingress. Only trust its forwarded-proto
 // on that deployment; direct local access cannot assert HTTPS by header.
 return req.socket.encrypted===true||
  (env.RENDER==='true'&&req.get('x-forwarded-proto')==='https');
}
function peer(req){
 const address=req.socket.remoteAddress;
 return typeof address==='string'&&isIP(address)?address:'unknown';
}
async function readRestrictions(db,dept,people,now){
 const today=restrictionToday(now),out=new Map();
 // Bounded per-person reads: no global dossier export or broad collection
 // group query. Read only the sanction category; discard all private fields.
 for(let i=0;i<people.length;i+=8){
  await Promise.all(people.slice(i,i+8).map(async p=>{
   const key=dept+'_'+p.personId;
   const [record,cases]=await Promise.all([
    db.collection(SPECIALTY_RESTRICTION_COLLECTION).doc(key).get(),
    db.collection('bpd_cases').doc(key).collection('entries')
     .where('type','==','sanctie').limit(501).get()
   ]);
   if(cases.size>=501)throw Error('FOCUS: sanctiehistoriek onvolledig');
   const data=record.data()||{};
   if(record.exists&&(data.dept!==dept||data.discordId!==p.personId||
      !data.restrictions||typeof data.restrictions!=='object'))
    throw Error('FOCUS: beperkingsidentiteit ongeldig');
   const sanctions=cases.docs.map(x=>x.data());
   if(sanctions.some(x=>x?.dept!==dept||x?.subjectDiscordId!==p.personId))
    throw Error('FOCUS: sanctie-identiteit ongeldig');
   let trainings=[];
   if(sanctions.some(x=>isSivTrainingSanction(x)&&x.eventDate<=today&&x.endDate>=today)){
    const rows=await db.collection('bpd_training').doc(key).collection('records')
      .orderBy('createdAt','desc').limit(151).get();
    if(rows.size>=151)throw Error('FOCUS: opleidingshistoriek onvolledig');
    trainings=rows.docs.map(x=>x.data());
   }
   out.set(p.personId,focusRestrictionKeys({stored:data.restrictions||{},sanctions,trainings},today));
  }));
 }
 return out;
}
export function installFocusRosterRoutes(app,{
 getSnapshot,dbFactory=getFirestore,env=process.env,now=()=>new Date(),
 isHttps=req=>https(req,env),loadRestrictions=readRestrictions,
 log=event=>console.info('FOCUS_ROSTER',JSON.stringify(event))
}={}){
 const limits=new Map();
 const inflight=new Map();
 // Coalesce only requests for the same service; never mix service rosters.
 async function roster(dept,rankCodes){
  if(inflight.has(dept))return inflight.get(dept);
  const pending=(async()=>{
   const snapshot=await getSnapshot();
   const people=focusPersonnel(snapshot,dept);
   const at=now();
   const restrictions=await loadRestrictions(dbFactory(),dept,people,at);
   const personnel=people.map(p=>{
    if(!restrictions.has(p.personId))throw Error('FOCUS: ontbrekende beperkingscontrole');
    const row=focusRow(p,restrictions.get(p.personId));
    if(dept==='politie')return row;
    const label=typeof p.rank==='string'?p.rank.trim():'';
    const rank=rankCodes.get(label);
    // Unknown or missing mappings must not trigger partial or guessed grade updates.
    if(!rank)throw Error('FOCUS: onbevestigde dienstgraad');
    return {...row,rank,rankDisplay:label.slice(0,120),series:null};
   });
   return {dept,generatedAt:at.toISOString(),personnel};
  })().finally(()=>{inflight.delete(dept)});
  inflight.set(dept,pending);
  return pending;
 }
 app.all('/api/fivem/roster',async(req,res)=>{
  res.set('Cache-Control','no-store');
  for(const header of ['Access-Control-Allow-Origin','Access-Control-Allow-Credentials',
    'Access-Control-Allow-Headers','Access-Control-Allow-Methods'])res.removeHeader(header);
  const started=Date.now();
  const event={at:now().toISOString(),ip:peer(req),dept:null,status:null,count:null,durationMs:null};
  let authenticated=false;
  res.once('finish',()=>{
   event.status=res.statusCode;event.durationMs=Date.now()-started;
   if(authenticated&&event.dept){
    const previous=serviceStates.get(event.dept)||{};
    // Late completions must not overwrite a newer recorded request.
    if(!previous.lastReceivedAt||event.at>=previous.lastReceivedAt){
     serviceStates.set(event.dept,{lastReceivedAt:event.at,lastCode:event.status,lastCount:event.count,
      durationMs:event.durationMs,lastSuccessAt:event.status===200?event.at:previous.lastSuccessAt});
    }
   }
   // Never log a header, token, body, raw query, name or Discord ID.
   try{log(event)}catch{}
  });
  const fail=(status,error)=>res.status(status).json({error});
  if(req.method!=='GET'){res.set('Allow','GET');return fail(405,'Alleen GET toegestaan');}
  if(!isHttps(req))return fail(403,'HTTPS vereist');
  if(req.get('Origin')||req.get('Sec-Fetch-Site'))return fail(403,'Geen browser-toegang');
  if(!ready(env))return fail(503,'FOCUS-koppeling nog niet beschikbaar');
  const supplied=req.get('X-FOCUS-Key');
  if(!validKey(supplied))return fail(401,'Ongeldige sleutel');
  const current=eq(supplied,env.FOCUS_API_KEY),
    old=validKey(env.FOCUS_API_KEY_OLD)&&eq(supplied,env.FOCUS_API_KEY_OLD);
  if(!current&&!old)return fail(401,'Ongeldige sleutel');
  authenticated=true;
  const dept=req.query.dept===undefined?'politie':req.query.dept;
  if(typeof dept==='string'&&DEPTS.has(dept))event.dept=dept;
  const time=now().getTime(),fingerprint=hash(supplied).toString('hex');
  for(const [k,v] of limits)if(time-v.start>=60000)limits.delete(k);
  let window=limits.get(fingerprint);
  if(!window){window={start:time,count:0};limits.set(fingerprint,window);}
  if(++window.count>60){res.set('Retry-After',String(Math.max(1,Math.ceil((60000-time+window.start)/1000))));
   return fail(429,'Te veel aanvragen');}
  if(!event.dept)return fail(404,'Onbekende dienst');
  // Keep the existing police API unchanged. Other services are opt-in only
  // once the FOCUS administrator has confirmed their exact rank mappings.
  const rankCodes=serviceRankCodes(env,dept);
  if(dept!=='politie'&&!rankCodes)return fail(404,'Onbekende dienst');
  if(Object.keys(req.query).some(k=>k!=='dept'))return fail(400,'Ongeldige aanvraag');
  try{
   const result=await roster(dept,rankCodes);event.count=result.personnel.length;
   return res.json(result);
  }catch{return fail(503,'Personeelsgegevens tijdelijk niet betrouwbaar beschikbaar');}
 });
}

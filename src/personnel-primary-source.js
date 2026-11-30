// One-way canonical baseline: an immutable normalized legacy roster is
// copied ONCE into Firestore. Existing Firestore-created staff, approved edits,
// specialization state, police series, names and lifecycle audits remain the
// authoritative overlays and are NOT copied, overwritten or reset by this step.
// After a complete manifest exists, Google Sheets is never queried for roster.
import {createHash} from 'node:crypto';
export const PERSONNEL_PRIMARY_COLLECTION='bpd_personnel_primary_baseline';
const MANIFEST='_manifest';
const VALID_DEPARTMENTS=new Set(['politie','brandweer','ambulance','depannage','burger']);
const MAX_PERSONNEL=475;
const ID=/^\d{15,22}$/;
const cleanRow=row=>{
 const safe=JSON.parse(JSON.stringify(row));
 delete safe.sourceCells;
 delete safe.legacyGrid;
 delete safe.aliases;
 return {...safe,source:'firestore-primary'};
};
// Firestore does not guarantee JS object property insertion order on reads.
// Hash recursively sorted object keys, preserving array order and exact values.
const stable=value=>Array.isArray(value)?value.map(stable):
 value&&typeof value==='object'?
  Object.fromEntries(Object.keys(value).sort().map(key=>[key,stable(value[key])])):
 value;
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fingerprint=rows=>digest(stable(rows));
export function validatePrimaryPersonnelRows(rows){
 if(!Array.isArray(rows)||rows.length<10||rows.length>MAX_PERSONNEL)
  throw Error('Personeelsmigratie: onvolledige of te grote basislijst');
 const known=new Set(),normal=[];
 for(const raw of rows){
  if(!raw||!VALID_DEPARTMENTS.has(raw.dept)||!ID.test(String(raw.personId||''))||
     typeof raw.name!=='string'||!raw.name.trim())
    throw Error('Personeelsmigratie: ongeldige identiteit in basislijst');
  const key=raw.dept+'_'+raw.personId;
  if(known.has(key))throw Error('Personeelsmigratie: dubbele dienstidentiteit');
  known.add(key);
  normal.push({key,person:cleanRow(raw)});
 }
 if(!normal.some(x=>x.person.dept==='politie'))
  throw Error('Personeelsmigratie: politiepersoneelsbron ontbreekt');
 normal.sort((a,b)=>a.key.localeCompare(b.key));
 return {records:normal,checksum:fingerprint(normal.map(x=>x.person))};
}
export async function readPrimaryPersonnelSource(db,{verifyLegacy}={}){
 const collection=db.collection(PERSONNEL_PRIMARY_COLLECTION);
 const manifest=await collection.doc(MANIFEST).get();
 if(!manifest.exists)return null;
 const header=manifest.data();
 if(![1,2].includes(header?.version)||header.status!=='complete'||
    !Number.isSafeInteger(header.count)||header.count<10||
    header.count>MAX_PERSONNEL||!/^[a-f0-9]{64}$/.test(String(header.checksum||'')))
  throw Error('Firestore-personeelsbasis heeft geen geldige migratiemarkering');
 const results=await collection.limit(MAX_PERSONNEL+2).get();
 const records=results.docs.filter(doc=>doc.id!==MANIFEST)
  .sort((a,b)=>a.id.localeCompare(b.id));
 if(records.length!==header.count||results.size!==header.count+1)
  throw Error('Firestore-personeelsbasis is niet compleet');
 const prepared=validatePrimaryPersonnelRows(records.map(doc=>doc.data()));
 // Version 1 used insertion-order-sensitive JSON.stringify. Keep genuine
 // v1 baselines readable if their original hash still validates; new v2
 // manifests use canonical SHA-256 independent of Firestore field ordering.
 const normalized=prepared.records.map(x=>x.person);
 if(prepared.records.some((r,i)=>r.key!==records[i].id))
  throw Error('Firestore-personeelsbasis is niet consistent');
 if(header.version===2){
  if(prepared.checksum!==header.checksum)
   throw Error('Firestore-personeelsbasis is niet consistent');
 }else if(digest(normalized)!==header.checksum){
  // v1 was written atomically, but Firestore may reorder map fields.
  // Read the retired Sheets ONE FINAL TIME only to verify identical records
  // and the historical SHA-256; it must never overwrite the existing roster.
  if(typeof verifyLegacy!=='function')
   throw Error('Firestore-personeelsbasis v1 vereist veilige broncontrole');
  const historic=validatePrimaryPersonnelRows(await verifyLegacy());
  const original=historic.records.map(x=>x.person);
  if(digest(original)!==header.checksum||historic.checksum!==prepared.checksum||
     historic.records.some((r,i)=>r.key!==prepared.records[i]?.key))
   throw Error('Firestore-personeelsbasis is niet consistent');
  // Upgrading one manifest is the only migration repair write; all personnel
  // documents, current overrides and historical dossiers remain immutable.
  await db.runTransaction(async tx=>{
   const ref=collection.doc(MANIFEST),current=await tx.get(ref);
   if(current.get('version')!==1||current.get('checksum')!==header.checksum)
    throw Error('Personeelsmigratie is ondertussen gewijzigd; herlaad de pagina');
   tx.update(ref,{version:2,checksum:prepared.checksum,
    migrationVerification:'legacy-checksum-and-firestore-records-match'});
  });
 }
 return {rows:prepared.records.map(x=>x.person),count:records.length,
   primary:true,fetchedAt:header.createdAt};
}
export async function createPrimaryPersonnelSource(db,legacyRows,now=new Date()){
 const prepared=validatePrimaryPersonnelRows(legacyRows);
 const collection=db.collection(PERSONNEL_PRIMARY_COLLECTION);
 const manifest=collection.doc(MANIFEST);
 const old=await manifest.get();
 if(old.exists)return readPrimaryPersonnelSource(db,{
  verifyLegacy:async()=>legacyRows
 });
 const batch=db.batch();
 for(const entry of prepared.records)
  batch.create(collection.doc(entry.key),entry.person);
 batch.create(manifest,{status:'complete',version:2,
  count:prepared.records.length,checksum:prepared.checksum,
  createdAt:now.toISOString(),source:'one-time-readonly-legacy-import',
  legacySheetsModified:false,permissionsModified:false,
  historicalDossiersModified:false});
 await batch.commit(); // Atomic: no marker without every personnel record.
 return {rows:prepared.records.map(x=>x.person),
   count:prepared.records.length,primary:true,fetchedAt:now.toISOString()};
}

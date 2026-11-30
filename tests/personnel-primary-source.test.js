import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createPrimaryPersonnelSource,readPrimaryPersonnelSource,
 validatePrimaryPersonnelRows,PERSONNEL_PRIMARY_COLLECTION}
 from '../src/personnel-primary-source.js';
const getSource=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const id=n=>String(100000000000000000n+BigInt(n));
const roster=()=>Array.from({length:14},(_,i)=>({
 dept:i===0?'ambulance':i===1?'brandweer':i===2?'depannage':
   i===3?'burger':'politie',
 personId:id(i),name:'Medewerker '+i,call:String(200+i),rank:'Agent',
 status:'Actief',source:'google-sheets',sourceRow:i+2,
 sourceCells:['historische geheime cel']
}));
function mockDatabase(){
 const docs=new Map();
 const collection=path=>({
  doc:key=>({id:key,path:path+'/'+key,get:async()=>({
    exists:docs.has(path+'/'+key),
    data:()=>structuredClone(docs.get(path+'/'+key))
  })}),
  limit:n=>({get:async()=>{
    const entries=[...docs.entries()].filter(([k])=>k.startsWith(path+'/'))
      .sort(([a],[b])=>a.localeCompare(b)).slice(0,n);
    return {size:entries.length,docs:entries.map(([key,data])=>({
      id:key.slice(path.length+1),data:()=>structuredClone(data)
    }))};
  }})
 });
 return {docs,collection,batch:()=>{
   const ops=[];
   return {create:(ref,data)=>ops.push({ref,data}),
    async commit(){
     for(const op of ops)if(docs.has(op.ref.path))throw Error('ALREADY_EXISTS');
     for(const op of ops)docs.set(op.ref.path,structuredClone(op.data));
    }
   };
 }};
}
test('Atomic Firestore primary adoption preserves complete personnel baseline and source overlays',async()=>{
 const db=mockDatabase();
 const before=roster();
 db.docs.set('bpd_personnel_edits/politie_'+id(5),{call:'515',rank:'Eerste Inspecteur'});
 db.docs.set('bpd_personnel_lifecycle/politie_'+id(7),{state:'archived'});
 assert.equal(await readPrimaryPersonnelSource(db),null);
 const migrated=await createPrimaryPersonnelSource(db,before);
 assert.equal(migrated.primary,true);
 assert.equal(migrated.count,before.length);
 assert.equal(db.docs.get(PERSONNEL_PRIMARY_COLLECTION+'/_manifest').status,'complete');
 assert.equal(db.docs.get(PERSONNEL_PRIMARY_COLLECTION+'/_manifest').version,2);
 const after=await readPrimaryPersonnelSource(db);
 // Reordered nested Firestore object keys must not change the checksum.
 const first=before[0],primaryRef=PERSONNEL_PRIMARY_COLLECTION+'/'+first.dept+'_'+first.personId;
 const original=db.docs.get(primaryRef);
 db.docs.set(primaryRef,Object.fromEntries(Object.entries(original).reverse()));
 const reordered=await readPrimaryPersonnelSource(db);
 assert.equal(reordered.rows.length,before.length);
 assert.equal(after.rows.length,before.length);
 assert.equal(after.rows[0].source,'firestore-primary');
 assert.ok(after.rows.every(r=>!('sourceCells' in r)));
 assert.equal(db.docs.get('bpd_personnel_edits/politie_'+id(5)).call,'515');
 assert.equal(db.docs.get('bpd_personnel_lifecycle/politie_'+id(7)).state,'archived');
 const changed=roster().map(x=>({...x,name:'OLD BACKUP, DO NOT RESTORE'}));
 const repeat=await createPrimaryPersonnelSource(db,changed);
 assert.deepEqual(repeat.rows,after.rows,'A retired spreadsheet cannot overwrite the Firestore base');
});
test('Reject partial, duplicate and corrupt migrations instead of silently trusting Sheets',async()=>{
 const db=mockDatabase();
 assert.throws(()=>validatePrimaryPersonnelRows(roster().slice(0,2)));
 assert.throws(()=>validatePrimaryPersonnelRows([...roster(),roster()[0]]));
 assert.throws(()=>validatePrimaryPersonnelRows(roster().map(x=>({...x,personId:'???'}))));
 assert.throws(()=>validatePrimaryPersonnelRows(roster().map(x=>({...x,dept:'none'}))));
 const records=roster();
 await createPrimaryPersonnelSource(db,records);
 const ref=PERSONNEL_PRIMARY_COLLECTION+'/'+records[4].dept+'_'+records[4].personId;
 db.docs.set(ref,{...db.docs.get(ref),call:'999'});
 await assert.rejects(readPrimaryPersonnelSource(db),/consistent/);
});
test('MAIN source prioritizes committed Firestore before any legacy Google spreadsheet call',()=>{
 const server=getSource('src/server.js');
 assert.match(server,/const db=getFirestore\(\),existing=await readPrimaryPersonnelSource\(db\)/);
 assert.ok(server.indexOf('const db=getFirestore(),existing=await readPrimaryPersonnelSource(db)')<
   server.indexOf('const legacy=await queryLive();'));
 assert.match(server,/if\(cache\.data && Date\.now\(\)<cache\.expires &&\s*\(!forceRefresh\|\|cache\.primary\)\)/);
 assert.match(server,/source:cache\.primary\?'firestore-primary':'legacy-backup'/);
});

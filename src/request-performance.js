// Privacy-preserving backend timing. No Discord IDs, query strings, tokens,
// request bodies, raw URLs, IP addresses or identity fields enter these logs.
const known=new Set(['dashboard','personnel','member','dossiers','dossier',
 'organogram','training','training-requests','service-applications',
 'sollicitatiecentrum','users','activity','calendar','leave',
 'notifications','citizen-staff','citizen-dossiers','management',
 'discord','staff-activity','basic-observations','other']);
export function safeApiGroup(path){
 if(typeof path!=='string'||!path.startsWith('/api/'))return null;
 const group=path.split('/')[2];
 return known.has(group)?group:'other';
}
export function slowApiLogEntry({path,method,elapsedMs,statusCode},thresholdMs=1200){
 const group=safeApiGroup(path);
 if(!group||!['GET','POST','PATCH','PUT','DELETE'].includes(method)||
    !Number.isFinite(elapsedMs)||elapsedMs<thresholdMs||
    !Number.isInteger(statusCode)||statusCode<100||statusCode>599)return null;
 return 'PORTAL_SLOW_API module='+group+' duration_ms='+Math.round(elapsedMs)+
   ' status='+statusCode+' method='+method;
}

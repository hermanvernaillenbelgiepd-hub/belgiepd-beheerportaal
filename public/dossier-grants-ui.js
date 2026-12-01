export function setupDossierGrantUI({api,notice,$,option,cell}){
  let context=null;
  const names={politie:'Politie',brandweer:'Brandweer',ambulance:'Ambulance',depannage:'Depannage'};
  const section=$('dossierGrantSection');
  function error(e){notice('Dossierbeheer: '+e.message,true)}
  async function load(){
    if(!context){
      context=await api('/api/dossier-grants/context');
      if(!context.canManage&&!(context.canRequestOwn&&context.ownDepartments?.length)){
        section.dataset.authorized='no';section.hidden=true;return false}
    }
    section.dataset.authorized='yes';
    $('dossierGrantManagerArea').hidden=!context.canManage;
    $('dossierGrantSelfBox').hidden=!(context.canRequestOwn&&context.ownDepartments?.length);
    const own=$('dossierGrantSelfDept'),ownOld=own.value;own.replaceChildren();
    for(const dept of context.ownDepartments||[])own.append(option(dept,names[dept]||dept));
    if([...own.options].some(x=>x.value===ownOld))own.value=ownOld;
    $('dossierTesterBox').hidden=!(context.testEnvironment&&context.canAssignTester);
    const select=$('dossierGrantDept'),old=select.value;select.replaceChildren();
    for(const d of context.canManageDepartments)select.append(option(d,names[d]||d));
    if([...select.options].some(x=>x.value===old))select.value=old;
    if(context.canManage){
    const result=await api('/api/dossier-grants');
    const root=$('dossierGrantRows');root.replaceChildren();
    if(!result.grants?.length){
      const tr=document.createElement('tr'),td=cell(tr,'Nog geen handmatige dienstmachtigingen.');td.colSpan=5;root.append(tr);
    }
    for(const grant of result.grants||[]){
      const tr=document.createElement('tr'),name=document.createElement('div');name.className='name';name.textContent=grant.username||'Discord-lid';
      const id=document.createElement('small');id.textContent=grant.discordId;id.style.display='block';name.append(id);cell(tr,name);
      cell(tr,grant.dept==='alle'?'Alle diensten (TESTER)':names[grant.dept]||grant.dept);
      cell(tr,grant.level==='all-read'?'TESTER – alleen lezen':grant.level==='full'?'Volledige toegang':grant.level==='manage'?'Beperkte toegang':'Alleen lezen');
      cell(tr,grant.status==='active'?'Actief':'Ingetrokken');
      const box=document.createElement('div');box.className='controls';
      if(grant.status==='active'&&grant.dept!=='alle'){
        const button=document.createElement('button');button.type='button';button.className='danger';button.textContent='Intrekken';
        button.onclick=async()=>{
          if(!confirm('Toegang van '+grant.discordId+' voor '+(names[grant.dept]||grant.dept)+' intrekken?'))return;
          const reason=prompt('Motivering (minimaal 10 tekens):','Dienstmachtiging niet meer nodig');
          if(reason===null)return;
          button.disabled=true;
          try{
            await api('/api/dossier-grants/'+encodeURIComponent(grant.dept)+'/'+encodeURIComponent(grant.discordId)+'/revoke',
              {method:'POST',body:{reason}});
            notice('Dossierrecht ingetrokken.');await load();
          }catch(e){error(e);button.disabled=false}
        };
        box.append(button);
      }else if(grant.status==='active'&&grant.dept==='alle'){
        const button=document.createElement('button');button.type='button';
        button.className='danger';button.textContent='TESTER intrekken';
        button.onclick=()=>tester(false,grant.discordId);
        box.append(button);
      }else box.textContent='—';
      cell(tr,box);root.append(tr);
    }
    }
    const result=await api('/api/dossier-grants/requests');
    const requests=$('dossierGrantRequestRows');requests.replaceChildren();
    const rows=result.requests||[];
    if(!rows.length){
      const tr=document.createElement('tr');const td=cell(tr,'Geen aanvragen.');td.colSpan=5;requests.append(tr);
    }
    for(const item of rows){
      const tr=document.createElement('tr');
      cell(tr,item.discordId===context.actorDiscordId?'Mijn aanvraag':item.discordId);
      cell(tr,names[item.dept]||item.dept);
      cell(tr,({read:'Alleen lezen',manage:'Beperkt',full:'Volledig'})[item.level]||item.level);
      cell(tr,({pending:'In behandeling',approved:'Goedgekeurd',rejected:'Afgewezen'})[item.status]||item.status);
      const actions=document.createElement('div');actions.className='controls';
      if(item.canDecide&&context.canManage){
        for(const [decision,label] of [['approved','Goedkeuren'],['rejected','Afwijzen']]){
          const button=document.createElement('button');button.type='button';
          button.className=decision==='rejected'?'danger':'alt';button.textContent=label;
          button.onclick=async()=>{
            if(!confirm((decision==='approved'?'Goedkeuren':'Afwijzen')+
              ' van dossiermachtiging voor '+item.discordId+'?'))return;
            const reason=prompt('Motivering van 10–300 tekens:');
            if(reason===null)return;
            button.disabled=true;
            try{
              await api('/api/dossier-grants/requests/'+
                encodeURIComponent(item.dept)+'/'+encodeURIComponent(item.discordId)+
                '/decision',{method:'POST',body:{decision,reason}});
              notice('Dossiermachtigingsaanvraag '+(decision==='approved'?'goedgekeurd':'afgewezen')+
                ' en gelogd.');await load();
            }catch(e){error(e);button.disabled=false}
          };
          actions.append(button);
        }
      }else actions.textContent=item.status==='pending'?'Wacht op onafhankelijke goedkeuring':'Afgehandeld';
      cell(tr,actions);requests.append(tr);
    }
    return true;
  }
  function reset(){context=null;section.dataset.authorized='no';section.hidden=true}
  $('dossierGrantSelfForm').onsubmit=async e=>{
    e.preventDefault();
    const button=$('dossierGrantSelfSubmit');button.disabled=true;
    try{
      await api('/api/dossier-grants/requests',{method:'POST',body:{
        dept:$('dossierGrantSelfDept').value,level:$('dossierGrantSelfLevel').value,
        reason:$('dossierGrantSelfReason').value.trim()
      }});
      $('dossierGrantSelfReason').value='';
      notice('Je aanvraag is ingediend en gelogd. Er zijn nog geen rechten gewijzigd.');
      await load();
    }catch(e){error(e)}finally{button.disabled=false}
  };
  $('dossierGrantForm').onsubmit=async e=>{
    e.preventDefault();const b=$('dossierGrantSave');b.disabled=true;
    try{
      await api('/api/dossier-grants',{method:'POST',body:{
        discordId:$('dossierGrantId').value.trim(),dept:$('dossierGrantDept').value,
        level:$('dossierGrantLevel').value,reason:$('dossierGrantReason').value.trim()}});
      $('dossierGrantForm').reset();notice('Dossierrecht geregistreerd.');await load();
    }catch(err){error(err)}finally{b.disabled=false}
  };
  $('dossierGrantReload').onclick=()=>load().catch(error);
  async function tester(enabled,explicitId){
    const reason=prompt('Reden (minimaal 10 tekens):',
      enabled?'TEST: volledige dossierinzage controleren':'TESTER-toegang uitschakelen');
    if(reason===null)return;
    try{
      const input=(explicitId||$('dossierTesterId').value.trim());
      await api('/api/dossier-grants/tester',{method:'POST',body:{enabled,reason,...(input?{discordId:input}:{})}});
      notice(enabled?'TESTER actief: alle dossiers lezen. Open het dossiercentrum.':'TESTER uitgeschakeld.');
      await load();
    }catch(e){error(e)}
  }
  $('dossierTesterOn').onclick=()=>tester(true);
  $('dossierTesterOff').onclick=()=>tester(false);
  return {load,reset};
}

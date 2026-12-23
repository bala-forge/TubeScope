'use strict';
nav.roi=['radio','ROI · Channels'];
let roiData,roiTimer,roiSeq=0,roiFilter='all';
function updateRoiBadge(){
  const a=$('aside a[href="#roi"]');
  if(!a)return;
  a.querySelector('.count')?.remove();
  const n=roiData?.channels.reduce((n,c)=>n+c.unread.length,0);
  if(n)a.insertAdjacentHTML('beforeend',`<span class="count">${n}</span>`);
}
async function readRoi(command){
  clearTimeout(roiTimer);
  const seq=++roiSeq;
  try{
    const data=await api('roi',command);
    if(seq!==roiSeq)return;
    const seen=new Set(roiData?.channels.flatMap(c=>c.unread));
    for(const c of data.channels){
      const fresh=c.items.filter(v=>c.unread.includes(v.video_id)&&!seen.has(v.video_id));
      if(!fresh.length||!roiData)continue;
      toast(c.title+' · '+fresh[0].title);
      if(localStorage.roiAlerts==='yes'&&window.Notification?.permission==='granted')
        new Notification(c.title,{body:fresh[0].title,tag:c.id});
    }
    const changed=JSON.stringify(data)!==JSON.stringify(roiData);
    for(const key of roiPages.keys()){
      if(!data.channels.some(c=>key.startsWith(c.id+':')))roiPages.delete(key);
    }
    // Keep the previous first page adjacent to already-loaded history on a new upload.
    for(const c of data.channels){
      const prior=roiData?.channels.find(v=>v.id===c.id);
      if(!prior||prior.updated===c.updated)continue;
      for(const kind of ['video','short']){
        const page=roiPages.get(c.id+':'+kind);
        if(!page?.started&&!page?.loading)continue;
        const currentIds=new Set(c.items.map(v=>v.video_id));
        const older=prior.items.filter(v=>v.media_type===kind&&!currentIds.has(v.video_id));
        if(older.length&&c.items.some(v=>v.published_at>prior.updated))page.items.push(...older);
      }
    }
    roiData=data;
    updateRoiBadge();
    if(changed||command)drawRoi();
    return true;
  }catch(e){
    if(command||current==='roi')fail(e);
    if(!roiData&&current==='roi')page.innerHTML=empty('ROI unavailable',e.message,button('roiRefresh','Retry'));
  }finally{
    if(seq===roiSeq)roiTimer=setTimeout(()=>readRoi(),roiData?.checking?2000:20000);
  }
}
document.addEventListener('DOMContentLoaded',()=>readRoi());
screens.roi=()=>{page.innerHTML=loading('Reading watchlist…');drawRoi();};
function roiFile(d){return library.find(v=>v.video_id===d.video_id&&!v.generated_clip);}
function roiReady(d){const v=roiFile(d);return v&&readyForUpload(v);}
const roiChoices=new Map();
function roiSelection(c,items){
  const latest=items.find(v=>v.broadcast!=='upcoming')||items[0];
  const key=c.id+':'+roiFilter;
  const choice=roiChoices.get(key);
  if(!latest)return choice?.kind||'video';
  if(!choice||latest.published_at>choice.time||
      (latest.published_at===choice.time&&latest.video_id!==choice.id)||
      (!choice.manual&&choice.id===latest.video_id&&choice.kind!==latest.media_type)){
    roiChoices.set(key,{time:latest.published_at,id:latest.video_id,kind:latest.media_type});
  }
  return roiChoices.get(key).kind;
}
actions.roiFormat=value=>{
  const [id,kind]=value.split(':');
  const key=id+':'+roiFilter;
  roiChoices.set(key,{...roiChoices.get(key),kind,manual:true,time:roiChoices.get(key)?.time??0});
  drawRoi();
};
const roiPages=new Map(),roiOffsets=new Map();
function roiPage(c,kind){
  const key=c.id+':'+kind;
  const feed=c.feeds?.[kind];
  let page=roiPages.get(key);
  if(!page || (!page.started && !page.loading && page.next!==feed?.next)){
    page={next:feed?.next,items:[],seen:new Set()};
    roiPages.set(key,page);
  }
  return page;
}
function roiItems(c){
  const unique=new Map(c.items.map(v=>[v.video_id,v]));
  for(const kind of ['video','short']){
    for(const v of roiPage(c,kind).items)if(!unique.has(v.video_id))unique.set(v.video_id,v);
  }
  return [...unique.values()].sort((a,b)=>b.published_at-a.published_at);
}
actions.roiOlder=async value=>{
  const [id,kind]=value.split(':');
  const c=roiData.channels.find(c=>c.id===id);
  if(!c)return;
  const page=roiPage(c,kind),token=page.next;
  if(!token||page.loading)return;
  page.loading=true;
  page.error='';
  const btn=$(`[data-action="roiOlder"][data-value="${value}"]`);
  if(btn){btn.disabled=true;btn.textContent='Loading older uploads…';}
  try{
    const result=await api('roi/history',{id,kind,token});
    page.started=true;
    page.items.push(...result.items);
    page.seen.add(token);
    page.next=page.seen.has(result.next)?null:result.next;
  }catch(e){page.error=e.message;}
  finally{page.loading=false;drawRoi();}
};
function roiPager(c,kind){
  if(roiFilter!=='all')return '';
  const page=roiPage(c,kind);
  if(c.feeds?.[kind]?.error)return '<p>History unavailable. Refresh the channel to retry.</p>';
  if(!page.next)return '<small>End of available uploads</small>';
  return `<div class="roiPager">${page.error?`<small class="red">${esc(page.error)}</small>`:''}
    ${button('roiOlder',page.loading?'Loading older uploads…':page.error?'Retry':'Load older uploads','','secondary',c.id+':'+kind)}</div>`;
}
function bindRoiScroll(el){
  el.scrollTop=roiOffsets.get(el.dataset.key)||0;
  const check=()=>{
    if(!el.isConnected||el.scrollHeight-el.scrollTop-el.clientHeight>320)return;
    const btn=$('[data-action="roiOlder"]',el);
    if(!btn)return;
    const [id,kind]=btn.dataset.value.split(':');
    const page=roiPages.get(id+':'+kind);
    if(page&&!page.error&&!page.loading)actions.roiOlder(btn.dataset.value);
  };
  el.onscroll=check;
  requestAnimationFrame(check);
}
function roiPanel(c){
  const items=roiItems(c).filter(v=>roiFilter==='all'||(roiFilter==='new'?c.unread.includes(v.video_id):v.broadcast==='live'));
  const kind=roiSelection(c,items);
  const count=(type,n)=>roiFilter==='all'?Math.max(n,c.feeds?.[type]?.total||0):n;
  const rows=items.filter(v=>v.media_type===kind);
  const formats=['video','short'].map(type=>{
    const group=items.filter(v=>v.media_type===type);
    const unread=group.filter(v=>c.unread.includes(v.video_id)).length;
    return `<button type="button" data-action="roiFormat" data-value="${c.id}:${type}" aria-pressed="${kind===type}">${icon(type==='short'?'clapperboard':'square-play')}${type==='video'?'Videos':'Shorts'} <span>${count(type,group.length)}</span>${unread?`<small>${unread} new</small>`:''}</button>`;
  }).join('');
  return `<section class="panel roiPanel">
    <div class="split"><div class="row">${c.thumbnail?`<img alt="" class="roiAvatar" src="${esc(c.thumbnail)}">`:''}<div><h2>${esc(c.title)}</h2><small>${compact(c.subscribers)} subscribers · ${compact(c.views)} views · ${fmt(c.videos)} videos</small></div></div>
    ${ib('roiRemove','Stop monitoring','x',c.id)}</div>
    <div class="roiBar">
      <div class="roiFormats" role="group" aria-label="${esc(c.title)} upload format">${formats}</div>
      <div class="roiStatus"><small>${c.updated?'Checked '+esc(new Date(c.updated*1000).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})):'Awaiting first check'} · ${rows.length} loaded</small>${c.unread.length?button('roiRead','Mark '+c.unread.length+' read','','text',c.id):''}</div>
    </div>
    ${c.error?`<p class="red">${esc(c.error)}</p>`:''}
    <div class="roiScroll" tabindex="0" aria-label="${esc(c.title)} ${kind==='short'?'Shorts':'Videos'}" data-key="${c.id}:${roiFilter}:${kind}:${rows[0]?.video_id||''}">${rows.map(v=>`<article class="roiItem">
    <a class="roiThumb" aria-label="Watch ${esc(v.title)} on YouTube" href="https://www.youtube.com/${kind==='short'?'shorts/':'watch?v='}${enc(v.video_id)}" target="_blank" rel="noopener"><img loading="lazy" alt="Watch on YouTube" src="${esc(v.thumbnail)}">${v.duration&&v.broadcast==='none'?`<span>${durationText(v.duration)}</span>`:''}</a>
    <div class="stack tight"><small>${c.unread.includes(v.video_id)?'<b class="red">NEW · </b>':''}${v.estimated?'Format estimated · ':''}${clock(v.published_at)}${v.broadcast==='live'?' · LIVE · '+fmt(v.concurrent)+' watching':v.broadcast==='upcoming'?' · Upcoming':''}</small>
    <b>${esc(v.title)}</b><small>${fmt(v.views)} views · ${fmt(v.likes)} likes · ${fmt(v.comments)} comments</small>
    <small>${fmt(v.vph)} avg views/h ${v.gained!=null?' · +'+fmt(v.gained)+' in '+Math.round(v.seconds/60)+' min':''}</small>
    <div class="actions">${v.broadcast==='none'?button('roiPrepare','Prepare upload','','secondary',v.video_id):''}</div></div></article>`).join('')||'<p>No matching uploads yet.</p>'}${roiPager(c,kind)}</div></section>`;
}
function drawRoi(){
  if(current!=='roi'||!roiData)return;
  const draftsOpen=!!$('#roiDrafts[open]');
  for(const el of $$('.roiScroll'))roiOffsets.set(el.dataset.key,el.scrollTop);
  const {channels,minutes,checking,drafts,monitor_error}=roiData;
  const ready=drafts.filter(roiReady);
  page.innerHTML=heading('Region of interest',ib('roiRefresh','Refresh now','refresh-cw')+button('roiAdd','Add channels','plus','primary'),'Newest first · Each channel switches tabs when a new upload arrives')+
  `<div class="stack"><div class="split wrap"><div class="actions">${select('roiFilter','Videos',{all:'All uploads',new:'Unread',live:'Live now'},roiFilter)}${select('roiInterval','Check frequency',{...watchOptions,3:'Every 3 min',15:'Every 15 min'},minutes)}${button('roiAuto',roiData.auto_since?'Stop auto upload':'Auto upload · '+(roiTarget()?.name||'not set up'),'cloud-upload',roiData.auto_since?'primary':'secondary')}${button('roiAlerts',localStorage.roiAlerts==='yes'?'Alerts on':'Enable desktop alerts','bell')}</div><small>Public · New CC BY uploads only · Credits retained · ${checking?'Checking YouTube…':channels.length+' channels monitored'}</small></div>
  ${monitor_error?`<p class="red">${esc(monitor_error)}</p>`:''}
  ${drafts.length?`<details class="panel" id="roiDrafts" ${draftsOpen?'open':''}><summary>Upload drafts · ${ready.length} ready</summary>
  ${drafts.map(d=>`<div class="split wrap roiDraft"><span>${esc(d.title)}<small> → ${esc(d.destination)}</small></span><div class="actions">${roiReady(d)?button('roiReview','Review upload','','secondary',d.video_id):'<small>'+(roiFile(d)?.uploaded_id?'Uploaded':roiFile(d)?'Queued':'Awaiting file · Check Activity')+'</small>'}${roiFile(d)?ib('roiDeleteFile','Permanently delete local file and draft','trash-2',d.video_id,'dangerText'):''}${ib('roiDiscard','Remove draft only','x',d.video_id)}</div></div>`).join('')}
  ${ready.length>1?button('roiReview','Review batch','cloud-upload','primary'):''}</details>`:''}
  <div class="roiGrid">${channels.map(roiPanel).join('')||empty('Monitor your first channel','Paste a channel link or @handle.',button('roiAdd','Add channels'))}</div></div>`;
  for(const el of $$('.roiScroll'))bindRoiScroll(el);
}
actions.roiAdd=()=>dialog('Monitor channels',`<label>Channel links or @handles, one per line<textarea id="roiLinks" rows="5"></textarea></label>${button('roiSave','Start monitoring','plus','primary')}`);
actions.roiSave=async(_,btn)=>{
  btn.disabled=true;
  try{if(await readRoi({action:'add',channels:$('#roiLinks').value.split(/\n/).map(s=>s.trim()).filter(Boolean)}))modal.close();}finally{btn.disabled=false;}
};
// The destination comes from tubescope.config.json (see README → Automatic uploads).
function roiTarget(){return typeof autoChannel==='object'&&autoChannel?autoChannel:null;}
actions.roiAuto=()=>{
  if(!roiData.auto_since&&!roiTarget())throw Error('Set auto_upload_channel in tubescope.config.json, then restart TubeScope.');
  return readRoi({action:'auto',enabled:!roiData.auto_since});
};
actions.roiRefresh=()=>readRoi({action:'refresh'});
actions.roiRemove=id=>{
  const channel=roiData.channels.find(c=>c.id===id);
  if(!channel)return;
  dialog('Stop monitoring?',`<form id="stopMonitor" class="stack">
    <div class="row">${channel.thumbnail?`<img class="roiAvatar" alt="" src="${esc(channel.thumbnail)}">`:''}
    <div><h3>${esc(channel.title)}</h3><small>Remove this panel and stop new upload alerts.</small></div></div>
    <label>Removal password<input type="password" required maxlength="256" autocomplete="off" id="stopPassword"></label>
    <p class="error red" role="alert"></p>
    <div class="actions confirmBar">${button('close','Cancel')}<button class="danger" type="submit">Stop monitoring</button></div></form>`);
  const form=$('#stopMonitor'),field=$('#stopPassword');
  field.focus();
  modal.addEventListener('close',()=>{field.value='';},{once:true});
  form.onsubmit=async event=>{
    event.preventDefault();
    const submit=$('[type=submit]',form);
    submit.disabled=true;
    try{
      if(await readRoi({action:'remove',id,password:field.value})){
        if(form.isConnected)modal.close();
        toast('Stopped monitoring '+channel.title);
      }else{field.value='';field.focus();}
    }finally{submit.disabled=false;}
  };
};
actions.roiRead=id=>readRoi({action:'read',id});
changes.roiInterval=m=>readRoi({action:'interval',minutes:+m});
changes.roiFilter=f=>{roiFilter=f;drawRoi();};
actions.roiAlerts=async()=>{
  if(localStorage.roiAlerts==='yes')localStorage.roiAlerts='no';
  else if(window.Notification&&await Notification.requestPermission()==='granted')localStorage.roiAlerts='yes';
  else toast('Allow desktop notifications in your browser. In-app alerts stay on.');
  drawRoi();
};
actions.roiPrepare=id=>{
  const v=roiData.channels.flatMap(roiItems).find(v=>v.video_id===id);
  dialog('Prepare upload',`<b>${esc(v.title)}</b><p>${esc(v.channel)} · ${v.license==='creativeCommon'?'Creative Commons · Credit retained':'Check permission with the creator'}</p>
  <label><input type="checkbox" id="roiBrand"> Replace authorized channel mentions with my main channel name. Keep credits and links.</label>
  <label><input type="checkbox" id="roiRights"> I have permission to download and publish the footage and audio.</label>
  ${button('roiDownload','Download and prepare draft','folder-down','primary',id)}`);
};
actions.roiDownload=async(id,btn)=>{
  btn.disabled=true;
  try{
    const source=roiData.channels.find(c=>roiItems(c).some(v=>v.video_id===id));
    if(!source)throw Error('Refresh the channel and choose the video again.');
    await api('roi/draft',{id,channel_id:source.id,rights:$('#roiRights').checked,brand:$('#roiBrand').checked});
    modal.close();toast('Preparing your upload draft');await readRoi();await loadLibrary();
  }finally{btn.disabled=false;}
};
actions.roiDeleteFile=id=>{
  const draft=roiData.drafts.find(d=>d.video_id===id);
  const file=draft&&roiFile(draft);
  if(!file)return;
  confirmDelete('Permanently delete the local video and draft?',nameList([draft.title])+trashNote,'Delete permanently',async()=>{
    await trashFolders([file.folder]);
    await api('roi/draft',{id,remove:true});
    await readRoi();
  });
};
actions.roiDiscard=async id=>{
  if(confirm('Remove this draft? The library file stays saved.')){
    await api('roi/draft',{id,remove:true});await readRoi();
  }
};
actions.roiReview=id=>{
  const rows=roiData.drafts.filter(d=>(!id||id===d.video_id)&&roiReady(d));
  openBatchEditor(rows.map(d=>({...roiFile(d),...d,roi_id:d.video_id})));
};

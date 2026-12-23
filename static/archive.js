'use strict';

function transferRows(results) {
  return results.map((item,i)=>`<div class="transferResult">
    <span>${i+1}</span><div><b>${esc(item.title)}</b>${item.folder?`<small>${esc(item.folder)}</small>`:''}
    ${item.error?`<small class="red">${esc(item.error)}</small>`:''}</div>
    <span>${esc(item.state)}</span>
    ${item.uploaded_id?link('https://youtu.be/'+enc(item.uploaded_id),'Watch'):
      item.folder?ib('copy','Copy folder path','copy',item.folder):''}</div>`).join('');
}
function archiveItems() {
  const job=statusData.jobs?.download||statusData.completed?.download;
  const items=new Map(library.map(v=>[v.folder,v]));
  return (job?.results||[]).map(row=>items.get(row.folder)).filter(Boolean);
}
function updateTransfers() {
  const el=$('#archiveResults')||$('#uploadResults');
  if(!el)return;
  const downloading=el.id==='archiveResults', kind=downloading?'download':'upload';
  const active=statusData.jobs?.[kind], job=active||statusData.completed?.[kind];
  const free=statusData.free_bytes;
  const storage=$('#freeStorage');
  if(storage && free!=null) {
    storage.textContent=(free/1e9).toFixed(2)+' GB free'+(free<2e9?' · Low space':'');
    storage.title='Free space in current library.'+(free<2e9?' Large jobs may stop.':'');
    storage.classList.toggle('red',free<2e9);
  }
  if(!job) {el.hidden=true;return;}
  const results=job.results||[], ready=downloading?archiveItems().filter(readyForUpload):[];
  const failed=results.filter(row=>row.error);
  const stamp=JSON.stringify([job.id,job.status_text,results.length,ready.length,!!active]);
  if(el.lastStamp===stamp)return;
  el.lastStamp=stamp;
  const expanded=$('details',el)?.open, scroll=$('.transferList',el)?.scrollTop||0;
  el.hidden=false;
  el.innerHTML=`<div class="split wrap"><div><h3>${esc(job.status_text)}</h3>
    <small>${active?'Running one at a time':results.length+' processed'}${failed.length?' · '+failed.length+' failed':''}</small></div>
    <div class="actions">${ready.length?button('batchDownloads','Batch upload ('+ready.length+')','cloud-upload','primary'):''}
    ${downloading && archiveItems().length?button('clipDownloads','Make Shorts','clapperboard'):''}
    ${failed.length&&!active?button(downloading?'retryDownloads':'reviewFailed','Review failed','refresh-cw'):''}
    ${button('go','Activity','activity','text','activity')}</div></div>
    ${active?`<progress max="100" value="${job.progress}"></progress>`:''}
    ${job.last_error?`<small class="red">${esc(job.last_error)}</small>`:''}
    ${results.length?`<details ${expanded?'open':''}><summary>${downloading?'Files and folders':'Upload results'} · ${results.length}</summary>
      <div class="transferList">${transferRows(results)}</div></details>`:''}`;
  if($('.transferList',el))$('.transferList',el).scrollTop=scroll;
}
actions.batchDownloads=()=>openBatchEditor(archiveItems());
actions.reviewFailed=()=>{
  const failed=statusData.completed.upload.results.filter(r=>r.error);
  openBatchEditor(failed.map(r=>library.find(v=>v.folder===r.folder)));
};
actions.clipDownloads=()=>{
  const items=archiveItems().filter(v=>!clipQueue.has(clipKey(v)));
  if(items.length+clipQueue.size>10) {
    go('library');
    toast('Choose up to 10 originals in the library, then select Make Shorts.');
    return;
  }
  items.forEach(v=>addSource(v));
  clipOptions.format='short';
  go('shorts');
};
actions.retryDownloads=()=>showLinkList(statusData.completed.download.results.filter(r=>r.error).map(r=>r.url));
actions.pasteLinks=()=>showLinkList([]);
function showLinkList(links) {
  dialog('Download video links',`<div class="stack"><label>One YouTube video or Short per line
    <textarea id="downloadLinks" rows="7" placeholder="https://www.youtube.com/watch?v=…">${esc(links.join('\n'))}</textarea></label>
    <small>Uses the save folder and options on Download. Duplicate links are combined.</small>
    ${button('queueLinks','Download in order','download','primary')}</div>`);
}
actions.queueLinks=async(_,btn)=>{
  const urls=$('#downloadLinks').value.trim().split(/\s+/).filter(Boolean);
  if(!urls.length)throw Error('Paste at least one YouTube video link.');
  btn.disabled=true;
  try {await startDownloads(urls);modal.close();}
  finally {btn.disabled=false;}
};
actions.checkArchive=async()=>{
  const {items}=await api('library/incomplete');
  const completed=new Set(library.map(v=>v.video_id).filter(Boolean));
  const missing=new Set(items.filter(v=>v.id&&!completed.has(v.id)).map(v=>v.id));
  dialog('Incomplete folders',`<div class="stack">
    <p>${items.length} folders contain download details or fragments without a video. These folders are excluded from uploads.</p>
    <div class="transferList">${items.map(item=>`<div class="transferResult"><span></span><div><small>${esc(item.folder)}</small></div>
      <span>${!item.id?'No video ID':completed.has(item.id)?'Copy in library':'Missing video'}</span>
      ${ib('copy','Copy folder path','copy',item.folder)}</div>`).join('')}</div>
    ${missing.size?button('recoverLinks','Review missing links ('+missing.size+')','download','primary'):''}
  </div>`);
  actions.recoverLinks=()=>showLinkList([...missing].map(id=>'https://youtu.be/'+id));
};

'use strict';

let channelState, monitorRequest=0, monitorTimer, lastAlertRead=0, monitorTab='videos';
const monitorUrl='channel/monitor';
const watchOptions={0:'Paused',5:'Every 5 min',10:'Every 10 min',30:'Every 30 min',60:'Every hour'};
function signedCount(n) {return n==null?'—':(n>0?'+':'')+fmt(n);}
function updateMonitorBadge(){
  const link=$('aside a[href="#insights"]');
  if(!link)return;
  link.querySelector('.count')?.remove();
  const events=channelState?.events||[];
  if(current==='insights' && monitorTab==='events' && $('#channelMonitor'))lastAlertRead=events[0]?.at||lastAlertRead;
  const unread=events.filter(e=>e.at>lastAlertRead).length;
  if(unread)link.insertAdjacentHTML('beforeend',`<span class="count" title="New channel alerts">${unread}</span>`);
}
function scheduleMonitor(ms) {
  clearTimeout(monitorTimer);
  monitorTimer=setTimeout(()=>checkChannel(),ms);
}
async function checkChannel(command) {
  const seq=++monitorRequest;
  clearTimeout(monitorTimer);
  try {
    const result=await api(monitorUrl,command);
    if(seq!==monitorRequest)return;
    const prior=channelState;
    channelState=result;
    updateMonitorBadge();
    if(!result.connected) {
      drawMonitor();
      scheduleMonitor(60000);
      return;
    }
    const data=result.data;
    if(data && data.updated!==prior?.data?.updated && !result.error) {
      if(prior?.data?.account.id===data.account.id && data.events.length) {
        const event=data.events[0];
        toast(event.label+' · '+event.title);
      }
      liveReads.delete('youtube?mine=1');
      if(current==='insights' && insightView==='channel' && recentUploads?.account?.id===data.account.id) {
        const old=new Map(recentUploads.items.map(v=>[v.video_id,v]));
        recentUploads={account:data.account,updated:data.updated,items:data.items.map(v=>({
          ...old.get(v.video_id),...v,channel:data.account.title,channel_id:data.account.id,
          published_at:Date.parse(v.published)/1000,
          vph:v.views==null?null:Math.round(v.views/Math.max(1,(data.updated-Date.parse(v.published)/1000)/3600))
        }))};
        if(growthMode==='recent'&&!modal.open)drawGrowth();
      }
    }
    if(JSON.stringify(result)!==JSON.stringify(prior)||command)drawMonitor();
    const waiting=result.checking || (result.minutes && (!result.next_check || Date.now()>=result.next_check*1000));
    scheduleMonitor(waiting?1600:Math.min(30000,Math.max(2500,(result.next_check||Infinity)*1000-Date.now()+500)));
  } catch(error) {
    if(seq!==monitorRequest)return;
    scheduleMonitor(20000);
    if(command){drawMonitor();fail(error);}
    else if($('#monitorNote'))$('#monitorNote').textContent='Monitor offline · retrying';
    else if($('#channelMonitor'))$('#channelMonitor').innerHTML=empty('Monitor unavailable',error.message,button('checkChannel','Retry'));
  }
}
document.addEventListener('DOMContentLoaded',()=>checkChannel());
actions.resumeMonitor=()=>checkChannel({minutes:10});
actions.checkChannel=()=>checkChannel({refresh:true});
changes.monitorInterval=minutes=>checkChannel({minutes:Number(minutes)});
actions.monitorView=tab=>{monitorTab=tab;drawMonitor();updateMonitorBadge();};
actions.manageBackups=()=>{
  if(channelState.backup)return checkChannel({backup:false});
  const account=channelState.data.account;
  dialog('Back up new public videos?',`<p>While monitoring <b>${esc(account.title)}</b>, TubeScope will queue newly public, processed recordings for download. This starts with the next check and skips your existing uploads.</p>
    <small>Current library · ${esc(root)}. Keep TubeScope running. Access and free space can limit downloads. Backups stop when monitoring is paused or the server restarts.</small>
    <label class="row"><input type="checkbox" id="backupRights">I have permission to download and archive these videos.</label>
    <div class="actions">${button('confirmBackups','Enable auto-backup','folder-down','primary',account.id)}${button('close','Cancel')}</div>`);
};
actions.confirmBackups=async id=>{
  if(!$('#backupRights').checked)throw Error('Confirm permission to archive new public videos.');
  await checkChannel({backup:true,rights:true,channel:id});
  if(channelState?.backup)modal.close();
};
function drawMonitor(){
  const box=$('#channelMonitor'), state=channelState;
  updateMonitorBadge();
  if(!box)return;
  if(!state){box.innerHTML=loading('Checking your channel…');return;}
  if(!state.connected){box.innerHTML=empty('Connect your YouTube channel','Sign in to monitor your uploads and manage videos.',button('go','Open settings','log-in','primary','settings'));return;}
  const data=state.data, account=data?.account;
  const checking=state.checking||state.minutes&&!state.next_check;
  const note=checking?'Checking YouTube…':!state.minutes?'Monitoring paused':state.error?'Check failed · retry scheduled':'Monitoring';
  const controls=`<div class="split wrap"><div><h2 class="row">${icon('radio')}${esc(account?.title||'Channel monitor')}</h2>
    <small id="monitorNote"><i class="monitorDot ${!state.minutes||state.error?'paused':''}"></i>${note}${data?' · Last reading '+clock(data.updated):''}${state.next_check&&!checking?' · Next '+new Date(state.next_check*1000).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}):''}</small></div>
    <div class="actions">${select('monitorInterval','Automatic channel checks',watchOptions,state.minutes,'clock')}
    ${state.minutes?button('checkChannel','Check now','refresh-cw','secondary'):button('resumeMonitor','Resume','play','secondary')}
    ${button('openBatch','Batch upload','cloud-upload','primary')}</div></div>
    ${state.error?`<p class="red">${esc(state.error)}${data?' Showing the last successful reading.':''}</p>`:''}`;
  if(!data){box.innerHTML=controls;return;}
  const liveNow=data.items.filter(v=>v.broadcast==='live');
  const stat=(key,title,ic)=>`<div><small class="row">${icon(ic)}${title}</small>
    <strong>${fmt(account[key])}</strong>${data.change[key]!=null?`<span class="readingDelta">${signedCount(data.change[key])}</span>`:''}</div>`;
  const events=state.events;
  const items=data.items;
  const list=monitorTab==='videos' ? items.map(v=>`<article class="monitorRow">
    ${thumbnail(v)?`<img alt="" loading="lazy" src="${esc(thumbnail(v))}">`:icon('video')}
    <div><b>${esc(v.title)}</b><small>${esc(v.visibility)}${v.scheduled?' · Scheduled '+clock(Date.parse(v.scheduled)/1000):''}${v.processing!=='processed'?' · '+esc(v.processing):''} · ${fmt(v.views)} views${v.views_change!=null?' ('+signedCount(v.views_change)+')':''} · ${fmt(v.likes)} likes · ${fmt(v.comments)} comments</small></div>
    <div class="actions">${button('editChannelVideo','Edit details','pencil-line','secondary',v.video_id)}
    ${v.broadcast==='none'?ib('monitorShort','Make Shorts','clapperboard',v.video_id):''}
    ${link('https://youtu.be/'+enc(v.video_id),'Watch','circle-play')}</div></article>`).join('')||'<small>No recent uploads were returned.</small>'
    :monitorTab==='events'?events.map(e=>`<div class="split wrap"><span>${esc(e.label)} · ${esc(e.title)}</span><small>${clock(e.at)}</small></div>`).join('')||'<small>New uploads, visibility changes, failed processing and comment increases will appear after another check.</small>'
    :table(['Reading','Channel views','Subscribers'],[...state.history].reverse().map(s=>[clock(s.at),fmt(s.views),fmt(s.subscribers)]));
  const scroll=$('.monitorList',box)?.scrollTop||0;
  box.innerHTML=controls+`<div class="monitorStats">${stat('subscribers','Subscribers','users')}${stat('views','Channel views','eye')}${stat('videos','Public videos','video')}</div>
  <small>YouTube totals can lag. Subscriber totals can be rounded or hidden. ${data.since?'Changes since '+clock(data.since)+'.':'Changes appear after a second reading.'}</small>
  ${liveNow.map(v=>`<div class="notice"><strong>LIVE · ${esc(v.title)}</strong> · ${v.concurrent==null?'Viewer count unavailable':fmt(v.concurrent)+' watching now'}</div>`).join('')}
  ${data.warning?`<small>${esc(data.warning)}</small>`:''}
  <div class="split wrap">${tabs({videos:'Manage videos',events:'Alerts'+(events.length?' ('+events.length+')':''),history:'History'},monitorTab,'monitorView')}
    ${state.minutes?button('manageBackups',state.backup?'Stop auto-backup':'Set up auto-backup','folder-down','secondary'):''}</div>
  <div class="monitorList">${list}</div>
  <small>${monitorTab==='videos'?'Up to 30 recent uploads plus active broadcasts.':monitorTab==='history'?'Last 24 hours while the server runs.':'Latest 40 channel alerts.'} Monitoring runs while TubeScope is open.</small>`;
  $('.monitorList',box).scrollTop=scroll;
}
actions.monitorShort=id=>{
  const v=channelState.data.items.find(item=>item.video_id===id);
  addSource(v);
  clipOptions.format='short';
  go('shorts');
};
let editingVideo;
actions.editChannelVideo=async id=>{
  if(!channelState?.data?.account)await checkChannel({refresh:true});
  if(!channelState?.data?.account)return toast('Connect the upload channel in Settings to edit this video.');
  const account=channelState.data.account;
  const row=await api('channel/video?id='+enc(id)+'&channel='+enc(account.id));
  if(channelState?.data?.account.id!==account.id)return;
  editingVideo={...row,tags:row.tags.join(', '),account:account.title};
  showVideoEditor();
};
function showVideoEditor(){
  const v=editingVideo;
  dialog('Edit YouTube details',`<small>${esc(v.account)} · ${esc(v.id)}</small>
    ${field('Title','channelTitle',v.title,'maxlength="100" required')}
    ${area('Description','channelDescription',v.description,6)}
    ${area('Tags (comma-separated)','channelTags',v.tags,2,500)}
    <small>Visibility, schedule and video files will stay unchanged.</small>
    ${!channelState.can_edit?'<p>To save edits, grant video management access with the same Google account. Your existing permissions will be retained.</p>':''}
    <div class="actions">${button('reviewVideoEdit',channelState.can_edit?'Review changes':'Connect management','pencil-line','primary')}${button('close','Cancel')}</div>`);
}
actions.reviewVideoEdit=async(_,btn)=>{
  const v=editingVideo;
  v.title=$('#channelTitle').value.trim();
  v.description=$('#channelDescription').value;
  v.tags=$('#channelTags').value;
  if(!v.title || /[<>]/.test(v.title+v.description+v.tags) || new TextEncoder().encode(v.description).length>5000)
    throw Error('Enter a title and a description under 5,000 bytes. Remove angle brackets.');
  if(!channelState.can_edit){
    btn.disabled=true;
    try {
      await api('channel/connect',{});
      await checkChannel();
      if(!channelState.can_edit)throw Error('Management permission was not granted.');
    }finally{btn.disabled=false;}
  }
  if(!modal.open||editingVideo!==v)return;
  dialog('Update this YouTube video?',`<p>${esc(v.account)} · ${esc(v.id)}</p><h3>${esc(v.title)}</h3>
    <p style="white-space:pre-wrap">${esc(v.description||'No description')}</p><small>${esc(v.tags||'No tags')}</small>
    <div class="actions">${button('saveVideoEdit','Update on YouTube','check','primary')}${button('resumeEdit','Back')}</div>`);
};
actions.resumeEdit=showVideoEditor;
actions.saveVideoEdit=async(_,btn)=>{
  const v=editingVideo;
  btn.disabled=true;
  try {
    await api('channel/video',{...v,tags:v.tags.split(',').map(t=>t.trim()).filter(Boolean),confirm:true});
    modal.close();
    editingVideo=null;
    liveReads.delete('youtube?mine=1');
    toast('Video details updated on YouTube');
    await checkChannel();
  } finally {btn.disabled=false;}
};

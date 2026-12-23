'use strict';
let recState=localStorage.recState??feedState, recLanguage=localStorage.recLanguage??feedScript;
if(!Object.hasOwn(indiaStates,recState))recState='';
if(!Object.hasOwn(feedLanguages,recLanguage))recLanguage='all';
let recVersion=0;
screens.recommend=()=>{
  page.innerHTML=heading('Recommendations', liveBar()+ib('refreshRecommendations','Refresh recommendations','refresh-cw'))+
    `<div class="stack recPage">
      <section class="panel recTools split wrap"><div id="recChannel"></div>
      <div class="actions">${select('recState','State or territory',{'':'India · All states',...indiaStates},recState,'earth')}
      ${select('recLanguage','Language by writing system',{all:'All languages',...feedLanguages},recLanguage,'languages')}
      ${ib('recHelp','How topics are ranked','info')}</div></section>
      <div id="autoPanel"></div><div id="recSelection" hidden></div><div id="recJobs" hidden></div><div id="recList"></div></div>`;
  syncRecSelection();
  syncRecJobs(); drawAuto();
  loadRecommendations();
};
changes.recState=value=>{localStorage.recState=recState=value;loadRecommendations();};
changes.recLanguage=value=>{localStorage.recLanguage=recLanguage=value;loadRecommendations();};
actions.refreshRecommendations=()=>loadRecommendations(true);
actions.recHelp=()=>dialog('How topics are ranked',
  '<p>TubeScope checks up to 500 Google Trending Now topics in the selected Indian region. The language filter uses the writing system of each search.</p><p>Recent trends with higher estimated traffic rank higher. Telugu topics receive a boost when most recent titles use Telugu script or mention Telugu. Shared title words, tags and saved niche topics carry more weight than broad subject matches. Exact repeats are downranked. These are reasons to test a topic, not predicted views.</p><p>YouTube evidence uses a national sample of up to 25 high-view results per visible topic published in the past day. Shorts are checked against channel playlists where available. Estimated formats use duration and hashtags. Recent views/hr uses changes between observations. Average views/hr uses total views and age, with a one-hour minimum. That search is reused for 30 minutes. Regional trends refresh every 10 minutes when this tab is visible.</p>');
function recommendationCard(item,index){
  const ref=item.ref;
  const source=ref?(ref.niche?'Saved niche':'Recent upload'):'Regional discovery';
  const gold=ref && /gold|బంగారం|బంగారు/i.test(ref.title);
  const angle=item.recent?'Follow up with what has changed since your last video.':
    gold && /దిగుమతి|\bimports?\b/i.test(item.term)?'బంగారం దిగుమతి ఖర్చు పెరిగితే 10 గ్రాముల ధర ఎలా మారుతుంది? Show one example with dated prices.':
    /తెల్ల పులి/.test(item.term)?'తెల్ల పులి రంగు తెల్లగా ఎందుకు ఉంటుంది? Compare the coat patterns of two tigers and explain the genetics.':
    /\bshares?\b|\bstocks?\b/i.test(item.term)?'Compare the latest and previous closing prices. Check the company’s filings before explaining the change.':
    item.reason.endsWith('wildlife')?'Open with a surprising comparison, then show how the animal adapts.':
    item.reason.endsWith('markets and trade')?'Explain how this affects everyday prices using one worked example.':
    item.reason.endsWith('precious metals')?'Compare two dated prices and show the difference per gram.':
    'Start with the latest verified development, then answer one question viewers are likely to ask.';
  const url='https://trends.google.com/trends/explore?date=now%201-d&geo='+enc(item.geo)+'&q='+enc(item.term);
  return `<article class="panel recCard">
    <div class="split"><span class="recRank">${String(index+1).padStart(2,'0')} · ${ref?'Channel match':'Regional trend'}</span>${bookmark(item.term)}</div>
    <h2>${esc(item.term)}</h2>
    <div class="recStats"><strong>${volume(item)} searches</strong><small>Started ${age(item.started)}</small></div>
    <div class="recWhy"><strong>${item.languageMatch?'Telugu · ':''}${esc(item.reason||source)}</strong>
    <p>${ref?esc(source+' · '+ref.title):'High interest in '+esc(marketLabel(item.geo))+'. No direct match in your recent uploads or niches.'}</p></div>
    <p><strong>Video angle</strong> · ${angle}</p>
    <section class="recMedia" data-topic-index="${index}"><small>Checking YouTube India…</small></section>
    <div class="actions">
    <a class="btn" target="_blank" rel="noopener noreferrer" href="${esc(url)}">Google Trends ${icon('external-link')}</a></div>
  </article>`;
}
async function loadRecommendations(force=false){
  const list=$('#recList'), label=$('#recChannel'), rev=++recVersion;
  if(!list)return;
  const valid=()=>rev===recVersion && list.isConnected;
  recObserver?.disconnect();
  recQueue=[];
  label.textContent='Checking channel and regional demand…';
  const keep=recPage?.state===recState && recPage.language===recLanguage && !!list.querySelector('.recGrid');
  if(!keep)list.innerHTML=loading('Ranking current searches…');
  const path='trends?geo=IN&recommend=1&state='+enc(recState)+'&script='+enc(recLanguage);
  try{
    const [feed,channel]=await Promise.all([readFeed(path,force),readFeed('youtube?mine=1',force).catch(()=>null)]);
    if(!valid())return;
    const uploads=channel?.items||[];
    const ranked=TopicEngine.rank(feed.items,uploads,nicheTopics());
    const matches=ranked.filter(t=>t.fit);
    const picks=[...matches,...ranked.filter(t=>!t.fit)];
    label.innerHTML=`<strong>${esc(channel?.account?.title||'No channel data')}</strong>
      <small>${uploads.length} recent uploads ${channel?.stale?'(cached)':''} · ${ranked.length} trends checked · ${freshness(feed)}</small>`;
    if(!picks.length){
      list.innerHTML=empty('No matching trends','Try another state or writing system.',button('recReset','Show all India'),'trending-up');return;
    }
    const previous=new Map();
    let anchor, target=18;
    if(keep && recPage.ownId===channel?.account?.id){
      target=recPage.offset;
      for(const box of $$('.recMedia',list)){
        const term=recPage.picks[Number(box.dataset.topicIndex)].term;
        const rect=box.parentElement.getBoundingClientRect();
        if(!anchor && rect.top<100 && rect.bottom>100)anchor={term,top:rect.top};
        if(box.querySelector('.recProof'))previous.set(term,box);
      }
    }
    list.innerHTML=`<div class="split wrap recCaption"><h2>${matches.length?'Topics for your channel':'Regional topics to explore'}</h2>
      <small>${esc(marketLabel(feed.markets[0]))} · Google Trending Now estimates · Language by script</small></div>
      ${!channel?'<p>Connect YouTube in Settings to include recent uploads.</p>':''}
      <div class="recGrid"></div><div class="recMore"></div>`;
    recPage={picks,offset:0,ownId:channel?.account?.id,rev,state:recState,language:recLanguage};
    recObserver=new IntersectionObserver(entries=>{
      for(const entry of entries){
        if(!valid()||!entry.isIntersecting)continue;
        recObserver.unobserve(entry.target);
        recQueue.push(entry.target);
      }
      drainRecQueue();
    },{rootMargin:'100px 0px'});
    while(recPage.offset<Math.min(target,picks.length))actions.moreRecommendations();
    for(const box of $$('.recMedia',list)){
      const term=picks[Number(box.dataset.topicIndex)].term;
      const old=previous.get(term);
      if(old)box.replaceChildren(...old.childNodes);
    }
    if(anchor){
      const index=picks.findIndex(t=>t.term===anchor.term);
      const card=list.querySelector('.recGrid').children[index];
      if(card)window.scrollBy(0,card.getBoundingClientRect().top-anchor.top);
    }
  }catch(e){if(valid()){label.textContent='Refresh needed';list.innerHTML=empty('Could not load recommendations',e.message,button('refreshRecommendations','Retry','refresh-cw'));}}
}
actions.recReset=()=>{recState=localStorage.recState='';recLanguage=localStorage.recLanguage='all';screens.recommend();};

let recPage, recObserver, recQueue=[], recActive=0;
actions.moreRecommendations=()=>{
  const {picks,offset}=recPage, end=Math.min(offset+18,picks.length);
  const grid=$('#recList .recGrid');
  grid.insertAdjacentHTML('beforeend',picks.slice(offset,end).map((t,i)=>recommendationCard(t,i+offset)).join(''));
  for(const card of Array.from(grid.children).slice(offset))recObserver.observe(card.querySelector('.recMedia'));
  recPage.offset=end;
  $('#recList .recMore').innerHTML=`<small>${end} of ${picks.length} topics</small>${end<picks.length?button('moreRecommendations','More topics','chevron-down'):''}`;
};
function drainRecQueue(){
  while(recActive<2 && recQueue.length){
    const box=recQueue.shift();
    if(!box.isConnected || current!=='recommend')continue;
    recActive++;
    loadTopicVideos(box,recPage).finally(()=>{recActive--;drainRecQueue();});
  }
}
function recVideoRow(v,short){
  const url='https://www.youtube.com/'+(short&&!v.estimated?'shorts/':'watch?v=')+enc(v.video_id);
  const pace=v.pace==null?'Rate unavailable':fmt(v.pace)+(v.recent_vph!=null?' recent':' avg')+' views/hr';
  const id=v.video_id;
  return `<div class="recEntry"><a class="recVideo" href="${url}" target="_blank" rel="noopener noreferrer">
    <span class="recThumb"><img loading="lazy" alt="" src="${esc(v.thumbnail)}"><span>${esc(v.duration||'')}</span></span>
    <span class="recVideoInfo"><strong title="${esc(v.title)}">${esc(v.title)}</strong>
    <small>${esc(v.channel)} · ${v.views==null?'Views unavailable':compact(v.views)+' views'} · ${age(v.published_at)}</small>
    <b title="${v.recent_vph!=null?'Measured over '+Math.round(v.measured_seconds/60)+' minutes':'Since publication, minimum one hour'}">${pace}</b>${v.estimated?' <small>Estimated format</small>':''}</span></a>
    <div class="recActions">
      <label><input type="checkbox" data-rec-select="${esc(id)}" aria-label="Select ${esc(v.title)}" ${recSelected.has(id)?'checked':''}> Select</label>
      ${recButtons(id)}
    </div></div>`;
}
function recVideoGroup(label,rows,short){
  return `<div class="recGroup"><h3>${icon(short?'clapperboard':'square-play')}${label} · ${rows.length}</h3>
    ${rows.length?`<div class="recScroller" tabindex="0" aria-label="${label} sorted by views per hour">${rows.map(v=>recVideoRow(v,short)).join('')}</div>`:'<small>No matches in this sample.</small>'}</div>`;
}
async function loadTopicVideos(box,context,force=false){
  const item=context.picks[Number(box.dataset.topicIndex)];
  try{
    const data=await readFeed('youtube?geo=IN&recommend=1&window=1d&q='+enc(item.term),force,3*tenMinutes);
    if(!box.isConnected||context.rev!==recVersion)return;
    const groups=topicVideos(data.items,context.ownId);
    for(const rows of Object.values(groups))for(const v of rows)recSources.set(v.video_id,{...v,topic:item.term});
    const stats=topicEvidence(item.term,data.items,[],context.ownId,KeywordEngine.normalize,VelocityEngine.median);
    const proof=stats.pick&&!data.stale;
    const why=data.stale?'Cached YouTube results. Refresh before deciding.':
      !stats.size?'No comparable uploads found in the past day.':
      proof?`${stats.pick.support} channels with these title words reached at least twice the sample median of ${fmt(Math.round(stats.baseline))} views/hr. ${item.ref?'This overlaps your channel’s subject matter.':'Test audience fit before committing.'}`:
      `${stats.size} sampled videos · ${fmt(Math.round(stats.baseline))} median views/hr. ${item.ref?'The topic fits your content, but evidence of fast growth is limited.':'Audience fit and fast growth are unproven.'}`;
    const positions=$$('.recScroller',box).map(el=>el.scrollTop);
    box.innerHTML=`<div class="recProof"><strong>${proof?'Cross-channel momentum':'Reach check'}</strong><p>${why}</p></div>
      <div class="split wrap"><small>YouTube India · Past day</small>${freshness(data)}</div>
      ${recVideoGroup('Videos',groups.video,false)}${recVideoGroup('Shorts',groups.short,true)}`;
    $$('.recScroller',box).forEach((el,i)=>{el.scrollTop=positions[i]||0;});
  }catch(e){
    if(box.isConnected)box.innerHTML=`<p>${esc(e.message)}</p>${button('retryRecVideos','Retry YouTube','refresh-cw')}`;
  }
}
actions.retryRecVideos=(_,el)=>{el.disabled=true;return loadTopicVideos(el.closest('.recMedia'),recPage,true);};

const recSources=new Map(), recSelected=new Map();
let recAutoReview=null;
const recJobs=JSON.parse(sessionStorage.recJobs||'[]');
const recLabels={download:'Download',shorts:'Make Shorts',upload:'Prepare upload'};
function recButtons(id=''){
  return button('recDownload','Download','download','secondary',id)+
    button('recShorts','Make Shorts','clapperboard','secondary',id)+
    button('recUpload',id?'Upload':'Prepare upload','cloud-upload',id?'secondary':'primary',id);
}
function syncRecSelection(){
  const bar=$('#recSelection');
  if(!bar)return;
  for(const input of $$('[data-rec-select]'))input.checked=recSelected.has(input.dataset.recSelect);
  bar.hidden=!recSelected.size;
  bar.innerHTML=`<strong>${recSelected.size} of 10 selected</strong>${recButtons()}${button('recClear','Clear','','text')}`;
}
document.addEventListener('change',({target})=>{
  const id=target.dataset.recSelect;
  if(!id)return;
  if(!target.checked)recSelected.delete(id);
  else if(recSelected.size>=10)toast('Process up to 10 sources per batch.');
  else if(recSources.has(id))recSelected.set(id,recSources.get(id));
  syncRecSelection();
});
actions.recClear=()=>{recSelected.clear();syncRecSelection();};
actions.recDownload=id=>recPrepare('download',id);
actions.recShorts=id=>recPrepare('shorts',id);
actions.recUpload=id=>recPrepare('upload',id);
function recPrepare(mode,id){
  const rows=id?[recSources.get(id)]:[...recSelected.values()];
  if(!rows.length||!rows.every(Boolean))throw Error('Select a completed video first.');
  const clips=mode==='shorts';
  dialog(recLabels[mode],`<p>${rows.length} selected · Processed one by one in this order</p>
    <ol class="recOrder">${rows.map(v=>`<li>${esc(v.title)}<small>${esc(v.channel)}</small></li>`).join('')}</ol>
    ${clips?`<div class="actions"><label>Maximum length<select id="recSeconds">${options({15:'15 seconds',30:'30 seconds',45:'45 seconds',60:'60 seconds'},30)}</select></label>
      <label>Clips per source<select id="recCount">${options({1:'1 clip',2:'Up to 2',3:'Up to 3'},1)}</select></label></div>
      <small>1080 × 1920 · 9:16 · Scene cuts with smooth subject tracking</small>`:
      '<small>Reuse completed originals or save each video with its available metadata, thumbnail and captions in the current library.</small>'}
    ${mode==='download'?'':'<p>Review titles, descriptions, tags, channel and publishing settings before uploading. Keep required credits.</p>'}
    <label class="row"><input type="checkbox" id="recRights"> I own these videos or have permission to download${mode==='download'?'':', edit and publish'} them.</label>
    <button type="button" class="primary" id="recStart" disabled>${mode==='upload'?'Prepare files for review':recLabels[mode]}</button>`);
  const start=$('#recStart'), rights=$('#recRights');
  rights.onchange=()=>{start.disabled=!rights.checked;};
  start.onclick=async()=>{
    if(!rights.checked||start.disabled)return;
    start.disabled=rights.disabled=true;
    try{
      const job=clips?await api('shorts',{
        sources:rows.map(v=>({id:v.video_id,keyword:v.topic,keywords:String(v.tags||'').split(',').map(t=>t.trim()).filter(Boolean)})),
        seconds:Number($('#recSeconds').value),count:Number($('#recCount').value),format:'short',quality:1080,
        cuts:'scene',layout:'track',motion:'smooth',rights:true
      }):await api('download_selected',{urls:rows.map(v=>'https://www.youtube.com/watch?v='+v.video_id),
        thumb:true,subs:true,json:true,reuse:true,comments:false});
      if(start.isConnected)modal.close();
      if(!id)actions.recClear();
      if(mode==='upload')recAutoReview=job.id;
      recJobs.unshift({id:job.id,mode,title:rows[0].title,count:rows.length});
      sessionStorage.recJobs=JSON.stringify(recJobs);
      toast('Queued · '+rows.length+' sources. Review uploads in Recommendations.');
      await poll();
      syncRecJobs();
    }catch(e){start.disabled=rights.disabled=false;fail(e);}
  };
}
function syncRecJobs(){
  const box=$('#recJobs');
  if(!box)return;
  box.hidden=!recJobs.length;
  const html=recJobs.map(job=>{
    const active=Object.values(statusData.jobs||{}).find(j=>j.id===job.id);
    const ready=statusData.finished_ids?.includes(job.id);
    const state=ready?'Processing finished':active?active.status_text:
      !statusData.pending_ids||statusData.pending_ids.includes(job.id)?'Queued':'Session ended · Check library';
    return `<div class="recJob"><span><strong>${esc(job.title)}${job.count>1?' + '+(job.count-1):''}</strong>
      <small>${recLabels[job.mode]} · ${esc(state)}</small></span>
      ${ready?button('recReview','Review uploads','cloud-upload','primary',job.id):''}
      ${ib('recDismiss','Dismiss batch status','x',job.id)}</div>`;
  }).join('');
  if(box.innerHTML!==html)box.innerHTML=html;
  if(recAutoReview && statusData.finished_ids?.includes(recAutoReview)){
    const id=recAutoReview;
    recAutoReview=null;
    const review=$('[data-action="recReview"][data-value="'+id+'"]',box);
    if(review && !modal.open && !recSelected.size)actions.recReview(id,review).catch(fail);
  }
}
actions.recDismiss=id=>{
  const index=recJobs.findIndex(job=>job.id===id);
  if(index>=0)recJobs.splice(index,1);
  sessionStorage.recJobs=JSON.stringify(recJobs);
  syncRecJobs(); drawAuto();
};
actions.recReview=async(id,el)=>{
  el.disabled=true;
  try{
    const result=await api('outputs/'+enc(id));
    await loadLibrary();
    if(libError)throw Error(libError);
    const byFolder=new Map(library.map(v=>[v.folder,v]));
    const items=result.folders.map(f=>byFolder.get(f)).filter(v=>v&&readyForUpload(v));
    const skipped=result.folders.length-items.length;
    const note=[result.errors?result.errors+' processing error(s). '+(result.message||'See Activity.'):'',
      skipped?skipped+' unavailable, queued or already uploaded.':''].filter(Boolean).join(' ');
    if(!items.length)throw Error(note||'No files ready. Check Activity.');
    if(current!=='recommend'||modal.open||!recJobs.some(job=>job.id===id))return;
    openBatchEditor(items);
    if(note)$('#batchEditor').insertAdjacentHTML('afterbegin','<p class="red">'+esc(note)+'</p>');
  }finally{el.disabled=false;}
};

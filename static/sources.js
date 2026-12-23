'use strict';

// A source is selectable only after a successful provider response. Keep the
// editing queue separate so changing markets or refreshing never changes a draft.
const sourceFeed = {
  mode:'chart', market:geo, window:'1d', query:'', rows:[], page:'', scrollTop:0,
  updated:0, version:0, loading:false, error:'', topics:[], topicNote:'', topicVersion:0
};
const sourceModes = {chart:'Trending',date:'Latest uploads',mine:'My channel'};
const sourceWindows = {'1h':'Past hour','1d':'Past 24 hours','7d':'Past 7 days','1m':'Past 30 days'};

// Only public chart IDs, scoped to this tab. Never store signed-in channel results.
function shownChartIds() {
  try {return JSON.parse(sessionStorage.getItem('shownChartIds')||'[]');}
  catch {return [];}
}
function rememberChart(rows) {
  const ids=new Set(shownChartIds());
  for(const row of rows){ids.delete(row.video_id);ids.add(row.video_id);}
  try {sessionStorage.setItem('shownChartIds',JSON.stringify([...ids].slice(-200)));} catch {}
}
function chartOrder(rows) {
  const seen=shownChartIds();
  // New chart entries first, then videos least recently displayed. Ties keep the API ranking.
  return rows.slice().sort((a,b)=>seen.indexOf(a.video_id)-seen.indexOf(b.video_id));
}
function sourcePanel() {
  const f=sourceFeed;
  return `<section class="panel stack sourceBrowser">
    <div class="split wrap"><div class="row"><span class="sourceMark">${icon('flame')}</span><h2>Find source videos</h2></div>
      <div class="actions">${liveBar()}<small id="sourceTime"></small>${ib('refreshSources','Refresh sources','refresh-cw')}</div></div>
    <div class="split wrap">${tabs(sourceModes,f.mode,'sourceMode')}
      <div class="actions">${f.mode==='mine'?'':select('sourceMarket','Region',markets,f.market,'globe-2')+select('sourceWindow','Published within',sourceWindows,f.window,'clock')}</div></div>
    ${f.mode==='mine'?'':`<form id="sourceSearch" class="searchbar"><input aria-label="Search source videos" type="search" maxlength="150" placeholder="Search YouTube by topic or keyword" value="${esc(f.query)}"><button class="secondary">${icon('search')} Search</button></form>
      <div class="sourceTopics" id="sourceTopics"></div>`}
    <div id="sourceResults" tabindex="0" aria-label="Source videos" role="region" aria-live="polite"></div>
  </section>`;
}
function showSourceTopics() {
  const el=$('#sourceTopics');
  if(!el)return;
  el.innerHTML=sourceFeed.topics.length?`<small title="${esc(sourceFeed.topicNote)}">Google Trends</small>`+
    sourceFeed.topics.map(t=>button('sourceTopic',t.term+(t.geo!==sourceFeed.market?' · '+marketLabel(t.geo):''),'','tag',t.term)).join(''):
    `<small>${esc(sourceFeed.topicNote||'Checking Google Trends…')}</small>`;
}
async function refreshSourceTopics() {
  const f=sourceFeed, version=++f.topicVersion, market=f.market;
  f.topics=[];f.topicNote='';showSourceTopics();
  try {
    const data=await api('trends?geo='+enc(market)+'&refresh=1');
    if(version!==f.topicVersion || market!==f.market)return;
    f.topics=data.stale?[]:data.items.slice(0,25);
    f.topicNote=data.stale?'Google Trends is unavailable. Older results hidden.':'Checked '+clock(data.updated);
  } catch(error) {
    if(version!==f.topicVersion)return;
    f.topicNote=error.message;
  }
  showSourceTopics();
}
function sourceRows() {
  const used=new Set(generatedClips().map(v=>v.source_id).filter(Boolean));
  return sourceFeed.rows.filter(v=>!used.has(v.video_id) && !clipQueue.has(v.video_id));
}
function showSources() {
  const el=$('#sourceResults'), f=sourceFeed;
  if(!el)return;
  el.onscroll=null;
  const stamp=$('#sourceTime');
  stamp.textContent=f.loading?'Checking YouTube…':f.error?'Could not refresh':f.updated?'YouTube · Checked '+clock(f.updated):'';
  $('[data-action=refreshSources]').disabled=f.loading;
  if(f.loading) {el.innerHTML=loading('Finding source videos…');return;}
  if(f.error) {
    el.innerHTML=`<div class="split wrap"><p class="red">${esc(f.error)}</p>${button('refreshSources','Retry','refresh-cw')}</div>`;
    return;
  }
  const rows=sourceRows();
  const visible=rows;
  const label=f.mode==='mine'?'Your recent uploads':f.mode==='date'?'Newest first':f.query?'Most viewed matches':'YouTube chart · Unseen first';
  const count=rows.length?`${rows.length} videos`:'0 results';
  el.innerHTML=(visible.length?`<div class="sourceCards">${visible.map(v=>`
    <article class="sourceCard">
      <button class="thumb" data-action="addLiveSource" data-value="${esc(v.video_id)}" aria-label="Add ${esc(v.title)}">
        ${thumbnail(v)?`<img loading="lazy" src="${esc(thumbnail(v))}" alt="">`:icon('video')}<span class="sourcePlus">${icon('plus')}</span>
        ${v.duration?`<span class="duration">${esc(v.duration)}</span>`:''}</button>
      <h3 title="${esc(v.title)}">${esc(v.title)}</h3>
      <small>${esc(v.channel)}</small><small title="${esc(clock(v.published_at))}">${v.views==null?'':compact(v.views)+' views · '}${age(v.published_at)}</small>
      <div class="split">${button('addLiveSource','Add','plus','text',v.video_id)}<a class="sourceWatch" target="_blank" rel="noopener noreferrer" href="https://www.youtube.com/watch?v=${enc(v.video_id)}">Watch ${icon('external-link')}</a></div>
    </article>`).join('')}</div>`:
    `<p class="sourceEmpty">${f.rows.length?'These sources are already selected or clipped.':'No completed recordings found.'} ${f.mode==='mine'?'Try another source.':'Try a wider time range or another topic.'}</p>`)+
    `<div class="split wrap sourceFooter"><small>${esc(label)} · ${count}${f.rows.length>rows.length?' · Used sources hidden':''}</small>
      <div class="actions">${f.page?button('nextSources','More videos','chevron-right','secondary'):''}</div></div>`;
  el.scrollTop=f.scrollTop;
  const markVisible=()=>{
    if(f.mode!=='chart'||f.query)return;
    const box=el.getBoundingClientRect();
    rememberChart(visible.filter((_,i)=>{
      const rect=el.firstElementChild.children[i].getBoundingClientRect();
      return rect.bottom>box.top && rect.top<box.bottom;
    }));
  };
  markVisible();
  el.onscroll=()=>{
    f.scrollTop=el.scrollTop;
    if(f.loading || f.error)return;
    markVisible();
    if(f.page && el.scrollTop>0 && el.scrollHeight-el.scrollTop-el.clientHeight<100)fetchSources(true);
  };
}
async function fetchSources(more=false) {
  const f=sourceFeed, version=++f.version;
  const params=new URLSearchParams({sources:'1',geo:f.market});
  if(f.mode==='mine')params.set('mine','1');
  else {
    params.set('window',f.window);
    if(f.query)params.set('q',f.query);
    if(f.mode==='date')params.set('sort','date');
  }
  if(more && f.page)params.set('page',f.page);
  f.loading=true;f.error='';
  if(more){
    const next=$('[data-action=nextSources]');
    if(next){next.disabled=true;next.textContent='Loading…';}
  }else{
    f.scrollTop=0;
    f.page='';
    showSources();
  }
  try {
    const data=await api('youtube?'+params);
    if(version!==f.version)return;
    const previous=more?f.rows:[];
    const known=new Set(previous.map(v=>v.video_id));
    const fresh=data.items.filter(v=>v.video_id && !known.has(v.video_id) && !['live','upcoming'].includes(v.broadcast));

    f.rows=previous.concat(f.mode==='chart' && !f.query ? chartOrder(fresh) : fresh);

    f.updated=data.updated;
    f.page=data.next_page||'';
  } catch(error) {
    if(version!==f.version)return;
    if(more){toast(error.message);return;}
    f.error=error.message;f.page='';f.rows=[];f.updated=0;
  } finally {
    if(version===f.version){f.loading=false;showSources();}
  }
}
function mountSources() {
  const form=$('#sourceSearch');
  if(form)form.onsubmit=e=>{
    e.preventDefault();
    sourceFeed.query=$('input',form).value.trim();
    fetchSources();
  };
  showSourceTopics();
  if(!sourceFeed.updated && !sourceFeed.loading && !sourceFeed.error)actions.refreshSources();
  else showSources();
}
actions.refreshSources=()=>{
  if(sourceFeed.mode!=='mine')refreshSourceTopics();
  return fetchSources();
};
actions.sourceMode=mode=>{
  sourceFeed.mode=mode;
  sourceFeed.query='';
  sourceFeed.loading=true;
  screens.shorts();
  actions.refreshSources();
};
changes.sourceMarket=value=>{sourceFeed.market=value;actions.refreshSources();};
changes.sourceWindow=value=>{sourceFeed.window=value;fetchSources();};
actions.sourceTopic=term=>{
  sourceFeed.query=term;
  $('#sourceSearch input').value=term;
  fetchSources();
};
actions.nextSources=()=>{if(sourceFeed.page && !sourceFeed.loading)return fetchSources(true);};
actions.addLiveSource=id=>{
  const video=sourceFeed.rows.find(v=>v.video_id===id);
  if(!video)throw Error('The source list changed. Select a video again.');
  addSource(video,sourceFeed.query);
  screens.shorts();
  toast('Added to source videos · '+clipQueue.size+' selected');
};

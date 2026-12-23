'use strict';

const windows = { '1h': '1 hour', '1d': '1 day', '7d': '7 days', '1m': '1 month', '1y': '1 year' };
const trendRanges = { '1h': 'now 1-H', '1d': 'now 1-d', '7d': 'now 7-d', '1m': 'today 1-m', '1y': 'today 12-m' };
let spanKey = '7d', demandSource = 'google', streamOnly = false, keywordVideos = [],
  showAllVideos = false, videoSort = 'vph', countReport = null, plannerReport = null;
pools.keywordVideo = () => keywordVideos;
const exactKey = s => s.normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ');
const reportMatch = report => report?.region === geo && report?.source === demandSource;
const activeCounts = term => reportMatch(countReport) ? countReport.rows.get(exactKey(term)) : null;

function demandBoard(force = false) {
  const board = $('#researchBoard');
  if (!board || !query || imported) return;
  const counts = activeCounts(query);
  const monthly = demandSource === 'google' && plannerReport?.region === geo
    ? plannerReport.rows.get(exactKey(query)) : null;
  $('#keywordRegion').innerHTML = `<div class="demandControls" role="group" aria-label="Search interest filters">
    ${bookmark(query)}
    ${tabs({google:'Google Search',youtube:'YouTube Search'},demandSource,'demandSource')}
    <div class="periods" role="group" aria-label="Time range">${Object.entries(windows).map(([key,label]) =>
      `<button aria-pressed="${key===spanKey}" data-action="window" data-value="${key}">${label}
        <b>${counts?.[key] != null ? fmt(counts[key]) : '—'}</b></button>`).join('')}</div>
    ${button('counts','Import counts','upload','secondary')}
    ${ib('demandInfo','About search counts','info')}
  </div>`;
  board.innerHTML = `<section class="panel demand">
    <div class="demandNote row wrap"><h2>${esc(query)}</h2>
      <small>${counts ? 'Counts from ' + esc(countReport.name) + ' · Dashes mean unavailable' :
      'Search volume · — means no published count'}
      ${monthly != null ? ' · Keyword Planner monthly average ' + fmt(monthly) : ''}</small>
      ${reportMatch(countReport) ? button('showCounts','All counts','file-spreadsheet','text') : ''}
    </div>
    <div id="trendEstimate" hidden></div>
    <div id="interest"></div></section>
    <section class="keywordRail panel"><div class="split wrap">
      <div class="row"><span class="flame">${icon('square-play')}</span><h2>Matching YouTube videos</h2></div>
      <div class="actions">${tabs({published:'Published',live:'Live now'},streamOnly?'live':'published','broadcastFilter')}
      ${select('videoSort','Sort keyword videos',{vph:'Views / hr', views:'Most viewed',published_at:'Newest'},videoSort,'arrow-down-wide-narrow')}
      ${ib('forceVideos','Refresh videos','refresh-cw','','refresh')}</div></div>
      <div id="topicEvidence"></div><div id="keywordVideos"></div></section>`;
  if (keyData && !imported) showKeywords();
  if (demandSource==='google' && geo!=='WORLD') showEstimate($('#trendEstimate'),query,counts);
  drawInterest();
  fetchKeywordVideos(force);
}
async function showEstimate(el,term,counts) {
  el.hidden=false;
  el.textContent='Checking Google Trending Now…';
  try {
    const data=await api('trend-volumes?'+new URLSearchParams({q:term,geo}));
    if(!el.isConnected)return;
    const shown=[];
    for(const [key,value] of Object.entries(data.counts)) {
      if(value==null || counts?.[key]!=null)continue;
      const slot=$(`.demandControls [data-value="${key}"] b`);
      if(!slot)continue;
      slot.textContent=compact(value)+'+';
      slot.title=fmt(value)+'+ searches for this trend group';
      shown.push(windows[key]+' · '+fmt(value)+'+');
    }
    const note=shown.length ? 'Estimated searches for the trend group · '+shown.join(' / ') :
      data.updated ? 'No additional published volume for this keyword' : 'Volume feed temporarily unavailable';
    el.innerHTML=`<small>Google Trending Now · ${esc(note)} ${data.updated?freshness(data):''}</small>`;
  } catch(e) {
    if(el.isConnected)el.textContent='Could not check Google Trending Now.';
  }
}
actions.window = v => {
  if (spanKey === v) return;
  spanKey = v;
  streamOnly = false;
  showAllVideos = false;
  demandBoard();
};
actions.demandSource = v => { demandSource = v; demandBoard(); };
actions.demandInfo = () => dialog('Search counts and interest',
  '<p>Google Trends measures a term’s relative popularity from 0 to 100. Each chart has its own scale. A score of 100 marks the peak for that period.</p><p>Google Trending Now provides approximate lower bounds for matching trend groups over 1 day and 7 days. These can include related queries. A dash means no count is available. Charts show interest for the selected period. A Keyword Planner monthly average is shown separately. TubeScope never divides monthly averages into hourly counts.</p><p>Published videos use the last hour, 24 hours, 7 days, 30 days or 365 days. Live now shows current broadcasts regardless of start time.</p>');
let chartRetry, waitingForChart;
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && waitingForChart?.isConnected) drawInterest();
});
async function drawInterest() {
  clearTimeout(chartRetry);
  waitingForChart=null;
  const el = $('#interest');
  const params = new URLSearchParams({q:query,geo,window:spanKey,platform:demandSource});
  const url = googleUrl(query, demandSource === 'youtube').replace('today%203-m',enc(trendRanges[spanKey]));
  el.innerHTML = '<small>Reading search interest…</small>';
  try {
    const data = await api('interest?' + params);
    if (!el.isConnected) return;
    const points = data.points;
    if (points.length < 2 || !points.some(p=>p.value)) throw Error('Too little search activity for a reliable chart.');
    const peak = points.reduce((a,b)=>a.value>b.value?a:b);
    const path = points.map((p,i)=> (i?'L':'M') + (1000*i/(points.length-1)).toFixed(1) + ',' + (100-p.value)).join(' ');
    const stamp = t => new Date(t*1000).toLocaleString(undefined,spanKey==='1h' || spanKey==='1d'
      ? {hour:'numeric',minute:'2-digit'} : {month:'short',day:'numeric', ...(spanKey==='7d'?{hour:'numeric'}:{})});
    el.innerHTML = `<div class="split wrap"><h3>Search interest <small>0–100</small></h3>
      <small id="interestValue"></small></div>
      <div class="series" tabindex="0" role="slider" aria-label="Search interest readings" aria-valuemin="0" aria-valuemax="${points.length-1}">
      <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
        <defs><linearGradient id="areaInterest" x1="0" y1="0" x2="0" y2="1"><stop stop-color="currentColor" stop-opacity=".22"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>
        <path d="M0 0H1000M0 50H1000M0 100H1000" stroke="var(--line)" stroke-dasharray="5 5"/>
        <path d="${path}L1000 100H0Z" fill="url(#areaInterest)"/>
        <path d="${path}" fill="none" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>
      <span class="seriesPoint"></span></div>
      <div class="split"><small>${stamp(points[0].time)}</small><small>Google Trends · ${freshness(data)}</small><small>${stamp(points.at(-1).time)}</small></div>`;
    const chart = $('.series',el);
    let index;
    function inspect(i) {
      index = Math.max(0,Math.min(points.length-1,i));
      const p = points[index];
      const text = (p===peak?'Peak · ':'')+stamp(p.time)+' · '+p.value+'/100'+(p.partial?' · Partial':'');
      $('#interestValue',el).textContent = text;
      chart.setAttribute('aria-valuenow',index);
      chart.setAttribute('aria-valuetext',text);
      $('.seriesPoint',chart).style.cssText = 'left:'+100*index/(points.length-1)+'%;top:'+(100-p.value)+'%';
    }
    inspect(points.indexOf(peak));
    chart.onpointermove = e=>inspect(Math.round((e.clientX-chart.getBoundingClientRect().left)/chart.clientWidth*(points.length-1)));
    chart.onkeydown = e=>{
      if (['ArrowRight','ArrowLeft'].includes(e.key)) { e.preventDefault(); inspect(index+(e.key==='ArrowRight'?1:-1)); }
    };
  } catch(e) {
    if (!el.isConnected) return;
    el.innerHTML = `<div class="split wrap"><small>${esc(e.message)}</small>${link(url,'Open Google Trends')}</div>`;
    if(e.retryAfter) {
      chartRetry=setTimeout(()=>{
        if(!el.isConnected)return;
        if(document.hidden)waitingForChart=el;
        else drawInterest();
      },Math.min(2147483647,(e.retryAfter+1)*1000));
    }
  }
}

actions.broadcastFilter = value => {
  streamOnly = value==='live';
  showAllVideos = false;
  demandBoard();
};
changes.videoSort = value => { videoSort=value; renderKeywordVideos(); };
actions.forceVideos = () => fetchKeywordVideos(true);
actions.moreVideos = () => { showAllVideos = !showAllVideos; renderKeywordVideos(); };
let keywordVideoFeed, videoRevision = 0;
async function fetchKeywordVideos(force=false) {
  const el = $('#keywordVideos');
  const rev = ++videoRevision;
  const path = 'youtube?geo='+enc(geo)+'&q='+enc(query)+(streamOnly?'&broadcast=live':'&window='+spanKey);
  $('#topicEvidence').replaceChildren();
  keywordVideoFeed=null;
  el.innerHTML = loading('Finding videos on YouTube…');
  try {
    const data = await readFeed(path,force,streamOnly || spanKey==='1h' ? tenMinutes : tenMinutes*3);
    if (!el.isConnected || rev!==videoRevision) return;
    keywordVideos = data.items;
    keywordVideoFeed = data;
    renderKeywordVideos();
  } catch(e) {
    if (el.isConnected && rev===videoRevision) el.innerHTML = empty('Videos unavailable',e.message,
      button('forceVideos','Retry','refresh-cw')+button('go','YouTube settings','settings','secondary','settings'),'square-play');
  }
}
function renderTopicEvidence() {
  const box=$('#topicEvidence');
  if(!box || !keywordVideoFeed || streamOnly || keywordVideoFeed.stale)return;
  const stats=topicEvidence(query,keywordVideos,keyData?.stale?[]:keyData?.items||[],
    ownChannel(),KeywordEngine.normalize,VelocityEngine.median);
  if(!stats.size)return;
  const pick=stats.pick;
  const reason=stats.size<5 || stats.channels<3 || !stats.baseline
    ? 'Too little independent video data. Try a wider time range.'
    : pick ? `${pick.support} channels have videos with these title words at twice the median views/hr or higher.`
    : 'No matching phrase reached twice the median on two channels. Try another phrase or period.';
  box.innerHTML=`<div class="reachSummary">
    <div><small>YouTube sample · Published within ${windows[spanKey]}</small>
    <strong>${stats.size} videos · ${stats.channels} channels · ${fmt(Math.round(stats.baseline))} median views/hr</strong></div>
    <div class="fill"><strong>${pick?'Topic to test · '+esc(pick.phrase):'Limited evidence'}</strong><small>${reason}</small></div>
    </div>`;
}
function renderKeywordVideos() {
  renderTopicEvidence();
  const el = $('#keywordVideos');
  if (!el || !keywordVideoFeed) return;
  const videos = keywordVideos.slice().sort((a,b)=>(b[videoSort]??-1)-(a[videoSort]??-1));
  const shown = showAllVideos ? videos : videos.slice(0,6);
  el.innerHTML = `<div class="split wrap videoNote"><small>${streamOnly?'Live broadcasts':'Published within '+windows[spanKey]} · ${videos.length} results · ${freshness(keywordVideoFeed)}</small>
    ${videos.length>6?button('moreVideos',showAllVideos?'Show fewer':'View all '+videos.length,'chevron-down','text'):''}</div>
    ${shown.length ? '<div class="videos'+(showAllVideos?' expanded':'')+'">'+cards(shown,'keywordVideo')+'</div>' :
      empty('No matching videos',streamOnly?'No current broadcasts found.':'Try a longer period or a different keyword.',
        streamOnly?button('broadcastFilter','Published videos','video','secondary','published')
        :spanKey!=='1y'?button('window','Search last year','calendar-days','secondary','1y'):'','video')}`;
}
actions.watch = id => {
  const v = getVideo(id);
  if (!/^[\w-]{11}$/.test(v.video_id)) return;
  dialog('Watch video',`<iframe class="watchPlayer" src="https://www.youtube-nocookie.com/embed/${enc(v.video_id)}" title="${esc(v.title)}" referrerpolicy="origin" allow="encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe>
    <h3>${esc(v.title)}</h3><div class="actions">${link('https://www.youtube.com/watch?v='+enc(v.video_id),'Open YouTube')}${button('detail','Video details','info','secondary',id)}${['live','upcoming'].includes(v.broadcast)?'':button('clipSource','Make Shorts','clapperboard','primary',id)}</div>`);
};
modal.addEventListener('close',()=>$('.watchPlayer',modal)?.remove());

actions.counts = () => dialog('Import search counts',
  `<p>Use a CSV with one row per keyword for ${esc(markets[geo])} · ${demandSource==='google'?'Google Search':'YouTube Search'}. Use counts for the same reporting date. Missing cells stay blank.</p>
  <code>Keyword,1h,1d,7d,1m,1y</code>
  <input type="file" id="countsFile" aria-label="Keyword count report" accept=".csv,.tsv,.txt">
  <div class="actions">${button('countTemplate','Download template','download')}${countReport?button('clearCounts','Clear report','trash-2'):''}</div>
  <small>Up to 5,000 keywords, 5 MB. The report is kept only in this tab.</small>`);
actions.countTemplate = () => csvDownload('search-counts',['Keyword',...Object.keys(windows)],
  [...new Set([query,...(keyData?.items || []).map(v=>v.term)])].filter(Boolean).map(term=>[term,'','','','','']));
changes.countsFile = async (_,el)=>{
  const file = el.files[0];
  if(!file)return;
  const form = new FormData();
  form.append('file',file);
  const data = await api('keywords/counts',form);
  if (!el.isConnected || !modal.open) return;
  countReport = {name:file.name,region:geo,source:demandSource,rows:new Map(data.items.map(row=>[exactKey(row.term),row.counts])),items:data.items};
  modal.close();
  demandBoard();
  actions.showCounts();
};
actions.clearCounts = () => {countReport=null; modal.close(); demandBoard();};
actions.showCounts = () => {
  if (!reportMatch(countReport)) return;
  dialog('Search counts',`<div id="countTable" class="stack"><p>${esc(countReport.name)} · ${esc(markets[geo])} · ${demandSource==='google'?'Google':'YouTube'}</p>
    ${select('countSort','Sort by count',windows,spanKey,'arrow-down-wide-narrow')}<div id="countRows"></div></div>`);
  changes.countSort(spanKey);
};
changes.countSort = key=>{
  const rows=countReport.items.slice().sort((a,b)=>(b.counts[key]??-1)-(a.counts[key]??-1));
  $('#countRows').innerHTML=table(['Keyword',...Object.values(windows),''],rows.map(r=>[
    button('keyword',r.term,'','',r.term),...Object.keys(windows).map(k=>fmt(r.counts[k])),ib('keyword','Explore keyword','search',r.term)]));
};

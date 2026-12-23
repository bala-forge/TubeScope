'use strict';

let insightView='channel', growthDays=28, growthOrder='views', growthRows=[], growthRequest=0,
  growthReport, recentUploads, growthError='', growthMode='recent';
function resetGrowth() {
  growthRequest++;
  growthReport = recentUploads = null;
  growthRows = [];
  growthError = '';
  growthMode = 'recent';
}
function insightTabs() {
  return '<div class="insightTabs">'+tabs({channel:'My channel',archive:'Library analysis'},insightView,'insightView')+'</div>';
}
actions.insightView=value=>{ insightView=value; screens.insights(); };
actions.openGrowth=()=>{ insightView='channel'; go('insights'); };
actions.analyticsConsent=()=>dialog('Connect YouTube Analytics',
  `<p>Enable the YouTube Analytics API in the same Cloud project as your desktop client. Continue with your current YouTube channel. Google will ask you to confirm existing YouTube permissions and add read-only Analytics access.</p>
  <div class="actions">${link('https://console.cloud.google.com/apis/library/youtubeanalytics.googleapis.com','Open API settings')}
  ${button('grantAnalytics','Continue with Google','log-in','primary')}</div><p id="consentStatus"></p>`);
actions.grantAnalytics=async(_,btn)=>{
  btn.disabled=true;
  const status=$('#consentStatus');
  status.textContent='Complete consent in your browser. This may take up to three minutes.';
  try {
    await api('analytics/connect',{});
    clearChannelData();
    if (btn.isConnected) modal.close();
    if(current==='settings') screens.settings();
    if(current==='insights') screens.insights();
    toast('Analytics connected');
  } catch(e) {status.textContent=e.message; btn.disabled=false;}
};
screens.insights=()=>{
  if(insightView==='archive') return archiveInsights();
  page.innerHTML=heading('Channel insights',button('studioFile','Import Studio CSV','upload')+
    ib('reloadGrowth','Refresh channel','refresh-cw','','refresh'))+insightTabs()+'<section class="panel stack" id="channelMonitor"></section><div id="growth"  class="stack"></div>';
  drawMonitor();
  checkChannel();
  loadGrowth();
};
actions.reloadGrowth=()=>Promise.all([loadGrowth(true),checkChannel({refresh:true})]);
changes.growthDays=v=>{growthDays=Number(v);loadGrowth();};
changes.growthOrder=v=>{growthOrder=v;drawGrowth();};
actions.growthMode=v=>{growthMode=v;drawGrowth();};
async function loadGrowth(force=false) {
  const box=$('#growth'), seq=++growthRequest;
  if(!box)return;
  box.innerHTML=loading('Reading channel performance…');
  const [mine,overview]=await Promise.allSettled([readFeed('youtube?mine=1',force),api('overview')]);
  if(seq!==growthRequest || !box.isConnected) return;
  recentUploads=mine.value;
  growthError=mine.reason?.message||'';
  growthReport=null;
  if (overview.value?.analytics) {
    try {
      const result=await api('analytics?days='+growthDays);
      if(seq!==growthRequest || !box.isConnected) return;
      if (recentUploads?.account?.id && result.account.id!==recentUploads.account.id) throw Error('Channel changed. Refresh the report.');
      growthReport=result;
      growthMode='analytics';
    } catch(e) {
      if(seq!==growthRequest || !box.isConnected) return;
      growthError=e.message;
    }
  }
  if(growthMode==='analytics' && !growthReport) growthMode='recent';
  if(growthMode==='csv' && !subscriberReport) growthMode='recent';
  drawGrowth();
}
function trafficTables(report) {
  const sources = report.sources.slice().sort((a,b)=>b.views-a.views);
  const searches = report.searches;
  const sourceNames={YT_SEARCH:'YouTube search',RELATED_VIDEO:'Suggested videos',EXT_URL:'External links',
    SUBSCRIBER:'Home and subscriptions',SHORTS:'Shorts feed',YT_CHANNEL:'Channel pages',NO_LINK_OTHER:'Direct or unknown'};
  return `<div class="trafficGrid">${[[sources,'Traffic sources'],[searches,'YouTube search terms']].map(([rows,title],i)=>
    `<section class="panel stack tight"><h2>${title}</h2>${rows.length?rows.slice(0,10).map(r=>{
      const term=i?r.insightTrafficSourceDetail:(sourceNames[r.insightTrafficSourceType]||r.insightTrafficSourceType.replaceAll('_',' '));
      return `<div class="sourceRow">${i?button('keyword',term,'','',term):'<span>'+esc(term)+'</span>'}
        <span class="meter" style="--share:${Math.min(100,100*r.views/Math.max(1,rows[0].views))}%"></span><b>${fmt(r.views)}</b></div>`;
    }).join(''):'<p>No rows reported. YouTube may withhold low-volume data.</p>'}
      <small>${i?'Views from viewer searches on this channel':'Views by source'} · Top 10</small></section>`).join('')}</div>`;
}
function drawGrowth() {
  const box=$('#growth');
  if(!box)return;
  const report=growthMode==='analytics'?growthReport:null;
  const csv=growthMode==='csv' && subscriberReport;
  const uploads=recentUploads?.items||[];
  const account=recentUploads?.account||report?.account;
  const items=report?report.videos:csv?Object.entries(csv.videos).map(([id,r])=>{
    const v=uploads.find(v=>v.video_id===id)||library.find(v=>v.video_id===id);
    return {video:id,title:v?.title||id,thumbnail:v?.thumbnail,views:r.views,subscribersGained:r.subscribers};
  }):uploads.map(v=>({...v,video:v.video_id}));
  const label=csv?.metric==='net'?'Net subscribers':'Subscribers gained';
  const metricOptions={views:'Most views',...(report||csv?{subscribersGained:label,perK:'Subscribers / 1K views'}:{vph:'Views / hour'}),
    ...(report?{averageViewPercentage:'Average viewed',estimatedMinutesWatched:'Watch time'}:{})};
  if(!Object.hasOwn(metricOptions,growthOrder))growthOrder='views';
  growthRows=GrowthEngine.findings(items).sort((a,b)=>(b[growthOrder]??-Infinity)-(a[growthOrder]??-Infinity));
  const total=key=>{
    const values=(report?report.daily:items).map(v=>v[key]).filter(Number.isFinite);
    return values.length?values.reduce((a,b)=>a+b,0):null;
  };
  const stat=(key,n,iconName)=>`<div class="panel"><div class="row">${icon(iconName)}${key}</div><h2>${fmt(n)}</h2></div>`;
  const summary=report
    ? stat('Watch hours',total('estimatedMinutesWatched')==null?null:Math.round(total('estimatedMinutesWatched')/6)/10,'clock')+
      stat('Subscribers gained',total('subscribersGained'),'users')+stat('Subscribers lost',total('subscribersLost'),'users')
    : csv?stat(label,total('subscribersGained'),'users')+stat('Videos in report',items.length,'video')
    : stat('Likes',total('likes'),'thumbs-up')+stat('Recent uploads',items.length,'video');
  const context=report?`${report.start} – ${report.end} · Pacific time · ${report.daily.length} days reported. Recent data can be delayed.`
    :csv?'Imported Studio file · Report period and channel follow your CSV.':'Lifetime figures for up to 30 recent uploads. These totals cover the displayed sample.';
  box.innerHTML=`<div class="split wrap"><div class="row"><h2>${esc(csv?'Studio report':account?.title||'YouTube channel')}</h2>${!csv&&!report?freshness(recentUploads):''}</div>
    <div class="actions">${growthReport||subscriberReport?tabs({recent:'Recent uploads',...(growthReport?{analytics:'Analytics'}:{}),...(subscriberReport?{csv:'Studio CSV'}:{})},growthMode,'growthMode'):''}
      ${report?select('growthDays','Reporting period',{1:'Yesterday',7:'7 days',28:'28 days',30:'30 days',90:'90 days',365:'365 days'},growthDays,'calendar-days'):''}
      ${csv?button('removeReport','Clear CSV','trash-2'):''}</div></div>
    ${!growthReport && !csv?`<div class="notice growthConnect split wrap"><div class="fill"><h3>Which videos bring you subscribers?</h3>
       <p>${esc(growthError||'Connect Analytics for subscribers, watch time, traffic sources and search terms. You can also import a Studio CSV.')}</p></div>
       ${button('analyticsConsent','Connect Analytics','chart-column','primary')}${button('go','Settings','settings','secondary','settings')}</div>`:''}
    <div class="stack tight"><div class="insight statsGrid">${stat('Views',total('views'),'eye')}${summary}</div><small>${esc(context)}</small></div>
    ${report?.missing.length?`<p class="notice">Unavailable · ${esc(report.missing.join(', '))}</p>`:''}
    <div class="split wrap"><h2>Video performance</h2><div class="actions">${select('growthOrder','Rank videos',metricOptions,growthOrder,'arrow-down-wide-narrow')}${items.length?button('exportGrowth','Export CSV','download'):''}</div></div>
    ${items.length?table(['Video','Views',...(csv||report?[label,'Subs / 1K']:['Likes','Views / hr']),...(report?['Avg. viewed']:[]),''],
      growthRows.map((v,i)=>[
        `<button class="channelLink" data-action="growthDetail" data-value="${i}">${thumbnail(v)?`<img class="channelThumb" loading="lazy" alt="" src="${esc(thumbnail(v))}">`:''}<span>${esc(v.title)}</span></button>`,
        fmt(v.views),...(csv||report?[fmt(v.subscribersGained),v.perK==null?'—':v.perK.toFixed(2)]:[fmt(v.likes),fmt(v.vph)]),
        ...(report?[v.averageViewPercentage==null?'—':fmt(v.averageViewPercentage)+'%']:[]),
        button('growthDetail','Analyze','arrow-right','text',i)]))
      :empty('No videos reported',report?'Select a longer period. YouTube may still be processing recent days.':'Verify your channel in Settings or import a Studio CSV.',button('go','Settings','settings','secondary','settings'),'video')}
    ${report?'<small>Up to 200 videos ranked by views. Subscribers here are attributed to individual videos. Channel totals include other subscription locations.</small>'+trafficTables(report):''}`;
}
actions.growthDetail=async i=>{
  const v=growthRows[i];
  const rate=v.perK==null?'': ' · '+v.perK.toFixed(2)+' '+(growthMode==='csv'&&subscriberReport.metric==='net'?'net subscribers':'subscribers gained')+' per 1,000 views';
  dialog('Video analysis',`<h3>${esc(v.title)}</h3><p>${fmt(v.views)} views${rate}${v.multiple!=null?' · '+v.multiple.toFixed(2)+'× the median views':''}</p>
    ${v.averageViewDuration!=null?`<p>${fmt(v.averageViewDuration)} seconds average watch time · ${fmt(v.averageViewPercentage)}% viewed</p>`:''}
    <div class="notice">${esc(v.advice)}</div><small>Compared with the displayed video sample. Video age, format and audience can affect the result.</small>
    <div class="actions">${link('https://studio.youtube.com/video/'+enc(v.video)+'/analytics/tab-overview/period-default','YouTube Studio')}</div>
    ${growthMode==='analytics'?'<div id="videoSources">Reading traffic sources…</div>':''}`);
  const el=$('#videoSources');
  if (!el) return;
  try {
    const result=await api('analytics?days='+growthDays+'&video='+enc(v.video));
    if(el.isConnected) el.innerHTML=trafficTables(result)+(result.missing.length?'<small>Some traffic data is unavailable.</small>':'');
  } catch(e){el.textContent=e.message;}
};
actions.exportGrowth=()=>csvDownload('video-performance',
  ['ID','Video','Views','Likes','Average views/hr','Watch minutes','Avg. viewed %',growthMode==='csv'&&subscriberReport.metric==='net'?'Net subscribers':'Subscribers gained','Subscribers / 1K','Editing suggestion'],
  growthRows.map(v=>[v.video,v.title,v.views,v.likes,v.vph,v.estimatedMinutesWatched,v.averageViewPercentage,v.subscribersGained,v.perK,v.advice]));

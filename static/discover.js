'use strict';
const markets = {
  IN: 'India',
  WORLD: 'World sample',
  US: 'United States',
  GB: 'United Kingdom',
  CA: 'Canada',
  AU: 'Australia',
  BR: 'Brazil',
  DE: 'Germany',
  FR: 'France',
  JP: 'Japan',
  ID: 'Indonesia',
  MX: 'Mexico',
  KR: 'South Korea',
  ZA: 'South Africa',
  PH: 'Philippines',
  PK: 'Pakistan',
  SG: 'Singapore',
  AE: 'UAE',
  IT: 'Italy',
  ES: 'Spain',
  NG: 'Nigeria',
  BD: 'Bangladesh',
  NZ: 'New Zealand',
};
let geo = localStorage.region || 'IN',
  lang = localStorage.language || 'en',
  trends,
  trendGeo,
  trendMode = 'google',
  trendSort = 'volume',
  trendFilter = '',
  youtubeItems = [],
  youtubeTerm = '',
  trendRequest = 0;
const geoPicker = (cls = '') =>
  select(
    'geo',
    'Search market',
    current === 'keywords' ? { ...markets, WORLD: 'No country filter' } : markets,
    geo,
    'earth',
    cls,
  );
const languages = {
  en: 'English',
  te: 'Telugu',
  hi: 'Hindi',
  ta: 'Tamil',
  kn: 'Kannada',
  ml: 'Malayalam',
  bn: 'Bengali',
  es: 'Spanish',
  fr: 'French',
  de: 'German',
  ja: 'Japanese',
  pt: 'Portuguese',
  id: 'Indonesian',
};
let feedState=Object.hasOwn(indiaStates,localStorage.feedState)?localStorage.feedState:'',
    feedScript=Object.hasOwn(feedLanguages,localStorage.feedScript)?localStorage.feedScript:'all';
const selectedState=()=>geo==='IN'?feedState:'';
const marketLabel=code=>code?.startsWith('IN-')?indiaStates[code.slice(3)]||code:markets[code]||code;
const regionParams=()=> '&state='+enc(selectedState())+'&script='+enc(feedScript);
const trendPath=()=> 'trends?geo='+enc(geo)+(current==='trends'||current==='live'?regionParams():'');
function researchControls() {
  if (current === 'trends') return `<div id="marketFilters" class="trendRegion">
    ${geoPicker()}
    ${geo==='IN'?select('feedState','State or territory',{'':'All states',...indiaStates},feedState,'earth'):''}
    <span title="Matches the writing system of each phrase">${select('feedScript','Filter by writing system',{all:'All languages',...feedLanguages},feedScript,'languages')}</span>
    ${selectedState() || feedScript !== 'all' ? button('resetRegional','Reset filters','x','text') : ''}
  </div>`;
  return `<section class="panel discoveryFilters" id="marketFilters">
    <div><strong>${current==='live'?'Topics & keywords':current==='trends'?'Rising topics':'Live keywords'}</strong>
    <small>${selectedState()?'Keywords use national suggestions for state trends. ':''}Languages match the writing system of each phrase.</small></div>
    <div class="actions">${geo==='IN'?select('feedState','State or territory',{'':'All states',...indiaStates},feedState,'earth'):''}
    ${select('feedScript','Filter by language',{all:'All languages',...feedLanguages},feedScript,'languages')}
    ${button('resetRegional','Reset','','text')}</div></section>`;
}
function applyRegion() {
  localStorage.feedState=feedState;
  localStorage.feedScript=feedScript;
  const el=$('#marketFilters');
  if(el)el.outerHTML=researchControls();
  if(current==='live') {
    liveTopics=[];liveWords=[];topicFeed=wordFeed=null;
    renderFocus();
    updateLive();
  } else if(current==='trends')loadTrends();
  else if(current==='keywords'){liveKind='all';keywordStart();}
}
changes.feedState=value=>{feedState=value;applyRegion();};
changes.feedScript=value=>{feedScript=value;applyRegion();};
actions.resetRegional=()=>{feedState='';feedScript='all';applyRegion();};
const googleUrl = (term, yt = false) =>
  'https://trends.google.com/trends/explore?date=today%203-m&geo=' +
  (geo === 'WORLD' ? '' : current==='trends'&&selectedState()?'IN-'+selectedState():geo) +
  '&q=' +
  enc(term) +
  (yt ? '&gprop=youtube' : '');
const savedTerm = (t) => saved.some((i) => i.term.toLowerCase() === t.toLowerCase());
const bookmark = (t) =>
  ib('save', savedTerm(t) ? 'Remove bookmark' : 'Bookmark', 'bookmark', t, savedTerm(t) ? 'saved' : '');
actions.save = (term, btn) => {
  if (savedTerm(term)) saved = saved.filter((i) => i.term.toLowerCase() !== term.toLowerCase());
  else saved.unshift({ term, created: Date.now(), geo });
  localStorage.savedIdeas = JSON.stringify(saved);
  sidebar();
  if (current === 'trends' && trendMode === 'google' && trends && trendGeo === trendPath()) showTrends();
  $$('[data-action="save"]')
    .filter((b) => b.dataset.value.toLowerCase() === term.toLowerCase())
    .forEach((b) => (b.outerHTML = bookmark(term)));
  
  if (!modal.open) toast(savedTerm(term) ? 'Bookmarked' : 'Bookmark removed');
};
const score = (n) => `<span class="score" style="--fill:${n}%">${n}</span>`;
function table(heads, rows) {
  const header = heads.map(h => `<th scope="col">${esc(h)}</th>`).join('');
  const body = rows.map(cells => '<tr>' + cells.map((cell, i) =>
    `<td data-label="${esc(heads[i])}">${cell}</td>`).join('') + '</tr>').join('');
  return `<div class="panel tablewrap"><table><thead><tr>${header}</tr></thead><tbody>${body}</tbody></table></div>`;
}
const tabs = (map, selected, act) =>
  `<div class="tabs">${Object.entries(map)
    .map(([k, v]) => button(act, v, '', selected === k ? 'active' : '', k))
    .join('')}</div>`;
const age = (t) => {
  if (!t) return 'Unknown';
  const diff = Math.max(0, Math.floor(Date.now() / 1000 - t));
  return diff >= 86400
    ? Math.floor(diff / 86400) + 'd ago'
    : diff >= 3600
      ? Math.floor(diff / 3600) + 'h ago'
      : Math.floor(diff / 60) + 'm ago';
};
const volume = (t) => (t.volume == null ? '—' : compact(t.volume) + '+');
function trendName(t) {
  const name = t.term[0].toUpperCase() + t.term.slice(1);
  return `<button class="trendmain" data-action="trend" data-value="${trends.items.indexOf(t)}">${t.image ? `<img class="photo" src="${esc(t.image)}" alt="">` : `<span class="photo">${icon('trending-up')}</span>`}<span><strong>${esc(name)}</strong><small>${current === 'dashboard' ? (t.geo !== geo ? esc(marketLabel(t.geo))+' · ' : '')+age(t.started) : esc(marketLabel(t.geo))}</small></span></button>`;
}
document.addEventListener(
  'error',
  (e) => {
    if (e.target.matches?.('img.photo'))
      e.target.outerHTML = `<span class="photo">${icon('trending-up')}</span>`;
    else if (e.target.matches?.('.thumb img')) e.target.outerHTML = icon('circle-play');
  },
  true,
);
changes.geo = (value) => {
  geo = value;
  localStorage.region = value;
  if($('#marketFilters'))$('#marketFilters').outerHTML=researchControls();
  if (!imported) keyData = null;
  if (current === 'settings') return;
  if (current === 'live') {
    clearResearch();
    updateLive();
    scheduleLiveRefresh();
    return;
  }
  if (current === 'keywords') {
    if (!query && !imported) keywordStart();
    if (query && !imported) lookup(query);
  } else if (current === 'trends' && trendMode === 'youtube') getYoutube();
  else loadTrends();
};
screens.trends = () => {
  const google = trendMode === 'google';
  page.innerHTML =
    heading('Trend explorer', liveBar() + button('indiaCharts','India trending videos','flame') + refresh) +
    `<div class="stack trendWorkspace">
      <section class="panel trendToolbar" aria-label="Trend sources and filters">
        ${tabs({ google: 'Google Trends', youtube: 'YouTube' }, trendMode, 'trendMode')}
        ${google ? `<label class="trendSearch">${icon('search')}<input id="filterTrend" type="search" placeholder="Search trends" value="${esc(trendFilter)}" aria-label="Filter trends"></label>
        ${researchControls()}
        ${select('trendSort', 'Sort topics', { volume: 'Search volume', started: 'Most recent', score: 'Opportunity' }, trendSort, 'arrow-down-wide-narrow')}` : geoPicker()}
      </section>
      <div id="hot" class="stack"></div>
    </div>`;
  if (trendMode === 'google')
    $('#filterTrend').oninput = (e) => {
      trendFilter = e.target.value;
      if (trends && trendPath() === trendGeo) showTrends();
    };
  loadTrends();
};
actions.indiaCharts=()=>{
  geo='IN';
  localStorage.region=geo;
  youtubeTerm='';
  actions.trendMode('youtube');
};
actions.trendMode = (mode) => {
  trendMode = mode;
  screens.trends();
};
actions.showLive = () => {
  youtubeItems = live;
  trendMode = 'mine';
  go('trends');
};
changes.trendSort = (value) => {
  trendSort = value;
  if (trends && trendGeo === trendPath()) showTrends();
};
async function loadTrends(force = false) {
  if (current === 'trends' && trendMode !== 'google') return getYoutube(force);
  const hot = $('#hot'),
    requestId = ++trendRequest;
  if (!force && trends && trendPath() === trendGeo && Date.now() / 1000 - trends.updated < 600) {
    showTrends();
    return;
  }
  hot.innerHTML = loading('Checking Google Trends…');
  try {
    const data = await api(trendPath() + (force ? '&refresh=1' : ''));
    if (requestId !== trendRequest || !hot.isConnected) return;
    trends = data;
    trendGeo = trendPath();
    showTrends();
  } catch (e) {
    if (hot.isConnected && requestId === trendRequest)
      hot.innerHTML = empty(
        'Trends unavailable',
        e.message,
        button('refresh', 'Retry', 'refresh-cw'),
        'earth',
      );
  }
}
function showTrends() {
  const hot = $('#hot');
  if (!hot || !trends) return;
  const stamp = clock(trends.updated);
  if (current === 'dashboard') {
    hot.innerHTML = trends.items
      .map(
        (t, i) =>
          `<div class="trendrow"><span class="number">${i + 1}</span>${trendName(t)}${trendTraffic(t)}${bookmark(t.term)}</div>`,
      )
      .join('');
    $('.source').innerHTML =
      `<span class="g">G</span> Google Trends${trends.stale ? ' · Cached' : trends.missing.length ? ' · Partial' : ''}`;
    $('.source').title = 'Retrieved ' + stamp;
    const heading=hot.closest('.trending')?.querySelector('.boxhead');
    if (heading && !heading.querySelector('[data-tools]')) heading.insertAdjacentHTML('beforeend',FeedScroll.controls('dashboard'));
    FeedScroll.attach('dashboard',hot,'Trending searches',geo);
    return;
  }
  const rows = visibleTrends();
  const matching = trends.items.filter(t => KeywordEngine.matches(t.term, saved)).length;
  hot.innerHTML = `<div class="split wrap trendSummary"><small>${trends.stale ? 'Cached results · ' : ''}<strong>${rows.length} ${rows.length === 1 ? "search" : "searches"}</strong> · Updated ${stamp}${trends.missing.length ? ' · Unavailable: ' + trends.missing.join(', ') : ''}</small><div class="actions">${FeedScroll.controls('trends')}<button class="watchToggle"  data-action="watchOnly" aria-pressed="${watchOnly}">${icon('bookmark')}Saved matches · ${matching}</button>${button('scoring', 'How scores work', 'info', 'text')}${button('exportTrends', 'Export CSV', 'download')}</div></div>
  ${geo === 'WORLD' ? '<p class="notice">Regional feeds for ' + trends.markets.join(', ') + '. Counts are regional estimates. The same term may trend in multiple countries.</p>' : ''}
  ${
    rows.length
      ? table(
          ['Trending search', 'Approx. searches', 'Started', 'Opportunity', ''],
          rows.map(
            (t) =>
              [trendName(t), trendTraffic(t), age(t.started), score(t.score),
                bookmark(t.term) + ib('keyword', 'Research keyword', 'search', t.term)],
          ),
        )
      : watchOnly ? empty('No matching saved topics', 'Bookmark words or phrases to follow them in this market.', button('watchOnly', 'See all trends', 'trending-up'), 'bookmark')
        : empty('No matches', 'Try a broader filter.')
  }`;
  FeedScroll.attach('trends',$('#hot .tablewrap'),'Trending searches',[geo,trendFilter,trendSort,watchOnly].join('|'));
}
actions.scoring = () =>
  dialog(
    'Opportunity score',
    '<p>Google Trends highlights unusual increases in search interest. Volumes are approximate lower bounds for trending queries, not monthly totals.</p><p>Search volume earns up to 70 points on a logarithmic scale, reaching 70 at one million searches. Freshness adds up to 30 points, falling to zero over 24 hours. The score helps prioritize research and cannot predict viral views.</p><p>Arrows show a change in the reported search estimate for the same trend. Readings must be five minutes to one day apart. Saved matches finds bookmarked phrases within the selected market.</p>',
  );
actions.trend = (i) => {
  const t = trends.items[i];
  dialog(
    t.term,
    `<div class="row"><span class="pill">${volume(t)} searches</span><small>${marketLabel(t.geo)} · ${age(t.started)}</small>${bookmark(t.term)}</div>
  ${t.previous_at ? `<p>Previous estimate · ${fmt(t.previous_volume)}+ searches at ${clock(t.previous_at)}</p>` : ''}
  <div><h3>Related coverage</h3>${t.stories.map((s) => `<a class="story" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.title)}<small>${esc(s.source)} ↗</small></a>`).join('') || '<p>No stories available.</p>'}</div>
  <div class="actions">${button('keyword', 'Research keywords', 'search', 'primary', t.term)}${link(googleUrl(t.term), 'Google Trends')}${button('ytTerm', 'Find videos', 'square-play', 'secondary', t.term)}</div>`,
  );
};
actions.ytTerm = (term) => {
  youtubeTerm = term;
  trendMode = 'youtube';
  go('trends');
};
async function getYoutube(force = false) {
  const hot = $('#hot');
  const mine = trendMode === 'mine';
  const chart=!mine&&!youtubeTerm;
  const chartPath='youtube?geo='+enc(geo)+'&q=';
  hot.innerHTML = mine
    ? `<div class="split"><h2>My latest uploads</h2>${button('go', 'Dashboard', 'arrow-left', 'secondary', 'dashboard')}</div>`
    : `<form class="searchbar" id="youtubeSearch"><input aria-label="Search YouTube" placeholder="Search videos published in the last 7 days" maxlength="150" value="${esc(youtubeTerm)}"><button class="primary">${icon('search')} Find videos</button>${button('ytTerm', 'Popular charts', 'flame')}</form><p class="small">${youtubeTerm ? 'Top results by view count from the past week' : 'YouTube’s popular music, movie and gaming charts'} · ${geo === 'WORLD' ? 'Default YouTube region' : markets[geo]} · Sorted by average views per hour since publication (minimum one hour).</p>`;
  hot.insertAdjacentHTML('beforeend', '<div id="ytResults">' + loading('Reading YouTube…') + '</div>');
  if (!mine)
    $('#youtubeSearch').onsubmit = (e) => {
      e.preventDefault();
      actions.ytTerm($('#youtubeSearch input').value.trim());
    };
  const results = $('#ytResults');
  try {
    const result = mine
      ? force
        ? await readFeed('youtube?mine=1', true)
        : { items: live }
      : await readFeed(
          'youtube?geo=' + enc(geo) + '&q=' + enc(youtubeTerm) + (youtubeTerm ? '&days=7' : ''),
          force,
          youtubeTerm ? 3 * tenMinutes : tenMinutes,
        );
    if (!results.isConnected) return;
    const data = [...result.items];
    if(chart){
      const seen=new Set(data.map(v=>v.video_id)),tokens=new Set();
      let next=result.next_page,partial='',stale=result.stale;
      while(next&&!tokens.has(next)){
        tokens.add(next);
        results.innerHTML=loading('Reading YouTube chart · '+data.length+' videos');
        try{
          const more=await readFeed(chartPath+'&page='+enc(next),force);
          if(!results.isConnected)return;
          stale ||= more.stale;
          for(const v of more.items)if(!seen.has(v.video_id)){
            seen.add(v.video_id);
            data.push(v);
          }
          next=more.next_page;
        }catch(error){partial=error.message;break;}
      }
      if(!results.isConnected)return;
      data.sort((a,b)=>(b.vph||0)-(a.vph||0));
      youtubeItems=data;
      results.innerHTML=`<div class="split wrap chartStamp"><h2>${esc(markets[geo])} · ${data.length} chart videos</h2>${freshness({...result,stale})}</div>
        ${partial?`<p class="red">Partial chart · ${esc(partial)} ${button('refresh','Retry')}</p>`:''}
        ${data.length?`<div class="videos">${cards(data,'yt')}</div>`:empty('No chart videos returned','Choose another region or refresh.')}`;
      return;
    }
    youtubeItems = data;
    results.innerHTML =
      (result.updated ? freshness(result) : '') +
      (data.length
        ? `<div class="videos">${cards(data, 'yt')}</div>`
        : empty('No videos found', 'Try another search or region.'));
  } catch (e) {
    results.innerHTML = empty(
      'YouTube access needed',
      e.message,
      button('go', 'Open settings', 'settings', 'secondary', 'settings'),
      'square-play',
    );
  }
}
let query = '',
  keyData,
  imported = false,
  keywordType = 'all',
  keywordFilter = 'all',
  queryRequest = 0;
actions.keyword = (term) => {
  query = term.slice(0, 150);
  keyData = null;
  imported = false;
  keywordType = 'all';
  keywordFilter = 'all';
  go('keywords');
};
screens.keywords = () => {
  page.innerHTML =
    heading(
      'Keywords',
      (imported ? '' : liveBar()) + button('import', 'Import Keyword Planner CSV', 'upload'),
    ) +
    `<div class="stack keywordWorkspace"><div class="keywordTools"><form class="searchbar panel" id="keywordForm"><input id="query" required maxlength="150" type="search" placeholder="Enter a keyword or topic" value="${esc(query)}" aria-label="Research keyword">${geoPicker()}${select('language', 'Language', languages, lang, 'languages')}<button class="primary">${icon('search')} Search</button></form><div id="keywordRegion"></div></div><div id="researchBoard" class="stack"></div><div id="results" class="stack"></div></div>`;
  $('#keywordForm').onsubmit = (e) => {
    e.preventDefault();
    lookup($('#query').value.trim());
  };
  $('#query').addEventListener('search', () => {
    if ($('#query').value) return;
    query = '';
    queryRequest++;
    keyData = null;
    $('#researchBoard').innerHTML = '';
    keywordStart();
  });
  if (query && keyData && !imported) demandBoard();
  if (keyData && (imported || (!keyData.stale && Date.now() - keyData.updated * 1000 < tenMinutes)))
    showKeywords();
  else if (query) lookup(query);
  else keywordStart();
};
let liveKind = 'all',
  liveSeq = 0;
const liveKeyUrl = () =>
  'keywords/live?geo=' + enc(geo) + '&lang=' + enc(lang) + regionParams() + '&topics=' + enc(nicheTopics().join(','));
// With no query, show ranked autocomplete suggestions across seeds.
async function keywordStart(force = false, background = false) {
  const el = $('#results'),
    seq = ++liveSeq;
  if (!el) return;
  if (!background) $('#keywordRegion').innerHTML = researchControls();
  if (!background) el.innerHTML = loading('Reading live YouTube searches…');
  try {
    const data = await readFeed(liveKeyUrl(), force);
    if (el.isConnected && seq === liveSeq && !query) showLiveKeywords(data);
  } catch (e) {
    if (el.isConnected && seq === liveSeq && !query)
      el.innerHTML = empty('Live searches unavailable', e.message, button('liveKeywords', 'Retry', 'refresh-cw', 'secondary', '1'), 'search');
  }
}
actions.liveKeywords = (force) => keywordStart(force === '1');
actions.liveKind = (k) => {
  liveKind = k;
  keywordStart();
};
function showLiveKeywords(data) {
  const kinds = { all: 'All', popular: 'Broad searches', trending: 'Trending events', niche: 'My niche' };
  const niche = selectedState()?[]:nicheTopics();
  if (!niche.length) delete kinds.niche;
  if(selectedState()){delete kinds.popular;delete kinds.niche;}
  if(feedScript!=='all')delete kinds.popular;
  if (!kinds[liveKind]) liveKind = 'all';
  const rows = data.items.filter((i) => liveKind === 'all' || i.kinds.includes(liveKind));
  const fresh = data.items.filter((i) => i.new).length;
  const label = { popular: 'Broad', trending: 'Event', niche: 'Niche' };
  $('#results').innerHTML = `<section class="panel stack liveKeys">
    <div class="split wrap"><div class="row"><span class="flame">${icon('activity')}</span><h2>YouTube search suggestions</h2>${freshness(data)}</div>
    <div class="actions">${FeedScroll.controls('keywords')}${data.missing?`<small>${data.missing} of ${data.seeds} sources unavailable</small>`:''}${fresh ? `<span class="pill">${fresh} new since last check</span>` : ''}${button('liveKeywords', 'Refresh', 'refresh-cw', 'secondary', '1')}</div></div>
    <div class="split wrap">${tabs(kinds, liveKind, 'liveKind')}<small class="sub">${rows.length} suggestions · ${data.geo === 'WORLD' ? 'Worldwide' : esc(marketLabel(data.geo))}${selectedState()?' · Based on state trends':niche.length ? ' · Niche: ' + esc(niche.join(', ')) : ' · ' + button('niches', 'Add your niche', 'plus', 'text')}</small></div>
    ${rows.length ? `<ol class="liveKeyList">${rows.map((k, i) => `<li class="${k.new ? 'isNew' : ''}">
      <span class="rank">${i + 1}</span>
      <button class="fill keyTerm" data-action="keyword" data-value="${esc(k.term)}" title="Research “${esc(k.term)}”"><strong>${esc(k.term)}</strong>
      <small>${k.kinds.map((x) => `<span class="kind ${x}">${label[x]}</span>`).join('')}${k.kinds.includes('popular') ? '' : esc(k.seeds.join(' · '))}${k.new ? '<span class="kind fresh">New</span>' : ''}</small></button>
      ${bookmark(k.term)}</li>`).join('')}</ol>` : empty('Nothing in this group yet', 'Try another group or refresh.')}
    <p class="small">These are autocomplete suggestions, not live search counts. Ranking combines suggestion positions across starting letters, trending searches and your niche topics. Select a phrase for related keywords, videos and title ideas.</p></section>`;
  FeedScroll.attach('keywords',$('#results .liveKeyList'),'YouTube search suggestions',liveKeyUrl()+'|'+liveKind);
}
function tagCounts() {
  const counts = new Map();
  for (const v of library)
    for (const tag of new Set(
      (v.tags || '')
        .split(',')
        .map((t) => t.toLowerCase().trim())
        .filter((t) => t.length > 1 && t.length <= 100),
    ))
      counts.set(tag, (counts.get(tag) || 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]);
}
changes.language = (v) => {
  lang = localStorage.language = v;
  if (current === 'settings') {
    if (!imported) keyData = null;
    return;
  }
  if (query && !imported) lookup(query);
  else if (current === 'keywords' && !imported) keywordStart();
};
async function lookup(term, background = false) {
  if (!term) return;
  $('#keywordRegion')?.replaceChildren();
  query = term;
  imported = false;
  if (!background) showAllVideos = false;
  if (!background) {
    keyData = null;
    keywordType = 'all';
    keywordFilter = 'all';
  }
  demandBoard();
  const el = $('#results'),
    seq = ++queryRequest;
  if (!background) el.innerHTML = loading('Comparing Google and YouTube suggestions…');
  try {
    const res = await readFeed(wordUrl(term), true);
    if (!el.isConnected || seq !== queryRequest) return;
    keyData = res;
    showKeywords();
    renderTopicEvidence();
  } catch (e) {
    if (el.isConnected && seq === queryRequest)
      el.innerHTML = empty(
        'No search data',
        e.message,
        button('keyword', 'Retry', 'refresh-cw', 'secondary', term),
      );
  }
}
function keywordRows() {
  return keyData.items
    .filter(t => keywordType === 'all' || KeywordEngine.intent(t.term) === keywordType)
    .filter(
      (t) => keywordFilter === 'all' || (keywordFilter === 'both' ? t.google && t.youtube : t[keywordFilter]),
    )
    .sort((a, b) =>
      keywordFilter === 'all' || keywordFilter === 'both' ? 0 : a[keywordFilter] - b[keywordFilter],
    );
}
function showKeywords() {
  const types = [...new Set(keyData.items.map(t => KeywordEngine.intent(t.term)))];
  if (!types.includes(keywordType)) keywordType = 'all';
  const rows = keywordRows();
  const typeFilter = select('intentFilter', 'Search intent',
    { all: 'All intents', ...Object.fromEntries(types.map(t => [t, t])) }, keywordType, 'filter');
  $('#results').innerHTML =
    `<div class="relatedHead"><h2>${imported ? 'Monthly searches' : 'Related keywords'}</h2>
      ${imported ? '' : tabs({all:'All',google:'Google',youtube:'YouTube',both:'Both sources'}, keywordFilter,'keywordFilter') + typeFilter}
      <div class="actions">${rows.length > 1 ? button('compare', 'Compare', 'chart-spline') : ''}${button('exportKeywords', 'Export CSV', 'download')}</div></div>
  ${imported ? `<p>Imported Google Keyword Planner estimates • ${rows.length} of ${keyData.count} numeric rows, ordered by average monthly searches. Ad competition refers to advertisers.</p>` : `<div class="split wrap rankNote"><small>${freshness(keyData)} · ${keyData.missing.length ? keyData.missing.join(' and ') + ' unavailable. ' : ''}Autocomplete positions · Import Keyword Planner data for monthly estimates.</small>${button('keyInfo', 'About rankings', 'info', 'text')}</div>`}
  ${
    rows.length
      ? table(
          imported
            ? ['Keyword', 'Avg. monthly searches', 'Ad competition', '']
            : ['Keyword', 'Intent', 'Google rank', 'YouTube rank', 'Match score', ...(reportMatch(countReport) ? ['Searches · '+windows[spanKey]] : []), ''],
          rows.map(
            (t) =>
              [button('keyword', t.term, '', '', t.term),
                ...(imported ? [fmt(t.monthly), esc(t.competition || '—')] : [
                  `<span class="intent">${KeywordEngine.intent(t.term)}</span>`,
                  t.google ? '#' + t.google : '—', t.youtube ? '#' + t.youtube : '—', score(t.score),
                  ...(reportMatch(countReport) ? [fmt(activeCounts(t.term)?.[spanKey])] : []),
                ]),
                bookmark(t.term) + ib('copy', 'Copy keyword', 'copy', t.term)],
          ),
        )
      : empty('No matches', 'Try a broader topic or choose another source.')
  }
  ${imported ? '' : `<div class="actions">${link(googleUrl(query), 'Google interest')}${link(googleUrl(query, true), 'YouTube interest')}${button('ytTerm', 'Find related videos', 'square-play', 'secondary', query)}</div>`}`;
}
changes.intentFilter = v => { keywordType = v; showKeywords(); };
actions.keywordFilter = (v) => {
  keywordFilter = v;
  showKeywords();
};
actions.keyInfo = () =>
  dialog(
    'Keyword rankings',
    '<p>Rank is the position in the first ten public suggestions for your search, language and region. World sample leaves the country unset for autocomplete. Providers may personalize or ignore region hints.</p><p>The strongest rank earns 60 points at #1 and loses 5 per position. If both sources suggest a term, the other rank earns up to 40 more, losing 3 per position.</p><p>Intent labels use common English, Telugu and Hindi phrases. Unrecognized phrases appear under General.</p><p>For monthly Google search estimates, import a CSV exported from Keyword Planner with your targeting settings.</p>',
  );
actions.import = () =>
  dialog(
    'Import keyword volumes',
    `<p>Export a CSV with English column headers from Google Ads Keyword Planner. Include Keyword and a numeric Avg. monthly searches column. Ranges are skipped. The top 1,000 rows stay in this tab until replaced.</p><input aria-label="Keyword Planner CSV" type="file" id="planner" accept=".csv,.tsv,.txt">${link('https://ads.google.com/aw/keywordplanner/home', 'Open Keyword Planner')}`,
  );
changes.planner = async (_, el) => {
  if (!el.files.length) return;
  const body = new FormData();
  body.append('file', el.files[0]);
  const data = await api('keywords/import', body);
  queryRequest++;
  plannerReport = {region:geo, rows:new Map(data.items.map(row=>[exactKey(row.term),row.monthly]))};
  keyData = data;
  imported = true;
  keywordType = 'all';
  keywordFilter = 'all';
  query = '';
  modal.close();
  screens.keywords();
};
function csvDownload(name, headers, rows) {
  const quote = (x) => {
    let s = String(x ?? '');
    if (/^[\s]*[=+@-]/.test(s)) s = "'" + s;
    return '"' + s.replaceAll('"', '""') + '"';
  };
  const text = [headers, ...rows].map((row) => row.map(quote).join(',')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\ufeff' + text], { type: 'text/csv;charset=utf-8' }));
  a.download = name + '.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
actions.exportTrends = () =>
  csvDownload(
    'trends',
    ['Topic', 'Region', 'Approximate searches (lower bound)', 'Started', 'Opportunity', 'Previous estimate', 'Previous reading'],
    visibleTrends().map((t) => [
        t.term,
        t.geo,
        t.volume,
        t.started ? new Date(t.started * 1000).toISOString() : '',
        t.score,
        t.previous_volume,
        t.previous_at ? new Date(t.previous_at * 1000).toISOString() : '',
      ]),
  );
actions.exportKeywords = () =>
  csvDownload(
    'keywords',
    imported
      ? ['Keyword', 'Avg. monthly searches', 'Competition']
      : ['Keyword', 'Intent', 'Google rank', 'YouTube rank', 'Match score', 'Region', 'Language', ...(reportMatch(countReport) ? Object.keys(windows).map(k=>demandSource+' searches '+k) : [])],
    keywordRows().map((t) =>
      imported ? [t.term, t.monthly, t.competition] : [t.term, KeywordEngine.intent(t.term), t.google, t.youtube, t.score, geo, lang, ...(reportMatch(countReport) ? Object.keys(windows).map(k=>activeCounts(t.term)?.[k] ?? '') : [])],
    ),
  );
actions.copy = async (value) => {
  try {
    await navigator.clipboard.writeText(value);
    toast('Copied');
  } catch {
    dialog('Copy text', `<textarea readonly rows="6">${esc(value)}</textarea>`);
    $('textarea', modal).select();
  }
};
actions.clearSaved = () =>
  confirmDelete(`Delete all ${saved.length} bookmarks?`, '<p>Saved trends and keywords are removed from this browser.</p>', 'Delete all', () => {
    saved = [];
    localStorage.savedIdeas = '[]';
    sidebar();
    
    refreshCleanup();
    toast('Bookmarks deleted');
  });
actions.exportSaved = () =>
  csvDownload(
    'ideas',
    ['Idea', 'Geo', 'Saved'],
    saved.map((s) => [s.term, s.geo, new Date(s.created).toISOString()]),
  );

let auditChannel = '',
  auditSort = 'support',
  auditGroups = [];
changes.auditSource = (value) => {
  auditChannel = value;
  screens.insights();
};
changes.auditOrder = (value) => {
  auditSort = value;
  screens.insights();
};
function archiveInsights() {
  const map = channels();
  if (!Object.hasOwn(map, auditChannel))
    auditChannel =
      Object.keys(map).sort(
        (a, b) =>
          library.filter((v) => v.channel === b).length - library.filter((v) => v.channel === a).length,
      )[0] || '';
  const rows = library.filter((v) => (!auditChannel || v.channel === auditChannel) && v.views != null);
  page.innerHTML = heading(
    'Channel insights',
    Object.keys(map).length ? select('auditSource', 'Library channel', map, auditChannel, 'users') : '',
    'Based on video statistics saved in your local library.',
  ) + insightTabs();
  if (!rows.length) {
    page.innerHTML += libraryReady
      ? empty(
          'No archived view counts',
          'Download videos with JSON metadata to compare performance.',
          button('go', 'Download', 'download', 'primary', 'download'),
        )
      : loading('Reading library…');
    return;
  }
  const baseline = median(rows),
    winners = baseline ? rows.filter((v) => v.views >= 2 * baseline).sort((a, b) => b.views - a.views) : [];
  auditGroups = ChannelEngine.recurringTags(rows, auditSort);
  const featured = auditGroups
    .filter((g) => g.support >= 3 && g.typical > baseline)
    .sort((a, b) => b.typical - a.typical)[0];
  const stat = (label, value, ic, hint) =>
    `<div class="panel"><div class="row">${icon(ic)}${label}</div><h2>${value}</h2><small>${hint}</small></div>`;
  page.innerHTML += `<div class="stack">
  <div class="cols three insight">${stat('Median views', fmt(baseline), 'eye', rows.length + ' archived videos')}${stat('Breakout videos', baseline ? winners.length : '—', 'trending-up', 'At least twice the channel median')}${stat('Recurring tags', auditGroups.length, 'tag', 'Used in at least two videos')}</div>
  ${featured ? `<div class="panel topicbox">${icon('target')}<div class="fill"><h3>Topic to research · ${esc(featured.term)}</h3><p>The ${featured.support} videos with this tag had a median of ${fmt(featured.typical)} views, above the channel median of ${fmt(baseline)}. Check current demand before recording.</p></div>${button('keyword', 'Check demand', 'search', 'primary', featured.term)}</div>` : ''}
  <div class="split wrap"><h2>Tag performance</h2>${select('auditOrder', 'Order tags by', { support: 'Most used', typical: 'Median views', peak: 'Highest views' }, auditSort, 'arrow-down-wide-narrow')}</div>
  ${
    auditGroups.length
      ? table(
          ['Tag', 'Videos', 'Median views', 'Top views', ''],
          auditGroups.map(
            (g, i) =>
              [button('group', g.term, '', '', i), g.support, fmt(g.typical), fmt(g.peak),
                bookmark(g.term) + ib('keyword', 'Research keyword', 'search', g.term)],
          ),
        )
      : empty('No repeated tags', 'Add more tagged videos to compare topics.', '', 'tag')
  }
  <small>Videos can share several tags. These comparisons describe the archive and cannot tell you whether a tag caused higher views.</small>
  ${winners.length ? `<h2>Breakout videos</h2><div class="videos">${cards(winners, 'lib', false, baseline)}</div>` : ''}</div>`;
};
actions.group = (i) => {
  const { term, videos } = auditGroups[i];
  dialog(
    term,
    button('keyword', 'Research keyword', 'search', 'primary', term) +
      videos
        .map((v) =>
          choice('detail', 'lib:' + library.indexOf(v), v.title, 'square-play', fmt(v.views) + ' views'),
        )
        .join(''),
  );
};

actions.compare = () => {
  const terms = keywordRows().map((item) => item.term);
  dialog(
    'Compare search interest',
    `
    <p>Choose two to five phrases. Open a 90-day comparison on Google Trends to see relative interest for ${geo === 'WORLD' ? 'the world' : esc(markets[geo])}.</p>
    <div id="comparisons" class="stack tight" style="max-height:40vh;overflow:auto;padding:5px">
    ${terms.map((term, index) => `<label class="row"><input type="checkbox" value="${esc(term)}" ${index < 2 ? 'checked' : ''}>${esc(term)}</label>`).join('')}
    </div><div id="compareLinks" class="actions"></div>`,
  );
  const sync = () => {
    const chosen = $$('#comparisons input:checked').map((el) => el.value);
    $$('#comparisons input:not(:checked)').forEach((el) => (el.disabled = chosen.length === 5));
    $('#compareLinks').innerHTML =
      chosen.length < 2
        ? 'Select another phrase.'
        : link(googleUrl(chosen.join(',')), 'Google Search') +
          link(googleUrl(chosen.join(','), true), 'YouTube Search');
  };
  $('#comparisons').onchange = sync;
  sync();
};

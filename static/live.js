'use strict';

// The activity drawer belongs to the shell, so transfer progress survives navigation.
function setDock(open) {
  $('#dockToggle').setAttribute('aria-expanded', String(open));
  $('#dockBody').hidden = !open;
  if (open) $('#dockLog').scrollTop = $('#dockLog').scrollHeight;
  document.body.classList.toggle('log-open', open);
}
actions.dock = () => setDock($('#dockBody').hidden);
function syncDock(offline = false) {
  const progress = Math.min(100, Math.max(0, Number(statusData.progress) || 0));
  $('#dock').classList.toggle('working', !offline && !!statusData.busy);
  $('#dock').classList.toggle('unavailable', offline || /error/i.test(statusData.status_text));
  $('.bell').title = offline ? 'Local server unavailable' : 'Activity';
  $('#dockText').textContent = offline
    ? 'Local server offline · Reconnecting…'
    : statusData.status_text || 'Ready';
  $('#dockBar').value = progress;
  $('#dockPercent').textContent = progress + '%';
  const log = $('#dockLog'),
    text = (statusData.logs || []).join('\n');
  if (log.textContent !== text) {
    const follow = log.scrollHeight - log.clientHeight - log.scrollTop < 15;
    log.textContent = text;
    if (follow) log.scrollTop = log.scrollHeight;
  }
}

// Keep only this browser tab's latest reads. Do not save signed-in channel data to disk.
const liveReads = new Map();
let liveRevision = 0,
  autoTimer,
  autoRefresh = localStorage.autoResearch !== 'off',
  autoDue = 0;
const tenMinutes = 600000;
let breakoutsOnly = false,
  focusTerm = '',
  days = 7,
  order = 'vph',
  videoStart = 0,
  liveVideos = [],
  liveWords = [],
  liveTopics = [];
let videoFeed,
  topicFeed,
  wordFeed,
  myFeed,
  wordSeed = '',
  videosBusy = false;
// Niche mode searches up to three saved topics together. Each search costs
// about 100 YouTube quota units, so results are reused for 30 minutes.
let nicheMode = false,
  nicheSeed = '';
function nicheTopics() {
  try {
    const list = JSON.parse(localStorage.niche || '[]');
    return Array.isArray(list)
      ? [...new Set(list.filter((t) => typeof t === 'string').map((t) => t.trim().slice(0, 80)).filter(Boolean))].slice(0, 3)
      : [];
  } catch {
    return [];
  }
}
const searching = () => !!focusTerm || nicheMode;
const seedTerm = () => focusTerm || (nicheMode ? nicheSeed : '') || liveTopics[0]?.term || '';
const ownChannel = () => myFeed?.account?.id;
pools.discover = () => liveVideos;
const liveBar = () =>
  `<button class="autoButton" data-action="autoRefresh" aria-pressed="${autoRefresh}" title="Refresh visible research every 10 minutes. Video searches refresh every 30 minutes."><span></span>Auto-refresh</button>`;
const liveTools = () =>
  liveBar() +
  geoPicker() +
  ib('updateLive', 'Refresh live data', 'refresh-cw', '', 'refresh');
const freshness = (data) =>
  data
    ? `<span class="fresh ${data.stale ? 'old' : ''}" title="${esc(data.reason || 'Retrieved ' + clock(data.updated))}">${data.stale ? 'Cached · ' : ''}${data.stale ? clock(data.updated) : new Date(data.updated * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}${data.missing?.length ? ' · Partial' : ''}</span>`
    : '';
function clearChannelData() {
  liveRevision++;
  myFeed = undefined;
  resetGrowth();
  channelState=editingVideo=null;
  lastAlertRead=0;
  monitorTab='videos';
  checkChannel();
  live = [];
  dataSource = 'archive';
  liveReads.clear();
  if(typeof sourceFeed!=='undefined' && sourceFeed.mode==='mine') {
    sourceFeed.version++;
    Object.assign(sourceFeed,{rows:[],page:'',updated:0,loading:false,mode:'chart'});
  }
  subscriberReport = null;
  if (trendMode === 'mine') {
    trendMode = 'google';
    youtubeItems = [];
  }
}
async function readFeed(path, force = false, ttl = tenMinutes) {
  let entry = liveReads.get(path);
  if (entry?.pending) return entry.pending;
  if (entry?.data && !force && Date.now() - entry.data.updated * 1000 < ttl) return entry.data;
  if (!entry) {
    if (liveReads.size >= 50) liveReads.delete(liveReads.keys().next().value);
    entry = {};
    liveReads.set(path, entry);
  }
  entry.pending = api(path + (force && (path.startsWith('trends?') || path.startsWith('keywords/live?')) ? '&refresh=1' : ''))
    .then((data) => {
      entry.data = data;
      return data;
    })
    .catch((error) => {
      if (!entry.data || Date.now() / 1000 - entry.data.updated > 86400) throw error;
      entry.data = { ...entry.data, stale: true, reason: error.message };
      return entry.data;
    })
    .finally(() => {
      entry.pending = null;
    });
  return entry.pending;
}
actions.autoRefresh = () => {
  autoRefresh = !autoRefresh;
  localStorage.autoResearch = autoRefresh ? 'on' : 'off';
  $$('.autoButton').forEach((el) => el.setAttribute('aria-pressed', String(autoRefresh)));
  scheduleLiveRefresh();
  toast(autoRefresh ? 'Refresh every 10 min · Video searches every 30 min' : 'Automatic refresh paused');
};
function scheduleLiveRefresh() {
  clearTimeout(autoTimer);
  autoDue = 0;
  if (!autoRefresh || !['live', 'recommend', 'dashboard', 'keywords', 'trends','shorts'].includes(current)) return;
  autoDue = Date.now() + tenMinutes;
  autoTimer = setTimeout(refreshVisible, tenMinutes);
}
async function refreshVisible() {
  if (!autoRefresh || document.hidden) return;
  if (
    modal.open ||
    document.activeElement?.matches('textarea') ||
    (current === 'live' && $('#global input')?.value)
  ) {
    autoTimer = setTimeout(refreshVisible, 30000);
    return;
  }
  try {
    if (current==='shorts' && !sourceFeed.loading && !document.activeElement?.closest('#sourceSearch') &&
        (sourceFeed.mode!=='date' && !sourceFeed.query || Date.now()-sourceFeed.updated*1000>=3*tenMinutes))
      await actions.refreshSources();
    if (current === 'recommend') await loadRecommendations();
    if (current === 'live') await updateLive(false);
    if (current === 'dashboard' || (current === 'trends' && trendMode === 'google')) await loadTrends();
    if (current === 'keywords' && query && !imported && $('#query')?.value === query)
      await lookup(query, true);
    else if (current === 'keywords' && !query && !imported) await keywordStart(true, true);
    if (current === 'trends' && trendMode === 'youtube' && $('#youtubeSearch input')?.value === youtubeTerm)
      await getYoutube();
  } finally {
    scheduleLiveRefresh();
  }
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && autoDue && Date.now() >= autoDue && autoRefresh) {
    clearTimeout(autoTimer);
    refreshVisible();
  }
});
actions.updateLive = async () => {
  await updateLive(true);
  scheduleLiveRefresh();
};
function paceDetails(v) {
  return `<p class="notice">${compact(v.vph)} average views/hr since publication (one-hour minimum).${v.recent_vph != null ? ' Recorded ' + fmt(v.gained) + ' new views over ' + Math.round(v.measured_seconds / 60) + ' min, or ' + compact(v.recent_vph) + '/hr.' : ' Check again in at least five minutes to measure the change.'}</p>`;
}
const topicUrl = () => trendPath();
const searchUrl = (term) => 'youtube?geo=' + enc(geo) + '&q=' + enc(term) + (term ? '&days=' + days : '');
const videoUrl = () => (nicheMode ? 'niche:' + nicheTopics().map(searchUrl).join('|') : searchUrl(focusTerm));
// Merge per-topic searches. A video found by two topics keeps both labels.
async function nicheFeed(force) {
  const topics = nicheTopics();
  const results = await Promise.allSettled(topics.map((t) => readFeed(searchUrl(t), force, 3 * tenMinutes)));
  const found = results.map((r, i) => [topics[i], r]).filter(([, r]) => r.status === 'fulfilled');
  if (!found.length) throw results[0]?.reason || Error('Add a niche topic first.');
  const byId = new Map();
  for (const [topic, { value }] of found)
    for (const v of value.items) {
      const known = byId.get(v.video_id);
      if (known) known.topics.push(topic);
      else byId.set(v.video_id, { ...v, topics: [topic] });
    }
  return {
    items: [...byId.values()].sort((a, b) => (b.vph ?? -1) - (a.vph ?? -1)),
    updated: Math.min(...found.map(([, r]) => r.value.updated)),
    stale: found.some(([, r]) => r.value.stale),
    missing: results.map((r, i) => (r.status === 'rejected' ? topics[i] : '')).filter(Boolean),
    account: null,
  };
}
const wordUrl = (seed) => 'keywords?geo=' + enc(geo) + '&lang=' + enc(lang) + '&q=' + enc(seed);
function liveError(e, source) {
  const yt = source === 'YouTube';
  return empty(
    source + ' unavailable',
    e.message,
    yt
      ? button('go', 'YouTube settings', 'settings', 'secondary', 'settings')
      : button('updateLive', 'Retry', 'refresh-cw'),
    yt ? 'square-play' : 'earth',
  );
}
function tileCount() {
  return innerWidth >= 1650 ? 5 : innerWidth >= 1190 ? 4 : innerWidth >= 800 ? 3 : 2;
}
function renderVideos() {
  const area = $('#videoRail');
  if (!area || !videoFeed) return;
  const count = tileCount();
  if (order === 'recent_vph' && !liveVideos.some((v) => v.recent_vph != null)) order = 'vph';
  const measured = liveVideos.some(v => v.recent_vph != null);
  // Your own uploads are not competition for your niche.
  const pool = nicheMode && ownChannel() ? liveVideos.filter((v) => v.channel_id !== ownChannel()) : liveVideos;
  const pace = VelocityEngine.compare(pool, order === 'recent_vph' ? order : 'vph');
  const rows = (breakoutsOnly ? pace.breakouts : pool).slice()
    .sort((a, b) => (b[order] ?? -1) - (a[order] ?? -1));
  const compare = $('#compareChannels');
  if (compare) compare.disabled = !liveVideos.length;
  videoStart = Math.min(Math.max(0, videoStart), Math.max(0, rows.length - count));
  const showing = rows.slice(videoStart, videoStart + count);
  const sortOptions = { vph: 'Avg. views / hr', views: 'Total views', published_at: 'Newest' };
  if (measured) sortOptions.recent_vph = 'Recent views / hr';
  const nav =
    rows.length > count
      ? `<div class="pager">${ib('railPrev', 'Previous videos', 'chevron-left')}<small>${videoStart + 1}–${videoStart + showing.length} of ${rows.length}</small>${ib('railNext', 'Next videos', 'chevron-right')}</div>`
      : '';
  area.innerHTML = `<div class="split railhead wrap">
    <div class="row"><span class="flame">${icon('flame')}</span><h2>${nicheMode ? 'Trending in my niche' : focusTerm ? 'Videos about ' + esc(focusTerm) : 'Trending videos'}</h2>${freshness(videoFeed)}</div>
    <div class="actions"><button class="breakoutToggle" data-action="toggleBreakouts" aria-pressed="${breakoutsOnly}" title="Show videos moving at least twice as fast as the sample median">${icon('zap')} Breakouts <b>${pace.baseline ? pace.breakouts.length : '–'}</b></button>${searching() ? select('windowDays', 'Published in', { 1: 'Last 24 hours', 7: 'Last 7 days', 30: 'Last 30 days' }, days, 'calendar-days') : ''}${select('videoOrder', 'Order videos', sortOptions, order, 'arrow-down-wide-narrow')}${nav}</div>
    </div>
    ${
      rows.length
        ? `<div class="liveGrid" style="--columns:${count}">${showing
            .map((v) => {
              const id = 'discover:' + liveVideos.indexOf(v);
              const recent = order === 'recent_vph';
              const velocity = recent ? v.recent_vph : v.vph;
              const multiple = pace.multiples.get(v);
              return `<article class="video liveVideo"><button class="thumb" data-action="detail" data-value="${id}" aria-label="View ${esc(v.title)}">${thumbnail(v) ? `<img src="${esc(thumbnail(v))}" alt="">` : icon('circle-play')}
      ${velocity != null ? `<span class="pace" title="${recent ? 'Change between checks' : 'Average views per hour since publication'}">${icon('trending-up')}${compact(velocity)}/hr</span>` : ''}
      ${v.broadcast === 'live' ? '<span class="duration onair">LIVE</span>' : v.duration ? `<span class="duration">${esc(v.duration)}</span>` : ''}</button>
      <div class="split"><h3><button data-action="detail" data-value="${id}" title="${esc(v.title)}">${esc(v.title)}</button></h3>${!['live','upcoming'].includes(v.broadcast)?ib('clipSource','Make Shorts','clapperboard',id):''}${bookmark(v.title)}</div>
      <div class="channelName">${esc(v.channel)}${nicheMode && v.topics ? `<span class="nicheTag">${esc(v.topics.join(' · '))}</span>` : ''}</div>
      <div class="vstats">${multiple >= 2 ? `<button class="outlier" title="Speed compared with this sample’s median" data-action="paceInfo">${icon('zap')}${compact(+multiple.toFixed(1))}×</button>` : ''}${compact(v.views)} views · ${age(v.published_at)}${v.recent_vph != null ? `<span class="green">+${compact(v.gained)} in ${Math.round(v.measured_seconds / 60)}m</span>` : ''}</div></article>`;
            })
            .join('')}</div>`
        : breakoutsOnly
          ? empty(pace.baseline ? 'No breakouts in this sample' : 'More observations needed',
              pace.baseline ? 'No videos reached twice the median speed.' : 'This comparison needs five non-live videos and a positive median speed.',
              button('toggleBreakouts', 'Show all videos', 'square-play'), 'zap')
          : empty(
            'No matching videos',
            'Try a different topic or a wider publication window.',
            button('chooseFocus', 'Popular chart', 'flame'),
          )
    }
    <div class="railcaption"><span>${nicheMode ? 'YouTube search · Up to 25 high-view results per niche topic' + (ownChannel() ? ' · Your uploads hidden' : '') + (videoFeed.missing?.length ? ' · Unavailable: ' + esc(videoFeed.missing.join(', ')) : '') : focusTerm ? 'YouTube search · Up to 25 high-view results' : 'YouTube popular chart · Music, movies and gaming'} · ${geo === 'WORLD' ? 'Default YouTube region' : esc(markets[geo])} · ${pace.baseline ? 'Median ' + compact(pace.baseline) + (order === 'recent_vph' ? ' recent views/hr' : ' avg. views/hr') : 'Breakout comparison pending'}</span>${ib('paceInfo', 'About these numbers', 'info', '', 'info')}</div>`;
  if (nav) {
    $('[data-action=railPrev]').disabled = videoStart === 0;
    $('[data-action=railNext]').disabled = videoStart + count >= rows.length;
  }
}
actions.toggleBreakouts = () => {
  breakoutsOnly = !breakoutsOnly;
  videoStart = 0;
  renderVideos();
};
actions.railPrev = () => {
  videoStart -= tileCount();
  renderVideos();
};
actions.railNext = () => {
  videoStart += tileCount();
  renderVideos();
};
changes.videoOrder = (value) => {
  order = value;
  videoStart = 0;
  renderVideos();
};
changes.windowDays = (value) => {
  days = +value;
  videoStart = 0;
  updateLive();
};
actions.paceInfo = () =>
  dialog(
    'Video performance',
    '<p>A breakout moves at least twice as fast as the median video in this result set. The comparison uses five or more non-live videos with known speeds and a positive median. A 3× label means three times that median.</p><p>Average views per hour divides total views by time since publication, with a minimum of one hour. After two checks at least five minutes apart, you can sort by measured growth where available.</p><p>The app keeps observations in server memory for up to 24 hours. New entries have no earlier reading. Live broadcasts have a LIVE label.</p>',
  );
let previousCount = tileCount();
window.addEventListener('resize', () => {
  if (tileCount() !== previousCount) {
    previousCount = tileCount();
    if (current === 'live' && !videosBusy) renderVideos();
  }
});
function renderLiveTopics() {
  $('#liveTopics').innerHTML =
    `<div class="split liveHead"><div class="row">${icon('trending-up')}<h2>Rising topics</h2>${freshness(topicFeed)}</div>${FeedScroll.controls('topics')}</div>
    <div class="liveRows">${liveTopics.length?'':empty('No matching topics','Try All languages or choose another region.',button('resetRegional','Show all'))}${liveTopics
      .map(
        (t, i) => `<div class="trendrow">
    <span class="number">${i + 1}</span><button class="trendmain" data-action="liveTopic" data-value="${i}">${t.image ? `<img class="photo" src="${esc(t.image)}" alt="">` : icon('trending-up')}
    <span><strong>${esc(t.term)}</strong><small>${esc(marketLabel(t.geo))} · ${age(t.started)}</small></span></button>
    ${trendTraffic(t)}${ib('chooseFocus', 'Explore videos and keywords', 'arrow-up-right', t.term)}${bookmark(t.term)}</div>`,
      )
      .join('')}</div>
    <div class="boxfoot split"><span class="source row"><span class="g">G</span> Google Trends${topicFeed.missing.length ? ' · ' + topicFeed.missing.length + ' unavailable' : ''}</span>${button('go', 'View all trends', 'arrow-right', 'text', 'trends')}</div>`;
  FeedScroll.attach('topics', $('#liveTopics .liveRows'), 'Rising topics', topicUrl());
}
actions.liveTopic = (i) => {
  const t = liveTopics[i];
  dialog(
    t.term,
    `<div class="row"><span class="pill">${volume(t)} searches</span><small>${esc(marketLabel(t.geo))} · ${age(t.started)}</small>${bookmark(t.term)}</div>
    ${t.previous_at ? `<p>Previous estimate · ${fmt(t.previous_volume)}+ searches at ${clock(t.previous_at)}</p>` : ''}
    <div>${t.stories.map((s) => `<a class="story" target="_blank" rel="noopener noreferrer" href="${esc(s.url)}">${esc(s.title)}<small>${esc(s.source)} ↗</small></a>`).join('')}</div>
    <div class="actions">${button('chooseFocus', 'Explore videos & keywords', 'search', 'primary', t.term)}</div>`,
  );
};
function renderLiveWords() {
  const items = liveWords;
  $('#liveWords').innerHTML =
    `<div class="split liveHead"><div class="row">${icon('search')}<h2>Live keywords</h2>${freshness(wordFeed)}</div>${FeedScroll.controls('words')}</div>
   <div class="liveRows keyRows">
    ${
      items.length
        ? items
            .map(
              (t, i) => `<div class="trendrow"><span class="number">${i + 1}</span>
    <button class="trendmain" data-action="keyword" data-value="${esc(t.term)}"><span><strong>${esc(t.term)}</strong><small>${[t.google ? 'Google #' + t.google : '', t.youtube ? 'YouTube #' + t.youtube : ''].filter(Boolean).join(' · ')}</small></span></button>
    <span title="Autocomplete match score out of 100">${score(t.score)}</span>${bookmark(t.term)}</div>`,
            )
            .join('')
        : empty('No suggestions', 'Choose another topic or language.')
    }
    </div><div class="boxfoot split"><span class="source" title="${esc(wordSeed)}">${wordFeed.missing?.length ? esc(wordFeed.missing.join(', ')) + ' unavailable' : 'Autocomplete · ' + esc(wordFeed.input||wordSeed)}</span>
    ${button('keyword', 'All keywords', 'arrow-right', 'text', wordSeed)}</div>`;
  FeedScroll.attach('words', $('#liveWords .liveRows'), 'Live keywords', [geo,lang,wordSeed,regionParams()].join('|'));
}
function renderFocus() {
  if (!$('#quickFocus')) return;
  const presets = ['Technology', 'Gaming', 'Music', 'Sports', 'Finance', 'Nature', 'Travel', 'Food'];
  const topics = [focusTerm, ...presets.filter((t) => t.toLowerCase() !== focusTerm.toLowerCase())].filter(
    Boolean,
  );
  const chips = ['', ...topics].map((t) =>
    button(
      'chooseFocus',
      t || 'Popular',
      !t ? 'flame' : '',
      'chip ' + (!nicheMode && t === focusTerm ? 'active' : ''),
      t,
    ),
  );
  chips.splice(1, 0, button('niches', 'My niche', 'target', 'chip nicheButton' + (nicheMode ? ' active' : '')));
  $('#quickFocus').innerHTML = chips.join('');
  $('#quickFocus').scrollLeft = 0;
}
actions.chooseFocus = (term) => {
  modal.close();
  focusTerm = term.trim().slice(0, 150);
  nicheMode = false;
  videoStart = 0;
  order = 'vph';
  breakoutsOnly = false;
  if (current !== 'live') {
    go('live');
    return;
  }
  $('#global input').value = '';
  renderFocus();
  updateLive();
  scheduleLiveRefresh();
};
changes.liveLang = (val) => {
  lang = localStorage.language = val;
  if (!imported) keyData = null;
  updateLive();
};
function liveFilters() {
  return `<div class="liveFilter"><div class="tabs" id="quickFocus"></div>
    <button id="compareChannels" title="Compare channels" aria-label="Compare channels" disabled class="secondary" data-action="compareChannels">${icon('users')}Compare channels</button></div>`;
}
actions.searchTopic = () => {
  dialog('Explore a topic', `<form class="searchbar" id="focusSearch">
    <input type="search" id="liveInput" aria-label="Discover a topic" maxlength="150" value="${esc(focusTerm)}" placeholder="Enter a topic">
    <button class="primary">${icon('search')} Explore</button></form>`);
  $('#focusSearch').onsubmit = e => {
    e.preventDefault();
    actions.chooseFocus($('#liveInput').value);
  };
  $('#liveInput').select();
};
screens.live = () => {
  page.innerHTML =
    heading('Live discovery', liveTools()) +
    liveFilters() +
    `<section id="videoRail"></section><section id="titleIdeas"></section>${researchControls()}<div class="discoveryPair"><section class="panel livePanel" id="liveTopics"></section><section class="panel livePanel" id="liveWords"></section></div>
  `;
  renderFocus();
  updateLive(!searching());
};
function clearResearch() {
  videoStart = 0;
  liveTopics = [];
  liveWords = [];
  topicFeed = wordFeed = videoFeed = undefined;
}
async function updateLive(force = false) {
  const revision = ++liveRevision;
  const isBoard = current === 'live';
  const pageName = current;
  const valid = () => current === pageName && revision === liveRevision;
  const refreshButton = $('[data-action=updateLive]');
  if (refreshButton) {
    refreshButton.disabled = true;
    $('svg', refreshButton).classList.add('spin');
  }
  if (force) videoStart = 0;
  videosBusy = true;
  const videoChanged = videoFeed?.path !== videoUrl();
  if (isBoard) {
    if (videoChanged) $('#compareChannels').disabled = true;
    $('#titleIdeas').innerHTML = '';
    if (videoChanged || !$('#videoRail').childElementCount)
      $('#videoRail').innerHTML = loading('Reading YouTube…');
    if (!topicFeed || topicFeed.market !== geo || !$('#liveTopics').childElementCount)
      $('#liveTopics').innerHTML = loading('Reading Google Trends…');
    if (!wordFeed || videoChanged || wordFeed.language !== lang || !$('#liveWords').childElementCount)
      $('#liveWords').innerHTML = loading('Checking keyword suggestions…');
  }
  const videos = async () => {
    if (!isBoard) return;
    try {
      const path = videoUrl(),
        data = nicheMode ? await nicheFeed(force) : await readFeed(path, force, focusTerm ? 3 * tenMinutes : tenMinutes);
      if (!valid()) return;
      videoFeed = { ...data, path };
      liveVideos = data.items;
      renderVideos();
    } catch (e) {
      if (valid()) {
        $('#compareChannels').disabled = true;
        videoFeed = null;
        liveVideos = [];
        $('#videoRail').innerHTML = liveError(e, 'YouTube');
      }
    }
  };
  const topics = async () => {
    try {
      const data = await readFeed(topicUrl(), force);
      if (!valid()) return;
      topicFeed = { ...data, market: geo };
      liveTopics = data.items;
      if (isBoard) renderLiveTopics();
    } catch (e) {
      if (!valid()) return;
      topicFeed = null;
      liveTopics = [];
      if (isBoard) $('#liveTopics').innerHTML = liveError(e, 'Google Trends');
    }
  };
  const account = async () => {
    try {
      const data = await readFeed('youtube?mine=1', force);
      if (valid()) myFeed = data;
    } catch (e) {
      if (valid()) myFeed = { error: e.message, items: [] };
    }
  };
  const topicJob = topics();
  const words = async () => {
    if (!isBoard) return;
    if (!searching()) await topicJob;
    if (!valid()) return;
    const seed = seedTerm();
    if (!seed) {
      wordFeed = null;
      liveWords = [];
      wordSeed = '';
      $('#liveWords').innerHTML = '<h2>Live keywords</h2>'+empty('No matching topic', 'Change the filters or search for a topic above.');
      return;
    }
    try {
      const input=searching()&&selectedState()?seed+' '+indiaStates[selectedState()]:seed;
      const language=feedScript==='all'?lang:feedScript;
      const path='keywords?geo='+enc(geo)+'&lang='+enc(language)+'&script='+enc(feedScript)+'&q='+enc(input.slice(0,150));
      const data=await readFeed(path,force);
      if (!valid()) return;
      wordSeed = seed;
      wordFeed = { ...data, language: lang, input, stale:data.stale||(!searching()&&topicFeed?.stale) };
      liveWords = data.items;
      renderLiveWords();
    } catch (e) {
      if (valid()) {
        wordFeed = null;
        liveWords = [];
        $('#liveWords').innerHTML = liveError(e, 'Keywords');
      }
    }
  };
  // A slow channel connection should not hold up public research, or vice versa.
  const publicJob = Promise.all([videos(), topicJob, words()]).then(() => {
    if (valid() && isBoard) {
      videosBusy = false;
      renderTitles();
      renderVideos();
    }
  });
  const accountJob = Promise.all([topicJob, account()]).then(() => {
    if (valid()) {
      if(isBoard && nicheMode && !videosBusy){renderVideos();renderTitles();}
    }
  });
  await Promise.all([publicJob, accountJob]);
  if (!valid()) return;
  videosBusy = false;
  if (refreshButton) {
    refreshButton.disabled = false;
    $('svg', refreshButton).classList.remove('spin');
  }
}

function saveNiche(list) {
  localStorage.niche = JSON.stringify(list.slice(0, 3));
}
actions.niches = () => {
  const saved = nicheTopics();
  const words = RepostRanking.niche(myFeed?.items || []).slice(0, 8);
  const archive = tagCounts().slice(0, 8).map(([t]) => t);
  const full = saved.length >= 3;
  const add = (t) => button('nicheAdd', t, 'circle-plus', 'chip', t);
  const explore = (t) => button('chooseFocus', t, 'search', 'chip', t);
  dialog(
    'My niche',
    `<div class="stack tight"><h3>Niche topics · ${saved.length}/3</h3>
    <p>Trending videos for these topics are searched together and your own uploads are hidden. Each topic uses one YouTube search, about 100 of the 10,000 daily quota units, at most every 30 minutes.</p>
    <div class="flow">${saved.map((t) => button('nicheRemove', t, 'x', 'chip active', t)).join('') || '<small>No topics yet. Add one below.</small>'}</div>
    <form class="searchbar" id="nicheForm"><input id="nicheInput" maxlength="80" placeholder="Add a topic, such as budget phones" aria-label="Add a niche topic" ${full ? 'disabled' : ''}><button class="secondary" ${full ? 'disabled' : ''}>${icon('plus')} Add</button></form>
    <div class="actions"><button type="button" class="primary" data-action="nicheShow" ${saved.length ? '' : 'disabled'}>${icon('flame')}Show trending in my niche</button></div></div>
    ${words.length ? `<div class="stack tight separator"><h3>Topics from ${esc(myFeed?.account?.title || 'your recent uploads')}</h3><div class="flow">${words.map(add).join('')}</div></div>` : '<div class="stack tight separator"><p>Connect YouTube in Settings to get topic ideas from your recent uploads.</p></div>'}
    ${archive.length ? `<div class="stack tight separator"><h3>Frequent tags in your library</h3><div class="flow">${archive.map(add).join('')}</div></div>` : ''}
    <div class="stack tight separator"><h3>Explore one topic</h3><div class="flow">${['Nature', 'Education', 'Food', 'Travel', 'News', 'Science', 'Technology', 'Gaming', 'Music', 'Sports', 'Finance'].map(explore).join('')}</div></div>`,
  );
  $('#nicheForm').onsubmit = (e) => {
    e.preventDefault();
    actions.nicheAdd($('#nicheInput').value);
  };
};
actions.nicheAdd = (value) => {
  const topic = String(value || '').trim().replace(/\s+/g, ' ').slice(0, 80);
  if (!topic) return;
  const list = nicheTopics();
  if (list.some((t) => t.toLowerCase() === topic.toLowerCase())) return toast('Already in your niche.');
  if (list.length >= 3) return toast('Remove a topic first. A niche holds up to 3 topics.');
  saveNiche([...list, topic]);
  actions.niches();
  $('#nicheInput')?.focus();
};
actions.nicheRemove = (topic) => {
  saveNiche(nicheTopics().filter((t) => t !== topic));
  if (nicheMode && !nicheTopics().includes(nicheSeed)) {
    nicheSeed=nicheTopics()[0] || '';
    if(!nicheSeed)nicheMode=false;
  }
  actions.niches();
  if (current === 'live') {
    renderFocus();
    updateLive();
  }
};
actions.nicheShow = () => {
  const list = nicheTopics();
  if (!list.length) return toast('Add a niche topic first.');
  modal.close();
  nicheMode = true;
  focusTerm = '';
  if (!list.includes(nicheSeed)) nicheSeed = list[0];
  videoStart = 0;
  order = 'vph';
  breakoutsOnly = false;
  if (current !== 'live') return go('live');
  $('#global input').value = '';
  renderFocus();
  updateLive();
  scheduleLiveRefresh();
};
actions.nicheSeed = (topic) => {
  if (!nicheTopics().includes(topic)) return;
  nicheSeed = topic;
  updateLive();
};

// Titles are measured against searches for the chosen topic, never the popular chart.
function searchSample() {
  if (!searching() || !videoFeed || videoFeed.stale) return [];
  const own = ownChannel();
  return liveVideos.filter((v) => (!nicheMode || v.topics?.includes(wordSeed)) && (!own || v.channel_id !== own));
}
const titleLanguage = (term) =>
  lang === 'te' || /[ఀ-౿]/.test(term) ? 'te' : lang === 'hi' || /[ऀ-ॿ]/.test(term) ? 'hi' : 'en';
let titleIdeas = null;
function renderTitles() {
  const el = $('#titleIdeas');
  if (!el) return;
  el.innerHTML = '';
  titleIdeas = null;
  const seed = seedTerm();
  if (!searching() || !wordFeed || wordSeed !== seed) return;
  titleIdeas = TitleEngine.suggest({
    topic: seed,
    keywords: wordFeed.stale ? [] : liveWords,
    videos: searchSample(),
    language: titleLanguage(seed),
  });
  const p = titleIdeas.profile;
  if (!titleIdeas.titles.length) return;
  const pct = (x) => Math.round(x * 100) + '%';
  const facts = p.top >= 3
    ? [
        `${p.length.low}–${p.length.high} characters`,
        pct(p.numbers) + ' use a number',
        pct(p.questions) + ' ask a question',
        pct(p.separators) + ' use | or —',
        ...(p.year >= 0.3 ? [pct(p.year) + ' mention the year'] : []),
        ...(p.emoji >= 0.3 ? [pct(p.emoji) + ' use emoji'] : []),
        ...(p.caps >= 0.3 ? [pct(p.caps) + ' use CAPITAL words'] : []),
      ]
    : [];
  const topics = nicheMode ? nicheTopics() : [];
  el.innerHTML = `<div class="panel stack titlePanel">
    <div class="split wrap"><div class="row">${icon('wand-sparkles')}<h2>Title ideas for “${esc(seed)}”</h2></div>
    <div class="actions">${topics.length > 1 ? topics.map((t) => button('nicheSeed', t, '', 'chip' + (t === seed ? ' active' : ''), t)).join('') : ''}${ib('titleInfo', 'How titles are suggested', 'info')}</div></div>
    ${p.top >= 3
      ? `<div class="titleFacts"><small>Fastest ${p.top} of ${p.count} videos</small>${facts.map((f) => `<span class="pill">${esc(f)}</span>`).join('')}</div>
        ${p.words.length ? `<div class="titleFacts"><small>Words they share</small>${p.words.map((w) => `<span class="pill">${esc(w.word)} · ${w.count}</span>`).join('')}</div>` : ''}`
      : '<small>Too few matching videos to read title patterns. These titles use search phrases only.</small>'}
    <ol class="titleList">${titleIdeas.titles
      .map((t, i) => `<li>${score(t.score)}<div class="fill"><strong>${esc(t.title)}</strong><small>${esc(t.reasons.join(' · '))}</small></div>
        <div class="actions">${ib('copy', 'Copy title', 'copy', t.title)}</div></li>`)
      .join('')}</ol>
    ${p.examples.length
      ? `<details><summary>Fastest videos used</summary>${p.examples
          .map((e) => `<a class="story" target="_blank" rel="noopener noreferrer" href="https://www.youtube.com/watch?v=${enc(e.video_id)}">${esc(e.title)}<small>${esc(e.channel)} · ${compact(e.vph)}/hr${e.multiple ? ' · ' + e.multiple.toFixed(1) + '× median' : ''} ↗</small></a>`)
          .join('')}</details>`
      : ''}
  </div>`;
}
actions.titleInfo = () =>
  dialog(
    'How titles are suggested',
    `<p>Each title starts with a phrase people type into Google or YouTube search for this topic. Higher autocomplete positions earn more points.</p>
    <p>The app then reads the fastest half of the matching videos (3–10 titles, by views per hour) and checks their length and whether they use numbers, questions, a | or — split, the year or shared words. Titles that follow those patterns score higher. Some titles keep the shape of a fast video's title with your search phrase in front.</p>
    <p>The score out of 100 shows how well a title matches these patterns. It does not predict views. Rewrite the wording so it describes your own video honestly.</p>`,
  );

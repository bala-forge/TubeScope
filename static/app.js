'use strict';
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const page = $('#page'),
  modal = $('#modal');
const enc = encodeURIComponent;
const esc = (x) =>
  String(x ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const icon = (name) => `<svg class="i" aria-hidden="true"><use href="/static/icons.svg#${name}"/></svg>`;
const button = (act, label, ic = '', cls = 'secondary', value = '') =>
  `<button type="button" class="${cls}" data-action="${act}" data-value="${esc(value)}" ${cls.includes('icon') ? `title="${esc(label)}" aria-label="${esc(label)}"` : ''}>${ic ? icon(ic) : ''}${cls.includes('icon') ? '' : esc(label)}</button>`;
const ib = (act, label, ic, val = '', cls = '') => button(act, label, ic, 'icon ' + cls, val);
const link = (url, label, ic = 'external-link') =>
  `<a class="btn" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${icon(ic)} ${esc(label)}</a>`;
const options = (map, val) =>
  Object.entries(map)
    .map(([k, v]) => `<option value="${esc(k)}" ${String(val) === k ? 'selected' : ''}>${esc(v)}</option>`)
    .join('');
const select = (id, label, map, value, ic = '', cls = '') =>
  `<label class="select ${cls}">${ic ? icon(ic) : ''}<select id="${id}" aria-label="${esc(label)}">${options(map, value)}</select>${icon('chevron-down')}</label>`;
const heading = (name, actions = '', sub = '') =>
  `<div class="split heading"><div><h1>${esc(name)}</h1>${sub ? `<p>${esc(sub)}</p>` : ''}</div><div class="actions">${actions}</div></div>`;
const empty = (title, msg = '', action = '', ic = 'search') =>
  `<div class="empty">${icon(ic)}<h3>${esc(title)}</h3>${msg ? `<p>${esc(msg)}</p>` : ''}${action}</div>`;
const loading = (msg) => `<div class="empty"><div class="spin">${icon('refresh-cw')}</div>${esc(msg)}</div>`;
const fmt = (n) => (n == null ? '—' : Number(n).toLocaleString('en-US'));
const compact = (n) =>
  n == null ? '—' : Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
const dateText = (d, year = false) =>
  d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(year ? { year: 'numeric' } : {}) });
const dateOf = (v) =>
  v.published
    ? new Date(+v.published.slice(0, 4), +v.published.slice(4, 6) - 1, +v.published.slice(6, 8))
    : null;
const clock = (t) =>
  new Date(t * 1000).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
const refresh = ib('refresh', 'Refresh data', 'refresh-cw', '', 'refresh');
const actions = {},
  changes = {},
  screens = {};
let current,
  toastTimer,
  library = [],
  live = [],
  root = '',
  statusData = {},
  auth = {},
  saved = JSON.parse(localStorage.savedIdeas || '[]');
let selectedChannel = '',
  period = 'all',
  metric = 'views',
  libraryReady = false,
  libError = '',
  dataSource = 'archive';
const channels = () =>
  Object.fromEntries([...new Set(library.map((v) => v.channel).filter(Boolean))].map((c) => [c, c]));
const themes = () => document.documentElement.classList.toggle('dark', localStorage.theme !== 'light');
themes();
const nav = {
  live: ['radio', 'Live discovery'],
  recommend: ['lightbulb', 'Recommendations'],
  dashboard: ['layout-dashboard', 'Dashboard'],
  insights: ['chart-no-axes-combined', 'Channel insights'],
  trends: ['trending-up', 'Trend explorer'],
  keywords: ['search', 'Keywords'],
  shorts: ['clapperboard', 'Shorts studio'],
  library: ['square-play', 'Video library'],
  download: ['folder-down', 'Download'],
  upload: ['cloud-upload', 'Upload & schedule'],
  activity: ['activity', 'Activity'],
  settings: ['settings', 'Settings'],
};
function sidebar() {
  const readyClips = library.filter(v=>v.generated_clip && !v.uploaded_id).length;
  const row = (k) =>
    `<a href="#${k}" class="${current === k ? 'selected' : ''}" title="${nav[k][1]}" ${current === k ? 'aria-current="page"' : ''}>${icon(nav[k][0])}<span>${nav[k][1]}</span>${k === 'shorts' && readyClips ? `<span class="count" title="Ready for review">${readyClips}</span>` : ''}</a>`;
  $('aside').innerHTML =
    row('live') +
    row('recommend') +
    row('dashboard') +
    row('insights') +
    (nav.roi?row('roi'):'') +
    '<div class="group">Research</div>' +
    ['trends', 'keywords'].map(row).join('') +
    '<div class="group">Manage</div>' +
    ['shorts', 'library', 'download', 'upload'].map(row).join('') +
    '<div class="spacer"></div><hr>' +
    row('activity') +
    row('settings') +
    `<button data-action="theme" title="Switch theme">${icon(localStorage.theme !== 'light' ? 'sun' : 'moon')}<span>${localStorage.theme !== 'light' ? 'Light' : 'Dark'} mode</span></button>`;
  if(typeof updateRoiBadge==='function')updateRoiBadge();
  if(typeof updateMonitorBadge==='function')updateMonitorBadge();
}
function toast(message) {
  const el = $('#toast');
  el.hidden = false;
  el.textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 3700);
}
function dialog(title, html) {
  modal.innerHTML = `<div class="split"><h2>${esc(title)}</h2>${ib('close', 'Close', 'x')}</div><div class="stack" id="details">${html}</div>`;
  if (!modal.open) modal.showModal();
}
function fail(e) {
  if (modal.open) {
    let el = $('.error', modal);
    if (!el) {
      el = document.createElement('p');
      el.className = 'error red';
      modal.append(el);
    }
    el.textContent = e.message;
  } else toast(e.message);
}
async function api(path, body) {
  const opts = body
    ? {
        method: 'POST',
        ...(body instanceof FormData
          ? { body }
          : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      }
    : {};
  let r;
  try {
    r = await fetch('/api/' + path, opts);
  } catch {
    // The browser page outlives the local server; say how to bring it back.
    throw Error('TubeScope is not running. Start it with ./TubeScope.sh, then select Retry or reload this page.');
  }
  const result = await r.json().catch(() => ({ error: 'The server could not handle this request.' }));
  if (!r.ok || result.error) throw Object.assign(Error(result.error || 'Request failed.'), {retryAfter:result.retry_after});
  return result;
}
function go(name) {
  modal.close();
  if (location.hash === '#' + name) render();
  else location.hash = name;
}
function render() {
  modal.close();
  chartObserver.disconnect();
  document.body.classList.remove('open');
  const previousScreen=current;
  current = location.hash.slice(1);
  if(current==='shorts' && previousScreen!=='shorts') {
    sourceFeed.updated=0;
    sourceFeed.loading=false;
    sourceFeed.error='';
    sourceFeed.version++;
    sourceFeed.market=geo;
  }
  if (!Object.hasOwn(screens, current)) current = 'live';
  if (current === 'activity') setDock(false);
  page.dataset.screen = current;
  document.title = nav[current][1] + ' • TubeScope';
  $('#global input').placeholder = current === 'live' ? 'Search videos, topics and keywords' : 'Search keywords or topics';
  sidebar();
  screens[current]();
  scheduleLiveRefresh();
  window.scrollTo(0, 0);
}
document.addEventListener('click', async (e) => {
  if (e.target === modal) {
    const b = modal.getBoundingClientRect();
    if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) modal.close();
  }
  if (e.target.closest('aside a')) {
    document.body.classList.remove('open');
    if (e.target.closest('aside a').hash === '#trends' && trendMode === 'mine') trendMode = 'google';
  }
  const el = e.target.closest('[data-action]');
  if (!el) return;
  try {
    await actions[el.dataset.action](el.dataset.value, el);
  } catch (err) {
    fail(err);
  }
});
document.addEventListener('change', async (e) => {
  const fn = changes[e.target.id];
  if (typeof fn === 'function')
    try {
      await fn(e.target.value, e.target);
    } catch (err) {
      fail(err);
    }
});
window.addEventListener('hashchange', render);
actions.go = (name) => {
  if (name === 'trends') {
    trendMode = 'google';
    trendFilter = '';
    watchOnly = false;
    trendSort = 'volume';
  }
  if (name === 'library' && current === 'dashboard') {
    libTab = 'all';
    libSearch = selectedChannel;
    libraryOrder = 'views';
  }
  go(name);
};
actions.close = () => modal.close();
// Nothing is removed until the person confirms in this dialog.
function confirmDelete(title, html, label, onConfirm) {
  dialog(title, `${html}<div class="actions confirmBar">${button('close', 'Cancel', '', 'secondary')}<button type="button" class="danger" id="confirmDelete">${icon('trash-2')}${esc(label)}</button></div>`);
  $('#confirmDelete').onclick = async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      await onConfirm();
      if (modal.open && $('#confirmDelete')) modal.close();
    } catch (err) {
      btn.disabled = false;
      fail(err);
    }
  };
}
const nameList = (names) =>
  `<ul class="deleteList">${names.slice(0, 5).map((n) => `<li>${esc(n)}</li>`).join('')}${names.length > 5 ? `<li class="muted">and ${names.length - 5} more</li>` : ''}</ul>`;
const trashNote = '<p>This permanently deletes the selected local media folders, including video, thumbnail, subtitles, metadata and upload receipts. This cannot be undone. YouTube uploads stay online.</p>';
async function trashFolders(folders) {
  const result = await api('delete_media', {folders,permanent:true});
  await loadLibrary();
  toast(`Permanently deleted ${result.deleted.length}` + (result.failed.length ? ` · ${result.failed.length} failed · See Activity` : ''));
  if (['library', 'shorts', 'dashboard', 'insights'].includes(current)) screens[current]();
}
actions.trashVideo = (id) => {
  const v = getVideo(id);
  if (!v?.folder) return;
  confirmDelete(v.generated_clip ? 'Delete this clip?' : 'Permanently delete this video?', nameList([v.title]) + trashNote, 'Delete permanently',
    () => trashFolders([v.folder]));
};
actions.menu = () => document.body.classList.toggle(innerWidth <= 1100 ? 'open' : 'collapsed');
actions.theme = () => {
  localStorage.theme = localStorage.theme !== 'light' ? 'light' : 'dark';
  themes();
  sidebar();
};
actions.activity = () => go('activity');
const choice = (act, val, name, ic, hint) =>
  `<button class="choice" data-action="${act}" data-value="${esc(val)}">${icon(ic)}<span>${esc(name)}<small>${esc(hint)}</small></span>${icon('chevron-right')}</button>`;
actions.create = () =>
  dialog(
    'Create',
    choice('go','shorts','Make Shorts','clapperboard','Turn selected footage into vertical clips') +
      choice('go', 'upload', 'Upload a video', 'cloud-upload', 'Publish now or schedule for later') +
      choice('go', 'library', 'Batch upload', 'list-video', 'Queue videos from your local library'),
  );
actions.account = () =>
  dialog(
    'Creator workspace',
    choice(
      'go',
      'settings',
      'Settings',
      'settings',
      auth.has_token ? 'YouTube login saved' : auth.has_api_key ? 'YouTube API key saved' : 'Configure YouTube access',
    ) + choice('go', 'activity', 'Activity', 'activity', statusData.status_text || 'Ready'),
  );
actions.search = () => {
  if (innerWidth <= 690) {
    if (current === 'live') return actions.searchTopic();
    go('keywords');
    setTimeout(() => $('#query')?.focus(), 50);
  } else $('#global input').focus();
};
$('#global').onsubmit = (e) => {
  e.preventDefault();
  const el = $('#global input');
  if (el.value.trim()) {
    if (current === 'live') actions.chooseFocus(el.value.trim());
    else actions.keyword(el.value.trim());
  }
  el.value = '';
  el.blur();
};
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !modal.open) {
    document.body.classList.remove('open');
    setDock(false);
  }
  if (e.key === '/' && !modal.open && !e.target.matches('input,textarea,select')) {
    e.preventDefault();
    actions.search();
  }
});
async function loadLibrary(dir) {
  try {
    const items = await api('library', dir ? { dir } : undefined);
    library = items;
    const ready = new Set(items.filter(v=>v.generated_clip && !v.uploaded_id).map(v=>v.folder));
    for (const folder of clipSelection) if (!ready.has(folder)) clipSelection.delete(folder);
    sidebar();
    if (current==='shorts')showSources();
    if(current==='roi')drawRoi();
    libError = '';
    if (dir) root = dir;
    if (!Object.hasOwn(channels(), selectedChannel)) selectedChannel = '';
    if (dir) selectedLib.clear();
    else {
      const byFolder=new Map(items.map(v=>[v.folder,v]));
      selectedLib=new Set([...selectedLib].map(v=>byFolder.get(v.folder)).filter(Boolean));
    }
  } catch (e) {
    libError = e.message;
    if (dir) toast(libError);
  }
  libraryReady = true;
  if(current==='download')updateTransfers();
  if (current === 'shorts') renderClips();
}
function videoPool() {
  let rows =
    dataSource === 'live' ? live : library.filter((v) => !selectedChannel || v.channel === selectedChannel);
  if (period !== 'all') {
    const min = new Date();
    min.setHours(0, 0, 0, 0);
    min.setDate(min.getDate() - Number(period) + 1);
    rows = rows.filter((v) => dateOf(v) >= min);
  }
  return rows;
}
function median(rows) {
  return VelocityEngine.median(rows.map(v => v.views));
}
const durationText = (s) =>
  /^\d+$/.test(s) ? Math.floor(+s / 60) + ':' + String(+s % 60).padStart(2, '0') : s;
const mediaKind = v => (v.media_type === 'short' || v.generated_short) ? 'short' : 'video';
const mediaFormats = {short:'Short · 9:16', video:'Video · 16:9'};
const thumbnail = (v) =>
  v.thumbnail_file
    ? '/api/thumb?path=' + enc(v.thumbnail_file)
    : v.thumbnail?.startsWith('https://')
      ? v.thumbnail
      : '';
const pools = { lib: () => library, live: () => live, yt: () => youtubeItems, dl: () => downloads };
function cards(rows, type = 'lib', check = false, baseline = null) {
  return rows
    .map((v) => {
      const id = type + ':' + pools[type]().indexOf(v),
        src = thumbnail(v),
        ratio = baseline ? v.views / baseline : 0;
      const selected = type === 'dl' ? selectedDl : selectedLib;
      return `<article class="video" data-format="${mediaKind(v)}"><button class="thumb" aria-label="${type==='keywordVideo'?'Watch':'Details for'} ${esc(v.title)}" data-action="${type==='keywordVideo'?'watch':'detail'}" data-value="${id}">${src ? `<img loading="lazy" src="${esc(src)}" alt="">` : icon('circle-play')}${v.broadcast==='live'?'<span class="duration onair">LIVE</span>':v.duration ? `<span class="duration">${esc(durationText(v.duration))}</span>` : ''}${ratio >= 2 && !check ? `<span class="multiple" title="Views compared with the median video in this selection">${icon('trending-up')}${ratio.toFixed(1)}×</span>` : ''}</button>
    ${check ? `<label class="check"><input aria-label="Select ${esc(v.title)}" type="checkbox" data-select="${id}" ${selected.has(v) ? 'checked' : ''}></label>` : ''}
    <div class="split"><h3><button data-action="detail" data-value="${id}">${esc(v.title)}</button></h3>${ib('detail', 'Video options', 'ellipsis-vertical', id)}</div>
    <div class="vstats">${[v.uploaded_id?'Uploaded':'',v.views != null ? compact(v.views) + ' views' : '', v.vph != null ? compact(v.vph) + ' views/hr' : dateOf(v) ? dateText(dateOf(v)) : '', v.channel || v.media_type].filter(Boolean).map(esc).join(' <span>·</span> ')}</div></article>`;
    })
    .join('');
}
function getVideo(id) {
  const [type, n] = id.split(':');
  return pools[type]()[n];
}
actions.detail = (id) => {
  const v = getVideo(id),
    src = thumbnail(v),
    vid = v.video_id || v.id;
  dialog(
    'Video details',
    `${src ? `<img class="hero" data-format="${mediaKind(v)}" src="${esc(src)}" alt="">` : ''}<h3>${esc(v.title)}</h3>
  <p>${v.media_type ? mediaFormats[mediaKind(v)]+' · ' : ''}${esc(v.channel)} ${dateOf(v) ? ' · ' + dateText(dateOf(v), true) : ''}</p>
  ${v.vph != null ? paceDetails(v) : ''}
  ${v.folder?`<details><summary>Video folder and details</summary><small style="overflow-wrap:anywhere">${esc(v.folder)}</small>${ib('copy','Copy folder path','copy',v.folder)}
    <p>${esc(v.description)}</p><small>${esc((v.archive_files||[]).join(' · '))}</small></details>`:''}
  ${v.views != null ? `<div class="row">${icon('eye')} ${fmt(v.views)} views ${icon('thumbs-up')} ${fmt(v.likes)} likes</div>` : ''}
  ${v.snapshot ? `<small>Archived ${clock(v.snapshot)}. Counts reflect the backup.</small>` : ''}
  ${
    v.tags
      ? `<div class="flow">${v.tags
          .split(',')
          .slice(0, 10)
          .map((t) => button('keyword', t.trim(), '', 'tag', t.trim()))
          .join('')}</div>`
      : ''
  }
  <div class="actions">${v.generated_clip ? button('editClip','Preview & edit','pencil-line','secondary',v.folder) : (v.folder || vid) && !['live','upcoming'].includes(v.broadcast) ? button('clipSource','Make Shorts','clapperboard','primary',id):''}${v.video_id ? button('watch','Watch','circle-play','secondary',id):''}${v.uploaded_id ? link('https://youtu.be/'+enc(v.uploaded_id),'Uploaded video') : v.folder ? button('prepare', 'Edit & upload', 'cloud-upload', 'primary', id) : ''}${vid ? link('https://www.youtube.com/watch?v=' + enc(vid), 'YouTube') : ''}${v.folder ? button('trashVideo', 'Delete permanently', 'trash-2', 'secondary dangerText', id) : ''}</div>`,
  );
};
function home() {
  const sourceOptions = { '': 'All channels', ...channels(), __live: 'My YouTube channel' };
  page.innerHTML =
    heading(
      'Dashboard',
      select(
        'channel',
        'Channel',
        sourceOptions,
        dataSource === 'live' ? '__live' : selectedChannel,
        'users',
      ) + refresh,
    ) +
    `<div class="homegrid"><section class="panel performance"><div class="split boxhead"><div class="row"><h2>Video performance</h2>${ib('explain', 'About this chart', 'info', '', 'info')}</div>${select('period', 'Publication period', { all: 'All time', 7: 'Last 7 days', 28: 'Last 28 days', 90: 'Last 90 days' }, period, 'calendar-days', 'plain')}</div><div id="metrics" class="metrics"></div><div class="chart"></div><div class="note"></div></section>
   <section class="panel trending"><div class="split boxhead"><div class="row"><span class="flame">${icon('flame')}</span><h2>Trending now</h2></div>${geoPicker('plain')}</div><div class="trendlist" id="hot"></div><div class="split boxfoot"><div class="row source"><span class="g">G</span> Google Trends</div>${button('go', 'View all trends', 'arrow-right', 'text', 'trends')}</div></section></div><section id="top"></section>`;
  drawPerformance();
  loadTrends();
}
screens.dashboard = home;
changes.channel = async (val) => {
  if (val === '__live') {
    try {
      await fetchMine();
      dataSource = 'live';
    } catch (e) {
      if ($('#channel')) $('#channel').value = selectedChannel;
      throw e;
    }
  } else {
    dataSource = 'archive';
    selectedChannel = val;
  }
  if (current === 'dashboard') drawPerformance();
};
async function fetchMine() {
  const el = $('#channel');
  if (el) el.disabled = true;
  try {
    live = (await api('youtube?mine=1')).items;
  } finally {
    if (el) el.disabled = false;
  }
}
changes.period = (val) => {
  period = val;
  drawPerformance();
};
actions.metric = (key) => {
  metric = key;
  drawPerformance();
};
actions.explain = () =>
  dialog(
    'Video performance',
    `<p>${dataSource === 'live' ? 'YouTube Data API totals for up to 30 recent uploads.' : 'Archive totals come from .info.json files saved with your videos. They may belong to different channels.'}</p><p>Each point groups lifetime totals by publication date. It does not show views earned on that day. Missing counts are excluded.</p><p>The green multiplier compares views with the median for videos in this selection. It appears from 2× up.</p>`,
  );
actions.refresh = async (_, el) => {
  el.disabled = true;
  $('svg', el)?.classList.add('spin');
  try {
    if (current === 'trends') await loadTrends(true);
    else {
      const start = current;
      await Promise.all([
        start === 'dashboard' ? loadTrends(true) : null,
        start === 'dashboard' && dataSource === 'live' ? fetchMine() : loadLibrary(),
      ]);
      if (current !== start) return;
      if (current === 'dashboard') {
        $('#channel').innerHTML = options(
          { '': 'All channels', ...channels(), __live: 'My YouTube channel' },
          dataSource === 'live' ? '__live' : selectedChannel,
        );
        drawPerformance();
      } else if (current === 'library') screens.library();
    }
  } finally {
    el.disabled = false;
    $('svg', el)?.classList.remove('spin');
  }
};
function drawPerformance() {
  const rows = videoPool(),
    has = rows.some((v) => v.views != null),
    dated = rows.filter(dateOf);
  const metrics = {
    views: ['Views', 'eye'],
    likes: ['Likes', 'thumbs-up'],
    videos: ['Videos', 'square-play'],
  };
  const total = (items, key) =>
    key === 'videos'
      ? items.length
      : items.some((v) => v[key] != null)
        ? items.reduce((n, v) => n + (v[key] || 0), 0)
        : null;
  $('#metrics').innerHTML = Object.entries(metrics)
    .map(
      ([key, [label, ic]]) =>
        `<button class="metric ${metric === key ? 'active' : ''}" data-action="metric" data-value="${key}"><small>${icon(ic)}${label}</small><b>${total(rows, key) > 999999 ? compact(total(rows, key)) : fmt(total(rows, key))}</b></button>`,
    )
    .join('');
  const chart = $('.chart');
  chartObserver.disconnect();
  if (!libraryReady) chart.innerHTML = loading('Reading library…');
  else if (!dated.length || total(dated, metric) == null)
    chart.innerHTML = empty(
      libError || 'No performance data',
      rows.length
        ? 'Back up videos with JSON metadata to see their stats.'
        : 'Try another period, connect YouTube or add videos.',
      button('go', 'Open library', 'folder-open', 'secondary', 'library'),
      'chart-line',
    );
  else {
    const groups = new Map();
    for (const v of dated) {
      const t = +dateOf(v);
      if (!groups.has(t)) groups.set(t, []);
      groups.get(t).push(v);
    }
    const xs = [...groups.keys()].sort((a, b) => a - b),
      first = new Date(xs[0]),
      last = new Date(xs.at(-1));
    const step = Math.max(1, Math.ceil((last - first) / 86400000 / 30)),
      points = [];
    for (let d = new Date(first); d <= last; d.setDate(d.getDate() + step)) {
      const end = new Date(d);
      end.setDate(end.getDate() + step);
      const list = xs.filter((x) => x >= +d && x < +end).flatMap((x) => groups.get(x));
      points.push([
        dateText(d),
        total(list, metric) || 0,
        step === 1 ? dateText(d, true) : dateText(d, true) + ' – ' + dateText(new Date(end - 1), true),
      ]);
    }
    chart.points = points;
    chartObserver.observe(chart);
  }
  $('.note').innerHTML =
    icon('calendar-days') +
    `${metrics[metric][0]} by publish date · ${dataSource === 'live' ? 'YouTube · latest 30 uploads' : 'Library snapshot'}`;
  const top = [...rows].sort((a, b) => (b.views ?? -1) - (a.views ?? -1)).slice(0, 4);
  $('#top').innerHTML = rows.length
    ? `<div class="split sectionhead"><h2>${has ? 'Top performing videos' : 'Recent videos'}</h2>${button(dataSource === 'live' ? 'showLive' : 'go', 'View all', 'arrow-right', 'text', 'library')}</div><div class="videos topvideos">${cards(top, dataSource === 'live' ? 'live' : 'lib', false, median(rows))}</div>`
    : '';
}
const chartObserver = new ResizeObserver((entries) =>
  entries.forEach(({ target }) => {
    if (target.isConnected && target.points) plot(target);
  }),
);
function plot(el) {
  const data = el.points,
    w = el.clientWidth,
    h = el.clientHeight,
    base = h - 30,
    left = 44,
    right = w - 22;
  const high = Math.max(1, ...data.map((p) => p[1])),
    unit = 10 ** Math.floor(Math.log10(high));
  const max = ([1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((n) => n * unit >= high) || 10) * unit;
  const ticks = max <= 5 ? Math.round(max) : max % 4 === 0 && max % 3 !== 0 ? 4 : 5;
  const coords = data.map((p, i) => [
    data.length === 1 ? (left + right) / 2 : left + ((right - left) * i) / (data.length - 1),
    base - ((base - 9) * p[1]) / max,
  ]);
  let path = 'M' + coords[0],
    grid = '';
  for (let i = 1; i < coords.length; i++) {
    const [x, y] = coords[i],
      [a, b] = coords[i - 1],
      c = (x - a) * 0.38;
    path += ` C${a + c},${b} ${x - c},${y} ${x},${y}`;
  }
  for (let i = 0; i <= ticks; i++) {
    const y = base - ((base - 9) * i) / ticks;
    grid += `<text x="${left - 11}" y="${y + 4}" text-anchor="end" fill="currentColor">${compact((i * max) / ticks)}</text><path d="M${left} ${y}H${right}" stroke="var(--line)" stroke-dasharray="${i ? '4 4' : '0'}"/>`;
  }
  const skip = Math.max(1, Math.ceil(data.length / Math.max(2, Math.floor((w - 35) / 58))));
  const markers = coords
    .map(
      ([x, y], i) =>
        `<circle cx="${x}" cy="${y}" r="3.7" stroke="var(--red)" stroke-width="2" fill="var(--card)"/>${i % skip === 0 ? `<text x="${x}" y="${h - 6}" fill="currentColor" text-anchor="middle">${data[i][0]}</text>` : ''}`,
    )
    .join('');
  el.innerHTML = `<svg class="plot" role="img" aria-label="${esc(data.map(([d, v]) => d + ' ' + v + ' ' + metric).join(', '))}"><defs><linearGradient id="shadeRed" x2="0" y2="1"><stop stop-color="#ff2249" stop-opacity=".21"/><stop offset="1" stop-color="#ff2249" stop-opacity=".015"/></linearGradient></defs>${grid}<path d="${path} L${coords.at(-1)[0]} ${base} L${coords[0][0]} ${base} Z" fill="url(#shadeRed)"/><path d="${path}" fill="none" stroke="var(--red)" stroke-width="2.8" stroke-linecap="round"/>${markers}</svg><div class="chartTip" hidden></div>`;
  const tip = $('.chartTip', el);
  el.onpointermove = (e) => {
    const x = e.clientX - el.getBoundingClientRect().left,
      i = Math.max(
        0,
        Math.min(data.length - 1, Math.round(((x - left) / (right - left)) * (data.length - 1))),
      );
    tip.textContent = data[i][2] + ' · ' + fmt(data[i][1]) + ' ' + metric;
    tip.hidden = false;
    tip.style.left = Math.max(77, Math.min(w - 75, coords[i][0])) + 'px';
    tip.style.top = coords[i][1] - 8 + 'px';
  };
  el.onpointerleave = () => (tip.hidden = true);
}
document.addEventListener('DOMContentLoaded', async () => {
  $$('[data-icon]').forEach((el) => (el.innerHTML = icon(el.dataset.icon)));
  render();
  poll();
  setInterval(poll, 2500);
  await loadLibrary();
  if (current === 'dashboard') {
    if (dataSource === 'archive') {
      const el = $('#channel');
      el.innerHTML = options(
        { '': 'All channels', ...channels(), __live: 'My YouTube channel' },
        selectedChannel,
      );
      drawPerformance();
    }
  } else if (current === 'library' || (current === 'insights' && insightView === 'archive')) screens[current]();
  else if (current === 'upload') updateVideoOptions();
});

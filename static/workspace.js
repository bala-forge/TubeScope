'use strict';

// Presentation only. The engines never call the network or change a channel.
actions.compareChannels = () => {
  const channels = ChannelEngine.compare(liveVideos);
  dialog('Compare channels', `<div id="channelComparison" class="stack">
    <p>${channels.length} channels across ${liveVideos.length} ${nicheMode ? 'niche search results' : focusTerm ? 'search results for “' + esc(focusTerm) + '”' : 'popular videos'}. Medians use only this sample. Select a channel to inspect its most viewed result.</p>
    ${table(['Channel', 'Videos', 'Median views', 'Median views/hr', ''],
      channels.map(c => {
        const id = 'discover:' + liveVideos.indexOf(c.top);
        const src = thumbnail(c.top);
        const image = src ? `<img class="channelThumb" src="${esc(src)}" alt="" loading="lazy">` : '';
        return [
          `<button class="channelLink" data-action="detail" data-value="${id}">${image}<span>${esc(c.name)}</span></button>`,
          c.count, compact(c.typical), `<b>${compact(c.pace)}</b>`, ib('detail', 'View top video', 'chevron-right', id),
        ];
      }))}
    <div class="split wrap"><small>Views per hour are averaged since publication.</small>
      ${button('exportChannels', 'Export CSV', 'download')}</div></div>`);
};
actions.exportChannels = () => csvDownload('channel-comparison',
  ['Channel', 'Sample size', 'Median views', 'Median average views/hr', 'Top video', 'Video ID'],
  ChannelEngine.compare(liveVideos).map(c => [c.name, c.count, c.typical, c.pace, c.top.title, c.top.video_id]));

function trendTraffic(t) {
  const previous = t.previous_volume;
  const changed = Number.isFinite(previous) && previous !== t.volume;
  const hint = changed ? 'Previously ' + fmt(previous) + '+ at ' + clock(t.previous_at) : 'Approximate searches';
  const arrow = changed ? icon(t.volume > previous ? 'arrow-up' : 'arrow-down') : '';
  return `<span class="traffic" title="${esc(hint)}">${volume(t)}${arrow}</span>`;
}

function visibleTrends() {
  return trends.items.filter(t => t.term.toLowerCase().includes(trendFilter.toLowerCase()))
    .filter(t => !watchOnly || KeywordEngine.matches(t.term, saved))
    .sort((a, b) => b[trendSort] - a[trendSort]);
}
let watchOnly = false;
actions.watchOnly = () => {
  watchOnly = !watchOnly;
  showTrends();
};

actions.engines = () => {
  const tools = [
    ['trends', 'trending-up', 'Trends', 'Search traffic and time since a topic started. Arrows compare two readings of the same trend.'],
    ['live', 'zap', 'Breakouts', 'Average or recent views per hour compared with the sample median.'],
    ['live', 'users', 'Channel comparison', 'Median views and speed for each channel in the current video sample.'],
    ['keywords', 'search', 'Keywords', 'Public suggestion positions, phrase matching and search intent rules.'],
    ['keywords', 'chart-spline', 'Search demand', 'Five periods for relative interest, imported counts and matching YouTube videos.'],
    ['insights', 'chart-no-axes-combined', 'Channel growth', 'Compare watch time, traffic and subscribers per 1,000 views with your own video medians.'],
    ['shorts', 'clapperboard', 'Shorts studio', 'Motion, scene changes and pauses guide cuts. Track a moving subject automatically or pick a starting point in a local video.'],
  ];
  dialog('How the tools work', `<p>TubeScope runs these rules locally. Live data comes from Google and YouTube. No AI model or paid inference service is used.</p>
    <div class="stack tight">${tools.map(([screen, ic, title, hint]) => choice('go', screen, title, ic, hint)).join('')}</div>`);
};

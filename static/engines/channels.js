'use strict';

const ChannelEngine = (() => {
  const { median } = typeof module === 'undefined' ? VelocityEngine : require('./velocity.js');

  function compare(videos) {
    const groups = new Map();
    for (const video of videos) {
      const id = video.channel_id || video.channel;
      if (!id) continue;
      if (!groups.has(id)) groups.set(id, { name: video.channel || id, items: [] });
      groups.get(id).items.push(video);
    }
    return [...groups.values()].map(({ name, items }) => ({
      name, count: items.length,
      typical: median(items.map(v => v.views)),
      pace: median(items.map(v => v.vph)),
      top: items.slice().sort((a, b) => (b.views ?? -1) - (a.views ?? -1))[0],
    })).sort((a, b) => (b.pace ?? -1) - (a.pace ?? -1) || b.count - a.count);
  }

  function recurringTags(rows, sortBy) {
    const tags = new Map();
    for (const v of rows) {
      if (!Number.isFinite(v.views)) continue;
      const terms = new Set((v.tags || '').split(',').map(t => t.trim().toLowerCase())
        .filter(t => t.length >= 2 && t.length <= 150));
      for (const term of terms) {
        if (!tags.has(term)) tags.set(term, []);
        tags.get(term).push(v);
      }
    }
    return [...tags.entries()].filter(([, videos]) => videos.length > 1)
      .map(([term, videos]) => ({
        term, videos, support: videos.length,
        typical: median(videos.map(v => v.views)), peak: Math.max(...videos.map(v => v.views)),
      })).sort((a, b) => b[sortBy] - a[sortBy] || b.support - a.support || b.typical - a.typical);
  }
  return { compare, recurringTags };
})();
if (typeof module !== 'undefined') module.exports = ChannelEngine;

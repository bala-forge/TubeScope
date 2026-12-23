'use strict';

// This module uses only the records passed to it. It never initiates an upload.
const RepostRanking = (() => {
  const { normalize, angles } = typeof module === 'undefined' ? KeywordEngine : require('./engines/keywords.js');
  const { median: middle } = typeof module === 'undefined' ? VelocityEngine : require('./engines/velocity.js');
  const ignored = new Set(
    'new video videos trend trends shorts short reel love viral viralvideo trending trendingshorts trendingvideo subscribe youtube today latest news live official this that and the for with how yours try'.split(
      ' ',
    ),
  );
  const words = (s) =>
    new Set(
      normalize(s)
        .split(' ')
        .filter((w) => w.length >= 3 && !ignored.has(w) && !/^\d+$/.test(w)),
    );
  const text = (v) => [v.title, v.tags].filter(Boolean).join(' ');
  function niche(videos) {
    const frequency = new Map();
    for (const v of videos) {
      for (const w of words(text(v))) frequency.set(w, (frequency.get(w) || 0) + 1);
    }
    return [...frequency.keys()].sort((a, b) => frequency.get(b) - frequency.get(a)).slice(0, 20);
  }
  function matchingTrend(terms, topics) {
    return topics.find((t) => {
      const set = words(t.term);
      if (!set.size) return false;
      const overlap = [...set].filter((w) => terms.has(w));
      return set.size === 1
        ? overlap.length === 1 && overlap[0].length >= 4
        : overlap.length >= 2 && overlap.length / set.size >= 0.5;
    });
  }
  function topicLabel(v, trend, overlap) {
    if (trend) return trend.term;
    const parts = (v.title || '')
      .split(/[|#·:]|https?:/)
      .map((s) => s.trim())
      .filter((s) => words(s).size > 0);
    const main = parts.find((s) => s.length >= 8 && s.length <= 40 && !/[\d₹$!?]/.test(s));
    if (main) return main;
    if (overlap.length) return overlap.slice(0, 3).join(' ');
    return (
      v.tags
        ?.split(',')
        .find((t) => words(t).size >= 2)
        ?.trim() ||
      parts[0] ||
      v.title ||
      'Video'
    ).slice(0, 65);
  }
  function rank(archive, feed, topics = [], report = null, now = Date.now()) {
    const mine = feed?.items || [];
    const ownedId = feed?.account?.id;
    const profile = niche(mine);
    const recentTitles = new Set(mine.map((v) => normalize(v.title)).filter(Boolean));
    const connectedTitles = new Set();
    const seenIds = new Set(),
      seenTitles = new Set(),
      rows = [];
    const originalById = new Map(mine.map((v) => [v.video_id, v]));
    for (const clip of archive) {
      const current = originalById.get(clip.video_id);
      const video = current ? { ...clip, ...current } : clip;
      rows.push({
        video,
        source: clip,
        owned: !!current || !!(ownedId && clip.channel_id === ownedId),
        current: !!current,
      });
      if (current) originalById.delete(clip.video_id);
    }
    for (const v of originalById.values()) rows.push({ video: v, source: v, owned: true, current: true });
    const byChannel = new Map();
    for (const row of rows) {
      const v = row.video,
        key = v.channel_id || v.channel;
      const title = normalize(v.title);
      const duplicate = (v.video_id && seenIds.has(v.video_id)) || (title && seenTitles.has(title));
      if (v.video_id) seenIds.add(v.video_id);
      if (title) seenTitles.add(title);
      const posted = v.published_at
        ? v.published_at * 1000
        : v.published
          ? Date.UTC(+v.published.slice(0, 4), +v.published.slice(4, 6) - 1, +v.published.slice(6, 8))
          : null;
      if (!row.current && title && recentTitles.has(title)) row.hold = 'Title matches a recent upload';
      else if (row.current && title && connectedTitles.has(title))
        row.hold = 'Repeated title on the connected channel';
      else if (duplicate && !row.current) row.hold = 'Repeated title or video ID';
      else if (row.owned && posted && now - posted < 7 * 86400000)
        row.hold = 'Published less than a week ago';
      if (row.current && title) connectedTitles.add(title);
      if (duplicate && !row.current) continue;
      if (!byChannel.has(key)) byChannel.set(key, []);
      if (v.views != null) byChannel.get(key).push(v.views);
    }
    const medians = new Map([...byChannel.entries()].map(([k, values]) => [k, middle(values)]));
    for (const row of rows) {
      const v = row.video,
        key = v.channel_id || v.channel;
      const terms = words(text(v)),
        overlap = profile.filter((w) => terms.has(w));
      const trend = matchingTrend(terms, topics);
      const baseline = medians.get(key),
        sample = byChannel.get(key)?.length || 0;
      const multiple = baseline > 0 && v.views != null && sample >= 3 ? v.views / baseline : null;
      const sub = report?.videos?.[v.video_id];
      const perThousand = sub?.views > 0 ? (sub.subscribers * 1000) / sub.views : null;
      const timed =
        /\b(?:today|daily|news|price|rate|this week|yesterday|update|202\d)\b|ధర|వార్త|ఈరోజు|బంగారం/i.test(
          text(v),
        );
      const topic = topicLabel(v, trend, overlap);
      // Account for small samples before weighting extreme ratios and like rates.
      const confidence = (v.views || 0) / ((v.views || 0) + 100);
      const reach = Math.min(25, Math.log10(1 + (v.views || 0)) * 5);
      const relative = multiple === null ? 0 : Math.min(30, 10 * Math.log2(1 + multiple)) * confidence;
      const reactions = Math.min(10, (1000 * (v.likes || 0)) / ((v.views || 0) + 100));
      const fit = Math.min(15, 5 * overlap.length);
      const factors = [
        { label: 'Recorded views', value: reach, max: 25 },
        { label: 'Views vs. channel median', value: relative, max: 30 },
        { label: 'Like rate', value: reactions, max: 10 },
        { label: 'Shared channel terms', value: fit, max: 15 },
        { label: 'Current trend match', value: trend ? 15 : 0, max: 15 },
        { label: 'Connected channel', value: row.owned ? 5 : 0, max: 5 },
      ];
      const priority = factors.reduce((total, factor) => total + factor.value, 0);
      Object.assign(row, {
        baseline,
        sample,
        multiple,
        overlap,
        trend,
        timed,
        topic,
        sub,
        perThousand,
        priority,
        factors,
      });
    }
    return rows.sort((a, b) => Number(!!a.hold) - Number(!!b.hold) || b.priority - a.priority);
  }
  function select(rows, source = 'all', goal = 'views') {
    const selected = rows.filter(row => {
      if (source === 'mine') return row.owned;
      if (source === 'archive') return !!row.video.folder;
      if (source.startsWith('ch:')) return row.video.channel === source.slice(3);
      return true;
    });
    const withheld = selected.filter(row => row.hold);
    let picks = selected.filter(row => !row.hold);
    if (goal === 'subs') {
      picks = picks.filter(row => row.perThousand != null)
        .sort((a, b) => b.perThousand - a.perThousand || b.sub.views - a.sub.views);
    } else if (goal === 'fit') {
      picks = picks.filter(row => row.owned || row.overlap.length || row.trend)
        .sort((a, b) => b.overlap.length - a.overlap.length || b.priority - a.priority);
    }
    return { picks, withheld };
  }
  return { rank, select, niche, normalize, angles };
})();
if (typeof module !== 'undefined') module.exports = RepostRanking;

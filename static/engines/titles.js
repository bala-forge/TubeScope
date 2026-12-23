'use strict';

// Suggest titles from what people type into search and from how the fastest
// videos on the same topic are titled. Rule-based: patterns, not predictions.
const TitleEngine = (() => {
  const K = typeof module === 'undefined' ? KeywordEngine : require('./keywords.js');
  const V = typeof module === 'undefined' ? VelocityEngine : require('./velocity.js');
  const STOP = new Set(`a an the and or but of to in on for with at by from into about as is are was were be been
    it its this that these those you your yours i me my we our us they them their he she his her what how why when
    who which where vs not no yes do does did can will just so if than then too very all any more most new video
    full official part episode ep shorts short watch vlog ki ka ke ko hai hain se me mein aur ye yah wo
    ఈ ఆ మరియు లో కి కు ని తో`.split(/\s+/));
  const SEPARATORS = /\s+(\||—|–|-|:)\s+|:\s+/;
  const LATIN = /^[\p{Script=Latin}\p{N}\s'’&.,!?:()-]+$/u;
  const SMALL = new Set('a an the and or of to in on for with at by vs'.split(' '));
  const median = V.median;

  function share(list, test) {
    return list.length ? list.filter(test).length / list.length : 0;
  }
  const chars = (s) => Array.from(String(s || '')).length;
  const tokens = (s) => K.normalize(s).split(' ').filter(Boolean);

  // The fastest half of the sample (3–10 videos) shows what is working now.
  function analyze(videos = [], topic = '') {
    const sample = videos.filter((v) => v && v.title && Number.isFinite(v.vph) && v.vph >= 0
      && v.broadcast !== 'live' && v.broadcast !== 'upcoming');
    const typical = median(sample.map((v) => v.vph)) || 0;
    const top = sample.slice().sort((a, b) => b.vph - a.vph)
      .slice(0, Math.min(10, Math.max(3, Math.ceil(sample.length / 2))));
    const lengths = top.map((v) => chars(v.title)).sort((a, b) => a - b);
    const quart = (q) => lengths[Math.min(lengths.length - 1, Math.floor(q * (lengths.length - 1)))];
    // "mountain" says nothing new for the topic "mountains".
    const stem = (w) => w.replace(/(es|s)$/, '');
    const topicWords = new Set(tokens(topic).map(stem));
    const counts = new Map();
    for (const v of top) {
      for (const w of new Set(tokens(v.title))) {
        if (w.length < 3 || STOP.has(w) || topicWords.has(stem(w)) || /^\d+$/.test(w)) continue;
        const row = counts.get(w) || { word: w, count: 0, weight: 0 };
        row.count++;
        row.weight += typical ? v.vph / typical : 1;
        counts.set(w, row);
      }
    }
    const numbers = new Map();
    for (const v of top)
      for (const n of v.title.match(/\b\d{1,2}\b/g) || [])
        if (+n >= 3 && +n <= 15) numbers.set(+n, (numbers.get(+n) || 0) + 1);
    return {
      count: sample.length,
      top: top.length,
      baseline: typical,
      length: lengths.length ? { median: median(lengths), low: quart(0.25), high: quart(0.75) } : null,
      numbers: share(top, (v) => /\d/.test(v.title.replace(/\b20\d\d\b/g, ''))),
      questions: share(top, (v) => /[?？]/.test(v.title)),
      separators: share(top, (v) => SEPARATORS.test(v.title)),
      year: share(top, (v) => /\b20\d\d\b/.test(v.title)),
      emoji: share(top, (v) => /\p{Extended_Pictographic}/u.test(v.title)),
      caps: share(top, (v) => /\b[A-Z]{3,}\b/.test(v.title.replace(/\b(HD|4K|USA|UK|AI|IPL|PDF|DIY)\b/g, ''))),
      number: [...numbers].sort((a, b) => b[1] - a[1])[0]?.[0] || 5,
      words: [...counts.values()].filter((w) => w.count >= 2)
        .sort((a, b) => b.count - a.count || b.weight - a.weight).slice(0, 8),
      examples: top.slice(0, 3).map((v) => ({
        title: v.title, channel: v.channel, video_id: v.video_id, vph: v.vph,
        multiple: typical ? v.vph / typical : null,
      })),
      sample: top,
    };
  }

  // Title case, keeping casing creators already use, such as "iPhone" or "IPL".
  function display(phrase, titles = []) {
    const clean = String(phrase || '').trim().replace(/\s+/g, ' ');
    if (!LATIN.test(clean)) return clean;
    const seen = new Map();
    for (const t of titles)
      for (const raw of new Set(t.split(/\s+/))) {
        const w = raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
        const mixed = /[a-z]/.test(w) && /[A-Z]/.test(w.slice(1));
        const acronym = /^[A-Z]{2,4}$/.test(w);
        if (!mixed && !acronym) continue;
        const row = seen.get(w.toLowerCase()) || { form: w, count: 0, mixed };
        row.count++;
        seen.set(w.toLowerCase(), row);
      }
    return clean.split(' ').map((w, i) => {
      const known = seen.get(w.toLowerCase());
      if (known && (known.mixed || known.count >= 2)) return known.form;
      if (i && SMALL.has(w.toLowerCase())) return w.toLowerCase();
      return w[0].toUpperCase() + w.slice(1);
    }).join(' ');
  }

  function templates(language, intent, k, profile, yearText) {
    const n = profile.number;
    if (language === 'te')
      return [
        [`${k} గురించి తెలుసుకోవాల్సిన ${n} విషయాలు`, 'number'],
        [`${k} ఎందుకు ట్రెండ్ అవుతోంది?`, 'question'],
        [`${k} | పూర్తి వివరాలు${yearText}`, 'separator'],
        [`${k} సులభంగా అర్థం చేసుకోండి`, ''],
      ];
    if (language === 'hi')
      return [
        [`${k} के बारे में ${n} बातें जो आपको जाननी चाहिए`, 'number'],
        [`${k} क्यों ट्रेंड कर रहा है?`, 'question'],
        [`${k} | पूरी जानकारी${yearText}`, 'separator'],
        [`${k} आसान भाषा में समझें`, ''],
      ];
    const ranked = /^(best|top|how|what|why|which|is|are|can|should)\b/i.test(k);
    const byIntent = {
      'How-to': [[`${k} — Step by Step${yearText}`, 'separator'], [`${k} (Easy Method That Works)`, ''],
        [`${n} Mistakes to Avoid: ${k}`, 'number']],
      Compare: [[`${k}: Which One Should You Pick?`, 'question'], [`${k} — ${n} Real Differences`, 'number']],
      Question: [[`${k}? The Real Answer`, 'question'], [`${k} — Explained Simply${yearText}`, 'separator']],
      Update: [[`${k} — What Just Changed${yearText}`, 'separator'], [`${k}: Full Update${yearText}`, 'separator']],
    }[intent] || [];
    return [
      ...byIntent,
      [`${k} Explained${yearText}`, ''],
      ...(ranked ? [] : [[`${n} Things About ${k} Nobody Tells You`, 'number'], [`Is ${k} Worth It?`, 'question']]),
      [`${k} | Everything You Need to Know${yearText}`, 'separator'],
    ];
  }

  // Keep the shape of a fast title and swap in the searched phrase.
  function structures(profile, k, topicWords) {
    const out = [],
      own = new Set(tokens(k));
    for (const ex of profile.examples) {
      const clean = ex.title.replace(/#\S+/g, '').trim();
      const match = SEPARATORS.exec(clean);
      if (!match) continue;
      const sep = match[1] || ':';
      const tail = clean.slice(match.index + match[0].length).trim();
      const words = tokens(tail);
      if (!tail || chars(tail) > 40 || words.length > 6 || /https?:|@/.test(tail)) continue;
      // A tail about the original video's own subject would not fit a new one.
      // and a tail repeating the searched phrase would read twice.
      if (words.some((w) => topicWords.has(w) || own.has(w))) continue;
      out.push([`${k}${sep === ':' ? ':' : ' ' + sep} ${tail}`, 'structure', ex]);
    }
    return out;
  }

  function suggest({ topic = '', keywords = [], videos = [], language = 'en', year = new Date().getFullYear() } = {}) {
    const profile = analyze(videos, topic);
    const titles = profile.sample.map((v) => v.title);
    const topicKey = K.normalize(topic);
    const phrases = keywords.filter((k) => k && K.normalize(k.term))
      .slice().sort((a, b) => (b.score || 0) - (a.score || 0)).slice(0, 4);
    if (topicKey && !phrases.some((p) => K.normalize(p.term) === topicKey))
      phrases.push({ term: topic, score: 0, typed: true });
    const searchKeys = keywords.map((k) => K.normalize(k.term)).filter(Boolean);
    const yearText = profile.year >= 0.3 || phrases.some((p) => /\b20\d\d\b/.test(p.term)) ? ` (${year})` : '';
    const range = profile.length && profile.top >= 3 ? profile.length : { low: 40, high: 70, median: 55 };
    const seen = new Set(),
      shapes = new Set(),
      results = [];
    for (const phrase of phrases.slice(0, 3)) {
      const k = display(phrase.term, titles);
      const phraseYear = /\b20\d\d\b/.test(phrase.term) ? '' : yearText;
      const intent = K.intent(phrase.term);
      const candidates = [...templates(language, intent, k, profile, phraseYear),
        ...structures(profile, k, new Set(tokens(topic)))];
      for (const [raw, feature, example] of candidates) {
        const title = raw.replace(/\s+/g, ' ').trim();
        const key = K.normalize(title);
        if (!key || seen.has(key) || chars(title) > 100) continue;
        // Borrow each fast video's shape once, so suggestions stay varied.
        if (example && shapes.has(example.title)) continue;
        seen.add(key);
        if (example) shapes.add(example.title);
        const reasons = [];
        let points = 0;
        if (!phrase.typed) {
          const rank = [phrase.google && 'Google #' + phrase.google, phrase.youtube && 'YouTube #' + phrase.youtube]
            .filter(Boolean).join(', ');
          points += 20 + Math.round(15 * Math.min(100, phrase.score || 0) / 100);
          reasons.push(`Uses the search phrase “${phrase.term}”${rank ? ' (' + rank + ')' : ''}`);
          if (K.normalize(title).startsWith(K.normalize(phrase.term)) || title.startsWith(k)) {
            points += 10;
            reasons.push('Search phrase comes first');
          }
        } else reasons.push('Uses your topic');
        const extra = searchKeys.filter((s) => s !== K.normalize(phrase.term) && (' ' + key + ' ').includes(' ' + s + ' '));
        if (extra.length) points += Math.min(10, 5 * extra.length);
        const length = chars(title);
        if (length >= range.low - 5 && length <= range.high + 5) {
          points += 20;
          reasons.push(profile.top >= 3 ? `${length} characters, like the fastest videos (${range.low}–${range.high})` : `${length} characters`);
        } else if (length <= 70) points += 8;
        if (feature === 'number' && profile.numbers >= 0.3) {
          points += Math.round(15 * profile.numbers);
          reasons.push(`${Math.round(profile.numbers * 100)}% of fast titles use a number`);
        }
        if (feature === 'question' && profile.questions >= 0.2) {
          points += Math.round(15 * profile.questions);
          reasons.push(`${Math.round(profile.questions * 100)}% of fast titles ask a question`);
        }
        if (feature === 'separator' && profile.separators >= 0.3) {
          points += Math.round(10 * profile.separators);
          reasons.push(`${Math.round(profile.separators * 100)}% of fast titles use a | or — split`);
        }
        if (feature === 'structure') {
          points += 15;
          reasons.push(`Same shape as a fast video${example.multiple ? ` (${example.multiple.toFixed(1)}× median speed)` : ''}`);
        }
        const hooks = profile.words.filter((w) => (' ' + key + ' ').includes(' ' + w.word + ' '));
        if (hooks.length) {
          points += Math.min(10, 5 * hooks.length);
          reasons.push('Shares words with fast titles: ' + hooks.map((w) => w.word).join(', '));
        }
        if (yearText && /\(20\d\d\)/.test(title)) reasons.push('Most fast titles mention the year');
        results.push({ title, score: Math.min(100, points), reasons, phrase: phrase.term, example: example || null });
      }
    }
    results.sort((a, b) => b.score - a.score);
    const { sample, ...summary } = profile;
    return { titles: results.slice(0, 8), profile: summary };
  }
  return { analyze, suggest, display };
})();
if (typeof module !== 'undefined') module.exports = TitleEngine;

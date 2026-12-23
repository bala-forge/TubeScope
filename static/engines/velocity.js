'use strict';

// Compare like with like. A missing observation never counts as zero.
const VelocityEngine = (() => {
  function median(values) {
    const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
    const n = sorted.length;
    return n ? (sorted[Math.floor(n / 2)] + sorted[Math.floor((n - 1) / 2)]) / 2 : null;
  }
  function compare(videos, metric = 'vph') {
    const sample = videos.filter(v => v.broadcast !== 'live' && v.broadcast !== 'upcoming'
      && Number.isFinite(v[metric]) && v[metric] >= 0);
    const typical = median(sample.map(v => v[metric]));
    const baseline = sample.length >= 5 && typical > 0 ? typical : null;
    const multiples = new Map();
    if (baseline) for (const v of sample) multiples.set(v, v[metric] / baseline);
    return {
      baseline, multiples, count: sample.length,
      breakouts: sample.filter(v => multiples.get(v) >= 2),
    };
  }
  return { median, compare };
})();
if (typeof module !== 'undefined') module.exports = VelocityEngine;

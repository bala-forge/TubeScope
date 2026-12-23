'use strict';

const KeywordEngine = (() => {
  const normalize = value => String(value || '').normalize('NFKC').toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();

  function intent(term) {
    const value = normalize(term);
    if (/\b(vs|versus|compare|comparison|difference)\b|పోలిక|తేడా|तुलना/.test(value)) return 'Compare';
    if (/\b(how|tutorial|guide|tips|recipe|steps)\b|ఎలా|విధానం|कैसे/.test(value)) return 'How-to';
    if (/\b(today|now|live|latest|update|news)\b|నేడు|ఈరోజు|ఈ రోజు|आज/.test(value)) return 'Update';
    if (/\b(what|where|which|why|when|who|can|does|is)\b|ఏమిటి|ఎందుకు|ఎప్పుడు|ఎంత|क्या|क्यों/.test(value))
      return 'Question';
    return 'General';
  }

  function angles(seed, keywords, videos) {
    const titles = videos.map(v => new Set(normalize(v.title).split(' ')));
    return keywords.filter(k => normalize(k.term) && normalize(k.term) !== normalize(seed))
      .map(k => {
        const parts = normalize(k.term).split(' ');
        const matches = titles.filter(title => parts.every(w => title.has(w))).length;
        return { ...k, matches, weight: k.score + Math.min(matches * 6, 24) };
      }).sort((a, b) => b.weight - a.weight);
  }

  // Only match complete bookmarked phrases, including in multilingual titles.
  function matches(term, saved) {
    const haystack = ' ' + normalize(term) + ' ';
    return saved.some(item => {
      const key = normalize(item.term);
      return !!key && haystack.includes(' ' + key + ' ');
    });
  }
  return { normalize, intent, angles, matches };
})();
if (typeof module !== 'undefined') module.exports = KeywordEngine;

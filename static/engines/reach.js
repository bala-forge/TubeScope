'use strict';

// Use only observed title matches, and require independent channels for a pick.
function topicEvidence(term, videos, suggestions, ownId, normalize, median) {
  const rows = videos.filter(v => !['upcoming','live'].includes(v.broadcast) &&
    (!ownId || v.channel_id !== ownId) && Number.isFinite(v.vph) && v.vph >= 0);
  const channels = items => new Set(items.map(v => v.channel_id || v.channel).filter(Boolean)).size;
  const baseline = median(rows.map(v => v.vph));
  const summary = {size:rows.length, channels:channels(rows), baseline, pick:null};
  if(rows.length < 5 || summary.channels < 3 || !baseline)return summary;
  const terms = [term,...suggestions.filter(s=>s.youtube).map(s=>s.term)];
  const titles = rows.map(v => new Set(normalize(v.title).split(' ')));
  for(const phrase of terms){
    const tokens = normalize(phrase).split(' ').filter(Boolean);
    if(!tokens.length)continue;
    const matching = rows.filter((_,i)=>tokens.every(t=>titles[i].has(t)));
    const fast = matching.filter(v=>v.vph>=2*baseline);
    const support = channels(fast);
    if(support<2)continue;
    const rate = median(matching.map(v=>v.vph));
    if(!summary.pick || rate>summary.pick.rate)
      summary.pick = {phrase, rate, support, count:matching.length};
  }
  return summary;
}
if(typeof module!=='undefined')module.exports=topicEvidence;

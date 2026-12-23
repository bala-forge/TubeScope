'use strict';

const GrowthEngine = (() => {
  const {median} = typeof module === 'undefined' ? VelocityEngine : require('./velocity.js');
  const rate = v => v.views > 0 && v.subscribersGained != null ? v.subscribersGained * 1000 / v.views : null;
  function findings(videos) {
    const rows = videos.filter(v => v.views > 0);
    const typical = median(rows.map(v => v.views));
    const watched = median(rows.map(v => v.averageViewPercentage));
    const subscriberRate = median(rows.map(rate));
    return videos.map(v => {
      const perK = rate(v);
      const multiple = typical && rows.length >= 3 ? v.views / typical : null;
      const slow = watched != null && v.averageViewPercentage != null && v.averageViewPercentage < watched;
      let advice;
      if (v.views == null || v.views < 100) advice = 'Small sample. Gather more views before changing the title or opening.';
      else if (rows.length < 3) advice = 'Check traffic sources and search terms. Compare at least three videos for a channel baseline.';
      else if (slow && v.averageViewPercentage < watched * 0.8)
        advice = 'Average percentage viewed is below the sample median. Show the result earlier and shorten the introduction.';
      else if (perK != null && perK < subscriberRate && multiple >= 1)
        advice = 'Views are at or above the median, but subscriber conversion is lower. Point viewers to a specific follow-up and explain why to subscribe.';
      else if (perK != null && perK > subscriberRate && multiple < 1)
        advice = 'Subscriber conversion is above the median. Test a clearer title and thumbnail to reach more viewers.';
      else if (multiple >= 2) advice = 'At least twice the median views. Plan a related video and link the two with an end screen.';
      else if (multiple < 1) advice = 'Below the median views. Compare this title with your strongest videos and check the search terms viewers use.';
      else advice = 'Compare the strongest traffic source with similar uploads before choosing your next topic.';
      return {...v, perK, multiple, advice};
    });
  }
  return {findings,rate};
})();
if (typeof module !== 'undefined') module.exports = GrowthEngine;

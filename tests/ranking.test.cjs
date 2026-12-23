const test = require('node:test');
const assert = require('node:assert/strict');
const { rank, angles } = require('../static/ranking.js');

const now = Date.UTC(2026, 11, 18);
const local = [
  { video_id: 'a', channel: 'News', channel_id: 'other', title: 'Gold price today', views: 1000, likes: 50 },
  { video_id: 'b', channel: 'News', channel_id: 'other', title: 'Silver forecast', views: 50 },
  { video_id: 'c', channel: 'News', channel_id: 'other', title: 'New rate', views: 25 },
  { video_id: 'd', channel: 'Mine', channel_id: 'other2', title: '#Mountains #river #NATURE', views: 100 },
];
const feed = {
  account: { id: 'mine', title: 'Mine' },
  items: [
    {
      video_id: 'upload',
      title: 'mountains river nature',
      channel_id: 'mine',
      published_at: now / 1000 - 86400,
      views: 27,
    },
  ],
};
test('flags a repeated title across different channels without assuming ownership', () => {
  const results = rank(local, feed, [], null, now);
  const other = results.find((r) => r.video.video_id === 'd');
  assert.equal(other.owned, false);
  assert.match(other.hold, /Title matches/);
  assert.match(results.find((r) => r.current).hold, /less than a week/);
  assert.equal(results.filter((r) => !r.hold).length, 3);
});
test('calculates medians per source, uses topic overlap and handles sensitive dates', () => {
  const [best] = rank(local, feed, [{ term: 'Gold price' }, { term: 'Silver market news' }], null, now);
  assert.equal(best.video.video_id, 'a');
  assert.equal(best.baseline, 50);
  assert.equal(best.multiple, 20);
  assert.equal(best.trend.term, 'Gold price');
  assert.equal(best.timed, true);
  assert.equal(best.perThousand, null);
});
test('rates use report views and exclude unrelated IDs', () => {
  const results = rank(local, feed, [], { videos: { a: { subscribers: 10, views: 200 } } }, now);
  assert.equal(results.find((r) => r.video.video_id === 'a').perThousand, 50);
  assert.equal(results.filter((r) => r.perThousand != null).length, 1);
});
test('matching video IDs join the archived file with newer channel stats only once', () => {
  const own = [{ video_id: 'upload', folder: '/video', views: 10 }];
  const merged = rank(own, feed, [], null, now);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].video.views, 27);
  assert.equal(merged[0].video.folder, '/video');
  assert.equal(merged[0].owned, true);
  assert.equal(merged[0].multiple, null);
});
test('topic angles use complete words and ignore the original query', () => {
  const ideas = angles(
    'Gold',
    [
      { term: 'gold', score: 100 },
      { term: 'gold rate', score: 60 },
      { term: 'gold price', score: 57 },
    ],
    [{ title: 'Gold price in India' }, { title: 'Gold rates' }],
  );
  assert.equal(ideas.length, 2);
  assert.equal(ideas[0].term, 'gold price');
  assert.equal(ideas[1].matches, 0);
});
test('unicode matching preserves Telugu vowel marks', () => {
  const results = angles(
    'బంగారం',
    [{ term: 'బంగారం ధర', score: 100 }],
    [{ title: 'నేడు బంగారం ధర!' }, { title: 'బంగారం ధరలు' }],
  );
  assert.equal(results[0].matches, 1);
});

test('reach breakdown reconciles to 100 available points and cannot award an unverified channel bonus', () => {
  const rows = rank(local, feed, [], null, now);
  const ref = rows.find(r => r.video.video_id === 'a');
  assert.equal(ref.factors.reduce((n,f) => n + f.max,0),100);
  assert.equal(ref.factors.reduce((n,f) => n + f.value,0),ref.priority);
  assert.equal(ref.factors.find(f=>f.label === 'Connected channel').value,0);
});
test('source and goal filters keep held videos out of recommendations', () => {
  const { select } = require('../static/ranking.js');
  const rows = rank(local,feed,[],{videos:{ a:{subscribers:5,views:1000}, b:{subscribers:3,views:100}, d:{subscribers:25,views:100}}},now);
  assert.deepEqual(select(rows,'mine').picks,[]);
  assert.equal(select(rows,'mine').withheld.length,1);
  assert.deepEqual(select(rows,'all','subs').picks.map(r => r.video.video_id),['b','a']);
  assert.equal(select(rows,'ch:News').picks.length,3);
  assert.deepEqual(select(rows,'all','fit').picks,[]);
});

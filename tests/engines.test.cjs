const { test } = require('node:test');
const assert = require('node:assert/strict');
const velocity = require('../static/engines/velocity.js');
const channels = require('../static/engines/channels.js');
const keywords = require('../static/engines/keywords.js');

test('a breakout needs five comparable observations and a positive median', () => {
  const rows = [1, 2, 4, 5, 8].map(vph => ({ vph }));
  assert.equal(velocity.compare(rows.slice(1)).baseline, null);
  assert.equal(velocity.compare([0, 0, 0, 8, 55].map(vph => ({ vph }))).baseline, null);
  const result = velocity.compare([...rows, {vph: 4200, broadcast: 'live'}, {vph: null},
    {vph: 400, broadcast: 'upcoming'}]);
  assert.equal(result.count, 5);
  assert.equal(result.baseline, 4);
  assert.deepEqual(result.breakouts, [rows[4]]);
  assert.equal(result.multiples.get(rows[4]), 2);
});
test('recent pace never fills missing readings with a lifetime average', () => {
  const videos = [1, 2, 3, 4, 5, null].map(recent_vph => ({ vph: 8000, recent_vph }));
  assert.equal(velocity.compare(videos,'recent_vph').baseline, 3);
  assert.deepEqual(velocity.compare(videos,'recent_vph').breakouts, []);
});
test('channel medians use IDs and measured values, with separate samples for namesakes', () => {
  const rows = [
    {channel:'One',channel_id:'a',views:300,vph:7},
    {channel:'One',channel_id:'b',views:2000,vph:10},
    {channel:'One',channel_id:'a',views:100,vph:3},
    {channel:'One',channel_id:'a',views:null,vph:null},
  ];
  const result = channels.compare(rows);
  assert.equal(result.length,2);
  assert.equal(result[1].count,3);
  assert.equal(result[1].typical,200);
  assert.equal(result[1].pace,5);
  assert.equal(result[1].top,rows[0]);
});
test('tag performance counts each tag once per video and ignores missing views', () => {
  const rows = [{tags:'Sun, sun, sky',views:20},{tags:'SUN, sky',views:50},{tags:'sun',views:null}];
  assert.deepEqual(channels.recurringTags(rows, 'support').map(g=>[g.term, g.support, g.typical]),
    [['sun',2,35],['sky',2,35]]);
});
test('intent and saved phrases use explicit patterns and preserve Unicode', () => {
  assert.equal(keywords.intent('How to edit videos'), 'How-to');
  assert.equal(keywords.intent('బంగారం ధర ఈ రోజు'), 'Update');
  assert.equal(keywords.intent('చిత్రం ఎలా తీయాలి'), 'How-to');
  assert.equal(keywords.intent('Film vs. digital'), 'Compare');
  assert.equal(keywords.intent('Who won?'), 'Question');
  assert.equal(keywords.intent('Albums'), 'General');
  assert.equal(keywords.matches('Today’s GOLD–PRICE', [{term:'gold price'}]), true);
  assert.equal(keywords.matches('Gold prices', [{term:'gold price'}]), false);
  assert.equal(keywords.matches('ఈరోజు బంగారం ధర', [{term:'బంగారం ధర'}]), true);
  assert.equal(keywords.matches('anything', [{term:'#'}]), false);
});
const growth = require('../static/engines/growth.js');
test('subscriber conversion separates missing counts and small samples from zero', () => {
  assert.equal(growth.rate({views:100}), null);
  assert.equal(growth.rate({views:0,subscribersGained:2}), null);
  assert.equal(growth.rate({views:100,subscribersGained:0}), 0);
  assert.equal(growth.rate({views:2000,subscribersGained:42}), 21);
  assert.match(growth.findings([{views:25}])[0].advice,/Small sample/);
});
test('channel advice distinguishes low watch percentage and low subscriber conversion', () => {
  const rows = growth.findings([
    {views:400,averageViewPercentage:67,subscribersGained:20},
    {views:350,averageViewPercentage:20,subscribersGained:10},
    {views:900,averageViewPercentage:70,subscribersGained:1}
  ]);
  assert.match(rows[1].advice,/shorten/);
  assert.match(rows[2].advice,/follow-up/);
  assert.equal(rows[2].multiple,2.25);
});

const titles = require('../static/engines/titles.js');
const viral = [
  { title: 'Budget Phone 2026 | Best Camera Under 15000?', vph: 9000, channel: 'A', video_id: 'aaaaaaaaaaa' },
  { title: 'Top 5 Budget Phones 2026 - Best Camera Phone', vph: 7000, channel: 'B', video_id: 'bbbbbbbbbbb' },
  { title: 'Best budget phone 2026: Shocking Results', vph: 4000, channel: 'C', video_id: 'ccccccccccc' },
  { title: 'Which budget phone should you buy in 2026?', vph: 900, channel: 'D', video_id: 'ddddddddddd' },
  { title: 'Budget phone review', vph: 300, channel: 'E', video_id: 'eeeeeeeeeee' },
  { title: 'Live now', vph: 99999, broadcast: 'live', channel: 'F', video_id: 'fffffffffff' },
];
const searches = [
  { term: 'best budget phone 2026', score: 97, google: 1, youtube: 2 },
  { term: 'budget phone under 15000', score: 60, google: 3 },
];
test('title patterns come from the fastest non-live videos', () => {
  const p = titles.analyze(viral, 'budget phone');
  assert.equal(p.count, 5);
  assert.equal(p.top, 3);
  assert.deepEqual(p.examples.map(e => e.channel), ['A', 'B', 'C']);
  assert.equal(p.separators, 1);
  assert.equal(p.year, 1);
  assert.ok(p.words.some(w => w.word === 'best' && w.count === 3));
  assert.ok(!p.words.some(w => w.word === 'budget' || w.word === 'phone'));
});
test('suggested titles lead with real searches and explain their score', () => {
  const { titles: list } = titles.suggest({ topic: 'budget phone', keywords: searches, videos: viral, year: 2026 });
  assert.ok(list.length >= 5 && list.length <= 8);
  assert.ok(list.every(t => t.title.length <= 100 && t.score >= 0 && t.score <= 100 && t.reasons.length));
  assert.ok(list[0].title.startsWith('Best Budget Phone 2026'));
  assert.ok(list.every((t, i) => !i || list[i - 1].score >= t.score));
  assert.equal(new Set(list.map(t => t.title.toLowerCase())).size, list.length);
  // A phrase that already holds the year is not given a second one.
  assert.ok(!list.some(t => /2026.*2026/.test(t.title)));
  // Each fast video's shape is borrowed once at most.
  const borrowed = list.filter(t => t.example).map(t => t.example.title);
  assert.equal(new Set(borrowed).size, borrowed.length);
});
test('titles work without videos and keep native scripts and known casing', () => {
  const te = titles.suggest({ topic: 'వర్షం', keywords: [{ term: 'వర్షం వార్తలు', score: 80, google: 1 }], language: 'te' });
  assert.ok(te.titles.length && te.titles.every(t => t.title.includes('వర్షం')));
  assert.equal(te.profile.top, 0);
  assert.equal(titles.display('iphone 17 pro vs ipl', ['New iPhone 17 Pro', 'IPL live', 'IPL final']), 'iPhone 17 Pro vs IPL');
  assert.equal(titles.display('how to cook rice'), 'How to Cook Rice');
});
test('singular and plural forms of the topic are not counted as shared words', () => {
  const rows = ['Mountain sunrise', 'Mountain trek at sunrise', 'Snowy peaks'].map((title, i) => ({ title, vph: 10 - i }));
  const words = titles.analyze(rows, 'mountains').words.map(w => w.word);
  assert.ok(!words.includes('mountain'));
  assert.ok(words.includes('sunrise'));
});

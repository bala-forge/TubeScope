const test=require('node:test'),assert=require('node:assert/strict');
const {rank}=require('../static/engines/topics.js');
test('channel evidence, cross-script themes and topic deduplication',()=>{
  const rows=rank([{term:'sport',score:90},{term:'gold price',score:60},{term:'Gold price',score:59},{term:'దిగుమతి',score:55}],[{title:'Gold trading Telugu'}]);
  assert.deepEqual(rows.map(r=>r.fit),[3,2,0]);
  assert.equal(rows[1].ref.title,'Gold trading Telugu');
});
test('ignores generic words, live videos and unsupported topics',()=>{
  const rows=rank([{term:'Telugu news',score:60},{term:'cricket',score:55}],[{title:'Telugu facts'},{title:'cricket',broadcast:'live'}]);
  assert.ok(rows.every(r=>!r.fit));
  assert.equal(rank([{term:'stock'}],[],['finance'])[0].ref.niche,true);
});
test('ranks by measured pace, separates verified Shorts and omits live and own uploads',()=>{
 const {topicVideos}=require('../static/engines/topics.js');
 const base={duration:'1:02',title:'test',vph:10};
 const result=topicVideos([base,{...base,video_id:'a',media_type:'short'},
  {...base,video_id:'b',title:'#shorts',recent_vph:35},
  {...base,video_id:'c',channel_id:'mine'},{...base,video_id:'d',broadcast:'live'},
  {...base,video_id:'e',duration:'3:01',title:'#shorts'}],'mine');
 assert.deepEqual(result.short.map(v=>v.video_id),['b','a']);
 assert.equal(result.short[0].estimated,true);
 assert.equal(result.short[1].estimated,false);
 assert.equal(result.video[0].estimated,false);
});

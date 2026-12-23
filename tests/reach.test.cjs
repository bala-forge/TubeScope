const test=require('node:test'),assert=require('node:assert/strict');
const evidence=require('../static/engines/reach.js');
const {median}=require('../static/engines/velocity.js');
const {normalize}=require('../static/engines/keywords.js');
const run=rows=>evidence('బంగారం ధర',rows,[],'mine',normalize,median);
test('requires independent channels, ignores live, own and missing rates',()=>{
 const rows=[1,2,3,4,5,100,110].map((vph,i)=>({vph,title:'బంగారం ధర',channel_id:String(i)}));
 assert.equal(run(rows).pick.support,2);
 for(const extra of [{channel_id:'5'},{broadcast:'live'},{channel_id:'mine'},{vph:null}]){
  assert.equal(run([...rows.slice(0,6),{...rows[6],...extra}]).pick,null);
 }
});

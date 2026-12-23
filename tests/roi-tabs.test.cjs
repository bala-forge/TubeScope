const test=require('node:test'), assert=require('node:assert/strict'), vm=require('node:vm'),fs=require('node:fs');
test('ROI follows the latest upload separately for each panel',()=>{
 const context={nav:{},screens:{},actions:{},changes:{},document:{addEventListener(){}}};
 vm.runInNewContext(fs.readFileSync('static/roi.js','utf8'),context);
 const pick=(id,media_type,published_at)=>context.roiSelection({id},[{media_type,published_at,video_id:String(published_at)}]);
 assert.equal(pick('a','short',1),'short');
 assert.equal(pick('b','video',2),'video');
 context.drawRoi=()=>{};
 context.actions.roiFormat('a:video');
 assert.equal(pick('a','short',1),'video');
 assert.equal(pick('b','short',3),'short');
 assert.equal(pick('a','short',1),'video');
 assert.equal(pick('a','short',4),'short');
 assert.equal(pick('a','video',5),'video');
});
test('near-bottom scrolling loads each page once and deduplicates overlapping results',async()=>{
 const c={id:'a',feeds:{short:{next:'page2'}},items:[{video_id:'first',published_at:3,media_type:'short'}]};
 let calls=0;
 const context={nav:{},screens:{},actions:{},changes:{},document:{addEventListener(){}},requestAnimationFrame:f=>f(),
   $:()=>({dataset:{value:'a:short'}}),api:async(path,body)=>{
     assert.equal(path,'roi/history');assert.equal(body.token,'page2');calls++;
     return {items:[c.items[0],{video_id:'second',published_at:2,media_type:'short'}],next:null};
   }};
 vm.runInNewContext(fs.readFileSync('static/roi.js','utf8'),context);
 context.c=c;
 vm.runInNewContext('roiData={channels:[c]};drawRoi=()=>{};roiItems(c)',context);
 const el={isConnected:true,dataset:{key:'a'},scrollHeight:2000,clientHeight:500};
 context.bindRoiScroll(el);
 assert.equal(calls,0);
 el.scrollTop=1400;el.onscroll();el.onscroll();
 await new Promise(resolve=>setImmediate(resolve));
 el.onscroll();
 assert.equal(calls,1);
 assert.deepEqual(Array.from(context.roiItems(c),v=>v.video_id),['first','second']);
});

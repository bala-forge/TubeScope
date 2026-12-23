const test=require('node:test'),assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs');
function setup(){
  const item={folder:'/clip',video_file:'clip.mp4',file_signature:'1',title:'Gold prices today'};
  const state={item,uploads:[],stamp:Math.floor(Date.now()/1000)-50};
  const ctx=vm.createContext({
    actions:{},$:()=>null,enc:encodeURIComponent,mediaKind:()=> 'short',volume:t=>t.volume,
    readyForUpload:v=>!v.uploaded_id,KeywordEngine:require('../static/engines/keywords.js'),
    topicVideos:require('../static/engines/topics.js').topicVideos,
    setTimeout:fn=>{state.next=fn;},clearTimeout(){},
    async api(path,body){
      if(path==='library')return [item];
      if(path.startsWith('trends?'))return {items:[{term:'gold prices',volume:1200}],updated:state.stamp,stale:state.stale};
      if(path.startsWith('keywords?'))return {items:[{term:'gold prices today',youtube:2}]};
      if(path.startsWith('youtube?'))return {items:['a','b'].map(id=>({video_id:id,channel_id:state.single?'a':id,title:'Gold prices',vph:100}))};
      if(path==='upload_batch'){state.uploads.push(body);return {id:'job'};}
      throw Error(path);
    },item
  });
  vm.runInContext(fs.readFileSync('static/autoupload.js','utf8'),ctx);
  state.start=()=>vm.runInContext("autoCheck(autoRun={destination:'dense',name:'MyBrand',privacy:'private',files:new Set([autoKey(item)]),previous:new Map()})",ctx);
  state.stop=ctx.actions.stopAuto;
  return state;
}
test('requires two fresh observations, preserves metadata and uploads once',async()=>{
  const s=setup();await s.start();assert.equal(s.uploads.length,0);
  await s.next();assert.equal(s.uploads.length,0);
  s.stamp++;await s.next();assert.equal(s.uploads.length,1);
  assert.equal(s.uploads[0].publishing.destination,'dense');
  assert.equal(s.uploads[0].details[0].title,s.item.title);
  await s.next();assert.equal(s.uploads.length,1);
});
for(const reason of ['stale','single','stop','changed','uploaded'])test('skip '+reason,async()=>{
  const s=setup();await s.start();s.stamp++;
  if(reason==='stop')s.stop();
  else if(reason==='changed')s.item.file_signature='2';
  else if(reason==='uploaded')s.item.uploaded_id='id';
  else s[reason]=true;
  await s.next();assert.equal(s.uploads.length,0);
});
test('Auto-upload discovery processes only licensed sources in order after reconfirmation',async()=>{
  const calls=[],files=[],uploads=[],results={};
  let stamp=Math.floor(Date.now()/1000)-100,source,again;
  const ctx=vm.createContext({actions:{},$:()=>null,enc:encodeURIComponent,
    KeywordEngine:require('../static/engines/keywords.js'),setTimeout:f=>again=f,
    async api(path,body){
      if(path.startsWith('trends?'))return {items:[{term:'gold prices',volume:5000}],updated:stamp};
      if(path.startsWith('keywords?'))return {items:[{term:'gold prices',google:1}]};
      if(path.startsWith('youtube?'))return {items:['standard','slow','fast'].map((id,i)=>({
        video_id:id,title:'Gold prices '+id,channel:'Source',channel_id:'other',duration:'1:10',
        vph:100+i,broadcast:'none',license:i?'creativeCommon':'youtube'}))};
      if(path==='library')return files;
      if(path==='status')return {finished_ids:Object.keys(results),free_bytes:3e9};
      if(path.startsWith('outputs/'))return results[path.split('/')[1]];
      if(path==='shorts/metadata')return {source_id:source,file_signature:'abc',width:1080,height:1920,generated_short:true};
      if(path==='download_selected'){
        source=body.urls[0].split('=')[1];files.push({folder:source,video_id:source});
      }
      if(path==='upload_batch')uploads.push(body);
      calls.push(path+' '+source);
      const id=String(calls.length);
      results[id]={folders:[source],uploaded:['receipt']};
      return {id};
    }});
  vm.runInContext(fs.readFileSync('static/autoupload.js','utf8'),ctx);
  await vm.runInContext('denseCycle(autoRun={destination:"UCdddddddddddddddddddddd",remaining:2,previous:new Map(),seen:new Set(),sent:[]})',ctx);
  assert.equal(calls.length,0);
  stamp++;await again();
  assert.deepEqual(calls,['download_selected fast','shorts fast','upload_batch fast','download_selected slow','shorts slow','upload_batch slow']);
  assert.equal(uploads[0].privacy,'public');
  assert.match(uploads[0].details[0].description,/CC BY/);
});

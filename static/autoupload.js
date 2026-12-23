'use strict';

// A run is confined to this tab. No credentials or publishing consent in storage.
let autoRun=null, autoMessage='Find CC BY videos, make vertical Shorts and publish one at a time.';
function drawAuto(){
  const box=$('#autoPanel');
  if(!box)return;
  box.innerHTML=`<div class="panel split wrap"><div class="fill"><h3>Auto upload${autoRun?' · '+esc(autoRun.name)+' · '+esc(autoRun.privacy):''}</h3>
    <small role="status">${esc(autoMessage)}</small></div>
    ${autoRun?button('stopAuto','Stop checks','x'):button('setupAuto','Auto upload','cloud-upload')+button('setupLibraryAuto','Library rules','folder-open')}</div>`;
}
function autoKey(v){
  return JSON.stringify([v.folder,v.video_file,v.file_signature,v.title,v.description,v.tags,mediaKind(v)]);
}
function autoMatches(title,term){
  const word=KeywordEngine.normalize(term);
  return word.length>=3 && (' '+KeywordEngine.normalize(title)+' ').includes(' '+word+' ');
}
function autoStatus(message){autoMessage=message;drawAuto();}
actions.stopAuto=()=>{
  clearTimeout(autoRun?.timer);
  autoRun=null;
  autoStatus('Checks stopped. Already submitted uploads continue in Activity.');
};
actions.setupLibraryAuto=async()=>{
  const {accounts}=await api('upload_accounts');
  if(!Object.keys(accounts).length)throw Error('Add a named upload channel in Settings first.');
  const items=(await api('library')).filter(v=>readyForUpload(v)&&v.file_signature&&v.title);
  if(!items.length)throw Error('Add a ready, unpublished video to your library first.');
  dialog('Auto upload',`<p>Choose finished files once. TubeScope uses their saved titles, descriptions, tags and formats without asking again.</p>
    <div class="cols"><label>Channel<select id="autoDest">${options(accounts,Object.keys(accounts)[0])}</select></label>
    <label>Visibility<select id="autoPrivacy">${options({private:'Private',unlisted:'Unlisted',public:'Public'},'private')}</select></label></div>
    <p>Checks the five highest-volume matching topics every 30 minutes using the current Recommendations filters. A title must match a rising phrase with autocomplete support and recent views on two other channels twice in a row.</p>
    <div class="batchLibrary" id="autoFiles">${items.map((v,i)=>`<label class="row"><input type="checkbox" value="${i}"><span>${esc(v.title)}<small>${mediaFormats[mediaKind(v)]} · ${esc(v.channel)}</small></span></label>`).join('')}</div>
    <small>One at a time · People &amp; Blogs · Channel audience default · Notifications off. Keep TubeScope open. Reloading stops checks. YouTube quota applies.</small>
    <label class="row"><input type="checkbox" id="autoRights">I have publishing rights and approve automatic uploads of the selected files.</label>
    <button id="autoStart" class="primary" disabled>Start automatic checks</button>`);
  const checked=()=>$$('#autoFiles input:checked').map(el=>items[Number(el.value)]);
  const start=$('#autoStart');
  $('#details').onchange=()=>{start.disabled=!$('#autoRights').checked||!checked().length;};
  start.onclick=()=>{
    if(start.disabled||autoRun)return;
    const destination=$('#autoDest').value;
    autoRun={destination,name:accounts[destination],privacy:$('#autoPrivacy').value,
      state:recState,language:recLanguage,lang,files:new Set(checked().map(autoKey)),previous:new Map()};
    modal.close();
    autoCheck(autoRun);
  };
};
async function autoCheck(run){
  if(run!==autoRun)return;
  autoStatus('Checking live topics, keywords and YouTube results…');
  try{
    const feed=await api('trends?geo=IN&recommend=1&refresh=1&state='+enc(run.state)+'&script='+enc(run.language));
    if(feed.stale||!feed.updated||Math.abs(Date.now()/1000-feed.updated)>900)throw Error('Fresh trends unavailable.');
    const files=(await api('library')).filter(v=>run.files.has(autoKey(v))&&readyForUpload(v));
    if(!files.length)throw Error('No unchanged, unpublished selections remain.');
    const verified=new Map(),queue=[],notes=[];
    const topics=feed.items.filter(t=>t.volume>0&&files.some(v=>autoMatches(v.title,t.term)));
    for(const topic of topics.slice(0,5)){
      if(run!==autoRun)return;
      const term=topic.term;
      const keys=await api('keywords?geo=IN&lang='+enc(run.lang)+'&q='+enc(term));
      const suggestion=keys.items.find(k=>autoMatches(k.term,term)&&(k.google<=5||k.youtube<=5));
      if(!suggestion)continue;
      const data=await api('youtube?geo=IN&recommend=1&window=1d&q='+enc(term));
      const groups=topicVideos(data.items,run.destination);
      const evidence=[...groups.video,...groups.short].filter(v=>v.channel_id&&v.pace>0&&autoMatches(v.title,term));
      const channels=new Set(evidence.map(v=>v.channel_id)).size;
      if(channels<2)continue;
      const key=JSON.stringify([KeywordEngine.normalize(term),topic.started,topic.geo]);
      verified.set(key,feed.updated);
      const confirmed=run.previous.has(key)&&feed.updated>run.previous.get(key);
      notes.push(term+' · '+volume(topic)+' estimated searches · '+suggestion.term+' · '+channels+' channels · '+Math.round(Math.max(...evidence.map(v=>v.pace)))+' peak views/hr · '+(confirmed?'confirmed':'first match'));
      if(confirmed)for(const v of files)if(autoMatches(v.title,term)&&!queue.includes(v))queue.push(v);
    }
    if(run!==autoRun)return;
    run.previous=verified;
    if(queue.length){
      const fresh=await api('library');
      if(run!==autoRun)return;
      if(!queue.every(v=>fresh.some(x=>autoKey(x)===autoKey(v)&&readyForUpload(x))))throw Error('Selected files changed.');
      await api('upload_batch',{folders:queue.map(v=>v.folder),privacy:run.privacy,upload_type:'auto',
        details:queue.map(v=>({folder:v.folder,file_signature:v.file_signature,title:v.title,description:v.description||'',tags:v.tags||'',format:mediaKind(v)})),
        publishing:{destination:run.destination,category:'22',audience:'default',notify:false}});
      for(const v of queue)run.files.delete(autoKey(v));
      if(run!==autoRun)return;
    }
    const finish=!run.files.size;
    if(finish)autoRun=null;
    autoStatus((queue.length?queue.length+' queued · See Activity. ':'')+(notes.join(' / ')||'No verified topic match yet.')+(finish?' Checks complete.':' Next check in 30 minutes.'));
    if(!finish)run.timer=setTimeout(()=>autoCheck(run),1800000);
  }catch(e){
    if(run===autoRun){autoRun=null;autoStatus('Checks stopped · '+e.message);}
  }
}

actions.setupAuto=async()=>{
  // Set in tubescope.config.json (see tubescope.config.example.json).
  const target=typeof autoChannel==='object'&&autoChannel;
  if(!target)throw Error('Set auto_upload_channel in tubescope.config.json, then restart TubeScope.');
  const {accounts}=await api('upload_accounts');
  if(!accounts[target.id])throw Error('Connect '+target.name+' under Settings → Additional upload channels first.');
  dialog('Automatic Shorts · '+target.name,`<p>Public · One at a time · Notifications off</p>
    <p>TubeScope checks rising topics and autocomplete twice, 30 minutes apart. It searches YouTube for recent public Creative Commons videos and ranks them by views per hour.</p>
    <p>Each match is downloaded, reframed into a 1080 × 1920 Short and uploaded with attribution. A license label cannot verify third-party music or guarantee monetization.</p>
    <label>Maximum uploads this session<select id="autoLimit">${options({1:'1 Short',2:'2 Shorts',3:'3 Shorts',5:'5 Shorts',10:'10 Shorts'},2)}</select></label>
    <small>Keep this tab open. Stop checks cancels future steps. Submitted jobs continue. Downloads stay in the library.</small>
    <button class="primary" id="denseStart">Start public auto upload</button>`);
  $('#denseStart').onclick=()=>{
    if(autoRun)return;
    const run={destination:target.id,name:target.name,privacy:'public',state:recState,language:recLanguage,
      lang,remaining:Number($('#autoLimit').value),previous:new Map(),seen:new Set(),sent:[]};
    modal.close();
    autoRun=run;
    denseCycle(run);
  };
};
function checkRun(run){
  if(run!==autoRun)throw Error('Stopped');
}
async function denseJob(run,path,body){
  checkRun(run);
  const job=await api(path,body);
  for(;;){
    checkRun(run);
    const state=await api('status');
    if(state.finished_ids?.includes(job.id)){
      const result=await api('outputs/'+enc(job.id));
      checkRun(run);
      if(result.errors||result.folders.length!==1)throw Error(result.message||'Job failed. See Activity.');
      return result;
    }
    if(!state.pending_ids?.includes(job.id))throw Error('Lost job status. Check Activity before restarting.');
    await new Promise(resolve=>setTimeout(resolve,2500));
  }
}
async function denseProcess(run,v,term){
  const id=v.video_id,url='https://www.youtube.com/watch?v='+id;
  if(v.license!=='creativeCommon'||v.channel_id===run.destination||run.seen.has(id))return;
  checkRun(run);
  run.seen.add(id);
  autoStatus('Downloading · '+v.title+' · '+Math.round(v.pace)+' avg views/hr');
  const original=await denseJob(run,'download_selected',{urls:[url],thumb:true,subs:true,json:true,reuse:true});
  const file=(await api('library')).find(x=>x.folder===original.folders[0]);
  checkRun(run);
  if(file?.video_id!==id||file.generated_clip)throw Error('Downloaded source identity changed.');
  autoStatus('Making a 9:16 Short · '+v.title);
  const clips=await denseJob(run,'shorts',{sources:[{folder:file.folder,keyword:term}],rights:true,
    seconds:30,count:1,quality:1080,format:'short',layout:'track',motion:'smooth',cuts:'scene'});
  const folder=clips.folders[0];
  const headline='Excerpt · '+v.title;
  const title=headline.length<=100?headline:headline.slice(0,99).replace(/\s+\S*$/u,'').trimEnd()+'…';
  const details={folder,title,
    description:`Excerpt from “${v.title}” by ${v.channel}\n${url}\nCreative Commons Attribution (CC BY) · https://support.google.com/youtube/answer/2797468\nEdited and reformatted for vertical playback. Original audio retained.\n\n#Shorts`,
    tags:[term,'Shorts',...String(v.tags||'').split(',').slice(0,5)].filter(Boolean).join(', ').slice(0,400)};
  checkRun(run);
  const clip=await api('shorts/metadata',details);
  checkRun(run);
  if(clip.source_id!==id||!clip.file_signature||clip.width!==1080||clip.height!==1920||!clip.generated_short||clip.uploaded_id)
    throw Error('Short failed source or format verification.');
  autoStatus('Verifying license and uploading · '+v.title);
  const result=await denseJob(run,'upload_batch',{folders:[folder],privacy:'public',upload_type:'short',
    details:[{...details,auto_source:id,file_signature:clip.file_signature,format:'short'}],
    publishing:{destination:run.destination,category:'22',audience:'default',notify:false}});
  if(!result.uploaded?.[0])throw Error('Missing YouTube receipt. Check Activity.');
  run.sent.push('https://youtu.be/'+result.uploaded[0]);
  run.remaining--;
}
async function denseCycle(run){
  try{
    checkRun(run);
    autoStatus('Checking regional demand and search suggestions…');
    const feed=await api('trends?geo=IN&recommend=1&refresh=1&state='+enc(run.state)+'&script='+enc(run.language));
    if(feed.stale||!feed.updated||Math.abs(Date.now()/1000-feed.updated)>900)throw Error('Fresh trends unavailable.');
    const history=await api('library');
    for(const v of history)if(v.source_id)run.seen.add(v.source_id);
    const next=new Map(),candidates=[];
    for(const t of feed.items.filter(t=>t.volume>0).slice(0,5)){
      checkRun(run);
      const key=JSON.stringify([KeywordEngine.normalize(t.term),t.started,t.geo]);
      const keys=await api('keywords?geo=IN&lang='+enc(run.lang)+'&q='+enc(t.term));
      if(!keys.items.some(k=>autoMatches(k.term,t.term)&&(k.google<=5||k.youtube<=5)))continue;
      next.set(key,feed.updated);
      if(!run.previous.has(key)||feed.updated<=run.previous.get(key))continue;
      checkRun(run);
      const data=await api('youtube?geo=IN&reuse=1&window=1d&destination='+enc(run.destination)+'&q='+enc(t.term));
      for(const v of data.items){
        const seconds=String(v.duration||'').split(':').reduce((a,b)=>60*a+Number(b),0);
        const pace=v.recent_vph??v.vph;
        if(v.license==='creativeCommon'&&v.broadcast==='none'&&v.channel_id!==run.destination&&
           !run.seen.has(v.video_id)&&seconds>30&&seconds<=900&&pace>0&&autoMatches(v.title,t.term))
          candidates.push({...v,pace,term:t.term});
      }
      if(candidates.length>=run.remaining)break;
    }
    run.previous=next;
    for(const v of candidates.sort((a,b)=>b.pace-a.pace)){
      checkRun(run);
      if(run.remaining<=0)break;
      const state=await api('status');
      if(state.free_bytes<1500000000)throw Error('Less than 1.5 GB free. Free space before continuing.');
      await denseProcess(run,v,v.term);
    }
    checkRun(run);
    const summary=run.sent.length?'Uploads · '+run.sent.join(' · '):next.size+' topics matched. Waiting for confirmed CC BY footage.';
    if(!run.remaining){autoRun=null;autoStatus(summary);return;}
    autoStatus(summary+' Next check in 30 minutes.');
    run.timer=setTimeout(()=>denseCycle(run),1800000);
  }catch(e){
    if(run===autoRun){autoRun=null;autoStatus('Stopped · '+e.message+' '+run.sent.join(' '));}
  }
}

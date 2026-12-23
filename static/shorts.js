'use strict';

const clipQueue = new Map(), clipSelection = new Set();
let clipOptions = {format:'short',quality:1080,seconds:30,count:3,layout:'track',cuts:'scene',motion:'smooth',rights:false};
const generatedClips = () => library.filter(v=>v.generated_clip).sort((a,b)=>
  (b.batch??b.created)-(a.batch??a.created) || (a.position??0)-(b.position??0));
const clipKey=v=>v.folder||v.video_id||v.id;
function addSource(v,seed='') {
  if (!v || v.generated_clip || ['live','upcoming'].includes(v.broadcast)) throw Error('Choose a completed source video.');
  if (!clipQueue.has(clipKey(v)) && clipQueue.size>=10) throw Error('Process up to 10 videos together.');
  if (clipQueue.has(clipKey(v))) return;
  const topic=(seed || v.title.replace(/https?:\S+|#\S+/g,'').split(/[|•]/)[0].trim()
    || (v.tags||'').split(',')[0] || v.title).slice(0,100);
  clipQueue.set(clipKey(v),{v,topic,keywords:[],automatic:!seed && !v.folder});
  clipOptions.rights=false;
}
actions.clipSource=id=>{
  const v=getVideo(id);
  addSource(v,id.startsWith('keywordVideo:')?query:id.startsWith('discover:')?(focusTerm||v.topics?.[0]||''):id.startsWith('yt:')&&trendMode==='youtube'?youtubeTerm:'');
  go('shorts');
};
actions.clipBatch=type=>{
  const rows=type==='lib'?selectedLib:selectedDl;
  if(!rows.size) throw Error('Select your source videos first.');
  if([...rows].some(v=>v.generated_clip))throw Error('Choose original videos for clipping.');
  if(new Set([...clipQueue.keys(),...[...rows].map(clipKey)]).size>10)throw Error('Process up to 10 sources together.');
  for(const v of rows)addSource(v);
  go('shorts');
};
actions.removeSource=key=>{ clipQueue.delete(key); clipOptions.rights=false; screens.shorts(); };
actions.clipPicker=async()=>{
  dialog('Choose library videos', '<div id="sourcePicker"></div>');
  const el=$('#sourcePicker');
  el.innerHTML=loading('Reading your library…');
  await loadLibrary();
  const rows=library.filter(v=>!v.generated_clip);
  if(!el.isConnected)return;
  el.innerHTML=rows.length?`<div class="sourceChoices">${rows.map((v,i)=>
    `<label><input type="checkbox" value="${i}" ${clipQueue.has(clipKey(v))?'checked disabled':''}>
    ${thumbnail(v)?`<img data-format="${mediaKind(v)}" src="${esc(thumbnail(v))}" alt="" loading="lazy">`:''}<span>${esc(v.title)}<small>${esc(v.channel||'Local video')}</small></span></label>`).join('')}</div>
    <button id="addSources" class="primary">Add selected</button>`:empty('No available videos','Choose another source.');
  if(rows.length) $('#addSources').onclick=()=>{
    const selected=$$('input:checked:not(:disabled)',el);
    if(selected.length+clipQueue.size>10)return fail(Error('Select up to 10 sources.'));
    for(const item of selected)addSource(rows[item.value]);
    modal.close();
    screens.shorts();
  };
};
const outputRatio=()=>clipOptions.format==='short'?'9:16':'16:9';
function outputSize() {
  const side=clipOptions.quality, long=side*16/9;
  return (clipOptions.format==='short'?[side,long]:[long,side]).join(' × ');
}
function processLabel(running) {
  return (running?'Queue ':'Process ')+(clipOptions.format==='short'?'Shorts':'videos');
}
actions.outputFormat=value=>{clipOptions.format=value;screens.shorts();};
changes.clipQuality=value=>{clipOptions.quality=Number(value);screens.shorts();};
screens.shorts=()=>{
  const running=statusData.jobs?.shorts;
  const pickedOnly=clipOptions.layout==='track' && clipQueue.size>0 && [...clipQueue.values()].every(s=>s.focus);
  page.innerHTML=heading('Shorts studio',importButton()+button('openBatch','Batch upload','list-video','secondary'))+
  `<div class="stack"><div class="clipWorkbench"><div class="panel outputSettings"><h2>Output format</h2>
      <div class="outputModes" aria-label="Output format">${Object.entries(mediaFormats).map(([key,name])=>
        `<button type="button" data-action="outputFormat" data-value="${key}" aria-pressed="${clipOptions.format===key}"><i class="shape ${key}"></i>${name}</button>`).join('')}</div>
      <label>Resolution<select id="clipQuality">${options({720:'HD · 720p',1080:'Full HD · 1080p'},clipOptions.quality)}</select></label>
      <strong>${outputSize()} <small>px · MP4</small></strong>
    </div>
${sourcePanel()}<div class="studioSide"><section class="panel stack clipEditor">
    <div class="split wrap"><h2>Selected sources${clipQueue.size?' · '+clipQueue.size:''}</h2>
    <div class="actions">${button('go','Video library','folder-open','text','library')}${button('clipPicker','From library','folder-open','secondary','lib')}</div></div>
    ${clipQueue.size?`<div id="clipSources">${[...clipQueue].map(([key,{v,topic,focus}],i)=>
      `<div class="clipSource">${thumbnail(v)?`<img data-format="${mediaKind(v)}" src="${esc(thumbnail(v))}" alt="">`:icon('video')}
      <div class="stack tight"><h3>${esc(v.title)}</h3><label>Target keyword<input maxlength="100" value="${esc(topic)}" data-topic="${i}"></label>
      <div class="flow keywordHints"></div>
      ${v.folder && clipOptions.layout==='track'?`<div class="row wrap focusOptions">
      ${button('pickSubject',focus?'Change subject':'Preview & pick subject','target','secondary',key)}
      ${focus?`<small>One clip from ${durationText(Math.floor(focus.time))}${focus.time%1?(focus.time%1).toFixed(2).slice(1):''} · ${focus.point?'Picked subject':'Auto framing'}</small>${button('autoSubject','Use automatic cuts','','text',key)}`:'<small>Optional · Choose an object and a start time for one clip</small>'}</div>`:''}</div>${ib('removeSource','Remove source','x',key)}</div>`).join('')}</div>`:
    `<small>Add a video from the feed, import footage or choose a library original.</small>`}
    <h2>Clip settings</h2><div class="cols"><label>Cut selection<select id="clipCuts" ${pickedOnly?'disabled':''}>${options({scene:'Scene by scene',timed:'Fixed duration'},clipOptions.cuts)}</select></label>
    <label>${clipOptions.cuts==='scene'&&!pickedOnly?'Maximum length':'Length per clip'}<select id="clipSeconds">${options({15:'15 seconds',30:'30 seconds',45:'45 seconds',60:'60 seconds'},clipOptions.seconds)}</select></label>
    <label>Clips per video<select id="clipCount" ${pickedOnly?'disabled':''}>${options({1:'1 clip',2:'Up to 2',3:'Up to 3',4:'Up to 4',5:'Up to 5'},pickedOnly?1:clipOptions.count)}</select></label>
    <label>Framing · ${outputRatio()}<select id="clipLayout">${options({track:'Detect & track object',fit:'Full frame · blurred background',crop:'Center crop · fill screen'},clipOptions.layout)}</select></label></div>
    ${clipOptions.layout==='track'?`<div class="trackSettings">
      <span class="trackSymbol">${icon('target')}</span>
      <div class="fill"><h3>Object tracking</h3><p>Follows details across frames. Wide shots can keep multiple subjects in view or stack a side graphic above the speaker.</p></div>
      <div class="tabs" aria-label="Tracking speed">${Object.entries({smooth:'Smooth',action:'Fast action'}).map(([id,label])=>
        `<button type="button" data-action="motionMode" data-value="${id}" aria-pressed="${clipOptions.motion===id}" class="${clipOptions.motion===id?'active':''}">${label}</button>`).join('')}</div>
    </div>`:''}
    <small>${clipOptions.cuts==='scene'&&!pickedOnly?'Cuts follow scene changes when possible. Long takes use movement and pauses. ':''}Shorter sources yield fewer clips. Completed files go to the TubeScope Shorts folder in your library.</small>
    <div class="split wrap"><label class="row"><input id="rights" type="checkbox" ${clipOptions.rights?'checked':''}>I own this footage or have permission to download, edit and publish it.</label>
    <button class="primary" id="processClips" data-action="processClips" ${!clipQueue.size||!clipOptions.rights?'disabled':''}>${icon('clapperboard')}${processLabel(running)}</button></div>
    <div id="clipProgress" ${running?'':'hidden'}></div></section><div id="clipResults"></div></div></div></div>`;
  $$('#clipSources .clipSource').forEach((row,i)=>{
    const item=[...clipQueue.values()][i], input=$('input',row);
    input.oninput=()=>{item.topic=input.value;item.trend='';item.automatic=false;item.keywords=[];$('.keywordHints',row).replaceChildren();};
    input.onchange=()=>{item.allowSearch=true;suggestTags(item,row);};
    if (!item.v.folder || item.allowSearch) suggestTags(item,row);
    else {
      const area=$('.keywordHints',row);
      area.innerHTML='<button class="tag" type="button">Find related searches</button><small>Uses the target keyword only</small>';
      $('button',area).onclick=()=>{item.allowSearch=true;suggestTags(item,row);};
    }
  });
  mountSources();
  renderClips();
  syncClips();
};
async function suggestTags(item,row) {
  let seed=item.topic.trim();
  const area=$('.keywordHints',row);
  const context=[item.v.title,...String(item.v.tags||'').split(',')];
  const matches=t=>context.some(s=>KeywordEngine.matches(s,[{term:t}]));
  if(!seed)return;
  area.innerHTML='<small>Checking related searches…</small>';
  try {
    if (item.automatic) {
      const trends=await readFeed(topicUrl()).catch(()=>null);
      if(!row.isConnected || !item.automatic || item.topic.trim()!==seed)return;
      const match=trends?.items.find(t=>t.term.length<=68 && matches(t.term));
      if(match) {
        seed=item.topic=$('input',row).value=match.term;
        item.trend=trends.stale?'Cached trend':'Trending topic';
      }
      item.automatic=false;
    }
    const result=await readFeed(wordUrl(seed));
    if(!row.isConnected||item.topic.trim()!==seed)return;
    const hints=result.items.map(t=>t.term).filter(t=>t.toLowerCase()!==seed.toLowerCase()).slice(0,4);
    item.keywords=hints.filter(matches);
    area.innerHTML=(item.trend?'<small class="pill">'+item.trend+'</small>':'')+(hints.length?`<small>${result.stale?'Cached':'Related'} searches</small>`+hints.map(t=>`<button class="tag">${esc(t)}</button>`).join('') :'<small>Using source keywords</small>');
    $$('button',area).forEach(b=>b.onclick=()=>{
      item.topic=$('input',row).value=b.textContent.slice(0,100);
      item.trend='';
      $('.pill',area)?.remove();
      item.keywords=[seed,...item.keywords.filter(t=>t!==item.topic)];
      $$('button',area).forEach(el=>el.classList.toggle('saved',el===b));
    });
  } catch {area.innerHTML='<small>Search suggestions unavailable. Your keyword and source tags will be used.</small>';}
}
changes.clipCuts=v=>{clipOptions.cuts=v;screens.shorts();};
changes.clipSeconds=v=>clipOptions.seconds=Number(v);
changes.clipCount=v=>clipOptions.count=Number(v);
changes.clipLayout=v=>{clipOptions.layout=v;screens.shorts();};
actions.motionMode=mode=>{
  clipOptions.motion=mode;
  $$('[data-action=motionMode]').forEach(btn=>{
    btn.classList.toggle('active',btn.dataset.value===mode);
    btn.setAttribute('aria-pressed',String(btn.dataset.value===mode));
  });
};
changes.rights=(_,el)=>{clipOptions.rights=el.checked;$('#processClips').disabled=!el.checked||!clipQueue.size;};
actions.processClips=async(_,btn)=>{
  btn.disabled=true;
  try {
    const sources=[...clipQueue.values()].map(({v,topic,keywords,focus})=>({
      ...(clipOptions.layout==='track'&&focus?{focus}:{}),...(v.folder?{folder:v.folder}:{id:v.video_id||v.id}),keyword:topic.trim(),keywords}));
    const job=await api('shorts',{sources,...clipOptions});
    toast(job.position>1?'Clips queued · '+job.position:'Processing clips');
    clipQueue.clear();
    clipOptions.rights=false;
    if(current==='shorts')screens.shorts();
    await poll();
  } finally {if(btn.isConnected)btn.disabled=false;}
};
const inUploadQueue = v => statusData.upload_folders?.includes(v.folder);
const readyForUpload = v => !v.uploaded_id && !inUploadQueue(v);
function renderClips() {
  const el=$('#clipResults');
  if(!el)return;
  const scrollTop = el.querySelector(".pickList")?.scrollTop || 0;
  const clips=generatedClips();
  const ready=clips.filter(readyForUpload);
  el.innerHTML=`<div class="split wrap"><h2>Review clips · ${clips.length}</h2><div class="actions">
    ${ready.length?button('selectClips','Select ready','check-check','text')+button('trashClips','Delete ('+clipSelection.size+')','trash-2','secondary dangerText')+button('batchClips','Bulk upload ('+clipSelection.size+')','cloud-upload','secondary'):''}</div></div>
    ${clips.length?`<div class="panel pickList">${clips.map(v=>`<article class="clipRow" data-format="${mediaKind(v)}">
      <input type="checkbox" aria-label="Select ${esc(v.title)}" data-clip="${esc(v.folder)}" ${clipSelection.has(v.folder)?'checked':''} ${readyForUpload(v)?'':'disabled'}>
      <button data-action="editClip" data-value="${esc(v.folder)}"><img src="${esc(thumbnail(v))}" alt="Preview clip"></button>
      <div class="pickCopy"><span class="pill ${v.uploaded_id?'neutral':''}">${v.uploaded_id?'Uploaded':inUploadQueue(v)?'In upload queue':'Ready for review'}</span>
      <h3>${esc(v.title)}</h3><p>${mediaFormats[mediaKind(v)]} · ${v.width && v.height?v.width+' × '+v.height+' · ':''}${esc(v.source_title)} · ${durationText(Math.floor(v.start))} – ${durationText(Math.floor(v.start+v.length))}</p>
      <p>${esc(v.tags)}</p>${trackingNote(v)}</div><div class="actions">${ib('trashClip','Delete clip','trash-2',v.folder,'dangerText')}<a class="btn" download href="/api/shorts/preview?save=1&folder=${enc(v.folder)}">${icon('download')} Save MP4</a>${button('editClip','Preview & edit' ,'pencil-line','secondary',v.folder)}
      ${v.uploaded_id?link('https://youtu.be/'+enc(v.uploaded_id),'Watch')+button('editChannelVideo','Edit details','pencil-line','secondary',v.uploaded_id):inUploadQueue(v)?button('activity','View upload','activity'):button('prepare','Upload','cloud-upload','primary','lib:'+library.indexOf(v))}</div>
    </article>`).join('')}</div>`:empty('No clips yet','When processing finishes, preview and edit each clip here. Nothing is uploaded automatically.','','video')}`;
  el.querySelector('.pickList')?.scrollTo(0,scrollTop);
  $$('[data-clip]',el).forEach(input=>input.onchange=()=>{
    if(input.checked)clipSelection.add(input.dataset.clip);else clipSelection.delete(input.dataset.clip);
    renderClips();
  });
}
actions.selectClips=()=>{
  clipSelection.clear();
  generatedClips().filter(readyForUpload).forEach(v=>clipSelection.add(v.folder));
  renderClips();
};
actions.batchClips=()=>{
  selectedLib=new Set([...clipSelection].map(f=>library.find(v=>v.folder===f && v.generated_clip && !v.uploaded_id)).filter(Boolean));
  actions.batch();

};
actions.editClip=folder=>{
  const v=library.find(v=>v.folder===folder);
  dialog('Review '+mediaFormats[mediaKind(v)],`<div class="clipEditor" data-format="${mediaKind(v)}"><video controls playsinline preload="metadata" src="/api/shorts/preview?folder=${enc(folder)}"></video>
    <form class="stack" id="editClip">${trackingNote(v)}
    ${field('Title','clipTitle',v.title,'required maxlength="100"')}${area('Description','clipDesc',v.description,5)}
    ${area('Tags · separated by commas','clipTags',v.tags,3,480)}
    <small>Changes apply to your local library copy.</small><button class="primary">${icon('save')}Save details</button></form></div>`);
  $('#editClip').onsubmit=async e=>{
    e.preventDefault();
    try {
      const result=await api('shorts/metadata',{folder,title:$('#clipTitle').value,description:$('#clipDesc').value,tags:$('#clipTags').value});
      Object.assign(library.find(item=>item.folder===folder) || v,result);
      modal.close();
      renderClips();
      if(current==='library')mediaGrid('lib');
      toast('Clip details saved');
    }catch(error){fail(error);}
  };
};
modal.addEventListener('close',()=>$('.clipEditor video',modal)?.remove());
function syncClips() {
  const progress=$('#clipProgress'),job=statusData.jobs?.shorts;
  const completed=statusData.completed?.shorts;
  if(progress) {
    progress.hidden=!job && !completed?.errors;
    progress.innerHTML=job?
      `<div class="split wrap"><p>${esc(job.status_text)}</p><small>${job.queued?job.queued+' queued · ':''}${job.progress}%</small></div>
       <progress max="100" value="${job.progress}"></progress>${job.prefetch?'<small>'+esc(job.prefetch)+'</small>':''}`:
      completed?.errors?`<p class="red">${esc(completed.last_error)}</p><a href="#activity">View Activity</a>`:'';
    const btn=$('#processClips');
    if(btn)btn.lastChild.textContent=processLabel(job);
  }
  const result=statusData.clips;
  if(result?.folders.length && result.root===root && (!localStorage.lastClips || Number(localStorage.lastClips)<result.finished)) {
    localStorage.lastClips=String(result.finished);
    if(result.folders.length)toast(result.folders.length+(result.folders.length===1?' clip':' clips')+' ready · Open Shorts studio');
  }
}

actions.trashClip = (folder) => {
  const v = generatedClips().find((c) => c.folder === folder);
  if (!v) return;
  confirmDelete('Delete this clip?', nameList([v.title]) + '<p>The clip, cover and metadata will be permanently deleted. This cannot be undone. The source video stays saved.</p>',
    'Delete permanently', () => trashFolders([folder]));
};
actions.trashClips = () => {
  const items = generatedClips().filter((c) => clipSelection.has(c.folder));
  if (!items.length) throw Error('Select the clips to delete first.');
  confirmDelete(`Delete ${items.length} ${items.length === 1 ? 'clip' : 'clips'}?`, nameList(items.map((c) => c.title)) + '<p>These clips and their metadata will be permanently deleted. This cannot be undone. Source videos stay saved.</p>',
    'Delete permanently', () => trashFolders(items.map((c) => c.folder)));
};

function trackingNote(v) {
  const count=1+Math.max(v.scene_cuts?.length||0,v.tracking?.cuts||0);
  const scene=v.cut_mode?`<small class="trackingNote">${icon('clapperboard')}${count} scene${count===1?'':'s'} · ${Number(v.length).toFixed(1)}s · ${({manual:'Picked start',scene:'Scene by scene',timed:'Fixed duration'})[v.cut_mode]||''}</small>`:'';
  if (!v.tracking) return scene;
  const label=v.tracking.composition==='stacked'?'Stacked graphic and subject':v.tracking.fallback ? 'Full frame · '+v.tracking.fallback :
    (v.picked?'Picked subject':'Auto tracking')+' · '+(v.motion==='action'?'Fast action':'Smooth')+
    (v.tracking.cuts?' · '+v.tracking.cuts+' scene changes':'');
  return scene+`<small class="trackingNote">${icon('target')}${esc(label)}</small>`;
}
actions.autoSubject=key=>{
  delete clipQueue.get(key).focus;
  screens.shorts();
};
actions.pickSubject=async key=>{
  const source=clipQueue.get(key);
  if(!source?.v.folder)return;
  dialog('Pick a subject',`<div id="subjectPicker" class="stack">
    <p>Preview automatic framing or click a detail to follow it. Saving a point makes one clip from the selected time.</p>
    <button type="button" aria-label="Select a point on this frame. Use arrow keys to adjust." class="subjectImage" disabled>
      <img alt="Original video frame"><i class="cropGuide" hidden></i><span hidden></span></button>
    <label>Clip starts at <output id="startTime"></output><input type="range" min="0" step="0.25" id="startRange" disabled></label>
    <div class="split wrap"><div class="actions">
      <button type="button" id="testTrack" disabled>${icon('square-play')} Preview ${outputRatio()}</button>
      <button type="button" class="text" id="resetTrack">Auto framing</button></div>
      <small>Up to 6 seconds · Muted</small></div>
    <video id="trackPlayback" hidden controls muted loop playsinline></video>
    <div class="split wrap"><small id="focusStatus" role="status">Reading frame…</small>
    <button type="button" class="primary" id="setFocus" disabled>${icon('target')}Track this subject</button></div></div>`);
  const panel=$('#subjectPicker'),canvas=$('.subjectImage',panel),img=$('img',canvas),pin=$('span',canvas),
    slider=$('#startRange'),save=$('#setFocus'),status=$('#focusStatus');
  let tick=0,point=source.focus?.point,time=source.focus?.time??0;
  const guide=$('.cropGuide',canvas),preview=$('#testTrack'),player=$('#trackPlayback');
  let previewUrl, previewVersion=0;
  function clearPlayback(){
    previewVersion++;
    player.pause();
    player.hidden=true;
    player.removeAttribute('src');
    player.load();
    if(previewUrl)URL.revokeObjectURL(previewUrl);
    previewUrl=null;
  }
  modal.addEventListener('close',clearPlayback,{once:true});
  $('#resetTrack').onclick=()=>{
    clearPlayback();
    point=null;
    guide.hidden=pin.hidden=true;
    save.disabled=canvas.disabled;
    save.textContent='Use this start';
    status.textContent='Automatic framing · One clip from this time';
  };
  preview.onclick=async()=>{
    clearPlayback();
    const version=previewVersion;
    preview.disabled=true;
    status.textContent='Analyzing motion and framing…';
    try{
      const res=await fetch('/api/shorts/tracking-preview',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({folder:source.v.folder,time,point,format:clipOptions.format,motion:clipOptions.motion})});
      if(!res.ok)throw Error((await res.json()).error);
      const blob=await res.blob();
      if(version!==previewVersion||!modal.open||!panel.isConnected)return;
      player.src=previewUrl=URL.createObjectURL(blob);
      player.hidden=false;
      const layout={fit:'Full frame',stacked:'Stacked graphic and subject',follow:'Subject tracking'};
      status.textContent=(layout[res.headers.get('X-Composition')]||'Preview')+' · Sample only';
      player.scrollIntoView({block:'nearest'});
      await player.play().catch(()=>{});
    }catch(e){if(version===previewVersion)status.textContent=e.message;}
    finally{preview.disabled=canvas.disabled;}
  };
  function position(x,y) {
    clearPlayback();
    point=[x,y].map(n=>Math.min(1,Math.max(0,n)));
    const ratio=img.naturalWidth/img.naturalHeight;
    const aspect=clipOptions.format==='short'?9/16:16/9;
    const w=Math.min(1,aspect/ratio),h=Math.min(1,ratio/aspect);
    const start=(at,size)=>Math.min(1-size,Math.max(0,at-size/2));
    Object.assign(guide.style,{left:start(point[0],w)*100+'%',top:start(point[1],h)*100+'%',
      width:w*100+'%',height:h*100+'%'});
    guide.hidden=pin.hidden=false;
    pin.style.left=point[0]*100+'%';
    pin.style.top=point[1]*100+'%';
    save.disabled=false;
    save.textContent='Track this subject';
    status.textContent='Subject selected · Approximate '+outputRatio()+' crop';
  }
  canvas.onclick=e=>{
    const rect=img.getBoundingClientRect();
    if(!e.detail) position(...(point||[.5,.5]));
    else position((e.clientX-rect.left)/rect.width,(e.clientY-rect.top)/rect.height);
  };
  canvas.onkeydown=e=>{
    const delta={ArrowLeft:[-.02,0],ArrowRight:[.02,0],ArrowUp:[0,-.02],ArrowDown:[0,.02]}[e.key];
    if(!delta)return;
    e.preventDefault();
    const [x,y]=point||[.5,.5];
    position(x+delta[0],y+delta[1]);
  };
  const stamp=()=>$('#startTime',panel).textContent=durationText(Math.floor(time))+
    (time%1?(time%1).toFixed(2).slice(1):'');
  async function loadFrame(){
    const seq=++tick;
    stamp();
    try {
      const res=await fetch('/api/shorts/frame',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({folder:source.v.folder,time})});
      if(!res.ok)throw Error((await res.json()).error);
      const blob=await res.blob();
      if(!panel.isConnected||seq!==tick)return;
      slider.max=String(Math.floor((Number(res.headers.get('X-Video-Duration'))-2)*4)/4);
      slider.value=String(time);
      slider.disabled=Number(slider.max)===0;
      const url=URL.createObjectURL(blob);
      img.src=url;
      try {await img.decode();} finally {URL.revokeObjectURL(url);}
      if(!panel.isConnected||seq!==tick)return;
      preview.disabled=canvas.disabled=false;
      status.textContent='Click a subject or use the arrow keys.';
      if(point)position(...point);
      else {save.textContent='Use this start';save.disabled=false;}
    } catch(e) {
      if(panel.isConnected&&seq===tick)status.textContent=e.message||'Unable to preview this frame.';
    }
  }
  slider.oninput=()=>{
    clearPlayback();
    preview.disabled=true;
    tick++;
    time=Number(slider.value);
    stamp();
    point=null;
    guide.hidden=pin.hidden=canvas.disabled=save.disabled=true;
    status.textContent='Reading frame…';
  };
  slider.onchange=loadFrame;
  save.onclick=()=>{
    source.focus=point?{point,time}:{auto:true,time};
    modal.close();
    screens.shorts();
  };
  await loadFrame();
};

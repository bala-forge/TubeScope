'use strict';
let downloads = [],
  selectedDl = new Set(),
  selectedLib = new Set(),
  dlTab = 'all',
  libTab = 'all',
  libSearch = '',
  libraryOrder = 'recent',
  downloadUrl = '',
  outputDir = '',
  scanning = false;
let uploadDraft = {};
const downloadOptions = { thumb: true, subs: true, json: true, comments: false, reuse: true };
function field(label, id, value = '', attrs = '', type = 'text') {
  return `<label>${esc(label)}<input id="${id}" type="${type}" value="${esc(value)}" ${attrs}></label>`;
}
function area(label, id, value = '', rows = 4, max = 5000) {
  return `<label>${esc(label)}<textarea id="${id}" rows="${rows}" maxlength="${max}">${esc(value)}</textarea></label>`;
}
function mediaList(type) {
  let isLib = type === 'lib',
    items = isLib ? library : downloads,
    tab = isLib ? libTab : dlTab;
  if (isLib) {
    items = items.filter((v) =>
      [v.title, v.channel, v.tags].join(' ').toLowerCase().includes(libSearch.toLowerCase()),
    );
    if (libraryOrder === 'views') items.sort((a, b) => (b.views ?? -1) - (a.views ?? -1));
    else if (libraryOrder === 'recent')
      items.sort((a, b) => (b.published || '').localeCompare(a.published || ''));
  }
  return { items, rows: items.filter((v) => tab === 'all' || tab === v.media_type) };
}
function mediaGrid(type) {
  const el = $('#media');
  if (!el) return;
  const lib = type === 'lib',
    selected = lib ? selectedLib : selectedDl,
    tab = lib ? libTab : dlTab;
  const { items, rows } = mediaList(type);
  const filters = {
    all: 'All (' + items.length + ')',
    video: 'Videos (' + items.filter((v) => v.media_type === 'video').length + ')',
    short: 'Shorts (' + items.filter((v) => v.media_type === 'short').length + ')',
  };
  el.innerHTML = `<div class="split wrap">${tabs(filters, tab, 'mediaTab')}<div class="actions">${button('selectAll', 'Select shown', 'check-check', 'text')}${button('clearSelection', 'Clear', '', 'text')}<span id="chosen" class="sub small">${selected.size} selected</span>${lib ? button('trashSelected', 'Delete', 'trash-2', 'secondary dangerText') : button('clearDownloads', 'Clear list', 'x', 'secondary')}${button('clipBatch','Make Shorts','clapperboard','secondary',type)}${button(lib ? 'batch' : 'downloadSelected', lib ? 'Upload selected' : 'Download selected', lib ? 'cloud-upload' : 'download', 'primary')}</div></div>
  ${rows.length ? `<div class="videos">${cards(rows, type, true)}</div>` : empty('No videos found', lib ? 'Check your folder, search or format filter.' : 'Try another video format or URL.', '', lib ? 'folder-open' : 'square-play')}`;
}
const mediaType = () => (current === 'library' ? 'lib' : 'dl');
actions.mediaTab = (t) => {
  if (current === 'library') libTab = t;
  else dlTab = t;
  mediaGrid(mediaType());
};
actions.selectAll = () => {
  const selection = current === 'library' ? selectedLib : selectedDl;
  mediaList(mediaType()).rows.forEach((v) => selection.add(v));
  mediaGrid(mediaType());
};
actions.trashSelected = () => {
  const items = [...selectedLib].filter((v) => v.folder);
  if (!items.length) throw Error('Select the videos to delete first.');
  confirmDelete(`Permanently delete ${items.length} ${items.length === 1 ? 'video' : 'videos'}?`, nameList(items.map((v) => v.title)) + trashNote,
    'Delete permanently', () => trashFolders(items.map((v) => v.folder)));
};
actions.clearDownloads = () => {
  downloads = [];
  selectedDl.clear();
  downloadUrl = '';
  screens.download();
};
actions.clearSelection = () => {
  (current === 'library' ? selectedLib : selectedDl).clear();
  mediaGrid(mediaType());
};
document.addEventListener('change', (e) => {
  const id = e.target.dataset.select;
  if (!id) return;
  const selected = id.startsWith('lib') ? selectedLib : selectedDl;
  if (e.target.checked) selected.add(getVideo(id));
  else selected.delete(getVideo(id));
  $('#chosen').textContent = selected.size + ' selected';
});
const importButton = (single=false) => button('importVideo',single?'Import video':'Import videos','folder-open','secondary');
let importing = false;
actions.importVideo = (mode) => {
  if (importing) throw Error('An import is already running. Check Activity for progress.');
  const origin = mode==='batch'?'batch':current;
  const picker = document.createElement('input');
  picker.type='file';
  picker.accept='.mp4,.mov,.mkv,.webm,.avi,.flv';
  picker.multiple=origin!=='upload';
  picker.onchange=async () => {
    const files = [...picker.files];
    if(!files.length || importing) return;
    if(origin==='shorts' && files.length+clipQueue.size>10) return fail(Error('Choose up to 10 sources in total.'));
    importing=true;
    if(origin==='batch' && $('#batchReview'))$('#batchReview').disabled=true;
    const imported=[], failures=[];
    try {
      for(const file of files) {
        const message='Importing '+(imported.length+failures.length+1)+' of '+files.length+' · '+file.name;
        if(origin==='batch' && $('#batchCount'))$('#batchCount').textContent=message;
        else toast(message);
        try {
          const response=await fetch('/api/library/import?name='+enc(file.name),{method:'POST',body:file});
          const item=await response.json();
          if(!response.ok) throw Error(item.error || 'Could not import file.');
          imported.push(item);
          if(origin==='shorts')addSource(item);
        } catch(error) { failures.push(file.name+' · '+error.message); }
      }
      await loadLibrary();
      if(origin==='batch' && modal.open && $('#batchEditor'))appendBatch(imported);
      if(origin==='batch' && current==='upload')updateVideoOptions();
      if(current===origin) {
        if(origin==='upload' && imported.length) {
          updateVideoOptions();
          const index=library.findIndex(v=>v.folder===imported[0].folder);
          $('#videoSelect').value=index;
          changes.videoSelect(index);
        } else if(origin==='shorts') screens.shorts();
        else if(origin==='library')mediaGrid('lib');
      }
      if(failures.length) fail(Error(failures.join(' · ')));
      else toast('Imported '+imported.length+(imported.length===1?' video':' videos'));
    } catch(error) { fail(error); }
    finally { importing=false; if(origin==='batch' && modal.open)drawBatch(); }
  };
  picker.click();
};
screens.library = () => {
  page.innerHTML =
    heading('Video library', refresh + importButton() + button('go', 'Download', 'download', 'secondary', 'download')) +
    `<div class="stack"><div class="panel libraryTools"><form class="searchbar" id="folderForm"><input aria-label="Library folder" id="root" placeholder="Local backup folder" required value="${esc(root)}"><button class="secondary">${icon('folder-open')} Load folder</button></form><div class="searchbar"><input id="libSearch" type="search" aria-label="Find a video" placeholder="Search videos, tags or channels" value="${esc(libSearch)}">${select('order', 'Video order', { recent: 'Most recent', views: 'Most viewed' }, libraryOrder, 'arrow-down-wide-narrow')}</div></div><div id="media" class="stack"></div></div>`;
  $('#folderForm').onsubmit = async (e) => {
    e.preventDefault();
    const path = $('#root').value.trim();
    if (!path) return;
    $('#media').innerHTML = loading('Reading videos…');
    await loadLibrary(path);
    if (current === 'library') screens.library();
  };
  $('#libSearch').oninput = (e) => {
    libSearch = e.target.value;
    mediaGrid('lib');
  };
  if (!libraryReady) $('#media').innerHTML = loading('Loading library…');
  else if (libError) $('#media').innerHTML = empty('Library unavailable', libError);
  else mediaGrid('lib');
};
changes.order = (v) => {
  libraryOrder = v;
  mediaGrid('lib');
};
screens.download = () => {
  page.innerHTML =
    heading('Download', button('pasteLinks','Paste multiple links','list-video','secondary')+button('openBatch','Batch upload','cloud-upload','primary')) +
    `<div class="stack"><form class="panel" id="fetchForm"><div class="downloadInputs"><label>YouTube link<input id="url" required type="url" aria-label="YouTube URL" value="${esc(downloadUrl)}" placeholder="Paste a YouTube channel, playlist or video URL"></label>${field('Save folder', 'output', outputDir || root, 'required')}<button class="primary" ${scanning ? 'disabled' : ''}>${icon('search')} Fetch videos</button></div>
  <div class="downloadExtras"><div class="flow">${[
    ['thumb', 'Thumbnails'],
    ['subs', 'Subtitles'],
    ['json', 'Full JSON'],
    ['reuse', 'Reuse existing'],
    ['comments', 'Comments'],
  ]
    .map(
      ([id, name]) =>
        `<label class="row"><input type="checkbox" id="${id}" ${downloadOptions[id] ? 'checked' : ''}>${name}</label>`,
    )
    .join(
      '',
    )}</div><div class="actions"><details class="downloadHelp"><summary aria-label="Backup details" title="Backup details">${icon('info')}</summary><p>Each video gets a folder with metadata, description and tags. Full JSON saves the original YouTube data. Reuse existing skips completed downloads. Extras depend on availability. Only back up videos you own or have permission to download.</p></details><small id="freeStorage"></small>${button('checkArchive','Check folders','folder-open','text')}</div></div></form><section id="archiveResults" class="panel stack" hidden></section><div id="media" class="stack"></div></div>`;
  updateTransfers();
  if (scanning) $('#media').innerHTML = loading('Scanning YouTube…');
  else if (downloads.length) mediaGrid('dl');
  else $('#media').innerHTML = empty('Your video selection will appear here',
    'Fetch a channel, playlist or video, then choose which files to back up.',
    button('go', 'Browse local videos', 'folder-open', 'secondary', 'library'), 'folder-down');
  $('#fetchForm').oninput = (e) => {
    const field = e.target;
    if (field.id === 'url') downloadUrl = field.value;
    else if (field.id === 'output') outputDir = field.value;
    else if (Object.hasOwn(downloadOptions, field.id)) downloadOptions[field.id] = field.checked;
  };
  $('#fetchForm').onsubmit = async (e) => {
    e.preventDefault();
    if (scanning) return;
    downloadUrl = $('#url').value.trim();
    outputDir = $('#output').value;
    scanning = true;
    selectedDl.clear();
    downloads = [];
    dlTab = 'all';
    $('#fetchForm button').disabled = true;
    $('#media').innerHTML = loading('Scanning YouTube…');
    try {
      const data = await api('channel_videos', { url: downloadUrl });
      downloads = data.videos;
      if (current === 'download') mediaGrid('dl');
    } catch (err) {
      if (current === 'download') $('#media').innerHTML = empty('Scan failed', err.message);
    } finally {
      scanning = false;
      if ($('#fetchForm button')) $('#fetchForm button').disabled = false;
    }
  };
};
actions.downloadSelected = async () => {
  if (!selectedDl.size) throw Error('Select at least one video.');
  await startDownloads([...selectedDl].map(v=>v.url));
  selectedDl.clear();
  mediaGrid('dl');
};
async function startDownloads(urls) {
  outputDir = $('#output').value.trim();
  if (!outputDir) throw Error('Enter a save folder.');
  const body = {urls, output_dir:outputDir};
  for (const k of Object.keys(downloadOptions)) body[k] = $('#' + k).checked;
  const job=await api('download_selected', body);
  toast(job.position>1?'Download queued · '+job.position:'Starting download');
  root = job.root || outputDir;
  setDock(true);
  poll();
};
const categories={
  1:'Film & animation',2:'Autos & vehicles',10:'Music',15:'Pets & animals',17:'Sports',19:'Travel & events',
  20:'Gaming',22:'People & blogs',23:'Comedy',24:'Entertainment',25:'News & politics',26:'How-to & style',
  27:'Education',28:'Science & technology',29:'Nonprofits & activism'
};
const audiences={default:'Use channel setting',kids:'Made for kids',general:'Not made for kids'};
const uploadOptions = (
  batch = false,
) => `<label>Upload channel<select id="destination">${options({'':'Main YouTube channel',...uploadAccounts},'')}</select></label><div class="cols three"><label>Format<select id="upload_type">${options({auto:'Auto · by video type', ...mediaFormats}, batch ? 'auto' : uploadDraft.upload_type)}</select></label><label>Visibility<select id="privacy">${options({ unlisted: 'Unlisted', private: 'Private', public: 'Public' }, batch ? 'unlisted' : uploadDraft.privacy)}</select></label>
  ${field(batch ? 'Schedule first publication (optional)' : 'Publish at (optional)', 'schedule', batch ? '' : uploadDraft.schedule, '', 'datetime-local')}</div><p class="small">Scheduled uploads stay private until YouTube publishes them publicly. Times use ${esc(Intl.DateTimeFormat().resolvedOptions().timeZone)}.</p>
  <p class="small framingNote">Shorts use 9:16 and videos use 16:9. A blurred background fills extra space without cropping your upload.</p>
  <div class="cols three">
  <label>Category<select id="category">${options(categories,batch?'22':uploadDraft.category||'22')}</select></label>
  <label>Audience<select id="audience">${options(audiences,batch?'default':uploadDraft.audience||'default')}</select></label>
  <label>Notify subscribers<select id="notify">${options({yes:'Yes',no:'No'},batch?'yes':uploadDraft.notify||'yes')}</select></label>
  </div>
  ${batch ? `<p id="timing">Upload immediately · One video at a time, with no delay.</p><label hidden>Time between scheduled publications<select id="interval">${options({ 1: '1 hour', 6: '6 hours', 12: '12 hours', 24: '1 day', 48: '2 days' }, 24)}</select></label>` : ''}`;
actions.prepare = (id) => {
  const v = getVideo(id);
  uploadDraft = { upload_type:mediaKind(v), folder: v.folder, title: v.title, description: v.description, tags: v.tags };
  go('upload');
};
function updateVideoOptions() {
  const el = $('#videoSelect');
  el.innerHTML = options(
    {
      '-1': 'Select a library video',
      ...Object.fromEntries(library.map((v, i) => [i, v.title])),
    },
    library.findIndex((v) => v.folder === uploadDraft.folder),
  );
}
function readUpload() {
  for (const key of ['destination','title', 'description', 'folder', 'tags', 'privacy', 'upload_type', 'schedule','category','audience','notify'])
    uploadDraft[key] = $('#' + key).value;
  updateUploadPreview();
}
function updateUploadPreview(){
  const panel=$('#uploadPreview');
  if(!panel)return;
  const v=library.find(v=>v.folder===$('#folder').value);
  const src=v&&thumbnail(v);
  const format=$('#upload_type').value;
  const label=format==='auto'&&v?mediaFormats[mediaKind(v)]:mediaFormats[format]||'Auto format';
  const title=$('#title').value.trim()||v?.title||'Choose a video to preview';
  const image=src?`<img src="${esc(src)}" alt="">`:icon('circle-play');
  panel.innerHTML=`<div class="uploadCover">${image}</div><div><small>${esc(label)}${v?.duration?' · '+durationText(v.duration):''}</small><strong>${esc(title)}</strong>
    <small>${v?esc(v.channel||'Local video'):'Select a library video or enter its folder.'}</small></div>`;
  for(const id of ['title','description','tags']){
    const field=$('#'+id),count=$('#'+id+'Count');
    const bytes=id==='description';
    const size=bytes?new TextEncoder().encode(field.value).length:field.value.length;
    count.textContent=fmt(size)+' / '+fmt(field.maxLength)+(bytes?' bytes':'');
    count.classList.toggle('red',size>field.maxLength);
    field.setCustomValidity(size>field.maxLength?'Shorten this field before uploading.':'');
  }
  const scheduled=!!$('#schedule').value;
  const visibility=$('#privacy');
  if(scheduled&&!visibility.disabled){
    visibility.dataset.immediate=visibility.value;
    visibility.value='private';
  }else if(!scheduled&&visibility.disabled){
    visibility.value=visibility.dataset.immediate||'unlisted';
  }
  visibility.disabled=scheduled;
  uploadDraft.privacy=scheduled?visibility.dataset.immediate:visibility.value;
  $('#timingSummary').textContent=scheduled?'Private until public release · '+new Date($('#schedule').value).toLocaleString():'Upload immediately · '+$('#privacy').selectedOptions[0].textContent;
  $('#clearTime').hidden=!scheduled;
}
actions.clearTime=()=>{$('#schedule').value='';readUpload();};
function uploadText(id,label,rows,max){
  return `<label class="uploadText"><span class="split">${label}<small id="${id}Count"></small></span>
    ${rows?`<textarea id="${id}" rows="${rows}" maxlength="${max}">${esc(uploadDraft[id])}</textarea>`:
    `<input id="${id}" maxlength="${max}" required value="${esc(uploadDraft[id])}">`}</label>`;
}
screens.upload = () => {
  page.innerHTML =
    heading('Upload & schedule', importButton(true) + button('openBatch', 'Batch upload', 'list-video', 'primary')) +
    `<section class="panel stack" id="uploadResults" hidden></section><form id="uploadForm" class="uploadGrid">
  <section class="panel stack uploadDetails"><h2>${icon('pencil-line')} Video details</h2>
  <div id="uploadPreview"></div>
  <div class="cols"><label>Choose from library<select id="videoSelect"></select></label>
  ${field('Video folder', 'folder', uploadDraft.folder, 'required placeholder="Folder inside the current library"')}</div>
  ${uploadText('title','Title',0,100)}${uploadText('description','Description',7,5000)}${uploadText('tags','Tags (comma-separated)',2,500)}</section>
  <section class="panel stack uploadSide"><h2>${icon('cloud-upload')} Publishing</h2>${uploadOptions()}
  <div class="split wrap timingBox"><span id="timingSummary"></span><button id="clearTime" type="button" data-action="clearTime" class="text">Clear schedule</button></div>
  <button class="primary wide">${icon('cloud-upload')} Review upload</button></section></form>`;
  updateVideoOptions();
  if(uploadDraft.destination && uploadAccounts[uploadDraft.destination])$('#destination').value=uploadDraft.destination;
  updateUploadPreview();
  updateTransfers();
  $('#uploadForm').oninput = readUpload;
  $('#uploadForm').onsubmit = (e) => {
    e.preventDefault();
    readUpload();
    review(false);
  };
};
changes.videoSelect = (i) => {
  const v = library[i];
  $('#folder').value = v?.folder || '';
  if (v) {
    for (const k of ['title', 'description', 'tags']) $('#' + k).value = v[k] || '';
    $('#upload_type').value = mediaKind(v);
    $('#schedule').value = '';
  }
  readUpload();
};
actions.batch = () => {
  if (!selectedLib.size) throw Error('Select at least one video.');
  openBatchEditor([...selectedLib]);
};
actions.reviewBatch = () => review(true);
let pendingUpload;
function review(batch) {
  const value = key => $('#'+(batch?'batch_':'')+key).value;
  const schedule=value('schedule'),privacy=value('privacy'),upload_type=value('upload_type');
  const videos=batch?reviewBatchRows():[uploadDraft];
  if (schedule && new Date(schedule) <= new Date()) {
    fail(Error('Choose a future publication time.'));
    return;
  }
  const timestamp = schedule ? new Date(schedule).toISOString() : '';
  const body = batch
    ? {
        folders: videos.map(v=>v.folder), details:videos,
        schedule_start: timestamp,
        interval_hours: schedule ? +value('interval') : 0,
      }
    : {
        folder: uploadDraft.folder,
        title: uploadDraft.title,
        tags: uploadDraft.tags,
        description: uploadDraft.description,
        schedule_at: timestamp,
      };
  const publishing={destination:value('destination'),category:value('category'), audience:value('audience'), notify:value('notify')==='yes'};
  pendingUpload = { path: batch ? 'upload_batch' : 'upload', body: { ...body, privacy, upload_type, publishing } };

  const formatFor = v => {
    if(upload_type!=='auto') return mediaFormats[upload_type];
    if(batch)return mediaFormats[v.format];
    const source=library.find(item=>item.folder===v.folder);
    return source ? mediaFormats[mediaKind(source)] : 'Auto · by video type';
  };
  const titles=videos.map((v,i)=>`<li><small>${formatFor(v)}</small>${schedule && batch ? '<small>'+esc(new Date(Date.parse(timestamp)+3600000*i*body.interval_hours).toLocaleString())+'</small>':''}<details><summary>${esc(v.title)}</summary><p>${esc(v.description)}</p><small>${esc(v.tags)}</small></details></li>`);
  dialog(
    'Confirm upload',
    `<p>Upload to <b>${esc(uploadAccounts[publishing.destination]||'Main YouTube channel')}</b> · ${schedule?'Scheduled':'Immediately, one at a time'}</p><p>${schedule ? 'Public from ' + esc(new Date(schedule).toLocaleString()) + (batch ? ' · every ' + body.interval_hours + ' hours' : '') : 'Visibility · ' + esc(privacy)} · ${batch && upload_type==='auto'?'Format by video type':formatFor(videos[0])}</p>
    <p>${esc(categories[publishing.category])} · ${esc(audiences[publishing.audience])} · Notifications ${publishing.notify?'on':'off'}</p><ol>${titles.join('')}</ol><p>Confirm you have the rights to publish these videos to the signed-in YouTube channel.</p><div class="actions">${button('confirmUpload', schedule ? 'Schedule on YouTube' : 'Upload to YouTube', 'cloud-upload', 'primary')}${batch?button('backToBatch','Back to batch'):button('close', 'Cancel')}</div>`,
  );
}
actions.confirmUpload = async (_, btn) => {
  btn.disabled = true;
  try {
    const job=await api(pendingUpload.path, pendingUpload.body);
    toast(job.position>1?'Upload queued · '+job.position:'Starting upload');
    modal.close();
    if(pendingUpload.path==='upload_batch')go('upload');
    setDock(true);
    poll();
  } finally {
    btn.disabled = false;
  }
};
screens.activity = () => {
  page.innerHTML = heading('Activity', button('clearLog', 'Clear log', 'trash-2', 'secondary dangerText') + button('copyLog', 'Copy log', 'copy')) + '<div class="stack"><div class="pipelineGrid" id="pipelines"></div><section class="panel stack" id="log"></section></div>';
  showStatus();
};
actions.clearLog = () =>
  confirmDelete('Clear the activity log?', '<p>Past messages are removed from this screen. Running transfers continue and keep reporting here.</p>', 'Clear log', async () => {
    await api('activity/clear', {});
    statusData = await api('status');
    syncDock();
    showStatus();
  });
actions.copyLog = () => actions.copy((statusData.logs || []).join('\n'));
function pipelineStatus(kind,name,ic) {
  const active=statusData.jobs?.[kind];
  const job=active || statusData.completed?.[kind];
  const state=active?'Running':job?.errors?'Check errors':job?'Finished':'Idle';
  return `<section class="panel stack pipeline"><div class="split"><h3 class="row">${icon(ic)}${name}</h3>
    <small class="${job?.errors?'red':''}">${state}</small></div>
    <progress max="100" value="${job?.progress||0}"></progress>
    <p>${esc(job?.status_text || 'Ready')}</p>
    ${job?.prefetch?'<small>'+esc(job.prefetch)+'</small>':''}
    ${job?.last_error?'<small class="red">'+esc(job.last_error)+'</small>':''}
    ${active?.queued?'<small>'+active.queued+' more queued</small>':''}</section>`;
}
function showStatus() {
  if (!$('#log')) return;
  const log = $('#log .log');
  const stamp = JSON.stringify([statusData.status_text, statusData.progress, statusData.jobs, statusData.completed, statusData.logs]);
  if ($('#log').lastStamp === stamp) return;
  $('#log').lastStamp = stamp;
  $('#pipelines').innerHTML = pipelineStatus('download','Downloads','download')+
    pipelineStatus('shorts','Shorts','clapperboard')+pipelineStatus('upload','Uploads','cloud-upload');
  const priorScroll = log && log.scrollHeight - log.scrollTop - log.clientHeight > 12 ? log.scrollTop : null;
  $('#log').innerHTML =
    `<div class="split"><h2>${esc(statusData.status_text || 'Ready')}</h2><span>${statusData.progress || 0}%</span></div><progress value="${statusData.progress || 0}" max="100"></progress><pre class="log">${esc((statusData.logs || []).join('\n'))}</pre>`;
  $('#log .log').scrollTop = priorScroll ?? $('#log .log').scrollHeight;
}
let polling=false;
async function poll() {
  if (polling) return;
  polling=true;
  try {
    const previous=statusData;
    statusData=await api('status');
    if(current==='recommend')syncRecJobs();
    if (serverDown) {
      serverDown=false;
      toast('Reconnected to TubeScope');
      if (!modal.open && screens[current]) screens[current]();
    }
    $('.bell').classList.toggle('busy',statusData.busy);
    if(!root || (previous.backup_dir && previous.backup_dir!==statusData.backup_dir)) {
      root=statusData.backup_dir;
      if ($('#root') && !$('#root').value) $('#root').value=root;
      if ($('#output') && !$('#output').value) $('#output').value=root;
    }
    syncDock();
    if(current==='activity')showStatus();
    if((previous.revision||0)!==(statusData.revision||0) || (previous.backup_dir && previous.backup_dir!==statusData.backup_dir)) {
      await loadLibrary();
      if(current==='library')mediaGrid('lib');
      if(current==='shorts')showSources();
      if($('#batchEditor') && modal.open)batchChoices();
      if(current==='dashboard')screens.dashboard();
      if(current==='upload' && $('#videoSelect'))updateVideoOptions();
    }
    if (JSON.stringify(previous.upload_folders)!==JSON.stringify(statusData.upload_folders)) {
      for (const folder of statusData.upload_folders||[])clipSelection.delete(folder);
      if(current==='shorts')renderClips();
    }
    updateTransfers();
    syncClips();
    for(const [kind,job] of Object.entries(statusData.completed||{})) {
      if(!previous.backup_dir || job.id===previous.completed?.[kind]?.id)continue;
      if(kind==='upload') {
        liveReads.delete('youtube?mine=1');
        if(current==='live')updateLive();
      }
      if(job.errors)toast(job.last_error+' · See Activity');
      else if(kind!=='shorts')toast(job.status_text);
    }
  } catch(error) {
    console.error(error);
    serverDown = true;
    syncDock(true);
  } finally { polling=false; }
}
let serverDown = false;
screens.settings = async () => {
  page.innerHTML =
    heading('Settings') +
    '<div class="stack draft" id="settings">' +
    loading('Checking local settings…') +
    '</div>';
  const el = $('#settings');
  try {
    auth = await api('overview');
  } catch (e) {
    el.innerHTML = empty('Settings unavailable', e.message);
    return;
  }
  if (!el.isConnected) return;
  loadDestinations().catch(fail);
  el.innerHTML = `<div class="panel stack"><div class="split wrap"><h2>YouTube account</h2><span class="pill neutral">${auth.has_token ? 'Login saved' : auth.has_api_key ? 'API key saved' : 'Not connected'}</span></div>
  <p>Connect a YouTube channel to upload, see your channel stats and use Analytics. For trending videos and video search only, a free YouTube API key is enough: put it in <code>tubescope.config.json</code> and restart (see README). Google Trends and keyword suggestions work without either.</p>
  ${!auth.has_token && auth.has_api_key ? '<small>YouTube API key saved · Trending videos and search work. Connect YouTube only when you want to upload.</small>' : ''}
  <div class="actions">${button('connect', auth.has_token ? 'Verify channel' : 'Connect YouTube', 'log-in', 'primary')}${auth.has_token ? button('resetLogin', 'Switch channel', 'refresh-cw') : ''}</div><div id="accountResult"></div><h3>Additional upload channels</h3><div id="extraAccounts"></div>
  <label>Desktop OAuth JSON (optional)<input type="file" id="extraClient" accept=".json,application/json"></label>
  <small>Choose a new project’s JSON for this channel, or leave blank to use the main client.</small>${button("addDestination","Add upload channel","plus")}<div id="destinationStatus" role="status" hidden></div><small>Choose another Google or Brand Account. Your main channel stays connected.</small>
  <h3 class="separator">YouTube Analytics</h3>
  <p>${auth.analytics?'Read-only reporting permission saved.':'Enable YouTube Analytics API for your Google Cloud project, then grant read-only reporting access on your connected channel.'}</p>
  <div class="actions">${auth.analytics ? button('openGrowth','View reports','chart-column') : button('analyticsConsent','Connect Analytics','log-in')}
  ${link('https://console.cloud.google.com/apis/library/youtubeanalytics.googleapis.com','YouTube Analytics API')}</div>
  <h3 class="separator">Google desktop OAuth client</h3><p>${auth.has_secrets ? 'A client is configured. Upload a new JSON file only to replace it.' : 'Choose your Desktop App client JSON file from Google Cloud.'}</p><input type="file" id="secrets" aria-label="OAuth client JSON" accept=".json"><div class="actions">${button('storeClient', 'Save client', 'save')}${link('https://console.cloud.google.com/apis/credentials', 'Google Cloud')}</div></div>
  <div class="panel stack"><div class="split wrap"><h2>Research defaults</h2>${button('engines', 'How the tools work', 'info', 'text')}</div><div class="actions">${geoPicker()}${select('language', 'Suggestion language', languages, lang, 'languages')}</div><p>Bookmarks and preferences are stored in this browser. Trends use a local ten-minute cache.</p></div>
  <div class="panel stack tight" id="cleanup"><h2>Storage & cleanup</h2>${cleanupRows()}</div>`;
};
function cleanupRows() {
  const niche = nicheTopics().length;
  const row = (title, text, act, label, count = 1) =>
    `<div class="cleanRow"><div class="fill"><strong>${esc(title)}</strong><small>${esc(text)}</small></div>${button(act, label, 'trash-2', 'secondary dangerText' + (count ? '' : ' disabledLook'))}</div>`;
  return [
    row('Bookmarks', saved.length + (saved.length === 1 ? ' saved trend or keyword' : ' saved trends and keywords'), 'clearSaved', 'Delete all', saved.length),
    row('Niche topics', niche ? nicheTopics().join(', ') : 'No niche topics saved', 'clearNiche', 'Remove all', niche),
    row('Research cache', 'Saved Google Trends readings and interest charts. They reload on the next visit.', 'clearResearch', 'Clear cache'),
    row('Activity log', 'Messages from downloads, uploads and clip jobs', 'clearLog', 'Clear log'),
    `<p class="small">Downloaded videos and Shorts clips are deleted from Video library and Shorts studio. Confirmed deletion permanently removes the local files and cannot be undone.</p>`,
  ].join('');
}
const refreshCleanup = () => {
  if ($('#cleanup')) $('#cleanup').innerHTML = '<h2>Storage & cleanup</h2>' + cleanupRows();
};
actions.clearNiche = () =>
  confirmDelete('Remove all niche topics?', '<p>Trending in my niche will be empty until you add topics again.</p>', 'Remove all', () => {
    localStorage.niche = '[]';
    nicheMode = false;
    refreshCleanup();
    toast('Niche topics removed');
  });
actions.clearResearch = () =>
  confirmDelete('Clear the research cache?', '<p>Saved Google Trends readings and interest charts are removed. Trend arrows restart from the next reading.</p>', 'Clear cache', async () => {
    const result = await api('research/cache/clear', {});
    liveReads.clear();
    clearResearch();
    trends = trendGeo = undefined;
    if(!imported)keyData=null;
    toast(`Research cache cleared · ${result.removed} ${result.removed === 1 ? 'file' : 'files'}`);
  });
actions.connect = async (_, btn) => {
  btn.disabled = true;
  $('#accountResult').textContent = 'Checking Google sign-in…';
  try {
    const data = await api('connect', {});
    clearChannelData();
    await screens.settings();
    $('#accountResult').textContent = 'Connected to ' + data.channel;
  } catch (e) {
    if ($('#accountResult')) $('#accountResult').textContent = e.message;
  } finally {
    btn.disabled = false;
  }
};
actions.resetLogin = () =>
  dialog(
    'Clear saved login?',
    `<p>This removes the local YouTube token. Sign in again to switch channels.</p>${button('clearToken', 'Clear saved login', 'trash-2', 'primary')}`,
  );
actions.clearToken = async () => {
  await api('settings/reset_token', {});
  clearChannelData();
  modal.close();
  screens.settings();
};
actions.storeClient = async () => {
  const file = $('#secrets').files[0];
  if (!file) throw Error('Choose your OAuth client file.');
  const body = new FormData();
  body.append('file', file);
  await api('settings/secrets', body);
  toast('OAuth client saved');
  screens.settings();
};

let uploadAccounts={};
async function loadDestinations(){
  uploadAccounts=(await api('upload_accounts')).accounts;
  for(const field of $$('#destination,#batch_destination')){
    const previous=field.value;
    field.innerHTML=options({'':'Main YouTube channel',...uploadAccounts},previous);
  }
  if($('#extraAccounts'))$('#extraAccounts').innerHTML=Object.entries(uploadAccounts).map(([id,title])=>
    `<div class="split"><b>${esc(title)}</b>${button('removeDestination','Disconnect','','secondary',id)}</div>`).join('');
}
const destinationParams=new URLSearchParams(location.search);
const returningDestination=destinationParams.has('state')&&(destinationParams.has('code')||destinationParams.has('error'));
if(returningDestination)history.replaceState(null,'','/#settings');
document.addEventListener('DOMContentLoaded',async()=>{
  if(returningDestination){
    dialog('YouTube channel',loading('Checking your YouTube channel…'));
    try{
      const result=await api('upload_signin',Object.fromEntries(destinationParams));
      dialog('Channel connected','<p>'+esc(result.channel)+' is ready for uploads.</p>'+button('go','Upload & schedule','cloud-upload','primary','upload'));
    }catch(error){dialog('Channel connection failed','<p>'+esc(error.message)+'</p>'+button('close','Back to Settings'));}
    destinationParams.delete('code');
  }
  await loadDestinations().catch(fail);
});
actions.addDestination=async(_,btn)=>{
  btn.disabled=true;
  const status=$('#destinationStatus');
  status.hidden=false;
  status.textContent='Preparing secure Google sign-in…';

  try{
    const file=$('#extraClient').files[0];
    const body={action:'add'};
    if(file){
      try{
        if(file.size>65536)throw Error();
        const {installed}=JSON.parse(await file.text());
        if(!installed?.client_id||!installed.client_secret)throw Error();
        body.desktop={client_id:installed.client_id,client_secret:installed.client_secret};
      }catch{throw Error('Select the Desktop app JSON downloaded from Google Cloud.');}
    }
    body.redirect=true;
    const {url}=await api('upload_accounts',body);
    if(new URL(url).origin!=='https://accounts.google.com')throw Error('Unexpected sign-in URL.');
    status.innerHTML=link(url,'Continue with Google');
    location.assign(url);
  }catch(error){
    status.textContent=error.message+' Select Add upload channel to try again.';
  }finally{btn.disabled=false;}
};
actions.removeDestination=async id=>{
  if(!confirm('Disconnect '+uploadAccounts[id]+' from TubeScope uploads?'))return;
  await api('upload_accounts',{action:'remove',id});
  await loadDestinations();
};

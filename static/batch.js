'use strict';

let batchRows=[];
function appendBatch(items) {
  const seen=new Set(batchRows.map(v=>v.folder));
  for(const item of items) {
    if(!item?.folder || !readyForUpload(item) || seen.has(item.folder))continue;
    batchRows.push({folder:item.folder,title:item.title||'',description:item.description||'',
                    tags:item.tags||'',roi_id:item.roi_id,credit:item.credit,destination:item.destination,format:mediaKind(item),thumbnail:thumbnail(item)});
    seen.add(item.folder);
  }
}
function batchChoices() {
  const picker=$('#batchChoices');
  if(!picker)return;
  const available=library.filter(v=>readyForUpload(v) && !batchRows.some(row=>row.folder===v.folder));
  picker.innerHTML=available.length?
    `<details ${batchRows.length?"":"open"}><summary>Choose from library · ${available.length} available</summary>
       <div class="batchLibrary">${available.map(v=>`<label class="row"><input type="checkbox" value="${esc(v.folder)}">
          <span>${esc(v.title)}<small>${mediaFormats[mediaKind(v)]}</small></span></label>`).join('')}</div>
       <div class="actions">${button('addBatchSelected','Add selected','plus','secondary')}${button('addBatchAll','Add all','','text')}</div></details>`:
    `<small>${batchRows.length?'All available videos added.':'Import files or make clips to start a batch.'}</small>`;
}
function drawBatch() {
  if(!$('#batchRows'))return;
  batchChoices();
  $('#batchCount').textContent=batchRows.length+(batchRows.length===1?' video':' videos')+' · Uploads run in order';
  $('#batchReview').disabled=!batchRows.length || importing;
  $('#batchRows').innerHTML=batchRows.map((row,index)=>`<article class="batchItem" data-index="${index}">
    ${row.destination?`<small>To ${esc(row.destination)} · ${row.credit?'Keep the source credit':'Review reuse permission'}</small>`:''}
    <div class="batchMain"><div class="batchIndex"><b>${index+1}</b>${row.thumbnail?`<img loading="lazy" alt="" src="${esc(row.thumbnail)}">`:''}</div><div class="stack tight">
      <input aria-label="Title for video ${index+1}" data-field="title" maxlength="100" required value="${esc(row.title)}">
      <select aria-label="Format for video ${index+1}" data-field="format">${options(mediaFormats,row.format)}</select>
    </div><div class="actions">${index?ib('batchUp','Move up','arrow-up',index):''}
      ${index<batchRows.length-1?ib('batchDown','Move down','arrow-down',index):''}
      ${ib('batchRemove','Remove from batch','x',index)}</div></div>
    <details><summary>Description and tags</summary>
      <label>Description<textarea rows="3" data-field="description" maxlength="5000">${esc(row.description)}</textarea></label>
      <label>Tags <input data-field="tags" maxlength="500" value="${esc(row.tags)}" placeholder="Comma-separated tags"></label></details>
    </article>`).join('');
  applyBatchFormat();
}
function applyBatchFormat() {
  const forced=$('#batch_upload_type')?.value;
  for(const field of $$('#batchRows [data-field="format"]')) {
    field.disabled=forced!=='auto';
    field.value=field.disabled?forced:batchRows[field.closest('[data-index]').dataset.index].format;
  }
}
changes.batch_upload_type=applyBatchFormat;
actions.addBatchSelected=()=>{
  const selected=new Set($$('#batchChoices input:checked').map(el=>el.value));
  if(!selected.size)throw Error('Choose videos to add.');
  appendBatch(library.filter(item=>selected.has(item.folder)));
  drawBatch();
};
actions.addBatchAll=()=>{appendBatch(library);drawBatch();};
function moveBatch(index,delta) {
  const to=Number(index)+delta;
  if(to<0 || to>=batchRows.length)return;
  const [row]=batchRows.splice(Number(index),1);
  batchRows.splice(to,0,row);
  drawBatch();
}
actions.batchUp=i=>moveBatch(i,-1);
actions.batchDown=i=>moveBatch(i,1);
actions.batchRemove=i=>{batchRows.splice(Number(i),1);drawBatch();};
actions.openBatch=()=>openBatchEditor([]);
function openBatchEditor(items,previous) {
  if(!previous){batchRows=[];appendBatch(items);}
  // Prefix these controls because the single upload form may be open behind the dialog.
  const settings=uploadOptions(true).replaceAll('id="','id="batch_').replace('Auto · by video type','Use each video’s format');
  dialog('Batch upload',`<section id="batchEditor" class="stack">
    <div class="split wrap"><h3 id="batchCount"></h3>${button('importVideo','Import files','folder-open','secondary','batch')}</div>
    <div id="batchChoices"></div><div id="batchRows"></div>
    <h3>Publishing settings</h3>${settings}
    <div class="split wrap"><small>Nothing uploads until you confirm.</small>
      <button type="button" class="primary" id="batchReview" data-action="reviewBatch">Review batch</button></div></section>`);
  if(previous)for(const [id,value] of Object.entries(previous))$('#batch_'+id).value=value;
  $('#batchRows').oninput=e=>{
    const key=e.target.dataset.field;
    if(key)batchRows[e.target.closest('[data-index]').dataset.index][key]=e.target.value;
  };
  const timing=()=>{
    const scheduled=!!$('#batch_schedule').value;
    $('#batch_interval').parentElement.hidden=!scheduled;
    $('#batch_timing').hidden=scheduled;
  };
  $('#batch_schedule').oninput=timing;
  timing();
  drawBatch();
}
let previousBatchSettings;
actions.backToBatch=()=>openBatchEditor([],previousBatchSettings);
function reviewBatchRows() {
  if(!batchRows.length || importing)throw Error('Add your files and wait for imports to finish.');
  previousBatchSettings=Object.fromEntries(['destination','upload_type','privacy','schedule','category','audience','notify','interval']
    .map(k=>[k,$('#batch_'+k).value]));
  return batchRows.map(({folder,title,description,tags,format,roi_id,credit},index)=>{
    if(credit&&!description.includes(credit))throw Error('Keep the source credit for video '+(index+1)+'.');
    title=title.trim();
    if(!title || title.length>100 || /[<>]/.test(title+description) ||
       new TextEncoder().encode(description).length>5000 || tags.length>500)
      throw Error('Video '+(index+1)+' needs a valid title, description up to 5,000 bytes and tags up to 500 characters. Remove angle brackets.');
    if(!library.some(v=>v.folder===folder && readyForUpload(v)))
      throw Error('Video '+(index+1)+' is unavailable or already queued. Remove it before continuing.');
    return {folder,title,description,tags,roi_id,format:previousBatchSettings.upload_type==='auto'?format:previousBatchSettings.upload_type};
  });
}

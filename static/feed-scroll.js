'use strict';

// Native scrolling works independently of autoplay. Keep scroll positions across refreshes.
const FeedScroll=(()=>{
  const state=new Map(), running=new Map();
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const auto=key=>localStorage['autoScroll.'+key]==='on';
  const label=key=>auto(key)?'Pause':'Auto-scroll';
  function controls(key) {
    return `<div class="feedTools" data-tools="${key}">
      <button type="button" data-action="feedToggle" data-value="${key}" aria-pressed="${auto(key)}">${label(key)}</button>
      ${ib('feedPrev','Previous rows','chevron-down',key,'previous')}
      ${ib('feedNext','Next rows','chevron-down',key)}</div>`;
  }
  function move(key,step,automatic=false) {
    const box=running.get(key)?.box;
    if(!box || !box.isConnected)return;
    const limit=box.scrollHeight-box.clientHeight;
    if(limit<2)return;
    const row=box.querySelector('.trendrow,li,tbody tr');
    const size=row?.offsetHeight || 52;
    const amount=automatic?size:Math.max(1,Math.floor(box.clientHeight/size)-1)*size;
    const wrap=step>0?box.scrollTop>=limit-1:box.scrollTop<=1;
    const top=wrap?(step>0?0:limit):box.scrollTop+step*amount;
    box.scrollTo({top,behavior:wrap||reduced.matches?'instant':'smooth'});
  }
  function detach(key) {
    const old=running.get(key);
    if(!old)return;
    clearInterval(old.timer);
    old.observer.disconnect();
    running.delete(key);
  }
  function attach(key,box,name,context='') {
    detach(key);
    const tools=document.querySelector(`[data-tools="${key}"]`);
    if(!tools || !box){if(tools)tools.hidden=true;return;}
    box.classList.add('feedViewport');
    box.setAttribute('aria-label',name);
    box.tabIndex=0;
    const previous=state.get(key);
    if(previous?.context===context)box.scrollTop=previous.top;
    const entry={context,top:box.scrollTop};
    state.set(key,entry);
    let manualUntil=0;
    const interrupt=()=>manualUntil=Date.now()+7000;
    for(const ev of ['wheel','touchstart','pointerdown','keydown']) box.addEventListener(ev,interrupt,{passive:true});
    box.addEventListener('scroll',()=>entry.top=box.scrollTop,{passive:true});
    const observer=new ResizeObserver(()=>tools.hidden=box.scrollHeight<=box.clientHeight+1);
    observer.observe(box);
    const timer=setInterval(()=>{
      if(!box.isConnected){detach(key);return;}
      if(!auto(key)||document.hidden||modal.open||tools.hidden||Date.now()<manualUntil||
         box.matches(':hover, :focus-within'))return;
      const rect=box.getBoundingClientRect();
      if(rect.bottom<100 || rect.top>innerHeight-90)return;
      move(key,1,true);
    },3200);
    running.set(key,{observer,timer,box});
  }
  actions.feedToggle=(key,btn)=>{
    localStorage['autoScroll.'+key]=auto(key)?'off':'on';
    btn.setAttribute('aria-pressed',String(auto(key)));
    btn.textContent=label(key);
  };
  actions.feedPrev=key=>move(key,-1);
  actions.feedNext=key=>move(key,1);
  return {controls,attach};
})();

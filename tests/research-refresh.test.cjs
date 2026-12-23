// Exercise the tab-only research cache and clock without contacting Google.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

function setup(api) {
  const app = vm.createContext({
    api,
    pools: {},
    actions: {},
    changes: {},
    screens: {},
    localStorage: {},
    document: { addEventListener() {}, hidden: false },
    window: { addEventListener() {} },
    innerWidth: 1280,
    current: 'live',
    modal: { open: false },
    $: () => ({ value: '' }),
    setTimeout: (fn, ms) => {
      app.fn = fn;
      app.ms = ms;
    },
    clearTimeout: () => {},
    $$: () => [],
    toast: () => {},
  });
  vm.runInContext(readFileSync(join(__dirname, '../static/live.js'), 'utf8'), app);
  return app;
}
test('keyword cache labels failed refreshes and never substitutes another query', async () => {
  let offline = false;
  const app = setup(async () => {
    if (offline) throw new Error('Unavailable');
    return { updated: Math.floor(Date.now() / 1000), items: [{ term: 'బంగారం ధర' }] };
  });
  const path = 'keywords?geo=IN&lang=te&q=gold';
  const data = await app.readFeed(path);
  offline = true;
  const cached = await app.readFeed(path, true);
  assert.equal(cached.updated, data.updated);
  assert.equal(cached.stale, true);
  assert.equal(cached.items[0].term, 'బంగారం ధర');
  await assert.rejects(app.readFeed('keywords?geo=GB&lang=en&q=gold'), /Unavailable/);
  offline = false;
  assert.equal((await app.readFeed(path, true)).stale, undefined);
});
test('a repeated read shares a request and results expire', async () => {
  let calls = 0;
  const app = setup(async () => ({ updated: Math.floor(Date.now() / 1000), count: ++calls }));
  const [a, b] = await Promise.all([app.readFeed('youtube?geo=IN'), app.readFeed('youtube?geo=IN')]);
  assert.equal(a.count, b.count);
  assert.equal((await app.readFeed('youtube?geo=IN')).count, 1);
  assert.equal((await app.readFeed('youtube?geo=IN', false, 0)).count, 2);
});
test('only an active research view refreshes and the switch pauses future reads', async () => {
  const app = setup(async () => ({}));
  let refreshes = 0;
  app.updateLive = async () => {
    refreshes++;
  };
  app.scheduleLiveRefresh();
  assert.equal(app.ms, 600000);
  await app.fn();
  assert.equal(refreshes, 1);
  app.document.hidden = true;
  await app.fn();
  assert.equal(refreshes, 1);
  app.document.hidden = false;
  app.actions.autoRefresh();
  await app.fn();
  assert.equal(refreshes, 1);
});

test('forced live keyword refresh updates the same cache used when filtering', async () => {
  const calls = [];
  const app = setup(async path => {
    calls.push(path);
    return {updated: Math.floor(Date.now()/1000), items:[calls.length]};
  });
  const base = 'keywords/live?geo=IN&lang=en&topics=travel';
  await app.readFeed(base);
  await app.readFeed(base,true);
  assert.equal((await app.readFeed(base)).items[0],2);
  assert.deepEqual(calls,[base,base+'&refresh=1']);
});

test('removing the selected niche updates the keyword and title seed', () => {
  const app = setup(async()=>({}));
  app.localStorage.niche = JSON.stringify(['Sports','Travel']);
  vm.runInContext("nicheMode=true; nicheSeed='Sports'; actions.niches=()=>{}; current='keywords'",app);
  app.actions.nicheRemove('Sports');
  assert.equal(vm.runInContext('seedTerm()',app),'Travel');
});

test('scroll controls move, pause on focus, wrap, and restore on a refresh', () => {
  const tools={};
  let tick, hover=false, onscroll;
  const ctx=vm.createContext({
    localStorage:{}, modal:{open:false}, actions:{}, innerHeight:800,
    document:{querySelector:()=>tools,hidden:false}, matchMedia:()=>({matches:true}),
    ResizeObserver:class {constructor(cb){this.cb=cb} observe(){this.cb()} disconnect(){}},
    setInterval:fn=>{tick=fn;return 1},clearInterval:()=>{}
  });
  vm.runInContext(readFileSync(join(__dirname,'../static/feed-scroll.js'),'utf8'),ctx);
  const box={
    isConnected:true,scrollTop:0,clientHeight:200,scrollHeight:500,
    classList:{add(){}},setAttribute(){},matches:()=>hover,
    querySelector:()=>({offsetHeight:50}),getBoundingClientRect:()=>({top:200,bottom:400}),
    addEventListener(type,fn){if(type==='scroll')onscroll=fn},
    scrollTo({top}){this.scrollTop=top;onscroll()},
  };
  ctx.box=box;
  const attach=()=>vm.runInContext("FeedScroll.attach('topics',box,'Topics','IN')",ctx);
  attach();
  ctx.actions.feedNext('topics');
  assert.equal(box.scrollTop,150);
  ctx.actions.feedToggle('topics',{setAttribute(){}});
  tick();
  assert.equal(box.scrollTop,200);
  hover=true;
  tick();
  assert.equal(box.scrollTop,200);
  hover=false;
  box.scrollTop=0;
  attach();
  assert.equal(box.scrollTop,200);
  box.scrollTop=300;
  tick();
  assert.equal(box.scrollTop,0);
});

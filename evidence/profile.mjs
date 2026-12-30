// Run after sync-static. Use the local shell and public, read-only site assets.
// node scripts/profile-next.mjs <output.ndjson> [filter] [baseline-public-apex]
import {chromium} from 'playwright';
import {appendFileSync, existsSync} from 'node:fs';
import {resolve, sep} from 'node:path';

const [out, pattern = '', baseline] = process.argv.slice(2);
if (!out) throw Error('Supply a results file');
const origin = 'https://app.apexdata.chatgpt.site/apex/';
const routes = [
  '', 'telemetry', 'telemetry?round=18&laps=ANT,LEC,RUS', 'laps?round=18', 'laps?year=2026&round=1&session=Qualifying', 'live',
  'cars', 'cars/pace', 'cars/corners', 'cars/tyres', 'cars/starts', 'cars/upgrades', 'cars/reliability',
  'season', 'season/results', 'season/results?show=calendar', 'season/weekend?year=2026&round=18','season/history',
  'drivers', 'drivers/head-to-head?a=antonelli&b=russell', 'drivers/style', 'drivers/style?a=max_verstappen',
  'drivers/teammates', 'drivers/all', 'tracks', 'tracks?round=18', 'how-it-works',
  'drivers?year=career', 'drivers/head-to-head?year=career', 'drivers/style?year=career&a=perez',
  'drivers/teammates?year=career', 'drivers/all?year=career', '?year=2027', 'season/results?year=2027',
  'laps?year=2018&round=14&session=Race', 'laps?year=2023&round=4&session=Sprint%20Shootout'
].filter(r => new RegExp(pattern).test(r));
const browser = await chromium.launch();

async function sample(path,width,build) {
  const root = resolve(build === 'before' ? baseline : 'public/apex');
  const p = await browser.newPage({viewport:{width,height:900}, isMobile:width<600, hasTouch:width<600});
  const cdp = await p.context().newCDPSession(p);
  await cdp.send('Performance.enable');
  const cpu = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.filter(m=>['TaskDuration','ScriptDuration','LayoutDuration','RecalcStyleDuration'].includes(m.name)).map(m=>[m.name,Math.round(m.value*1000)]));
  const errors=[], actions=[], misses=[];
  p.setDefaultTimeout(5000);
  p.on('pageerror',e=>errors.push(e.message));
  p.on('response',r=>{if(r.status()>=400)misses.push(r.status()+' '+r.url().replace(origin,''));});
  await p.route('**/*',r=>{
    const req=r.request(), url=req.url();
    if(req.method()!=='GET' || !url.startsWith(origin))return r.abort();
    const key=new URL(url).pathname.slice(6);
    if(req.resourceType()==='document')return r.fulfill({path:resolve(root,'index.html')});
    if(/^(next[./]|config\.js$|team-colours\.js$|assets\/data\/circuit-previews\/)/.test(key)&&resolve(root,key).startsWith(root+sep)&&existsSync(resolve(root,key)))return r.fulfill({path:resolve(root,key)});
    const asset=resolve(root,key),fallback=resolve(process.env.APEX_SHARED_DATA||resolve(process.env.USERPROFILE||process.env.HOME,'Documents/Codex/apex/assets/data'),key.slice('assets/data/'.length));
    if(asset.startsWith(root+sep)&&existsSync(asset))return r.fulfill({path:asset});
    if(key.startsWith('assets/data/')&&!key.includes('..')&&existsSync(fallback))return r.fulfill({path:fallback});
    return r.fulfill({status:404,body:'{}'});

  });
  await p.addInitScript(()=>{
    localStorage.setItem('apex-next-theme',innerWidth<600?'light':'dark');
    window.cls=0;new PerformanceObserver(l=>l.getEntries().forEach(e=>{if(!e.hadRecentInput)window.cls+=e.value})).observe({type:'layout-shift',buffered:true});
    window.slow=[];
    new PerformanceObserver(l=>window.slow.push(...l.getEntries().map(e=>[Math.round(e.startTime),Math.round(e.duration)]))).observe({type:'longtask',buffered:true});
    window.frames=()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(Math.round(performance.now())))));
  });
  const result={build,path,width,errors,misses,actions};
  try{
    const open = async () => {
    await p.goto(origin+path,{waitUntil:'domcontentloaded'});
    await p.waitForSelector('header.top h1');
    await p.waitForTimeout(120);
    await p.locator('#busy').waitFor({state:'hidden'});
    };
    await open();
    result.loadCPU = await cpu();
    Object.assign(result,await p.evaluate(()=>{
      const all=q=>[...document.querySelectorAll(q)];
      const controls=all('main button,main select,main summary,main a,main [data-go],main [role=button],main input');
      const groups={};
      for(const e of controls){
        const key=e.closest('[data-seg]')?.dataset.seg||e.dataset.pick||e.dataset.do||Object.keys(e.dataset)[0]||e.tagName;
        groups[key]=(groups[key]||0)+1;
      }
      return {heading:document.querySelector('h1').innerText,first:Math.round(performance.now()),nodes:all('main *').length,groups,overflow:document.documentElement.scrollWidth>innerWidth,
        assets:performance.getEntriesByType('resource').map(e=>[e.name.split('/apex/').pop(),e.encodedBodySize,Math.round(e.startTime),Math.round(e.duration)]),
        missing:/This page did not load|Not published yet/.test(document.querySelector('main').innerText),long:window.slow.slice()};
    }));
    // Exercise an in-app return to the same route with the in-memory caches warm.
    result.repeat=await p.evaluate(async()=>{
      const start=performance.now(),old=document.querySelector('main').firstElementChild;
      window.dispatchEvent(new PopStateEvent('popstate'));
      while(old.isConnected && performance.now()-start<5000)await window.frames();
      await window.frames();
      return old.isConnected?null:Math.round(performance.now()-start);
    });
    await p.locator('#busy').waitFor({state:'hidden'});
    result.repeatCPU = await cpu();
    if (process.env.APEX_DETAIL) {
      result.details = await p.evaluate(async () => {
        const timings = [];
        const take = async (label, run) => {
          const start = performance.now();
          run();
          const sync = performance.now() - start;
          timings.push([label, Math.round(sync), Math.round(await window.frames() - start)]);
        };
        const all = selector => [...document.querySelectorAll('main '+selector)];
        for (const [i, button] of all('[data-sort]').entries()) {
          if (button.isConnected && button.getClientRects().length) await take('sort '+i+' '+button.textContent.trim(),()=>button.click());
        }
        for (const [i, plot] of all('.plot[role=application]').entries()) {
          const r = plot.getBoundingClientRect();
          if (!r.width) continue;
          await take('pointer sweep '+i, () => {
            for (let j=1;j<=12;j++) plot.dispatchEvent(new PointerEvent('pointermove',{clientX:r.left+r.width*j/13,clientY:r.top+r.height/2}));
            plot.dispatchEvent(new PointerEvent('pointerleave'));
          });
        }
        for (const key of ['zone','act','preset','pref','channel','ref','colour','drop']) {
          const buttons = all('[data-'+key+']');
          for (const [i,button] of buttons.entries()) {
            if (!button.isConnected || button.disabled || key==='colour' && button.tagName==='INPUT') continue;
            const d=button.closest('details');
            if (d) d.open=true;
            if (!button.getClientRects().length) continue;
            const act = button.dataset[key];
            await take(key+' '+(act || i),()=>button.click());
            if (button.isConnected && (act==='full' || key==='pref'|| key==='channel')) await take('restore '+key+' '+act,()=>button.click());
            if (d) d.open=false;
            if (document.querySelector('dialog[open]')) document.querySelector('dialog[open]').close();
          }
        }
        return timings;
      });
    } else {
    const controls=await p.evaluate(()=> {
      const seen=new Set(), list=[];
      for(const e of document.querySelectorAll('main [data-sort],main [data-seg] button,main select[data-pick],main summary,main .plot,main .trace-plot')){
        if(!e.getClientRects().length||e.disabled)continue;
        const name=e.closest('[data-seg]')?.dataset.seg||e.dataset.pick||e.tagName;
        const type=e.matches('[data-sort]')?'sort':e.matches('summary')?'menu':e.matches('select')?'select':e.matches('button')?'seg':'chart';
        const group=type==='sort'?e.closest('table'):type==='menu'?e.parentElement:type==='chart'?e:name;
        if(seen.has(group)||name==='year')continue;
        seen.add(group);
        if(type==='seg'){for(const b of e.closest('[data-seg]').querySelectorAll('button:not(:disabled)'))list.push({type,name,v:b.dataset.value});}
        else if(type==='select'){const o=[...e.options].find(o=>!o.disabled&&!o.selected&&o.value);if(o)list.push({type,name,v:o.value});}
        else list.push({type,name,v:[...document.querySelectorAll(type==='sort'?'main [data-sort]':type==='menu'?'main summary':'main .plot,main .trace-plot')].indexOf(e)});
      }
      return list;
    });
    for(const item of controls.sort((a,b)=>Number(['select','seg'].includes(a.type))-Number(['select','seg'].includes(b.type)))){
      const act=()=>p.evaluate(async ({type,name,v})=>{
        const el=type==='seg'?document.querySelector('[data-seg="'+CSS.escape(name)+'"] button[data-value="'+CSS.escape(v)+'"]'):type==='select'?document.querySelector('[data-pick="'+CSS.escape(name)+'"]'):document.querySelectorAll(type==='sort'?'main [data-sort]':type==='menu'?'main summary':'main .plot,main .trace-plot')[v];
        if(!el?.getClientRects().length||el.disabled||type==='select'&&![...el.options].some(o=>o.value===v))return null;
        const start=performance.now();
        if(type==='chart'){el.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));el.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));}
        else if(type==='select'){el.value=v;el.dispatchEvent(new Event('change',{bubbles:true}));}
        else el.click();
        const sync=performance.now()-start;
        const end=await window.frames();
        if(type==='menu'&&el.isConnected&&el.parentElement.open)el.click();
        return [Math.round(sync),Math.round(end-start)];
      },item);
      let timing = await act();
      const retry = !timing;
      if (retry) { await open(); timing = await act(); }
      actions.push({...item,timing,retry});
      if(timing&&['seg','select'].includes(item.type)){await p.waitForTimeout(100);await p.locator('#busy').waitFor({state:'hidden'});}
    }
    }
    result.finalCPU = await cpu();
    result.end=await p.evaluate(()=>({cls:window.cls,long:window.slow,resources:performance.getEntriesByType('resource').length,error:document.querySelector('main').innerText.includes('This page did not load')}));
  }catch(e){errors.push(e.message.slice(0,200));}
  finally{appendFileSync(out,JSON.stringify(result)+'\n');console.log(path,width,actions.length,errors);await p.close();}
}
const jobs=routes.flatMap(path=>[1440,390].map(width=>[path,width]));
try{await Promise.all(Array.from({length:2},async()=>{
  while(jobs.length){
    const order=jobs.length%4<2?['after','before']:['before','after'];
    const job=jobs.shift();
    for(const build of baseline?order:['after']) await sample(...job,build);
  }
}));}finally{await browser.close();}

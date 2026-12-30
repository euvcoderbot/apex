import {chromium} from 'playwright'
import fs from 'node:fs'
import path from 'node:path'
import {createServer} from 'node:http'
const base=process.argv[2]||'before',root=base==='before'?(process.env.APEX_BASELINE||'../apex-release-073de79-1798526926180/release/public'):'public',shared=''+(process.env.APEX_SHARED_DATA||path.join(process.env.USERPROFILE||process.env.HOME,'Documents/Codex/apex/assets/data'))+'/'
const server=createServer((req,res)=>{
const u=new URL(req.url,'http://localhost'),s=decodeURIComponent(u.pathname)
if(!s.startsWith('/apex/')||s.includes('..'))return res.writeHead(404).end()
let f=root+(path.extname(s)?s:'/apex/index.html')
if(s.startsWith('/apex/assets/data/')&&!fs.existsSync(f))f=shared+s.slice(18)
if(!fs.existsSync(f))return res.writeHead(404).end()
res.setHeader('Content-Type',({'.css':'text/css','.js':'text/javascript','.html':'text/html','.json':'application/json','.webp':'image/webp','.svg':'image/svg+xml'})[path.extname(f)]||'application/octet-stream')
fs.createReadStream(f).pipe(res)
}).listen(0,'127.0.0.1')
const browser=await chromium.launch(),dir='evidence/'+base
fs.mkdirSync(dir,{recursive:true})
const list=['telemetry?year=2026&round=18&session=Qualifying&laps=ANT,LEC','laps?year=2026&round=18&session=Race','cars/pace?year=2026','drivers/style?year=2026&a=antonelli&b=russell','live',('telemetry?year=2025&round=4&session=Qualifying&laps=VER,NOR'+(base==='before'?'':'@2025-90-D1')),'season?year=2026']
for(let i of (process.argv[3]||'0123456').split('')){
let page=await browser.newPage({viewport:{width:+process.argv[4]||1440,height:920},reducedMotion:'reduce',colorScheme:process.argv[5]||'dark'})
page.on('pageerror',e=>console.log('ERROR',e.message));page.setDefaultTimeout(3500)
if(i==='4'){
 await page.addInitScript(()=>{localStorage.setItem('apex-compute','local');window.EventSource=class{constructor(){window.feed=this}close(){}addEventListener(){}}})
 await page.route('**/api/**',r=>r.fulfill({json:r.request().url().includes('/status')?{source:{kind:'live',running:true},auth:{available:true},replays:[]}:r.request().url().includes('/api/live/')?{}:{mode:'local'}}))
}
await page.addInitScript(t=>localStorage.setItem('apex-next-theme',t),process.argv[5]||'dark');await page.goto('http://127.0.0.1:'+server.address().port+'/apex/'+list[i])
await page.waitForTimeout(1700);console.log(i,await page.title(),await page.evaluate(()=>document.documentElement.scrollWidth),await page.locator('body').evaluate(el=>getComputedStyle(el).backgroundColor))
let snap=async n=>page.screenshot({path:dir+'/'+n+'-'+(+process.argv[4]||1440)+'-'+(process.argv[5]||'dark')+'.png'})
const newer=base!=='before',loc=s=>page.locator(s).first(),wait=async(ms=200)=>page.waitForTimeout(ms)
const see=async(s,n)=>{
 const o=loc(s);await o.evaluate(el=>el.scrollIntoView({block:'start'}));await page.evaluate(()=>scrollBy(0,-76));await wait()
 console.log(n,(await o.innerText()).slice(0,115).replaceAll('\n',' '));await snap(n)
}
try{
await snap('page'+i)
if(i==='1'){
 await see('.card:has(h2:text("Undercuts"))','05');await loc('.card:has(h2:text("Undercuts"))').screenshot({path:dir+'/pit-'+(+process.argv[4]||1440)+'-'+(process.argv[5]||'dark')+'.png'})
 if(newer)await loc('[data-value=runs]').click()
 await see('.card:has(#story)','06')
 if(newer)for(let v of ['lap','field'])await loc('#story [data-value='+v+']').click()
}
if(i==='2'){await wait(1400);await see(newer?'.card:has(#demands)':'.grid .card:last-child','07');if(newer) {await loc('.card:has(#demands)').screenshot({path:dir+'/07-'+(+process.argv[4]||1440)+'-'+(process.argv[5]||'dark')+'.png'});await loc('[data-demand]').click()}}
if(i==='3'){
 if(newer){await loc('[data-example]').click();await loc('[data-pick=example-round]').selectOption('18');await wait(1700);console.log((await loc('#example [role=status]').innerText()).slice(0,125))}
 await see(newer?'.card:has(#example)':'.card:has(#braking)','08')
}
if(i==='4'){
 await page.evaluate(()=>window.feed.onmessage({data:JSON.stringify({source:{kind:'live',running:true},state:{session:{name:'Race',type:'Race',path:'demo'},drivers:[{name:'Oscar Piastri',number:'81',code:'PIA',position:1,color:'FF8000'}],version:1,data_time:11}})}))
 await wait(500);await page.evaluate(()=>window.feed.onerror());await wait(1300);await snap('10')
}
if(i==='5'){
 console.log((await loc('body').innerText()).slice(0,190))
 await loc('.trace-plot').waitFor()
 if(newer && !(await loc('body').innerText()).includes('engine modes unknown')) throw Error('No testing lap')
 await snap('09')
}
if(i==='0'){
 await see(newer?'.card:has(#ledger)':'.card:has(h2:text("Corner by corner"))','02')
 if(newer)await page.locator('[data-seg=ledger] button').last().click()
 await loc('.trace-plot').evaluate(el=>el.scrollIntoView({block:'center'}));await wait()
 await loc('.trace-plot').hover({position:{x:145,y:155}})
 if(newer)await page.mouse.down(),await page.mouse.up()
 await wait();await snap('03');await page.keyboard.press('Escape')
 await page.evaluate(()=>scrollTo(0,0));await wait()
 if(newer){await page.context().grantPermissions(['clipboard-read','clipboard-write']);await loc('[data-copy-view]').click();console.log('link',await page.evaluate(()=>navigator.clipboard.readText()))}
 await snap('04')
}
if(i==='0'&&await page.locator('[data-laps]').count()){await page.locator('[data-laps]').first().click();await page.waitForTimeout(250);await snap('selector')}
if(i==='0'&&newer){await loc('[data-match=phase]').click(); console.log('match',await loc('.match-actions+span').innerText());await snap('01')}
}catch(e){console.log('FAIL',i,e.message.slice(0,180))}
await page.close()
}
await browser.close();server.close()

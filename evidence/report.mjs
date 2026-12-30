import {chromium} from 'playwright'
import fs from 'node:fs'
const read=f=>fs.readFileSync('evidence/'+f,'utf8'),health=JSON.parse(read('health/candidate.json'))
const runs=read(process.argv[2]||'speed.ndjson').trim().split('\n').map(JSON.parse)
const titles=['Matched laps','Decisive sections','Pinned telemetry','Copy view','Pit cycles','Stint overlays','Circuit demand','Driving style evidence','Testing comparisons','Live recovery','Publication health','Interaction budget']
const notes=['Austin · fastest laps in different phases → both in Q3','Austin · sections sorted by absolute gap. Arrows include the next straight.','Hover compared with a pinned reading above the traces.','Copy view writes the selection, chart range and map settings.','Austin race · time gained through both stops. Lane time is a subset.','Compare tyre ages or lap numbers, with raw times and field-relative pace.','Compare shared circuits and omit individual rounds.','Austin Q3 · measured examples beside the season estimates.','Sakhir 2025 · compare qualifying with pre-season testing Day 1. Fuel and engine modes unknown.','Simulated interruption, no external connection.','Private report · actual earlier rating-check output versus indexed coverage.','Local Chromium measurements. Both pictures are reports, not public UI.']
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const pct=(a,q=.75)=>a.filter(Number.isFinite).sort((a,b)=>a-b)[Math.ceil(a.filter(Number.isFinite).length*q)-1]
const table=(heads,rows)=>'<table><thead><tr>'+heads.map(x=>'<th>'+esc(x)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map(c=>'<td>'+esc(c)+'</td>').join('')+'</tr>').join('')+'</tbody></table>'
const groups=[...new Set(Object.keys(health.rows).map(k=>k.split(' ')[0]))]
const cells=groups.map(g=>[g,...Array.from({length:9},(_,i)=>{const row=health.rows[g+' '+(2026-i)];return row?row.available+'/'+row.expected:'—'})])
const checks='<h1>Local publication health</h1><p>'+Object.keys(health.inputs).length.toLocaleString()+' inputs hashed · '+health.issues.length+' issues · last good '+(health.lastGood||'not supplied')+'</p>'+table(['Indexed files','2026','2025','2024','2023','2022','2021','2020','2019','2018'],cells.filter(c=>c[0]!=='Index'))+'<h2>Coverage notes</h2>'+Object.entries(health.rows).flatMap(([k,v])=>v.exceptions.map(m=>'<p>'+esc(k+' · '+m)+'</p>')).join('')
const shell=(body,theme='dark')=>'<html data-theme="'+theme+'"><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><link rel=stylesheet href="../next/app.css"><style>body{padding:2.4vw;overflow:auto;color:var(--ink);background:var(--ground);font:14px/1.45 system-ui}article{background:var(--card);padding:18px;border-radius:14px;overflow:auto}table{width:100%;min-width:850px;font-variant-numeric:tabular-nums}th,td{padding:7px;text-align:right;white-space:nowrap;border-bottom:1px solid var(--line)}td:first-child,th:first-child{text-align:left}p,th{color:var(--muted)}p{margin:10px 0}h2{margin:18px 0 10px;font-size:17px}h1{font-size:22px}.pair{display:grid;grid-template-columns:1fr 1fr;gap:12px}figure{margin:0}img{width:100%;display:block}figcaption{padding:8px 0}select{color:inherit;background:var(--card);border-radius:12px;padding:8px 14px}option{background:var(--card)}header{position:sticky;top:0;background:var(--ground);padding:10px;z-index:10}section{margin-top:32px;scroll-margin-top:80px}a{color:inherit}@media(max-width:680px){.pair{grid-template-columns:1fr}}</style><body>'+body+'</body></html>'
const perf=(side,w)=>{
 const v=runs.filter(r=>r.build===side&&r.width===w),actions=v.flatMap(r=>r.actions.map(x=>x.timing?.[1])).filter(Number.isFinite)
 const rows=v.map(x=>[x.path||'Home',x.first,x.repeat,pct(x.actions.map(r=>r.timing?.[1]))??'—',Math.round((x.assets||[]).reduce((n,r)=>n+r[1],0)/1024),x.end?.cls?.toFixed(3),x.assets.length-new Set(x.assets.map(a=>a[0])).size])
 return '<h1>'+side.toUpperCase()+' · '+w+' px</h1><p>'+v.length+' cold and warm views · '+actions.length+' timed interactions · p75 '+pct(actions)+' ms · local Chromium · 200 ms target</p>'+table(['Route','Cold ms','Warm ms','Action p75 ms','KiB','CLS','Repeated URLs'],rows)
}
fs.writeFileSync('evidence/health.html',shell('<article>'+checks+'</article>'))
fs.writeFileSync('evidence/speed.html',shell([390,1440].flatMap(w=>['before','after'].map(s=>'<article>'+perf(s,w)+'</article>')).join('')))
const browser=await chromium.launch()
for(const theme of ['dark','light'])for(const width of [1440,768,390]){
 const p=await browser.newPage({viewport:{width,height:920}})
 for(const side of ['before','after'])for(const n of [11,12]){
 const content=n===11?(side==='before'?'<h1>Existing rating check</h1><p>node scripts/build-driving-style.mjs --check</p>'+esc(read('old-check.txt')):checks):perf(side,width===390?390:1440)
 await p.goto(new URL('./health.html',import.meta.url).href)
 await p.setContent(shell('<base href="'+new URL('./',import.meta.url).href+'"><article>'+content+'</article>',theme).replace('<link rel','<base href="'+new URL('./',import.meta.url).href+'"><link rel'))
 await p.screenshot({path:'evidence/'+side+'/'+n+'-'+width+'-'+theme+'.png'})
 }
 await p.close()
}
const cards=titles.map((t,i)=>'<section id="c'+(i+1)+'"><h2>'+String(i+1).padStart(2,'0')+' · '+t+'</h2><p>'+notes[i]+'</p><div class=pair>'+['before','after'].map(s=>'<figure><figcaption>'+s.toUpperCase()+'</figcaption><a target="_blank"><img data-s="'+s+'" data-n="'+(i===0&&s==='before'?'selector':i===4?'pit':String(i+1).padStart(2,'0'))+'" alt="'+s+' · '+t+'"></a></figure>').join('')+'</div></section>').join('')
fs.writeFileSync('evidence/index.html',shell('<h1>Apex Data / 12 upgrades</h1><p>073de79 and local candidate · Click an image for full size · <a href="health.html">Health</a> / <a href="speed.html">Speed</a></p><header><select id=size><option>1440</option><option>768</option><option>390</option></select> <select id=tone><option>dark</option><option>light</option></select> <select onchange="location.hash=this.value"><option>Jump to…</option>'+titles.map((t,i)=>'<option value="c'+(i+1)+'">'+(i+1)+' '+t+'</option>').join('')+'</select></header>'+cards+'<script>function set(){for(const img of document.images){img.src=img.parentElement.href=img.dataset.s+"/"+img.dataset.n+"-"+size.value+"-"+tone.value+".png"}}size.onchange=tone.onchange=set;set()</script>'))
await browser.close()

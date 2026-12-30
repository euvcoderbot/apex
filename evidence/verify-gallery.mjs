import {chromium} from 'playwright'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import fs from 'node:fs'
const b=await chromium.launch()
try{
 const p=await b.newPage({viewport:{width:1340,height:880}})
 p.on('pageerror',e=>console.error(e.message))
 await p.goto(new URL('index.html',import.meta.url).href)
 for(const w of [1440,768,390])for(const theme of ['dark','light']){
  await p.locator('#size').selectOption(String(w))
  await p.locator('#tone').selectOption(theme)
  const urls=await p.evaluate(async()=>{
   await Promise.all([...document.images].map(img=>img.decode()))
   return [...document.images].map(img=>img.src)
  })
  assert.equal(urls.length,24)
  assert.ok(urls.every(u=>u.endsWith('-'+w+'-'+theme+'.png')))
  console.log(w,theme,urls.length)
 }
 const out=[]
 for(let i=1;i<=12;i++){
  for(const [j,s] of ['before','after'].entries()){
   const n=i===1&&!j?'selector':i===5?'pit':String(i).padStart(2,'0')
   const file='evidence/'+s+'/'+n+'-1440-dark.png'
   const input=await sharp(file).resize(650,372,{fit:'contain',background:'#101013',position:'north'}).png().toBuffer()
   out.push({input,left:20+j*670,top:44+(i-1)%4*425})
  }
  const title=await p.locator('#c'+i+' h2').textContent()
  out.push({input:Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1330" height="40"><g font-family="Arial" fill="#ddd" font-size="20"><text x="0" y="30">'+title+'    /    Before</text><text x="670" y="30" fill="#55eed6">After</text></g></svg>'),top:(i-1)%4*425,left:20})
  if(!(i%4))await sharp({create:{width:1360,height:1700,channels:3,background:'#101013'}}).composite(out.splice(0)).png().toFile('evidence/batch-'+i/4+'.png')
 }
 const base=fs.readFileSync('evidence/index.html','utf8')
 const html=base.replace('<link rel=stylesheet href="../next/app.css">',()=>'<style>'+fs.readFileSync('next/app.css','utf8')+'</style>')
 fs.writeFileSync('evidence/viewer.html',html)
}finally{await b.close()}

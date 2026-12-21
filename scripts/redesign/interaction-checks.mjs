// Functional checks over the page states: focus returns after Escape, menus stay inside the viewport, scroll position is kept,
// the inspector's last row is reachable. node scripts/redesign/interaction-checks.mjs
import {spawn} from 'node:child_process'; import * as playwright from 'playwright';
import {redesignStates} from './states.mjs';
const port=58100,origin=`http://127.0.0.1:${port}`; const s=spawn(process.execPath,['scripts/serve-static.mjs',String(port)],{stdio:'ignore'}); await new Promise(r=>setTimeout(r,1200));
const b=await playwright.chromium.launch(); const S=redesignStates(origin);
const run=async(name,state,vp,fn)=>{const p=await(await b.newContext({viewport:vp,colorScheme:'dark'})).newPage();const errs=[];p.on('pageerror',e=>errs.push(e.message));try{await S[state](p);console.log(name,JSON.stringify(await fn(p)),errs.length?errs:'');}catch(e){console.log(name,'FAILED',e.message.split('\n')[0]);}await p.context().close();};
const active=p=>p.evaluate(()=>document.activeElement?.id||document.activeElement?.className||document.activeElement?.tagName);
for(const vp of [{width:1440,height:900},{width:390,height:844},{width:844,height:390}]){
 const w=vp.width;
 await run('lap chooser esc '+w,'session-loaded',vp,async p=>{await p.locator('#lapWorkspaceToggle').click();await p.waitForTimeout(400);await p.keyboard.press('Escape');await p.waitForTimeout(400);return active(p)});
 await run('appearance esc '+w,'season-home',vp,async p=>{const t=p.getByRole('button',{name:/Appearance/i}).first();await t.click();const r=await p.locator('#appearanceMenu').boundingBox();await p.keyboard.press('Escape');await p.waitForTimeout(200);return [await active(p),r.x>=0&&r.x+r.width<=vp.width&&r.y+r.height<=vp.height]});
 await run('search esc '+w,'season-home',vp,async p=>{await p.keyboard.press('Control+k');await p.waitForTimeout(400);const r=await p.locator('#linearCommandMenu').boundingBox();await p.keyboard.press('Escape');await p.waitForTimeout(300);const over=await p.evaluate(()=>{const e=document.elementFromPoint(innerWidth/2,innerHeight/2);return !!e?.closest('#linearCommandMenu')});return [r&&Math.round(r.y+r.height),over]});
 for(const st of ['season-home','season-h2h','season-standings','cars-trend'])await run('menus '+st+' '+w,st,vp,async p=>{const out=[];const t=p.locator('.select-trigger:visible');for(let i=0;i<await t.count();i++){await t.nth(i).click();await p.waitForTimeout(150);const m=p.locator('.select-menu:visible').first();const r=await m.boundingBox().catch(()=>null);out.push(r?(r.x>=-1&&r.x+r.width<=vp.width+1&&r.y>=-1&&r.y+r.height<=vp.height+1):'none');await p.keyboard.press('Escape');await p.waitForTimeout(100);}return out});
 await run('scroll kept '+w,'season-results',vp,async p=>{await p.evaluate(()=>scrollTo(0,500));const y=await p.evaluate(()=>scrollY);const btn=p.locator('.season-gp-table .season-row-toggle').nth(4);await btn.evaluate(e=>e.click());await p.waitForTimeout(700);return [y,await p.evaluate(()=>scrollY),await active(p)]});
}
await run('inspector bottom','session-loaded',{width:1440,height:720},async p=>p.evaluate(()=>{const i=document.querySelector('#sessionInspector');i.scrollTop=1e6;const last=[...i.querySelectorAll('tr')].filter(e=>e.offsetHeight).pop().getBoundingClientRect();return [Math.round(last.bottom),innerHeight]}));
await b.close();s.kill();

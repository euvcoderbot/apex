import {test,expect} from '@playwright/test';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';

// The recorded 2026 Austin qualifying stands in for both years; the 2025 copy is a slower lap with another team colour, so
// the two VER lap 8s differ in time, colour and key.
const {session,telemetry}=JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/qualifying-comparison.json.gz',import.meta.url))));
const event=(year,round)=>({year,round,name:'United States Grand Prix',country:'United States',location:'Austin',date:`${year}-10-25`,
  sessions:['Practice 1','Qualifying','Race'],session_statuses:{Qualifying:'completed'}});
const calendars={2026:[event(2026,18)],2025:[{...event(2025,3),name:'Japanese Grand Prix',location:'Suzuka'},event(2025,19)]};
const slower=payload=>({...payload,samples:payload.samples.map(point=>({...point,ElapsedSeconds:point.ElapsedSeconds*1.012}))});
const sessions={
  2026:session,
  2025:{...session,year:2025,drivers:session.drivers.map(driver=>({...driver,team_color:driver.code==='VER'?'#FF8000':driver.team_color,
    laps:driver.laps.map(lap=>Object.fromEntries(Object.entries(lap).map(([key,value])=>
      [key,['time','display_time','s1','s2','s3'].includes(key)&&Number.isFinite(value)?value*1.012:value])))}))},
};

async function austin(page){
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route(/127\.0\.0\.1:54123/,route=>route.abort());
  await page.route('**/config.js*',route=>route.fulfill({contentType:'text/javascript',body:'window.APEX_API_ORIGIN="";window.APEX_SNAPSHOT_MODE=false;window.APEX_LOCAL_MODE=true;'}));
  await page.route('**/api/**',async route=>{
    const outer=new URL(route.request().url());
    const url=new URL(outer.searchParams.get('path')||outer.pathname+outer.search,'http://fixture');
    const year=url.searchParams.get('year');
    let payload;
    if(url.pathname==='/api/events')payload=calendars[year]||[];
    else if(url.pathname==='/api/session')payload=url.searchParams.get('round')==='3'
      ?{...sessions[2025],event:'Japanese Grand Prix',location:'Suzuka',circuit_key:46}:sessions[year];
    else if(url.pathname==='/api/telemetry'){
      const recorded=telemetry[url.searchParams.get('driver')]?.[url.searchParams.get('lap')];
      payload=recorded&&(year==='2025'?slower(recorded):recorded);
    }
    return route.fulfill({status:payload?200:404,contentType:'application/json',body:JSON.stringify(payload||{detail:'Not available in this fixture'})});
  });
  await page.goto('/apex/classic/?year=2026&round=18&session=Qualifying&laps=ANT.14,VER.8');
  await page.waitForFunction(()=>loaded.length===2&&loaded.every(lap=>telemetryCache.get(telemetryKey(lap))?.length));
  return errors;
}

test('another year at the same circuit keeps the laps on screen to compare with its own',async({page})=>{
  const errors=await austin(page);
  // A new season keeps the menus on Austin (round 19 in 2025) and on qualifying.
  await page.evaluate(()=>{const year=$('#year');year.value='2025';year.dispatchEvent(new Event('change'));});
  await expect.poll(()=>page.evaluate(()=>[$('#gp').value,$('#session').value])).toEqual(['19','Qualifying']);
  await page.locator('#loadSession').click();
  await page.waitForFunction(()=>sessionYear===2025&&!$('#loadSession').classList.contains('is-loading'));
  await expect(page.locator('#loadedLaps .loaded-lap-pill')).toHaveCount(2);
  await expect(page.locator('#loadedLaps')).toContainText('ANT 2026');
  await expect(page.locator('#loadedLaps')).toContainText('VER 2026');

  // 2025's own VER lap 8 joins as a separate lap: its key, colour and time are its own.
  await page.evaluate(()=>{if(!selected.includes('VER'))selected.push('VER');toggleLoadedLap('VER',8);renderAll();});
  await page.waitForFunction(()=>loaded.length===3&&loaded.every(lap=>telemetryCache.get(telemetryKey(lap))?.length));
  const state=await page.evaluate(()=>({keys:loaded.map(telemetryKey),colours:loaded.map(getLapColor),
    traces:[...document.querySelectorAll('input[data-trace-key]')].map(input=>input.dataset.traceKey),
    link:new URLSearchParams(location.search).get('laps')}));
  expect(state.keys).toEqual(['2026 Qualifying/ANT:14','2026 Qualifying/VER:8','VER:8']);
  expect(state.traces).toEqual(state.keys);
  expect(new Set(state.colours).size).toBe(3);
  expect(state.link).toBe('VER.8');
  await expect(page.locator('canvas[data-chart="Speed trace"]')).toBeVisible();
  await expect(page.locator('#sectorRows .lap-summary-card')).toHaveCount(3);
  await expect(page.locator('#sectorRows')).toContainText('VER 2026');

  // Deselecting this year's VER keeps the kept 2026 laps.
  await page.evaluate(()=>{loaded=loaded.filter(x=>x.origin||x.code!=='VER');selected=selected.filter(c=>c!=='VER');renderAll();});
  await expect(page.locator('#loadedLaps .loaded-lap-pill')).toHaveCount(2);
  expect(errors).toEqual([]);
});

test('a different circuit starts clean',async({page})=>{
  const errors=await austin(page);
  await page.evaluate(()=>{const year=$('#year');year.value='2025';year.dispatchEvent(new Event('change'));});
  await expect.poll(()=>page.evaluate(()=>$('#gp').value)).toBe('19');
  await page.evaluate(()=>{$('#gp').value='3';$('#gp').dispatchEvent(new Event('change'));});
  await page.locator('#loadSession').click();
  await page.waitForFunction(()=>sessionEventName==='Japanese Grand Prix');
  expect(await page.evaluate(()=>loaded.length)).toBe(0);
  expect(errors).toEqual([]);
});

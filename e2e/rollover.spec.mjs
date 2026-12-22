import {test,expect} from '@playwright/test';
import {isolate} from './helpers.mjs';

test.beforeEach(async ({page})=>{
  await isolate(page);
  await page.clock.setFixedTime(new Date('2027-01-10T10:00:00Z'));
  await page.route('**/assets/data/events/2027.json',r=>r.fulfill({status:404}));
  await page.route('**/api/events?year=2027',r=>r.fulfill({status:404}));
});
for (const width of [1440,390]) for (const theme of ['dark','light']) test('January season preview '+width+' '+theme,async({page},info)=>{
  await page.setViewportSize({width,height:900});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  for(const tab of ['home','schedule','drivers','tracks']){
    await page.goto('/apex/classic/season/'+tab+'?year=2027');
    await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);
    await expect(page.locator('#seasonHub')).toContainText(tab==='tracks'?'2025 qualifying':tab==='schedule'?'Bahrain':'Camara',{timeout:6500});

    await page.screenshot({path:info.outputPath(tab+'.png')});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth ? [] :
      [...document.querySelectorAll('#seasonHub *')].filter(e=>e.getBoundingClientRect().right>innerWidth).slice(0,6).map(e=>[e.className,e.offsetWidth]))).toEqual([]);
  }
  expect(errors).toEqual([]);
});
test('testing and race sessions have separate identities',async({page})=>{
  await page.goto('/apex/classic/session');
  await expect(page.locator('#gp option')).toHaveCount(25);
  await page.selectOption('#gp','90',{force:true});
  await expect(page.locator('#session option')).toHaveCount(4);
  await page.selectOption('#gp','1',{force:true});
  await expect(page.locator('#session')).toContainText('Sprint Qualifying');
  await page.clock.setFixedTime(new Date('2027-03-15T00:00:00Z'));
  expect(await page.evaluate(async()=> (await window.apexPreseason(2027)).rounds.slice(0,2).map(r=>r.status))).toEqual(['pending','next']);
});

test('all 24 preseason circuit references have a labelled lap, and new profiles win',async({page})=>{
  test.setTimeout(60000);
  await page.goto('/apex/classic/season/tracks?year=2027');
  const buttons=page.locator('.season-track-choice');
  await expect(buttons).toHaveCount(24);
  for(let i=0;i<24;i++){
    await buttons.nth(i).click();
    await expect(page.locator('.season-track-head')).toContainText(/202[156] qualifying lap/);
  }
  const prior = await page.evaluate(async()=> (await (await fetch('assets/data/track-profiles/2025.json')).json()).tracks['Bahrain Grand Prix']);
  await page.route('**/track-profiles/2027.json',r=>r.fulfill({json:{year:2027,tracks:{'Bahrain Grand Prix':prior}}}));
  await page.goto('/apex/classic/season/tracks?year=2027&track=Bahrain+Grand+Prix');
  await expect(page.locator('.season-track-head')).toContainText('Fastest qualifying lap');
});

import {test,expect} from '@playwright/test';
import {redesignStates} from '../scripts/redesign/states.mjs';
import {isolate,replayFixture} from './helpers.mjs';
import {readFileSync} from 'node:fs';

test.use({viewport:{width:390,height:960}});
test.setTimeout(90000);

test('H2H has measured weekends and a unit for the gap', async({page,baseURL})=>{
  await redesignStates(baseURL)['season-h2h'](page);
  const grid=page.locator('.season-h2h-grid');
  await expect(grid.getByText('Gap (s)',{exact:true})).toBeVisible();
  expect(await grid.evaluate(table=>[...table.tHead.rows[0].cells].slice(1,-1).every(cell=>
    [...table.tBodies[0].rows].some(row=>/\d/.test(row.cells[cell.cellIndex].innerText))))).toBe(true);
});

test('Lap counts take precedence over a conflicting elapsed margin',()=>{
  const source=readFileSync(new URL('../season.js',import.meta.url),'utf8');
  const format=Function(source.slice(source.indexOf('  function winningMargin('),source.indexOf('  function classification('))+';return winningMargin')();
  const rows=[{position:1,laps:58},{position:2,laps:57,status:'Finished',gap:'+18.3'}];
  expect(format(rows,18.3)).toBe('+1 lap');
  expect(format(rows.map(r=>({...r,laps:58})),18.3)).toBe('18.300 s');
});

for(const category of ['starts','braking','tyres'])test('Mobile '+category,async({page})=>{
  await isolate(page);
  await replayFixture(page);
  await page.goto('/apex/classic/cars/'+category+'?year=2026&scope=tracks&races=16,17,18&run=1');
  const panel=page.locator('#performanceMetricPanel');
  await expect(panel).toBeVisible({timeout:40000});
  await expect(page.locator('#performanceCancel')).toBeHidden({timeout:40000});
  if(category==='starts'){
    const triggers=panel.locator('.start-profile .select-trigger');
    await expect(triggers).toHaveCount(2);
    expect(await triggers.evaluateAll(es=>es.every(e=>Math.abs(e.getBoundingClientRect().top-es[0].getBoundingClientRect().top)<1))).toBe(true);
    expect(await triggers.evaluateAll(es=>es.every(e=>e.offsetWidth>=138))).toBe(true);
    await triggers.last().press('Enter');
    await expect(page.locator('[role=listbox]:visible')).toBeVisible();
    await page.keyboard.press('Escape');
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await triggers.last().evaluate(e=>{e.closest('.select-shell').remove();e.click()});
    expect(errors).toEqual([]);
  }else if(category==='braking'){
    const cards=panel.locator('.performance-highlight');
    await expect(cards.first()).toBeVisible();
    expect(await cards.evaluateAll(es=>new Set(es.map(e=>e.offsetTop)).size)).toBe(2);
    const row=panel.locator('.performance-bar-row[data-entrant]').first();
    await row.press('Enter');
    await expect(row).toHaveAttribute('aria-pressed','true');
  }else{
    await panel.locator('[data-tyre-metric=stint]').click();
    const section=panel.getByRole('region',{name:'Stint performance'});
    await expect(section.locator('table')).toHaveCount(1);
    await expect(section.locator('thead th')).toHaveCount(2);
    expect(await section.locator('tbody td').allTextContents()).not.toContain('—');
    await expect(panel.getByText(/Shaded band/)).toBeHidden();
  }
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('Long launch tables keep all distances available on a phone',async({page})=>{
  await isolate(page);
  await replayFixture(page);
  await page.goto('/apex/classic/cars/starts?year=2026&scope=tracks&races=16,17,18&run=1');
  const distance=page.locator('select[aria-label="Distance"]');
  await expect(distance).toHaveCount(1,{timeout:35000});
  const marks=await distance.locator('option').allTextContents();
  expect(marks.length).toBeGreaterThan(3);
  await distance.selectOption({index:0},{force:true});
  await expect(page.locator('.start-table thead')).toContainText(marks[0]);
  const box=page.locator('.start-table .performance-table-wrap');
  expect(await box.evaluate(e=>e.scrollWidth<=e.clientWidth+1)).toBe(true);
  await page.setViewportSize({width:1920,height:1080});
  await expect(distance).toHaveCount(0);
  for(const mark of marks)await expect(page.locator('.start-table thead')).toContainText(mark);
});

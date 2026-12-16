import {test,expect} from '@playwright/test';
import {isolate} from './helpers.mjs';

test('testing weeks precede rounds and keep their own traces on the same day number',async({page})=>{
  await isolate(page);
  await page.goto('/apex/session?year=2026&round=91&session=Day+1');
  const options=page.locator('#gp option');
  await expect(options.nth(0)).toContainText('Barcelona');
  await expect(options.nth(1)).toContainText('Week 1');
  await expect(options.nth(2)).toContainText('Week 2');
  await expect(options.nth(3)).toContainText(/^R\d+/);
  await expect(page.locator('#gp')).toHaveValue('91');
  const drivers=page.locator('#driverPills button');
  await drivers.first().waitFor({state:'attached'});
  if(!await page.locator('.driver-run-card').count()){
    await page.locator('#lapWorkspaceToggle').click();   // drivers and laps are chosen in the lap sheet
    await drivers.nth(0).click();
    await drivers.nth(1).click();
    await page.locator('#compareAllFastest').click();
    await page.keyboard.press('Escape');
  }
  await expect.poll(()=>page.evaluate(()=>loaded.filter(l=>telemetryCache.get(telemetryKey(l))?.length>100).length)).toBeGreaterThanOrEqual(2);
  await page.evaluate(()=>{
    for (const [id,value] of [['gp','90'],['session','Day 1']]){
      const field=document.getElementById(id);
      field.value=value;
      field.dispatchEvent(new Event('change',{bubbles:true}));
    }
  });
  await page.locator('#loadSession').click();
  await expect.poll(()=>page.evaluate(()=>loaded.filter(l=>l.origin?.week==='W2' && telemetryCache.has(telemetryKey(l))).length)).toBeGreaterThanOrEqual(2);
});

for(const width of [1440,390]) for(const theme of ['light','dark']){
  test('testing coverage '+width+' '+theme,async({page})=>{
    await isolate(page);
    await page.setViewportSize({width,height:850});
    await page.addInitScript(value=>localStorage.setItem('apex-theme',value),theme);
    await page.goto('/apex/season/schedule?year=2026');
    await page.getByRole('button',{name:'Testing',exact:true}).click();
    await expect(page).toHaveURL(/part=testing/);
    await page.getByRole('button',{name:'Power unit',exact:true}).click();
    await expect(page.getByText('Running by power unit')).toBeVisible();
    if(width===1440){
      const icons=page.locator('[data-season-tab] svg path');
      await expect(page.locator('[data-season-tab="testing"]')).toHaveCount(0);
      expect(await icons.evaluateAll(paths=>paths.every(path=>path.getTotalLength()>0))).toBe(true);
    }
    await expect(page.locator('.season-testing-table')).toHaveCount(3);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    expect(await page.locator('.season-testing-table td').evaluateAll(cells=>cells.filter(c=>c.scrollWidth>c.clientWidth+1).length)).toBe(0);
    await page.goto('/apex/season/testing?year=2018');
    await expect(page.getByText(/Calendar only/)).toBeVisible();
    await expect(page.locator('[aria-label="Testing weeks"] button')).toHaveCount(2);
    await expect(page.locator('[aria-label="Testing days"] button')).toHaveCount(4);
    await page.getByRole('button',{name:'Barcelona · Week 2'}).click();
    await expect(page.locator('[aria-label="Testing days"] button').first()).toContainText('6 Mar');
    await page.goto('/apex/season/testing?year=2027');
    await expect(page.locator('[aria-label="Testing days"] button')).toHaveCount(4);
  });
}

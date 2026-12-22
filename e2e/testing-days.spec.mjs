import {test,expect} from '@playwright/test';
import {isolate} from './helpers.mjs';

test('testing weeks precede rounds and keep their own traces on the same day number',async({page})=>{
  await isolate(page);
  await page.goto('/apex/classic/session?year=2026&round=91&session=Day+1');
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

// The Calendar has no Testing view: a former link opens the calendar, without a Testing filter.
test('a former Testing link opens the calendar',async({page})=>{
  await isolate(page);
  await page.goto('/apex/classic/season/schedule?year=2026&part=testing');
  await expect(page.locator('.season-view-pills button',{hasText:'Testing'})).toHaveCount(0);
  await expect(page.locator('.season-view-pills [aria-pressed="true"]')).toHaveText('All');
});

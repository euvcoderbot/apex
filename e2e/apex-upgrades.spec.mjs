import {test,expect} from '@playwright/test';
const session='/apex/telemetry?year=2026&round=18&session=Qualifying&laps=ANT,LEC';
test('shared phase and restored reference, range and map in a clean phone context',async({page,browser,context,browserName})=>{
 test.skip(browserName!=='chromium','Clipboard access in Chromium');
 await context.grantPermissions(['clipboard-read','clipboard-write']);
 await page.goto(session);
 await page.locator('[data-laps]').first().click();
 await page.locator('[data-match=phase]').click();
 await expect(page.locator('.match-actions+span')).toHaveText(/ANT Q3 L14.*LEC Q3 L14/);
 await page.locator('[data-apply]').click();
 await expect(page.locator('.lap-chip').last()).toContainText('lap 14');
 await page.locator('[data-seg=map] [data-value=speed]').click();
 await page.locator('.gain-grid button').first().click();
 await page.locator('[data-copy-view]').click();
 const link=await page.evaluate(()=>navigator.clipboard.readText());
 expect(new URL(link).searchParams.get('viewRange')).not.toBe('0,1');
 const phone=await browser.newPage({viewport:{width:390,height:850}});
 try{
   await phone.goto(link);
   await expect(phone.locator('.lap-chip')).toHaveCount(2);
   await expect(phone.locator('.lap-chip').first()).toContainText('ANT');
   await expect(phone.locator('[data-seg=map] [data-value=speed]')).toHaveAttribute('aria-pressed','true');
   await expect(phone.locator('.trace-over')).toBeVisible();
 }finally{await phone.close();}
});
test('pin, step, change map, clear and reverse reference',async({page})=>{
 await page.goto(session);
 const main=page.locator('.trace-plot').first();
 await main.click({position:{x:160,y:147}});
 const dock=page.locator('.trace-pin').first();
 await expect(dock).toContainText('Reading');
 await main.press('ArrowRight');
 await page.locator('[data-seg=map] [data-value=speed]').click();
 await expect(dock).toBeVisible();await dock.locator('button').click();await expect(dock).toBeHidden();
 await expect(page.locator('#ledger')).toContainText('Sections +0.163');
 await page.locator('[data-ref]').last().click();
 await expect(page.locator('#ledger')).toContainText(/Sections [−-]0.163/);
});
test('remove a round and switch stint axes',async({page})=>{
 await page.goto('/apex/cars/pace?year=2026');
 const r=page.locator('[data-demand]').first();await r.click();await expect(r).toHaveAttribute('aria-pressed','false');
 await page.goto('/apex/laps?year=2026&round=18&session=Race');
 await page.locator('[data-value=runs]').click();
 await page.locator('[data-seg=run-axis] [data-value=lap]').click();
 await expect(page.locator('.run-detail th').first()).toHaveText('Lap');
 await page.locator('[data-seg=run-metric] [data-value=field]').click();
 await expect(page.locator('.run-plot svg').first()).toBeVisible();
});
test('same layout testing and qualifying stay distinct and unrelated circuits are rejected',async({page})=>{
 const base='/apex/telemetry?year=2025&round=4&session=Qualifying&laps=VER,NOR';
 await page.goto(base+'@2025-90-D1');
 await expect(page.locator('.lap-chip')).toHaveCount(2);
 await expect(page.locator('.lap-chip').last()).toContainText('Day 1');
 await expect(page.locator('#main')).toContainText('fuel and engine modes unknown');
 await expect(page.locator('.trace-plot')).toBeVisible();
 await page.goto(base.replace('round=4','round=1')+'@2025-90-D1');
 await expect(page.locator('.lap-chip')).toHaveCount(1);
});
test('telemetry evidence within a qualifying phase stays separate from season scores',async({page})=>{
 await page.goto('/apex/drivers/style?year=2026&a=antonelli&b=russell');
 await page.locator('[data-example]').click();
 await page.locator('[data-pick=example-round]').selectOption('18');
 await expect(page.locator('#example tbody tr')).toHaveCount(11,{timeout:15000});
 await expect(page.locator('#example')).toContainText('ANT season');
 await expect(page.locator('#example')).toContainText('Q3');
});

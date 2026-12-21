import {test,expect} from '@playwright/test';
import {redesignStates} from '../scripts/redesign/states.mjs';
for(const key of ['season-home','season-h2h','cars-pace','session-loaded','season-schedule-expanded']){
 test('layout '+key,async({page,baseURL},testInfo)=>{
 test.setTimeout(120000);
 await redesignStates(baseURL)[key](page);
 if(key==='session-loaded')await page.locator('.session-view-tabs [data-session-pane="spread"]').click();
 for(const width of (key==='season-home'?[1440,1280,390,360]:[1440,390]))for(const theme of ['dark','light']){
 await page.setViewportSize({width,height:900});
 await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);
 await page.waitForTimeout(350);
 const target=page.locator({'season-home':'.home-tables','season-h2h':'.season-h2h-grid','cars-pace':'.performance-highlights','session-loaded':'.dist-faces','season-schedule-expanded':'.season-round-detail:not([hidden])'}[key]).first();
 await target.scrollIntoViewIfNeeded({timeout:7000});
 if(key==='season-h2h')await target.locator('tbody tr:not(.season-section-row) td').first().hover();
 if(key==='session-loaded')await target.locator('.dist-face').first().press('End');
 await page.waitForTimeout(180);
 const metrics=await page.evaluate(()=>{
 const all=s=>[...document.querySelectorAll(s)].filter(el=>el.offsetWidth);
 const rect=e=>e.getBoundingClientRect();
 return {tables:all('.home-table-card .season-table-wrap').map(e=>e.scrollWidth-e.clientWidth),overflow:document.documentElement.scrollWidth-innerWidth,
 pos:all('.home-table-card thead th:first-child').map(e=>rect(e).right-rect(e.closest('table')).left),
 times:all('.dist-time').length,clip:all('.dist-time').filter(e=>rect(e).width>rect(e.parentNode).width).length,
 menus:all('button[data-overview-view],button[data-session-pane="spread"]').length,
 descriptions:all('.performance-highlight span').length,hidden:document.body.classList.contains('is-descriptions-hidden'),
 lit:all('.season-h2h-grid th.is-col-lit').map(e=>[rect(e).width,rect(e.firstElementChild).width,getComputedStyle(e).boxShadow])}
 });
 console.log(key,width,theme,JSON.stringify(metrics));
 await page.screenshot({path:testInfo.outputPath(key+width+theme+'.png')});
 expect.soft(metrics.overflow).toBeLessThanOrEqual(0);
 if(key==='session-loaded'){expect.soft(metrics.menus).toBe(1);expect.soft(metrics.times).toBeGreaterThan(1);expect.soft(metrics.clip).toBe(0);await expect(target.locator('.dist-face').last()).toBeFocused()}
 if(key==='season-home'){expect.soft(metrics.pos).toHaveLength(3);expect.soft(new Set(metrics.pos).size).toBe(1);expect.soft(Math.max(...metrics.tables)).toBeLessThanOrEqual(1)}
 if(key==='season-h2h'){expect.soft(metrics.lit[0]?.[2]).toBe('none');expect.soft(metrics.lit[0]?.[0]-metrics.lit[0]?.[1]).toBeLessThanOrEqual(8)}
 if(key==='cars-pace'){
 await page.locator('#explanationsToggle').evaluate(e=>e.click());
 await expect(page.locator('.performance-highlight span').first()).toBeVisible();
 await page.locator('#explanationsToggle').evaluate(e=>e.click());
 }
 // Each highlight keeps its reading (how far ahead): a measurement, not an explanation.
 if(key==='cars-pace')expect.soft(metrics.descriptions).toBeGreaterThan(0);
 }
 });
}

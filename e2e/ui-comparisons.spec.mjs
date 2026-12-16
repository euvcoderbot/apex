import {test, expect} from '@playwright/test';
import {isolate} from './helpers.mjs';

test.beforeEach(async ({page})=>{ await isolate(page); });

test('Testing keeps one row per stint and both hourly series',async({page})=>{
  await page.goto('/apex/season/schedule?year=2026&part=testing');
  const table=page.locator('.season-testing-table[aria-label="Long runs"]');
  await expect(table).toBeVisible();
  const count=await table.locator('tbody tr').count();
  await page.getByRole('button',{name:'Stint view'}).click();
  await expect(page.locator('.test-stint')).toHaveCount(count);
  await expect(table).toBeHidden();
  await page.getByRole('button',{name:'Table view'}).click();
  await expect(table).toBeVisible();
  await expect(page.locator('.test-trends svg')).toHaveCount(2);
});

test('zone selections work from both the table and the map',async({page})=>{
  await page.goto('/apex/season/tracks?year=2026&track=Mexico+City+Grand+Prix');
  const chips=page.locator('button[data-zone-pick]');
  await chips.first().press('Enter');
  const paths=page.locator('path[data-zone-pick]');
  await expect(paths.first()).toHaveAttribute('aria-pressed','true');
  await paths.nth(1).press('Space');
  await expect(chips.nth(1)).toHaveAttribute('aria-pressed','true');
  await paths.nth(1).press('Escape');
  await expect(page.locator('[data-zone-pick][aria-pressed=true]')).toHaveCount(0);
});

test('Standings gap follows the two pinned entrants and clears with Escape',async({page})=>{
  await page.goto('/apex/season/standings?year=2026');
  const rows=page.locator('.season-standings tbody tr[data-id]');
  for(const i of [0,1])await rows.nth(i).locator('td').last().click();
  await expect(page.locator('.standings-swing').first()).toContainText('Gap');
  await page.keyboard.press('Escape');
  await expect(page.locator('.standings-swing').first()).not.toContainText('Gap');
});

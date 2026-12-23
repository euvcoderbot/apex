import {defineConfig, devices} from '@playwright/test';

const port = Number(process.env.APEX_E2E_PORT||54152);
if(!Number.isInteger(port)||port<1||port>65535)throw Error('Invalid APEX_E2E_PORT');
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {baseURL: `http://127.0.0.1:${port}`, trace: 'retain-on-failure'},
  webServer: {
    command: `node scripts/sync-static.mjs && node scripts/serve-static.mjs ${port}`,
    url: `http://127.0.0.1:${port}/apex/`,
    // A server from another checkout can silently test obsolete assets.
    reuseExistingServer: false,
    timeout: 120_000,
  },
  projects: [
    {name: 'chromium', use: {...devices['Desktop Chrome'], viewport: {width: 1280, height: 900}}},
    {name: 'webkit', use: {...devices['Desktop Safari'], viewport: {width: 1280, height: 900}}},
  ],
});

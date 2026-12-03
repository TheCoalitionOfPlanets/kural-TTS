import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir:'./tests/browser',timeout:360000,workers:1,retries:0,
  outputDir:'test-results/browser',
  use:{baseURL:process.env.TEST_BASE_URL||'http://localhost:3000',channel:process.env.PLAYWRIGHT_CHANNEL,viewport:{width:1440,height:1100},trace:'retain-on-failure'},
  reporter:[['list']],
});

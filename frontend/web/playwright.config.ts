import { defineConfig } from '@playwright/test'

const port=Number(process.env.OPENSTUDIO_WEB_E2E_PORT??4194)
if(!Number.isInteger(port)||port<1024||port>65535) throw Error('Choose a valid test server port.')
const baseURL='http://127.0.0.1:'+port
export default defineConfig({
  testDir: './e2e',
  outputDir: '../../output/platform-web/results',
  workers: 1,
  timeout: 30000,
  reporter: 'line',
  use: { baseURL, screenshot: 'only-on-failure' },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium', launchOptions: { args: [
      '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
    ] } } },
    { name: 'webkit', use: { browserName: 'webkit' } },
    { name: 'firefox', use: { browserName: 'firefox', launchOptions: {
      firefoxUserPrefs: { 'media.navigator.streams.fake': true, 'media.navigator.permission.disabled': true },
    } } },
  ],
  webServer: {
    command: 'npm run preview:web -- --host 127.0.0.1 --port '+port,
    cwd: '..', url: baseURL, reuseExistingServer: false,
  },
})

import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests',
  workers: 2,
  fullyParallel: true,
  projects: [{ name: 'webkit', use: { browserName: 'webkit' } }],
  use: { actionTimeout: 5000, baseURL: 'http://127.0.0.1:1421', viewport: { width: 1200, height: 760 } },
  webServer: {
    command: 'pnpm exec vite --host 127.0.0.1 --port 1421 --strictPort',
    url: 'http://127.0.0.1:1421/tests/',
  },
})

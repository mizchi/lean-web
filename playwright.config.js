import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests/browser',
  timeout: 300_000,
  expect: { timeout: 180_000 },
  workers: 1,
  use: {
    baseURL: 'http://127.0.0.1:4199/lean-web/',
    channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
  },
  webServer: [
    {
      command: 'node serve.mjs 4199',
      url: 'http://127.0.0.1:4199/lean-web/',
    },
    {
      command: 'node tutor.mjs 4200',
      url: 'http://127.0.0.1:4200/lean-web/',
      env: {LEAN_WEB_TUTOR_MOCK: '1', LEAN_WEB_MATERIALS_DIR: 'test-results/materials'},
    },
  ],
})

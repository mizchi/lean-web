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
  webServer: {
    command: 'python3 -m http.server 4199 --bind 127.0.0.1 --directory dist',
    url: 'http://127.0.0.1:4199/lean-web/',
  },
})

import { defineConfig } from '@playwright/test'
import desktopConfig, { browserAcceptanceSpecs } from './playwright.config'

// The native browser host and rich editor bundles are built by `browser:build`.
export default defineConfig(desktopConfig, {
  testIgnore: [],
  testMatch: browserAcceptanceSpecs,
  outputDir: './artifacts/browser/test-results',
  reporter: [
    ['list'],
    ['html', { outputFolder: './artifacts/browser/playwright-report', open: 'never' }],
  ],
})

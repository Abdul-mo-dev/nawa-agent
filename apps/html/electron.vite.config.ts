// Modified for Nawa: product branding and upgrade compatibility.
import react from '@vitejs/plugin-react'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'

export default defineConfig({
  // @nawa/i18n and @nawa/electron-utils ship as TS source — must be bundled
  main: {
    plugins: [
      externalizeDepsPlugin({
        exclude: [
          '@nawa/branding',
          '@nawa/file-formats',
          '@nawa/file-parse',
          '@nawa/i18n',
          '@nawa/electron-utils',
        ],
      }),
    ],
  },
  preload: {
    plugins: [
      externalizeDepsPlugin({
        exclude: [
          '@nawa/agent-core',
          '@nawa/agent-core/chat-skills-api',
          '@nawa/branding',
          '@nawa/file-formats',
          '@nawa/i18n',
          '@nawa/electron-utils',
        ],
      }),
    ],
  },
  renderer: {
    build: { minify: 'esbuild' },
    plugins: [react()],
    server: {
      port: Number(process.env.HTML_DEV_PORT) || 5178,
      strictPort: Boolean(process.env.HTML_DEV_PORT),
    },
  },
})

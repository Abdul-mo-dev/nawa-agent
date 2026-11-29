// Modified for Nawa: product branding and upgrade compatibility.
import react from '@vitejs/plugin-react'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'

export default defineConfig({
  main: {
    // @nawa/* workspace packages ship TS source (no build step, no
    // compiled entry point) — externalizing them makes Node's ESM loader try
    // to resolve their relative imports at runtime and fail. Bundle those;
    // externalize everything else (Electron, zod, node builtins).
    plugins: [
      externalizeDepsPlugin({
        exclude: [
          '@nawa/branding',
          '@nawa/file-formats',
          '@nawa/ai-provider',
          '@nawa/agent-core',
          '@nawa/ai-search',
          '@nawa/docx-engine',
          '@nawa/file-parse',
          '@nawa/electron-utils',
          '@nawa/i18n',
          '@nawa/pptx-render',
          '@nawa/xlsx-gateway',
        ],
      }),
    ],
  },
  preload: {
    // Sandboxed preload scripts cannot require arbitrary npm packages at
    // runtime, so the drop-open bridge must be bundled, not externalized.
    plugins: [
      externalizeDepsPlugin({
        exclude: [
          '@nawa/agent-core',
          '@nawa/agent-core/chat-skills-api',
          '@nawa/branding',
          '@nawa/file-formats',
          '@nawa/electron-utils',
        ],
      }),
    ],
  },
  renderer: {
    build: { minify: 'esbuild' },
    plugins: [react()],
  },
})

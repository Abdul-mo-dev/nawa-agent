// Modified for Nawa: product branding and upgrade compatibility.
import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'

// Resolve workspace packages from this checkout's sources: in a git worktree
// node_modules is a symlink into the main checkout, so bare specifiers would
// silently bundle the other checkout's (possibly stale) code.
const localAlias = {
  '@nawa/branding': resolve(__dirname, '../../packages/branding/src/index.mjs'),
  '@nawa/docx-engine/lazy-media': resolve(
    __dirname,
    '../../packages/docx-engine/src/lazy-media.ts',
  ),
  '@nawa/docx-engine/zip-splice': resolve(
    __dirname,
    '../../packages/docx-engine/src/zip-splice.ts',
  ),
  '@nawa/docx-engine': resolve(__dirname, '../../packages/docx-engine/src/index.ts'),
}

// Main/preload must resolve every @nawa/* runtime import to this
// checkout's sources (see above).
//
// IMPORTANT:
// Vite alias matching also matches package subpaths. Therefore every
// @nawa/electron-utils/* subpath used by the application must appear
// before the bare @nawa/electron-utils alias. Otherwise an import such as
//
//   @nawa/electron-utils/generated-images
//
// can incorrectly resolve to:
//
//   electron-utils/src/index.ts/generated-images
//
// instead of the actual generated-images.ts source file.
const mainAlias = {
  '@nawa/electron-utils/file-transaction': resolve(
    __dirname,
    '../../packages/electron-utils/src/file-transaction.ts',
  ),
  '@nawa/electron-utils/text-file-session': resolve(
    __dirname,
    '../../packages/electron-utils/src/text-file-session.ts',
  ),
  '@nawa/electron-utils/session-network-policy': resolve(
    __dirname,
    '../../packages/electron-utils/src/session-network-policy.ts',
  ),
  '@nawa/file-parse/source-text': resolve(
    __dirname,
    '../../packages/file-parse/src/source-text.ts',
  ),
  // ── electron-utils subpath exports ──────────────────────────────────────
  '@nawa/electron-utils/legacy-office': resolve(
    __dirname,
    '../../packages/electron-utils/src/legacy-office.ts',
  ),
  '@nawa/electron-utils/atomic-write': resolve(
    __dirname,
    '../../packages/electron-utils/src/atomic-write.ts',
  ),
  '@nawa/electron-utils/ai-settings-store': resolve(
    __dirname,
    '../../packages/electron-utils/src/ai-settings-store.ts',
  ),
  '@nawa/electron-utils/desktop-ai-ipc': resolve(
    __dirname,
    '../../packages/electron-utils/src/desktop-ai-ipc.ts',
  ),
  '@nawa/electron-utils/drop-open': resolve(
    __dirname,
    '../../packages/electron-utils/src/drop-open.ts',
  ),
  '@nawa/electron-utils/generated-images': resolve(
    __dirname,
    '../../packages/electron-utils/src/generated-images.ts',
  ),
  '@nawa/electron-utils/headless-export': resolve(
    __dirname,
    '../../packages/electron-utils/src/headless-export.ts',
  ),
  '@nawa/electron-utils/remote-image': resolve(
    __dirname,
    '../../packages/electron-utils/src/remote-image.ts',
  ),
  '@nawa/electron-utils/renderer-protocol': resolve(
    __dirname,
    '../../packages/electron-utils/src/renderer-protocol.ts',
  ),
  '@nawa/electron-utils/renderer-scheme': resolve(
    __dirname,
    '../../packages/electron-utils/src/renderer-scheme.ts',
  ),
  '@nawa/electron-utils/safe-remote-url': resolve(
    __dirname,
    '../../packages/electron-utils/src/safe-remote-url.ts',
  ),

  // ── ai-provider subpath exports ─────────────────────────────────────────
  '@nawa/ai-provider/codex-app-server': resolve(
    __dirname,
    '../../packages/ai-provider/src/codex-app-server.ts',
  ),
  '@nawa/ai-provider/custom-models': resolve(
    __dirname,
    '../../packages/ai-provider/src/custom-models.ts',
  ),
  '@nawa/ai-provider/browser': resolve(__dirname, '../../packages/ai-provider/src/browser.ts'),
  '@nawa/ai-search/desktop-ipc': resolve(__dirname, '../../packages/ai-search/src/desktop-ipc.ts'),

  // File parser subpaths must precede the bare package alias for the same reason.
  '@nawa/file-parse/formats': resolve(__dirname, '../../packages/file-parse/src/formats.ts'),

  ...localAlias,

  // Bare package aliases MUST remain after their subpath aliases.
  '@nawa/electron-utils': resolve(__dirname, '../../packages/electron-utils/src/index.ts'),
  '@nawa/ai-provider': resolve(__dirname, '../../packages/ai-provider/src/index.ts'),
  '@nawa/ai-search': resolve(__dirname, '../../packages/ai-search/src/index.ts'),
  '@nawa/file-parse': resolve(__dirname, '../../packages/file-parse/src/index.ts'),
  '@nawa/font-metrics': resolve(__dirname, '../../packages/font-metrics/src/index.ts'),
  '@nawa/i18n': resolve(__dirname, '../../packages/i18n/src/index.ts'),
  '@nawa/project-store': resolve(__dirname, '../../packages/project-store/src/index.ts'),
}

export default defineConfig({
  // Main and preload use only electron + node builtins; bundle everything so
  // the packaged app doesn't rely on node_modules at runtime.
  // @nawa/* deps ship as raw TS source with extensionless imports, so they
  // must be bundled — externalizing them yields ERR_MODULE_NOT_FOUND under Node
  // (same setup as apps/slides).
  main: {
    plugins: [
      externalizeDepsPlugin({
        exclude: [
          '@nawa/odf2ooxml',
          '@nawa/branding',
          '@nawa/file-formats',
          '@nawa/docx-engine',
          '@nawa/xlsx-gateway',
          '@nawa/electron-utils',
          '@nawa/font-metrics',
          '@nawa/i18n',
          '@nawa/project-store',
          '@nawa/file-parse',
          '@nawa/ai-provider',
          '@nawa/ai-search',
        ],
      }),
    ],
    resolve: { alias: mainAlias },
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
    resolve: { alias: mainAlias },
  },

  renderer: {
    build: { minify: 'esbuild' },
    plugins: [react()],
    resolve: { alias: localAlias },
    server: {
      // Overridable so multiple Nawa dev instances can coexist (default 5173).
      port: Number(process.env.DOCS_DEV_PORT) || 5173,
      strictPort: Boolean(process.env.DOCS_DEV_PORT),
    },
  },
})

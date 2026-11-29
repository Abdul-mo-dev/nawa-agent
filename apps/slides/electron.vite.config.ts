// Modified for Nawa: product branding and upgrade compatibility.
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'

const here = dirname(fileURLToPath(import.meta.url))

// Pin resolution to this repo's workspace sources (matches tsconfig paths;
// avoids bundling stale implementations when node_modules links point elsewhere)
const workspaceAlias = {
  '@nawa/branding': resolve(here, '../../packages/branding/src/index.mjs'),
  // Subpath before the bare name: string aliases are prefix replacements
  '@nawa/pptx-engine/table-grid': resolve(here, '../../packages/pptx-engine/src/table-grid.ts'),
  '@nawa/pptx-engine/identity': resolve(here, '../../packages/pptx-engine/src/identity.ts'),
  '@nawa/pptx-engine/named-action': resolve(here, '../../packages/pptx-engine/src/named-action.ts'),
  '@nawa/pptx-engine/custgeom': resolve(here, '../../packages/pptx-engine/src/custgeom.ts'),
  '@nawa/pptx-engine/background-promote': resolve(
    here,
    '../../packages/pptx-engine/src/background-promote.ts',
  ),
  '@nawa/pptx-engine': resolve(here, '../../packages/pptx-engine/src/index.ts'),
  '@nawa/pptx-ops/op-docs': resolve(here, '../../packages/pptx-ops/src/op-docs.ts'),
  '@nawa/pptx-ops/font-size': resolve(here, '../../packages/pptx-ops/src/font-size.ts'),
  '@nawa/pptx-ops': resolve(here, '../../packages/pptx-ops/src/index.ts'),
  '@nawa/pptx-render/preset-geometry': resolve(
    here,
    '../../packages/pptx-render/src/preset-geometry.ts',
  ),
  '@nawa/pptx-render': resolve(here, '../../packages/pptx-render/src/index.ts'),
  '@nawa/pipelines/slides/layout-audit': resolve(
    here,
    '../../packages/pipelines/src/slides/layout-audit.ts',
  ),
  '@nawa/pipelines/slides': resolve(here, '../../packages/pipelines/src/slides/index.ts'),
  // Metafile (EMF/WMF) rasterizer shared with the docs engine (renderer-only: needs canvas)
  '@nawa/docx-engine/metafile': resolve(here, '../../packages/docx-engine/src/metafile.ts'),
  '@nawa/docx-engine/math': resolve(here, '../../packages/docx-engine/src/math.ts'),
}

export default defineConfig({
  // Main process/preload must bundle @nawa/* sources (they are pulled in as TS
  // source with extensionless relative imports; externalizing them under Node
  // yields ERR_MODULE_NOT_FOUND).
  main: {
    resolve: { alias: workspaceAlias },
    // Bundle opentype.js too (the packaged app ships only out/**, so external deps are unresolvable at runtime)
    plugins: [
      externalizeDepsPlugin({
        exclude: [
          '@nawa/odf2ooxml',
          '@nawa/branding',
          '@nawa/agent-core',
          '@nawa/file-formats',
          '@nawa/pptx-engine',
          '@nawa/pptx-ops',
          '@nawa/pptx-render',
          '@nawa/pipelines',
          '@nawa/ai-search',
          '@nawa/file-parse',
          '@nawa/electron-utils',
          'opentype.js',
        ],
      }),
    ],
  },
  preload: {
    // electron-utils ships raw TS source — must be bundled, not left external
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
    resolve: { alias: workspaceAlias },
    plugins: [react()],
    server: {
      port: Number(process.env.SLIDES_DEV_PORT) || 5175,
      strictPort: Boolean(process.env.SLIDES_DEV_PORT),
    },
  },
})

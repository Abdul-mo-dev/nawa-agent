// Modified for Nawa: product branding and upgrade compatibility.
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const here = dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  // Pin resolution to this repo's workspace sources (matches tsconfig paths)
  resolve: {
    alias: {
      // Subpath before the bare name: string aliases are prefix replacements
      '@nawa/pptx-engine/table-grid': resolve(here, '../../packages/pptx-engine/src/table-grid.ts'),
      '@nawa/pptx-engine/identity': resolve(here, '../../packages/pptx-engine/src/identity.ts'),
      '@nawa/pptx-engine/named-action': resolve(
        here,
        '../../packages/pptx-engine/src/named-action.ts',
      ),
      '@nawa/pptx-engine/background-promote': resolve(
        here,
        '../../packages/pptx-engine/src/background-promote.ts',
      ),
      '@nawa/pptx-engine/custgeom': resolve(here, '../../packages/pptx-engine/src/custgeom.ts'),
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
      '@nawa/docx-engine/metafile': resolve(here, '../../packages/docx-engine/src/metafile.ts'),
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'jsdom',
    testTimeout: 20000,
  },
})

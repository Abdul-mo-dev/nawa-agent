// Modified for Nawa: product branding and upgrade compatibility.
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const here = dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  resolve: {
    alias: {
      '@nawa/pptx-engine/table-grid': resolve(here, '../pptx-engine/src/table-grid.ts'),
      '@nawa/pptx-engine/identity': resolve(here, '../pptx-engine/src/identity.ts'),
      '@nawa/pptx-engine/background-promote': resolve(
        here,
        '../pptx-engine/src/background-promote.ts',
      ),
      '@nawa/pptx-engine/custgeom': resolve(here, '../pptx-engine/src/custgeom.ts'),
      '@nawa/pptx-engine': resolve(here, '../pptx-engine/src/index.ts'),
      '@nawa/pptx-render/preset-geometry': resolve(here, '../pptx-render/src/preset-geometry.ts'),
      '@nawa/pptx-render': resolve(here, '../pptx-render/src/index.ts'),
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
})

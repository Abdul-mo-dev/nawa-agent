// Modified for Nawa: bounded local ODF imports and namespace-aware validation.
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: [
      // resolve the sibling source packages by exact path (not via node_modules), so
      // a git worktree whose node_modules is linked to another checkout still
      // tests against the local engine edits. Exact regexes: a string find would
      // also swallow the engine's own '@nawa/pptx-engine/custgeom' subpath.
      {
        find: /^@nawa\/docx-engine$/,
        replacement: fileURLToPath(new URL('../docx-engine/src/index.ts', import.meta.url)),
      },
      {
        find: /^@nawa\/pptx-engine$/,
        replacement: fileURLToPath(new URL('../pptx-engine/src/index.ts', import.meta.url)),
      },
      {
        find: /^@nawa\/pptx-engine\/custgeom$/,
        replacement: fileURLToPath(new URL('../pptx-engine/src/custgeom.ts', import.meta.url)),
      },
    ],
  },
  test: {
    include: ['tests/**/*.test.ts'],
    testTimeout: 20000,
  },
})

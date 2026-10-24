// Modified for Nawa: product branding and upgrade compatibility.
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// resolve sibling source packages by path (not via node_modules), so a git
// worktree whose node_modules is linked to another checkout still tests
// against this checkout's edits (same convention as packages/pdf2docx)
const local = (rel: string) => fileURLToPath(new URL(rel, import.meta.url))

export default defineConfig({
  resolve: {
    alias: Object.entries({
      '@nawa/docx-engine/zip-splice': local('../../packages/docx-engine/src/zip-splice.ts'),
      '@nawa/docx-engine/lazy-media': local('../../packages/docx-engine/src/lazy-media.ts'),
      '@nawa/docx-engine': local('../../packages/docx-engine/src/index.ts'),
      '@nawa/font-metrics': local('../../packages/font-metrics/src/index.ts'),
      // subpath before the bare name: string aliases are prefix replacements
      '@nawa/electron-utils/legacy-office': local(
        '../../packages/electron-utils/src/legacy-office.ts',
      ),
      '@nawa/electron-utils/atomic-write': local(
        '../../packages/electron-utils/src/atomic-write.ts',
      ),
      '@nawa/electron-utils/ai-settings-store': local(
        '../../packages/electron-utils/src/ai-settings-store.ts',
      ),
      '@nawa/electron-utils/headless-export': local(
        '../../packages/electron-utils/src/headless-export.ts',
      ),
      '@nawa/electron-utils/safe-external-url': local(
        '../../packages/electron-utils/src/safe-external-url.ts',
      ),
      '@nawa/electron-utils': local('../../packages/electron-utils/src/index.ts'),
      '@nawa/ai-provider/browser': local('../../packages/ai-provider/src/browser.ts'),
      '@nawa/ai-provider/codex-app-server': local(
        '../../packages/ai-provider/src/codex-app-server.ts',
      ),
      '@nawa/ai-provider/custom-models': local('../../packages/ai-provider/src/custom-models.ts'),
      '@nawa/ai-provider': local('../../packages/ai-provider/src/index.ts'),
      '@nawa/i18n': local('../../packages/i18n/src/index.ts'),
      '@nawa/ui/chat-model-picker.css': local('../../packages/ui/src/chat-model-picker.css'),
      '@nawa/ui': local('../../packages/ui/src/index.ts'),
    }).map(([find, replacement]) => ({
      // Exact matches keep unlisted exported subpaths from becoming index.ts/subpath.
      find: new RegExp(`^${find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`),
      replacement,
    })),
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'jsdom',
    testTimeout: 20000,
  },
})

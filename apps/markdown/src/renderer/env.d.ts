// Modified for Nawa: product branding and upgrade compatibility.
/// <reference types="vite/client" />

import type { ProjectApi } from '@nawa/project-store'
import type { MarkdownApi } from '../shared/ipc'

declare global {
  interface Window {
    markdownApi: MarkdownApi
    projectApi?: Pick<
      ProjectApi,
      | 'resolveChat'
      | 'appendChat'
      | 'loadChat'
      | 'rebindChat'
      | 'loadManagedConversation'
      | 'saveManagedConversation'
    >
  }
}

export {}

// Modified for Nawa: product branding and upgrade compatibility.
/// <reference types="vite/client" />

import type { ProjectApi } from '@nawa/project-store'
import type { HtmlApi } from '../shared/ipc'

declare global {
  interface Window {
    htmlApi: HtmlApi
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

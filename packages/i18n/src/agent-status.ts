import type { Lang } from './core'
import { en } from './agent-status/en'
import { ja } from './agent-status/ja'
import { ar } from './agent-status/ar'
export const agentStatusText = (lang: Lang) => ({ en, ja, ar })[lang]

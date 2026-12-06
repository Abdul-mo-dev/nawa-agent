import type { Lang } from '@nawa/i18n'
import { en } from './agent-results/en'
import { ja } from './agent-results/ja'
import { ar } from './agent-results/ar'

export const agentResultsLabels = (lang: Lang) => ({ en, ja, ar })[lang]

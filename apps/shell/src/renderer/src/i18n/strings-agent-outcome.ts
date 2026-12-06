import type { Lang } from '@nawa/i18n'
import { en } from './agent-outcome/en'
import { ja } from './agent-outcome/ja'
import { ar } from './agent-outcome/ar'

export const agentOutcomeLabels = (lang: Lang) => ({ en, ja, ar })[lang]

import type { Lang } from '@nawa/i18n'
import { en } from './history/en'
import { ja } from './history/ja'
import { ar } from './history/ar'

export const historyLabels = (lang: Lang) => ({ en, ja, ar })[lang]

import type { Lang } from '@nawa/i18n'
import { en } from './general-agent-task/en'
import { ar } from './general-agent-task/ar'
import { ja } from './general-agent-task/ja'

const languages = { en, ar, ja }
export const agentTaskLabels = (lang: Lang): Record<keyof typeof en, string> =>
  languages[lang] ?? en

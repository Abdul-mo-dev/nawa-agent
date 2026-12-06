import type { Lang } from '@nawa/i18n'
import { en } from './i18n/chat-skills/en'
import { ar } from './i18n/chat-skills/ar'
import { ja } from './i18n/chat-skills/ja'

export const chatSkillsLabels = (lang: Lang): Record<keyof typeof en, string> =>
  ({ en, ar, ja })[lang] ?? en

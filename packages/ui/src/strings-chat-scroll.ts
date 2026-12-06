import type { Lang } from '@nawa/i18n'
import { en } from './i18n/chat-scroll/en'
import { ar } from './i18n/chat-scroll/ar'
import { ja } from './i18n/chat-scroll/ja'

export const chatScrollLabels = (lang: Lang) => ({ en, ar, ja })[lang]

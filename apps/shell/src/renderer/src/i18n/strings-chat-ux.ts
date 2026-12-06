import type { Lang } from '@nawa/i18n'
import { en } from './chat-ux/en'
import { ja } from './chat-ux/ja'
import { ar } from './chat-ux/ar'

export const chatUxLabels = (lang: Lang) => ({ en, ja, ar })[lang]

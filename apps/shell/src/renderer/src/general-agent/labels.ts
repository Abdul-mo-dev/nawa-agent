import type { Lang } from '@nawa/i18n'
import { en } from '../i18n/general-agent/en'
import { ja } from '../i18n/general-agent/ja'
import { ar } from '../i18n/general-agent/ar'

const translations = { en, ja, ar }
export const generalAgentLabels = (lang: Lang) => translations[lang]

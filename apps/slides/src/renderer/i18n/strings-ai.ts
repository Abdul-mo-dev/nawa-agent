// Modified for Nawa: product branding and upgrade compatibility.
import { defineStrings } from '@nawa/i18n'
import { en } from './ai/en'
import { ja } from './ai/ja'
import { ar } from './ai/ar'

/** User-visible copy for the ai/ panel and tool feedback (LLM prompts are not included here) */
export const aiStrings = defineStrings({
  en,
  ja,
  ar,
})

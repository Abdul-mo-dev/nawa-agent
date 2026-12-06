import { useI18n } from '../locale'
import { sidebarText } from '../../../shared/i18n/sidebar-text'
export { sidebarText, sidebarArabic } from '../../../shared/i18n/sidebar-text'
export function useSidebarText() {
  const { lang } = useI18n()
  return {
    s: (text: string, params?: Record<string, string | number>) => sidebarText(lang, text, params),
    dir: lang === 'ar' ? ('rtl' as const) : ('ltr' as const),
  }
}

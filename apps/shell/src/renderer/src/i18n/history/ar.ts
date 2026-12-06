import type { en } from './en'

export const ar = {
  filters: 'عوامل التصفية',
  historyFilters: 'عوامل تصفية السجل',
  mode: 'الوضع',
  status: 'الحالة',
  folder: 'المجلد',
  allModes: 'كل الأوضاع',
  allFolders: 'كل المجلدات',
  workspaceSelection: 'تحديد مساحة العمل',
  resetFilters: 'إعادة ضبط عوامل التصفية',
} satisfies Record<keyof typeof en, string>

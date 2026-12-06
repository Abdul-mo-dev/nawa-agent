import type { en } from './en'

export const ja = {
  filters: '絞り込み',
  historyFilters: '履歴の絞り込み',
  mode: 'モード',
  status: '状態',
  folder: 'フォルダー',
  allModes: 'すべてのモード',
  allFolders: 'すべてのフォルダー',
  workspaceSelection: 'ワークスペースの選択',
  resetFilters: '絞り込みをリセット',
} satisfies Record<keyof typeof en, string>

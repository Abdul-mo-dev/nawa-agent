import type { en } from './en'

export const ja = {
  lowerBound: '{shown} 行を表示しています。該当する結果は少なくとも {total} 行あります。',
  missing: '個別の計算結果がないファイル: {files}。',
  selectFile: '対象ファイルを選択するか、ファイル名を確認してください: {files}。',
  rowCount: '{label} は対象行数です。',
  nonblank: '{label} は {field} の空白でない値の数です。',
  distinct: '{label} は {field} の空白を除く一意の値の数です。',
  rangePolicy: '指定範囲には非表示行も含まれます。空のセルは非空数と一意の値の数から除外されます。',
  exportUnfinished: 'SQLite のエクスポートが完了せず、データベースのパスを取得できませんでした。',
  title: '検証済みの計算結果',
  records: '対象の元データ {n} 件がクエリ条件に一致しました。',
  structural:
    'これは元データのレコードに対する結果です。1 レコードが 1 つの業務上の対象を表すと仮定した解釈であり、行数だけでは対象の一意性は確認できません。',
  partial: '結果 {total} 行のうち {shown} 行を表示し、{omitted} 行は未表示です。',
  empty: '計算結果の行はありません。',
  filters: '適用した条件',
  warnings: '計算上の注意点',
  receipt: '実行記録',
} satisfies Record<keyof typeof en, string>

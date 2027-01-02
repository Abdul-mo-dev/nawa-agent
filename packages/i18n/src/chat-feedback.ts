import type { Lang as Language } from './core'

const messages = {
  request: [
    'The request failed. Review any changes before trying again.',
    'リクエストに失敗しました。再試行の前に変更内容を確認してください。',
    'تعذر إكمال الطلب. راجع التغييرات قبل إعادة المحاولة.',
  ],
  model: [
    'Check the selected model and its connection settings.',
    '選択したモデルと接続設定を確認してください。',
    'تحقق من النموذج المحدد وإعدادات الاتصال.',
  ],
  busy: [
    'The service is busy. Wait a moment and try again.',
    'サービスが混雑しています。しばらくしてから再試行してください。',
    'الخدمة مشغولة. انتظر قليلًا ثم أعد المحاولة.',
  ],
  network: [
    'Connection interrupted. Check your network and try again.',
    '接続が切れました。ネットワークを確認して再試行してください。',
    'انقطع الاتصال. تحقق من الشبكة وأعد المحاولة.',
  ],
  access: [
    'Check access to the selected resource and try again.',
    '選択したリソースへのアクセス権を確認して再試行してください。',
    'تحقق من صلاحيات الوصول إلى المورد المحدد وأعد المحاولة.',
  ],
  changed: [
    'The source changed. Refresh it before continuing.',
    'ソースが変更されました。更新してから続行してください。',
    'تغير المصدر. حدّثه قبل المتابعة.',
  ],
  full: [
    'Storage full. Free up space, then retry saving before closing this tab.',
    '保存容量が不足しています。空き容量を確保し、このタブを閉じる前に保存を再試行してください。',
    'مساحة التخزين ممتلئة. حرّر بعض المساحة ثم أعد محاولة الحفظ قبل إغلاق علامة التبويب.',
  ],
  save: [
    'Keep this tab open and retry saving.',
    'このタブを開いたまま保存を再試行してください。',
    'أبقِ علامة التبويب مفتوحة وأعد محاولة الحفظ.',
  ],
  history: [
    'Could not load the conversation. Try again.',
    '会話を読み込めません。再試行してください。',
    'تعذر تحميل المحادثة. أعد المحاولة.',
  ],
  stopped: [
    'Stopped. Review any changes before retrying.',
    '停止しました。再試行前に変更を確認してください。',
    'تم الإيقاف. راجع التغييرات قبل إعادة المحاولة.',
  ],
  export: [
    'Export interrupted. Check the output folder before trying again.',
    'エクスポートが中断されました。再試行前に出力先を確認してください。',
    'توقف التصدير. تحقق من مجلد الإخراج قبل إعادة المحاولة.',
  ],
} as const

const labels = {
  copy: ['Copy diagnostics', '診断情報をコピー', 'نسخ التشخيصات'],
  copied: ['Copied', 'コピーしました', 'تم النسخ'],
  close: ['Close', '閉じる', 'إغلاق'],
  copyFailed: [
    'Select the report and copy it manually.',
    'レポートを選択して手動でコピーしてください。',
    'حدد التقرير وانسخه يدويًا.',
  ],
  recent: [
    'Recent chat events on this device (up to 100 in 7 days). Only the report below will be copied.',
    'この端末の直近7日間のチャットイベント（最大100件）。下のレポートのみコピーします。',
    'أحداث المحادثة الأخيرة على هذا الجهاز (حتى 100 خلال 7 أيام). سيُنسخ التقرير أدناه فقط.',
  ],
  archive: ['Full archive (JSON)', '完全なアーカイブ (JSON)', 'أرشيف كامل (JSON)'],
  confirm: [
    'This archive may include drafts, previous versions, file paths, tool inputs and results. Review before sharing. Download archive?',
    '下書き、過去の版、ファイルパス、ツールの入出力が含まれる場合があります。共有前に確認してください。ダウンロードしますか？',
    'قد يشمل الأرشيف المسودات والإصدارات السابقة ومسارات الملفات ومدخلات الأدوات ونتائجها. راجعه قبل المشاركة. هل تريد تنزيله؟',
  ],
  failed: ['Failed steps', '失敗した手順', 'الخطوات الفاشلة'],
  details: ['What happened', '実行内容', 'ما حدث'],
  support: ['Troubleshooting', 'トラブルシューティング', 'استكشاف الأخطاء'],
  clear: [
    'Clear local chat diagnostics',
    'ローカルのチャット診断を消去',
    'مسح تشخيصات المحادثة المحلية',
  ],
  cleared: [
    'Diagnostics cleared. Conversations are unchanged.',
    '診断を消去しました。会話は保持されます。',
    'تم مسح التشخيصات دون تغيير المحادثات.',
  ],
  exact: ['Exact details', '正確な詳細', 'التفاصيل الدقيقة'],
  terminal: ['View terminal', '端末を表示', 'عرض الطرفية'],
  running: ['Command running', 'コマンドを実行中', 'الأمر قيد التشغيل'],
  partial: ['Partial answer', '途中までの回答', 'إجابة جزئية'],
  check: ['Configured check', '指定したチェック', 'الفحص المحدد'],
  action: ['Review action', '操作を確認', 'مراجعة الإجراء'],
  output: ['View local output', 'ローカルの出力を表示', 'عرض المخرجات المحلية'],
} as const

export type ChatFailure = keyof typeof messages
export function chatLabel(lang: Language, key: keyof typeof labels | ChatFailure): string {
  return (
    (Object.hasOwn(labels, key)
      ? labels[key as keyof typeof labels]
      : messages[key as ChatFailure])?.[lang === 'ar' ? 2 : lang === 'ja' ? 1 : 0] ??
    messages.request[0]
  )
}

/** Never interpolate upstream text into a user message or diagnostic event. */
export function chatFailure(reason: unknown, fallback: ChatFailure = 'request'): ChatFailure {
  const text = (
    reason instanceof Error ? reason.message : typeof reason === 'string' ? reason : ''
  ).slice(0, 1500)
  for (const key of Object.keys(messages) as ChatFailure[]) {
    if (text === 'Pi: ' + key || text === key) return key
    if (messages[key].some((value) => value === text)) return key
  }
  if (/storage full|disk (?:is )?full|ENOSPC|SQLITE_FULL|QuotaExceededError/i.test(text))
    return 'full'
  if (/\b429\b|rate limit|overloaded/i.test(text)) return 'busy'
  if (/\b401\b|api[ _-]?key|provider|\bmodel\b|profile|authentication/i.test(text)) return 'model'
  if (/timeout|timed out|network|connection|ECONN|fetch failed|offline/i.test(text))
    return 'network'
  if (/changed|stale|out of date/i.test(text)) return 'changed'
  if (/workspace is unavailable|permission|access denied|EACCES|EPERM|\b403\b/i.test(text))
    return 'access'
  return fallback
}

export function chatError(lang: Language, reason: unknown, fallback?: ChatFailure): string {
  return chatLabel(lang, chatFailure(reason, fallback))
}

import type { Lang } from '@nawa/i18n'

const en = {
  mode: 'Chat mode',
  workspace: 'Workspace chat',
  agent: 'General agent',
  open: 'Open general agent',
  history: 'Agent conversations',
  newChat: 'New agent chat',
  empty:
    'Ask Pi to research a topic, run a script, use a connected service, or help with another task.',
  folder: 'Working folder',
  chooseFolder: 'Choose working folder',
  defaultFolder: 'New folder for this chat',
  permissions:
    'Local commands run with your account’s permissions. For web and connected tools, review the query, URL or server arguments before allowing the request.',
  diskChanges:
    'For changes to an unsaved document, use File Chat in its editor. Commands act on the saved file.',
  openDocumentConflict:
    'This file is open in an editor. Use File Chat for changes to its unsaved content.',
  openDocument: 'Open document',
  modelSettings: 'AI & Models',
  compose: 'Message Pi…',
  send: 'Send message',
  stop: 'Stop task',
  running: 'Pi is working…',
  approval: 'Review tool request',
  waiting: 'Pi is waiting for your approval',
  allow: 'Allow once',
  deny: 'Deny',
  retry: 'Retry',
  you: 'You',
  loading: 'Loading agent chats…',
  previous: 'Show earlier activity',
}
type Labels = typeof en
const translations: Record<Lang, Labels> = {
  en,
  ja: {
    mode: 'チャットモード',
    workspace: 'ワークスペース',
    agent: '汎用エージェント',
    open: '汎用エージェントを開く',
    history: 'エージェントの会話履歴',
    newChat: '新しいエージェントチャット',
    empty: '調べもの、スクリプトの実行、接続済みサービスの操作などを Pi に依頼できます。',
    folder: '作業フォルダー',
    chooseFolder: '作業フォルダーを選択',
    defaultFolder: 'このチャット専用のフォルダー',
    permissions:
      'ローカルコマンドはあなたのアカウント権限で実行されます。ウェブや接続済みツールの利用を許可する前に、検索語、URL、サーバーに渡す引数を確認してください。',
    diskChanges:
      '未保存の文書を変更するには、エディターのファイルチャットを使用してください。コマンドはディスク上のファイルを操作します。',
    openDocumentConflict:
      'このファイルはエディターで開かれています。未保存の内容を変更するにはファイルチャットを使用してください。',
    openDocument: '文書を開く',
    modelSettings: 'AI とモデル',
    compose: 'Pi にメッセージを送信…',
    send: 'メッセージを送信',
    stop: 'タスクを停止',
    running: 'Pi が作業中…',
    approval: 'ツールの実行内容を確認',
    waiting: 'Pi が承認を待っています',
    allow: '今回のみ許可',
    deny: '拒否',
    retry: '再試行',
    you: 'あなた',
    loading: '会話を読み込み中…',
    previous: '以前の履歴を表示',
  },
  ar: {
    mode: 'وضع المحادثة',
    workspace: 'محادثة مساحة العمل',
    agent: 'الوكيل العام',
    open: 'فتح الوكيل العام',
    history: 'محادثات الوكيل',
    newChat: 'محادثة وكيل جديدة',
    empty:
      'اطلب من Pi البحث في موضوع أو تشغيل برنامج نصي أو استخدام خدمة متصلة أو مساعدتك في مهمة أخرى.',
    folder: 'مجلد العمل',
    chooseFolder: 'اختر مجلد العمل',
    defaultFolder: 'مجلد خاص بهذه المحادثة',
    permissions:
      'تعمل الأوامر المحلية بصلاحيات حسابك. راجع عبارة البحث أو الرابط أو المُدخلات المرسلة إلى الخادم قبل السماح بطلبات الويب والأدوات المتصلة.',
    diskChanges:
      'لتعديل مستند غير محفوظ، استخدم محادثة الملف في محرره. تعمل الأوامر على الملف المحفوظ.',
    openDocumentConflict: 'هذا الملف مفتوح في محرر. استخدم محادثة الملف لتعديل محتواه غير المحفوظ.',
    openDocument: 'فتح المستند',
    modelSettings: 'الذكاء الاصطناعي والنماذج',
    compose: 'أرسل رسالة إلى Pi…',
    send: 'إرسال الرسالة',
    stop: 'إيقاف المهمة',
    running: 'يعمل Pi الآن…',
    approval: 'مراجعة طلب تشغيل الأداة',
    waiting: 'ينتظر Pi موافقتك',
    allow: 'السماح مرة واحدة',
    deny: 'رفض',
    retry: 'إعادة المحاولة',
    you: 'أنت',
    loading: 'جارٍ تحميل المحادثات…',
    previous: 'عرض النشاط السابق',
  },
}
export const generalAgentLabels = (lang: Lang) => translations[lang]

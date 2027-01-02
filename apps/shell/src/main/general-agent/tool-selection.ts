import type { PiTurn } from './pi'

// Local hints only. The worker intersects them with the authorized catalog.
// A missed intent is recoverable via select_task_tools without a classifier call.
export function initialTools(
  text: string,
  context: PiTurn['context'],
  resources: PiTurn['resources'],
) {
  const wanted = new Set<string>()
  function add(...names: string[]) {
    for (const name of names) wanted.add(name)
  }
  for (const skill of context?.skills ?? []) {
    add(...(skill.requirements?.tools ?? []))
    if (skill.requirements?.mcp.length) add('mcp_list_tools')
  }
  if (resources?.files.length) add('read_attachment', 'read_file')
  if (resources?.directories.length) add('list_files', 'list_directory', 'search_contents')
  const query = text.normalize('NFKC').toLowerCase()
  const fileTypes = [query, ...(resources?.files ?? []).map((file) => file.split(/[\\/]/).pop())]
    .join(' ')
    .toLowerCase()
  const changes =
    /\b(create|write|make|build|generate|edit|update|change|modify|fix|save|draft|convert|export|merge|add|remove|replace)\b|作成|書い|変更|編集|変換|修正|أنشئ|اكتب|عدّل|تعديل|إنشاء|حول|حوّل|创建|修改|生成/.test(
      query,
    )
  if (
    /\b(weather|forecast|temperature|news|online|internet|web|research|look up|sources|exchange rate)\b|天気|気温|ニュース|ウェブ|ネット検索|طقس|الجو|الحرارة|أخبار|الويب|الإنترنت|天气|新闻|搜索/.test(
      query,
    )
  )
    add('web_search', 'web_fetch')
  if (/https?:\/\//.test(query)) add('web_fetch')
  if (/\b(mail|emails?|gmail|outlook|inbox|e-mail)\b|メール|受信箱|بريد|الإيميل|邮件/.test(query)) {
    add('connections_list_accounts', 'connections_search_mail', 'connections_read_mail')
    if (/\b(send|forward)\b|送信|أرسل|发送/.test(query)) add('connections_send_mail')
    if (/draft|下書き|مسودة|草稿/.test(query)) add('connections_draft_mail')
  }
  if (/\b(onedrive|sharepoint|google drive|dropbox)\b/.test(query))
    add('connections_list_accounts', 'connections_search_files', 'connections_read_file')
  if (
    /\b(browser|website|click|desktop|playwright|deskdive|computer use)\b|ブラウザ|クリック|متصفح|انقر|浏览器/.test(
      query,
    )
  )
    add('delegate_task', 'mcp_list_tools', 'mcp_call_tool')
  if (/\bmcp\b/.test(query)) add('mcp_list_tools', 'mcp_call_tool')
  if (
    /\b(previous|earlier|remember|history|last (?:chat|conversation|task))\b|前回|履歴|المحادثة السابقة|تذكر|上次/.test(
      query,
    )
  )
    add('search_conversation', 'get_conversation_turn', 'get_tool_result')

  const pdf = /\bpdf\b/.test(fileTypes)
  const office =
    /\b(docx?|xlsx?|pptx?|excel|spreadsheet|slides?|powerpoint|presentation|document|csv)\b|ワード|エクセル|スライド|文書|表計算|إكسل|جدول|مستند|عرض تقديمي|表格|文档/.test(
      fileTypes,
    )
  if (pdf || office) {
    add('file_read', 'open_documents')
    if (pdf) add('read_pdf')
    if (changes) {
      if (pdf) add('compose_pdf')
      if (office) add('file_apply', 'file_guide', 'file_text')
      add('file_convert', 'check_output')
    }
    if (/excel|spreadsheet|xlsx|エクセル|إكسل|表格/.test(fileTypes))
      add('read_sheet', ...(changes ? ['create_xlsx', 'apply_sheet_ops'] : []))
    if (/powerpoint|pptx|slides?|presentation|スライド|عرض تقديمي/.test(fileTypes))
      add('read_deck', ...(changes ? ['create_pptx', 'apply_slide_ops'] : []))
    if (/docx|word document|文書|مستند/.test(fileTypes))
      add('read_docx', ...(changes ? ['create_docx', 'apply_ops'] : []))
  }
  const code =
    /\b(code|coding|debug|bug|repo|repository|python|javascript|typescript|tests?|compile|refactor|git|npm|terminal|shell|powershell|bash|command|script)\b|\.(py|ts|js|tsx|rs|cpp|java)\b|コード|バグ|テスト|برمجة|الكود|اختبار|代码|测试/.test(
      query,
    )
  if (
    code ||
    (!office &&
      !pdf &&
      !wanted.has('connections_list_accounts') &&
      /\b(files?|folders?|directory|read|write|edit)\b|\.(md|txt|json)\b|ファイル|フォルダ|ملف|مجلد|文件/.test(
        query,
      ))
  ) {
    if (context?.readScope) add('read_in_scope', 'list_in_scope')
    add('read', 'ls')
    if (changes || /debug|refactor|修正|إصلاح|修复/.test(query)) add('edit', 'write')
    if (code) add('powershell', 'bash', 'start_command', 'command_status')
  }
  if (!wanted.size && /\b(today|latest|current|search for)\b|今日|最新|検索|اليوم|ابحث/.test(query))
    add('web_search', 'web_fetch')
  return [...wanted]
}

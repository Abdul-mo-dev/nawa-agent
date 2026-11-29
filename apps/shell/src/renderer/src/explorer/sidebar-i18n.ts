import { useI18n } from '../locale'
import { modelPolicyStrings } from '../i18n/strings-model-policy'
import { activityStrings } from '../i18n/strings-activity'
import { fileStatusStrings } from '../i18n/strings-file-status'

/** English is the fallback for untranslated copy, as in the Explorer catalog. */
export const sidebarArabic: Record<string, string> = {
  'Chat context': 'سياق المحادثة',
  'Conversation details': 'تفاصيل المحادثة',
  'Choose files in workspace': 'اختيار ملفات من مساحة العمل',
  'Knowledge settings': 'إعدادات المعرفة',
  'Embedding settings': 'إعدادات التضمين',
  'Server address': 'عنوان الخادم',
  'Embedding model': 'نموذج التضمين',
  'Local embedding server': 'خادم التضمين المحلي',
  'Load models': 'تحميل قائمة النماذج',
  'Choose a model': 'اختر نموذجاً',
  'Loaded model selected. Test connection to verify embeddings.':
    'تم اختيار النموذج المحمل. اختبر الاتصال للتحقق من التضمين.',
  'Choose a loaded embedding model.': 'اختر نموذج تضمين محملاً.',
  'Advanced embedding settings': 'إعدادات التضمين المتقدمة',
  'Search engine': 'محرك البحث',
  'Built-in model': 'النموذج المدمج',
  'Built-in embedding model': 'نموذج التضمين المدمج',
  'Use llama.cpp': 'استخدام llama.cpp',
  'Allow a remote embedding server': 'السماح بخادم تضمين بعيد',
  'Indexed text and search queries will be sent to this server.':
    'سيتم إرسال النص المفهرس واستعلامات البحث إلى هذا الخادم.',
  'Model revision': 'إصدار النموذج',
  'Change this when replacing model weights under the same name.':
    'غيّر هذا عند استبدال أوزان النموذج بالاسم نفسه.',
  'Conservative byte budget': 'حد تقديري محافظ للبايتات',
  'Vector dimensions (0 = detect)': 'أبعاد المتجه (0 = تلقائي)',
  'Maximum input tokens': 'الحد الأقصى لرموز الإدخال',
  'Chunk size (tokens)': 'حجم المقطع (رموز)',
  'Chunk overlap (tokens)': 'تداخل المقاطع (رموز)',
  'Chunks per request': 'المقاطع لكل طلب',
  'Concurrent requests': 'الطلبات المتزامنة',
  'Search results': 'نتائج البحث',
  'Context character limit': 'حد أحرف السياق',
  'Changing the model or chunking requires re-indexing affected files.':
    'يتطلب تغيير النموذج أو المقاطع إعادة فهرسة الملفات المتأثرة.',
  'Advanced analysis settings': 'إعدادات التحليل المتقدمة',
  'Table preparation': 'تجهيز الجداول',
  'Automatic for clear tables': 'تلقائي للجداول الواضحة',
  'Review before analysis': 'المراجعة قبل التحليل',
  'Prepare manually': 'التجهيز يدوياً',
  Save: 'حفظ',
  'MyAgent server (optional)': 'خادم MyAgent (اختياري)',
  'Discard unsaved settings?': 'تجاهل الإعدادات غير المحفوظة؟',
  'Index selected files': 'فهرسة الملفات المحددة',
  Index: 'فهرسة',
  'Indexing selected files': 'جارٍ فهرسة الملفات المحددة',
  'Indexing details': 'تفاصيل الفهرسة',
  'Select files in the main panel, then click Index.':
    'حدد الملفات في اللوحة الرئيسية، ثم انقر على فهرسة.',
  'Select files inside the opened directory.': 'حدد الملفات داخل المجلد المفتوح.',
  'Embed selected files and prepare their tables for data analysis.':
    'أنشئ تضمينات الملفات المحددة وجهز جداولها لتحليل البيانات.',
  'Indexing selected files. Progress is shown in the file table.':
    'جارٍ فهرسة الملفات المحددة. يظهر التقدم في جدول الملفات.',
  'Choose an embedding model in Knowledge settings, then click Index again.':
    'اختر نموذج تضمين في إعدادات المعرفة، ثم انقر على فهرسة مرة أخرى.',
  'Some files could not be prepared. See file status for details.':
    'تعذر تجهيز بعض الملفات. راجع حالة الملف للاطلاع على التفاصيل.',
  'Some tables could not be prepared. Hover over their analysis status in the file table for details.':
    'تعذر تجهيز بعض الجداول. مرر المؤشر على حالة تحليلها في جدول الملفات للاطلاع على التفاصيل.',
  'Review table data': 'مراجعة بيانات الجداول',
  More: 'المزيد',
  'More chat options': 'المزيد من خيارات المحادثة',
  'Chat options': 'خيارات المحادثة',
  'Workspace settings': 'إعدادات مساحة العمل',
  'Back to chat': 'العودة إلى المحادثة',
  'Select files in the main panel, then ask a question.':
    'حدد الملفات في اللوحة الرئيسية، ثم اطرح سؤالك.',
  'Select files in the main panel.': 'حدد الملفات في اللوحة الرئيسية.',
  'Ask about your files…': 'اسأل عن ملفاتك…',
  'Selection changed. This answer uses the files selected when you sent your question.':
    'تغير التحديد. تستخدم هذه الإجابة الملفات المحددة عند إرسال سؤالك.',
  Analysis: 'التحليل',
  'Not indexed': 'لم تتم الفهرسة',
  'Waiting to index': 'في انتظار الفهرسة',
  'Checking file…': 'جارٍ فحص الملف…',
  'Indexed for search': 'مفهرس للبحث',
  'Partially indexed': 'تمت الفهرسة جزئياً',
  'Indexing stopped': 'توقفت الفهرسة',
  'File changed — index needs updating': 'تغير الملف — يلزم تحديث الفهرس',
  'File changed — data needs updating': 'تغير الملف — يلزم تحديث البيانات',
  'Preparing data…': 'جارٍ تجهيز البيانات…',
  'Waiting to prepare data': 'في انتظار تجهيز البيانات',
  'Ready for analysis': 'جاهز للتحليل',
  'Source file unavailable': 'الملف المصدر غير متاح',
  'Embedding settings changed — index needs updating': 'تغيرت إعدادات التضمين — يلزم تحديث الفهرس',
  'The saved file content or embedding settings differ from the indexed snapshot.':
    'يختلف محتوى الملف المحفوظ أو إعدادات التضمين عن النسخة المفهرسة.',
  'Right-click the file and choose Reindex / refresh for file chat. Unchanged content is reused.':
    'انقر بزر الفأرة الأيمن على الملف واختر إعادة فهرسة / تحديث لمحادثة الملفات. يُعاد استخدام المحتوى الذي لم يتغير.',
  'The saved file differs from the prepared table snapshot.':
    'يختلف الملف المحفوظ عن نسخة الجداول المجهزة.',
  'Right-click the file and choose Prepare tables for analysis, then review any flagged table decisions.':
    'انقر بزر الفأرة الأيمن على الملف واختر تجهيز الجداول للتحليل، ثم راجع القرارات المطلوبة للجداول.',
  'Review the table headers, included rows, column types and units using Review table data in More actions.':
    'راجع عناوين الجداول والصفوف المشمولة وأنواع الأعمدة والوحدات باستخدام مراجعة بيانات الجداول في مزيد من الإجراءات.',
  'Check the server address and API key in Knowledge settings, then retry indexing.':
    'تحقق من عنوان الخادم ومفتاح API في إعدادات المعرفة، ثم أعد محاولة الفهرسة.',
  'Unlock the file or save an unencrypted copy, then retry.':
    'افتح قفل الملف أو احفظ نسخة غير مشفرة، ثم أعد المحاولة.',
  'Check file permissions and close any application locking the file, then retry.':
    'تحقق من أذونات الملف وأغلق أي تطبيق يقفل الملف، ثم أعد المحاولة.',
  'Load an embedding model and check its model name, server address and settings in Knowledge, then retry indexing.':
    'حمّل نموذج تضمين وتحقق من اسم النموذج وعنوان الخادم وإعداداته في المعرفة، ثم أعد محاولة الفهرسة.',
  'Check that the embedding server is running and its address is correct in Knowledge settings, then retry indexing.':
    'تحقق من تشغيل خادم التضمين وصحة عنوانه في إعدادات المعرفة، ثم أعد محاولة الفهرسة.',
  'Check that the file still exists and its drive or folder is accessible, then retry.':
    'تحقق من وجود الملف وإمكانية الوصول إلى القرص أو المجلد، ثم أعد المحاولة.',
  'Save a copy in a supported format, then index or prepare that copy.':
    'احفظ نسخة بتنسيق مدعوم، ثم فهرس أو جهز تلك النسخة.',
  'Use a smaller file or adjust the relevant limit in Knowledge settings, then retry.':
    'استخدم ملفاً أصغر أو عدّل الحد المناسب في إعدادات المعرفة، ثم أعد المحاولة.',
  'Fix the reported issue, then right-click the file and choose Reindex / refresh for file chat.':
    'عالج المشكلة المذكورة، ثم انقر بزر الفأرة الأيمن على الملف واختر إعادة فهرسة / تحديث لمحادثة الملفات.',
  'Fix the reported issue, then right-click the file and choose Prepare tables for analysis.':
    'عالج المشكلة المذكورة، ثم انقر بزر الفأرة الأيمن على الملف واختر تجهيز الجداول للتحليل.',
  'Embed selected files and prepare their tables. Indexed files refresh automatically after saving.':
    'تضمين الملفات المحددة وتجهيز جداولها. يتم تحديث الملفات المفهرسة تلقائيًا بعد الحفظ.',
  'Needs a decision': 'يحتاج إلى قرار',
  'Data preparation failed': 'تعذر تجهيز البيانات',
  'No table data': 'لا توجد بيانات جدولية',
  '{completed} of {total} passages embedded · {percent}%':
    'تم تضمين {completed} من {total} مقاطع · {percent}٪',
  '{count} passages': '{count} مقاطع',
  'Indexed: {date}': 'تاريخ الفهرسة: {date}',
  '{count} rows processed': 'تمت معالجة {count} صفوف',
  '{tables} tables · {rows} included rows': '{tables} جداول · {rows} صفوف مشمولة',
  'Selected-file indexing': 'فهرسة الملفات المحددة',
  'Allow the configured MyAgent service to read and index these files.':
    'السماح لخدمة MyAgent المحددة بقراءة هذه الملفات وفهرستها.',
  'Allow sending file text to the configured embedding endpoint for indexing.':
    'السماح بإرسال نص الملفات إلى خدمة التضمين المحددة للفهرسة.',
  'Prepare & export': 'تجهيز وتصدير',
  'Ask the agent to prepare and review selected tables, then export SQLite. Source files are kept unchanged.':
    'اطلب من الوكيل تجهيز الجداول المحددة ومراجعتها، ثم تصدير قاعدة SQLite. تبقى ملفات المصدر دون تغيير.',
  'Use Prepare & export in Chat to let the agent review selected tables and export SQLite. Manual import and review are available here when needed.':
    'استخدم «تجهيز وتصدير» في المحادثة ليقوم الوكيل بمراجعة الجداول المحددة وتصدير SQLite. يتوفر الاستيراد والمراجعة اليدويان هنا عند الحاجة.',
  'Preparing…': 'جارٍ التجهيز…',
  'Prepare and export tables': 'تجهيز الجداول وتصديرها',
  'Select individual table files first.': 'حدد ملفات الجداول أولاً.',
  'Select at most 256 files.': 'حدد 256 ملفاً كحد أقصى.',
  'Rebuild and restart Nawa to enable table export.': 'أعد بناء Nawa وتشغيله لتفعيل تصدير الجداول.',
  'Prepare clear selected tables locally and export complete tables as CSV. Source files are kept unchanged.':
    'جهّز الجداول المحددة الواضحة محلياً وصدّر جميع صفوفها بصيغة CSV. تبقى ملفات المصدر دون تغيير.',
  'Preparing selected tables and exporting Ready tables…':
    'جارٍ تجهيز الجداول المحددة وتصدير الجداول الجاهزة…',
  '{tables} tables exported · {rows} rows': 'تم تصدير {tables} جدولاً · {rows} صفاً',
  '{approved} automatically approved · {ready} already Ready · {pending} need a decision':
    'تم اعتماد {approved} تلقائياً · {ready} جاهزة مسبقاً · {pending} تحتاج إلى قرار',
  '{unsupported} unsupported files · {failed} failed files':
    '{unsupported} ملفات غير مدعومة · {failed} ملفات تعذر تجهيزها',
  'Show exports': 'عرض الملفات المصدّرة',
  'CSV files contain every included row. The manifest records source versions, policies and skipped tables.':
    'تحتوي ملفات CSV على جميع الصفوف المشمولة. يسجل ملف البيان إصدارات المصادر والسياسات والجداول التي لم تُصدّر.',
  'Tables and files needing attention': 'جداول وملفات تحتاج إلى معالجة',
  'See the manifest for the complete table status and policies.':
    'راجع ملف البيان للاطلاع على حالة جميع الجداول وسياساتها.',
  'File limits': 'حدود الملفات',
  'OCR and Office': 'التعرف على النصوص وOffice',
  'Visual extraction': 'استخراج المحتوى المرئي',
  'Timeouts and retries': 'المهلة وإعادة المحاولة',
  'Connection details': 'تفاصيل الاتصال',
  Help: 'المساعدة',
  Parameters: 'المعاملات',
  'Document tools': 'أدوات المستندات',
  'Browse the document tools available from the connected MyAgent server.':
    'تصفّح أدوات المستندات المتاحة من خادم MyAgent المتصل.',
  'Available MyAgent document tools': 'أدوات مستندات MyAgent المتاحة',
  'Enable file search': 'تفعيل البحث في الملفات',
  'Refresh details': 'تفاصيل التحديث',
  'Tool scope': 'نطاق الأدوات',
  'Selected file types': 'أنواع الملفات المحددة',
  'All server document tools': 'جميع أدوات مستندات الخادم',
  'Select individual files in Explorer, or choose all server document tools.':
    'حدّد ملفات فردية في المستكشف، أو اختر جميع أدوات مستندات الخادم.',
  'Find a tool': 'البحث عن أداة',
  'Search tool names or descriptions': 'ابحث في أسماء الأدوات أو أوصافها',
  'Search tools': 'البحث عن الأدوات',
  'Refresh tools': 'تحديث الأدوات',
  'Load more tools': 'تحميل المزيد من الأدوات',
  'Save or discard the connection changes before loading tools.':
    'احفظ تغييرات الاتصال أو تجاهلها قبل تحميل الأدوات.',
  'Loading tool definitions…': 'جارٍ تحميل تعريفات الأدوات…',
  '{shown} of {total} tools': '{shown} من {total} أداة',
  'No tools match this search or file-type filter.':
    'لا توجد أدوات تطابق البحث أو مرشح أنواع الملفات.',
  'Using these tools': 'استخدام هذه الأدوات',
  'Browse the tools this MyAgent server exposes to Nawa. This lists definitions and does not read file contents or require indexing.':
    'تصفّح الأدوات التي يتيحها خادم MyAgent لـ Nawa. تعرض هذه القائمة التعريفات دون قراءة محتوى الملفات أو اشتراط فهرستها.',
  'Ask the assistant in Chat; it chooses tools for the selected files. Reading content requires a current index. Files shows readiness automatically; Verify selected files checks current source snapshots.':
    'اطلب من المساعد في المحادثة؛ فهو يختار الأدوات للملفات المحددة. تتطلب قراءة المحتوى فهرسًا حديثًا. تعرض «الملفات» الجاهزية تلقائيًا؛ ويتحقق زر «التحقق من الملفات المحددة» من النسخ الحالية للمصادر.',
  'The tool catalog changed. Refresh the list before loading more.':
    'تغيّرت قائمة الأدوات. حدّث القائمة قبل تحميل المزيد.',
  Files: 'الملفات',
  Tables: 'الجداول',
  Setup: 'الإعداد',
  Enabled: 'مفعّل',
  'Knowledge navigation': 'التنقل في المعرفة',
  'File search actions': 'إجراءات البحث في الملفات',
  'Table analysis actions': 'إجراءات تحليل الجداول',
  'Knowledge setup': 'إعداد المعرفة',
  'Settings area': 'قسم الإعدادات',
  'Connection and search': 'الاتصال والبحث',
  'Server status and readiness': 'حالة الخادم وجاهزيته',
  'Models and embeddings': 'النماذج والتضمين',
  'Shared folders': 'المجلدات المشتركة',
  'Extraction and indexing': 'الاستخراج والفهرسة',
  'Server launch': 'تشغيل الخادم',
  'Table settings': 'إعدادات الجداول',
  'Back to files': 'العودة إلى الملفات',
  'Configure file search': 'إعداد البحث في الملفات',
  'Configure and enable file search in Setup.': 'اضبط البحث في الملفات وفعّله من قسم الإعداد.',
  'Index the whole directory': 'فهرسة المجلد بالكامل',
  'Use this to prepare all supported files in this directory. It does not select those files for chat.':
    'استخدم هذا لتجهيز جميع الملفات المدعومة في هذا المجلد. لا يتم تحديد هذه الملفات للمحادثة.',
  'Select files in Explorer, check their index, then refresh the files that need it. Only selected files can be read by the assistant.':
    'حدّد الملفات في المستكشف، وافحص فهرستها، ثم حدّث الملفات التي تحتاج إلى ذلك. يستطيع المساعد قراءة الملفات المحددة فقط.',
  'Choose a search backend, save its connection, and set retrieval limits.':
    'اختر خدمة البحث، واحفظ اتصالها، واضبط حدود الاسترجاع.',
  'Check MyAgent readiness or start, stop, and restart its server.':
    'افحص جاهزية MyAgent أو شغّل خادمه وأوقفه وأعد تشغيله.',
  'Configure the models MyAgent uses for indexing and classification. Nawa’s chat model is separate.':
    'اضبط النماذج التي يستخدمها MyAgent للفهرسة والتصنيف. نموذج محادثة Nawa مستقل.',
  'Choose the directories MyAgent can index. This does not select files for the assistant.':
    'اختر المجلدات التي يستطيع MyAgent فهرستها. لا يتم تحديد ملفات للمساعد بذلك.',
  'Set supported formats, OCR paths, visual extraction, and indexing limits.':
    'اضبط الصيغ المدعومة ومسارات OCR والاستخراج البصري وحدود الفهرسة.',
  'Choose the installed Windows service or a local MyAgent executable.':
    'اختر خدمة Windows المثبتة أو برنامج MyAgent محليًا.',
  'Configure Nawa’s local table imports and analytical limits.':
    'اضبط استيراد الجداول محليًا في Nawa وحدود التحليل.',
  'Check readiness': 'فحص الجاهزية',
  'Readiness diagnostics': 'تشخيص الجاهزية',
  'Checked at': 'وقت الفحص',
  'Chat model starts on demand': 'يبدأ نموذج المحادثة عند الطلب',
  'Chat model ready': 'نموذج المحادثة جاهز',
  'Chat model needs attention': 'يحتاج نموذج المحادثة إلى مراجعة',
  'Check the chat provider URL/model below, or inspect its managed runtime in MyAgent.Server.UI.':
    'راجع عنوان مزود المحادثة والنموذج أدناه، أو افحص تشغيله المُدار في MyAgent.Server.UI.',
  'Provider readiness could not be checked. Verify the connection and server status.':
    'تعذّر فحص جاهزية المزود. تحقّق من الاتصال وحالة الخادم.',
  'Set the LibreOffice path in extraction settings, or install LibreOffice using MyAgent.Server.UI Setup.':
    'حدّد مسار LibreOffice في إعدادات الاستخراج، أو ثبّته من تبويب Setup في MyAgent.Server.UI.',
  'Configure an embedding model below, then refresh the affected files.':
    'حدّد نموذج تضمين أدناه، ثم حدّث فهرسة الملفات المتأثرة.',
  'Check this component in MyAgent.Server.UI before retrying the affected operation.':
    'افحص هذا المكوّن في MyAgent.Server.UI قبل إعادة محاولة العملية المتأثرة.',
  'This checks MyAgent’s provider and reported components. Embedding connectivity and OCR availability are checked when indexing or extraction runs.':
    'يفحص هذا مزود MyAgent والمكوّنات التي يبلغ عنها. يتم فحص اتصال التضمين وتوفر OCR عند الفهرسة أو الاستخراج.',
  'Copy readiness diagnostics': 'نسخ تشخيص الجاهزية',
  'Readiness diagnostics copied.': 'تم نسخ تشخيص الجاهزية.',
  'Blank extractor paths use MyAgent’s installed defaults. These settings do not install software. After saving, restart if requested and refresh affected files.':
    'تستخدم مسارات الاستخراج الفارغة إعدادات MyAgent الافتراضية المثبتة. هذه الإعدادات لا تثبّت البرامج. بعد الحفظ، أعد التشغيل إن طُلب، وحدّث فهرسة الملفات المتأثرة.',
  'Tesseract OCR executable path': 'مسار برنامج Tesseract OCR',
  'LibreOffice executable path': 'مسار برنامج LibreOffice',
  'Maximum pages per file (0 = unlimited)': 'الحد الأقصى للصفحات لكل ملف (0 = بلا حد)',
  'Extract embedded images': 'استخراج الصور المضمنة',
  'Render pages for visual extraction': 'تحويل الصفحات إلى صور للاستخراج البصري',
  'Maximum images per file': 'الحد الأقصى للصور لكل ملف',
  'Visual extraction timeout (seconds)': 'مهلة الاستخراج البصري (ثوانٍ)',
  'Visual extraction retries': 'عدد محاولات الاستخراج البصري',
  'Selected-file readiness': 'جاهزية الملفات المحددة',
  '{count} individual files selected': '{count} ملفات محددة بشكل فردي',
  'Select individual files in Explorer to see search and table readiness. Selected folders are not expanded.':
    'حدّد ملفات فردية في المستكشف لعرض جاهزية البحث والجداول. لا يتم توسيع المجلدات المحددة.',
  'Select at most 256 files to check readiness.': 'حدّد 256 ملفًا كحد أقصى للتحقق من الجاهزية.',
  'Embedding search finds passages; table analysis calculates over reviewed rows. Keyword search works without embeddings.':
    'يعثر بحث التضمين على المقاطع ذات الصلة، ويحسب تحليل الجداول النتائج من الصفوف المُراجعة. يعمل البحث بالكلمات دون تضمين.',
  'Use Tables to prepare or review data before calculations.':
    'استخدم «الجداول» لإعداد البيانات أو مراجعتها قبل إجراء الحسابات.',
  Search: 'البحث',
  'Keyword only': 'كلمات مفتاحية فقط',
  'Prepared — source not verified': 'مُجهّز — لم يتم التحقق من المصدر',
  Unavailable: 'غير متاح',
  'Verify selected files': 'التحقق من الملفات المحددة',
  'Indexed — source not verified': 'مفهرس — لم يتم التحقق من المصدر',
  'Review required': 'تحتاج إلى مراجعة',
  'Source changed': 'تغير المصدر',
  'Table unavailable': 'الجدول غير متاح',
  'Not a table': 'ليس جدولًا',
  'Not prepared': 'لم يُجهّز',
  'Indexing failed': 'فشلت الفهرسة',
  'Checking selected files…': 'جارٍ فحص الملفات المحددة…',
  'Ready — snapshot verified': 'جاهز — تم التحقق من النسخة المفهرسة',
  'Needs attention': 'يحتاج إلى مراجعة',
  'Needs indexing': 'يحتاج إلى فهرسة',
  'Refresh this file to create its MyAgent mapping and index.':
    'حدّث فهرسة هذا الملف لإنشاء ربطه وفهرسه في MyAgent.',
  'Local bytes and the indexed snapshot match.': 'يتطابق محتوى الملف المحلي مع النسخة المفهرسة.',
  'Content tools verify this file again when used.':
    'تتحقق أدوات المحتوى من هذا الملف مجددًا عند استخدامه.',
  'I allow MyAgent to read these selected files and refresh their shared index using its configured processing services.':
    'أسمح لـ MyAgent بقراءة هذه الملفات المحددة وتحديث فهرسها المشترك باستخدام خدمات المعالجة المضبوطة لديه.',
  'Refresh selected files': 'تحديث فهرسة الملفات المحددة',
  'Retry failed files': 'إعادة محاولة الملفات الفاشلة',
  'Only the files chosen when this action starts are refreshed. Selection changes affect the next action. Refresh also reapplies extraction settings to unchanged files.':
    'يتم تحديث فهرسة الملفات المحددة عند بدء الإجراء فقط. تغييرات التحديد تؤثر على الإجراء التالي. يعيد التحديث تطبيق إعدادات الاستخراج حتى على الملفات التي لم تتغير.',
  'Latest selected-file refresh': 'آخر تحديث لفهرسة الملفات المحددة',
  Refreshed: 'تم التحديث',
  'MyAgent settings': 'إعدادات MyAgent',
  'MyAgent connection': 'اتصال MyAgent',
  Connection: 'الاتصال',
  'Save connection': 'حفظ الاتصال',
  'Generate new service key': 'إنشاء مفتاح خدمة جديد',
  'Connect to MyAgent and manage its server, models, and shared document folders. Nawa’s chat model is configured separately.':
    'اتصل بـ MyAgent وأدر خادمه ونماذجه ومجلدات المستندات المشتركة. يتم إعداد نموذج محادثة Nawa بشكل منفصل.',
  'Saving this connection switches file search to MyAgent. Enter its service key; the local embedding key will not be reused.':
    'حفظ هذا الاتصال يحوّل البحث في الملفات إلى MyAgent. أدخل مفتاح خدمته؛ لن يُستخدم مفتاح التضمين المحلي.',
  'Managing MyAgent…': 'جارٍ إدارة MyAgent…',
  'Unsaved MyAgent settings': 'إعدادات MyAgent غير محفوظة',
  'Server status': 'حالة الخادم',
  'Refresh status': 'تحديث الحالة',
  Connected: 'متصل',
  'Not connected. Save the connection, then start or refresh the server.':
    'غير متصل. احفظ الاتصال، ثم شغّل الخادم أو حدّث حالته.',
  'Start server': 'تشغيل الخادم',
  'Stop server': 'إيقاف الخادم',
  'Restart server': 'إعادة تشغيل الخادم',
  'Confirm server action': 'تأكيد إجراء الخادم',
  'Stopping or restarting MyAgent interrupts its active chats, indexing, and model requests, including other clients.':
    'إيقاف MyAgent أو إعادة تشغيله يقطع المحادثات والفهرسة وطلبات النماذج النشطة، بما فيها طلبات العملاء الآخرين.',
  'Confirm stop': 'تأكيد الإيقاف',
  'Confirm restart': 'تأكيد إعادة التشغيل',
  'Restart required': 'إعادة التشغيل مطلوبة',
  'Server configuration': 'إعدادات الخادم',
  'Chat and classification model': 'نموذج المحادثة والتصنيف',
  'Chat API base URL': 'عنوان API للمحادثة',
  'MyAgent chat model': 'نموذج محادثة MyAgent',
  'Managed chat runtime': 'بيئة نموذج المحادثة المُدارة',
  'Runtime selection controls startup. Enter that runtime’s API URL and served model alias in the fields above.':
    'اختيار البيئة يتحكم في تشغيلها. أدخل عنوان API واسم النموذج الذي توفره هذه البيئة في الحقول أعلاه.',
  'External API / manual endpoint': 'API خارجي / عنوان يدوي',
  'Chat provider API key': 'مفتاح API لمزوّد المحادثة',
  'Embedding provider API key': 'مفتاح API لمزوّد التضمين',
  'Stored on MyAgent — blank keeps the current key':
    'محفوظ في MyAgent — اتركه فارغًا للاحتفاظ بالمفتاح',
  'Optional provider key': 'مفتاح المزوّد الاختياري',
  'Remove stored key': 'إزالة المفتاح المحفوظ',
  'Context window tokens (0 = automatic)': 'رموز نافذة السياق (0 = تلقائي)',
  'Maximum output tokens (0 = automatic)': 'الحد الأقصى لرموز الإخراج (0 = تلقائي)',
  'Chat request timeout (seconds)': 'مهلة طلب المحادثة بالثواني',
  'Concurrent chat requests': 'طلبات المحادثة المتزامنة',
  'After changing embedding or extraction settings, index / refresh the affected files in Knowledge.':
    'بعد تغيير إعدادات التضمين أو الاستخراج، افهرس الملفات المتأثرة أو حدّث فهرستها من تبويب المعرفة.',
  'MyAgent embedding API URL': 'عنوان API للتضمين في MyAgent',
  'MyAgent embedding model': 'نموذج تضمين MyAgent',
  'Managed embedding runtime': 'بيئة نموذج التضمين المُدارة',
  'Allow sending indexed text to a remote embedding provider':
    'السماح بإرسال النص المفهرس إلى مزوّد تضمين بعيد',
  'Embedding batch size': 'حجم دفعة التضمين',
  'Embedding timeout (seconds)': 'مهلة التضمين بالثواني',
  'Shared RAG folders': 'مجلدات RAG المشتركة',
  'MyAgent can index files inside these folders. The assistant can read only files selected in Nawa. Folder changes require a server restart.':
    'يمكن لـ MyAgent فهرسة الملفات داخل هذه المجلدات. يستطيع المساعد قراءة الملفات المحددة في Nawa فقط. تغيير المجلدات يتطلب إعادة تشغيل الخادم.',
  'Folder ID': 'معرّف المجلد',
  'Folder display name': 'اسم المجلد المعروض',
  'Shared folder path': 'مسار المجلد المشترك',
  'Choose folder': 'اختيار مجلد',
  'Remove folder': 'إزالة المجلد',
  'Add shared folder': 'إضافة مجلد مشترك',
  'Indexing and visual extraction': 'الفهرسة والاستخراج المرئي',
  'Allowed file extensions': 'امتدادات الملفات المسموح بها',
  'Files per indexing job': 'الملفات لكل مهمة فهرسة',
  'Maximum file size (MiB)': 'الحد الأقصى لحجم الملف (MiB)',
  'Visual extraction mode': 'وضع الاستخراج المرئي',
  'Visual model': 'النموذج المرئي',
  'Allow remote visual extraction': 'السماح بالاستخراج المرئي البعيد',
  'Unsaved server changes': 'تغييرات الخادم غير محفوظة',
  'Server settings loaded': 'تم تحميل إعدادات الخادم',
  'Discard server changes': 'تجاهل تغييرات الخادم',
  'Save server settings': 'حفظ إعدادات الخادم',
  'Server settings saved. Restart MyAgent to apply these changes.':
    'تم حفظ إعدادات الخادم. أعد تشغيل MyAgent لتطبيق التغييرات.',
  'Server settings saved and applied.': 'تم حفظ إعدادات الخادم وتطبيقها.',
  'Server settings saved.': 'تم حفظ إعدادات الخادم.',
  'Managed model runtimes': 'بيئات النماذج المُدارة',
  'Model not configured': 'النموذج غير مُعدّ',
  'Start model': 'تشغيل النموذج',
  'Stop model': 'إيقاف النموذج',
  'Model runtime updated.': 'تم تحديث بيئة النموذج.',
  'Local server launch': 'تشغيل الخادم المحلي',
  'Windows service': 'خدمة Windows',
  'Launch mode': 'وضع التشغيل',
  'Server process': 'عملية الخادم',
  'MyAgent server executable': 'الملف التنفيذي لخادم MyAgent',
  'Choose server executable': 'اختيار ملف الخادم التنفيذي',
  'Server configuration directory': 'مجلد إعدادات الخادم',
  'Choose configuration directory': 'اختيار مجلد الإعدادات',
  'Discard launch changes': 'تجاهل تغييرات التشغيل',
  'Save launch settings': 'حفظ إعدادات التشغيل',
  'Local launch settings saved.': 'تم حفظ إعدادات التشغيل المحلي.',
  'MyAgent stopped.': 'تم إيقاف MyAgent.',
  'MyAgent restarted.': 'تمت إعادة تشغيل MyAgent.',
  'MyAgent is running.': 'MyAgent قيد التشغيل.',
  'Metadata-only response': 'إجابة من بيانات الملفات الوصفية فقط',
  'No file sources to recheck': 'لا توجد مصادر ملفات لإعادة التحقق',
  'Skipped preparation': 'تجهيز لم يكن مطلوبًا',
  'Technical steps': 'الخطوات التقنية',
  Incomplete: 'غير مكتمل',
  Skipped: 'تم التخطي',
  'Continue answer': 'متابعة الإجابة',
  'Source evidence': 'دليل المصدر',
  'Checking source version…': 'جارٍ التحقق من نسخة المصدر…',
  'Source version matches this evidence.': 'نسخة المصدر مطابقة لهذا الدليل.',
  'The source changed or is unavailable. This is an earlier excerpt.':
    'تغيّر المصدر أو أصبح غير متاح. هذا مقتطف سابق.',
  'Check saved files on demand': 'تحقق من الملفات المحفوظة عند الحاجة',
  'Verifying answer sources': 'جارٍ التحقق من مصادر الإجابة',
  'Answer sources verified': 'تم التحقق من مصادر الإجابة',
  'Checking prior sources': 'جارٍ التحقق من المصادر السابقة',
  'Prior sources checked': 'تم التحقق من المصادر السابقة',
  'Preparing workbook metadata': 'جارٍ تجهيز معلومات المصنف',
  'Workbook metadata ready': 'معلومات المصنف جاهزة',
  'Workbook metadata unavailable': 'معلومات المصنف غير متاحة',
  'Reused verified workbook metadata': 'أعيد استخدام معلومات المصنف المتحقق منها',
  'Saving conversation': 'جارٍ حفظ المحادثة',
  'Conversation saved': 'تم حفظ المحادثة',
  'Conversation save failed': 'تعذر حفظ المحادثة',
  'Operation summary': 'ملخص العملية',
  'Request activity': 'نشاط الطلب',
  'Review action': 'مراجعة الإجراء',
  Working: 'جارٍ العمل',
  Worked: 'اكتمل العمل',
  Activity: 'النشاط',
  Running: 'جارٍ التنفيذ',
  Completed: 'مكتمل',
  Failed: 'فشل',
  Stopped: 'متوقف',
  'Waiting for you': 'بانتظارك',
  'Request failed': 'فشل الطلب',
  '{count} steps': '{count} خطوات',
  '1 step': 'خطوة واحدة',
  '{count} failed steps': '{count} خطوات فاشلة',
  '{count} selected files': '{count} ملفات محددة',
  '{count} earlier steps omitted': 'حُذفت تفاصيل {count} خطوات سابقة',
  'Native editor': 'المحرر الأصلي',
  'Tool arguments': 'مدخلات الأداة',
  'Result details': 'تفاصيل النتيجة',
  'Debug details': 'تفاصيل التشخيص',
  'Copy diagnostics': 'نسخ بيانات التشخيص',
  Copied: 'نُسخت',
  'Could not copy. Select details below.': 'تعذر النسخ. حدد التفاصيل أدناه.',
  'Local, bounded tool details. May include file content. Review before sharing.':
    'تفاصيل أدوات محلية ومحدودة الحجم. قد تتضمن محتوى الملفات. راجعها قبل المشاركة.',
  'Checking saved files': 'جارٍ التحقق من الملفات المحفوظة',
  'Saved files checked': 'تم التحقق من الملفات المحفوظة',
  'File check incomplete': 'التحقق من الملفات غير مكتمل',
  'Finding available file tools': 'جارٍ البحث عن أدوات الملفات المتاحة',
  'File tools ready': 'أدوات الملفات جاهزة',
  'MyAgent tools ready': 'أدوات MyAgent جاهزة',
  'MyAgent tools unavailable': 'أدوات MyAgent غير متاحة',
  'Review changes before saving': 'مراجعة التغييرات قبل الحفظ',
  'Approve preparation': 'الموافقة على التحضير',
  'Approve file action': 'الموافقة على إجراء الملف',
  Approved: 'تمت الموافقة',
  Declined: 'مرفوض',
  'Response did not complete': 'لم تكتمل الاستجابة',
  'Calling chat model': 'جارٍ استدعاء نموذج المحادثة',
  'Model response received': 'تم استلام استجابة النموذج',
  'Model request failed': 'فشل طلب النموذج',
  'Model request stopped': 'توقف طلب النموذج',
  'MyAgent document tools': 'أدوات المستندات في MyAgent',
  'The assistant can read pages, sections and slides, inspect visuals, query spreadsheets and classify text in selected indexed files. Nawa keeps its editing and reviewed-table tools.':
    'يمكن للمساعد قراءة الصفحات والأقسام والشرائح، وفحص المحتوى المرئي، والاستعلام عن الجداول وتصنيف النص في الملفات المحددة والمفهرسة. يحتفظ Nawa بأدوات التحرير وتحليل الجداول المُراجعة.',
  'Visual analysis and text classification use MyAgent’s configured models, which may be remote. Classifications are saved on the server. Document-tool calls allow at least 3 minutes; classification allows at least 10 minutes. Stop in chat cancels the request.':
    'يستخدم التحليل المرئي وتصنيف النص نماذج MyAgent المُعدّة، وقد تكون بعيدة. تُحفظ التصنيفات على الخادم. مهلة أدوات المستندات 3 دقائق على الأقل، والتصنيف 10 دقائق على الأقل. يتيح زر الإيقاف في المحادثة إلغاء الطلب.',
  'Chats using “Default” follow this setting. A specific model selected in Chat stays with that conversation.':
    'تتبع المحادثات التي تستخدم «الافتراضي» هذا الإعداد. يبقى النموذج المحدد صراحةً في تبويب المحادثة مرتبطًا بتلك المحادثة.',
  'Use form': 'استخدام النموذج',
  'Advanced policy JSON': 'سياسة JSON المتقدمة',
  'Settings saved. Re-index files after changing the embedding model or chunking.':
    'حُفظت الإعدادات. أعد فهرسة الملفات بعد تغيير نموذج التضمين أو تقسيم النص.',
  'Some paths could not be verified. Earlier answers may be out of date.':
    'تعذر التحقق من بعض المسارات. قد تكون الإجابات السابقة قديمة.',
  Model: 'النموذج',
  'Chat model': 'نموذج المحادثة',
  Default: 'الافتراضي',
  'configured model': 'النموذج المُعدّ',
  'Default provider model': 'نموذج المزود الافتراضي',
  'Removed model — choose another': 'أُزيل النموذج — اختر غيره',
  'Add saved models in Models.': 'أضف نماذج محفوظة في تبويب النماذج.',
  'This chat’s saved model was removed. Choose a model before sending.':
    'أُزيل النموذج المحفوظ لهذه المحادثة. اختر نموذجًا قبل الإرسال.',
  'Provider connection': 'اتصال المزود',
  'Nawa chat model': 'نموذج محادثة ناوا',
  'Saved key · enter a replacement': 'مفتاح محفوظ · أدخل مفتاحًا بديلًا',
  'Remove saved key': 'إزالة المفتاح المحفوظ',
  'A selected path is outside the opened workspace folders. Add its folder to use it in Chat.':
    'يوجد مسار محدد خارج مجلدات مساحة العمل المفتوحة. أضف مجلده لاستخدامه في المحادثة.',
  '{count} selected paths are outside the opened workspace folders. Add their folders to use them in Chat.':
    'يوجد {count} من المسارات المحددة خارج مجلدات مساحة العمل المفتوحة. أضف مجلداتها لاستخدامها في المحادثة.',
  'Select at most 256 files and folders for one request.':
    'حدّد 256 ملفًا ومجلدًا كحد أقصى لكل طلب.',
  'Outside workspace': 'خارج مساحة العمل',
  'Prepare & export selected files': 'تجهيز الملفات المحددة وتصديرها',
  'Model settings changed in another editor. Reload the current settings before saving.':
    'تغيرت إعدادات النموذج في محرر آخر. أعد تحميل الإعدادات الحالية قبل الحفظ.',
  'Reload current settings': 'إعادة تحميل الإعدادات الحالية',
  'Media settings are unavailable. Reload the current settings.':
    'إعدادات الوسائط غير متاحة. أعد تحميل الإعدادات الحالية.',
  'Advanced model settings': 'إعدادات النموذج المتقدمة',
  'Loading model settings…': 'جارٍ تحميل إعدادات النموذج…',
  'Unsaved model settings': 'إعدادات نموذج غير محفوظة',
  'Unsaved search settings': 'إعدادات بحث غير محفوظة',
  'Unsaved analysis settings': 'إعدادات تحليل غير محفوظة',
  'Chat with {folder}': 'محادثة حول {folder}',
  'Show earlier messages ({count} more)': 'عرض الرسائل السابقة ({count} متبقية)',
  'File check runs with your next message': 'سيُجرى التحقق من الملفات مع رسالتك التالية',
  'Hashes are computed locally, including unselected files inside tracked folders. Only selected files can be sent to your model. Chat history is stored locally without encryption.':
    'تُحسب بصمات الملفات محليًا، بما فيها الملفات غير المحددة داخل المجلدات المتتبعة. يمكن إرسال الملفات المحددة فقط إلى نموذجك. يُخزن سجل المحادثة محليًا دون تشفير.',
  'Review assistant actions': 'مراجعة إجراءات المساعد',
  'No actions awaiting review.': 'لا توجد إجراءات بانتظار المراجعة.',
  'Assistant activity': 'نشاط المساعد',
  Review: 'مراجعة',
  'Save reusable connections here. Choose a model for the current conversation in Chat.':
    'احفظ الاتصالات لإعادة استخدامها هنا. اختر نموذج المحادثة الحالية في تبويب المحادثة.',
  'Default chat model': 'نموذج المحادثة الافتراضي',
  'Use provider connection': 'استخدام اتصال المزود',
  'Configure the provider above, then add it as a saved model.':
    'أعدّ المزود أعلاه، ثم أضفه كنموذج محفوظ.',
  'Model {number}': 'النموذج {number}',
  'Model ID required': 'معرّف النموذج مطلوب',
  '+ Add current model': '+ إضافة النموذج الحالي',
  'Conversation history': 'سجل المحادثات',
  'Close history': 'إغلاق السجل',
  'Directory conversation history': 'سجل محادثات المجلد',
  'Search conversation titles': 'البحث في عناوين المحادثات',
  'Search conversations…': 'البحث في المحادثات…',
  'All folders': 'جميع المجلدات',
  'No saved conversations here yet.': 'لا توجد محادثات محفوظة هنا بعد.',
  Rename: 'إعادة التسمية',
  Delete: 'حذف',
  'Conversation title': 'عنوان المحادثة',
  'Save title': 'حفظ العنوان',
  'Delete conversation confirmation': 'تأكيد حذف المحادثة',
  'Delete this conversation? Your files and other chats will not be deleted.':
    'هل تريد حذف هذه المحادثة؟ لن تُحذف ملفاتك والمحادثات الأخرى.',
  'Delete conversation': 'حذف المحادثة',
  'Load more conversations': 'تحميل مزيد من المحادثات',
  'Show database': 'عرض قاعدة البيانات',
  'Saved locally in SQLite ·': 'محفوظ محليًا في SQLite ·',
  conversations: 'محادثات',
  messages: 'رسائل',
  'History:': 'السجل:',
  'Could not verify this directory': 'تعذر التحقق من هذا المجلد',
  'This directory has changed since this chat': 'تغير هذا المجلد منذ هذه المحادثة',
  'Change check is incomplete': 'التحقق من التغييرات غير مكتمل',
  'Earlier answers may be out of date.': 'قد تكون الإجابات السابقة قديمة.',
  'Change details': 'تفاصيل التغييرات',
  'Compared with': 'مقارنةً بتاريخ',
  'added ·': 'مضاف ·',
  'modified ·': 'معدّل ·',
  'removed. Earlier answers describe the previous files.':
    'محذوف. تصف الإجابات السابقة الملفات القديمة.',
  'Showing the first 100 changes. Counts include all detected changes.':
    'عرض أول 100 تغيير. تشمل الأعداد جميع التغييرات المكتشفة.',
  'Storage details': 'تفاصيل التخزين',
  Database: 'قاعدة البيانات',
  'Save embedding settings': 'حفظ إعدادات التضمين',
  'Save analytics settings': 'حفظ إعدادات التحليل',
  'Embeddings & RAG': 'التضمين والبحث في الملفات',
  'Structured Data Analysis': 'تحليل البيانات المنظمة',
  'Connect an embedding server to search selected file contents. This connection is separate from your chat model.':
    'اتصل بخادم تضمين للبحث في محتوى الملفات المحددة. هذا الاتصال منفصل عن نموذج المحادثة.',
  'Set limits for local table imports and analysis. Review each imported table before the assistant can query it.':
    'حدد حدود استيراد الجداول وتحليلها محليًا. راجع كل جدول مستورد قبل أن يستعلم عنه المساعد.',
  'Enable RAG for directory chat’s selected-file content searches':
    'تفعيل البحث في محتوى الملفات المحددة لمحادثة المجلد',
  'API key (optional)': 'مفتاح الواجهة (اختياري)',
  'Keys are stored with OS protection and are not returned to the renderer.':
    'تُخزن المفاتيح بحماية نظام التشغيل ولا تُعاد إلى واجهة العرض.',
  'Remove the stored API key on save': 'إزالة مفتاح الواجهة المخزن عند الحفظ',
  'Allow a LAN/remote embedding endpoint. I understand indexed text and retrieval queries will be sent to that configured server.':
    'السماح بخادم تضمين عبر الشبكة. أفهم أن النصوص المفهرسة واستعلامات البحث ستُرسل إلى الخادم المُعدّ.',
  'Model input format and chunking': 'تنسيق مدخلات النموذج وتقسيم النص',
  'Token counting': 'حساب الرموز',
  'Performance and retrieval': 'الأداء والاسترجاع',
  'Embedding API base URL': 'العنوان الأساسي لخدمة التضمين',
  'Embedding model ID / server alias': 'معرّف نموذج التضمين أو اسمه على الخادم',
  'Model revision / fingerprint label': 'إصدار النموذج أو معرّف بصمته',
  'Document prefix': 'بادئة المستند',
  'Query prefix / instruction': 'بادئة الاستعلام أو تعليماته',
  'Expected vector dimensions (0 = detect)': 'أبعاد المتجه المتوقعة (0 = كشف تلقائي)',
  'Maximum embedding input tokens': 'الحد الأقصى لرموز إدخال التضمين',
  'Target chunk tokens including context': 'حجم المقطع بالرموز شاملًا السياق',
  'Overlap target (approximate)': 'التداخل المستهدف (تقريبي)',
  'Chunks per embedding request': 'المقاطع لكل طلب تضمين',
  'Concurrent embedding requests': 'طلبات التضمين المتزامنة',
  'Request timeout (milliseconds)': 'مهلة الطلب (مللي ثانية)',
  'Primary retrieved chunks': 'المقاطع الرئيسية المسترجعة',
  'Retrieved text character budget': 'الحد الأقصى لأحرف النص المسترجع',
  'Extracted text and vectors are unencrypted. Clearing an index keeps source files and conversations.':
    'النصوص المستخرجة والمتجهات غير مشفرة. يُبقي مسح الفهرس الملفات الأصلية والمحادثات.',
  'Source snapshots, tables and analysis results are stored locally without encryption. Clearing analysis data keeps source files, conversations and search indexes.':
    'تُخزن نسخ المصادر والجداول ونتائج التحليل محليًا دون تشفير. يُبقي مسح بيانات التحليل الملفات الأصلية والمحادثات وفهارس البحث.',
  'Maximum source file size (MiB)': 'الحد الأقصى لحجم ملف المصدر (MiB)',
  'Maximum records per source file': 'الحد الأقصى للسجلات لكل ملف مصدر',
  'Maximum columns per table': 'الحد الأقصى للأعمدة لكل جدول',
  'Read/query time budget (seconds)': 'مهلة القراءة والاستعلام (ثوانٍ)',
  'Maximum computed result groups': 'الحد الأقصى لمجموعات النتائج المحسوبة',
  'Maximum displayed result rows': 'الحد الأقصى لصفوف النتائج المعروضة',
  'Retained analysis receipts': 'سجلات التحليل المحتفظ بها',
  'I confirm the intended row grain, range, column types, units, exclusions and formula policy. This validates local analytical tables; it does not change the source workbook.':
    'أؤكد معنى الصف ونطاقه وأنواع الأعمدة والوحدات والاستثناءات وسياسة الصيغ. يتحقق ذلك من جداول التحليل المحلية دون تغيير المصنف الأصلي.',
  'imported source records': 'سجلات مصدر مستوردة',
  'Bounded source preview—not a statistical sample': 'معاينة محدودة للمصدر، وليست عينة إحصائية',
  'Source row': 'صف المصدر',
  'What does one row represent? (required)': 'ماذا يمثل الصف الواحد؟ (مطلوب)',
  'Describe what one row represents before approving the table, for example one invoice line or one customer.':
    'وضّح ما يمثله الصف الواحد قبل اعتماد الجدول، مثل بند فاتورة واحد أو عميل واحد.',
  'The row description must be at most 1,000 characters.': 'يجب ألا يتجاوز وصف الصف 1,000 حرف.',
  'The row description contains an invalid character.': 'يحتوي وصف الصف على حرف غير صالح.',
  'Enter valid policy JSON before approving the table.':
    'أدخل سياسة بصيغة JSON صالحة قبل اعتماد الجدول.',
  'Select the confirmation checkbox after reviewing the table policy.':
    'حدّد مربع التأكيد بعد مراجعة سياسة الجدول.',
  'One invoice line, one customer, one sensor observation…': 'بند فاتورة أو عميل أو قراءة مستشعر…',
  'Table description': 'وصف الجدول',
  'First data row': 'أول صف بيانات',
  'Last data row (blank = imported end)': 'آخر صف بيانات (فارغ = نهاية البيانات المستوردة)',
  'Unique row key: column IDs separated by commas':
    'مفتاح الصف الفريد: معرّفات أعمدة مفصولة بفواصل',
  'Currency column': 'عمود العملة',
  'None / no mixed-currency measure': 'لا يوجد مقياس بعملات مختلطة',
  'Formula handling': 'معالجة الصيغ',
  'Reject formula cells until resolved': 'رفض خلايا الصيغ حتى تسويتها',
  'Use saved cached values (unverified; no recalculation)':
    'استخدام القيم المحفوظة (غير متحقق منها؛ دون إعادة حساب)',
  'Include hidden source rows': 'تضمين الصفوف المخفية في المصدر',
  'Column types and units apply to every included row; invalid data blocks publication.':
    'تنطبق أنواع الأعمدة والوحدات على كل صف مضمن؛ تمنع البيانات غير الصالحة النشر.',
  'ID / name': 'المعرّف أو الاسم',
  Type: 'النوع',
  Role: 'الدور',
  Scale: 'الدقة العشرية',
  Unit: 'الوحدة',
  'JPY, units, percent…': 'ين ياباني، وحدات، نسبة مئوية…',
  'Reviewed table policy JSON': 'سياسة الجدول المُراجعة بصيغة JSON',
  Chat: 'المحادثة',
  Knowledge: 'المعرفة',
  Models: 'النماذج',
  'Workspace panels': 'لوحات مساحة العمل',
  Close: 'إغلاق',
  'Expand panel': 'توسيع اللوحة',
  'Dock panel': 'إرساء اللوحة',
  'No directory opened': 'لم يُفتح مجلد',
  'Global model settings': 'إعدادات النماذج العامة',
  'Applies across directories. Choose a model for this conversation in Chat.':
    'تُطبّق على جميع المجلدات. اختر نموذج هذه المحادثة من تبويب المحادثة.',
  'Only selected files can be read by the assistant.': 'يمكن للمساعد قراءة الملفات المحددة فقط.',
  'File search': 'البحث في الملفات',
  'Table analysis': 'تحليل الجداول',
  'Search document contents': 'البحث في محتوى المستندات',
  'Analyze reviewed tables': 'تحليل الجداول المُراجعة',
  'Open a directory to get started.': 'افتح مجلدًا للبدء.',
  'Add / open folder': 'إضافة مجلد أو فتحه',
  'Search settings': 'إعدادات البحث',
  'Analysis settings': 'إعدادات التحليل',
  'Needs setup': 'يتطلب الإعداد',
  Ready: 'جاهز',
  'Loading…': 'جارٍ التحميل…',
  Retry: 'إعادة المحاولة',
  'Indexing…': 'جارٍ الفهرسة…',
  'Importing…': 'جارٍ الاستيراد…',
  'Approval needed': 'الموافقة مطلوبة',
  'Response in progress': 'جارٍ إعداد الرد',
  'Save needs attention': 'يتطلب الحفظ الانتباه',
  'Unsaved changes': 'تغييرات غير محفوظة',
  Saved: 'تم الحفظ',
  'Saving…': 'جارٍ الحفظ…',
  'Discard changes': 'تجاهل التغييرات',
  'Keep editing': 'متابعة التحرير',
  'Discard unsaved changes?': 'هل تريد تجاهل التغييرات غير المحفوظة؟',
  'Test connection': 'اختبار الاتصال',
  'Save settings': 'حفظ الإعدادات',
  'Working…': 'جارٍ العمل…',
  'New chat': 'محادثة جديدة',
  'Manage history': 'إدارة السجل',
  'Hide chat': 'إخفاء المحادثة',
  Conversation: 'المحادثة',
  'Selected files': 'الملفات المحددة',
  'Selection details': 'تفاصيل التحديد',
  '{files} files · {folders} folders': '{files} ملفات · {folders} مجلدات',
  'Names only': 'الأسماء فقط',
  'Can read': 'قابل للقراءة',
  'Select files in the workspace to let Nawa read their contents.':
    'حدد ملفات في مساحة العمل لتمكين ناوا من قراءة محتواها.',
  'Opening history does not reselect files. Each response uses the selection when sent. Selection changes apply to the next message.':
    'فتح السجل لا يعيد تحديد الملفات. يستخدم كل رد التحديد عند إرسال الرسالة. تغييرات التحديد تطبق على الرسالة التالية.',
  'This response continues with {files} files and {folders} folders selected when sent. Your new selection applies to the next message.':
    'يستمر هذا الرد باستخدام {files} ملفات و{folders} مجلدات كانت محددة عند الإرسال. التحديد الجديد يطبق على الرسالة التالية.',
  'Ask Nawa': 'اسأل ناوا',
  'Message Nawa': 'رسالة إلى ناوا',
  'Ask about this selection…': 'اسأل عن هذا التحديد…',
  Send: 'إرسال',
  Stop: 'إيقاف',
  You: 'أنت',
  'Thinking…': 'جارٍ التفكير…',
  'Select files to ask questions or request changes. Every file change requires your approval.':
    'حدد ملفات لطرح أسئلة أو طلب تغييرات. كل تغيير في الملفات يتطلب موافقتك.',
  'Retry saving': 'إعادة محاولة الحفظ',
  'Saved locally': 'محفوظ محليًا',
  'Saving locally…': 'جارٍ الحفظ محليًا…',
  '{count} messages': '{count} رسائل',
  'Storage and file checks': 'التخزين والتحقق من الملفات',
  'File hashes and conversations are stored locally. History is not encrypted. Only selected files can be sent to your model.':
    'تُخزن بصمات الملفات والمحادثات محليًا. السجل غير مشفر. يمكن إرسال الملفات المحددة فقط إلى نموذجك.',
  'Review requested action': 'مراجعة الإجراء المطلوب',
  'Review details': 'تفاصيل المراجعة',
  'Checking files…': 'جارٍ التحقق من الملفات…',
  'Files changed': 'تغيرت الملفات',
  'Check needs attention': 'التحقق يتطلب الانتباه',
  'File changes': 'تغييرات الملفات',
  'Check again': 'إعادة التحقق',
  'No content changes detected': 'لم تُكتشف تغييرات في المحتوى',
  'A baseline is saved with your next message.': 'سيُحفظ خط أساس مع رسالتك التالية.',
  'Current connection': 'الاتصال الحالي',
  'Connection settings': 'إعدادات الاتصال',
  'Saved chat models': 'نماذج المحادثة المحفوظة',
  'Default for new chats': 'النموذج الافتراضي للمحادثات الجديدة',
  'Use current connection': 'استخدام الاتصال الحالي',
  'Add current model': 'إضافة النموذج الحالي',
  'Configure a connection, then save it as a profile to reuse in chats.':
    'أعدّ الاتصال، ثم احفظه كملف تعريف لإعادة استخدامه في المحادثات.',
  'Existing conversations keep their selected model. Save changes before using a new profile.':
    'تحتفظ المحادثات الحالية بنموذجها المحدد. احفظ التغييرات قبل استخدام ملف تعريف جديد.',
  'No saved profiles yet.': 'لا توجد ملفات تعريف محفوظة بعد.',
  'Edit model': 'تعديل النموذج',
  'Display name': 'اسم العرض',
  Provider: 'المزود',
  'Model ID': 'معرّف النموذج',
  'Base URL': 'عنوان الخدمة',
  'API key': 'مفتاح الواجهة',
  'CLI path (optional)': 'مسار سطر الأوامر (اختياري)',
  'Test model': 'اختبار النموذج',
  'Testing…': 'جارٍ الاختبار…',
  'Remove profile': 'إزالة ملف التعريف',
  'Connection successful.': 'نجح الاتصال.',
  'Connection failed.': 'فشل الاتصال.',
  'Connection test passed. Save to apply your changes.':
    'نجح اختبار الاتصال. احفظ لتطبيق التغييرات.',
  'Profiles are saved with your global connection settings.':
    'تُحفظ ملفات التعريف مع إعدادات الاتصال العامة.',
  'Uses the provider’s existing sign-in.': 'يستخدم تسجيل الدخول الحالي للمزود.',
  'For a local server without authentication, use a placeholder key such as “local”.':
    'للخادم المحلي دون مصادقة، استخدم مفتاحًا بديلًا مثل «local».',
  'Advanced settings': 'إعدادات متقدمة',
  'Source details': 'تفاصيل المصدر',
  'Data policy': 'سياسة البيانات',
  'Review table': 'مراجعة الجدول',
  'Allow agent preparation': 'السماح للوكيل بإعداد البيانات',
  'Automatically approve clear tables': 'الموافقة تلقائيًا على الجداول الواضحة',
  'Approved by agent': 'وافق عليها الوكيل',
  'Set limits for local table imports and analysis. Choose manual review or automatic approval of clear tables.':
    'حدد حدود استيراد الجداول وتحليلها محليًا. اختر المراجعة اليدوية أو الموافقة التلقائية على الجداول الواضحة.',
  'The assistant may import individually selected files and prepare table policies. File snapshots, table records and analysis results are stored locally without encryption.':
    'يمكن للمساعد استيراد الملفات المحددة بشكل فردي وإعداد سياسات الجداول. تُحفظ نسخ الملفات وسجلات الجداول ونتائج التحليل محليًا دون تشفير.',
  'Clear tables become Ready after every included row is validated. Formulas, hidden rows, possible subtotals and changed row ranges remain for review. Unknown units stay unspecified. With this setting off, you approve each draft manually.':
    'تصبح الجداول الواضحة جاهزة بعد التحقق من كل صف مشمول. تبقى الصيغ والصفوف المخفية والإجماليات المحتملة ونطاقات الصفوف المعدّلة للمراجعة. تبقى الوحدات المجهولة غير محددة. عند إيقاف هذا الإعداد، توافق على كل مسودة يدويًا.',
  'Import CSV, TSV, JSON, JSONL or Excel files. Review tables manually, or enable automatic approval of clear tables in Table settings and ask the agent to prepare them.':
    'استورد ملفات CSV أو TSV أو JSON أو JSONL أو Excel. راجع الجداول يدويًا، أو فعّل الموافقة التلقائية على الجداول الواضحة في إعدادات الجداول واطلب من الوكيل إعدادها.',
  'The assistant may import individually selected files and prepare table policies. File snapshots, table records and analysis results are stored locally without encryption. You still confirm and approve each policy before it is applied.':
    'يمكن للمساعد استيراد الملفات المحددة بشكل فردي وإعداد سياسات الجداول. تُحفظ نسخ الملفات وسجلات الجداول ونتائج التحليل محليًا دون تشفير. يبقى تأكيد كل سياسة والموافقة عليها بيدك قبل تطبيقها.',
  'Agent-prepared policy': 'سياسة أعدّها الوكيل',
  'Preparation needs attention': 'إعداد البيانات يتطلب الانتباه',
  'Row meaning is provisional. Confirm the business meaning of one row before approval.':
    'معنى الصف مبدئي. أكّد المعنى العملي لكل صف قبل الموافقة.',
  'Some units are unspecified. Confirm units and currencies before treating these columns as business measures.':
    'بعض الوحدات غير محددة. أكّد الوحدات والعملات قبل التعامل مع هذه الأعمدة كمقاييس أعمال.',
  'No unique business key is declared. Single-table analysis is available after approval; combining exports or joining tables requires a verified key.':
    'لم يُحدَّد مفتاح أعمال فريد. تحليل الجدول الواحد متاح بعد الموافقة؛ يتطلب دمج الصادرات أو ربط الجداول مفتاحًا تم التحقق منه.',
  'Agent-prepared policy: {count} data rows validated. Review the proposed settings, then confirm to apply them.':
    'سياسة أعدّها الوكيل: تم التحقق من {count} صفوف بيانات. راجع الإعدادات المقترحة، ثم أكّد تطبيقها.',
  'Table preview': 'معاينة الجدول',
  'Columns and units': 'الأعمدة والوحدات',
  'Validate and approve table': 'التحقق من الجدول والموافقة عليه',
  'Validating…': 'جارٍ التحقق…',
  'No tables imported yet.': 'لم تُستورد جداول بعد.',
  '{count} tables · {ready} ready': '{count} جداول · {ready} جاهزة',
  'Needs review': 'يتطلب المراجعة',
  'Refresh table list': 'تحديث قائمة الجداول',
  'Load more tables': 'تحميل مزيد من الجداول',
  'Include subdirectories': 'تضمين المجلدات الفرعية',
  'Index / refresh directory': 'فهرسة المجلد أو تحديثه',
  'Import / refresh table data': 'استيراد بيانات الجداول أو تحديثها',
  'Stop indexing': 'إيقاف الفهرسة',
  'Stop import': 'إيقاف الاستيراد',
  'Manage stored data': 'إدارة البيانات المخزنة',
  'Clear index': 'مسح الفهرس',
  'Clear analytical data': 'مسح بيانات التحليل',
  'Clear these records? Source files and conversations are kept.':
    'هل تريد مسح هذه السجلات؟ ستُحتفظ بالملفات الأصلية والمحادثات.',
  Cancel: 'إلغاء',
  Clear: 'مسح',
  'Configure and enable an embedding connection in Search settings.':
    'أعدّ اتصال التضمين وفعّله في إعدادات البحث.',
  'I allow the configured MyAgent server to index this directory using its configured processing services.':
    'أسمح لخادم MyAgent المضبوط بفهرسة هذا المجلد باستخدام خدمات المعالجة المضبوطة لديه.',
  'I allow this directory’s extracted text to be stored in the unencrypted local index and embedded on this device.':
    'أسمح بتخزين النص المستخرج من هذا المجلد في الفهرس المحلي غير المشفر وإنشاء تضميناته على هذا الجهاز.',
  'I allow this directory’s extracted text to be sent to the configured embedding endpoint and stored in the unencrypted local index.':
    'أسمح بإرسال النص المستخرج من هذا المجلد إلى نقطة التضمين المضبوطة وتخزينه في الفهرس المحلي غير المشفر.',
  'I allow file snapshots, table records and analysis results to be stored locally without encryption.':
    'أسمح بتخزين نسخ الملفات وسجلات الجداول ونتائج التحليل محليًا دون تشفير.',
  'Hidden files, links and node_modules are excluded.':
    'تُستثنى الملفات المخفية والروابط ومجلدات node_modules.',
  'Selected files only; indexing does not grant additional access.':
    'الملفات المحددة فقط؛ لا تمنح الفهرسة صلاحيات إضافية.',
  'Import CSV, TSV, JSON, JSONL or Excel files, then review tables before the assistant can analyze them.':
    'استورد ملفات CSV أو TSV أو JSON أو JSONL أو Excel، ثم راجع الجداول قبل أن يحللها المساعد.',
  'Job directory': 'مجلد العملية',
  'Last update': 'آخر تحديث',
  '{scanned} files checked · {done} completed · {failed} failed':
    '{scanned} ملفات تم فحصها · {done} مكتملة · {failed} فاشلة',
  '{scanned} files checked · {rows} records read': '{scanned} ملفات تم فحصها · {rows} سجلات مقروءة',
}

const tabs: Record<string, [string, string, string]> = {
  ja: ['チャット', 'ナレッジ', 'モデル'],
}
const workspaceChatStrings: Record<string, Record<string, string>> = {
  ja: {
    'Conversation details': '会話の詳細',
    'Chat context': 'チャットの対象',
    'Choose files in workspace': 'ワークスペースでファイルを選択',
  },
}
export function sidebarText(
  lang: string,
  text: string,
  params: Record<string, string | number> = {},
): string {
  const tabIndex = ['Chat', 'Knowledge', 'Models'].indexOf(text)
  const translated =
    workspaceChatStrings[lang]?.[text] ??
    activityStrings[lang]?.[text] ??
    fileStatusStrings[lang]?.[text] ??
    modelPolicyStrings[lang]?.[text] ??
    (lang === 'ar' ? sidebarArabic[text] : tabIndex >= 0 ? tabs[lang]?.[tabIndex] : undefined)
  return (translated ?? text).replace(/\{(\w+)\}/g, (match, key: string) =>
    String(params[key] ?? match),
  )
}
export function useSidebarText() {
  const { lang } = useI18n()
  return {
    s: (text: string, params?: Record<string, string | number>) => sidebarText(lang, text, params),
    dir: lang === 'ar' ? ('rtl' as const) : ('ltr' as const),
  }
}

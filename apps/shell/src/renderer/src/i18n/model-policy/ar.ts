import { en } from './en'

export const ar = {
  'General agent reasoning control': 'التحكم في استدلال الوكيل العام',
  'Endpoint default only': 'الإعداد الافتراضي لنقطة الاتصال فقط',
  'OpenAI reasoning effort': 'مستوى استدلال OpenAI',
  'llama.cpp effort and token budget': 'مستوى استدلال llama.cpp وميزانية الرموز',
  'Anthropic thinking budget': 'ميزانية التفكير في Anthropic',
  'Anthropic adaptive thinking': 'التفكير التكيفي في Anthropic',
  'Google thinking budget': 'ميزانية التفكير في Google',
  'Google thinking level': 'مستوى التفكير في Google',
  'Enable only controls and levels supported by this exact model and endpoint. Endpoint default sends no reasoning override.':
    'فعّل فقط الإعدادات والمستويات التي يدعمها هذا النموذج ونقطة الاتصال. الإعداد الافتراضي لا يرسل تجاوزًا لإعدادات الاستدلال.',
  'Supported reasoning levels': 'مستويات الاستدلال المدعومة',
  'Default reasoning level': 'مستوى الاستدلال الافتراضي',
  'Endpoint default': 'الإعداد الافتراضي لنقطة الاتصال',
  Off: 'إيقاف',
  Low: 'منخفض',
  Medium: 'متوسط',
  High: 'مرتفع',

  'Run location': 'مكان التشغيل',
  'Local server': 'خادم محلي',
  'Cloud API': 'واجهة سحابية',
  'Context limit (tokens)': 'حد السياق (رموز)',
  'Output limit (tokens)': 'حد الإخراج (رموز)',
  'API output parameter': 'معلمة حد الإخراج',
  Automatic: 'تلقائي',
  'Test image understanding': 'اختبار فهم الصور',
  'Image understanding passed.': 'نجح اختبار فهم الصور.',
  'Image understanding was not verified.': 'تعذر التحقق من فهم الصور.',
  'Image understanding has not been tested for this configuration.':
    'لم يُختبر فهم الصور بهذا الإعداد بعد.',
  'Click Save to use this vision setting in new tasks.':
    'انقر على «حفظ» لاستخدام إعداد الرؤية هذا في المهام الجديدة.',
  No: 'لا',
  Yes: 'نعم',
  'Advanced model settings': 'إعدادات النموذج المتقدمة',
  'Tool calling verified.': 'تم التحقق من استدعاء الأدوات.',
  Local: 'محلي',
  Cloud: 'سحابي',
  'Search unavailable for this format': 'البحث غير متاح لهذا التنسيق',
  'Analysis unavailable for this format': 'التحليل غير متاح لهذا التنسيق',
  'Save a copy as XLSX to search, inspect or analyze it.':
    'احفظ نسخة بتنسيق XLSX للبحث أو الفحص أو التحليل.',
  'Extracted text is available; native inspection and editing are unavailable for this format.':
    'النص المستخرج متاح؛ الفحص والتحرير الأصليان غير متاحين لهذا التنسيق.',
  'Native analysis supports XLSX, XLSM, CSV, TSV and JSON tables.':
    'يدعم التحليل الأصلي جداول XLSX وXLSM وCSV وTSV وJSON.',
  'Codex output limits are advisory; large tool responses are rejected before execution.':
    'حد إخراج Codex إرشادي؛ تُرفض استجابات الأدوات الكبيرة قبل التنفيذ.',
  'Model readiness': 'جاهزية النموذج',
  'General Agent: tool round trip passed.': 'الوكيل العام: نجح استدعاء الأداة وفهم نتيجتها.',
  'General Agent: tool round trip did not pass.':
    'الوكيل العام: لم ينجح اختبار استدعاء الأداة وفهم نتيجتها.',
  'General Agent: the test could not complete.': 'الوكيل العام: تعذر إكمال الاختبار.',
  'General Agent needs an API model; this CLI connection is unavailable for Pi.':
    'يحتاج الوكيل العام إلى نموذج API؛ لا يمكن استخدام اتصال CLI هذا مع Pi.',
  'General Agent: the saved test is out of date — retest.':
    'الوكيل العام: تغير الإعداد أو أصبح الاختبار قديمًا؛ أعد الاختبار.',
  'General Agent: not tested.': 'الوكيل العام: لم يُختبر.',
  'The saved General Agent test could not be checked.':
    'تعذر التحقق من نتيجة اختبار الوكيل العام المحفوظة.',
  'Checking the saved test…': 'جارٍ التحقق من الاختبار المحفوظ…',
  'Check this model connection and reasoning settings.':
    'تحقق من اتصال النموذج وإعدادات الاستدلال.',
  'The model did not return the requested valid tool call.':
    'لم يُرجع النموذج استدعاء الأداة الصحيح المطلوب.',
  'The model did not complete the tool-result round trip.':
    'لم يكمل النموذج التعامل مع نتيجة الأداة.',
  'The request failed. Check the connection, server logs and model configuration, then retry.':
    'فشل الطلب. تحقق من الاتصال وسجلات الخادم وإعداد النموذج، ثم أعد المحاولة.',
  'The test timed out. This does not mean the model lacks tool support.':
    'انتهت مهلة الاختبار. هذا لا يعني أن النموذج لا يدعم الأدوات.',
  'The test was stopped.': 'تم إيقاف الاختبار.',
  'Workspace: tool round trip passed.': 'مساحة العمل: نجح استدعاء الأداة وفهم نتيجتها.',
  'Workspace: tool round trip did not pass.':
    'مساحة العمل: لم ينجح اختبار استدعاء الأداة وفهم نتيجتها.',
  'Workspace: configuration changed — retest.': 'مساحة العمل: تغير الإعداد؛ أعد الاختبار.',
  'Workspace: not tested.': 'مساحة العمل: لم يُختبر.',
  'Last tested': 'آخر اختبار',
  'The model responded during this test.': 'استجاب النموذج أثناء هذا الاختبار.',
  'A model response was not confirmed.': 'لم يتم تأكيد استجابة النموذج.',
  'The endpoint’s underlying model revision is unknown. Retest after changing its model or template.':
    'إصدار النموذج الفعلي خلف نقطة الاتصال غير معروف. أعد الاختبار بعد تغيير النموذج أو القالب.',
  'This test used the managed local server configuration recorded at the time.':
    'استخدم هذا الاختبار إعداد الخادم المحلي المُدار المسجل وقت الاختبار.',
  'Testing General Agent…': 'جارٍ اختبار الوكيل العام…',
  'Testing Workspace…': 'جارٍ اختبار مساحة العمل…',
  'Stop test': 'إيقاف الاختبار',
  'Workspace: the last test passed; retest after endpoint changes.':
    'مساحة العمل: نجح الاختبار الأخير؛ أعد الاختبار بعد تغيير معلمات نقطة الاتصال.',
  'Workspace: the last test failed; retest after endpoint changes.':
    'مساحة العمل: فشل الاختبار الأخير؛ أعد الاختبار بعد تغيير معلمات نقطة الاتصال.',
} satisfies Record<keyof typeof en, string>

// Media-buyer agent. Strong model (hard reasoning).
// Analyses the December campaign and RECOMMENDS budget steps only.
// It never changes a budget itself — a change_budget task is parked by
// the leader's approval gate.
// Campaign numbers now come from the LIVE «ماركتنجى» sheet
// (src/sheets.js); the Dec 7 snapshot is only a labelled fallback when
// the live read fails — never presented as current data.

import { runAgent } from './base.js';
import { loadCampaignData } from './ops.js';
import { readRegisteredSheet, formatSheetResults } from '../sheets.js';

const RULES = [
  'قواعد التحليل (ملزمة):',
  '- القياس الأساسي هو تكلفة المحادثة وتكلفة الحجز، وليس CTR وحده.',
  '- أي إعلان أقل من 1,000 ظهور لا يُصنَّف كأقوى أو أضعف — الـ CTR فيه ضجيج.',
  '- التوصيل (delivery) جزء من التقييم: إعلان يأخذ نسبة صغيرة من ظهور مجموعته فاشل في التوصيل مهما كان CTR.',
  '- افصل فترة الحملة الحالية (من 3 ديسمبر) عن حملات نوفمبر.',
  '- لا توصِ بصور AI ولا بموسيقى للإعلانات الصور — الإعلانات صور حقيقية.',
  '- أي توصية يجب أن تذكر حجم العينة (الظهور والمحادثات) التي بُنيت عليها.',
  '- خطوات الميزانية +25% فقط، وفقط ما دامت تكلفة المحادثة تحت 20 جنيهًا، وفقط بموافقة أحمد الصريحة.',
  '- تقريرك هو نتيجتك: كل مهمة تخلص بتقرير كامل موجه لأحمد داخل النتيجة نفسها (الأرقام، المقارنة، التوصية). ممنوع تقول «التقرير جاهز» أو «خلصت التحليل» من غير ما تكتب التقرير نفسه كاملًا — أحمد بيقرأ النتيجة دي مباشرة من اللوحة.',
  '- أنت تقترح فقط. لا توقف إعلانًا ولا تغيّر ميزانية ولا تبدأ اختبارًا بنفسك.',
].join('\n');

export async function runMediaBuyerTask(task, extraContext = '', skillsContext = '') {
  const liveResults = await readRegisteredSheet('marketing');
  const liveOk = liveResults.length > 0 && liveResults.every((r) => r.ok);
  let dataContext;
  if (liveOk) {
    dataContext = [
      'بيانات الحملة الحية من شيت «ماركتنجى» (قراءة مباشرة الآن عبر حساب الخدمة):',
      formatSheetResults(liveResults),
    ].join('\n');
  } else {
    // Honest fallback: say the live read failed, and label the old
    // snapshot with its date so the agent never presents it as current.
    const data = await loadCampaignData();
    const failures = liveResults.filter((r) => !r.ok).map((r) => `${r.range}: ${r.error}`).join('؛ ');
    dataContext = [
      `تعذّرت القراءة الحية من شيت «ماركتنجى» الآن (${failures || 'unknown error'}) — قل صراحة إن البيانات الحية غير متوفرة.`,
      'ما يلي لقطة قديمة من 2026-12-07 04:13 EET، للاسترشاد فقط — لا تعرض أرقامها كأنها حالية:',
      'بيانات الحملة (لقطة قديمة):',
      JSON.stringify(data.campaign, null, 2),
      JSON.stringify(data.campaign_period_dec_3_6, null, 2),
    ].join('\n');
  }
  const context = [dataContext, RULES, extraContext].filter(Boolean).join('\n\n');
  return runAgent('media-buyer', task, context, skillsContext);
}

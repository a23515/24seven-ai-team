# خريطة موديلات الفريق — كل وكيل ليه موديله الخاص

**تاريخ الاعتماد:** 10 ديسمبر 2026 — بموافقة أحمد.
**القاعدة:** مجاني فقط — لا دفع بالتوكن، لا APIs مدفوعة، لا مفاتيح جديدة، لا حسابات جديدة.

## الفكرة

كل وكيل من الـ 37 ليه **موديل مخصّص باسمه** في `permissions.json` (حقل `model_name`)،
وليه **ذاكرة مستقلة** (`agents/<id>/memory.md` + `instructions.md` الخاصين بيه)،
وكل تشغيلة بيبني قايمة رسايل جديدة من ملفاته هو بس — مفيش سياق محادثة مشترك بين الوكلاء.
الوكلاء بيتشاوروا عن طريق صف المهام (task queue) وسطور `REQUEST:`، مش عن طريق محادثة مشتركة.

السيرفر 8 جيجا رام ميشيلش 37 وزن موديل منفصل، فالتقسيم كده:
- **موديلات مختلفة حسب التخصص** حيث الفرق حقيقي (كود، استدلال أقوى، أرقام أصعب).
- **وباقي الوكلاء كل واحد ليه نسخة/سياق مستقل من الموديل المشترك** — نفس الوزن، لكن كل
  تشغيلة بسياقها وذاكرتها الخاصة، والتعيين مسجّل لكل وكيل بالاسم في الجدول تحت.

Ollama بيحمّل الموديل المطلوب عند الحاجة وبيفرّغ الموديلات الخاملة بعد 10 دقايق
(`OLLAMA_KEEP_ALIVE=10m`)، فالموديل اللي شغال بس هو اللي واخد رام.

## الموديلات المستخدمة (5 موديلات — كلها مجانية)

| الموديل | النوع | الحجم | الاستخدام |
|---|---|---|---|
| `qwen2.5:1.5b` | محلي (Ollama) | ~1 GB | الموديل الافتراضي للوكلاء الروتينيين (19 وكيل) |
| `qwen2.5-coder:1.5b` | محلي (Ollama) | ~1 GB | موديل كود متخصص لوكلاء البرمجة |
| `qwen2.5:3b` | محلي (Ollama) | ~1.9 GB | استدلال محلي أقوى للتخطيط والتشغيل والمحاسبة والتحليل |
| `gemini-3.5-flash-lite` | Gemini مجاني | — | الموديل القوي الافتراضي (7 وكلاء) |
| `gemini-3.5-flash` | Gemini مجاني | — | استدلال أقوى للوكلاء اللي شغلهم أرقام صعبة (3 وكلاء) — متأكد إنه شغال بنفس المفتاح (HTTP 200) |

## الخريطة الكاملة — وكيل ← موديل

### محلي — qwen2.5:1.5b (افتراضي، 19 وكيل)
content, design, social-planner, social-community, customer-service, cs-quality,
followup-customers, followup-bookings, followup-orders, ops-bookings, ops-fleet,
video-editor, feedback-collector, elnour-inventory, elnour-cashflow, elnour-debts,
elnour-contracts, procurement, credit-accounts

### محلي — qwen2.5-coder:1.5b (كود، 2 وكيل)
dev-frontend, dev-qa

### محلي — qwen2.5:3b (استدلال أقوى، 6 وكلاء)
plan-tracker, ops-manager, accountant, feedback-analyst, debt-monitor, bizdev-leads

### قوي — gemini-3.5-flash-lite (افتراضي، 7 وكلاء)
leader, strategist, planner, bizdev-corporate, elnour-home, video-director, dev-backend

### قوي — gemini-3.5-flash (أرقام صعبة، 3 وكلاء)
media-buyer, finance-analyst, debt-analyst

## إزاي بيتطبّق في الكود

- `agents/<id>/permissions.json` → حقل `model_name` (صريح لكل وكيل) + حقل `model`
  (`local` / `strong`) اللي بيحدد نوع العميل.
- `src/models/local.js` و `src/models/strong.js` → `chatLocal(messages, modelName)` و
  `chatStrong(messages, modelName)` بيقبلوا اسم موديل لكل تشغيلة؛ من غيره بيستخدموا
  الافتراضي من البيئة (`OLLAMA_MODEL_LOCAL` / `GEMINI_MODEL`).
- `src/agents/base.js` → `runAgent` بيحل `model_name` من صلاحيات الوكيل، ويرجّع اسم
  الموديل الفعلي اللي جاوب (`model_name`) في النتيجة، فالـ history بتسجّل الموديل.
- `GET /health` → بيرجع `agent_models` (قايمة كل وكيل وموديله) — التحقق الحي إن التعيين شغال.
- `entrypoint.sh` → بيتأكد عند كل تشغيل إن الموديلات المحلية التلاتة موجودة، ويسحب
  الناقص. `Dockerfile` → بيخبز الموديلات التلاتة في الصورة عند البناء.

## حدود معروفة

- 6 وكلاء موقوفين لحد ما توصل بياناتهم (elnour-inventory, elnour-cashflow, elnour-debts,
  elnour-contracts, procurement, credit-accounts) — الموديل متعيّن لهم، لكنهم مش هيشتغلوا
  إلا بعد وصول البيانات.
- `routeFor()` في `src/leader.js` لسه بيوجّه لـ 7 وكلاء بس من الأصل — باقي الوكلاء
  بيتوصلوا عن طريق `agentId` الصريح في المهمة أو سطور `REQUEST:`. ده قيد قديم، مش من
  تغيير الموديلات.
- `qwen3:8b` موجود على السيرفر ومخبوز في الصورة، لكنه **مش متعيّن لأي وكيل**: جرّبناه
  حي (10 ديسمبر) وطلب واحد قعد 3 دقايق كاملة واتلغى بالتايم-أوت — الوزن 5.2 GB بيوصل
  لـ 5.9 GB في الرام، ومع موديل تاني محمّل والـ Node السيرفر بيوصل لـ 7.6 من 7.8 GB
  من غير swap، فالاستدلال بيزحف. يفضل محفوظ كخيار احتياطي بس.
- `gemini-2.5-flash` و `gemini-2.5-flash-lite` بيرجعوا 404 من الـ API ("no longer
  available to new users") رغم ظهورهم في قايمة الموديلات — متنفعش بالمفتاح ده.
  البديل الشغال هو `gemini-3.5-flash` (HTTP 200 متأكد).

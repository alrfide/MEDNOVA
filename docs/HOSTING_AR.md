# تشغيل ونشر MEDNOVA — على جهازك ثم على الاستضافة

## أولاً: التشغيل على كمبيوترك (بدون Docker)

المتطلبات: **Node.js 20+** و **PostgreSQL 16** مثبّتين على الجهاز.

1. فك ضغط ملف النسخة في مجلد ثابت (مثال: `C:\MEDNOVA`).
2. أنشئ قاعدة بيانات فارغة باسم `mednova` ومستخدماً لها في PostgreSQL.
3. شغّل ملف التشغيل الجاهز:
   - ويندوز: `run-native.bat`
   - لينكس/ماك: `run-native.sh`
   وهو يثبّت الاعتماديات، يبني المشروع، يطبّق الهجرات، ويشغّل الـ API والواجهة.
4. أنشئ حساب المدير (مرة واحدة) من داخل `apps/api`:
   `node scripts/seed-admin.mjs` مع متغيرات البيئة `DATABASE_URL` و `ADMIN_USERNAME` و `ADMIN_PASSWORD` (12 حرفاً على الأقل).
5. افتح المتصفح على **http://localhost:5173** وسجّل الدخول بحساب المدير.

التفاصيل الكاملة خطوة بخطوة في `docs/RUN_WITHOUT_DOCKER_AR.md`.

## ثانياً: الرفع على الاستضافة (نشر إنتاجي)

المنصة ثلاث قطع: **الواجهة** (ملفات ثابتة من `apps/web/dist`)، **الـ API** (Node.js من `apps/api`)، و**قاعدة البيانات** PostgreSQL. اختر أحد مسارين:

### المسار أ — خادم VPS واحد (الأبسط والأرخص)
1. خادم Ubuntu (2GB RAM يكفي للبداية) من أي مزوّد (Hetzner / DigitalOcean / Linode…).
2. ثبّت Node.js 20 و PostgreSQL 16 و Nginx و Certbot.
3. ارفع المشروع إلى `/opt/mednova`، أنشئ قاعدة البيانات والمستخدم، ثم `npm install` و `npm run build`.
4. شغّل الـ API كخدمة دائمة (ملف systemd الجاهز `deploy/vps/mednova.service`) على المنفذ 4100 مع متغيرات البيئة الإنتاجية (بالأسفل).
5. Nginx: قدّم ملفات `apps/web/dist` ثابتاً، ومرّر `/api` و `/auth` إلى `127.0.0.1:4100` (ملف جاهز: `deploy/vps/nginx-mednova.conf`). **مهم:** الواجهة تحدد عنوان الـ API وقت البناء من `VITE_API_BASE_URL` (الافتراضي `http://localhost:4100`)، فلازم تبني على السيرفر بـ `VITE_API_BASE_URL=/ npm run build` — وإلا الموقع المنشور هيفضل يحاول يكلم `localhost:4100` من متصفح الزائر. سكربت `deploy/vps/deploy-vps.sh` بيعمل كل ده تلقائياً (التفاصيل في `deploy/vps/README_AR.md`).
6. فعّل HTTPS بشهادة Let's Encrypt عبر Certbot — **إلزامي** لأن جلسات الدخول كوكيز آمنة.

### المسار ب — منصات مُدارة (بدون إدارة خادم)
- قاعدة البيانات: Neon أو Supabase (PostgreSQL مُدار) — خذ `DATABASE_URL` منها.
- الـ API: Render أو Railway (خدمة Node، أمر البناء `npm run build` داخل `apps/api`، وأمر التشغيل `node dist/index.js` مع `AUTO_MIGRATE=true` لأول تشغيل).
- الواجهة: Netlify أو Vercel أو Cloudflare Pages تنشر `apps/web/dist`، مع قاعدة إعادة توجيه (rewrite) تمرّر `/api/*` و `/auth/*` إلى نطاق الـ API حتى تبقى الكوكيز على نفس النطاق الظاهر للمتصفح.

## متغيرات البيئة الإنتاجية (إلزامية)

| المتغير | القيمة |
|---|---|
| `DATABASE_URL` | رابط PostgreSQL الإنتاجي |
| `JWT_SECRET` | سرّ عشوائي قوي (32+ حرفاً) — **غيّره عن أي قيمة تجريبية** |
| `CORS_ORIGIN` | نطاق موقعك الحقيقي فقط (مثال `https://app.example.com`) |
| `ENABLE_DEMO_AUTH` | `false` أو احذفه نهائياً |
| `PASSWORD_RESET_DEBUG_RETURN_TOKEN` | احذفه نهائياً في الإنتاج |
| `PASSWORD_RESET_DELIVERY_URL` | رابط Webhook خدمة الإرسال لديك لتسليم روابط استرداد كلمة المرور |
| `AUTO_MIGRATE` | `true` عند أول نشر، ثم يمكن إبقاؤه |
| `PORT` | منفذ الـ API (4100 افتراضياً خلف Nginx) |

## قائمة فحص قبل الإطلاق
- [ ] HTTPS مفعّل على النطاق.
- [ ] أسرار قوية وجديدة (`JWT_SECRET` وكلمة مرور قاعدة البيانات).
- [ ] الدخول التجريبي ورمز الاسترداد التجريبي مطفآن.
- [ ] حساب مدير بكلمة مرور قوية (12+ حرفاً) عبر `seed-admin.mjs`.
- [ ] نسخ احتياطي مجدول لقاعدة البيانات (يومي على الأقل).
- [ ] `CORS_ORIGIN` مضبوط على نطاقك فقط.

# نشر MEDNOVA على Hostinger — خطة Business المشتركة

## المعمارية المعتمدة
- **التطبيق كاملاً** (الواجهة + الـ API) يعمل كتطبيق **Node.js Web App** واحد من hPanel، عبر ملف البدء `server.js` في جذر المشروع: يقدّم الواجهة المبنية ويمرّر `/api` و`/auth` إلى الـ API داخلياً، فيعمل الدخول بالكوكيز وCSRF من نطاق واحد بلا أي تعديل في الكود.
- **قاعدة البيانات: Neon** (PostgreSQL سحابي) — لأن خطط Hostinger المشتركة توفّر MySQL فقط ولا توفّر PostgreSQL، والتوصيل بقاعدة خارجية هو الحل الرسمي الموثّق لديهم. أي تعديل في البيانات ينعكس عند كل المستخدمين لحظياً لأنها قاعدة واحدة سحابية.

## الخطوات
1. **Neon:** أنشئ مشروعاً من neon.tech وانسخ الـ Connection String (`postgres://...`).
2. **ارفع المشروع** إلى حساب Hostinger: من hPanel ← Websites ← Git واربط مستودع GitHub (يتحدث تلقائياً مع كل Push)، أو ارفع الـ zip عبر File Manager وفكّه في مجلد التطبيق.
3. **البناء** (من hPanel ← Terminal أو SSH):
   ```
   npm install
   VITE_API_BASE_URL=/ npm run build
   ```
   قيمة `/` إلزامية: من دونها تُبنى الواجهة على عنوان localhost ولن يعمل تسجيل الدخول.
4. **أنشئ التطبيق:** hPanel ← Websites ← موقعك ← **Node.js Web App** ← Create Application:
   - Node version: **20**
   - Application root: مجلد المشروع
   - Application URL: نطاقك الرئيسي
   - Startup file: **server.js**
5. **متغيرات البيئة** (في صفحة التطبيق نفسه):
   | المتغير | القيمة |
   |---|---|
   | `DATABASE_URL` | رابط Neon |
   | `JWT_SECRET` | سرّ عشوائي 32+ حرفاً |
   | `NODE_ENV` | `production` |
   | `CORS_ORIGIN` | `https://نطاقك` |
   | `PUBLIC_STORE_URL` | `https://نطاقك` بلا `/` نهائية (canonical/OG/sitemap) |
   | `STORE_BASE_URL` | `https://نطاقك` — نفس القيمة لروابط عودة الدفع |
   | `AUTO_MIGRATE` | `true` |
   | `PASSWORD_RESET_DELIVERY_URL` | رابط Webhook الإرسال (يمكن لاحقاً) |
   
   لا تضف `ENABLE_DEMO_AUTH` ولا `PASSWORD_RESET_DEBUG_RETURN_TOKEN` أبداً في الإنتاج.
6. **حساب المدير** (من الـ Terminal):
   ```
   DATABASE_URL=رابط-Neon ADMIN_USERNAME=admin ADMIN_PASSWORD=كلمة-سر-قوية node apps/api/scripts/seed-admin.mjs
   ```
7. **HTTPS:** hPanel ← Security ← SSL ← فعّل Lifetime SSL المجانية و Force HTTPS. إلزامي: كوكيز الجلسة الإنتاجية لا تعمل إلا عبر HTTPS.
8. افتح نطاقك وسجّل الدخول بحساب المدير.

## ملاحظات تشغيلية على الخطة المشتركة
- Hostinger يوقف أي طلب بعد 120 ثانية — عمليات MEDNOVA كلها أسرع من ذلك بكثير.
- المنصة لا تحتاج WebSockets ولا مهام خلفية منفصلة؛ فاحص الإشعارات يعمل داخل عملية الـ API نفسها.
- ملف `server.js` يمرّر مسارات SSR/SEO (`/store` و`/store/page/*` و`/store/section/*` و`robots.txt` و`sitemap.xml`) إلى الـ API تلقائياً؛ لا حاجة لقواعد rewrite إضافية.
- عند تحديث الكود لاحقاً: Push إلى GitHub ثم من hPanel أعد النشر والبناء بنفس الأمر في الخطوة 3، ثم **Restart تطبيق Node**؛ الـ API يقرأ أصول `dist` مرة واحدة عند أول طلب SSR، فبدون إعادة التشغيل قد تُرسل روابط حزم قديمة للزواحف.

## التحقق قبل كتابة هذا الدليل
تم اختبار `server.js` محلياً بنفس طريقة التشغيل: الواجهة تُقدَّم (200)، `/health` يمر (قاعدة متصلة)، تسجيل الدخول (200)، وإنشاء مستودع عبر طلب محمي بـ CSRF (201) — كل ذلك من منفذ/نطاق واحد.

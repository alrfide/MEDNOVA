# تشغيل MEDNOVA بدون Docker — دليل عربي

المنصة تعمل أصلاً بـ Node.js وقاعدة PostgreSQL مباشرة (وهذا بالضبط وضع التشغيل الذي تم التحقق منه حياً)، وDocker مجرد وسيلة تعبئة اختيارية.

## المتطلبات (تثبيت مرة واحدة)
1. **Node.js 20 أو أحدث** — من nodejs.org (يثبّت npm معه).
2. **PostgreSQL 16** — من postgresql.org؛ أثناء التثبيت اختر كلمة سر لقاعدة البيانات واحتفظ بها.

## الخطوات
1. فك ضغط ملف المنصة وادخل المجلد من الطرفية (Terminal / CMD).
2. أنشئ قاعدة البيانات والمستخدم (مرة واحدة) من psql أو pgAdmin:
   ```sql
   CREATE ROLE mednova LOGIN PASSWORD 'ضع كلمة سر قوية';
   CREATE DATABASE mednova OWNER mednova;
   ```
3. ثبّت الاعتماديات وابنِ المشروع:
   ```bash
   npm install
   npm run build
   ```
4. أنشئ أول مدير (اختر كلمة سر 12 حرفاً على الأقل):
   ```bash
   # Windows (CMD): استخدم set بدل export
   export DATABASE_URL=postgres://mednova:كلمة_السر@localhost:5432/mednova
   export ADMIN_USERNAME=admin
   export ADMIN_PASSWORD='كلمة سر المدير القوية'
   node apps/api/scripts/seed-admin.mjs
   ```
5. شغّل المنصة بأحد السكربتات الجاهزة (عدّل القيم في أوله أولاً):
   - ويندوز: `run-native.bat`
   - لينكس/ماك: `./run-native.sh`

   أو يدوياً بنافذتين:
   ```bash
   # النافذة 1 — الخادم
   export DATABASE_URL=postgres://mednova:كلمة_السر@localhost:5432/mednova
   export JWT_SECRET=ضع_سرا_عشوائيا_طويلا_32_حرفا_على_الاقل
   export AUTO_MIGRATE=true
   node apps/api/dist/index.js
   # النافذة 2 — الواجهة
   npm run preview --workspace apps/web -- --port 5173
   ```
6. افتح **http://localhost:5173** وسجّل الدخول ببيانات المدير التي أنشأتها في الخطوة 4. الهجرات تُطبق تلقائياً عند أول تشغيل (AUTO_MIGRATE).

## ملاحظات
- لإيقاف المنصة أغلق نافذتي التشغيل.
- لا تستخدم `ENABLE_DEMO_AUTH` ولا `PASSWORD_RESET_DEBUG_RETURN_TOKEN` في تشغيل حقيقي.
- عند النشر على خادم فعلي: ضع المنصة خلف HTTPS، وحدّث `CORS_ORIGIN`، واضبط `PASSWORD_RESET_DELIVERY_URL` لإرسال رموز استعادة كلمة المرور.

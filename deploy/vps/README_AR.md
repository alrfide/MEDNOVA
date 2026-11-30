# نشر MEDNOVA على VPS — حزمة جاهزة (بدون Docker)

## الملفات دي إيه؟

دليل `docs/HOSTING_AR.md` كان بيشرح مسار الـ VPS بالكلام بس، من غير ملفات
جاهزة — وملف Nginx الموجود (`infra/nginx/default.conf`) مكتوب لـ Docker
فقط (بيحوّل لـ `api:4100` وبيخدم من `/usr/share/nginx/html`). الحزمة دي
بتكمل الناقص لمسار الـ VPS الأصلي (Native):

| الملف | وظيفته |
|---|---|
| `deploy-vps.sh` | سكربت إعداد لمرة واحدة على Ubuntu: يثبّت Node 20 وPostgreSQL 16 وNginx وCertbot، ينشئ قاعدة البيانات، يولّد أسرار قوية في `.env.production`، يبني المشروع، ويركّب الخدمة وNginx |
| `mednova.service` | وحدة systemd تشغّل الـ API دائماً على المنفذ 4100 وتعيد تشغيله لو وقع |
| `nginx-mednova.conf` | إعداد Nginx للـ VPS: يخدم `apps/web/dist` ويمّرر `/api` و`/auth` إلى `127.0.0.1:4100` |
| `env.production.example` | قالب متغيرات الإنتاج (انسخه إلى `.env.production` وعبّي القيم لو هتشتغل يدوياً بدل السكربت) |

## ⚠️ نقطة مهمة اكتشفناها قبل الرفع

الواجهة بتحدد عنوان الـ API **وقت البناء** من `VITE_API_BASE_URL`
(`apps/web/src/api/client.mjs` — الافتراضي `http://localhost:4100`).
لو بنيت النسخة على جهازك ورفعت ملفات `dist` زي ما هي، الموقع المنشور
هيفضل يحاول يكلم `localhost:4100` من متصفح الزائر وهيفشل الدخول.

**الحل (والسكربت بيعمله تلقائياً):** ابنِ على السيرفر نفسه بـ

```bash
VITE_API_BASE_URL=/ npm run build
```

فالواجهة تكلم نفس النطاق نسبياً، وNginx يمرر `/api` و`/auth` ومسارات
SSR/SEO (`/store` و`/store/page/*` و`/store/section/*` و`robots.txt`
و`sitemap.xml`) للـ API، وكوكيز الجلسة تشتغل. و`CORS_ORIGIN` لازم يكون
نطاقك الحقيقي (`https://your-domain.com`) — مش `localhost`. كمان
`PUBLIC_STORE_URL` و`STORE_BASE_URL` لازم يكونا نفس الأصل الكنوني بلا
`/` نهائية؛ السكربت يولّدهما تلقائياً، وللتنصيب القديم يضيفهما إن كانا
ناقصين دون أن يكتب فوق قيمك.

**بعد كل إعادة بناء للواجهة:** أعد تشغيل الـ API قبل إعادة تحميل Nginx،
لأن SSR يقرأ أصول `apps/web/dist` مرة واحدة ويخزّنها في الذاكرة:

```bash
sudo -u mednova bash -c 'cd /opt/mednova && VITE_API_BASE_URL=/ npm run build'
sudo systemctl restart mednova
sudo nginx -t && sudo systemctl reload nginx
```

## الخطوات (الطريق المختصر بالسكربت)

1. اشترِ VPS (الترشيح تحت) بنظام **Ubuntu 22.04 أو 24.04**، ووجّه DNS
   النطاق (A record) لعنوان الـ IP بتاعه.
2. ارفع نسخة Stage 67 (`MEDNOVA_safety_stage67_2026-11-26.zip`) وفكها في
   `/opt/mednova` على السيرفر.
3. من داخل `/opt/mednova` كـ root:
   ```bash
   sudo bash deploy/vps/deploy-vps.sh your-domain.com
   ```
4. أنشئ حساب المدير بالأمر اللي السكربت هيطبعه لك في الآخر
   (كلمة مرور 12 حرفاً على الأقل)، ثم فعّل HTTPS:
   ```bash
   certbot --nginx -d your-domain.com
   ```
5. افتح `https://your-domain.com` وسجّل الدخول. HTTPS **إلزامي** لأن
   كوكيز الجلسة `Secure` في الإنتاج — من غيره الدخول مش هيشتغل.

## اختيار الـ VPS (أسعار نوفمبر 2026 — تحقق منها وقت الشراء)

المنصة محتاجة 2GB RAM على الأقل (Node + PostgreSQL + Nginx على نفس السيرفر):

| المزوّد | الخطة المناسبة | السعر التقريبي | ملاحظات |
|---|---|---|---|
| **Hetzner Cloud** ✅ الترشيح الأول | **CX22** — 2 vCPU / 4GB RAM / 40GB NVMe | **€3.79/شهر** قبل الضريبة (~€4.50 شاملها) | أرخص بكثير لنفس المواصفات؛ السيرفرات في ألمانيا/فنلندا (وهولندا/أمريكا أغلى قليلاً)؛ IPv4 قد يضيف ~€0.50 |
| DigitalOcean | Basic Droplet 2GB / 1 vCPU | **$12/شهر** | واجهة أسهل ودعم أوسع، لكن خطة 4GB/2vCPU بـ $24/شهر — أي ضعف سعر Hetzner وأكثر لنفس المواصفات |

لو أول مرة تنشر، Hetzner CX22 كافي تماماً للبداية، وتقدر تكبّر الخطة
بعدين من لوحة التحكم من غير إعادة تثبيت.

## قائمة فحص قبل الإطلاق

- [ ] HTTPS مفعّل (Certbot) — من غيره الجلسات مش هتشتغل.
- [ ] `JWT_SECRET` وكلمة مرور قاعدة البيانات مولّدة عشوائياً (السكربت
      بيعمل كده تلقائياً) ومش القيم التجريبية.
- [ ] الدخول التجريبي (`ENABLE_DEMO_AUTH=false`) ورمز الاسترداد
      التجريبي مطفآن.
- [ ] حساب مدير بكلمة مرور قوية عبر `seed-admin.mjs`.
- [ ] `CORS_ORIGIN` = نطاقك فقط، و`PUBLIC_STORE_URL` = `STORE_BASE_URL` = `https://نطاقك` بلا `/` نهائية.
- [ ] `curl -fsS https://نطاقك/sitemap.xml` يبدأ بنطاقك، و`curl -fsS https://نطاقك/store` يحتوي `<title>` و`hreflang` (دليل على وصول SSR للـ API).
- [ ] نسخ احتياطي مجدول لقاعدة البيانات (`pg_dump` يومي على الأقل).
- [ ] `PASSWORD_RESET_DELIVERY_URL` — فعّله لما تجهّز مزوّد إرسال
      (بريد/SMS)، وإلا استرداد كلمة المرور مش هيوصل للمستخدمين.

التفاصيل الكاملة في `docs/HOSTING_AR.md`.

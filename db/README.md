# قاعدة بيانات MEDNOVA — لقطة جاهزة للتشغيل

هذا المجلد يحتوي لقطة كاملة من قاعدة البيانات (`mednova-seed.sql`) حتى يشتغل عليها أي شخص
بدون ما يعيد بناء الكتالوج من الصفر.

## المحتوى

- **المخطط الكامل**: كل الجداول والفهارس والـ views والدوال الناتجة عن الهجرات `001` → `038` (بما في ذلك جداول الاستدعاء والشكاوى وإشارات السوق والتأكيد الجماعي وجداول طلبات المتجر وعدّادات العروض المنشورة وجداول مركز خدمة ما بعد البيع وسياسات RLS الإضافية واختيارات العبوة/النسخة في طلبات المتجر وعروض الأسعار)،
  بالإضافة إلى صفوف `schema_migrations` مع الـ checksum، لذلك `AUTO_MIGRATE` لن يعيد تطبيق
  أي هجرة مطبقة بالفعل.
- **بيانات الكتالوج**: ‎~300 صنف طبي، البروفايلات وقيمها (‎~2300 قيمة)، الباركودات، الوحدات،
  الأسعار والأرصدة والدفعات، التصنيفات والعلامات، قاموس المصطلحات، إعدادات المتجر والصفحات،
  وحسابات المستخدمين.
- **غير مشمول عن قصد**: `auth_sessions`، `password_reset_tokens`، `preview_tokens`،
  `preview_token_attempts`، `idempotency_keys`، وبيانات `store_support_cases` /
  `store_support_messages` — جلسات ورموز مؤقتة وطلبات خدمة لا فائدة منها عند النقل،
  وإسقاطها يمنع تسريب جلسات نشطة أو بيانات عملاء حقيقية.

> اللقطة تحتوي `password_hash` لحسابات المستخدمين الحالية. غيّر كلمات المرور بعد أول دخول،
> أو أعد إنشاء حساب المدير بـ `node apps/api/scripts/seed-admin.mjs`.

## الاستعادة

### أ) عبر Docker Compose (الأسهل)

```bash
# من جذر المشروع، بعد نسخ .env.example إلى .env وضبط POSTGRES_PASSWORD و JWT_SECRET
npm run db:restore -- --fresh   # ينشئ قاعدة نظيفة ثم يحمّل اللقطة
npm run db:restore              # تحميل اللقطة على القاعدة الحالية
docker compose up -d --build
```

### ب) PostgreSQL مثبّت محلياً

```bash
createdb -U mednova mednova
psql -U mednova -d mednova -v ON_ERROR_STOP=1 -f db/mednova-seed.sql
```

على Windows (PowerShell):

```powershell
& "C:\Program Files\PostgreSQL\16\bin\psql.exe" -U mednova -d mednova -v ON_ERROR_STOP=1 -f db\mednova-seed.sql
```

بعد الاستعادة شغّل التطبيق بـ `npm run dev` (أو `run-native.bat`).

## تحديث اللقطة بعد تغيير البيانات

```bash
pg_dump "$DATABASE_URL" --no-owner --no-privileges \
  --exclude-table-data=auth_sessions \
  --exclude-table-data=password_reset_tokens \
  --exclude-table-data=preview_tokens \
  --exclude-table-data=preview_token_attempts \
  --exclude-table-data=idempotency_keys \
  --exclude-table-data=store_support_cases \
  --exclude-table-data=store_support_messages \
  -f db/mednova-seed.sql
```

بعد التوليد أزل أسطر `\restrict` / `\unrestrict` وسطر `SET transaction_timeout = 0;` حتى تُستعاد
اللقطة على PostgreSQL 16 (إصدار `docker-compose.yml`) بدون أخطاء. اللقطة الحالية مولّدة من
PostgreSQL 19 ومُنقّاة بالفعل لهذا الغرض، ومُختبرة باستعادة كاملة على قاعدة فارغة (بما في ذلك الهجرة `038`).

> دور القراءة المقيد `mednova_reader` يُنشأ بأفضل جهد أثناء الهجرة `037` إن كان لدى مالك التطبيق صلاحية `CREATEROLE`، وإلا ينشئه مسؤول قاعدة البيانات للاختبار. الاستعادة لا تنقل الأدوار أو صلاحياتها (`--no-privileges`)، وهذا متعمّد؛ التطبيق لا يعتمد على هذا الدور وقت التشغيل.

## ملاحظات

- لا تُرفع نسخة `.dump` بصيغة binary ولا مجلد بيانات PostgreSQL؛ الملف النصي هذا يكفي.
- إذا غيّرت ملفات الهجرات بعد أخذ اللقطة، سترفض الهجرة العمل بـ `MIGRATION_CHECKSUM_MISMATCH`.
  في هذه الحالة خذ لقطة جديدة بعد تطبيق الهجرات.

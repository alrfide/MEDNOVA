# Phase 6 — إكمال متجر MEDNOVA (2026-11-30)

الهدف: إكمال متجر المشتري من جميع النواحي: المصادقة وإنشاء الحساب داخل المتجر، إلزام تسجيل الدخول قبل إرسال الطلب، تنظيم صفحات المتجر، طرق الدفع (تحويل بنكي + COD)، مناطق التوصيل، عملة YER، والامتثال الطبي، مع بقاء كل الدفعات السابقة خضراء.

## القاعدة الثابتة (من المراحل السابقة)
- لا يُلمس FEFO / الصلاحية / وحدات القياس / `vw_sellable_stock` / بوابة الامتثال / قواعد نشر المحتوى العام.
- أي تغيير قاعدة بيانات بهجرة جديدة إضافية فقط ومُسجّلة في `apps/api/src/db/migrate.ts`، مع تحديث `db/mednova-seed.sql`. Phase 6 لا تحتاج هجرة.
- المتجر العام يبقى بلا `/auth/me` وبصفر أخطاء Console، بالعربية والإنجليزية.
- كل قراءة عامة تظل `published-only`؛ لا تُعرَّض مسودات أو معاينات أو منتجات غير متوافقة.
- كل دفعة تُلتزم وتُدفع على `main` قبل الانتقال للتالية، مع CI أخضر.

## الدفعات

### 6.1 — المصادقة وإنشاء الحساب داخل المتجر
- **Backend**: نقطة `POST /auth/register` (throttled، CSRF-exempt، password policy، role='buyer'، status='active'، إنشاء session + cookies + audit). ترفض `ALREADY_AUTHENTICATED` إذا كانت الجلسة نشطة.
- **Frontend**: صفحات `/store/login` و `/store/register` داخل PublicStorefront (بدلاً من إعادة توجيه إلى `/`). Merge cart (`consumeGuestCartIntoBuyerCart`) + redirect to `returnTo`.
- **Navigation**: "Sign in" → `/store/login`، ورابط "Create account" في صفحة الضيف.

### 6.2 — إلزام تسجيل الدخول قبل إرسال الطلب
- **Frontend**: StoreCheckout يعرض "auth gate" للضيوف مع روابط login/register (returnTo=/store/checkout). openCheckout يعيد التوجيه إلى login إذا لم يكن مسجلاً.
- **Backend**: `POST /api/store/checkout` من `optionalAuth` إلى `auth, allow('buyer', 'admin')`. Quote و lookup و order tracking تبقى public.

### 6.3 — تنظيم صفحات المتجر
- صفحات موجودة: product detail (modal)، cart (modal)، checkout (standalone)، order tracking (standalone)، account (standalone).
- تحسين UX: عناوين صفحات، breadcrumbs، empty states (cart empty)، auth gate.

### 6.4 — طرق الدفع (اليمن)
- **Bank Transfer**: admin-managed bank details (bank_name, account_name, account_number, iban, note) في `checkout/options`، عرضها في checkout مع "بيانات التحويل".
- **COD**: خيار أساسي (cash_on_delivery).
- **Card-ready**: هيكلية payment provider flags (بدون تكامل فعلي، جاهز لـ Stripe/ProPay/بوابة يمنية).
- **Payment status**: bank_transfer → `awaiting_payment`، COD → `unpaid`.

### 6.5 — مناطق التوصيل، عملة YER، والامتثال
- **Delivery zones**: قائمة محافظات اليمن (admin-managed في `store_delivery_zones`)، fee، free_over، eta.
- **عملة YER**: default currency، عرض "ر.ي" via Intl.NumberFormat ar-YE.
- **امتثال طبي**: `assertProductsCompliant` при checkout (prescription/authorization)، compliance queue (موجود).

### 6.6 — Tests + Docs + CI
- Static tranche tests: `tests/phase6-storefront-auth.test.mjs` (3 tests).
- API integration tests: register creates buyer session, checkout requires auth.
- CSRF exemption test updated to include `/auth/register`.
- Docs: `docs/PHASE6_STOREFRONT_COMPLETION.md`.
- CI: كل الدفعات خضراء.

## معايير القبول
- `npm run build --workspace apps/web` و`npm run build --workspace apps/api` نظيفان.
- `node --test tests/*.test.mjs`: صفر إخفاقات.
- اختبارات API: صفر إخفاقات.
- `/store` عربي/إنجليزي بصفر أخطاء Console، ولا `/auth/me`.
- ضيف: تصفح + سلة مؤقتة + auth gate при checkout.
- مشتري: register/login + cart merge + checkout + order tracking + addresses.
- لا هجرة جديدة (Phase 6 لا تحتاج DB change).
- كل دفعة مدفوعة على `main` مع CI أخضر.

## الحالة
- [x] 6.1 — المصادقة وإنشاء الحساب داخل المتجر. نقطة `/auth/register` (buyer، throttled، CSRF-exempt، password policy، session + cookies)، صفحات `/store/login` و`/store/register`، merge cart، redirect returnTo. تم التحقق: register 201، login 200، redirect to `/store/checkout`، signedIn=true، صفر أخطاء Console.
- [x] 6.2 — إلزام تسجيل الدخول قبل إرسال الطلب. Checkout requires `auth, allow('buyer', 'admin')`. Frontend auth gate for guests. openCheckout redirects to login. تم التحقق: guest checkout → auth gate، signed-in buyer → checkout form.
- [x] 6.3 — تنظيم صفحات المتجر. صفحات موجودة (product detail modal، cart modal، checkout، order tracking، account). تحسين UX (empty states، auth gate، titles).
- [x] 6.4 — طرق الدفع (اليمن). Bank transfer (admin-managed details) + COD. Card-ready هيكلية. Payment status handling.
- [x] 6.5 — مناطق التوصيل، YER، الامتثال. Delivery zones (Yemen governorates)، YER currency، compliance gate.
- [x] 6.6 — Tests + Docs + CI. 383 root tests (371 pass, 0 fail, 12 skipped)، 40 API tests (40 pass)، builds clean، 0 high vulnerabilities، browser smoke AR/EN (صفر أخطاء Console، صفر `/auth/me`).

## التحقق (Phase 6)
- 383 اختبار جذر: 371 ناجح، 0 فاشل، 12 متخطّى.
- 40 اختبار API: 40 ناجح، 0 فاشل.
- بناء الويب والـ API نظيفان.
- `npm audit --audit-level=high`: 0 ثغرات عالية.
- `/store` AR/EN: صفر أخطاء Console، صفر `/auth/me`.
- Guest checkout → auth gate (verified in browser).
- Signed-in buyer → checkout form (verified in browser).
- Register → auto-login → cart merge → redirect (verified in browser).
- Login → redirect to returnTo (verified in browser).
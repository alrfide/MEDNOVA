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
- **Header**: إزالة قائمة المحافظات من الهيدر (انتقلت إلى checkout حيث تُحسب الرسوم وETA)، وإبقاء قناة البيع ونطاق البحث والبحث فقط.
- **Guest gating**: إخفاء "المفضلة" و"طلباتي" عن الضيوف؛ تظهران للمشتري المسجل فقط. صفحة الحساب/الطلبات تبقى standalone، وتتبع الطلب للضيف يبقى عبر رقم الطلب.
- **Add-to-cart notice**: إشعار `role="status"` فوري عند إضافة منتج (اسم المنتج + السلة) بالعربية والإنجليزية.
- **Footer**: صفحتان ثابتتان `/store/about` (من نحن) و`/store/privacy` (سياسة الخصوصية) بروابط في الفوتر، بعناوين مستندات محلية، دون أي طلب CMS أو تغيير DB.
- **Navigation tidy**: "Sign in" → `/store/login`، "Create account" → `/store/register`، "Dashboard" للمسجل، وتنظيف عناصر الهيدر المكررة.

### 6.4 — طرق الدفع (اليمن)
- **Bank Transfer**: admin-managed bank details (bank_name, account_name, account_number, iban, note) في `checkout/options`، عرضها في checkout مع "بيانات التحويل".
- **COD**: خيار أساسي (cash_on_delivery).
- **Card-ready**: هيكلية payment provider flags (بدون تكامل فعلي، جاهز لـ Stripe/ProPay/بوابة يمنية).
- **Payment status**: bank_transfer → `awaiting_payment`، COD → `unpaid`.

### 6.5 — مناطق التوصيل، عملة YER، والامتثال
- **Delivery zones**: قائمة محافظات اليمن (admin-managed في `store_delivery_zones`)، fee، free_over، eta.
- **عملة YER**: default currency، عرض "ر.ي" via Intl.NumberFormat ar-YE.
- **امتثال طبي**: `assertProductsCompliant` عند checkout (prescription/authorization)، compliance queue (موجود).

### 6.6 — Tests + Docs + CI
- Static tranche tests: `tests/phase6-storefront-auth.test.mjs` (4 tests، تشمل تنظيم 6.3 وAbout/Privacy وإشعار السلة).
- API integration tests: register creates buyer session, checkout requires auth.
- CSRF exemption test updated to include `/auth/register`.
- Docs: `docs/PHASE6_STOREFRONT_COMPLETION.md`.
- CI: كل الدفعات خضراء.

## معايير القبول
- `npm run build --workspace apps/web` و`npm run build --workspace apps/api` نظيفان.
- `node --test tests/*.test.mjs`: صفر إخفاقات.
- اختبارات API: صفر إخفاقات.
- `/store` عربي/إنجليزي بصفر أخطاء Console، ولا `/auth/me`.
- ضيف: تصفح + سلة مؤقتة + إشعار إضافة + auth gate عند checkout، دون مفضلة أو طلباتي أو محدّد محافظات في الهيدر.
- مشتري: register/login + cart merge + checkout + order tracking + addresses + مفضلة + طلباتي + مناطق التوصيل داخل checkout.
- صفحات `/store/about` و`/store/privacy` تعمل مباشرة وبعد التنقل داخل SPA، بروابط فوتر صحيحة.
- لا هجرة جديدة (Phase 6 لا تحتاج DB change).
- كل دفعة مدفوعة على `main` مع CI أخضر.

## الحالة
- [x] 6.1 — المصادقة وإنشاء الحساب داخل المتجر. نقطة `/auth/register` (buyer، throttled، CSRF-exempt، password policy، session + cookies)، صفحات `/store/login` و`/store/register`، merge cart، redirect returnTo. تم التحقق: register 201، login 200، redirect to `/store/checkout`، signedIn=true، صفر أخطاء Console.
- [x] 6.2 — إلزام تسجيل الدخول قبل إرسال الطلب. Checkout requires `auth, allow('buyer', 'admin')`. Frontend auth gate for guests. openCheckout redirects to login. تم التحقق: guest checkout → auth gate، signed-in buyer → checkout form.
- [x] 6.3 — تنظيم صفحات المتجر. إزالة محدّد المحافظات من الهيدر إلى checkout، إخفاء المفضلة وطلباتي عن الضيوف، إشعار إضافة للسلة، صفحتا About/Privacy في الفوتر، وترتيب تنقل الهيدر (login/register/dashboard). تم التحقق في المتصفح عربي/إنجليزي.
- [x] 6.4 — طرق الدفع (اليمن). Bank transfer (admin-managed details) + COD. Card-ready هيكلية. Payment status handling.
- [x] 6.5 — مناطق التوصيل، YER، الامتثال. Delivery zones (Yemen governorates) داخل checkout، YER currency، compliance gate.
- [x] 6.6 — Tests + Docs + CI. 384 root tests (372 pass, 0 fail, 12 skipped)، 40 API tests (40 pass)، builds clean، 0 high vulnerabilities، browser smoke AR/EN (صفر أخطاء Console، صفر `/auth/me`).

## الالتزامات على `main`
- `3daca65` — Phase 6 core: تسجيل/دخول المتجر، إلزام المصادقة قبل checkout، الدفع، مناطق التوصيل، YER. CI `46343638025` — success.
- `373f7fe` — Phase 6b: تنظيم المتجر (إزالة zone من الهيدر، gating المفضلة/طلباتي، إشعار السلة، About/Privacy). CI `46349600081` — success.
- آخر التزام يغيّر كود التطبيق هو `373f7fe`؛ التزامات التوثيق/الاختبارات اللاحقة لا تغيّر سلوك المتجر. لا هجرة جديدة، والبذرة unchanged (SHA-256 `9bde97d1a65d81963d073250b26dc4e054818e07fa444244df124510b41ad246`).

## التحقق (Phase 6)
- 384 اختبار جذر: 372 ناجح، 0 فاشل، 12 متخطّى.
- 40 اختبار API: 40 ناجح، 0 فاشل.
- بناء الويب والـ API نظيفان.
- `npm audit --audit-level=high`: 0 ثغرات عالية.
- `/store` AR/EN: صفر أخطاء Console، صفر `/auth/me`.
- Guest checkout → auth gate (verified in browser).
- Signed-in buyer → checkout form (verified in browser).
- Register → auto-login → cart merge → redirect (verified in browser).
- Login → redirect to returnTo (verified in browser).
- Guest header: لا مفضلة، لا "طلباتي"، ولا محدّد محافظات (browser AR/EN).
- Signed-in buyer: مفضلة + "طلباتي" ظاهرتان، ومناطق التوصيل داخل checkout (browser AR/EN).
- Add-to-cart notice يظهر فوراً باسم المنتج (browser AR/EN).
- `/store/about` و`/store/privacy`: فتح مباشر + روابط فوتر + تنقل SPA بلا أخطاء (browser AR/EN).
- CI: `46343638025` (Phase 6 core) و`46349600081` (Phase 6b) — كلاهما success.
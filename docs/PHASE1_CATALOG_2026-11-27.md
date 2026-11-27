# المرحلة الأولى — دليل الأصناف المتقدم (2026-11-27)

تنفيذ كامل للمرحلة الأولى من مواصفة متجر المستلزمات الطبية، مبني على PostgreSQL وAPI وReact، مع الحفاظ على حسابات الأدوار والكتالوج الطبي المصنّف الموجود.

## 1. المخطط (Migrations)

| الهجرة | المحتوى |
|---|---|
| `011_phase1_catalog.sql` | دلائل الوحدات والدول والماركات والمصنعين والخصائص وقيمها وحقول مخصصة وقوائم أسعار وقواعد تنبيه؛ توسيع `products` و`product_units` و`product_prices` و`batches` و`stock_balances` و`stock_movements`؛ جداول المتغيرات والباركودات والمواقع والأرقام التسلسلية والعلاقات والحزم والمرفقات وسجل المخزون؛ viewpoints `vw_catalog_items` و`vw_stock_by_variant`. |
| `012_stage1_accountability.sql` | أعمدة `reason`/`created_by`/`notes` للمرتجعات وأسباب الإتلاف والتسويات على حركات المخزون، مع تعبئة السجلات التاريخية. |
| `013_product_timestamps.sql` | عمود `updated_at` على `products` لضبط تحديثات الصنف الموسّعة. |
| `014_product_visuals.sql` | عمودا `main_image` و`shape` على `products`، وفهرس على `product_type` لدعم لوحة إضافة الأصناف بالصور والخصائص. |
| `015_expand_product_types.sql` | توسيع قيد `products.product_type` ليشمل `asset` و`service` و`accessory` و`measure` إلى جانب `medicine` و`consumable` و`device`، تماشياً مع نموذج إضافة الصنف. |
| `016_product_profiles.sql` | بروفايلات الأصناف المدفوعة بقاعدة البيانات: `product_profiles` (النوع، مجموعة العرض، الترتيب، القيم الافتراضية والقواعد)، `profile_fields` (حقول العرض ومصادرها وترتيبها)، `profile_rules`، `product_profile_values`، عمود `products.profile_id`، و`vw_product_display` لبطاقة المنتج. لا توجد أعمدة جديدة لكل نوع في `products`. |
| `017_admin_control_plane.sql` | مخطط مركز تحكم المتجر: `admin_settings` و`store_channels` و`store_pages` و`page_blocks` و`page_publications` (لقطات منشورة) و`navigation_menus/items` و`product_collections/collection_products` و`media_assets` و`profile_field_overrides` و`search_facets` و`admin_jobs` و`webhooks` و`role_permissions`؛ مع بيانات أولية (قناتان، صفحتان، 3 أقسام، 76 فلتراً، 17 إعداداً وصلاحيات كل الأدوار). |
| `018_fix_page_block_unique.sql` | تحويل فهرس `uq_page_blocks_page_code` إلى فهرس فريد عادي على `(page_id, code)` حتى يعمل `ON CONFLICT(page_id,code)` في API؛ الأقسام بلا رمز تبقى مسموحة لأن `NULL` لا يُعدّ قيمة مكررة في الفهرس الفريد. |
| `019_public_storefront_settings.sql` | عمود `public_visible` على `admin_settings` للتحكم في الإعدادات المكشوفة للمتجر العام. |
| `020_secure_preview_tokens.sql` | توسيع `preview_tokens` بتجزئة الرمز و`revoked_at` و`expires_at`؛ الرمز الخام لا يُحفظ في قاعدة البيانات. |
| `021_sellable_stock_view.sql` | مشهد `vw_sellable_stock` الموحّد: يستبعد الدفعات غير النشطة والمنتهية والمحجورة والوحدات المحجوزة. |
| `022_idempotency_keys.sql` | توسيع `idempotency_keys` بمفتاح الطلب وطريقة المسار للتنفيذ مرة واحدة لطلبات إنشاء الطلب. |

سُجلت الهجرات في `apps/api/src/db/migrate.ts` وتُطبّق تلقائياً عند تشغيل API مع `AUTO_MIGRATE=true`.

## 2. تعبئة الدلائل

`apps/api/scripts/seed-phase1-directories.mjs` (قابل لإعادة التشغيل) أنشأ:

- 24 وحدة قياس مع معاملات تحويل (قطعة/علبة/كرتون/مليغرام/ملليلتر/سنتيمتر…).
- 19 دولة، 8 ماركات ومصنعين، 9 خصائص و79 قيمة (مقاس، لون، نوع، مادة، استخدام، تعقيم، بودرة، طبقات، شكل).
- أكواد للمجموعات الـ22 الموجودة، 9 قواعد تنبيه، قائمة أسعار أساسية، 4 مواقع تخزين.
- 9 متغيرات تجريبية مربوطة بخصائصها، 309 باركود، 5 علاقات ملحقات/بدائل/مكمّلات.
- ضبط متطلبات التشغيلة/الصلاحية/الرقم التسلسلي/الضمان ونطاق التخزين حسب نوع كل صنف.

`apps/api/scripts/seed-product-profiles.mjs` (قابل لإعادة التشغيل، ولا يُلغي تعديلات المدير على الحقول الموجودة) أنشأ 22 بروفايلاً بمعرّفات المجموعات (MED، INJ، DEV…)، و170 حقل عرض، وقواعد لكل بروفايل، ثم عيّن الـ300 صنف الموجود إلى بروفايل مجموعة كل صنف وملأ `product_profile_values` من الوحدات والخصائص وبيانات التخزين/الضمان الموجودة.

## 3. واجهة API جديدة

الوحدة `apps/api/src/phase1Routes.mjs` مسجّلة من `apps/api/src/index.ts` قبل بدء الخادم، وتستخدم نفس المصادقة وCSRF والتدقيق:

- `GET /api/db/directories` — قراءة كل الدلائل، بما فيها `attributeValues` و`warehouses` و`locations`.
- `POST /api/db/directories/:kind` و`PATCH/DELETE /api/db/directories/:kind/:id` — إضافة وتعديل وحذف كل المدخلات (مدير فقط)؛ الحذف يعيد `409 DIRECTORY_IN_USE` إذا كان المدخل مستخدماً في أصناف أو حركات، وتُسجّل كل عملية في سجل التدقيق. الفروع المدعومة: `units`، `countries`، `brands`، `manufacturers`، `categories`، `attributes`، `attributeValues`، `priceLists`، `customFields`، `alertRules`، `warehouses`، `locations`.
- `GET /api/db/products/:id/detail` — تفاصيل الصنف الكاملة (متغيرات، خصائص، وحدات، باركودات، علاقات، مرفقات، دفعات).
- `PATCH /api/db/products/:id/extended` — تحديث الحقول الموسّعة مع حماية الصنف ذي المعاملات.
- `POST /api/db/products/:id/variants`، `PATCH /api/db/variants/:id`، `PUT /api/db/variants/:id/attributes`.
- `POST /api/db/products/:id/units` — منع وحدة أساسية بمعامل ≠ 1، ومعامل تحويل إلزامي موجب.
- `GET /api/db/barcodes/lookup` و`POST /api/db/barcodes` — بحث وإنشاء بالباركود (الفريدية مفروضة على مستوى DB، والإنشاء مقصور على المدير).
- `GET/POST /api/db/warehouses/:id/locations`، `GET /api/db/stock-by-variant`.
- `GET/POST /api/db/serials`، `PATCH /api/db/serials/:id`.
- `GET/POST /api/db/product-relations`، `GET/POST /api/db/bundles`، `GET/POST /api/db/attachments`.
- `GET /api/db/reports/catalog`، `GET /api/db/reports/alerts`، `GET /api/db/reports/inventory-transactions`.
- `GET /api/db/import/template`، `POST /api/db/import/products` (معاينة `dryRun` ثم اعتماد)، `GET /api/db/export/products`.
- `POST /api/db/uploads` — رفع صورة (PNG/JPEG/WebP/GIF حتى 4 ميغابايت) إلى `storage/uploads` مع تسمية UUID وتسجيل في سجل التدقيق؛ `GET /uploads/:name` لعرضها.
- `POST /api/db/products/full` — إنشاء صنف كامل في معاملة واحدة: نوع المنتج، التصنيف، وحدة البيع مع معامل التحويل، الألوان، المقاس، مواد التصنيع، الشكل، السعر، التتبع، الترخيص، والصورة الرئيسية والصور الإضافية. الألوان/المقاس/المواد/الشكل والوحدات تُقبل **بمعرفات الدلائل فقط** (`colorValueIds`، `sizeValueId`، `materialValueIds`، `shapeValueId`، `baseUnitId`، `saleUnitId`، `purchaseUnitId`)؛ أي قيمة غير موجودة تُرفض بـ`400 INVALID_ATTRIBUTE_VALUE` أو `400 INVALID_UNIT`. تُحفظ المعرفات في `product_units.unit_id` و`variant_attribute_values` إضافة إلى `technical_specs`.
- `GET /api/db/product-profiles` و`GET /api/db/product-profiles/:code` — قراءة البروفايلات مع حقولها وقواعدها وعدد الأصناف المرتبطة.
- `POST/DELETE /api/db/product-profiles[/:id]`، `POST/PATCH/DELETE /api/db/product-profiles/:id/fields`، `POST /api/db/product-profiles/:id/rules` و`DELETE /api/db/profile-rules/:id` — إدارة البروفايلات وحقول العرض والقواعد من لوحة المدير دون تغيير الكود؛ حذف بروفايل مستخدم يعيد `409 PROFILE_IN_USE`.
- `POST /api/db/products/smart` — إنشاء صنف بالوضع الذكي: يستقبل `profileCode` و`values`، يطبّق قيم البروفايل الافتراضية وقواعده، يتحقق من أن كل قيمة موجودة في دليل الخصائص أو الوحدات، ويحفظ النتائج في `product_profile_values` و`products.profile_id` داخل نفس معاملة الإنشاء.
- `POST /api/db/products/suggest` و`POST /api/db/products/:id/suggest` — إرجاع قيم مقترحة من بروفايل الصنف و/أو صنف مشابه لملء النموذج تلقائياً قبل التعديل.
- `GET /api/db/products/:id/display` — بطاقة المنتج مرتّبة حسب أقسام البروفايل وحقوله مع تسميات القيم المقروءة، تمهيداً لعرض المتجر التفصيلي.

### مركز تحكم المتجر (Admin Control Plane)

الوحدة `apps/api/src/adminControlPlaneRoutes.mjs` مسجّلة من `apps/api/src/index.ts`، وكل مساراتها للقراءة أو للمدير فقط مع نفس جلسة المصادقة وترويسة `X-CSRF-Token` والتدقيق. كل الشاشات مدفوعة بقاعدة البيانات، ولا توجد نماذج React خاصة بنوع صنف:

- `GET /api/admin/overview` و`GET /api/admin/search?q=` — إحصاءات المتجر وآخر العمليات، وبحث عام في الأصناف والصفحات والمجموعات والإعدادات.
- `GET /api/admin/settings` و`PUT /api/admin/settings/:key` و`POST /api/admin/settings/bulk` — الإعدادات العامة مجمّعة حسب المجموعة، مع حفظ دفعة واحدة.
- `GET/POST/PATCH/DELETE /api/admin/channels[/:id]` — قنوات البيع (العملة واللغة والنطاق والإعدادات).
- `GET/POST/PATCH/DELETE /api/admin/pages[/:id]`، `POST /api/admin/pages/:id/{publish,unpublish,duplicate,preview}`، `POST /api/admin/pages/:id/blocks/reorder`، `GET/PATCH/DELETE /api/admin/page-blocks/:id` — الصفحات والأقسام واللقطات؛ النشر ينشئ `page_publications`، والمعاينة تُرجع رابطاً مؤقتاً، ولا تظهر التغييرات في المتجر قبل النشر.
- `GET/POST/DELETE /api/admin/menus[/:id]`، `GET/POST/PATCH/DELETE /api/admin/menu-items[/:id]` — قوائم التنقل وعناصرها (صفحة/تصنيف/صنف/مجموعة/بروفايل).
- `GET/POST/PATCH/DELETE /api/admin/collections[/:id]`، `GET/POST /api/admin/collections/:id/products`، `DELETE /api/admin/collections/:id/products/:productId` — مجموعات العرض اليدوية والذكية ومنتجاتها.
- `GET/POST/PATCH/DELETE /api/admin/media[/:id]` — مكتبة الوسائط (تُرفع الصورة عبر `POST /api/db/uploads` ثم تُسجّل هنا).
- `GET/POST/PATCH/DELETE /api/admin/profile-overrides[/:id]` — تسمية وترتيب وإظهار حقول البروفايل لكل قناة.
- `GET/POST/PATCH/DELETE /api/admin/facets[/:id]` — فلاتر البحث في صفحة المنتجات.
- `GET/POST/PATCH /api/admin/jobs[/:id]` — طابور المهام الخلفية وإلغاء المعلّق منها.
- `GET /api/admin/permissions` و`PUT /api/admin/permissions/:role` — مصفوفة صلاحيات الأدوار على الوحدات والأفعال، مع تدقيق فوري.
- `GET/POST/PATCH/DELETE /api/admin/webhooks[/:id]` — ربط الأحداث بأنظمة خارجية.
- `GET /api/admin/store-contract` — العقد للقراءة فقط الذي سيستهلكه المتجر لاحقاً: الصفحات المنشورة، القوائم، المجموعات، القنوات والإعدادات العامة.

## 4. القواعد الحاسمة المطبّقة

- **SKU فريد** لكل متغير (`UNIQUE` على `product_variants.sku`) — تم التحقق: إنشاء مكرر يعيد `409 SKU_OR_BARCODE_EXISTS`.
- **باركود فريد** على مستوى قاعدة البيانات، وإنشاء/تعديل الباركود مقصور على المدير.
- **منع بيع صنف منتهي**: `lockAvailableBatchesFEFO` يستبعد `expiry_date < CURRENT_DATE` والتشغيلات غير النشطة.
- **FEFO تلقائي**: الترتيب `ORDER BY expiry_date ASC NULLS LAST` عند صرف الطلبات.
- **وحدة البيع بلا معامل تحويل ممنوعة**: المعامل مطلوب موجب، والوحدة الأساسية يجب أن تكون 1.
- **تواريخ التشغيلة** محفوظة على مستوى `batches` (إنتاج، تعقيم، انتهاء تعقيم، انتهاء صلاحية).
- **منع إخفاء صنف له معاملات**: أي محاولة `active=false` أو حالة `discontinued/not_for_sale` تُحوّل تلقائياً إلى `status='suspended'` مع بقاء الصنف ظاهراً، وتُسجّل في سجل التدقيق. المسار القديم يعيد `409 PRODUCT_HAS_TRANSACTIONS_USE_SUSPENDED`.
- **المرتجعات والإتلاف والتسويات** مرتبطة بالسبب والموظف والتاريخ (`reason`، `created_by`/`actor_id`، `created_at`) مع تعبئة تاريخية للسجلات القديمة.
- **دعم العربية والإنجليزية والعملة والضريبة والترخيص**: `name_en`، `price_lists.currency`، `tax_rate`، `registration_no`، `regulator`، `country_id`، وحقول مخصصة قابلة للتوسع.

## 5. واجهة المستخدم

`apps/web/src/features/Phase1CatalogWorkspace.tsx` مع تنسيق `phase1.css`، وهي الآن **الشاشة الوحيدة للمنتجات والكتالوج** في قائمة مدير النظام تحت اسم **«المنتجات والكتالوج»**. شاشة الكتالوج القديمة القائمة على localStorage وحقول التعديل المكررة حُذفت بالكامل، وأُزيل عنصر القائمة المكرر «دليل الأصناف المتقدم»:

0. **إضافة صنف جديد** — لوحة إدخال تشمل نوع المنتج، التصنيف، الشركة المصنعة، وحدات الأساس/البيع/الشراء ومعاملات التحويل، الألوان، المقاس، مواد التصنيع، الشكل، الأسعار، التتبع والترخيص، مع رفع الصورة الرئيسية وحتى 20 صورة إضافية (معاينة وإزالة قبل الحفظ). **كل الاختيارات تأتي من الدلائل فقط**؛ أُزيلت حقول الإدخال الحر (`لون إضافي`، `مقاس مخصص`، `مادة إضافية`، `شكل مخصص`، `اسم وحدة البيع`)، وتظهر رسالة ترشد المستخدم إلى تبويب إدارة المدخلات لإضافة قيمة جديدة. أُضيف مفتاح **[يدوي | ذكي]**: اليدوي هو الخيار الأول كما كان، والذكي يختار بروفايلاً من قاعدة البيانات فتظهر حقوله بقيمها الافتراضية وترتيبها، مع «ملء تلقائي من صنف مشابه» و«معاينة بطاقة المنتج» قبل الحفظ عبر `POST /api/db/products/smart`. لا تُمس قواعد FEFO أو الصلاحية أو الوحدات.
1. **الأصناف والمتغيرات** — قائمة قابلة للبحث، نموذج صنف موسّع، متغيرات وخصائصها، وحدات وتحويلات، دفعات وباركودات ومرفقات.
2. **إدارة المدخلات** — شجرة فروع على اليمين (التصنيف، الوحدات والقياس، الشركاء والمنشأ، الخصائص وقيمها، الأسعار والتنبيهات والحقول المخصصة، المستودعات والمواقع، **بروفايلات الأصناف، حقول العرض، قواعد البروفايل**) وجدول ونموذج موحّد على اليسار لإضافة وتعديل وحذف كل فرع. إضافة أو تعديل أي مدخل تُحدّث قوائم الاختيار في نموذج الصنف فوراً بعد إعادة تحميل الدلائل. حذف مدخل مستخدم ممنوع برسالة واضحة؛ قيمة الخاصية يمكن تصفيتها حسب الخاصية (COLOR/SIZE/MATERIAL/SHAPE…)، وحقول العرض/القواعد حسب البروفايل. تعديل حقول البروفايل أو قيمه الافتراضية من هنا ينعكس فوراً على النموذج الذكي وبطاقة العرض بدون تغيير أي كود.
3. **المواقع والأرقام التسلسلية** — مواقع التخزين وتسجيل الأجهزة بضمانها.
4. **الاستيراد والتصدير** — قالب CSV، فحص `dryRun`، اعتماد الاستيراد مع تقرير الصفوف المرفوضة، وتصدير الأصناف.
5. **التقارير والتنبيهات** — انخفاض المخزون، قرب/انتهاء الصلاحية، الحجر، بدون الباركود/المنشأ، الضمان، وسجل حركات المخزون.

`apps/web/src/features/AdminControlCenter.tsx` مع `controlCenter.css` هو **مركز التحكم** الوحيد لواجهات المتجر، وقد حلّ محل عنصر «الإعدادات» في قائمة مدير النظام (لا يوجد عنصر إعدادات منفصل ولا كتالوج مكرر). يضم: بحثاً عاماً (`Ctrl+K`)، نظرة عامة على العدّادين وآخر العمليات، الإعدادات العامة، قنوات البيع، الصفحات والأقسام مع النشر/المعاينة/النسخ وإعادة الترتيب، قوائم التنقل، مجموعات العرض مع منتقي الأصناف، مكتبة الوسائط مع الرفع، إعدادات عرض حقول البروفايل (تُقرأ حقولها من البروفايل المختار في قاعدة البيانات)، فلاتر البحث، الصلاحيات، المهام، والربوط الخارجية. كل لوحة تستخدم نفس نمط CRUD، والحفظ والتعديل والإلغاء واضح، ورسائل النجاح/الفشل تظهر فوراً. المتجر نفسه لا يزال يستهلك اللقطات المنشورة فقط عبر `GET /api/admin/store-contract`.

### المتجر العام (بدون تسجيل)

`apps/web/src/features/PublicStorefront.tsx` مع `publicStorefront.css` هو واجهة عرض عامة منفصلة تُفتح على `/store`، ولا تجري أي فحص جلسة أو استدعاء `/auth/me` قبل عرض الكتالوج. تقرأ فقط من واجهة API للقراءة `apps/api/src/storefrontRoutes.mjs`:

- `GET /api/store/bootstrap` — القنوات والإعدادات العامة (`public_visible=true` فقط)، الصفحات المنشورة، القوائم، المجموعات والفلاتر.
- `GET /api/store/pages/:slug` — **لقطة منشورة فقط** من `vw_published_pages`؛ المسودة تعيد 404 ولا تظهر في Bootstrap.
- `GET /api/store/preview/:token` — الاستثناء الوحيد للمسودات؛ رموز مؤقتة مُجزّأة، قابلة للإبطال عند النشر، ومحدودة المحاولات الفاشلة.
- `GET /api/store/products` و`GET /api/store/products/:id` — أصناف قابلة للبيع فقط من `vw_sellable_stock`، مع تسعير القناة عبر المحرك المشترك في `apps/api/src/services/pricingEngine.mjs`.

السلة لدى الضيف محفوظة محلياً تحت `mednova_guest_cart` عبر `apps/web/src/cart/guestCart.mjs` (كميات `1..9999`، دمج المكرر، حد أقصى للصفوف)، ثم تُنقل إلى `mednova_buyer_cart` بعد تسجيل الدخول في شاشة المشتري؛ لا توجد نقطة دفع عامة على الخادم، ويُعاد تأكيد الأسعار والكميات في `POST /api/db/store/orders` بعد الدخول. عارض Blocks عام بالكامل ويقرأ `config[locale]` لكل قناة، مع عرض آمن كنص لـHTML المخصص و block غير معروف.

التنقل بين الواجهات متاح لكل الحسابات: الشريط الجانبي في لوحة النظام يعرض زر «المتجر العام» بغض النظر عن الدور، والمتجر العام يعرض رابط «لوحة الحساب» لكل جلسة مسجّلة (يُكتشف من وجود `mednova_csrf` دون أي استدعاء `/auth/me`)؛ الزائر غير المسجّل يرى رابط «تسجيل الدخول» كما كان.

## 6. التحقق

- `npm run build --workspace apps/api` و`npm run build --workspace apps/web` — نجحا.
- `GET /health` → `database: connected`.
- جميع مسارات القراءة والكتابة الجديدة اختُبرت بجلسة `admin` وترويسة `X-CSRF-Token` — نجحت (409 متوقّع عند تكرار SKU).
- اختبار القواعد: إخفاء صنف له معاملات ⇒ تحويل إلى `suspended` و`active=true`؛ المسار القديم ⇒ `409`.
- لوحة إدارة المدخلات اختُبرت عبر API بجلسة `admin`: إنشاء/تعديل/حذف مجموعة وقيم خاصية ناجح، وحذف وحدة مستخدمة (`PIECE`) أعاد `409 DIRECTORY_IN_USE`، مع تسجيل العمليات في `audit_events`.
- إنشاء صنف كامل بمعرفات الدلائل اختُبر: حُفظت الألوان والمقاس والمادة والشكل كروابط `variant_attribute_values`، ووحدات الأساس/البيع/الشراء بـ`unit_id`؛ ثم نُظّفت بيانات الاختبار فعاد الكتالوج إلى 300 صنف و9 متغيرات و309 باركود و22 مجموعة و24 وحدة.
- الواجهة اختُبرت في المتصفح: 6 تبويبات، عنصر تنقل واحد «المنتجات والكتالوج»، 300 صف صنف، تفاصيل الصنف بـ108 حقل و3 جداول، صفر أخطاء Console.
- مركز التحكم اختُبر عبر API بجلسة `admin`: حفظ الإعدادات دفعة واحدة، CRUD للقنوات والصفحات والأقسام والقوائم والعناصر والمجموعات ومنتجاتها والوسائط وإعدادات العرض والفلاتر والمهام والربوط الخارجية، نشر/إلغاء نشر/معاينة/نسخ الصفحات، تعديل الصلاحيات، البحث العام والعقد؛ ثم أُعيدت البيانات إلى حالتها الأولية (قناتان، صفحتان، 3 أقسام، لقطة واحدة، 76 فلتراً، صفر مهام/ربوط/وسائط).
- الواجهة اختُبرت في المتصفح: عنصر تنقل واحد «المنتجات والكتالوج»، عنصر واحد «مركز التحكم» وصفر عناصر «الإعدادات»، تحميل الإحصاءات من API، حفظ إعداد ثم استعادته، معاينة صفحة ونشر صفحة مسودة ثم إلغاء نشرها، صفر أخطاء Console.
- الهجرات `019`–`022` سُجّلت في `migrate.ts`، وتُرفض أي تعديل على هجرة مُطبّقة برسالة `MIGRATION_CHECKSUM_MISMATCH`؛ قفل `pg_advisory_lock` يمنع سباق الهجرات.
- المتجر العام اختُبر في المتصفح: `/store` يعرض الأسعار من قاعدة البيانات (لا صفراً)، ولا يُرسل `/auth/me` للزائر، و`/store/page/%2F` يحمّل لقطة منشورة بنجاح؛ إضافة صنف للسلة ثم الدخول بجلسة `buyer` نقلت السلة وحذفت سلة الضيف، وصفر أخطاء Console.
- رابط المعاينة اختُبر: يعرض المسودة ويُعيد بياناتها، ولا يُعاد تحميله في حلقة (طلبان فقط بعد الإصلاح)، وصفر أخطاء Console؛ المسودة نفسها تعيد 404 خارج المعاينة.
- تبديل `publicVisible` من مركز التحكم غيّر إعدادات Bootstrap من 13 إلى 12 ثم أُعيد، دون أخطاء Console.
- اختبار تكامل API شامل: 11 اختباراً فرعياً تشمل الصحة والمقاييس، منع تسريب المسودات، تجزئة/انتهاء/إبطال المعاينة، الرؤية العامة، رصيد البيع الآمن، تسعير القناة، مستودعات المشتري، Idempotency، توقيع Webhook، تحديد معدل المعاينة، وتعدد لغة Blocks.
- `npm run build` ناجح للواجهة والخادم؛ `npm test` من الجذر ناجح (296 ثابتاً + 11 تكاملاً، صفر فشل)؛ `npm audit --omit=dev` يعيد 0 ثغرات بعد ترقية `zod` إلى 4.6.7.
- تدقيق وصولية للمتجر: صفر عناصر تفاعلية بلا اسم، صفر حقول بلا تسمية، صور لها `alt`، رابط «تخطَّ إلى المحتوى»، تمييز `:focus-visible`، وعناوين `h1/h2/h3` مرتّبة.

## 7. تشغيل محلي

يُفضّل استخدام `run-native.bat` (يضبط `DATABASE_URL` و`JWT_SECRET` و`AUTO_MIGRATE`). الواجهة `http://localhost:5173` والـAPI `http://localhost:4100`. بيانات الدخول موثّقة في `docs/DEMO_ACCOUNTS_2026-11-26.md`.

> ملاحظة تحديث الواجهة: كان عامل الخدمة `sw.js` يقدّم النسخة القديمة من الكاش (cache-first). تم تعديله إلى **network-first** مع إصدار كاش `v2` وتحديث تلقائي للصفحة عند توفر نسخة جديدة. إذا بقيت النسخة القديمة ظاهرة مرة واحدة، اضغط `Ctrl+Shift+R` لتحديث قسري.

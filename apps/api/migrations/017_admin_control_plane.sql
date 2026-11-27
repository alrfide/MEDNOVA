BEGIN;

-- ---------------------------------------------------------------------------
-- Admin Control Plane: the database-backed structure that lets an administrator
-- configure every storefront surface without code changes. The future storefront
-- will only read published snapshots / channel configuration from here.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS store_channels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  name_en text,
  kind text NOT NULL DEFAULT 'web' CHECK (kind IN ('web','b2b','mobile','pos','marketplace')),
  active boolean NOT NULL DEFAULT true,
  currency text NOT NULL DEFAULT 'YER',
  locale text NOT NULL DEFAULT 'ar',
  domain text,
  price_list_id uuid REFERENCES price_lists(id) ON DELETE SET NULL,
  settings jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS admin_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL DEFAULT 'null'::jsonb,
  group_name text NOT NULL DEFAULT 'general',
  label text NOT NULL,
  value_type text NOT NULL DEFAULT 'text' CHECK (value_type IN ('text','number','boolean','json','select','color','url')),
  description text,
  options jsonb NOT NULL DEFAULT '[]',
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_admin_settings_group ON admin_settings(group_name);

CREATE TABLE IF NOT EXISTS store_pages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  slug text NOT NULL UNIQUE,
  title text NOT NULL,
  title_en text,
  page_type text NOT NULL DEFAULT 'custom' CHECK (page_type IN ('home','listing','product','cart','checkout','account','content','custom')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','archived')),
  channel_id uuid REFERENCES store_channels(id) ON DELETE SET NULL,
  parent_id uuid REFERENCES store_pages(id) ON DELETE SET NULL,
  seo jsonb NOT NULL DEFAULT '{}',
  settings jsonb NOT NULL DEFAULT '{}',
  published_version integer,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_store_pages_status ON store_pages(status, page_type);

CREATE TABLE IF NOT EXISTS page_blocks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id uuid NOT NULL REFERENCES store_pages(id) ON DELETE CASCADE,
  block_type text NOT NULL CHECK (block_type IN ('hero','rich_text','product_grid','product_carousel','category_grid','banner','collection','testimonials','faq','features','newsletter','spacer','custom_html')),
  code text,
  title text,
  config jsonb NOT NULL DEFAULT '{}',
  data_source jsonb NOT NULL DEFAULT '{}',
  visible boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_page_blocks_page ON page_blocks(page_id, sort_order);
CREATE UNIQUE INDEX IF NOT EXISTS uq_page_blocks_page_code ON page_blocks(page_id, code);

CREATE TABLE IF NOT EXISTS page_publications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id uuid NOT NULL REFERENCES store_pages(id) ON DELETE CASCADE,
  version integer NOT NULL,
  snapshot jsonb NOT NULL,
  published_by uuid,
  published_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(page_id, version)
);
CREATE INDEX IF NOT EXISTS idx_page_publications_page ON page_publications(page_id, version DESC);

CREATE TABLE IF NOT EXISTS navigation_menus (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  location text NOT NULL CHECK (location IN ('header','footer','sidebar','mobile')),
  channel_id uuid REFERENCES store_channels(id) ON DELETE SET NULL,
  active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS navigation_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  menu_id uuid NOT NULL REFERENCES navigation_menus(id) ON DELETE CASCADE,
  parent_id uuid REFERENCES navigation_items(id) ON DELETE CASCADE,
  label text NOT NULL,
  label_en text,
  link_type text NOT NULL DEFAULT 'url' CHECK (link_type IN ('url','page','category','product','collection','profile')),
  link_value text,
  target text NOT NULL DEFAULT '_self',
  icon text,
  visible boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_navigation_items_menu ON navigation_items(menu_id, parent_id, sort_order);

CREATE TABLE IF NOT EXISTS product_collections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  name_en text,
  kind text NOT NULL DEFAULT 'manual' CHECK (kind IN ('manual','smart')),
  rules jsonb NOT NULL DEFAULT '{}',
  channel_id uuid REFERENCES store_channels(id) ON DELETE SET NULL,
  seo jsonb NOT NULL DEFAULT '{}',
  active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS collection_products (
  collection_id uuid NOT NULL REFERENCES product_collections(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  featured boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0,
  PRIMARY KEY(collection_id, product_id)
);

CREATE TABLE IF NOT EXISTS media_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  file_name text NOT NULL UNIQUE,
  url text NOT NULL,
  title text,
  alt_text text,
  folder text NOT NULL DEFAULT 'general',
  mime_type text,
  size_bytes bigint,
  width integer,
  height integer,
  uploaded_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_media_assets_folder ON media_assets(folder);

-- Per-channel overrides of the 170 profile fields: labels, sections, order,
-- visibility and rendering component are all editable from the admin panel.
CREATE TABLE IF NOT EXISTS profile_field_overrides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES product_profiles(id) ON DELETE CASCADE,
  field_code text NOT NULL,
  channel_id uuid REFERENCES store_channels(id) ON DELETE CASCADE,
  label text,
  section text,
  component text,
  visible boolean,
  required boolean,
  sort_order integer,
  config jsonb NOT NULL DEFAULT '{}',
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_profile_override_global ON profile_field_overrides(profile_id, field_code) WHERE channel_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_profile_override_channel ON profile_field_overrides(profile_id, field_code, channel_id) WHERE channel_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS search_facets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id uuid REFERENCES store_channels(id) ON DELETE CASCADE,
  profile_code text,
  field_code text NOT NULL,
  label text,
  input_type text NOT NULL DEFAULT 'select',
  multiple boolean NOT NULL DEFAULT false,
  visible boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  config jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_search_facets_channel ON search_facets(channel_id, sort_order);

CREATE TABLE IF NOT EXISTS admin_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed','cancelled')),
  attempts integer NOT NULL DEFAULT 0,
  run_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_admin_jobs_status ON admin_jobs(status, run_at);

CREATE TABLE IF NOT EXISTS role_permissions (
  role text NOT NULL CHECK (role IN ('admin','accountant','warehouse','sales','buyer')),
  module text NOT NULL,
  action text NOT NULL CHECK (action IN ('view','create','edit','delete','publish','export')),
  allowed boolean NOT NULL DEFAULT false,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(role, module, action)
);

CREATE TABLE IF NOT EXISTS webhooks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  url text NOT NULL,
  events text[] NOT NULL DEFAULT '{}',
  active boolean NOT NULL DEFAULT true,
  secret text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS preview_tokens (
  token text PRIMARY KEY,
  channel_id uuid REFERENCES store_channels(id) ON DELETE CASCADE,
  page_id uuid REFERENCES store_pages(id) ON DELETE CASCADE,
  created_by uuid,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Read model for the future storefront: published page + its visible blocks.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW vw_published_pages AS
SELECT p.id AS page_id, p.code, p.slug, p.title, p.title_en, p.page_type,
       p.channel_id, p.seo, pub.version, pub.snapshot, pub.published_at
FROM store_pages p
JOIN page_publications pub ON pub.page_id=p.id AND pub.version=p.published_version
WHERE p.status='published';

-- ---------------------------------------------------------------------------
-- Safe defaults (idempotent). They give the shell real data to manage and can
-- all be edited/deleted later from the admin panel.
-- ---------------------------------------------------------------------------
INSERT INTO store_channels(code,name,name_en,kind,active,currency,locale,settings) VALUES
 ('WEB','متجر الويب','Web Store','web',true,'YER','ar','{"showPrices":true,"requireLogin":false}'::jsonb),
 ('B2B','بوابة العملاء','B2B Portal','b2b',true,'YER','ar','{"showPrices":true,"requireLogin":true}'::jsonb)
ON CONFLICT(code) DO NOTHING;

INSERT INTO admin_settings(key,value,group_name,label,value_type,description) VALUES
 ('store_name','"مدنوفا"'::jsonb,'store','اسم المتجر','text','يظهر في العنوان وكل الواجهات'),
 ('store_name_en','"MEDNOVA"'::jsonb,'store','اسم المتجر (إنجليزي)','text',NULL),
 ('store_slogan','"صحة أفضل بإمداد موثوق"'::jsonb,'store','شعار المتجر','text',NULL),
 ('store_phone','""'::jsonb,'store','هاتف المتجر','text',NULL),
 ('store_email','""'::jsonb,'store','بريد المتجر','text',NULL),
 ('store_address','""'::jsonb,'store','عنوان المتجر','text',NULL),
 ('currency','"YER"'::jsonb,'commerce','العملة الافتراضية','text','رمز عملة من 3 أحرف'),
 ('locale','"ar"'::jsonb,'commerce','اللغة الافتراضية','select','ar أو en'),
 ('timezone','"Asia/Aden"'::jsonb,'commerce','المنطقة الزمنية','text',NULL),
 ('tax_rate','0'::jsonb,'commerce','نسبة الضريبة','number','نسبة مئوية'),
 ('tax_included','false'::jsonb,'commerce','الأسعار تشمل الضريبة','boolean',NULL),
 ('default_channel','"WEB"'::jsonb,'commerce','القناة الافتراضية','text',NULL),
 ('low_stock_threshold','10'::jsonb,'inventory','حد التنبيه للمخزون','number',NULL),
 ('allow_backorders','false'::jsonb,'inventory','السمح بالطلبات المؤجلة','boolean',NULL),
 ('require_login','false'::jsonb,'checkout','طلب تسجيل الدخول للشراء','boolean',NULL),
 ('enable_returns','true'::jsonb,'checkout','تفعيل المرتجعات','boolean',NULL),
 ('footer_text','"© MEDNOVA — جميع الحقوق محفوظة"'::jsonb,'appearance','نص التذييل','text',NULL)
ON CONFLICT(key) DO NOTHING;

INSERT INTO navigation_menus(code,name,location,sort_order) VALUES
 ('HEADER','القائمة الرئيسية','header',0),
 ('FOOTER','قائمة التذييل','footer',0)
ON CONFLICT(code) DO NOTHING;

INSERT INTO store_pages(code,slug,title,title_en,page_type,status,seo,created_by) VALUES
 ('HOME','/','الرئيسية','Home','home','draft','{"title":"MEDNOVA | التجارة الطبية الذكية","description":"متجر المستلزمات الطبية"}'::jsonb,NULL),
 ('CATALOG','/products','كل المنتجات','All Products','listing','draft','{"title":"كل المنتجات"}'::jsonb,NULL)
ON CONFLICT(code) DO NOTHING;

INSERT INTO page_blocks(page_id,block_type,code,title,config,data_source,sort_order)
SELECT p.id,'hero','HERO','مرحباً بكم في مدنوفا','{"image":null,"ctaLabel":"تصفح المنتجات","ctaLink":"/products"}'::jsonb,'{}'::jsonb,0
FROM store_pages p WHERE p.code='HOME'
AND NOT EXISTS (SELECT 1 FROM page_blocks b WHERE b.page_id=p.id AND b.code='HERO');

INSERT INTO page_blocks(page_id,block_type,code,title,config,data_source,sort_order)
SELECT p.id,'category_grid','CATEGORIES','تصنيفات المنتجات','{"columns":4}'::jsonb,'{"source":"categories"}'::jsonb,1
FROM store_pages p WHERE p.code='HOME'
AND NOT EXISTS (SELECT 1 FROM page_blocks b WHERE b.page_id=p.id AND b.code='CATEGORIES');

INSERT INTO page_blocks(page_id,block_type,code,title,config,data_source,sort_order)
SELECT p.id,'product_grid','FEATURED','منتجات مختارة','{"columns":4,"limit":8}'::jsonb,'{"source":"featured"}'::jsonb,2
FROM store_pages p WHERE p.code='HOME'
AND NOT EXISTS (SELECT 1 FROM page_blocks b WHERE b.page_id=p.id AND b.code='FEATURED');

-- Publish the seed home page once so the storefront contract has a snapshot.
INSERT INTO page_publications(page_id,version,snapshot)
SELECT p.id,1,jsonb_build_object('page',to_jsonb(p),'blocks',
  COALESCE((SELECT jsonb_agg(to_jsonb(b) ORDER BY b.sort_order) FROM page_blocks b WHERE b.page_id=p.id AND b.visible),'[]'::jsonb))
FROM store_pages p WHERE p.code='HOME' AND p.status='draft'
AND NOT EXISTS (SELECT 1 FROM page_publications pub WHERE pub.page_id=p.id);
UPDATE store_pages SET status='published', published_version=1 WHERE code='HOME' AND published_version IS NULL;

INSERT INTO navigation_items(menu_id,label,label_en,link_type,link_value,sort_order)
SELECT m.id,'الرئيسية','Home','page','HOME',0 FROM navigation_menus m WHERE m.code='HEADER'
AND NOT EXISTS (SELECT 1 FROM navigation_items i WHERE i.menu_id=m.id AND i.label='الرئيسية');
INSERT INTO navigation_items(menu_id,label,label_en,link_type,link_value,sort_order)
SELECT m.id,'كل المنتجات','Products','page','CATALOG',1 FROM navigation_menus m WHERE m.code='HEADER'
AND NOT EXISTS (SELECT 1 FROM navigation_items i WHERE i.menu_id=m.id AND i.label='كل المنتجات');

INSERT INTO product_collections(code,name,name_en,kind,rules,sort_order) VALUES
 ('FEATURED','منتجات مختارة','Featured Products','manual','{"featured":true}'::jsonb,0),
 ('NEW','وصل حديثاً','New Arrivals','smart','{"days":30,"order":"created_at"}'::jsonb,1)
ON CONFLICT(code) DO NOTHING;

INSERT INTO search_facets(profile_code,field_code,label,input_type,multiple,sort_order)
SELECT pp.code,f.code,f.label,'select', CASE WHEN f.input_type='multi_select' THEN true ELSE false END, f.sort_order
FROM profile_fields f JOIN product_profiles pp ON pp.id=f.profile_id
WHERE f.display=true AND f.source IN ('attribute','unit') AND f.code IN ('COLOR','MATERIAL','SIZE','SHAPE','BASE_UNIT')
AND NOT EXISTS (SELECT 1 FROM search_facets sf WHERE sf.profile_code=pp.code AND sf.field_code=f.code AND sf.channel_id IS NULL);

INSERT INTO role_permissions(role,module,action,allowed)
SELECT r.role,m.module,a.action, (r.role='admin')
FROM (VALUES ('admin'),('accountant'),('warehouse'),('sales'),('buyer')) AS r(role)
CROSS JOIN (VALUES ('catalog'),('channels'),('pages'),('menus'),('collections'),('media'),('settings'),('pricing'),('orders'),('inventory'),('users'),('reports'),('audit')) AS m(module)
CROSS JOIN (VALUES ('view'),('create'),('edit'),('delete'),('publish'),('export')) AS a(action)
ON CONFLICT(role,module,action) DO NOTHING;

COMMIT;

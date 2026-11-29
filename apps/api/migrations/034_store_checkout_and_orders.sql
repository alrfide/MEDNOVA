-- Phase 1 storefront commerce: delivery zones, guest/buyer orders, tracking,
-- coupons and saved addresses. Store orders are intentionally separate from
-- B2B sales_orders so guests can buy without an organisation; an admin can
-- convert a confirmed store order into a sales order to enter the existing
-- quote-to-delivery workflow.
BEGIN;

CREATE TABLE IF NOT EXISTS store_delivery_zones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  name_en text,
  fee numeric(14,2) NOT NULL DEFAULT 0 CHECK (fee >= 0),
  free_over numeric(14,2) CHECK (free_over IS NULL OR free_over >= 0),
  eta_min_days integer NOT NULL DEFAULT 1 CHECK (eta_min_days >= 0),
  eta_max_days integer NOT NULL DEFAULT 3 CHECK (eta_max_days >= eta_min_days),
  active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS store_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_no text NOT NULL UNIQUE,
  tracking_token text NOT NULL UNIQUE,
  channel_code text,
  buyer_user_id uuid REFERENCES app_users(id) ON DELETE SET NULL,
  organization_id uuid REFERENCES organizations(id) ON DELETE SET NULL,
  sales_order_id uuid REFERENCES sales_orders(id) ON DELETE SET NULL,
  customer_name text NOT NULL,
  customer_phone text NOT NULL,
  customer_email text,
  zone_code text NOT NULL,
  zone_name text NOT NULL,
  city text NOT NULL,
  address text NOT NULL,
  notes text,
  payment_method text NOT NULL CHECK (payment_method IN ('cash_on_delivery','bank_transfer')),
  payment_status text NOT NULL DEFAULT 'unpaid'
    CHECK (payment_status IN ('unpaid','awaiting_payment','paid','refunded')),
  status text NOT NULL DEFAULT 'placed'
    CHECK (status IN ('placed','confirmed','processing','shipped','delivered','cancelled')),
  subtotal numeric(14,2) NOT NULL CHECK (subtotal >= 0),
  delivery_fee numeric(14,2) NOT NULL DEFAULT 0 CHECK (delivery_fee >= 0),
  discount_total numeric(14,2) NOT NULL DEFAULT 0 CHECK (discount_total >= 0),
  total numeric(14,2) NOT NULL CHECK (total >= 0),
  coupon_code text,
  currency text NOT NULL DEFAULT 'YER',
  locale text NOT NULL DEFAULT 'ar',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS store_order_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES store_orders(id) ON DELETE CASCADE,
  product_id uuid REFERENCES products(id) ON DELETE SET NULL,
  sku text NOT NULL,
  name text NOT NULL,
  name_en text,
  image text,
  unit_price numeric(14,2) NOT NULL CHECK (unit_price >= 0),
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  line_total numeric(14,2) NOT NULL CHECK (line_total >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS store_order_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES store_orders(id) ON DELETE CASCADE,
  status text NOT NULL,
  note text,
  actor_id uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS store_coupons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  kind text NOT NULL CHECK (kind IN ('percent','fixed')),
  value numeric(14,2) NOT NULL CHECK (value > 0),
  min_subtotal numeric(14,2) NOT NULL DEFAULT 0 CHECK (min_subtotal >= 0),
  max_discount numeric(14,2) CHECK (max_discount IS NULL OR max_discount > 0),
  starts_at timestamptz,
  ends_at timestamptz,
  usage_limit integer CHECK (usage_limit IS NULL OR usage_limit > 0),
  used_count integer NOT NULL DEFAULT 0 CHECK (used_count >= 0),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS store_addresses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  label text,
  recipient_name text NOT NULL,
  phone text NOT NULL,
  zone_code text NOT NULL,
  city text NOT NULL,
  address text NOT NULL,
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_store_orders_time ON store_orders(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_store_orders_user ON store_orders(buyer_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_store_orders_status ON store_orders(status);
CREATE INDEX IF NOT EXISTS idx_store_orders_phone ON store_orders(customer_phone);
CREATE INDEX IF NOT EXISTS idx_store_order_lines_order ON store_order_lines(order_id);
CREATE INDEX IF NOT EXISTS idx_store_order_events_order ON store_order_events(order_id, created_at);
CREATE INDEX IF NOT EXISTS idx_store_addresses_user ON store_addresses(user_id, is_default DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_store_zones_active ON store_delivery_zones(active, sort_order);

-- One default address per user, enforced even under concurrent writes.
CREATE UNIQUE INDEX IF NOT EXISTS uq_store_addresses_default
  ON store_addresses(user_id) WHERE is_default = true;

INSERT INTO store_delivery_zones (code, name, name_en, fee, free_over, eta_min_days, eta_max_days, sort_order)
VALUES
  ('SANAA_CITY', 'أمانة العاصمة', 'Sana''a City', 1500, 100000, 0, 1, 10),
  ('SANAA', 'صنعاء', 'Sana''a', 2000, 120000, 1, 2, 20),
  ('ADEN', 'عدن', 'Aden', 2500, 120000, 1, 3, 30),
  ('TAIZ', 'تعز', 'Taiz', 3000, 150000, 2, 4, 40),
  ('HADRAMAUT', 'حضرموت', 'Hadramaut', 4500, 200000, 3, 6, 50),
  ('HODEIDAH', 'الحديدة', 'Al Hudaydah', 3500, 150000, 2, 4, 60),
  ('IBB', 'إب', 'Ibb', 3000, 150000, 2, 4, 70),
  ('HAJJAH', 'حجة', 'Hajjah', 4000, 180000, 3, 5, 80),
  ('DHAMAR', 'ذمار', 'Dhamar', 3000, 150000, 2, 4, 90),
  ('AMRAN', 'عمران', 'Amran', 3000, 150000, 2, 4, 100),
  ('SAADA', 'صعدة', 'Sa''dah', 4500, 200000, 3, 6, 110),
  ('AL_BAYDA', 'البيضاء', 'Al Bayda', 4000, 180000, 3, 5, 120),
  ('MARIB', 'مأرب', 'Marib', 4000, 180000, 3, 5, 130),
  ('AL_JAWF', 'الجوف', 'Al Jawf', 4500, 200000, 3, 6, 140),
  ('SHABWAH', 'شبوة', 'Shabwah', 4500, 200000, 3, 6, 150),
  ('ABYAN', 'أبين', 'Abyan', 4000, 180000, 3, 5, 160),
  ('LAHJ', 'لحج', 'Lahij', 3500, 150000, 2, 4, 170),
  ('AL_DHALE', 'الضالع', 'Ad Dali''', 3500, 150000, 2, 4, 180),
  ('RAYMAH', 'ريمة', 'Raymah', 3500, 150000, 2, 4, 190),
  ('MAHWIT', 'المحويت', 'Al Mahwit', 3500, 150000, 2, 4, 200),
  ('SOCOTRA', 'سقطرى', 'Socotra', 9000, 300000, 5, 10, 210)
ON CONFLICT (code) DO UPDATE SET
  name = EXCLUDED.name, name_en = EXCLUDED.name_en, fee = EXCLUDED.fee,
  free_over = EXCLUDED.free_over, eta_min_days = EXCLUDED.eta_min_days,
  eta_max_days = EXCLUDED.eta_max_days, sort_order = EXCLUDED.sort_order,
  active = true, updated_at = now();

INSERT INTO store_coupons (code, kind, value, min_subtotal, max_discount, usage_limit, active)
VALUES
  ('WELCOME10', 'percent', 10, 20000, 15000, 1000, true),
  ('SAVE5000', 'fixed', 5000, 75000, NULL, 500, true)
ON CONFLICT (code) DO NOTHING;

-- Checkout copy is editable from the control centre; empty bank values keep the
-- method usable and the confirmation page asks the customer to contact sales.
INSERT INTO admin_settings (key, value, group_name, label, value_type, description, public_visible)
VALUES
  ('cod_enabled', 'true'::jsonb, 'commerce', 'الدفع عند الاستلام', 'boolean', 'إظهار خيار الدفع عند الاستلام في صفحة إتمام الطلب', true),
  ('bank_transfer_enabled', 'true'::jsonb, 'commerce', 'التحويل البنكي', 'boolean', 'إظهار خيار التحويل البنكي في صفحة إتمام الطلب', true),
  ('bank_name', '""'::jsonb, 'commerce', 'اسم البنك', 'text', 'يظهر في تعليمات التحويل بعد إنشاء الطلب', true),
  ('bank_account_name', '""'::jsonb, 'commerce', 'اسم صاحب الحساب', 'text', 'يظهر في تعليمات التحويل بعد إنشاء الطلب', true),
  ('bank_account_number', '""'::jsonb, 'commerce', 'رقم الحساب', 'text', 'يظهر في تعليمات التحويل بعد إنشاء الطلب', true),
  ('bank_iban', '""'::jsonb, 'commerce', 'رقم الآيبان', 'text', 'يظهر في تعليمات التحويل بعد إنشاء الطلب', true),
  ('bank_note', '"أرسل صورة الإيصال مع رقم الطلب لتأكيد التحويل."'::jsonb, 'commerce', 'ملاحظة التحويل', 'text', 'تعليمات إضافية للعميل', true)
ON CONFLICT (key) DO NOTHING;

COMMIT;

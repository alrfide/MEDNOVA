BEGIN;

-- Local, curated medical product knowledge. It is deliberately explicit and
-- editable: no product attribute is invented by an unreviewed external model.
CREATE TABLE IF NOT EXISTS product_knowledge_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  canonical_name text NOT NULL,
  canonical_name_en text,
  aliases text[] NOT NULL DEFAULT '{}',
  profile_code text,
  product_type text,
  base_fields jsonb NOT NULL DEFAULT '{}'::jsonb,
  profile_values jsonb NOT NULL DEFAULT '{}'::jsonb,
  attributes jsonb NOT NULL DEFAULT '[]'::jsonb,
  confidence numeric(4,3) NOT NULL DEFAULT 0.900 CHECK (confidence BETWEEN 0 AND 1),
  source text NOT NULL DEFAULT 'local_curated',
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_product_knowledge_active ON product_knowledge_entries(active, profile_code);

-- Product-specific attributes beyond the profile dictionary. These are fully
-- editable and deletable; values stay as JSON so each medical category can add
-- its own facts without a schema change.
CREATE TABLE IF NOT EXISTS product_custom_attributes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  code text NOT NULL,
  label text NOT NULL,
  label_en text,
  value jsonb NOT NULL DEFAULT 'null'::jsonb,
  value_label text,
  unit text,
  source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','enrichment')),
  confidence numeric(4,3),
  active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES app_users(id),
  updated_by uuid REFERENCES app_users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(product_id, code)
);
CREATE INDEX IF NOT EXISTS idx_product_custom_attributes_product ON product_custom_attributes(product_id, active);

-- Every suggestion and its resolution is auditable.
CREATE TABLE IF NOT EXISTS product_enrichment_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid REFERENCES products(id) ON DELETE SET NULL,
  input_name text NOT NULL,
  profile_code text,
  matched_code text,
  suggestions jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'suggested' CHECK (status IN ('suggested','accepted','dismissed')),
  created_by uuid REFERENCES app_users(id),
  resolved_by uuid REFERENCES app_users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);
CREATE INDEX IF NOT EXISTS idx_product_enrichment_runs_product ON product_enrichment_runs(product_id, created_at DESC);

INSERT INTO product_knowledge_entries
  (code, canonical_name, canonical_name_en, aliases, profile_code, product_type, base_fields, profile_values, attributes, confidence)
VALUES
  ('NITRILE_GLOVES', 'قفازات نيتريل', 'Nitrile examination gloves',
   ARRAY['قفازات نيتريل','قفاز نيتريل','قفازات فحص نيتريل','nitrile gloves','nitrile examination gloves'],
   'PPE', 'consumable',
   $json${"requiresBatch":true,"requiresExpiry":true,"requiresStorageConditions":true,"description":"قفازات فحص طبية للاستخدام مرة واحدة"}$json$,
   $json${"TYPE":"نيتريل","MATERIAL":["نيتريل"],"SIZE":"متوسط M","USAGE":["لمرة واحدة","مستشفيات"],"POWDER":"بدون بودرة","PACK":"100 قطعة","BASE_UNIT":"علبة"}$json$,
   $json$[{"code":"LATEX_FREE","label":"خالٍ من اللاتكس","labelEn":"Latex free","value":true,"valueLabel":"نعم"},{"code":"STANDARD","label":"المعيار","labelEn":"Standard","value":"ASTM D6319","valueLabel":"ASTM D6319"},{"code":"SINGLE_USE","label":"استخدام واحد","labelEn":"Single use","value":true,"valueLabel":"نعم"}]$json$, 0.97),
  ('SURGICAL_MASK', 'كمامة جراحية ثلاثية الطبقات', 'Three-layer surgical mask',
   ARRAY['كمامة جراحية','كمامة ثلاثية الطبقات','كمامة طبية','surgical mask','face mask 3 ply'],
   'PPE', 'consumable',
   $json${"requiresBatch":true,"requiresExpiry":false,"description":"كمامة جراحية للاستخدام مرة واحدة"}$json$,
   $json${"TYPE":"جراحية","LAYERS":"ثلاث طبقات","USAGE":["لمرة واحدة","عيادات"],"PACK":"50 قطعة","BASE_UNIT":"علبة"}$json$,
   $json$[{"code":"SINGLE_USE","label":"استخدام واحد","labelEn":"Single use","value":true,"valueLabel":"نعم"},{"code":"NOSE_WIRE","label":"سلك الأنف","labelEn":"Nose wire","value":true,"valueLabel":"موجود"}]$json$, 0.96),
  ('SYRINGE', 'سرنجة طبية معقمة', 'Sterile disposable syringe',
   ARRAY['سرنجة','سرنجات','سرنجة طبية','حقنة بلاستيكية','syringe','disposable syringe'],
   'INJ', 'consumable',
   $json${"requiresBatch":true,"requiresExpiry":true,"requiresStorageConditions":true,"description":"سرنجة معقمة للاستخدام مرة واحدة"}$json$,
   $json${"TYPE":"معقم","SIZE":"5 مل","MATERIAL":["بلاستيك طبي"],"STERILITY":"معقم","VOLUME":"5 مل","PACK":"100 قطعة","BASE_UNIT":"علبة","STORAGE":"مكان جاف بعيداً عن الشمس"}$json$,
   $json$[{"code":"SINGLE_USE","label":"استخدام واحد","labelEn":"Single use","value":true,"valueLabel":"نعم"},{"code":"NEEDLE_INCLUDED","label":"إبرة مرفقة","labelEn":"Needle included","value":true,"valueLabel":"نعم"}]$json$, 0.95),
  ('IV_CANNULA', 'قسطرة وريدية', 'Intravenous cannula',
   ARRAY['قسطرة وريدية','كانولا وريدية','IV cannula','cannula'],
   'COR', 'consumable',
   $json${"requiresBatch":true,"requiresExpiry":true,"requiresSerial":false,"description":"قسطرة وريدية معقمة"}$json$,
   $json${"TYPE":"معقم","SIZE":"20G","MATERIAL":["بلاستيك طبي"],"SHAPE":"أنبوب","STERILITY":"معقم","VOLUME":"—","BASE_UNIT":"قطعة"}$json$,
   $json$[{"code":"SINGLE_USE","label":"استخدام واحد","labelEn":"Single use","value":true,"valueLabel":"نعم"},{"code":"GAUGE","label":"القياس","labelEn":"Gauge","value":"20G","valueLabel":"20G"}]$json$, 0.94),
  ('GAUZE', 'شاش طبي معقم', 'Sterile medical gauze',
   ARRAY['شاش طبي','شاش معقم','ضمادة شاش','gauze','sterile gauze'],
   'WND', 'consumable',
   $json${"requiresBatch":true,"requiresExpiry":true,"description":"شاش طبي معقم للجروح"}$json$,
   $json${"TYPE":"معقم","SIZE":"10×10 سم","MATERIAL":["قطن"],"STERILITY":"معقم","PACK":"100 قطعة","BASE_UNIT":"علبة","STORAGE":"مكان جاف"}$json$,
   $json$[{"code":"ABSORBENCY","label":"الامتصاصية","labelEn":"Absorbency","value":"عالية","valueLabel":"عالية"}]$json$, 0.95),
  ('PARACETAMOL', 'باراسيتامول 500 ملغ', 'Paracetamol 500 mg tablets',
   ARRAY['باراسيتامول','باراسيتامول 500','paracetamol','acetaminophen'],
   'MED', 'medicine',
   $json${"requiresBatch":true,"requiresExpiry":true,"description":"مسكن وخافض حرارة"}$json$,
   $json${"TYPE":"مسكن","STRENGTH":"500 ملغ","FORM":"أقراص","PACK":"20 قرص","BASE_UNIT":"علبة","STORAGE":"أقل من 30 درجة مئوية","REGISTRATION":"يُكمل من نشرة الدواء"}$json$,
   $json$[{"code":"RX","label":"وصفة طبية","labelEn":"Prescription","value":false,"valueLabel":"بدون وصفة"},{"code":"ACTIVE_INGREDIENT","label":"المادة الفعالة","labelEn":"Active ingredient","value":"Paracetamol","valueLabel":"Paracetamol"}]$json$, 0.93),
  ('DIGITAL_THERMOMETER', 'ميزان حرارة رقمي', 'Digital thermometer',
   ARRAY['ميزان حرارة رقمي','ترمومتر رقمي','digital thermometer','thermometer'],
   'DEV', 'device',
   $json${"requiresSerial":true,"requiresWarranty":true,"description":"ميزان حرارة رقمي للاستخدام الطبي"}$json$,
   $json${"TYPE":"رقمي","MODEL":"DT-01","VOLTAGE":"بطارية 1.5 فولت","WARRANTY":"12","BASE_UNIT":"قطعة"}$json$,
   $json$[{"code":"ACCURACY","label":"الدقة","labelEn":"Accuracy","value":"±0.1°C","valueLabel":"±0.1°C"},{"code":"CALIBRATION_INTERVAL","label":"فترة المعايرة","labelEn":"Calibration interval","value":"12 شهر","valueLabel":"12 شهر"},{"code":"UDI","label":"UDI","labelEn":"UDI","value":"","valueLabel":"غير متوفر"}]$json$, 0.92),
  ('BP_MONITOR', 'جهاز ضغط الدم الرقمي', 'Digital blood pressure monitor',
   ARRAY['جهاز ضغط الدم','ضغط الدم الرقمي','blood pressure monitor','bp monitor'],
   'DEV', 'device',
   $json${"requiresSerial":true,"requiresWarranty":true,"description":"جهاز قياس ضغط الدم"}$json$,
   $json${"TYPE":"رقمي","MODEL":"BP-100","VOLTAGE":"بطarias / محول 6 فولت","WARRANTY":"24","BASE_UNIT":"قطعة"}$json$,
   $json$[{"code":"CUFF_SIZE","label":"مقاس الكفة","labelEn":"Cuff size","value":"22–42 سم","valueLabel":"22–42 سم"},{"code":"CALIBRATION_INTERVAL","label":"فترة المعايرة","labelEn":"Calibration interval","value":"12 شهر","valueLabel":"12 شهر"}]$json$, 0.91),
  ('RAPID_TEST_KIT', 'عدة اختبار سريع', 'Rapid diagnostic test kit',
   ARRAY['اختبار سريع','عدة اختبار','rapid test','test kit','rapid antigen'],
   'LAB', 'consumable',
   $json${"requiresBatch":true,"requiresExpiry":true,"requiresStorageConditions":true,"description":"عدة اختبار تشخيصي سريع"}$json$,
   $json${"TYPE":"اختبار سريع","PACK":"25 اختبار","STORAGE":"2–30 درجة مئوية","BASE_UNIT":"علبة"}$json$,
   $json$[{"code":"SAMPLE_TYPE","label":"نوع العينة","labelEn":"Sample type","value":"مسحة أنف","valueLabel":"مسحة أنف"},{"code":"IVD_CLASS","label":"تصنيف IVD","labelEn":"IVD class","value":"IIa","valueLabel":"IIa"},{"code":"RESULT_TIME","label":"وقت النتيجة","labelEn":"Result time","value":"15 دقيقة","valueLabel":"15 دقيقة"}]$json$, 0.90),
  ('INFUSION_SET', 'طقم تسريب وريدي', 'IV infusion set',
   ARRAY['طقم تسريب','خط تسريب','infusion set','iv set'],
   'COR', 'consumable',
   $json${"requiresBatch":true,"requiresExpiry":true,"description":"طقم تسريب معقم للاستخدام مرة واحدة"}$json$,
   $json${"TYPE":"معقم","MATERIAL":["بلاستيك طبي"],"SHAPE":"أنبوب","STERILITY":"معقم","BASE_UNIT":"قطعة"}$json$,
   $json$[{"code":"SINGLE_USE","label":"استخدام واحد","labelEn":"Single use","value":true,"valueLabel":"نعم"},{"code":"DROP_FACTOR","label":"معامل القطرات","labelEn":"Drop factor","value":"20 droplets/ml","valueLabel":"20 droplets/ml"}]$json$, 0.93),
  ('SURGICAL_GLOVES', 'قفازات جراحية معقمة', 'Sterile surgical gloves',
   ARRAY['قفازات جراحية','قفاز جراحي معقم','surgical gloves','sterile gloves'],
   'SUR', 'consumable',
   $json${"requiresBatch":true,"requiresExpiry":true,"description":"قفازات جراحية معقمة"}$json$,
   $json${"TYPE":"جراحية","MATERIAL":["لاتكس"],"SIZE":"متوسط M","STERILITY":"معقم","PACK":"50 زوج","BASE_UNIT":"علبة"}$json$,
   $json$[{"code":"SINGLE_USE","label":"استخدام واحد","labelEn":"Single use","value":true,"valueLabel":"نعم"},{"code":"POWDER_FREE","label":"بدون بودرة","labelEn":"Powder free","value":true,"valueLabel":"نعم"}]$json$, 0.96),
  ('SUTURE', 'خيوط جراحية', 'Surgical suture',
   ARRAY['خيوط جراحية','خيط جراحي','suture','surgical suture'],
   'SUR', 'consumable',
   $json${"requiresBatch":true,"requiresExpiry":true,"requiresStorageConditions":true,"description":"خيط جراحي معقم"}$json$,
   $json${"TYPE":"جراحية","SIZE":"3-0","MATERIAL":["بوليستر"],"STERILITY":"معقم","PACK":"12 قطعة","BASE_UNIT":"علبة"}$json$,
   $json$[{"code":"ABSORBABLE","label":"قابل للامتصاص","labelEn":"Absorbable","value":false,"valueLabel":"لا"},{"code":"NEEDLE","label":"الإبرة","labelEn":"Needle","value":"مقوسة 19 مم","valueLabel":"مقوسة 19 مم"}]$json$, 0.90),
  ('OXYGEN_MASK', 'قناع أكسجين', 'Oxygen mask',
   ARRAY['قناع أكسجين','قناع تنفس أكسجين','oxygen mask','oxygen delivery mask'],
   'RES', 'consumable',
   $json${"requiresBatch":true,"requiresExpiry":true,"description":"قناع توصيل أكسجين"}$json$,
   $json${"TYPE":"معقم","SIZE":"كبير L","MATERIAL":["بلاستيك طبي"],"BASE_UNIT":"قطعة"}$json$,
   $json$[{"code":"SINGLE_USE","label":"استخدام واحد","labelEn":"Single use","value":true,"valueLabel":"نعم"},{"code":"FLOW_RATE","label":"معدل التدفق","labelEn":"Flow rate","value":"5–10 لتر/دقيقة","valueLabel":"5–10 لتر/دقيقة"}]$json$, 0.89)
ON CONFLICT (code) DO NOTHING;

COMMIT;

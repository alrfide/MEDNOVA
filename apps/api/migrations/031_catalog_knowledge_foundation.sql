BEGIN;

-- ---------------------------------------------------------------------------
-- Catalog knowledge foundation (tranche J, phase 1)
--
-- Additive only. Existing products, profile values, categories and knowledge
-- entries are preserved. New rows are explicitly marked as legacy/unverified
-- until an operator reviews them. No safety or published-only rule changes.
-- ---------------------------------------------------------------------------

-- Bilingual term dictionary with normalization, OCR-error variants and
-- forbidden cross-family conflations. The original term is always preserved.
CREATE TABLE IF NOT EXISTS term_dictionary (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  term text NOT NULL,
  normalized_term text NOT NULL,
  language text NOT NULL DEFAULT 'ar' CHECK (language IN ('ar', 'en', 'mixed')),
  term_type text NOT NULL DEFAULT 'synonym'
    CHECK (term_type IN ('canonical', 'synonym', 'abbreviation', 'ocr_error', 'forbidden')),
  family text,
  confidence numeric(4,3) NOT NULL DEFAULT 0.900 CHECK (confidence BETWEEN 0 AND 1),
  source text NOT NULL DEFAULT 'blueprint_seed',
  is_forbidden boolean NOT NULL DEFAULT false,
  notes text,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (term, language, term_type)
);
CREATE INDEX IF NOT EXISTS idx_term_dictionary_normalized
  ON term_dictionary(normalized_term, language) WHERE active = true;
CREATE INDEX IF NOT EXISTS idx_term_dictionary_family
  ON term_dictionary(family) WHERE active = true;

-- Field-level provenance. Every published sensitive value must be traceable to
-- a document, page/region and extraction/review event.
CREATE TABLE IF NOT EXISTS attribute_evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  field_code text NOT NULL,
  source_type text NOT NULL DEFAULT 'manual'
    CHECK (source_type IN ('manufacturer_label', 'ifu', 'sds', 'certificate',
      'registration', 'manufacturer_site', 'catalog', 'import', 'manual', 'other')),
  source_ref text,
  source_url text,
  source_file text,
  source_page text,
  source_region text,
  raw_value text,
  normalized_value text,
  unit_original text,
  unit_normalized text,
  confidence numeric(4,3) CHECK (confidence IS NULL OR confidence BETWEEN 0 AND 1),
  verification_status text NOT NULL DEFAULT 'suggested'
    CHECK (verification_status IN ('confirmed', 'reviewed', 'suggested', 'conflicting', 'not_applicable', 'unknown')),
  extracted_at timestamptz NOT NULL DEFAULT now(),
  verified_by uuid REFERENCES app_users(id),
  verified_at timestamptz,
  notes text,
  created_by uuid REFERENCES app_users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_attribute_evidence_product_field
  ON attribute_evidence(product_id, field_code, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_attribute_evidence_status
  ON attribute_evidence(verification_status, created_at DESC);

-- Conflicting values are never silently merged. A reviewer resolves the row
-- explicitly and the old value remains in the audit trail.
CREATE TABLE IF NOT EXISTS attribute_conflicts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  field_code text NOT NULL,
  current_value jsonb,
  incoming_value jsonb,
  current_source text,
  incoming_source text,
  status text NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'resolved_current', 'resolved_incoming', 'dismissed')),
  resolution_note text,
  resolved_by uuid REFERENCES app_users(id),
  resolved_at timestamptz,
  created_by uuid REFERENCES app_users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_attribute_conflicts_open
  ON attribute_conflicts(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_attribute_conflicts_product
  ON attribute_conflicts(product_id, field_code);

-- Human review queue for suggestions, conflicts, missing evidence and drafts.
CREATE TABLE IF NOT EXISTS review_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type text NOT NULL DEFAULT 'product',
  entity_id uuid NOT NULL,
  field_code text,
  reason text NOT NULL,
  severity text NOT NULL DEFAULT 'normal'
    CHECK (severity IN ('low', 'normal', 'high', 'critical')),
  status text NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'in_progress', 'resolved', 'dismissed')),
  assigned_role text,
  assigned_to uuid REFERENCES app_users(id),
  due_at timestamptz,
  resolution_note text,
  resolved_by uuid REFERENCES app_users(id),
  resolved_at timestamptz,
  created_by uuid REFERENCES app_users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_review_tasks_status
  ON review_tasks(status, severity, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_review_tasks_entity
  ON review_tasks(entity_type, entity_id, status);

-- Provenance columns on the existing profile values. Existing rows become
-- 'legacy' + 'unknown' and are never deleted or overwritten by this migration.
ALTER TABLE product_profile_values ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'legacy';
ALTER TABLE product_profile_values ADD COLUMN IF NOT EXISTS confidence numeric(4,3);
ALTER TABLE product_profile_values ADD COLUMN IF NOT EXISTS verification_status text NOT NULL DEFAULT 'unknown';
ALTER TABLE product_profile_values ADD COLUMN IF NOT EXISTS raw_value text;
ALTER TABLE product_profile_values ADD COLUMN IF NOT EXISTS normalized_value text;
ALTER TABLE product_profile_values ADD COLUMN IF NOT EXISTS evidence_id uuid REFERENCES attribute_evidence(id) ON DELETE SET NULL;
ALTER TABLE product_profile_values ADD COLUMN IF NOT EXISTS verified_by uuid REFERENCES app_users(id);
ALTER TABLE product_profile_values ADD COLUMN IF NOT EXISTS verified_at timestamptz;
ALTER TABLE product_profile_values ADD COLUMN IF NOT EXISTS updated_by uuid REFERENCES app_users(id);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'product_profile_values_verification_status_check') THEN
    ALTER TABLE product_profile_values ADD CONSTRAINT product_profile_values_verification_status_check
      CHECK (verification_status IN ('confirmed', 'reviewed', 'suggested', 'conflicting', 'not_applicable', 'unknown'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'product_profile_values_confidence_check') THEN
    ALTER TABLE product_profile_values ADD CONSTRAINT product_profile_values_confidence_check
      CHECK (confidence IS NULL OR confidence BETWEEN 0 AND 1);
  END IF;
END $$;

-- Taxonomy metadata. Existing categories keep their names and parents; new
-- child nodes are added by the taxonomy seed without renaming or deleting.
ALTER TABLE categories ADD COLUMN IF NOT EXISTS synonyms text[] NOT NULL DEFAULT '{}';
ALTER TABLE categories ADD COLUMN IF NOT EXISTS regulated_flag boolean NOT NULL DEFAULT false;
ALTER TABLE categories ADD COLUMN IF NOT EXISTS attribute_template_id uuid REFERENCES product_profiles(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_categories_parent ON categories(parent_id);

-- Seed the bilingual dictionary from the blueprint's section 3. Normalization
-- removes Arabic diacritics, unifies alef/ta-marbuta/alef-maqsura and lowercases
-- Latin text; the raw term is stored untouched.
INSERT INTO term_dictionary (term, normalized_term, language, term_type, family, confidence, source, is_forbidden, notes) VALUES
  ('محقنة', 'محقنه', 'ar', 'synonym', 'syringe', 0.990, 'blueprint_seed', false, 'لا تخلط مع needle'),
  ('سرنجة', 'سرنجه', 'ar', 'synonym', 'syringe', 0.990, 'blueprint_seed', false, 'شائع في اليمن'),
  ('حقنة', 'حقنه', 'ar', 'synonym', 'syringe', 0.950, 'blueprint_seed', false, 'قد تعني جرعة أيضاً'),
  ('luer lock', 'luer lock', 'en', 'canonical', 'luer_lock', 0.990, 'blueprint_seed', false, 'Luer-lock'),
  ('لور لوك', 'لور لوك', 'ar', 'synonym', 'luer_lock', 0.980, 'blueprint_seed', false, 'توحيد الهمزات والشرطة'),
  ('لوير لوك', 'لوير لوك', 'ar', 'synonym', 'luer_lock', 0.950, 'blueprint_seed', false, 'خطأ شائع'),
  ('لورلوك', 'لورلوك', 'ar', 'synonym', 'luer_lock', 0.950, 'blueprint_seed', false, 'بدون مسافة'),
  ('luer slip', 'luer slip', 'en', 'canonical', 'luer_slip', 0.990, 'blueprint_seed', false, 'Luer-slip'),
  ('لور سليب', 'لور سليب', 'ar', 'synonym', 'luer_slip', 0.980, 'blueprint_seed', false, NULL),
  ('catheter', 'catheter', 'en', 'canonical', 'catheter', 0.990, 'blueprint_seed', false, NULL),
  ('قثطار', 'قثطار', 'ar', 'synonym', 'catheter', 0.980, 'blueprint_seed', false, NULL),
  ('قسطرة', 'قسطره', 'ar', 'synonym', 'catheter', 0.980, 'blueprint_seed', false, NULL),
  ('كاثتر', 'كاثتر', 'ar', 'synonym', 'catheter', 0.950, 'blueprint_seed', false, 'خطأ شائع'),
  ('قثطرة', 'قثطره', 'ar', 'ocr_error', 'catheter', 0.900, 'blueprint_seed', false, NULL),
  ('كاتيتر', 'كاتيتر', 'ar', 'ocr_error', 'catheter', 0.900, 'blueprint_seed', false, NULL),
  ('كانيولا', 'كانيولا', 'ar', 'synonym', 'peripheral_iv_catheter', 0.980, 'blueprint_seed', false, NULL),
  ('قثطار وريدي', 'قثطار وريدي', 'ar', 'synonym', 'peripheral_iv_catheter', 0.980, 'blueprint_seed', false, NULL),
  ('glucometer', 'glucometer', 'en', 'canonical', 'glucose_meter', 0.990, 'blueprint_seed', false, 'blood glucose meter'),
  ('قياس سكر', 'قياس سكر', 'ar', 'synonym', 'glucose_meter', 0.980, 'blueprint_seed', false, NULL),
  ('غلوكوميتر', 'غلوكوميتر', 'ar', 'synonym', 'glucose_meter', 0.970, 'blueprint_seed', false, NULL),
  ('جهاز السكر', 'جهاز السكر', 'ar', 'synonym', 'glucose_meter', 0.950, 'blueprint_seed', false, NULL),
  ('bp monitor', 'bp monitor', 'en', 'canonical', 'bp_monitor', 0.990, 'blueprint_seed', false, 'sphygmomanometer'),
  ('جهاز ضغط', 'جهاز ضغط', 'ar', 'synonym', 'bp_monitor', 0.980, 'blueprint_seed', false, NULL),
  ('مقياس ضغط', 'مقياس ضغط', 'ar', 'synonym', 'bp_monitor', 0.980, 'blueprint_seed', false, NULL),
  ('pulse oximeter', 'pulse oximeter', 'en', 'canonical', 'pulse_oximeter', 0.990, 'blueprint_seed', false, NULL),
  ('مقياس أكسجين', 'مقياس اكسجين', 'ar', 'synonym', 'pulse_oximeter', 0.980, 'blueprint_seed', false, NULL),
  ('أوكسيميتر', 'اوكسيميتر', 'ar', 'synonym', 'pulse_oximeter', 0.970, 'blueprint_seed', false, NULL),
  ('wound dressing', 'wound dressing', 'en', 'canonical', 'wound_dressing', 0.990, 'blueprint_seed', false, NULL),
  ('ضماد', 'ضماد', 'ar', 'synonym', 'wound_dressing', 0.950, 'blueprint_seed', false, 'التفريق حسب السياق'),
  ('شاش', 'شاش', 'ar', 'synonym', 'gauze', 0.970, 'blueprint_seed', false, 'ليس كل ضماد شاشاً'),
  ('غيار', 'غيار', 'ar', 'synonym', 'wound_dressing', 0.900, 'blueprint_seed', false, NULL),
  ('foam dressing', 'foam dressing', 'en', 'canonical', 'foam_dressing', 0.990, 'blueprint_seed', false, NULL),
  ('فوم', 'فوم', 'ar', 'synonym', 'foam_dressing', 0.930, 'blueprint_seed', false, NULL),
  ('إسفنج', 'اسفنج', 'ar', 'synonym', 'foam_dressing', 0.900, 'blueprint_seed', false, NULL),
  ('هيدروجيل', 'هيدروجيل', 'ar', 'synonym', 'hydrogel', 0.950, 'blueprint_seed', false, NULL),
  ('هيدروكولويد', 'هيدروكولويد', 'ar', 'synonym', 'hydrocolloid', 0.950, 'blueprint_seed', false, NULL),
  ('ألجينات', 'الجينات', 'ar', 'synonym', 'alginate', 0.950, 'blueprint_seed', false, NULL),
  ('nitrile gloves', 'nitrile gloves', 'en', 'canonical', 'nitrile_glove', 0.990, 'blueprint_seed', false, NULL),
  ('قفاز نيتريل', 'قفاز نيتريل', 'ar', 'synonym', 'nitrile_glove', 0.980, 'blueprint_seed', false, NULL),
  ('نيترايل', 'نيترايل', 'ar', 'synonym', 'nitrile_glove', 0.950, 'blueprint_seed', false, 'تطبيع الياء/الألف'),
  ('mask', 'mask', 'en', 'canonical', 'mask', 0.950, 'blueprint_seed', false, 'لا تساوي surgical mask وrespirator'),
  ('كمامة', 'كمامه', 'ar', 'synonym', 'mask', 0.950, 'blueprint_seed', false, NULL),
  ('قناع', 'قناع', 'ar', 'synonym', 'mask', 0.900, 'blueprint_seed', false, NULL),
  ('ماسك', 'ماسك', 'ar', 'synonym', 'mask', 0.900, 'blueprint_seed', false, NULL),
  ('respirator', 'respirator', 'en', 'canonical', 'respirator', 0.990, 'blueprint_seed', false, NULL),
  ('جهاز تنفس', 'جهاز تنفس', 'ar', 'synonym', 'respirator', 0.900, 'blueprint_seed', false, 'قد يعني ventilator'),
  ('رسبراتور', 'رسبراتور', 'ar', 'synonym', 'respirator', 0.950, 'blueprint_seed', false, NULL),
  ('disinfectant', 'disinfectant', 'en', 'canonical', 'disinfectant', 0.990, 'blueprint_seed', false, NULL),
  ('مطهر', 'مطهر', 'ar', 'synonym', 'disinfectant', 0.970, 'blueprint_seed', false, NULL),
  ('sterilant', 'sterilant', 'en', 'canonical', 'sterilant', 0.990, 'blueprint_seed', false, NULL),
  ('sterilization', 'sterilization', 'en', 'canonical', 'sterilization', 0.990, 'blueprint_seed', false, NULL),
  ('تعقيم', 'تعقيم', 'ar', 'synonym', 'sterilization', 0.950, 'blueprint_seed', false, NULL),
  ('معقم', 'معقم', 'ar', 'forbidden', 'disinfectant', 0.990, 'blueprint_seed', true, 'ليس مرادفاً تنظيمياً للمطهر'),
  ('steam sterilizer', 'steam sterilizer', 'en', 'canonical', 'steam_sterilizer', 0.990, 'blueprint_seed', false, 'autoclave'),
  ('أوتوكلاف', 'اوتوكلاف', 'ar', 'synonym', 'steam_sterilizer', 0.980, 'blueprint_seed', false, NULL),
  ('تعقيم بالبخار', 'تعقيم بالبخار', 'ar', 'synonym', 'steam_sterilizer', 0.980, 'blueprint_seed', false, NULL),
  ('endoscope', 'endoscope', 'en', 'canonical', 'endoscope', 0.990, 'blueprint_seed', false, NULL),
  ('منظار', 'منظار', 'ar', 'synonym', 'endoscope', 0.950, 'blueprint_seed', false, NULL),
  ('إندوسكوب', 'اندوسكوب', 'ar', 'synonym', 'endoscope', 0.950, 'blueprint_seed', false, NULL),
  ('mobility walker', 'mobility walker', 'en', 'canonical', 'mobility_walker', 0.990, 'blueprint_seed', false, NULL),
  ('مشاية', 'مشايه', 'ar', 'synonym', 'mobility_walker', 0.970, 'blueprint_seed', false, NULL),
  ('ووكر', 'ووكر', 'ar', 'synonym', 'mobility_walker', 0.950, 'blueprint_seed', false, NULL),
  ('روليتور', 'روليتور', 'ar', 'synonym', 'mobility_walker', 0.950, 'blueprint_seed', false, NULL),
  ('wheelchair', 'wheelchair', 'en', 'canonical', 'wheelchair', 0.990, 'blueprint_seed', false, NULL),
  ('كرسي متحرك', 'كرسي متحرك', 'ar', 'synonym', 'wheelchair', 0.980, 'blueprint_seed', false, NULL),
  ('كرسي نقل', 'كرسي نقل', 'ar', 'synonym', 'transport_chair', 0.950, 'blueprint_seed', false, NULL),
  ('patient lift', 'patient lift', 'en', 'canonical', 'patient_lift', 0.990, 'blueprint_seed', false, NULL),
  ('رافعة مريض', 'رافعه مريض', 'ar', 'synonym', 'patient_lift', 0.970, 'blueprint_seed', false, NULL),
  ('ليفت', 'ليفت', 'ar', 'synonym', 'patient_lift', 0.900, 'blueprint_seed', false, NULL),
  ('oxygen concentrator', 'oxygen concentrator', 'en', 'canonical', 'oxygen_concentrator', 0.990, 'blueprint_seed', false, NULL),
  ('مكثف أكسجين', 'مكثف اكسجين', 'ar', 'synonym', 'oxygen_concentrator', 0.980, 'blueprint_seed', false, NULL),
  ('nebulizer', 'nebulizer', 'en', 'canonical', 'nebulizer', 0.990, 'blueprint_seed', false, NULL),
  ('نيبولايزر', 'نيبولايزر', 'ar', 'synonym', 'nebulizer', 0.970, 'blueprint_seed', false, NULL),
  ('جهاز رذاذ', 'جهاز رذاذ', 'ar', 'synonym', 'nebulizer', 0.950, 'blueprint_seed', false, NULL),
  ('ecg monitor', 'ecg monitor', 'en', 'canonical', 'ecg_monitor', 0.990, 'blueprint_seed', false, 'EKG'),
  ('جهاز تخطيط قلب', 'جهاز تخطيط قلب', 'ar', 'synonym', 'ecg_monitor', 0.970, 'blueprint_seed', false, NULL),
  ('size', 'size', 'en', 'canonical', 'size', 0.990, 'blueprint_seed', false, 'احفظ الرقم والوحدة منفصلين'),
  ('مقاس', 'مقاس', 'ar', 'synonym', 'size', 0.950, 'blueprint_seed', false, NULL),
  ('قياس', 'قياس', 'ar', 'synonym', 'size', 0.900, 'blueprint_seed', false, NULL),
  ('حجم', 'حجم', 'ar', 'synonym', 'size', 0.900, 'blueprint_seed', false, NULL),
  ('sterile', 'sterile', 'en', 'canonical', 'sterile_status', 0.990, 'blueprint_seed', false, 'لا يُستنتج دون دليل'),
  ('غير معقم', 'غير معقم', 'ar', 'synonym', 'sterile_status', 0.970, 'blueprint_seed', false, NULL),
  ('single-use', 'single use', 'en', 'canonical', 'single_use', 0.990, 'blueprint_seed', false, NULL),
  ('أحادي الاستخدام', 'احادي الاستخدام', 'ar', 'synonym', 'single_use', 0.970, 'blueprint_seed', false, NULL),
  ('lot', 'lot', 'en', 'canonical', 'lot', 0.990, 'blueprint_seed', false, 'بيانات تشغيلية'),
  ('تشغيلة', 'تشغيله', 'ar', 'synonym', 'lot', 0.970, 'blueprint_seed', false, NULL),
  ('دفعة', 'دفعه', 'ar', 'synonym', 'lot', 0.950, 'blueprint_seed', false, NULL),
  ('serial number', 'serial number', 'en', 'canonical', 'serial', 0.990, 'blueprint_seed', false, NULL),
  ('رقم تسلسلي', 'رقم تسلسلي', 'ar', 'synonym', 'serial', 0.970, 'blueprint_seed', false, NULL),
  ('سيريال', 'سيريال', 'ar', 'synonym', 'serial', 0.950, 'blueprint_seed', false, NULL),
  ('syrnge', 'syrnge', 'en', 'ocr_error', 'syringe', 0.880, 'blueprint_seed', false, 'OCR'),
  ('syring', 'syring', 'en', 'ocr_error', 'syringe', 0.880, 'blueprint_seed', false, 'OCR'),
  ('catheterr', 'catheterr', 'en', 'ocr_error', 'catheter', 0.880, 'blueprint_seed', false, 'OCR'),
  ('sterlie', 'sterlie', 'en', 'ocr_error', 'sterile_status', 0.880, 'blueprint_seed', false, 'OCR'),
  ('nitrle', 'nitrle', 'en', 'ocr_error', 'nitrile_glove', 0.880, 'blueprint_seed', false, 'OCR'),
  ('glucomter', 'glucomter', 'en', 'ocr_error', 'glucose_meter', 0.880, 'blueprint_seed', false, 'OCR'),
  ('BP', 'bp', 'en', 'abbreviation', 'bp_monitor', 0.950, 'blueprint_seed', false, 'blood pressure'),
  ('ECG', 'ecg', 'en', 'abbreviation', 'ecg_monitor', 0.950, 'blueprint_seed', false, NULL),
  ('EKG', 'ekg', 'en', 'abbreviation', 'ecg_monitor', 0.950, 'blueprint_seed', false, NULL),
  ('IV', 'iv', 'en', 'abbreviation', 'peripheral_iv_catheter', 0.900, 'blueprint_seed', false, 'intravenous'),
  ('PPE', 'ppe', 'en', 'abbreviation', 'ppe', 0.950, 'blueprint_seed', false, NULL),
  ('NPWT', 'npwt', 'en', 'abbreviation', 'npwt', 0.950, 'blueprint_seed', false, NULL),
  ('UDI', 'udi', 'en', 'abbreviation', 'udi', 0.950, 'blueprint_seed', false, NULL),
  ('GTIN', 'gtin', 'en', 'abbreviation', 'gtin', 0.950, 'blueprint_seed', false, NULL),
  ('MPN', 'mpn', 'en', 'abbreviation', 'mpn', 0.950, 'blueprint_seed', false, NULL)
ON CONFLICT (term, language, term_type) DO NOTHING;

COMMIT;

// Seed Phase 1 directories and enrich the existing medical catalog.
// Run from repository root with DATABASE_URL set. Safe to re-run.
import pg from 'pg';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL || 'postgres://mednova:bianalbe@localhost:5432/mednova' });
const client = await pool.connect();

const units = [
  ['PIECE', 'قطعة', 'piece', 'quantity', 1, 0],
  ['UNIT', 'وحدة', 'unit', 'quantity', 1, 0],
  ['PAIR', 'زوج', 'pair', 'quantity', 2, 0],
  ['KIT', 'طقم', 'kit', 'quantity', 1, 0],
  ['SET', 'مجموعة', 'set', 'quantity', 1, 0],
  ['BOX', 'علبة', 'box', 'package', 1, 0],
  ['CARTON', 'كرتون', 'carton', 'package', 1, 0],
  ['PACK', 'باكيت', 'pack', 'package', 1, 0],
  ['BAG', 'كيس', 'bag', 'package', 1, 0],
  ['BOTTLE', 'زجاجة', 'bottle', 'package', 1, 0],
  ['AMPOULE', 'أمبولة', 'ampoule', 'package', 1, 0],
  ['VIAL', 'فيال', 'vial', 'package', 1, 0],
  ['STRIP', 'شريط', 'strip', 'package', 1, 0],
  ['ROLL', 'لفة', 'roll', 'package', 1, 0],
  ['MG', 'مليغرام', 'milligram', 'weight', 0.001, 3],
  ['G', 'غرام', 'gram', 'weight', 1, 3],
  ['KG', 'كيلوغرام', 'kilogram', 'weight', 1000, 3],
  ['ML', 'مليلتر', 'milliliter', 'volume', 1, 2],
  ['L', 'لتر', 'liter', 'volume', 1000, 2],
  ['MM', 'مليمتر', 'millimeter', 'length', 0.1, 2],
  ['CM', 'سنتيمتر', 'centimeter', 'length', 1, 2],
  ['M', 'متر', 'meter', 'length', 100, 2],
  ['CM2', 'سنتيمتر مربع', 'square centimeter', 'area', 1, 2],
  ['M2', 'متر مربع', 'square meter', 'area', 10000, 2],
];

const countries = [
  ['YE', 'اليمن', 'Yemen'], ['SA', 'السعودية', 'Saudi Arabia'], ['AE', 'الإمارات', 'UAE'],
  ['EG', 'مصر', 'Egypt'], ['JO', 'الأردن', 'Jordan'], ['TR', 'تركيا', 'Turkey'],
  ['CN', 'الصين', 'China'], ['IN', 'الهند', 'India'], ['DE', 'ألمانيا', 'Germany'],
  ['US', 'الولايات المتحدة', 'United States'], ['GB', 'بريطانيا', 'United Kingdom'],
  ['FR', 'فرنسا', 'France'], ['IT', 'إيطاليا', 'Italy'], ['KR', 'كوريا الجنوبية', 'South Korea'],
  ['JP', 'اليابان', 'Japan'], ['MY', 'ماليزيا', 'Malaysia'], ['PK', 'باكستان', 'Pakistan'],
  ['BD', 'بنغلاديش', 'Bangladesh'], ['BR', 'البرازيل', 'Brazil'],
];

const attributes = {
  SIZE: ['صغير S', 'متوسط M', 'كبير L', 'كبير جداً XL', 'XXL', '36', '37', '38', '39', '40', '41', '42', '43', '44', '45', '5×5 سم', '10×10 سم', '20×20 سم'],
  COLOR: ['أبيض', 'أزرق', 'أسود', 'أخضر', 'أصفر', 'أحمر', 'شفاف', 'رمادي', 'بيج', 'لون متعدد'],
  TYPE: ['جراحية', 'N95', 'FFP2', 'قماشية', 'لاتكس', 'نيتريل', 'فينيل', 'معصم', 'ذراع', 'يدوي', 'رقمي', 'معقم', 'غير معقم', 'لاصق', 'ضاغط', 'قابل للطي', 'كهربائي'],
  MATERIAL: ['لاتكس', 'نيتريل', 'فينيل', 'قطن', 'بوليستر', 'سيليكون', 'بلاستيك طبي', 'ستانلس ستيل', 'زجاج', 'ألومنيوم'],
  USAGE: ['منزلي', 'عيادات', 'مستشفيات', 'مختبرات', 'جراحي', 'مهني', 'لمرة واحدة', 'قابل لإعادة الاستخدام'],
  STERILITY: ['معقم', 'غير معقم'],
  POWDER: ['بودرة', 'بدون بودرة'],
  LAYERS: ['طبقة واحدة', 'ثلاث طبقات'],
  SHAPE: ['دائري', 'مربع', 'مستطيل', 'أسطواني', 'كروي', 'مسطّح', 'أنبوب', 'مخروطي', 'على شكل حرف', 'غير محدد'],
};

// Human-readable attribute names (the map above holds the allowed values).
const attributeLabels = {
  SIZE: ['المقاس', 'Size'], COLOR: ['اللون', 'Color'], TYPE: ['النوع', 'Type'],
  MATERIAL: ['مادة التصنيع', 'Material'], USAGE: ['الاستخدام', 'Usage'],
  STERILITY: ['التعقيم', 'Sterility'], POWDER: ['بودرة', 'Powder'],
  LAYERS: ['الطبقات', 'Layers'], SHAPE: ['الشكل', 'Shape'],
};

const categoryCodes = {
  'الأدوية والمستحضرات الصيدلية': 'MED', 'الحقن والسوائل الوريدية': 'INJ',
  'العناية بالجروح والضمادات': 'WND', 'مستلزمات الجراحة': 'SUR',
  'مستلزمات التمريض والعناية اليومية': 'NUR', 'القسطرة والأنابيب الطبية': 'COR',
  'الجهاز التنفسي والأكسجين': 'RES', 'مستلزمات المختبر والاختبارات': 'LAB',
  'التصوير الطبي': 'IMG', 'مستلزمات الأسنان': 'DEN', 'طب العيون': 'OPT',
  'النساء والتوليد': 'OBG', 'طب الأطفال': 'PED', 'التغذية والأنابيب المعوية': 'NUT',
  'التعقيم والتطهير': 'STE', 'معدات الوقاية الشخصية': 'PPE', 'الإسعاف والطوارئ': 'EME',
  'الدم وبنوك الدم': 'BLD', 'الأجهزة الطبية': 'DEV', 'العظام والدعامات': 'ORT',
  'الأمراض الجلدية': 'DER', 'لوازم العيادات والمكاتب الطبية': 'CLI',
};

const alertRules = [
  ['LOW_STOCK', 'انخفاض المخزون', 'low_stock', 10, ['admin', 'warehouse']],
  ['OUT_OF_STOCK', 'نفاد المخزون', 'out_of_stock', 0, ['admin', 'warehouse', 'sales']],
  ['EXPIRY_30', 'قرب انتهاء الصلاحية 30 يوماً', 'expiry', 30, ['admin', 'warehouse', 'accountant']],
  ['QUARANTINE', 'أصناف في الحجر', 'quarantine', null, ['admin', 'warehouse']],
  ['WARRANTY', 'انتهاء ضمان جهاز', 'warranty', 30, ['admin', 'warehouse']],
  ['MAINTENANCE', 'قرب موعد صيانة جهاز', 'maintenance', 30, ['admin', 'warehouse']],
  ['BELOW_MIN_PRICE', 'بيع أقل من الحد الأدنى', 'below_min_price', null, ['admin', 'accountant']],
  ['MISSING_BARCODE', 'صنف بدون باركود', 'missing_barcode', null, ['admin', 'warehouse']],
  ['MISSING_ORIGIN', 'صنف بدون بلد منشأ', 'missing_origin', null, ['admin', 'warehouse']],
];

try {
  await client.query('BEGIN');

  for (const [code, name, nameEn, type, factor, decimals] of units) {
    await client.query(
      `INSERT INTO units(code,name,name_en,unit_type,factor_to_base,decimals,can_sell,can_buy)
       VALUES($1,$2,$3,$4,$5,$6,true,true)
       ON CONFLICT(code) DO UPDATE SET name=EXCLUDED.name,name_en=EXCLUDED.name_en,unit_type=EXCLUDED.unit_type,
         factor_to_base=EXCLUDED.factor_to_base,decimals=EXCLUDED.decimals,active=true`,
      [code, name, nameEn, type, factor, decimals]
    );
  }

  for (const [code, name, nameEn] of countries) {
    await client.query('INSERT INTO countries(code,name,name_en) VALUES($1,$2,$3) ON CONFLICT(code) DO UPDATE SET name=EXCLUDED.name,name_en=EXCLUDED.name_en,active=true', [code, name, nameEn]);
  }

  for (const [code, name, nameEn, countryCode] of [
    ['NEXTCARE', 'NextCare', 'NextCare', 'DE'], ['MEDLINE', 'Medline', 'Medline', 'US'],
    ['B.BRAUN', 'B. Braun', 'B. Braun', 'DE'], ['PHILIPS', 'Philips', 'Philips', 'NL'],
    ['OMRON', 'Omron', 'Omron', 'JP'], ['ACCUCHEK', 'Accu-Chek', 'Accu-Chek', 'DE'],
    ['3M', '3M', '3M', 'US'], ['LOCAL', 'محلي غير محدد', 'Local / unspecified', 'YE'],
  ]) {
    const country = countryCode ? (await client.query('SELECT id FROM countries WHERE code=$1', [countryCode])).rows[0] : null;
    await client.query(
      'INSERT INTO brands(code,name,name_en,country_id) VALUES($1,$2,$3,$4) ON CONFLICT(code) DO UPDATE SET name=EXCLUDED.name,name_en=EXCLUDED.name_en',
      [code, name, nameEn, country?.id || null]
    );
    await client.query(
      'INSERT INTO manufacturers(code,name,name_en,country_id) VALUES($1,$2,$3,$4) ON CONFLICT(code) DO UPDATE SET name=EXCLUDED.name,name_en=EXCLUDED.name_en',
      [code, name, nameEn, country?.id || null]
    );
  }

  for (const [code, values] of Object.entries(attributes)) {
    const [label, labelEn] = attributeLabels[code] || [code, code];
    const a = await client.query(
      `INSERT INTO attributes(code,name,name_en,input_type,is_dimension)
       VALUES($1,$2,$3,'select',$4)
       ON CONFLICT(code) DO UPDATE SET name=EXCLUDED.name,name_en=EXCLUDED.name_en,active=true RETURNING id`,
      [code, label, labelEn, code === 'SIZE' ? true : false]
    );
    const attributeId = a.rows[0].id;
    let order = 0;
    for (const value of values) {
      const dim = /^(\d+)×(\d+)/.exec(value);
      await client.query(
        `INSERT INTO attribute_values(attribute_id,value,label,length,width,dimension_unit,sort_order)
         VALUES($1,$2,$2,$3,$4,$5,$6)
         ON CONFLICT(attribute_id,value) DO UPDATE SET label=EXCLUDED.label,sort_order=EXCLUDED.sort_order`,
        [attributeId, value, dim ? Number(dim[1]) : null, dim ? Number(dim[2]) : null, dim ? 'سم' : null, order++]
      );
    }
  }

  for (const [name, code] of Object.entries(categoryCodes)) {
    await client.query('UPDATE categories SET code=$2, active=true WHERE name=$1', [name, code]);
  }

  for (const [code, name, kind, threshold, roles] of alertRules) {
    await client.query(
      'INSERT INTO alert_rules(code,name,kind,threshold,roles) VALUES($1,$2,$3,$4,$5) ON CONFLICT(code) DO UPDATE SET name=EXCLUDED.name,kind=EXCLUDED.kind,threshold=EXCLUDED.threshold,roles=EXCLUDED.roles,enabled=true',
      [code, name, kind, threshold, roles]
    );
  }

  const baseList = await client.query("INSERT INTO price_lists(code,name,currency) VALUES('BASE','القائمة الأساسية','YER') ON CONFLICT(code) DO UPDATE SET name=EXCLUDED.name,active=true RETURNING id");
  await client.query('UPDATE product_prices SET price_list_id=$1 WHERE price_list_id IS NULL', [baseList.rows[0].id]);

  const warehouse = (await client.query("SELECT id FROM warehouses WHERE code='MAIN'")).rows[0];
  if (warehouse) {
    for (const [code, name, aisle, rack] of [['A-01', 'الرف A-01', 'A', '01'], ['A-02', 'الرف A-02', 'A', '02'], ['B-01', 'الرف B-01', 'B', '01'], ['C-01', 'منطقة الحجر', 'C', '01']]) {
      await client.query(
        `INSERT INTO warehouse_locations(warehouse_id,code,name,aisle,rack) VALUES($1,$2,$3,$4,$5)
         ON CONFLICT(warehouse_id,code) DO UPDATE SET name=EXCLUDED.name,active=true`,
        [warehouse.id, code, name, aisle, rack]
      );
    }
    await client.query('UPDATE stock_balances SET location_id=(SELECT id FROM warehouse_locations WHERE warehouse_id=$1 AND code=$2) WHERE warehouse_id=$1 AND location_id IS NULL', [warehouse.id, 'A-01']);
  }

  // Flag existing products using the seed metadata written by the catalog seed.
  await client.query(`UPDATE products SET
    requires_batch = CASE WHEN technical_specs->>'seed_kind' <> 'device' THEN true ELSE false END,
    requires_expiry = CASE WHEN technical_specs->>'seed_kind' = 'medicine' THEN true ELSE false END,
    requires_manufacture_date = CASE WHEN technical_specs->>'seed_kind' = 'medicine' THEN true ELSE false END,
    requires_serial = CASE WHEN technical_specs->>'seed_kind' = 'device' THEN true ELSE COALESCE(requires_serial,false) END,
    requires_warranty = CASE WHEN technical_specs->>'seed_kind' = 'device' THEN true ELSE COALESCE(requires_warranty,false) END,
    item_type = CASE WHEN technical_specs->>'seed_kind' = 'device' THEN 'asset' WHEN technical_specs->>'seed_kind' = 'consumable' THEN 'consumable' ELSE 'stock' END,
    status = 'active', can_sell = true, can_buy = true,
    storage_temperature_min = CASE WHEN technical_specs->>'seed_kind' = 'medicine' THEN 2 ELSE NULL END,
    storage_temperature_max = CASE WHEN technical_specs->>'seed_kind' = 'medicine' THEN 25 ELSE NULL END
    WHERE technical_specs ? 'seed_kind'`);

  await client.query("UPDATE products SET barcode='BC-'||sku WHERE barcode IS NULL");
  await client.query(`INSERT INTO barcodes(entity_type,entity_id,barcode,barcode_type,is_primary)
    SELECT 'product',id,barcode,'internal',true FROM products WHERE barcode IS NOT NULL
    ON CONFLICT(barcode) DO NOTHING`);

  // Example variants for the four product families named in the specification.
  async function variant(skuSuffix, suffix, nameSuffix, valuePairs, priceFactor = 1) {
    const p = (await client.query('SELECT id,sku,name FROM products WHERE sku=$1', [skuSuffix])).rows[0];
    if (!p) return 0;
    const barcode = 'VAR-' + p.sku + '-' + suffix;
    const basePrice = (await client.query('SELECT price FROM product_prices WHERE product_id=$1 ORDER BY valid_from DESC LIMIT 1', [p.id])).rows[0];
    const v = await client.query(
      `INSERT INTO product_variants(product_id,sku,name,barcode,sale_price,status)
       VALUES($1,$2,$3,$4,$5,'active')
       ON CONFLICT(sku) DO UPDATE SET name=EXCLUDED.name,barcode=EXCLUDED.barcode,active=true RETURNING id`,
      [p.id, `${p.sku}-${suffix}`, `${p.name} — ${nameSuffix}`, barcode, basePrice ? Number(basePrice.price) * priceFactor : null]
    );
    const variantId = v.rows[0].id;
    for (const [code, value] of valuePairs) {
      const av = await client.query(
        'SELECT av.id FROM attribute_values av JOIN attributes a ON a.id=av.attribute_id WHERE a.code=$1 AND av.value=$2',
        [code, value]
      );
      if (av.rows[0]) await client.query('INSERT INTO variant_attribute_values(variant_id,attribute_value_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [variantId, av.rows[0].id]);
    }
    await client.query(`INSERT INTO barcodes(entity_type,entity_id,barcode,barcode_type,is_primary) VALUES('variant',$1,$2,'internal',true) ON CONFLICT(barcode) DO NOTHING`, [variantId, barcode]);
    return 1;
  }

  let variantCount = 0;
  variantCount += await variant('NUR-001', 'S-BLU', 'مقاس S أزرق', [['SIZE', 'صغير S'], ['COLOR', 'أزرق'], ['TYPE', 'نيتريل'], ['MATERIAL', 'نيتريل']]);
  variantCount += await variant('NUR-001', 'M-BLU', 'مقاس M أزرق', [['SIZE', 'متوسط M'], ['COLOR', 'أزرق'], ['TYPE', 'نيتريل'], ['MATERIAL', 'نيتريل']]);
  variantCount += await variant('NUR-001', 'L-BLK', 'مقاس L أسود', [['SIZE', 'كبير L'], ['COLOR', 'أسود'], ['TYPE', 'نيتريل'], ['MATERIAL', 'نيتريل']]);
  variantCount += await variant('PPE-002', '3PLY', 'ثلاث طبقات أزرق', [['LAYERS', 'ثلاث طبقات'], ['COLOR', 'أزرق'], ['TYPE', 'جراحية']]);
  variantCount += await variant('DEV-001', 'WRIST', 'نوع معصم', [['TYPE', 'معصم']], 1.1);
  variantCount += await variant('DEV-001', 'ARM', 'نوع ذراع', [['TYPE', 'ذراع']], 1.25);
  variantCount += await variant('WND-001', '5X5', '5×5 سم معقم', [['SIZE', '5×5 سم'], ['STERILITY', 'معقم']], 0.8);
  variantCount += await variant('WND-001', '10X10', '10×10 سم معقم', [['SIZE', '10×10 سم'], ['STERILITY', 'معقم']]);
  variantCount += await variant('WND-001', '20X20', '20×20 سم معقم', [['SIZE', '20×20 سم'], ['STERILITY', 'معقم']], 1.4);

  // Link sample accessories / spare parts / complements.
  const link = async (skuA, skuB, relation, required = false) => {
    const a = (await client.query('SELECT id FROM products WHERE sku=$1', [skuA])).rows[0];
    const b = (await client.query('SELECT id FROM products WHERE sku=$1', [skuB])).rows[0];
    if (a && b) await client.query('INSERT INTO product_relations(product_id,related_id,relation_type,required) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING', [a.id, b.id, relation, required]);
  };
  await link('DEV-004', 'LAB-007', 'complement', false);
  await link('DEV-004', 'LAB-004', 'complement', false);
  await link('DEV-001', 'DEV-009', 'optional_accessory', false);
  await link('RES-001', 'RES-002', 'essential_accessory', true);
  await link('MED-001', 'MED-002', 'substitute', false);

  await client.query('COMMIT');
  const counts = await pool.query(`SELECT
    (SELECT count(*)::int FROM units) units,
    (SELECT count(*)::int FROM countries) countries,
    (SELECT count(*)::int FROM attributes) attributes,
    (SELECT count(*)::int FROM attribute_values) attribute_values,
    (SELECT count(*)::int FROM categories WHERE code IS NOT NULL) coded_categories,
    (SELECT count(*)::int FROM product_variants) variants,
    (SELECT count(*)::int FROM barcodes) barcodes,
    (SELECT count(*)::int FROM warehouse_locations) locations,
    (SELECT count(*)::int FROM product_relations) relations,
    (SELECT count(*)::int FROM alert_rules) alert_rules`);
  console.log('Phase 1 directories seeded:', JSON.stringify(counts.rows[0]));
} catch (e) {
  await client.query('ROLLBACK');
  console.error('Phase 1 seed failed:', e.message);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}

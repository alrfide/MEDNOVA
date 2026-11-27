// Seed database-driven product profiles for every catalog group.
// Admin edits are preserved: existing profiles/fields are not overwritten.
// Also assigns every existing product to its group profile and fills values.
// Run from repository root with DATABASE_URL set. Safe to re-run.
import pg from 'pg';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL || 'postgres://mednova:bianalbe@localhost:5432/mednova' });
const client = await pool.connect();

// Reusable field definitions. `attribute` fields read their options from the
// attribute value directory; `unit` fields read from the unit directory.
const fieldCatalog = {
  TYPE: { label: 'النوع', labelEn: 'Type', input: 'attribute', source: 'attribute', attribute: 'TYPE', section: 'المواصفات', sort: 1 },
  STRENGTH: { label: 'التركيز / الجرعة', labelEn: 'Strength', input: 'text', source: 'custom', section: 'المواصفات', sort: 2 },
  FORM: { label: 'الشكل الصيدلاني', labelEn: 'Dosage form', input: 'text', source: 'custom', section: 'المواصفات', sort: 3 },
  PACK: { label: 'التعبئة', labelEn: 'Packaging', input: 'text', source: 'custom', section: 'المواصفات', sort: 4 },
  SIZE: { label: 'المقاس', labelEn: 'Size', input: 'select', source: 'attribute', attribute: 'SIZE', section: 'المواصفات', sort: 5 },
  COLOR: { label: 'اللون', labelEn: 'Color', input: 'multi_select', source: 'attribute', attribute: 'COLOR', section: 'المواصفات', sort: 6 },
  MATERIAL: { label: 'مادة التصنيع', labelEn: 'Material', input: 'multi_select', source: 'attribute', attribute: 'MATERIAL', section: 'المواصفات', sort: 7 },
  SHAPE: { label: 'الشكل', labelEn: 'Shape', input: 'select', source: 'attribute', attribute: 'SHAPE', section: 'المواصفات', sort: 8 },
  USAGE: { label: 'الاستخدام', labelEn: 'Usage', input: 'multi_select', source: 'attribute', attribute: 'USAGE', section: 'الاستخدام', sort: 9 },
  STERILITY: { label: 'التعقيم', labelEn: 'Sterility', input: 'select', source: 'attribute', attribute: 'STERILITY', section: 'الاستخدام', sort: 10, default: 'معقم' },
  POWDER: { label: 'البودرة', labelEn: 'Powder', input: 'select', source: 'attribute', attribute: 'POWDER', section: 'المواصفات', sort: 11 },
  LAYERS: { label: 'الطبقات', labelEn: 'Layers', input: 'select', source: 'attribute', attribute: 'LAYERS', section: 'المواصفات', sort: 12 },
  BASE_UNIT: { label: 'وحدة الأساس', labelEn: 'Base unit', input: 'unit', source: 'unit', unit: 'PIECE', section: 'الوحدات', sort: 13, default: 'PIECE' },
  STORAGE: { label: 'شروط التخزين', labelEn: 'Storage conditions', input: 'text', source: 'custom', section: 'التخزين والجودة', sort: 14 },
  MODEL: { label: 'الموديل', labelEn: 'Model', input: 'text', source: 'custom', section: 'المواصفات', sort: 15 },
  WARRANTY: { label: 'مدة الضمان (شهر)', labelEn: 'Warranty (months)', input: 'number', source: 'custom', section: 'الضمان والصيانة', sort: 16, default: 12 },
  VOLTAGE: { label: 'الجهد / مصدر الطاقة', labelEn: 'Power supply', input: 'text', source: 'custom', section: 'المواصفات', sort: 17 },
  CALIBRATION: { label: 'فترة المعايرة', labelEn: 'Calibration interval', input: 'text', source: 'custom', section: 'الضمان والصيانة', sort: 18 },
  REGISTRATION: { label: 'رقم التسجيل', labelEn: 'Registration no.', input: 'text', source: 'custom', section: 'التراخيص', sort: 19 },
  VOLUME: { label: 'الحجم / السعة', labelEn: 'Volume', input: 'text', source: 'custom', section: 'المواصفات', sort: 20 },
  FLAVOR: { label: 'النكهة', labelEn: 'Flavor', input: 'text', source: 'custom', section: 'المواصفات', sort: 21 },
};

// code: [name, name_en, product_type, display_group, fields, defaults, rules]
const profiles = [
  ['MED', 'الأدوية والمستحضرات الصيدلية', 'Medicines & pharmaceuticals', 'medicine', 'الأدوية', ['TYPE', 'STRENGTH', 'FORM', 'PACK', 'STORAGE', 'REGISTRATION', 'BASE_UNIT'], { requiresBatch: true, requiresExpiry: true }, { expiry: true, batch: true, storage: '2–25°م'}],
  ['INJ', 'الحقن والسوائل الوريدية', 'Injections & IV fluids', 'consumable', 'مستهلكات الحقن', ['TYPE', 'VOLUME', 'SIZE', 'MATERIAL', 'STERILITY', 'PACK', 'STORAGE', 'BASE_UNIT'], { requiresBatch: true, requiresExpiry: true }, { expiry: true, batch: true }],
  ['WND', 'العناية بالجروح والضمادات', 'Wound care & dressings', 'consumable', 'العناية بالجروح', ['TYPE', 'SIZE', 'MATERIAL', 'COLOR', 'STERILITY', 'PACK', 'STORAGE', 'BASE_UNIT'], { requiresBatch: true, requiresExpiry: true }, { expiry: true, batch: true }],
  ['SUR', 'مستلزمات الجراحة', 'Surgical supplies', 'consumable', 'الجراحة', ['TYPE', 'SIZE', 'MATERIAL', 'COLOR', 'STERILITY', 'LAYERS', 'SHAPE', 'BASE_UNIT'], { requiresBatch: true, requiresExpiry: true }, { expiry: true, batch: true }],
  ['NUR', 'مستلزمات التمريض والعناية اليومية', 'Nursing & daily care', 'consumable', 'التمريض', ['TYPE', 'SIZE', 'COLOR', 'MATERIAL', 'POWDER', 'USAGE', 'PACK', 'BASE_UNIT'], { requiresBatch: true, requiresExpiry: false }, { batch: true }],
  ['COR', 'القسطرة والأنابيب الطبية', 'Catheters & medical tubing', 'consumable', 'القسطرة', ['TYPE', 'SIZE', 'MATERIAL', 'SHAPE', 'STERILITY', 'VOLUME', 'BASE_UNIT'], { requiresBatch: true, requiresExpiry: true }, { batch: true, expiry: true }],
  ['RES', 'الجهاز التنفسي والأكسجين', 'Respiratory & oxygen', 'consumable', 'التنفس والأكسجين', ['TYPE', 'SIZE', 'MATERIAL', 'USAGE', 'VOLUME', 'PACK', 'BASE_UNIT'], { requiresBatch: true, requiresExpiry: true }, { batch: true, expiry: true }],
  ['LAB', 'مستلزمات المختبر والاختبارات', 'Laboratory & diagnostics', 'consumable', 'المختبرات', ['TYPE', 'SIZE', 'MATERIAL', 'COLOR', 'STERILITY', 'VOLUME', 'PACK', 'BASE_UNIT'], { requiresBatch: true, requiresExpiry: true }, { batch: true, expiry: true }],
  ['IMG', 'التصوير الطبي', 'Medical imaging', 'device', 'الأجهزة', ['TYPE', 'MODEL', 'VOLTAGE', 'MATERIAL', 'WARRANTY', 'CALIBRATION', 'STORAGE', 'BASE_UNIT'], { requiresBatch: false, requiresExpiry: false, requiresSerial: true, requiresWarranty: true }, { serial: true, warranty: true, maintenance: true }],
  ['DEN', 'مستلزمات الأسنان', 'Dental supplies', 'consumable', 'الأسنان', ['TYPE', 'SIZE', 'COLOR', 'MATERIAL', 'SHAPE', 'STERILITY', 'PACK', 'BASE_UNIT'], { requiresBatch: true, requiresExpiry: true }, { batch: true, expiry: true }],
  ['OPT', 'طب العيون', 'Ophthalmology', 'consumable', 'طب العيون', ['TYPE', 'SIZE', 'COLOR', 'MATERIAL', 'VOLUME', 'STERILITY', 'PACK', 'BASE_UNIT'], { requiresBatch: true, requiresExpiry: true }, { batch: true, expiry: true }],
  ['OBG', 'النساء والتوليد', 'Obstetrics & gynecology', 'consumable', 'النساء والتوليد', ['TYPE', 'SIZE', 'MATERIAL', 'COLOR', 'STERILITY', 'USAGE', 'BASE_UNIT'], { requiresBatch: true, requiresExpiry: true }, { batch: true, expiry: true }],
  ['PED', 'طب الأطفال', 'Pediatrics', 'consumable', 'الأطفال', ['TYPE', 'SIZE', 'STRENGTH', 'FORM', 'COLOR', 'MATERIAL', 'USAGE', 'BASE_UNIT'], { requiresBatch: true, requiresExpiry: true }, { batch: true, expiry: true }],
  ['NUT', 'التغذية والأنابيب المعوية', 'Nutrition & enteral feeding', 'consumable', 'التغذية', ['TYPE', 'VOLUME', 'MATERIAL', 'FLAVOR', 'PACK', 'STORAGE', 'BASE_UNIT'], { requiresBatch: true, requiresExpiry: true }, { batch: true, expiry: true }],
  ['STE', 'التعقيم والتطهير', 'Sterilization & disinfection', 'consumable', 'التعقيم', ['TYPE', 'VOLUME', 'MATERIAL', 'USAGE', 'STERILITY', 'PACK', 'BASE_UNIT'], { requiresBatch: true, requiresExpiry: true }, { batch: true, expiry: true }],
  ['PPE', 'معدات الوقاية الشخصية', 'Personal protective equipment', 'consumable', 'الوقاية الشخصية', ['TYPE', 'SIZE', 'COLOR', 'MATERIAL', 'LAYERS', 'POWDER', 'USAGE', 'PACK', 'BASE_UNIT'], { requiresBatch: true, requiresExpiry: false }, { batch: true }],
  ['EME', 'الإسعاف والطوارئ', 'Emergency & first aid', 'consumable', 'الإسعاف', ['TYPE', 'SIZE', 'MATERIAL', 'COLOR', 'STERILITY', 'USAGE', 'PACK', 'BASE_UNIT'], { requiresBatch: true, requiresExpiry: true }, { batch: true, expiry: true }],
  ['BLD', 'الدم وبنوك الدم', 'Blood & blood banks', 'consumable', 'بنوك الدم', ['TYPE', 'VOLUME', 'SIZE', 'MATERIAL', 'STERILITY', 'STORAGE', 'BASE_UNIT'], { requiresBatch: true, requiresExpiry: true }, { batch: true, expiry: true, cold_chain: true }],
  ['DEV', 'الأجهزة الطبية', 'Medical devices', 'device', 'الأجهزة', ['TYPE', 'MODEL', 'VOLTAGE', 'MATERIAL', 'WARRANTY', 'CALIBRATION', 'REGISTRATION', 'BASE_UNIT'], { requiresBatch: false, requiresExpiry: false, requiresSerial: true, requiresWarranty: true }, { serial: true, warranty: true, maintenance: true }],
  ['ORT', 'العظام والدعامات', 'Orthopedics & supports', 'device', 'الأجهزة', ['TYPE', 'SIZE', 'MATERIAL', 'COLOR', 'SHAPE', 'WARRANTY', 'USAGE', 'BASE_UNIT'], { requiresBatch: false, requiresExpiry: false, requiresSerial: true, requiresWarranty: true }, { serial: true, warranty: true }],
  ['DER', 'الأمراض الجلدية', 'Dermatology', 'medicine', 'الأدوية', ['TYPE', 'STRENGTH', 'FORM', 'VOLUME', 'COLOR', 'STORAGE', 'REGISTRATION', 'BASE_UNIT'], { requiresBatch: true, requiresExpiry: true }, { batch: true, expiry: true }],
  ['CLI', 'لوازم العيادات والمكاتب الطبية', 'Clinic & office supplies', 'accessory', 'لوازم العيادات', ['TYPE', 'SIZE', 'COLOR', 'MATERIAL', 'SHAPE', 'USAGE', 'PACK', 'BASE_UNIT'], { requiresBatch: false, requiresExpiry: false }, {}],
];

const ruleLabels = {
  batch: 'تتبع التشغيلة', expiry: 'تتبع تاريخ الانتهاء', serial: 'رقم تسلسلي',
  warranty: 'ضمان الجهاز', maintenance: 'صيانة دورية', cold_chain: 'سلسلة تبريد',
  storage: 'شروط تخزين خاصة',
};

try {
  await client.query('BEGIN');

  let profileCount = 0;
  let fieldCount = 0;
  for (const [code, name, nameEn, productType, group, fieldCodes, defaults, rules] of profiles) {
    const p = await client.query(
      `INSERT INTO product_profiles(code,name,name_en,product_type,display_group,sort_order,defaults,rules)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT(code) DO UPDATE SET name=EXCLUDED.name,name_en=EXCLUDED.name_en,
         product_type=EXCLUDED.product_type,display_group=EXCLUDED.display_group,
         sort_order=EXCLUDED.sort_order,defaults=EXCLUDED.defaults,rules=EXCLUDED.rules,
         active=true,updated_at=now()
       RETURNING id`,
      [code, name, nameEn, productType, group, profileCount++, JSON.stringify(defaults), JSON.stringify(rules)]
    );
    const profileId = p.rows[0].id;
    for (const fieldCode of fieldCodes) {
      const f = fieldCatalog[fieldCode];
      if (!f) continue;
      await client.query(
        `INSERT INTO profile_fields(profile_id,code,label,label_en,input_type,source,attribute_code,unit_code,
           default_value,sort_order,display_section)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT(profile_id,code) DO NOTHING`,
        [profileId, fieldCode, f.label, f.labelEn, f.input, f.source, f.attribute || null, f.unit || null,
         f.default ? JSON.stringify(f.default) : null, f.sort, f.section]
      );
      fieldCount++;
    }
    let ruleOrder = 0;
    for (const [ruleCode, config] of Object.entries(rules)) {
      await client.query(
        `INSERT INTO profile_rules(profile_id,code,name,config,sort_order)
         VALUES($1,$2,$3,$4,$5) ON CONFLICT(profile_id,code) DO NOTHING`,
        [profileId, ruleCode, ruleLabels[ruleCode] || ruleCode, JSON.stringify(typeof config === 'object' ? config : { value: config }), ruleOrder++]
      );
    }
  }

  // Assign every product to its group profile and fill values from existing data.
  const products = await client.query(
    `SELECT p.id,p.sku,p.name,p.product_type,p.unit,p.storage_instructions,p.requires_serial_tracking,p.warranty_months,
       COALESCE(c.code, upper(split_part(p.sku,'-',1))) AS group_code,
       p.technical_specs, p.custom_fields
     FROM products p LEFT JOIN categories c ON c.id=p.category_id WHERE p.profile_id IS NULL`
  );
  const profilesByCode = Object.fromEntries((await client.query('SELECT id,code FROM product_profiles')).rows.map((r) => [r.code, r.id]));
  const unitRows = (await client.query('SELECT id,code,name FROM units')).rows;
  const valueRows = (await client.query('SELECT av.id,av.label,a.code FROM attribute_values av JOIN attributes a ON a.id=av.attribute_id')).rows;
  let assigned = 0;
  for (const product of products.rows) {
    const profileId = profilesByCode[product.group_code] || profilesByCode.CONSUMABLE || Object.values(profilesByCode)[0];
    if (!profileId) continue;
    await client.query('UPDATE products SET profile_id=$2 WHERE id=$1', [product.id, profileId]);
    assigned++;
    const fields = (await client.query('SELECT code,source,attribute_code,unit_code,default_value FROM profile_fields WHERE profile_id=$1 AND active=true', [profileId])).rows;
    const specs = product.technical_specs || {};
    const custom = product.custom_fields || {};
    for (const f of fields) {
      let value = null;
      let label = null;
      if (f.source === 'unit') {
        const wanted = specs.base_unit_id || product.unit || f.unit_code || 'PIECE';
        const u = unitRows.find((x) => x.code === wanted || x.name === wanted) || unitRows.find((x) => x.code === 'PIECE');
        if (u) { value = u.id; label = u.name; }
      } else if (f.source === 'attribute') {
        const attrId = specs[`${String(f.attribute_code).toLowerCase()}_value_id`];
        if (attrId) {
          const av = valueRows.find((x) => x.id === attrId);
          if (av) { value = av.id; label = av.label; }
        } else if (specs[f.attribute_code]) {
          const av = valueRows.find((x) => x.code === f.attribute_code && (x.label === specs[f.attribute_code] || x.id === specs[f.attribute_code]));
          if (av) { value = av.id; label = av.label; }
        }
      } else if (f.code === 'STORAGE') {
        value = specs.storage_conditions || product.storage_instructions || null;
        label = value;
      } else if (f.code === 'WARRANTY') {
        value = product.warranty_months ?? f.default_value ?? null;
        label = value == null ? null : String(value);
      } else if (f.code === 'MODEL' || f.code === 'VOLTAGE' || f.code === 'CALIBRATION' || f.code === 'REGISTRATION' || f.code === 'VOLUME' || f.code === 'FORM' || f.code === 'STRENGTH' || f.code === 'PACK' || f.code === 'FLAVOR' || f.code === 'TYPE') {
        value = specs[f.code.toLowerCase()] ?? custom[f.code] ?? f.default_value ?? null;
        label = value == null ? null : String(value);
      } else {
        value = f.default_value ?? null;
        label = value == null ? null : String(value);
      }
      await client.query(
        `INSERT INTO product_profile_values(product_id,profile_id,field_code,value,value_label)
         VALUES($1,$2,$3,$4,$5) ON CONFLICT(product_id,field_code) DO UPDATE SET
           value=EXCLUDED.value,value_label=EXCLUDED.value_label,updated_at=now()`,
        [product.id, profileId, f.code, JSON.stringify(value ?? null), label]
      );
    }
  }

  await client.query('COMMIT');
  console.log(`profiles=${profiles.length} fields=${fieldCount} assigned_products=${assigned}`);
} catch (error) {
  await client.query('ROLLBACK');
  console.error(error);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}

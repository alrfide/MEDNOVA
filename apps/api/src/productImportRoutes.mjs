// Phase 4.3: admin-only CSV batch import with a read-only validation preview.
// The preview never writes; the commit revalidates every row and then writes
// through the same validated product-creation path used by the manual forms.
// Publishing, compliance and stock rules are not weakened: categories and
// attribute values must already exist, no active/status flag is forced, and
// compliance fields can only be set when creating a product.
import { z } from 'zod';
import { isGtinValid } from './services/complianceGate.mjs';

const uuid = z.string().uuid();
const fail = (res, status, error, extra = {}) => res.status(status).json({ error, ...extra });
const MAX_TEXT = 2_000_000;
const MAX_ROWS = 500;

// Canonical Arabic headers with English aliases. The template uses `label`;
// every alias is accepted so existing English spreadsheets keep working.
const COLUMNS = [
  { key: 'sku', label: 'SKU', aliases: ['sku', 'رمز الصنف'], required: true },
  { key: 'name', label: 'اسم الصنف', aliases: ['name', 'اسم المنتج'], required: true },
  { key: 'nameEn', label: 'الاسم بالإنجليزية', aliases: ['nameen', 'english name'] },
  { key: 'category', label: 'المجموعة', aliases: ['category', 'المجموعة الرئيسية'] },
  { key: 'description', label: 'الوصف', aliases: ['description'] },
  { key: 'productType', label: 'نوع الصنف', aliases: ['producttype', 'type'] },
  { key: 'baseUnit', label: 'الوحدة الأساسية', aliases: ['baseunit', 'unit'] },
  { key: 'saleUnit', label: 'وحدة البيع', aliases: ['saleunit', 'sell unit'] },
  { key: 'saleUnitConversion', label: 'معامل تحويل البيع', aliases: ['saleunitconversion'] },
  { key: 'purchaseUnit', label: 'وحدة الشراء', aliases: ['purchaseunit', 'buy unit'] },
  { key: 'purchaseUnitConversion', label: 'معامل تحويل الشراء', aliases: ['purchaseunitconversion'] },
  { key: 'colors', label: 'اللون', aliases: ['color', 'colors'] },
  { key: 'size', label: 'المقاس', aliases: ['size'] },
  { key: 'materials', label: 'المادة', aliases: ['material', 'materials'] },
  { key: 'barcode', label: 'الباركود', aliases: ['barcode', 'gtin'] },
  { key: 'price', label: 'سعر البيع', aliases: ['price', 'sale price'] },
  { key: 'purchaseCost', label: 'تكلفة الشراء', aliases: ['purchasecost', 'cost'] },
  { key: 'taxRate', label: 'نسبة الضريبة', aliases: ['taxrate', 'tax'] },
  { key: 'minStock', label: 'الحد الأدنى للمخزون', aliases: ['minstock'] },
  { key: 'reorderPoint', label: 'نقطة إعادة الطلب', aliases: ['reorderpoint'] },
  { key: 'registrationNo', label: 'رقم التسجيل', aliases: ['registrationno'] },
  { key: 'registrationStatus', label: 'حالة التسجيل', aliases: ['registrationstatus'] },
  { key: 'registrationExpiry', label: 'تاريخ انتهاء التسجيل', aliases: ['registrationexpiry'] },
  { key: 'rxRequired', label: 'يتطلب وصفة طبية', aliases: ['rxrequired'] },
  { key: 'deviceClass', label: 'فئة الجهاز', aliases: ['deviceclass'] },
  { key: 'udiDi', label: 'UDI-DI', aliases: ['udidi'] },
  { key: 'mainImage', label: 'الصورة الرئيسية', aliases: ['mainimage', 'image'] },
  { key: 'images', label: 'الصور', aliases: ['images'] },
];

const aliasToKey = new Map();
for (const column of COLUMNS) {
  for (const alias of [column.label, column.key, ...column.aliases]) aliasToKey.set(alias.trim().toLowerCase(), column.key);
}
const keyToLabel = new Map(COLUMNS.map((column) => [column.key, column.label]));
const normalizeHeader = (value) => String(value ?? '').trim().toLowerCase();

// Small state-machine parser: quoted commas/newlines and escaped quotes work,
// and an unterminated quote is rejected instead of being silently accepted.
export function parseProductCSV(text) {
  const source = String(text ?? '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (quoted) {
      if (char === '"') {
        if (source[i + 1] === '"') { cell += '"'; i += 1; } else quoted = false;
      } else cell += char;
      continue;
    }
    if (char === '"') quoted = true;
    else if (char === ',') { row.push(cell.trim()); cell = ''; }
    else if (char === '\n') {
      row.push(cell.trim());
      if (row.some(Boolean)) rows.push(row);
      row = []; cell = '';
    } else if (char !== '\r') cell += char;
  }
  if (quoted) throw Object.assign(new Error('INVALID_CSV'), { status: 400 });
  row.push(cell.trim());
  if (row.some(Boolean)) rows.push(row);
  return { headers: rows[0] || [], data: rows.slice(1) };
}

const textValue = (value) => String(value ?? '').trim();
const listValue = (value) => textValue(value).split(/[|؛;]/).map((part) => part.trim()).filter(Boolean).slice(0, 20);
const numberValue = (value) => {
  const raw = textValue(value);
  if (!raw) return undefined;
  const number = Number(raw);
  return Number.isFinite(number) ? number : Number.NaN;
};
const booleanValue = (value) => {
  const raw = textValue(value);
  if (!raw) return undefined;
  if (/^(1|true|yes|نعم|ي)$/i.test(raw)) return true;
  if (/^(0|false|no|لا|ن)$/i.test(raw)) return false;
  return 'invalid';
};

// CSV fields that may never be changed by an import of an existing SKU.
// Compliance is edited only through the compliance gate; units and purchase
// cost have their own audited endpoints and must not be mutated by a batch.
const UPDATE_BLOCKED = ['registrationNo', 'registrationStatus', 'registrationExpiry', 'rxRequired',
  'deviceClass', 'udiDi', 'baseUnit', 'saleUnit', 'purchaseUnit', 'saleUnitConversion',
  'purchaseUnitConversion', 'purchaseCost', 'mainImage', 'images'];

export function registerProductImportRoutes({ app, auth, allow, query, withTransaction, fullProductSchema, createProductRecord }) {
  const admin = [auth, allow('admin')];
  const runQuery = (executor) => (sql, params) => executor.query ? executor.query(sql, params) : executor(sql, params);

  const prepareBatch = async (text, executor) => {
    const q = runQuery(executor);
    const { headers, data } = parseProductCSV(text);
    const missing = COLUMNS.filter((column) => column.required && !headers.some((header) => aliasToKey.get(normalizeHeader(header)) === column.key))
      .map((column) => column.label);
    if (missing.length) throw Object.assign(new Error('INVALID_IMPORT_COLUMNS'), { status: 400, missing });
    if (!data.length) throw Object.assign(new Error('EMPTY_IMPORT_BATCH'), { status: 400 });
    if (data.length > MAX_ROWS) throw Object.assign(new Error('IMPORT_BATCH_TOO_LARGE'), { status: 400 });

    const indexByKey = new Map();
    headers.forEach((header, index) => {
      const key = aliasToKey.get(normalizeHeader(header));
      if (key && !indexByKey.has(key)) indexByKey.set(key, index);
    });
    const get = (row, key) => {
      const index = indexByKey.get(key);
      return index === undefined ? '' : textValue(row[index]);
    };

    const accepted = [];
    const rejected = [];
    const seen = new Set();
    for (let i = 0; i < data.length; i++) {
      const row = data[i];
      const line = i + 2;
      const sku = get(row, 'sku').toUpperCase();
      const errors = [];
      if (row.length > headers.length) errors.push('أعمدة زائدة عن رأس الملف');
      if (!sku) errors.push('SKU مطلوب');
      if (sku && seen.has(sku)) errors.push('SKU مكرر في الملف');
      if (sku) seen.add(sku);
      const name = get(row, 'name');
      if (!name) errors.push('اسم الصنف مطلوب');

      const raw = {
        sku, name, category: get(row, 'category'),
        nameEn: get(row, 'nameEn'), description: get(row, 'description'),
        productType: get(row, 'productType'), baseUnit: get(row, 'baseUnit'),
        saleUnit: get(row, 'saleUnit'), saleUnitConversion: numberValue(get(row, 'saleUnitConversion')),
        purchaseUnit: get(row, 'purchaseUnit'), purchaseUnitConversion: numberValue(get(row, 'purchaseUnitConversion')),
        colors: listValue(get(row, 'colors')), size: get(row, 'size'), materials: listValue(get(row, 'materials')),
        barcode: get(row, 'barcode'), price: numberValue(get(row, 'price')),
        purchaseCost: numberValue(get(row, 'purchaseCost')), taxRate: numberValue(get(row, 'taxRate')),
        minStock: numberValue(get(row, 'minStock')), reorderPoint: numberValue(get(row, 'reorderPoint')),
        registrationNo: get(row, 'registrationNo'), registrationStatus: get(row, 'registrationStatus'),
        registrationExpiry: get(row, 'registrationExpiry'), rxRequired: booleanValue(get(row, 'rxRequired')),
        deviceClass: get(row, 'deviceClass'), udiDi: get(row, 'udiDi'),
        mainImage: get(row, 'mainImage'), images: listValue(get(row, 'images')),
      };
      for (const [key, value] of Object.entries(raw)) {
        if (typeof value === 'number' && Number.isNaN(value)) errors.push(`قيمة رقمية غير صالحة في عمود ${keyToLabel.get(key) || key}`);
      }
      if (raw.rxRequired === 'invalid') errors.push('قيمة غير صالحة لعمود يتطلب وصفة طبية');
      if (raw.barcode && /^(\d{8}|\d{12,14})$/.test(raw.barcode) && !isGtinValid(raw.barcode)) errors.push('الباركود غير صالح (GTIN)');
      if (raw.udiDi && /^(\d{8}|\d{12,14})$/.test(raw.udiDi) && !isGtinValid(raw.udiDi)) errors.push('UDI-DI غير صالح');
      if (raw.deviceClass && !raw.udiDi) errors.push('فئة الجهاز تتطلب UDI-DI');

      let categoryId = null;
      if (raw.category) {
        const found = (await q(`SELECT id FROM categories WHERE active=true AND (upper(code)=upper($1) OR name=$1) LIMIT 1`, [raw.category])).rows[0];
        if (!found) errors.push('المجموعة غير موجودة أو غير نشطة');
        else categoryId = found.id;
      }
      for (const [attrCode, values] of [['COLOR', raw.colors], ['SIZE', raw.size ? [raw.size] : []], ['MATERIAL', raw.materials]]) {
        for (const value of values) {
          const found = (await q(`SELECT av.id FROM attribute_values av JOIN attributes a ON a.id=av.attribute_id
            WHERE a.code=$1 AND av.active=true AND (av.value=$2 OR av.label=$2) LIMIT 1`, [attrCode, value])).rows[0];
          if (!found) errors.push(`قيمة ${keyToLabel.get(attrCode === 'SIZE' ? 'size' : attrCode === 'COLOR' ? 'colors' : 'materials')} غير موجودة: ${value}`);
        }
      }
      for (const [key, code] of [['baseUnit', raw.baseUnit], ['saleUnit', raw.saleUnit], ['purchaseUnit', raw.purchaseUnit]]) {
        if (!code) continue;
        const found = (await q('SELECT id FROM units WHERE active=true AND (upper(code)=upper($1) OR name=$1) LIMIT 1', [code])).rows[0];
        if (!found) errors.push(`الوحدة غير موجودة أو غير نشطة: ${code}`);
      }
      if (raw.barcode) {
        const [usedBarcode, usedProduct] = await Promise.all([
          q('SELECT entity_id FROM barcodes WHERE barcode=$1 LIMIT 1', [raw.barcode]),
          q('SELECT id FROM products WHERE barcode=$1 LIMIT 1', [raw.barcode]),
        ]);
        if (usedBarcode.rows[0] || usedProduct.rows[0]) errors.push('الباركود مستخدم لصنف آخر');
      }

      const existing = sku ? (await q('SELECT id,barcode FROM products WHERE upper(sku)=upper($1) LIMIT 1', [sku])).rows[0] : null;
      if (existing?.barcode && raw.barcode && existing.barcode !== raw.barcode) errors.push('لا يمكن تغيير الباركود لصنف موجود عبر الاستيراد');
      if (existing) {
        const blocked = UPDATE_BLOCKED.filter((key) => textValue(raw[key]) !== '' && !(Array.isArray(raw[key]) && !raw[key].length));
        if (blocked.length) errors.push(`لا يمكن تعديل ${blocked.map((key) => keyToLabel.get(key) || key).join('، ')} لصنف موجود عبر الاستيراد`);
      }

      if (errors.length) {
        rejected.push({ row: line, sku, errors });
        continue;
      }

      const optional = (key, value) => value === undefined || value === '' || (Array.isArray(value) && !value.length) ? {} : { [key]: value };
      if (existing) {
        const patch = {
          sku,
          ...optional('name', raw.name), ...optional('nameEn', raw.nameEn), ...optional('description', raw.description),
          ...(categoryId ? { categoryId } : {}), ...optional('price', raw.price),
          ...optional('taxRate', raw.taxRate), ...optional('minStock', raw.minStock), ...optional('reorderPoint', raw.reorderPoint),
        };
        const parsed = fullProductSchema.partial().safeParse(patch);
        if (!parsed.success) {
          rejected.push({ row: line, sku, errors: parsed.error.issues.map((issue) => `حقل ${issue.path[0] || 'sku'}: قيمة غير صالحة`) });
          continue;
        }
        accepted.push({ row: line, sku, action: 'update', productId: existing.id, payload: parsed.data, fields: Object.keys(parsed.data) });
      } else {
        const payload = {
          sku, name: raw.name,
          ...optional('nameEn', raw.nameEn), ...(categoryId ? { categoryId } : {}), ...optional('description', raw.description),
          ...optional('productType', raw.productType), ...optional('baseUnitLabel', raw.baseUnit),
          ...optional('saleUnitCode', raw.saleUnit), ...optional('saleUnitConversion', raw.saleUnitConversion),
          ...optional('purchaseUnitCode', raw.purchaseUnit), ...optional('purchaseUnitConversion', raw.purchaseUnitConversion),
          ...optional('colors', raw.colors), ...optional('size', raw.size), ...optional('materials', raw.materials),
          ...optional('barcode', raw.barcode), ...optional('price', raw.price), ...optional('purchaseCost', raw.purchaseCost),
          ...optional('taxRate', raw.taxRate), ...optional('minStock', raw.minStock), ...optional('reorderPoint', raw.reorderPoint),
          ...optional('registrationNo', raw.registrationNo), ...optional('registrationStatus', raw.registrationStatus),
          ...optional('registrationExpiry', raw.registrationExpiry), ...optional('rxRequired', raw.rxRequired),
          ...optional('deviceClass', raw.deviceClass), ...optional('udiDi', raw.udiDi),
          ...optional('mainImage', raw.mainImage), ...optional('images', raw.images),
        };
        const parsed = fullProductSchema.safeParse(payload);
        if (!parsed.success) {
          rejected.push({ row: line, sku, errors: parsed.error.issues.map((issue) => `حقل ${issue.path[0] || 'sku'}: قيمة غير صالحة`) });
          continue;
        }
        accepted.push({ row: line, sku, action: 'create', payload: parsed.data, fields: Object.keys(parsed.data) });
      }
    }
    return {
      columns: COLUMNS.map((column) => ({ key: column.key, label: column.label, required: Boolean(column.required) })),
      recognizedColumns: COLUMNS.filter((column) => headers.some((header) => aliasToKey.get(normalizeHeader(header)) === column.key)).map((column) => column.label),
      totalRows: data.length, accepted: accepted.length, rejected: rejected.length,
      acceptedRows: accepted, rejectedRows: rejected,
    };
  };

  const applyUpdate = async (c, line, actorId, batchId) => {
    const fields = {
      name: line.payload.name, name_en: line.payload.nameEn, description: line.payload.description,
      category_id: line.payload.categoryId, tax_rate: line.payload.taxRate,
      min_stock: line.payload.minStock, reorder_point: line.payload.reorderPoint,
    };
    const entries = Object.entries(fields).filter(([, value]) => value !== undefined);
    if (entries.length) {
      const assignments = entries.map(([column], index) => `${column}=$${index + 2}`).join(',');
      await c.query(`UPDATE products SET ${assignments},updated_at=now() WHERE id=$1`,
        [line.productId, ...entries.map(([, value]) => value)]);
    }
    if (line.payload.price !== undefined) {
      const priceList = (await c.query("SELECT id FROM price_lists WHERE code='BASE' LIMIT 1")).rows[0] || null;
      const existingPrice = (await c.query('SELECT id FROM product_prices WHERE product_id=$1 AND price_list_id IS NOT DISTINCT FROM $2 ORDER BY valid_from DESC LIMIT 1',
        [line.productId, priceList?.id || null])).rows[0];
      if (existingPrice) await c.query('UPDATE product_prices SET price=$2 WHERE id=$1', [existingPrice.id, line.payload.price]);
      else await c.query('INSERT INTO product_prices(product_id,price_list_id,price) VALUES($1,$2,$3)', [line.productId, priceList?.id || null, line.payload.price]);
    }
    await c.query(`INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5)`,
      [actorId, 'product_batch_import_updated', 'product', line.productId,
        { sku: line.sku, row: line.row, batchId, fields: line.fields }]);
    return line.productId;
  };

  app.get('/api/db/product-import/template', ...admin, (_req, res) => {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename=mednova-product-batch-template.csv');
    res.send('\ufeff' + COLUMNS.map((column) => column.label).join(',') + '\r\n');
  });

  // Read-only preview: all statements are SELECTs and no audit row is written.
  app.post('/api/db/product-import/preview', ...admin, async (req, res) => {
    const parsed = z.object({ text: z.string().min(1).max(MAX_TEXT) }).strict().safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_IMPORT_PAYLOAD');
    try {
      const result = await prepareBatch(parsed.data.text, query);
      res.json({ ...result, dryRun: true, writes: 0 });
    } catch (e) {
      if (e?.status) return fail(res, e.status, e.message, e.missing ? { missing: e.missing } : {});
      return fail(res, 500, 'IMPORT_PREVIEW_FAILED');
    }
  });

  // Commit revalidates the exact same text: a stale or edited preview is never
  // trusted. The whole batch is one transaction, so a failure writes nothing.
  app.post('/api/db/product-import/commit', ...admin, async (req, res) => {
    const parsed = z.object({ text: z.string().min(1).max(MAX_TEXT), batchId: uuid, fileName: z.string().max(200).optional() }).strict().safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_IMPORT_PAYLOAD');
    const { text, batchId, fileName } = parsed.data;
    try {
      const result = await withTransaction(async (c) => {
        const repeated = (await c.query("SELECT 1 FROM audit_events WHERE action='product_batch_imported' AND metadata->>'batchId'=$1 LIMIT 1", [batchId])).rows[0];
        if (repeated) throw Object.assign(new Error('BATCH_ALREADY_APPLIED'), { status: 409 });
        const batch = await prepareBatch(text, c);
        if (batch.rejected) throw Object.assign(new Error('INVALID_IMPORT_BATCH'), { status: 400, rejectedRows: batch.rejectedRows });
        const rows = [];
        let created = 0; let updated = 0;
        for (const line of batch.acceptedRows) {
          if (line.action === 'create') {
            const product = await createProductRecord(c, line.payload, req.user.sub, 'product_batch_import_created', { batchId, source: 'csv_batch' });
            rows.push({ row: line.row, sku: line.sku, action: 'create', productId: product.id });
            created += 1;
          } else {
            const productId = await applyUpdate(c, line, req.user.sub, batchId);
            rows.push({ row: line.row, sku: line.sku, action: 'update', productId });
            updated += 1;
          }
        }
        await c.query(`INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5)`,
          [req.user.sub, 'product_batch_imported', 'product_import_batch', null,
            { batchId, fileName: fileName || null, rows: batch.totalRows, accepted: batch.accepted, created, updated }]);
        return { batchId, totalRows: batch.totalRows, accepted: batch.accepted, created, updated, rows };
      });
      res.json(result);
    } catch (e) {
      if (e?.status) return fail(res, e.status, e.message, e.rejectedRows ? { rejectedRows: e.rejectedRows } : {});
      if (e?.code === '23505') return fail(res, 409, 'SKU_OR_BARCODE_EXISTS');
      return fail(res, 500, 'IMPORT_COMMIT_FAILED');
    }
  });
}

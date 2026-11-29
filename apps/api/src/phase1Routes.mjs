// Phase 1 catalog API: directories, variants, attributes, units, locations,
// serials, relations, bundles, attachments, inventory ledger, reports and import.
// Registered from src/index.ts with the shared auth/CSRF/audit infrastructure.
import { z } from 'zod';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { isGtinValid } from './services/complianceGate.mjs';
import { registerProductImportRoutes } from './productImportRoutes.mjs';

const uuid = z.string().uuid();
const fail = (res, status, error) => res.status(status).json({ error });

export function registerPhase1Routes({ app, auth, allow, query, withTransaction }) {
  const admin = [auth, allow('admin')];
  const readAll = [auth, allow('admin', 'accountant', 'warehouse', 'sales', 'buyer')];
  const readOps = [auth, allow('admin', 'warehouse', 'sales', 'accountant')];

  const audit = (actorId, action, entityType, entityId, metadata = {}) =>
    query('INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5)',
      [actorId, action, entityType, entityId, metadata]);

  // A product with recorded transactions must never disappear from the catalog.
  // It is kept active and switched to the suspended status instead.
  const productHasTransactions = async (id) => {
    const r = await query(`SELECT 1 WHERE EXISTS (SELECT 1 FROM sales_order_lines WHERE product_id=$1)
      OR EXISTS (SELECT 1 FROM purchase_order_lines WHERE product_id=$1)
      OR EXISTS (SELECT 1 FROM stock_movements sm JOIN batches b ON b.id=sm.batch_id WHERE b.product_id=$1)
      OR EXISTS (SELECT 1 FROM batches WHERE product_id=$1)
      OR EXISTS (SELECT 1 FROM inventory_transactions WHERE product_id=$1) LIMIT 1`, [id]);
    return r.rows.length > 0;
  };

  // -------------------------------------------------------------------------
  // Directories
  // -------------------------------------------------------------------------
  app.get('/api/db/directories', ...readAll, async (_req, res) => {
    try {
      const [units, attributes, values, countries, brands, manufacturers, categories, priceLists, alertRules, customFields, warehouses, locations] = await Promise.all([
        query('SELECT * FROM units ORDER BY unit_type, name'),
        query('SELECT id,code,name,name_en,input_type,is_dimension,active FROM attributes ORDER BY name'),
        query('SELECT av.*, a.code AS attribute_code FROM attribute_values av JOIN attributes a ON a.id=av.attribute_id ORDER BY a.code,av.sort_order,av.label'),
        query('SELECT * FROM countries ORDER BY name'),
        query('SELECT b.*, co.name AS country_name FROM brands b LEFT JOIN countries co ON co.id=b.country_id ORDER BY b.name'),
        query('SELECT m.*, co.name AS country_name FROM manufacturers m LEFT JOIN countries co ON co.id=m.country_id ORDER BY m.name'),
        query('SELECT id,code,name,parent_id,description,active FROM categories ORDER BY name'),
        query('SELECT * FROM price_lists ORDER BY name'),
        query('SELECT * FROM alert_rules ORDER BY code'),
        query('SELECT * FROM custom_field_definitions ORDER BY entity_type,code'),
        query('SELECT * FROM warehouses ORDER BY name'),
        query('SELECT l.*, w.name AS warehouse_name FROM warehouse_locations l JOIN warehouses w ON w.id=l.warehouse_id ORDER BY w.name,l.code'),
      ]);
      const grouped = attributes.rows.map((a) => ({ ...a, values: values.rows.filter((v) => v.attribute_id === a.id) }));
      res.json({
        units: units.rows, attributes: grouped, countries: countries.rows, brands: brands.rows,
        manufacturers: manufacturers.rows, categories: categories.rows,
        priceLists: priceLists.rows, alertRules: alertRules.rows, customFields: customFields.rows,
        warehouses: warehouses.rows, locations: locations.rows, attributeValues: values.rows,
      });
    } catch { return fail(res, 500, 'DIRECTORIES_QUERY_FAILED'); }
  });

  const directorySchemas = {
    units: z.object({ code: z.string().trim().min(1).max(40), name: z.string().trim().min(1).max(120), nameEn: z.string().max(120).optional(), unitType: z.enum(['quantity', 'weight', 'volume', 'length', 'area', 'package']).optional(), factor: z.number().positive().optional(), decimals: z.number().int().min(0).max(6).optional(), canSell: z.boolean().optional(), canBuy: z.boolean().optional() }).strict(),
    countries: z.object({ code: z.string().trim().min(2).max(8), name: z.string().trim().min(1).max(120), nameEn: z.string().max(120).optional() }).strict(),
    brands: z.object({ code: z.string().trim().min(1).max(40), name: z.string().trim().min(1).max(160), nameEn: z.string().max(160).optional(), countryId: uuid.nullable().optional() }).strict(),
    manufacturers: z.object({ code: z.string().trim().min(1).max(40), name: z.string().trim().min(1).max(200), nameEn: z.string().max(200).optional(), countryId: uuid.nullable().optional(), city: z.string().max(120).optional(), address: z.string().max(300).optional(), website: z.string().max(200).optional(), licenseNo: z.string().max(120).optional(),
      licenseStatus: z.enum(['unverified', 'verified', 'expired', 'rejected']).optional(),
      licenseExpiry: z.string().date().nullable().optional(),
      phone: z.string().max(40).optional(), email: z.string().email().optional(), notes: z.string().max(1000).optional() }).strict(),
    categories: z.object({ code: z.string().trim().min(1).max(40), name: z.string().trim().min(1).max(160), parentId: uuid.nullable().optional(), description: z.string().max(500).optional() }).strict(),
    attributes: z.object({ code: z.string().trim().min(1).max(40), name: z.string().trim().min(1).max(120), nameEn: z.string().max(120).optional(), inputType: z.enum(['select', 'text', 'number', 'date', 'boolean', 'dimension']).optional(), isDimension: z.boolean().optional() }).strict(),
    attributeValues: z.object({ attributeId: uuid, value: z.string().trim().min(1).max(80), label: z.string().trim().min(1).max(120), labelEn: z.string().max(120).optional(), length: z.number().nonnegative().nullable().optional(), width: z.number().nonnegative().nullable().optional(), height: z.number().nonnegative().nullable().optional(), diameter: z.number().nonnegative().nullable().optional(), dimensionUnit: z.string().max(20).nullable().optional(), sortOrder: z.number().int().optional() }).strict(),
    priceLists: z.object({ code: z.string().trim().min(1).max(40), name: z.string().trim().min(1).max(160), currency: z.string().length(3).optional(), organizationId: uuid.nullable().optional(), validFrom: z.string().date().optional(), validTo: z.string().date().nullable().optional() }).strict(),
    customFields: z.object({ entityType: z.string().trim().min(1).max(40), code: z.string().trim().min(1).max(60), name: z.string().trim().min(1).max(160), dataType: z.enum(['text', 'number', 'date', 'boolean', 'select', 'json']).optional(), required: z.boolean().optional(), options: z.record(z.any()).optional() }).strict(),
    alertRules: z.object({ code: z.string().trim().min(1).max(60), name: z.string().trim().min(1).max(160), kind: z.enum(['low_stock', 'out_of_stock', 'expiry', 'quarantine', 'shipment', 'overdue_po', 'warranty', 'maintenance', 'below_min_price', 'price_change', 'missing_barcode', 'missing_origin', 'missing_batch']), threshold: z.number().nonnegative().nullable().optional(), enabled: z.boolean().optional(), roles: z.array(z.string().max(30)).optional() }).strict(),
    warehouses: z.object({ code: z.string().trim().min(1).max(40), name: z.string().trim().min(1).max(160), address: z.string().max(300).optional() }).strict(),
    locations: z.object({ warehouseId: uuid, code: z.string().trim().min(1).max(40), name: z.string().trim().min(1).max(160), aisle: z.string().max(40).optional(), rack: z.string().max(40).optional(), shelf: z.string().max(40).optional(), bin: z.string().max(40).optional(), temperatureMin: z.number().nullable().optional(), temperatureMax: z.number().nullable().optional(), capacity: z.number().nonnegative().nullable().optional() }).strict(),
  };

  // Column map shared by create/update/delete so every directory branch is editable.
  const directoryColumns = {
    units: { table: 'units', columns: { code: 'code', name: 'name', nameEn: 'name_en', unitType: 'unit_type', factor: 'factor_to_base', decimals: 'decimals', canSell: 'can_sell', canBuy: 'can_buy' } },
    countries: { table: 'countries', columns: { code: 'code', name: 'name', nameEn: 'name_en' } },
    brands: { table: 'brands', columns: { code: 'code', name: 'name', nameEn: 'name_en', countryId: 'country_id' } },
    manufacturers: { table: 'manufacturers', columns: { code: 'code', name: 'name', nameEn: 'name_en', countryId: 'country_id', city: 'city', address: 'address', website: 'website', licenseNo: 'license_no', licenseStatus: 'license_status', licenseExpiry: 'license_expiry', phone: 'phone', email: 'email', notes: 'notes' } },
    categories: { table: 'categories', columns: { code: 'code', name: 'name', parentId: 'parent_id', description: 'description' } },
    attributes: { table: 'attributes', columns: { code: 'code', name: 'name', nameEn: 'name_en', inputType: 'input_type', isDimension: 'is_dimension' } },
    attributeValues: { table: 'attribute_values', columns: { attributeId: 'attribute_id', value: 'value', label: 'label', labelEn: 'label_en', length: 'length', width: 'width', height: 'height', diameter: 'diameter', dimensionUnit: 'dimension_unit', sortOrder: 'sort_order' } },
    priceLists: { table: 'price_lists', columns: { code: 'code', name: 'name', currency: 'currency', organizationId: 'organization_id', validFrom: 'valid_from', validTo: 'valid_to' } },
    customFields: { table: 'custom_field_definitions', columns: { entityType: 'entity_type', code: 'code', name: 'name', dataType: 'data_type', required: 'required', options: 'options' } },
    alertRules: { table: 'alert_rules', columns: { code: 'code', name: 'name', kind: 'kind', threshold: 'threshold', enabled: 'enabled', roles: 'roles' } },
    warehouses: { table: 'warehouses', columns: { code: 'code', name: 'name', address: 'address' } },
    locations: { table: 'warehouse_locations', columns: { warehouseId: 'warehouse_id', code: 'code', name: 'name', aisle: 'aisle', rack: 'rack', shelf: 'shelf', bin: 'bin', temperatureMin: 'temperature_min', temperatureMax: 'temperature_max', capacity: 'capacity' } },
  };

  const normalizeDirectoryValue = (key, value) => {
    if (value === undefined) return null;
    if (typeof value === 'string' && value.trim() === '' && !['code', 'name', 'value', 'label', 'entityType'].includes(key)) return null;
    if (key === 'options') return JSON.stringify(value ?? {});
    return value;
  };

  app.post('/api/db/directories/:kind', ...admin, async (req, res) => {
    const kind = String(req.params.kind);
    const schema = directorySchemas[kind];
    if (!schema) return fail(res, 404, 'UNKNOWN_DIRECTORY');
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_DIRECTORY_ENTRY');
    const d = parsed.data;
    try {
      let item;
      if (kind === 'units') item = (await query(`INSERT INTO units(code,name,name_en,unit_type,factor_to_base,decimals,can_sell,can_buy) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(code) DO UPDATE SET name=EXCLUDED.name,name_en=EXCLUDED.name_en,unit_type=EXCLUDED.unit_type,factor_to_base=EXCLUDED.factor_to_base,decimals=EXCLUDED.decimals,can_sell=EXCLUDED.can_sell,can_buy=EXCLUDED.can_buy,active=true RETURNING *`, [d.code, d.name, d.nameEn || null, d.unitType || 'quantity', d.factor ?? 1, d.decimals ?? 0, d.canSell ?? true, d.canBuy ?? true])).rows[0];
      else if (kind === 'countries') item = (await query('INSERT INTO countries(code,name,name_en) VALUES($1,$2,$3) ON CONFLICT(code) DO UPDATE SET name=EXCLUDED.name,name_en=EXCLUDED.name_en,active=true RETURNING *', [d.code, d.name, d.nameEn || null])).rows[0];
      else if (kind === 'brands') item = (await query('INSERT INTO brands(code,name,name_en,country_id) VALUES($1,$2,$3,$4) ON CONFLICT(code) DO UPDATE SET name=EXCLUDED.name,name_en=EXCLUDED.name_en,country_id=EXCLUDED.country_id,active=true RETURNING *', [d.code, d.name, d.nameEn || null, d.countryId || null])).rows[0];
      else if (kind === 'manufacturers') item = (await query(`INSERT INTO manufacturers(code,name,name_en,country_id,city,address,website,license_no,license_status,license_expiry,phone,email,notes) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT(code) DO UPDATE SET name=EXCLUDED.name,name_en=EXCLUDED.name_en,country_id=EXCLUDED.country_id,city=EXCLUDED.city,address=EXCLUDED.address,website=EXCLUDED.website,license_no=EXCLUDED.license_no,license_status=EXCLUDED.license_status,license_expiry=EXCLUDED.license_expiry,phone=EXCLUDED.phone,email=EXCLUDED.email,notes=EXCLUDED.notes,active=true RETURNING *`, [d.code, d.name, d.nameEn || null, d.countryId || null, d.city || null, d.address || null, d.website || null, d.licenseNo || null, d.licenseStatus || 'unverified', d.licenseExpiry || null, d.phone || null, d.email || null, d.notes || null])).rows[0];
      else if (kind === 'categories') item = (await query('INSERT INTO categories(code,name,parent_id,description) VALUES($1,$2,$3,$4) ON CONFLICT(code) DO UPDATE SET name=EXCLUDED.name,parent_id=EXCLUDED.parent_id,description=EXCLUDED.description,active=true RETURNING *', [d.code, d.name, d.parentId || null, d.description || null])).rows[0];
      else if (kind === 'attributes') item = (await query('INSERT INTO attributes(code,name,name_en,input_type,is_dimension) VALUES($1,$2,$3,$4,$5) ON CONFLICT(code) DO UPDATE SET name=EXCLUDED.name,name_en=EXCLUDED.name_en,input_type=EXCLUDED.input_type,is_dimension=EXCLUDED.is_dimension,active=true RETURNING *', [d.code, d.name, d.nameEn || null, d.inputType || 'select', d.isDimension ?? false])).rows[0];
      else if (kind === 'attributeValues') item = (await query('INSERT INTO attribute_values(attribute_id,value,label,label_en,length,width,height,diameter,dimension_unit,sort_order) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(attribute_id,value) DO UPDATE SET label=EXCLUDED.label,label_en=EXCLUDED.label_en,length=EXCLUDED.length,width=EXCLUDED.width,height=EXCLUDED.height,diameter=EXCLUDED.diameter,dimension_unit=EXCLUDED.dimension_unit,sort_order=EXCLUDED.sort_order,active=true RETURNING *', [d.attributeId, d.value, d.label, d.labelEn || null, d.length ?? null, d.width ?? null, d.height ?? null, d.diameter ?? null, d.dimensionUnit || null, d.sortOrder ?? 0])).rows[0];
      else if (kind === 'priceLists') item = (await query('INSERT INTO price_lists(code,name,currency,organization_id,valid_from,valid_to) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(code) DO UPDATE SET name=EXCLUDED.name,currency=EXCLUDED.currency,organization_id=EXCLUDED.organization_id,valid_from=EXCLUDED.valid_from,valid_to=EXCLUDED.valid_to,active=true RETURNING *', [d.code, d.name, d.currency || 'YER', d.organizationId || null, d.validFrom || null, d.validTo || null])).rows[0];
      else if (kind === 'customFields') item = (await query('INSERT INTO custom_field_definitions(entity_type,code,name,data_type,required,options) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(entity_type,code) DO UPDATE SET name=EXCLUDED.name,data_type=EXCLUDED.data_type,required=EXCLUDED.required,options=EXCLUDED.options,active=true RETURNING *', [d.entityType, d.code, d.name, d.dataType || 'text', d.required ?? false, JSON.stringify(d.options || [])])).rows[0];
      else if (kind === 'alertRules') item = (await query('INSERT INTO alert_rules(code,name,kind,threshold,enabled,roles) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(code) DO UPDATE SET name=EXCLUDED.name,kind=EXCLUDED.kind,threshold=EXCLUDED.threshold,enabled=EXCLUDED.enabled,roles=EXCLUDED.roles RETURNING *', [d.code, d.name, d.kind, d.threshold ?? null, d.enabled ?? true, d.roles || []])).rows[0];
      else if (kind === 'warehouses') item = (await query('INSERT INTO warehouses(code,name,address) VALUES($1,$2,$3) ON CONFLICT(code) DO UPDATE SET name=EXCLUDED.name,address=EXCLUDED.address,active=true RETURNING *', [d.code, d.name, d.address || null])).rows[0];
      else item = (await query(`INSERT INTO warehouse_locations(warehouse_id,code,name,aisle,rack,shelf,bin,temperature_min,temperature_max,capacity)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
        ON CONFLICT(warehouse_id,code) DO UPDATE SET name=EXCLUDED.name,aisle=EXCLUDED.aisle,rack=EXCLUDED.rack,shelf=EXCLUDED.shelf,bin=EXCLUDED.bin,temperature_min=EXCLUDED.temperature_min,temperature_max=EXCLUDED.temperature_max,capacity=EXCLUDED.capacity,active=true RETURNING *`,
        [d.warehouseId, d.code, d.name, d.aisle || null, d.rack || null, d.shelf || null, d.bin || null, d.temperatureMin ?? null, d.temperatureMax ?? null, d.capacity ?? null])).rows[0];
      await audit(req.user.sub, 'directory_entry_saved', kind, item.id, { code: d.code });
      res.status(201).json({ item });
    } catch (e) { return fail(res, e?.code === '23505' ? 409 : 500, e?.code === '23505' ? 'DIRECTORY_CODE_EXISTS' : 'DIRECTORY_WRITE_FAILED'); }
  });

  app.patch('/api/db/directories/:kind/:id', ...admin, async (req, res) => {
    const kind = String(req.params.kind);
    const config = directoryColumns[kind];
    if (!config) return fail(res, 404, 'UNKNOWN_DIRECTORY');
    if (!uuid.safeParse(req.params.id).success) return fail(res, 400, 'INVALID_DIRECTORY_ID');
    const parsed = directorySchemas[kind].partial().safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_DIRECTORY_ENTRY');
    const fields = Object.entries(parsed.data).filter(([key]) => config.columns[key]);
    if (!fields.length) return fail(res, 400, 'INVALID_DIRECTORY_UPDATE');
    try {
      const sets = fields.map(([key], i) => `${config.columns[key]}=$${i + 2}`).join(',');
      const values = [req.params.id, ...fields.map(([key, value]) => normalizeDirectoryValue(key, value))];
      const result = await query(`UPDATE ${config.table} SET ${sets} WHERE id=$1 RETURNING *`, values);
      if (!result.rowCount) return fail(res, 404, 'DIRECTORY_ENTRY_NOT_FOUND');
      await audit(req.user.sub, 'directory_entry_updated', kind, req.params.id, { fields: fields.map(([key]) => key) });
      res.json({ item: result.rows[0] });
    } catch (e) {
      return fail(res, e?.code === '23505' ? 409 : e?.code === '23503' ? 409 : 500,
        e?.code === '23505' ? 'DIRECTORY_CODE_EXISTS' : e?.code === '23503' ? 'DIRECTORY_IN_USE' : 'DIRECTORY_UPDATE_FAILED');
    }
  });

  // A directory entry is only deletable when nothing references it. This keeps
  // historical product, price, stock and batch records intact.
  const directoryUsageChecks = {
    categories: ['SELECT 1 FROM products WHERE category_id=$1 LIMIT 1', 'SELECT 1 FROM categories WHERE parent_id=$1 LIMIT 1'],
    units: [
      'SELECT 1 FROM product_units WHERE unit_id=$1 LIMIT 1',
      "SELECT 1 FROM product_units pu JOIN units u ON u.id=$1 WHERE upper(pu.unit_code) IN (upper(u.code),upper(u.name)) LIMIT 1",
      "SELECT 1 FROM products p JOIN units u ON u.id=$1 WHERE upper(p.unit) IN (upper(u.code),upper(u.name)) LIMIT 1",
      "SELECT 1 FROM barcodes b JOIN units u ON u.id=$1 WHERE upper(b.unit_code) IN (upper(u.code),upper(u.name)) LIMIT 1",
      "SELECT 1 FROM units WHERE id=$1 AND code IN ('PIECE','BASE') LIMIT 1",
    ],
    countries: ['SELECT 1 FROM products WHERE country_id=$1 LIMIT 1', 'SELECT 1 FROM brands WHERE country_id=$1 LIMIT 1', 'SELECT 1 FROM manufacturers WHERE country_id=$1 LIMIT 1', 'SELECT 1 FROM batches WHERE origin_country_id=$1 LIMIT 1'],
    brands: ['SELECT 1 FROM products WHERE brand_id=$1 LIMIT 1'],
    manufacturers: ['SELECT 1 FROM products WHERE manufacturer_id=$1 LIMIT 1'],
    attributes: ['SELECT 1 FROM attribute_values WHERE attribute_id=$1 LIMIT 1'],
    attributeValues: ['SELECT 1 FROM variant_attribute_values WHERE attribute_value_id=$1 LIMIT 1'],
    priceLists: ['SELECT 1 FROM product_prices WHERE price_list_id=$1 LIMIT 1'],
    warehouses: ['SELECT 1 FROM stock_balances WHERE warehouse_id=$1 LIMIT 1', 'SELECT 1 FROM batches WHERE warehouse_id=$1 LIMIT 1', 'SELECT 1 FROM purchase_orders WHERE warehouse_id=$1 LIMIT 1', 'SELECT 1 FROM sales_orders WHERE warehouse_id=$1 LIMIT 1'],
    locations: ['SELECT 1 FROM batches WHERE location_id=$1 LIMIT 1', 'SELECT 1 FROM stock_balances WHERE location_id=$1 LIMIT 1', 'SELECT 1 FROM serial_numbers WHERE location_id=$1 LIMIT 1', 'SELECT 1 FROM inventory_transactions WHERE location_id=$1 LIMIT 1'],
    alertRules: [], customFields: [],
  };

  app.delete('/api/db/directories/:kind/:id', ...admin, async (req, res) => {
    const kind = String(req.params.kind);
    const config = directoryColumns[kind];
    if (!config) return fail(res, 404, 'UNKNOWN_DIRECTORY');
    if (!uuid.safeParse(req.params.id).success) return fail(res, 400, 'INVALID_DIRECTORY_ID');
    try {
      for (const sql of directoryUsageChecks[kind] || []) {
        const used = await query(sql, [req.params.id]);
        if (used.rows.length) return fail(res, 409, 'DIRECTORY_IN_USE');
      }
      const result = await query(`DELETE FROM ${config.table} WHERE id=$1 RETURNING id`, [req.params.id]);
      if (!result.rowCount) return fail(res, 404, 'DIRECTORY_ENTRY_NOT_FOUND');
      await audit(req.user.sub, 'directory_entry_deleted', kind, req.params.id, { kind });
      res.json({ deleted: true, id: req.params.id });
    } catch (e) {
      return fail(res, e?.code === '23503' ? 409 : 500, e?.code === '23503' ? 'DIRECTORY_IN_USE' : 'DIRECTORY_DELETE_FAILED');
    }
  });

  // -------------------------------------------------------------------------
  // Product images — stored on disk and served publicly by generated name
  // -------------------------------------------------------------------------
  const uploadDir = path.resolve(process.cwd(), 'storage', 'uploads');
  const imageExtensions = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };

  app.get('/uploads/:name', async (req, res) => {
    const name = String(req.params.name || '');
    if (!/^[a-f0-9-]{36}\.(png|jpg|jpeg|webp|gif)$/i.test(name)) return fail(res, 400, 'INVALID_IMAGE_NAME');
    try {
      const file = await fs.readFile(path.join(uploadDir, name));
      const ext = path.extname(name).toLowerCase();
      res.setHeader('Content-Type', ext === '.png' ? 'image/png' : ext === '.gif' ? 'image/gif' : ext === '.webp' ? 'image/webp' : 'image/jpeg');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.send(file);
    } catch { return fail(res, 404, 'IMAGE_NOT_FOUND'); }
  });

  app.post('/api/db/uploads', ...[auth, allow('admin', 'warehouse', 'sales')], async (req, res) => {
    const parsed = z.object({ fileName: z.string().trim().min(1).max(200), dataUrl: z.string().min(20).max(7_000_000) }).strict().safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_UPLOAD');
    const match = /^data:(image\/(?:png|jpe?g|webp|gif));base64,([A-Za-z0-9+/=\r\n]+)$/i.exec(parsed.data.dataUrl);
    if (!match) return fail(res, 400, 'UNSUPPORTED_IMAGE_TYPE');
    const ext = imageExtensions[match[1].toLowerCase()];
    if (!ext) return fail(res, 400, 'UNSUPPORTED_IMAGE_TYPE');
    const buffer = Buffer.from(match[2].replace(/\s/g, ''), 'base64');
    if (!buffer.length || buffer.length > 4 * 1024 * 1024) return fail(res, 400, 'IMAGE_TOO_LARGE');
    const name = `${randomUUID()}.${ext}`;
    try {
      await fs.mkdir(uploadDir, { recursive: true });
      await fs.writeFile(path.join(uploadDir, name), buffer);
      await audit(req.user.sub, 'image_uploaded', 'upload', randomUUID(), { fileName: parsed.data.fileName, storedName: name, bytes: buffer.length });
      res.status(201).json({ item: { url: `/uploads/${name}`, fileName: parsed.data.fileName, bytes: buffer.length } });
    } catch { return fail(res, 500, 'IMAGE_SAVE_FAILED'); }
  });

  // -------------------------------------------------------------------------
  // Full product creation: type, category, units, colours, size, materials,
  // shape, pricing, tracking flags and product images in one transaction
  // -------------------------------------------------------------------------
  const fullProductSchema = z.object({
    sku: z.string().trim().min(1).max(80),
    name: z.string().trim().min(1).max(250),
    nameEn: z.string().max(250).optional(), shortName: z.string().max(120).optional(),
    productType: z.enum(['medicine', 'consumable', 'device', 'asset', 'service', 'accessory', 'measure']).optional(),
    itemType: z.enum(['stock', 'service', 'asset', 'accessory', 'consumable', 'measure']).optional(),
    categoryId: uuid.nullable().optional(), brandId: uuid.nullable().optional(),
    countryId: uuid.nullable().optional(), manufacturerId: uuid.nullable().optional(),
    barcode: z.string().trim().max(80).optional(),
    colors: z.array(z.string().max(80)).max(20).optional(),
    colorValueIds: z.array(uuid).max(20).optional(),
    size: z.string().max(80).optional(),
    sizeValueId: uuid.optional(),
    materials: z.array(z.string().max(80)).max(20).optional(),
    materialValueIds: z.array(uuid).max(20).optional(),
    shape: z.string().max(80).optional(),
    shapeValueId: uuid.optional(),
    baseUnitLabel: z.string().max(80).optional(),
    baseUnitId: uuid.optional(),
    saleUnitId: uuid.optional(),
    purchaseUnitId: uuid.optional(),
    saleUnitCode: z.string().trim().max(40).optional(),
    saleUnitLabel: z.string().max(80).optional(),
    saleUnitConversion: z.number().positive().optional(),
    purchaseUnitCode: z.string().trim().max(40).optional(),
    purchaseUnitConversion: z.number().positive().optional(),
    price: z.number().nonnegative().nullable().optional(),
    purchaseCost: z.number().nonnegative().nullable().optional(),
    minSalePrice: z.number().nonnegative().nullable().optional(),
    taxRate: z.number().nonnegative().max(100).optional(),
    minStock: z.number().nonnegative().optional(), reorderPoint: z.number().nonnegative().optional(),
    requiresBatch: z.boolean().optional(), requiresExpiry: z.boolean().optional(),
    requiresSerial: z.boolean().optional(), requiresWarranty: z.boolean().optional(),
    description: z.string().max(4000).optional(),
    registrationNo: z.string().max(120).optional(), regulator: z.string().max(120).optional(),
    registrationStatus: z.enum(['unverified', 'verified', 'expired', 'rejected']).optional(),
    registrationExpiry: z.string().date().nullable().optional(),
    rxRequired: z.boolean().optional(),
    controlledSchedule: z.enum(['none', 'controlled', 'narcotic', 'psychotropic']).optional(),
    deviceClass: z.enum(['I', 'IIa', 'IIb', 'III', 'IVD']).nullable().optional(),
    udiDi: z.string().trim().max(120).nullable().optional(),
    leafletRequired: z.boolean().optional(),
    warnings: z.string().max(2000).nullable().optional(),
    mainImage: z.string().max(500).nullable().optional(),
    images: z.array(z.string().max(500)).max(20).optional(),
  }).strict();

  // Shared transaction body used by both the manual and the smart creation
  // routes. Product types, fields and rules live in the database, so this
  // function never branches on a product type.
  const createProductRecord = async (c, d, actorId, action, options = {}) => {
        // A numeric GTIN is never accepted with a bad check digit. Internal,
        // QR and Code128 identifiers are intentionally unaffected.
        if (d.barcode && /^(\d{8}|\d{12,14})$/.test(d.barcode) && !isGtinValid(d.barcode)) {
          throw Object.assign(new Error('INVALID_GTIN'), { status: 400 });
        }
        if (d.udiDi && /^(\d{8}|\d{12,14})$/.test(d.udiDi) && !isGtinValid(d.udiDi)) {
          throw Object.assign(new Error('INVALID_UDI_DI'), { status: 400 });
        }
        if (d.deviceClass && !d.udiDi) {
          throw Object.assign(new Error('DEVICE_UDI_REQUIRED'), { status: 400 });
        }
        const dup = await c.query('SELECT id FROM products WHERE sku=$1', [d.sku.toUpperCase()]);
        if (dup.rowCount) throw Object.assign(new Error('SKU_EXISTS'), { status: 409 });

        // Every attribute value and unit on a product must come from a lookup
        // directory entry; free-text values are rejected, not silently created.
        const invalidValue = () => Object.assign(new Error('INVALID_ATTRIBUTE_VALUE'), { status: 400 });
        const lookupValues = async (attrCode, ids, labels) => {
          if (ids && ids.length) {
            const r = await c.query(`SELECT av.id, av.label FROM attribute_values av JOIN attributes a ON a.id=av.attribute_id
              WHERE a.code=$1 AND av.active=true AND av.id=ANY($2::uuid[])`, [attrCode, ids]);
            if (r.rows.length !== ids.length) throw invalidValue();
            return { ids, labels: r.rows.map((x) => x.label) };
          }
          if (labels && labels.length) {
            const r = await c.query(`SELECT av.id, av.label FROM attribute_values av JOIN attributes a ON a.id=av.attribute_id
              WHERE a.code=$1 AND av.active=true AND (av.value=ANY($2) OR av.label=ANY($2))`, [attrCode, labels]);
            if (r.rows.length !== labels.length) throw invalidValue();
            return { ids: r.rows.map((x) => x.id), labels: r.rows.map((x) => x.label) };
          }
          return { ids: [], labels: [] };
        };
        const lookupOne = async (attrCode, id, label) => {
          if (!id && !label) return null;
          const r = id
            ? await c.query(`SELECT av.id, av.label FROM attribute_values av JOIN attributes a ON a.id=av.attribute_id
                WHERE a.code=$1 AND av.active=true AND av.id=$2`, [attrCode, id])
            : await c.query(`SELECT av.id, av.label FROM attribute_values av JOIN attributes a ON a.id=av.attribute_id
                WHERE a.code=$1 AND av.active=true AND (av.value=$2 OR av.label=$2) LIMIT 1`, [attrCode, label]);
          if (!r.rows.length) throw invalidValue();
          return r.rows[0];
        };
        const lookupUnit = async (id, code, label) => {
          const r = id
            ? await c.query('SELECT * FROM units WHERE id=$1 AND active=true', [id])
            : code
              ? await c.query('SELECT * FROM units WHERE upper(code)=upper($1) AND active=true', [code])
              : label
                ? await c.query('SELECT * FROM units WHERE (name=$1 OR code=$1) AND active=true LIMIT 1', [label])
                : await c.query("SELECT * FROM units WHERE code='PIECE' AND active=true LIMIT 1");
          if (!r.rows.length) throw Object.assign(new Error('INVALID_UNIT'), { status: 400 });
          return r.rows[0];
        };
        const colorValues = await lookupValues('COLOR', d.colorValueIds, d.colors);
        const materialValues = await lookupValues('MATERIAL', d.materialValueIds, d.materials);
        const sizeValue = await lookupOne('SIZE', d.sizeValueId, d.size);
        const shapeValue = await lookupOne('SHAPE', d.shapeValueId, d.shape);
        const baseUnit = await lookupUnit(d.baseUnitId, null, d.baseUnitLabel);
        const saleUnit = d.saleUnitId || d.saleUnitCode ? await lookupUnit(d.saleUnitId, d.saleUnitCode, null) : null;
        const purchaseUnit = d.purchaseUnitId || d.purchaseUnitCode ? await lookupUnit(d.purchaseUnitId, d.purchaseUnitCode, null) : null;
        const colors = colorValues.labels.join('، ') || null;
        const materials = materialValues.labels.join('، ') || null;
        const priceList = (await c.query("SELECT id FROM price_lists WHERE code='BASE' LIMIT 1")).rows[0] || null;
        const specs = {
          source: options.profileCode ? 'smart_form' : 'phase1_form', purchase_cost: d.purchaseCost ?? null,
          color_value_ids: colorValues.ids, material_value_ids: materialValues.ids,
          size_value_id: sizeValue?.id || null, shape_value_id: shapeValue?.id || null,
          base_unit_id: baseUnit.id, sale_unit_id: saleUnit?.id || null, purchase_unit_id: purchaseUnit?.id || null,
        };
        if (options.profileCode) {
          specs.profile_code = options.profileCode;
          specs.profile_values = options.profileValues || {};
        }
        const p = (await c.query(`INSERT INTO products(
            sku,name,name_en,short_name,product_type,item_type,category_id,brand_id,country_id,manufacturer_id,
            barcode,color,size_label,material,shape,description,registration_no,regulator,registration_status,
            registration_expiry,rx_required,controlled_schedule,device_class,udi_di,leaflet_required,warnings,images,main_image,
            tax_rate,min_stock,reorder_point,requires_batch,requires_expiry,requires_serial,requires_warranty,unit,technical_specs)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,
                 $21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33,$34,$35,$36,$37) RETURNING *`, [
          d.sku.toUpperCase(), d.name, d.nameEn || null, d.shortName || null,
          d.productType || 'consumable', d.itemType || 'stock', d.categoryId || null, d.brandId || null,
          d.countryId || null, d.manufacturerId || null, d.barcode || null, colors, sizeValue?.label || null,
          materials, shapeValue?.label || null, d.description || null, d.registrationNo || null, d.regulator || null,
          d.registrationStatus || 'unverified', d.registrationExpiry || null, d.rxRequired ?? false,
          d.controlledSchedule || 'none', d.deviceClass || null, d.udiDi || null,
          d.leafletRequired ?? false, d.warnings || null,
          JSON.stringify(d.images || []), d.mainImage || null, d.taxRate ?? 0, d.minStock ?? 0,
          d.reorderPoint ?? 0, d.requiresBatch ?? true, d.requiresExpiry ?? false,
          d.requiresSerial ?? false, d.requiresWarranty ?? false,
          saleUnit?.code || baseUnit.code, JSON.stringify(specs)
        ])).rows[0];

        await c.query(`INSERT INTO product_units(product_id,unit_id,unit_code,unit_label,conversion_to_base,is_base_unit,allow_purchase,allow_sale,is_purchase_unit,is_sale_unit)
          VALUES($1,$2,'BASE',$3,1,true,true,true,true,true)
          ON CONFLICT(product_id,unit_code) DO UPDATE SET unit_id=EXCLUDED.unit_id,unit_label=EXCLUDED.unit_label,is_base_unit=true,is_sale_unit=true`,
          [p.id, baseUnit.id, baseUnit.name]);

        if (saleUnit && saleUnit.code !== 'BASE' && saleUnit.id !== baseUnit.id) {
          await c.query(`INSERT INTO product_units(product_id,unit_id,unit_code,unit_label,conversion_to_base,is_sale_unit,allow_sale,decimals)
            VALUES($1,$2,$3,$4,$5,true,true,$6)
            ON CONFLICT(product_id,unit_code) DO UPDATE SET unit_id=EXCLUDED.unit_id,unit_label=EXCLUDED.unit_label,conversion_to_base=EXCLUDED.conversion_to_base,is_sale_unit=true,allow_sale=true`,
            [p.id, saleUnit.id, saleUnit.code, saleUnit.name, d.saleUnitConversion ?? Number(saleUnit.factor_to_base), Number(saleUnit.decimals) || 0]);
        }
        if (purchaseUnit && purchaseUnit.code !== 'BASE' && purchaseUnit.id !== baseUnit.id && purchaseUnit.code !== saleUnit?.code) {
          await c.query(`INSERT INTO product_units(product_id,unit_id,unit_code,unit_label,conversion_to_base,is_purchase_unit,allow_purchase,decimals)
            VALUES($1,$2,$3,$4,$5,true,true,$6)
            ON CONFLICT(product_id,unit_code) DO UPDATE SET unit_id=EXCLUDED.unit_id,unit_label=EXCLUDED.unit_label,conversion_to_base=EXCLUDED.conversion_to_base,is_purchase_unit=true,allow_purchase=true`,
            [p.id, purchaseUnit.id, purchaseUnit.code, purchaseUnit.name, d.purchaseUnitConversion ?? Number(purchaseUnit.factor_to_base), Number(purchaseUnit.decimals) || 0]);
        }
        if (d.price !== undefined && d.price !== null) {
          await c.query('INSERT INTO product_prices(product_id,price_list_id,price,tax_rate,min_sale_price) VALUES($1,$2,$3,$4,$5)',
            [p.id, priceList?.id || null, d.price, d.taxRate ?? 0, d.minSalePrice || null]);
        }
        // Keep the selected directory values as real relational links too, so
        // the product detail view shows them as attributes rather than text.
        const attributeIds = [...new Set([...colorValues.ids, ...materialValues.ids,
          ...(sizeValue ? [sizeValue.id] : []), ...(shapeValue ? [shapeValue.id] : []),
          ...(options.extraAttributeIds || [])])];
        if (attributeIds.length) {
          const variantSku = `${d.sku}-MAIN`;
          const v = (await c.query(`INSERT INTO product_variants(product_id,sku,name,sale_price,purchase_cost,min_stock,reorder_point,custom_fields)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
            [p.id, variantSku, d.name, d.price ?? null, d.purchaseCost ?? null, d.minStock ?? 0, d.reorderPoint ?? 0, JSON.stringify(specs)])).rows[0];
          for (const avId of attributeIds) {
            await c.query('INSERT INTO variant_attribute_values(variant_id,attribute_value_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [v.id, avId]);
          }
        }
        if (d.barcode) {
          await c.query("INSERT INTO barcodes(entity_type,entity_id,barcode,barcode_type,is_primary) VALUES('product',$1,$2,'ean13',true) ON CONFLICT(barcode) DO NOTHING", [p.id, d.barcode]);
        }
        await c.query('INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5)',
          [actorId, action, 'product', p.id, { sku: d.sku, profileCode: options.profileCode || null, images: (d.images || []).length + (d.mainImage ? 1 : 0), batchId: options.batchId || null }]);
        return p;
  };

  app.post('/api/db/products/full', ...admin, async (req, res) => {
    const parsed = fullProductSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_PRODUCT_PAYLOAD');
    try {
      const product = await withTransaction((c) => createProductRecord(c, parsed.data, req.user.sub, 'product_created_full'));
      res.status(201).json({ product });
    } catch (e) {
      if (e?.status) return fail(res, e.status, e.message);
      return fail(res, e?.code === '23505' ? 409 : 500, e?.code === '23505' ? 'SKU_OR_BARCODE_EXISTS' : 'PRODUCT_CREATE_FAILED');
    }
  });

  // -------------------------------------------------------------------------
  // Product profiles: editable field sets, defaults and rules per product type
  // -------------------------------------------------------------------------
  const profileSchema = z.object({
    code: z.string().trim().min(1).max(40).regex(/^[A-Z0-9_-]+$/),
    name: z.string().trim().min(1).max(160),
    nameEn: z.string().max(160).optional(),
    productType: z.enum(['medicine', 'consumable', 'device', 'asset', 'service', 'accessory', 'measure']),
    displayGroup: z.string().trim().min(1).max(80).optional(),
    icon: z.string().max(60).optional(), description: z.string().max(800).optional(),
    sortOrder: z.number().int().optional(), defaults: z.record(z.any()).optional(),
    rules: z.record(z.any()).optional(), active: z.boolean().optional(),
  }).strict();

  const profileFieldSchema = z.object({
    code: z.string().trim().min(1).max(60).regex(/^[A-Z0-9_]+$/),
    label: z.string().trim().min(1).max(120), labelEn: z.string().max(120).optional(),
    inputType: z.enum(['text', 'number', 'boolean', 'date', 'select', 'multi_select', 'attribute', 'unit', 'dimension']).optional(),
    source: z.enum(['attribute', 'unit', 'custom', 'system']).optional(),
    attributeCode: z.string().max(40).nullable().optional(), unitCode: z.string().max(40).nullable().optional(),
    options: z.array(z.any()).optional(), defaultValue: z.any().optional(),
    required: z.boolean().optional(), display: z.boolean().optional(),
    displaySection: z.string().max(80).optional(), helpText: z.string().max(500).optional(),
    sortOrder: z.number().int().optional(), active: z.boolean().optional(),
  }).strict();

  const profileRuleSchema = z.object({
    code: z.string().trim().min(1).max(60).regex(/^[A-Z0-9_]+$/),
    name: z.string().max(120).optional(), config: z.record(z.any()).optional(),
    active: z.boolean().optional(), sortOrder: z.number().int().optional(),
  }).strict();

  const loadProfileBundle = async (where, param) => {
    const p = (await query(`SELECT p.*, (SELECT count(*)::int FROM products pr WHERE pr.profile_id=p.id) AS product_count
      FROM product_profiles p WHERE ${where} ORDER BY p.sort_order,p.code`, [param])).rows[0];
    if (!p) return null;
    const [fields, rules] = await Promise.all([
      query('SELECT * FROM profile_fields WHERE profile_id=$1 ORDER BY sort_order,code', [p.id]),
      query('SELECT * FROM profile_rules WHERE profile_id=$1 ORDER BY sort_order,code', [p.id]),
    ]);
    return { ...p, fields: fields.rows, rules: rules.rows };
  };

  app.get('/api/db/product-profiles', ...readAll, async (_req, res) => {
    try {
      const profiles = (await query(`SELECT p.*, (SELECT count(*)::int FROM products pr WHERE pr.profile_id=p.id) AS product_count
        FROM product_profiles p ORDER BY p.sort_order,p.code`)).rows;
      const [fields, rules] = await Promise.all([
        query('SELECT * FROM profile_fields ORDER BY profile_id,sort_order,code'),
        query('SELECT * FROM profile_rules ORDER BY profile_id,sort_order,code'),
      ]);
      res.json({ profiles: profiles.map((p) => ({
        ...p, fields: fields.rows.filter((f) => f.profile_id === p.id),
        rules: rules.rows.filter((r) => r.profile_id === p.id),
      })) });
    } catch { return fail(res, 500, 'PROFILES_QUERY_FAILED'); }
  });

  app.get('/api/db/product-profiles/:code', ...readAll, async (req, res) => {
    try {
      const profile = await loadProfileBundle('p.code=$1', String(req.params.code).toUpperCase());
      if (!profile) return fail(res, 404, 'PROFILE_NOT_FOUND');
      res.json({ profile });
    } catch { return fail(res, 500, 'PROFILE_QUERY_FAILED'); }
  });

  app.post('/api/db/product-profiles', ...admin, async (req, res) => {
    const parsed = profileSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_PROFILE_PAYLOAD');
    const d = parsed.data;
    try {
      const profile = await withTransaction(async (c) => {
        const p = (await c.query(`INSERT INTO product_profiles(code,name,name_en,product_type,display_group,icon,description,sort_order,defaults,rules,active)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
          ON CONFLICT(code) DO UPDATE SET name=EXCLUDED.name,name_en=EXCLUDED.name_en,
            product_type=EXCLUDED.product_type,display_group=EXCLUDED.display_group,icon=EXCLUDED.icon,
            description=EXCLUDED.description,sort_order=EXCLUDED.sort_order,defaults=EXCLUDED.defaults,
            rules=EXCLUDED.rules,active=EXCLUDED.active,updated_at=now() RETURNING *`,
          [d.code, d.name, d.nameEn || null, d.productType, d.displayGroup || 'عام', d.icon || null,
           d.description || null, d.sortOrder ?? 0, JSON.stringify(d.defaults || {}), JSON.stringify(d.rules || {}), d.active ?? true])).rows[0];
        await c.query('INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5)',
          [req.user.sub, 'product_profile_saved', 'product_profile', p.id, { code: p.code }]);
        return p;
      });
      res.status(201).json({ profile });
    } catch (e) { return fail(res, e?.status || 500, e?.status ? e.message : 'PROFILE_SAVE_FAILED'); }
  });

  app.delete('/api/db/product-profiles/:id', ...admin, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return fail(res, 400, 'INVALID_PROFILE_ID');
    try {
      const used = await query('SELECT 1 FROM products WHERE profile_id=$1 LIMIT 1', [req.params.id]);
      if (used.rowCount) return fail(res, 409, 'PROFILE_IN_USE');
      const r = await query('DELETE FROM product_profiles WHERE id=$1 RETURNING id', [req.params.id]);
      if (!r.rowCount) return fail(res, 404, 'PROFILE_NOT_FOUND');
      await audit(req.user.sub, 'product_profile_deleted', 'product_profile', req.params.id, {});
      res.json({ deleted: true, id: req.params.id });
    } catch (e) { return fail(res, e?.code === '23503' ? 409 : 500, e?.code === '23503' ? 'PROFILE_IN_USE' : 'PROFILE_DELETE_FAILED'); }
  });

  app.post('/api/db/product-profiles/:id/fields', ...admin, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return fail(res, 400, 'INVALID_PROFILE_ID');
    const parsed = profileFieldSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_PROFILE_FIELD');
    const d = parsed.data;
    if ((d.source === 'attribute' && !d.attributeCode) || (d.source === 'unit' && !d.unitCode))
      return fail(res, 400, 'INVALID_PROFILE_FIELD_SOURCE');
    try {
      const exists = await query('SELECT 1 FROM product_profiles WHERE id=$1', [req.params.id]);
      if (!exists.rowCount) return fail(res, 404, 'PROFILE_NOT_FOUND');
      const field = (await query(`INSERT INTO profile_fields(profile_id,code,label,label_en,input_type,source,attribute_code,unit_code,
          options,default_value,required,display,display_section,help_text,sort_order,active)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
        ON CONFLICT(profile_id,code) DO UPDATE SET label=EXCLUDED.label,label_en=EXCLUDED.label_en,
          input_type=EXCLUDED.input_type,source=EXCLUDED.source,attribute_code=EXCLUDED.attribute_code,
          unit_code=EXCLUDED.unit_code,options=EXCLUDED.options,default_value=EXCLUDED.default_value,
          required=EXCLUDED.required,display=EXCLUDED.display,display_section=EXCLUDED.display_section,
          help_text=EXCLUDED.help_text,sort_order=EXCLUDED.sort_order,active=EXCLUDED.active RETURNING *`,
        [req.params.id, d.code, d.label, d.labelEn || null, d.inputType || 'text', d.source || 'custom',
         d.attributeCode || null, d.unitCode || null, JSON.stringify(d.options || []),
         d.defaultValue === undefined ? null : JSON.stringify(d.defaultValue), d.required ?? false,
         d.display ?? true, d.displaySection || 'المواصفات', d.helpText || null, d.sortOrder ?? 0, d.active ?? true])).rows[0];
      await audit(req.user.sub, 'profile_field_saved', 'profile_field', field.id, { profileId: req.params.id, code: d.code });
      res.status(201).json({ field });
    } catch (e) { return fail(res, e?.status || 500, e?.status ? e.message : 'PROFILE_FIELD_SAVE_FAILED'); }
  });

  app.patch('/api/db/profile-fields/:id', ...admin, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return fail(res, 400, 'INVALID_FIELD_ID');
    const parsed = profileFieldSchema.partial().safeParse(req.body);
    if (!parsed.success || !Object.keys(parsed.data).length) return fail(res, 400, 'INVALID_PROFILE_FIELD_UPDATE');
    const map = { labelEn: 'label_en', inputType: 'input_type', attributeCode: 'attribute_code', unitCode: 'unit_code',
      defaultValue: 'default_value', displaySection: 'display_section', helpText: 'help_text', sortOrder: 'sort_order' };
    const sets = []; const values = [];
    for (const [key, value] of Object.entries(parsed.data)) {
      const col = map[key] || key;
      sets.push(`${col}=$${values.length + 2}`);
      values.push(['options', 'defaultValue'].includes(key) ? JSON.stringify(value ?? null) : value);
    }
    try {
      const field = (await query(`UPDATE profile_fields SET ${sets.join(',')} WHERE id=$1 RETURNING *`, [req.params.id, ...values])).rows[0];
      if (!field) return fail(res, 404, 'FIELD_NOT_FOUND');
      await audit(req.user.sub, 'profile_field_updated', 'profile_field', req.params.id, { fields: Object.keys(parsed.data) });
      res.json({ field });
    } catch (e) { return fail(res, e?.code === '23505' ? 409 : 500, e?.code === '23505' ? 'PROFILE_FIELD_CODE_EXISTS' : 'PROFILE_FIELD_UPDATE_FAILED'); }
  });

  app.delete('/api/db/profile-fields/:id', ...admin, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return fail(res, 400, 'INVALID_FIELD_ID');
    try {
      const r = await query('DELETE FROM profile_fields WHERE id=$1 RETURNING id', [req.params.id]);
      if (!r.rowCount) return fail(res, 404, 'FIELD_NOT_FOUND');
      await audit(req.user.sub, 'profile_field_deleted', 'profile_field', req.params.id, {});
      res.json({ deleted: true, id: req.params.id });
    } catch { return fail(res, 500, 'PROFILE_FIELD_DELETE_FAILED'); }
  });

  app.post('/api/db/product-profiles/:id/rules', ...admin, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return fail(res, 400, 'INVALID_PROFILE_ID');
    const parsed = profileRuleSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_PROFILE_RULE');
    const d = parsed.data;
    try {
      const rule = (await query(`INSERT INTO profile_rules(profile_id,code,name,config,active,sort_order)
        VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(profile_id,code) DO UPDATE SET name=EXCLUDED.name,
          config=EXCLUDED.config,active=EXCLUDED.active,sort_order=EXCLUDED.sort_order RETURNING *`,
        [req.params.id, d.code, d.name || null, JSON.stringify(d.config || {}), d.active ?? true, d.sortOrder ?? 0])).rows[0];
      await audit(req.user.sub, 'profile_rule_saved', 'profile_rule', rule.id, { profileId: req.params.id, code: d.code });
      res.status(201).json({ rule });
    } catch { return fail(res, 500, 'PROFILE_RULE_SAVE_FAILED'); }
  });

  app.delete('/api/db/profile-rules/:id', ...admin, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return fail(res, 400, 'INVALID_RULE_ID');
    try {
      const r = await query('DELETE FROM profile_rules WHERE id=$1 RETURNING id', [req.params.id]);
      if (!r.rowCount) return fail(res, 404, 'RULE_NOT_FOUND');
      await audit(req.user.sub, 'profile_rule_deleted', 'profile_rule', req.params.id, {});
      res.json({ deleted: true, id: req.params.id });
    } catch { return fail(res, 500, 'PROFILE_RULE_DELETE_FAILED'); }
  });

  const enrichmentAttributeSchema = z.object({
    code: z.string().trim().min(1).max(80),
    label: z.string().trim().min(1).max(160),
    labelEn: z.string().trim().max(160).nullable().optional(),
    value: z.any().optional(), valueLabel: z.string().trim().max(200).nullable().optional(),
    unit: z.string().trim().max(60).nullable().optional(),
    source: z.enum(['manual', 'enrichment']).default('enrichment'),
    confidence: z.number().min(0).max(1).nullable().optional(),
    active: z.boolean().default(true),
  });
  const smartProductSchema = fullProductSchema.extend({
    profileCode: z.string().trim().min(1).max(40),
    values: z.record(z.any()).optional(),
    enrichmentCode: z.string().trim().max(60).optional(),
    customAttributes: z.array(enrichmentAttributeSchema).max(40).optional(),
  });

  const resolveSmartValue = async (c, field, raw) => {
    if (raw === undefined || raw === null || raw === '') return null;
    const many = field.input_type === 'multi_select';
    const items = many ? (Array.isArray(raw) ? raw : [raw]) : [raw];
    const resolved = [];
    for (const item of items) {
      if (field.source === 'attribute') {
        const r = await c.query(`SELECT av.id, av.value, av.label, av.label_en FROM attribute_values av
          JOIN attributes a ON a.id=av.attribute_id
          WHERE a.code=$1 AND av.active=true AND (av.id::text=$2 OR av.value=$2 OR av.label=$2 OR av.label_en=$2) LIMIT 1`,
          [field.attribute_code, String(item)]);
        if (!r.rows.length) throw Object.assign(new Error('INVALID_PROFILE_VALUE'), { status: 400 });
        resolved.push(r.rows[0]);
      } else if (field.source === 'unit') {
        const r = await c.query('SELECT id,code,name FROM units WHERE active=true AND (id::text=$1 OR upper(code)=upper($1) OR name=$1) LIMIT 1', [String(item)]);
        if (!r.rows.length) throw Object.assign(new Error('INVALID_PROFILE_UNIT'), { status: 400 });
        resolved.push(r.rows[0]);
      } else resolved.push(item);
    }
    if (many) return resolved;
    return resolved[0] ?? null;
  };

  const applyProfileDefaults = (data, profile, rules) => {
    const out = { ...data, productType: data.productType || profile.product_type };
    const defaults = { ...(profile.defaults || {}), ...(profile.rules || {}) };
    for (const rule of rules) {
      if (rule.active === false) continue;
      const value = rule.config?.value;
      if (value !== undefined) defaults[rule.code] = value;
    }
    const flags = { requiresBatch: 'requiresBatch', requiresExpiry: 'requiresExpiry',
      requiresSerial: 'requiresSerial', requiresWarranty: 'requiresWarranty' };
    for (const [key, target] of Object.entries(flags)) {
      if (out[target] === undefined && defaults[key] !== undefined) out[target] = !!defaults[key];
    }
    return out;
  };

  app.post('/api/db/products/smart', ...admin, async (req, res) => {
    const parsed = smartProductSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_SMART_PRODUCT_PAYLOAD');
    const d = parsed.data;
    try {
      const result = await withTransaction(async (c) => {
        const profile = (await c.query('SELECT * FROM product_profiles WHERE code=$1 AND active=true', [d.profileCode.toUpperCase()])).rows[0];
        if (!profile) throw Object.assign(new Error('PROFILE_NOT_FOUND'), { status: 404 });
        const fields = (await c.query('SELECT * FROM profile_fields WHERE profile_id=$1 AND active=true ORDER BY sort_order,code', [profile.id])).rows;
        const rules = (await c.query('SELECT * FROM profile_rules WHERE profile_id=$1 AND active=true', [profile.id])).rows;
        const data = applyProfileDefaults(d, profile, rules);
        const profileValues = {}; const profileLabels = {}; const extraAttributeIds = [];
        for (const field of fields) {
          const raw = d.values?.[field.code] !== undefined ? d.values[field.code] : field.default_value;
          const resolved = await resolveSmartValue(c, field, raw);
          const empty = resolved === null || (Array.isArray(resolved) && !resolved.length);
          if (field.required && empty) throw Object.assign(new Error(`REQUIRED_PROFILE_FIELD:${field.code}`), { status: 400 });
          if (empty) continue;
          const idValue = Array.isArray(resolved) ? resolved.map((x) => x.id ?? x) : (resolved.id ?? resolved);
          profileValues[field.code] = idValue;
          profileLabels[field.code] = Array.isArray(resolved)
            ? resolved.map((x) => x.label || x.name || String(x)).join('، ')
            : (resolved.label || resolved.name || (typeof resolved === 'object' ? JSON.stringify(resolved) : String(resolved)));
          if (field.source === 'attribute') {
            const ids = Array.isArray(resolved) ? resolved.map((x) => x.id) : [resolved.id];
            if (field.attribute_code === 'COLOR') data.colorValueIds = ids;
            else if (field.attribute_code === 'MATERIAL') data.materialValueIds = ids;
            else if (field.attribute_code === 'SIZE') data.sizeValueId = ids[0];
            else if (field.attribute_code === 'SHAPE') data.shapeValueId = ids[0];
            else extraAttributeIds.push(...ids);
          } else if (field.source === 'unit' && field.code === 'BASE_UNIT' && !data.baseUnitId) {
            data.baseUnitId = resolved.id;
          }
        }
        const product = await createProductRecord(c, data, req.user.sub, 'product_created_smart', {
          profileCode: profile.code, profileValues, extraAttributeIds,
        });
        await c.query('UPDATE products SET profile_id=$2, custom_fields=custom_fields||$3::jsonb WHERE id=$1',
          [product.id, profile.id, JSON.stringify({ profile_code: profile.code, profile_values: profileValues })]);
        for (const [code, value] of Object.entries(profileValues)) {
          const explicit = !!d.values && Object.prototype.hasOwnProperty.call(d.values, code);
          const source = explicit ? 'manual' : 'template_default';
          const status = explicit ? 'reviewed' : 'suggested';
          const rawText = explicit ? JSON.stringify(d.values[code]) : null;
          await c.query(`INSERT INTO product_profile_values
            (product_id,profile_id,field_code,value,value_label,source,confidence,verification_status,raw_value,updated_by)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(product_id,field_code) DO UPDATE SET
              value=EXCLUDED.value,value_label=EXCLUDED.value_label,source=EXCLUDED.source,
              confidence=EXCLUDED.confidence,verification_status=EXCLUDED.verification_status,
              raw_value=EXCLUDED.raw_value,updated_by=EXCLUDED.updated_by,updated_at=now()`,
            [product.id, profile.id, code, JSON.stringify(value), profileLabels[code] || null,
              source, explicit ? 1 : null, status, rawText, req.user.sub]);
        }
        for (const attr of d.customAttributes || []) {
          await c.query(`INSERT INTO product_custom_attributes
            (product_id,code,label,label_en,value,value_label,unit,source,confidence,active,created_by,updated_by)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11)
            ON CONFLICT(product_id,code) DO UPDATE SET label=EXCLUDED.label,label_en=EXCLUDED.label_en,
              value=EXCLUDED.value,value_label=EXCLUDED.value_label,unit=EXCLUDED.unit,
              source=EXCLUDED.source,confidence=EXCLUDED.confidence,active=EXCLUDED.active,
              updated_by=EXCLUDED.updated_by,updated_at=now()`,
          [product.id, attr.code, attr.label, attr.labelEn || null, JSON.stringify(attr.value ?? null),
            attr.valueLabel || null, attr.unit || null, attr.source || 'enrichment',
            (attr.confidence ?? Number(profile.confidence ?? 0.9)) || 0.9, attr.active !== false, req.user.sub]);
        }
        if (d.enrichmentCode) {
          const entry = (await c.query('SELECT * FROM product_knowledge_entries WHERE code=$1 AND active=true', [d.enrichmentCode.toUpperCase()])).rows[0];
          if (entry) {
            await c.query(`INSERT INTO product_enrichment_runs
              (product_id,input_name,profile_code,matched_code,suggestions,status,created_by,resolved_by,created_at,resolved_at)
              VALUES($1,$2,$3,$4,$5,'accepted',$6,$6,now(),now())`,
            [product.id, d.name, profile.code, entry.code,
              JSON.stringify({ profileValues, customAttributes: d.customAttributes || [] }), req.user.sub]);
          }
        }
        return { product, profile: { id: profile.id, code: profile.code, name: profile.name }, values: profileValues };
      });
      res.status(201).json(result);
    } catch (e) {
      if (e?.status) return fail(res, e.status, e.message);
      return fail(res, e?.code === '23505' ? 409 : 500,
        e?.code === '23505' ? 'SKU_OR_BARCODE_EXISTS' : 'SMART_PRODUCT_CREATE_FAILED');
    }
  });

  // -------------------------------------------------------------------------
  // Field-level provenance, editing and verification of profile values
  // -------------------------------------------------------------------------
  const provenanceSources = ['manual', 'import', 'enrichment', 'manufacturer_label', 'ifu', 'sds',
    'certificate', 'registration', 'manufacturer_site', 'catalog', 'other', 'legacy', 'suggestion', 'template_default'];
  const evidenceSourceTypes = ['manufacturer_label', 'ifu', 'sds', 'certificate', 'registration',
    'manufacturer_site', 'catalog', 'import', 'manual', 'other'];
  const verificationStates = ['confirmed', 'reviewed', 'suggested', 'conflicting', 'not_applicable', 'unknown'];
  const sourceTypeFor = (source) => evidenceSourceTypes.includes(source) ? source : 'catalog';

  const profileValueLabel = (resolved) => {
    if (resolved === null || resolved === undefined) return null;
    if (Array.isArray(resolved)) return resolved.map((x) => x?.label || x?.name || String(x)).join('، ') || null;
    if (typeof resolved === 'object') return resolved.label || resolved.name || JSON.stringify(resolved);
    return String(resolved);
  };

  app.get('/api/db/products/:id/profile-values', ...readAll, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return fail(res, 400, 'INVALID_PRODUCT_ID');
    try {
      const product = (await query(`SELECT p.id,p.profile_id,pp.code AS profile_code,pp.name AS profile_name
        FROM products p LEFT JOIN product_profiles pp ON pp.id=p.profile_id WHERE p.id=$1`, [req.params.id])).rows[0];
      if (!product) return fail(res, 404, 'PRODUCT_NOT_FOUND');
      const [fields, values, evidence, conflicts] = await Promise.all([
        product.profile_id
          ? query('SELECT * FROM profile_fields WHERE profile_id=$1 AND active=true ORDER BY sort_order,code', [product.profile_id])
          : Promise.resolve({ rows: [] }),
        query(`SELECT ppv.*, u.full_name AS updated_by_name, vu.full_name AS verified_by_name
          FROM product_profile_values ppv
          LEFT JOIN app_users u ON u.id=ppv.updated_by
          LEFT JOIN app_users vu ON vu.id=ppv.verified_by
          WHERE ppv.product_id=$1 ORDER BY ppv.field_code`, [req.params.id]),
        query(`SELECT e.*, u.full_name AS created_by_name FROM attribute_evidence e
          LEFT JOIN app_users u ON u.id=e.created_by
          WHERE e.product_id=$1 ORDER BY e.created_at DESC LIMIT 300`, [req.params.id]),
        query(`SELECT c.*, u.full_name AS created_by_name FROM attribute_conflicts c
          LEFT JOIN app_users u ON u.id=c.created_by
          WHERE c.product_id=$1 AND c.status='open' ORDER BY c.created_at DESC`, [req.params.id]),
      ]);
      res.json({
        product: { id: product.id, profileId: product.profile_id },
        profile: product.profile_id ? { id: product.profile_id, code: product.profile_code, name: product.profile_name } : null,
        fields: fields.rows, values: values.rows, evidence: evidence.rows, conflicts: conflicts.rows,
      });
    } catch { return fail(res, 500, 'PROFILE_VALUES_QUERY_FAILED'); }
  });

  const profileValuePatchSchema = z.object({
    value: z.any().optional(),
    valueLabel: z.string().trim().max(300).nullable().optional(),
    source: z.enum(provenanceSources).optional(),
    confidence: z.number().min(0).max(1).nullable().optional(),
    verificationStatus: z.enum(verificationStates).optional(),
    sourceType: z.enum(evidenceSourceTypes).optional(),
    sourceRef: z.string().max(300).nullable().optional(),
    sourceUrl: z.string().max(600).nullable().optional(),
    sourceFile: z.string().max(300).nullable().optional(),
    sourcePage: z.string().max(40).nullable().optional(),
    sourceRegion: z.string().max(120).nullable().optional(),
    rawValue: z.string().max(2000).nullable().optional(),
    normalizedValue: z.string().max(2000).nullable().optional(),
    unitOriginal: z.string().max(40).nullable().optional(),
    unitNormalized: z.string().max(40).nullable().optional(),
    reason: z.string().max(500).optional(),
    force: z.boolean().optional(),
  }).strict();

  app.patch('/api/db/products/:id/profile-values/:fieldCode', ...admin, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return fail(res, 400, 'INVALID_PRODUCT_ID');
    const parsed = profileValuePatchSchema.safeParse(req.body || {});
    if (!parsed.success) return fail(res, 400, 'INVALID_PROFILE_VALUE_PATCH');
    const body = parsed.data;
    try {
      const result = await withTransaction(async (c) => {
        const product = (await c.query('SELECT id,profile_id FROM products WHERE id=$1 FOR UPDATE', [req.params.id])).rows[0];
        if (!product) throw Object.assign(new Error('PRODUCT_NOT_FOUND'), { status: 404 });
        if (!product.profile_id) throw Object.assign(new Error('PRODUCT_HAS_NO_PROFILE'), { status: 400 });
        const field = (await c.query('SELECT * FROM profile_fields WHERE profile_id=$1 AND code=$2', [product.profile_id, req.params.fieldCode])).rows[0];
        if (!field) throw Object.assign(new Error('UNKNOWN_PROFILE_FIELD'), { status: 404 });
        const current = (await c.query('SELECT * FROM product_profile_values WHERE product_id=$1 AND field_code=$2 FOR UPDATE',
          [req.params.id, req.params.fieldCode])).rows[0] || null;

        const hasValue = Object.prototype.hasOwnProperty.call(body, 'value');
        let nextValue = current?.value ?? null;
        let nextLabel = current?.value_label ?? null;
        if (hasValue) {
          const resolved = await resolveSmartValue(c, field, body.value);
          nextValue = resolved === null ? null
            : Array.isArray(resolved) ? resolved.map((x) => x?.id ?? x) : (resolved?.id ?? resolved);
          nextLabel = body.valueLabel !== undefined ? body.valueLabel : profileValueLabel(resolved);
        } else if (body.valueLabel !== undefined) {
          nextLabel = body.valueLabel;
        }

        const valueChanged = JSON.stringify(nextValue) !== JSON.stringify(current?.value ?? null);
        if (current?.verification_status === 'confirmed' && valueChanged) {
          if (!body.force) throw Object.assign(new Error('CONFIRMED_VALUE_LOCKED'), { status: 409 });
          if (!body.reason || !body.reason.trim()) {
            throw Object.assign(new Error('CONFIRMED_VALUE_CHANGE_REASON_REQUIRED'), { status: 400 });
          }
        }
        const status = body.verificationStatus || (valueChanged ? 'reviewed' : (current?.verification_status || 'unknown'));
        if (['confirmed', 'reviewed'].includes(status) && (nextValue === null || nextValue === undefined || nextValue === '')) {
          throw Object.assign(new Error('VALUE_REQUIRED_BEFORE_VERIFICATION'), { status: 400 });
        }
        const source = body.source || current?.source || 'manual';
        const confidence = body.confidence !== undefined ? body.confidence
          : (source === 'manual' && !current ? 1 : (current?.confidence ?? null));
        const rawValue = body.rawValue !== undefined ? body.rawValue
          : (hasValue ? (typeof body.value === 'string' ? body.value : JSON.stringify(body.value)) : (current?.raw_value ?? null));
        const normalizedValue = body.normalizedValue !== undefined ? body.normalizedValue
          : (nextValue === null || nextValue === undefined ? null : JSON.stringify(nextValue));
        const verified = ['confirmed', 'reviewed'].includes(status);

        const evidence = (await c.query(`INSERT INTO attribute_evidence
          (product_id,field_code,source_type,source_ref,source_url,source_file,source_page,source_region,
           raw_value,normalized_value,unit_original,unit_normalized,confidence,verification_status,
           verified_by,verified_at,notes,created_by)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING *`,
        [req.params.id, req.params.fieldCode, body.sourceType || sourceTypeFor(source), body.sourceRef || null,
          body.sourceUrl || null, body.sourceFile || null, body.sourcePage || null, body.sourceRegion || null,
          rawValue, normalizedValue, body.unitOriginal || null, body.unitNormalized || null,
          confidence, status, verified ? req.user.sub : null, verified ? new Date().toISOString() : null,
          body.reason || null, req.user.sub])).rows[0];

        const row = (await c.query(`INSERT INTO product_profile_values
          (product_id,profile_id,field_code,value,value_label,source,confidence,verification_status,
           raw_value,normalized_value,evidence_id,verified_by,verified_at,updated_by)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
          ON CONFLICT(product_id,field_code) DO UPDATE SET
            value=EXCLUDED.value,value_label=EXCLUDED.value_label,source=EXCLUDED.source,
            confidence=EXCLUDED.confidence,verification_status=EXCLUDED.verification_status,
            raw_value=EXCLUDED.raw_value,normalized_value=EXCLUDED.normalized_value,
            evidence_id=EXCLUDED.evidence_id,verified_by=EXCLUDED.verified_by,
            verified_at=EXCLUDED.verified_at,updated_by=EXCLUDED.updated_by,updated_at=now()
          RETURNING *`,
        [req.params.id, product.profile_id, req.params.fieldCode, JSON.stringify(nextValue), nextLabel,
          source, confidence, status, rawValue, normalizedValue, evidence.id,
          verified ? req.user.sub : null, verified ? new Date().toISOString() : null, req.user.sub])).rows[0];

        await audit(req.user.sub, 'product_profile_value_updated', 'product', req.params.id, {
          fieldCode: req.params.fieldCode, oldValue: current?.value ?? null, newValue: nextValue,
          oldStatus: current?.verification_status ?? null, newStatus: status,
          source, confidence, reason: body.reason || null, evidenceId: evidence.id,
        });
        return { field: { code: field.code, label: field.label }, value: row, evidence };
      });
      res.json(result);
    } catch (e) {
      if (e?.status) return fail(res, e.status, e.message);
      return fail(res, 500, 'PROFILE_VALUE_UPDATE_FAILED');
    }
  });

  app.post('/api/db/products/:id/profile-values/:fieldCode/verify', ...admin, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return fail(res, 400, 'INVALID_PRODUCT_ID');
    const parsed = z.object({
      status: z.enum(verificationStates),
      note: z.string().max(500).optional(),
      confidence: z.number().min(0).max(1).nullable().optional(),
    }).strict().safeParse(req.body || {});
    if (!parsed.success) return fail(res, 400, 'INVALID_VERIFICATION_REQUEST');
    const body = parsed.data;
    try {
      const result = await withTransaction(async (c) => {
        const product = (await c.query('SELECT id,profile_id FROM products WHERE id=$1 FOR UPDATE', [req.params.id])).rows[0];
        if (!product) throw Object.assign(new Error('PRODUCT_NOT_FOUND'), { status: 404 });
        if (!product.profile_id) throw Object.assign(new Error('PRODUCT_HAS_NO_PROFILE'), { status: 400 });
        const field = (await c.query('SELECT * FROM profile_fields WHERE profile_id=$1 AND code=$2', [product.profile_id, req.params.fieldCode])).rows[0];
        if (!field) throw Object.assign(new Error('UNKNOWN_PROFILE_FIELD'), { status: 404 });
        const current = (await c.query('SELECT * FROM product_profile_values WHERE product_id=$1 AND field_code=$2 FOR UPDATE',
          [req.params.id, req.params.fieldCode])).rows[0];
        if (!current) throw Object.assign(new Error('PROFILE_VALUE_NOT_FOUND'), { status: 404 });
        if (['confirmed', 'reviewed'].includes(body.status) && (current.value === null || current.value === undefined || current.value === '')) {
          throw Object.assign(new Error('VALUE_REQUIRED_BEFORE_VERIFICATION'), { status: 400 });
        }
        const verified = ['confirmed', 'reviewed'].includes(body.status);
        const confidence = body.confidence !== undefined ? body.confidence : current.confidence;
        const row = (await c.query(`UPDATE product_profile_values SET
            verification_status=$3, confidence=$4, verified_by=$5, verified_at=$6, updated_by=$5, updated_at=now()
          WHERE product_id=$1 AND field_code=$2 RETURNING *`,
        [req.params.id, req.params.fieldCode, body.status, confidence,
          verified ? req.user.sub : null, verified ? new Date().toISOString() : null])).rows[0];
        if (current.evidence_id) {
          await c.query('UPDATE attribute_evidence SET verification_status=$2, confidence=COALESCE($3,confidence), verified_by=$4, verified_at=$5 WHERE id=$1',
            [current.evidence_id, body.status, body.confidence ?? null, verified ? req.user.sub : null, verified ? new Date().toISOString() : null]);
        }
        await audit(req.user.sub, 'product_profile_value_verified', 'product', req.params.id, {
          fieldCode: req.params.fieldCode, oldStatus: current.verification_status, newStatus: body.status,
          note: body.note || null, evidenceId: current.evidence_id || null,
        });
        return { field: { code: field.code, label: field.label }, value: row };
      });
      res.json(result);
    } catch (e) {
      if (e?.status) return fail(res, e.status, e.message);
      return fail(res, 500, 'PROFILE_VALUE_VERIFICATION_FAILED');
    }
  });

  const buildSuggestion = async (profileCode, similarProductId) => {
    const profile = await loadProfileBundle('p.code=$1', String(profileCode || '').toUpperCase());
    if (!profile) throw Object.assign(new Error('PROFILE_NOT_FOUND'), { status: 404 });
    const values = {};
    for (const f of profile.fields) if (f.default_value !== null && f.default_value !== undefined) values[f.code] = f.default_value;
    if (similarProductId && uuid.safeParse(similarProductId).success) {
      const existing = (await query(`SELECT ppv.field_code, ppv.value, p.technical_specs, p.custom_fields
        FROM product_profile_values ppv JOIN products p ON p.id=ppv.product_id WHERE ppv.product_id=$1`, [similarProductId])).rows;
      const known = new Set(profile.fields.map((f) => f.code));
      for (const row of existing) if (known.has(row.field_code)) values[row.field_code] = row.value;
      const source = existing[0]?.technical_specs || {};
      const custom = existing[0]?.custom_fields || {};
      for (const f of profile.fields) {
        if (values[f.code] !== undefined) continue;
        const key = f.code.toLowerCase();
        if (source[key] !== undefined) values[f.code] = source[key];
        else if (source[`${String(f.attribute_code || '').toLowerCase()}_value_id`] !== undefined) values[f.code] = source[`${String(f.attribute_code || '').toLowerCase()}_value_id`];
        else if (custom[f.code] !== undefined) values[f.code] = custom[f.code];
      }
    }
    return { profile, values, source: similarProductId ? 'similar' : 'defaults' };
  };

  app.post('/api/db/products/suggest', ...readOps, async (req, res) => {
    const parsed = z.object({ profileCode: z.string().trim().min(1).max(40), similarProductId: uuid.optional() }).strict().safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_SUGGESTION_REQUEST');
    try { res.json(await buildSuggestion(parsed.data.profileCode, parsed.data.similarProductId)); }
    catch (e) { return fail(res, e?.status || 500, e?.status ? e.message : 'SUGGESTION_FAILED'); }
  });

  app.post('/api/db/products/:id/suggest', ...readOps, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return fail(res, 400, 'INVALID_PRODUCT_ID');
    const parsed = z.object({ profileCode: z.string().trim().min(1).max(40).optional() }).strict().safeParse(req.body || {});
    if (!parsed.success) return fail(res, 400, 'INVALID_SUGGESTION_REQUEST');
    try {
      const p = (await query(`SELECT p.profile_id, pp.code AS profile_code, c.code AS category_code
        FROM products p LEFT JOIN product_profiles pp ON pp.id=p.profile_id
        LEFT JOIN categories c ON c.id=p.category_id WHERE p.id=$1`, [req.params.id])).rows[0];
      if (!p) return fail(res, 404, 'PRODUCT_NOT_FOUND');
      const code = parsed.data.profileCode || p.profile_code || p.category_code;
      if (!code) return fail(res, 400, 'PROFILE_REQUIRED');
      res.json(await buildSuggestion(code, req.params.id));
    } catch (e) { return fail(res, e?.status || 500, e?.status ? e.message : 'SUGGESTION_FAILED'); }
  });

  app.get('/api/db/products/:id/display', ...readAll, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return fail(res, 400, 'INVALID_PRODUCT_ID');
    try {
      const p = (await query(`SELECT p.*, c.name AS category, pp.id AS profile_id, pp.code AS profile_code,
        pp.name AS profile_name, pp.display_group FROM products p
        LEFT JOIN categories c ON c.id=p.category_id
        LEFT JOIN product_profiles pp ON pp.id=p.profile_id WHERE p.id=$1`, [req.params.id])).rows[0];
      if (!p) return fail(res, 404, 'PRODUCT_NOT_FOUND');
      const values = (await query('SELECT field_code,value,value_label FROM product_profile_values WHERE product_id=$1', [req.params.id])).rows;
      const byCode = new Map(values.map((v) => [v.field_code, v]));
      const fields = p.profile_id ? (await query('SELECT * FROM profile_fields WHERE profile_id=$1 AND active=true AND display=true ORDER BY sort_order,code', [p.profile_id])).rows : [];
      const enriched = [];
      for (const f of fields) {
        const v = byCode.get(f.code);
        let label = v?.value_label ?? null;
        if (v && (f.source === 'attribute' || f.source === 'unit') && v.value !== null && v.value !== undefined) {
          const id = Array.isArray(v.value) ? v.value[0] : v.value;
          const lookup = f.source === 'attribute'
            ? await query('SELECT label FROM attribute_values WHERE id::text=$1', [String(id)])
            : await query('SELECT name AS label FROM units WHERE id::text=$1', [String(id)]);
          label = lookup.rows[0]?.label || label;
        }
        enriched.push({ code: f.code, fieldLabel: f.label, labelEn: f.label_en, section: f.display_section,
          inputType: f.input_type, source: f.source, required: f.required, value: v?.value ?? null, label });
      }
      const sections = [...new Set(enriched.map((f) => f.section))].map((name) => ({ name, fields: enriched.filter((f) => f.section === name) }));
      res.json({ product: p, profile: p.profile_id ? { id: p.profile_id, code: p.profile_code, name: p.profile_name, displayGroup: p.display_group } : null, sections, fields: enriched });
    } catch { return fail(res, 500, 'PRODUCT_DISPLAY_FAILED'); }
  });

  // -------------------------------------------------------------------------
  // Product detail and extended edit
  // -------------------------------------------------------------------------
  app.get('/api/db/products/:id/detail', ...readAll, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return fail(res, 400, 'INVALID_PRODUCT_ID');
    try {
      const product = (await query('SELECT p.*, c.name AS category, c.code AS category_code FROM products p LEFT JOIN categories c ON c.id=p.category_id WHERE p.id=$1', [req.params.id])).rows[0];
      if (!product) return fail(res, 404, 'PRODUCT_NOT_FOUND');
      const [variants, units, barcodes, relations, attachments, batches, customAttributes] = await Promise.all([
        query(`SELECT v.*, COALESCE(json_agg(json_build_object('id',av.id,'attribute_code',a.code,'value',av.value,'label',av.label,'length',av.length,'width',av.width,'dimension_unit',av.dimension_unit)) FILTER (WHERE av.id IS NOT NULL),'[]') AS attributes
               FROM product_variants v LEFT JOIN variant_attribute_values vav ON vav.variant_id=v.id
               LEFT JOIN attribute_values av ON av.id=vav.attribute_value_id LEFT JOIN attributes a ON a.id=av.attribute_id
               WHERE v.product_id=$1 GROUP BY v.id ORDER BY v.sku`, [req.params.id]),
        query('SELECT pu.*, u.code AS unit_code_directory, u.name AS unit_name_directory FROM product_units pu LEFT JOIN units u ON u.id=pu.unit_id WHERE pu.product_id=$1 ORDER BY pu.is_base_unit DESC, pu.unit_code', [req.params.id]),
        query("SELECT * FROM barcodes WHERE entity_type='product' AND entity_id=$1 OR entity_type='variant' AND entity_id IN (SELECT id FROM product_variants WHERE product_id=$1) ORDER BY is_primary DESC", [req.params.id]),
        query(`SELECT pr.*, p.sku AS related_sku, p.name AS related_name FROM product_relations pr JOIN products p ON p.id=pr.related_id WHERE pr.product_id=$1 ORDER BY pr.relation_type`, [req.params.id]),
        query("SELECT * FROM attachments WHERE entity_type='product' AND entity_id=$1 ORDER BY created_at DESC", [req.params.id]),
        query('SELECT id,batch_no,expiry_date,status,quantity FROM (SELECT b.id,b.batch_no,b.expiry_date,b.status,COALESCE(SUM(sb.quantity),0) AS quantity FROM batches b LEFT JOIN stock_balances sb ON sb.batch_id=b.id WHERE b.product_id=$1 GROUP BY b.id) t ORDER BY expiry_date NULLS LAST', [req.params.id]),
        query('SELECT * FROM product_custom_attributes WHERE product_id=$1 AND active=true ORDER BY code', [req.params.id]),
      ]);
      res.json({ product, variants: variants.rows, units: units.rows, barcodes: barcodes.rows, relations: relations.rows, attachments: attachments.rows, batches: batches.rows, customAttributes: customAttributes.rows });
    } catch { return fail(res, 500, 'PRODUCT_DETAIL_FAILED'); }
  });

  const extendedFields = {
    name_en: z.string().max(250).nullable().optional(), short_name: z.string().max(120).nullable().optional(),
    description: z.string().max(4000).nullable().optional(), category_id: uuid.nullable().optional(),
    brand_id: uuid.nullable().optional(), manufacturer_id: uuid.nullable().optional(), country_id: uuid.nullable().optional(),
    manufacturer_part_no: z.string().max(120).nullable().optional(), registration_no: z.string().max(120).nullable().optional(),
    registration_status: z.enum(['unverified', 'verified', 'expired', 'rejected']).optional(),
    registration_expiry: z.string().date().nullable().optional(),
    rx_required: z.boolean().optional(),
    controlled_schedule: z.enum(['none', 'controlled', 'narcotic', 'psychotropic']).optional(),
    device_class: z.enum(['I', 'IIa', 'IIb', 'III', 'IVD']).nullable().optional(),
    udi_di: z.string().trim().max(120).nullable().optional(),
    leaflet_required: z.boolean().optional(),
    warnings: z.string().max(2000).nullable().optional(),
    suspension_reason: z.string().max(500).nullable().optional(),
    regulator: z.string().max(120).nullable().optional(), item_type: z.enum(['stock', 'service', 'asset', 'accessory', 'consumable', 'measure']).optional(),
    status: z.enum(['active', 'suspended', 'discontinued', 'not_for_sale']).optional(), can_sell: z.boolean().optional(), can_buy: z.boolean().optional(),
    requires_batch: z.boolean().optional(), requires_expiry: z.boolean().optional(), requires_manufacture_date: z.boolean().optional(),
    requires_serial: z.boolean().optional(), requires_warranty: z.boolean().optional(), requires_storage_conditions: z.boolean().optional(),
    internal_notes: z.string().max(2000).nullable().optional(), min_stock: z.number().nonnegative().optional(),
    reorder_point: z.number().nonnegative().optional(), max_stock: z.number().nonnegative().nullable().optional(),
    reorder_quantity: z.number().nonnegative().optional(), storage_temperature_min: z.number().nullable().optional(),
    storage_temperature_max: z.number().nullable().optional(), requires_cold: z.boolean().optional(), requires_freezer: z.boolean().optional(),
    light_sensitive: z.boolean().optional(), humidity_sensitive: z.boolean().optional(), fragile: z.boolean().optional(),
    flammable: z.boolean().optional(), min_sale_price: z.number().nonnegative().nullable().optional(), tax_rate: z.number().nonnegative().max(100).optional(),
    images: z.array(z.string().max(500)).max(20).optional(), custom_fields: z.record(z.any()).optional(), active: z.boolean().optional(),
  };

  app.patch('/api/db/products/:id/extended', ...admin, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return fail(res, 400, 'INVALID_PRODUCT_ID');
    const parsed = z.object(extendedFields).strict().safeParse(req.body);
    if (!parsed.success || !Object.keys(parsed.data).length) return fail(res, 400, 'INVALID_PRODUCT_UPDATE');
    try {
      const body = { ...parsed.data };
      const hiding = body.active === false || ['discontinued', 'not_for_sale'].includes(body.status);
      if (hiding && await productHasTransactions(req.params.id)) {
        delete body.active;
        body.status = 'suspended';
        body.suspension_reason = body.suspension_reason || 'HIDE_REQUEST_WITH_TRANSACTIONS';
        body.suspended_at = new Date().toISOString();
        body.suspended_by = req.user.sub;
        await audit(req.user.sub, 'product_suspended_instead_of_hidden', 'product', req.params.id, { requested: parsed.data });
      } else if (body.status === 'suspended') {
        body.suspension_reason = body.suspension_reason || 'COMPLIANCE_REVIEW';
        body.suspended_at = new Date().toISOString();
        body.suspended_by = req.user.sub;
      } else if (body.status === 'active') {
        body.suspension_reason = null;
        body.suspended_at = null;
        body.suspended_by = null;
      }
      if (body.udi_di && /^(\d{8}|\d{12,14})$/.test(body.udi_di) && !isGtinValid(body.udi_di)) {
        throw Object.assign(new Error('INVALID_UDI_DI'), { status: 400 });
      }
      if (body.images) body.images = JSON.stringify(body.images);
      if (body.custom_fields) body.custom_fields = JSON.stringify(body.custom_fields);
      const keys = Object.keys(body);
      if (!keys.length) return fail(res, 400, 'INVALID_PRODUCT_UPDATE');
      const set = keys.map((k, i) => `${k}=$${i + 1}`).join(', ');
      const item = (await query(`UPDATE products SET ${set}, updated_at=now() WHERE id=$${keys.length + 1} RETURNING *`, [...keys.map((k) => body[k]), req.params.id])).rows[0];
      if (!item) return fail(res, 404, 'PRODUCT_NOT_FOUND');
      await audit(req.user.sub, 'product_extended_updated', 'product', req.params.id, { fields: keys });
      res.json({ product: item });
    } catch (e) { return fail(res, e?.code === '23503' ? 400 : 500, e?.code === '23503' ? 'INVALID_REFERENCE' : 'PRODUCT_UPDATE_FAILED'); }
  });

  // -------------------------------------------------------------------------
  // Variants
  // -------------------------------------------------------------------------
  const variantSchema = z.object({
    sku: z.string().trim().min(1).max(80), name: z.string().trim().max(250).optional(), nameEn: z.string().max(250).optional(),
    shortName: z.string().max(120).optional(), barcode: z.string().trim().max(80).optional(),
    salePrice: z.number().nonnegative().nullable().optional(), purchaseCost: z.number().nonnegative().nullable().optional(),
    minStock: z.number().nonnegative().optional(), reorderPoint: z.number().nonnegative().optional(), maxStock: z.number().nonnegative().nullable().optional(),
    imageUrl: z.string().max(500).optional(), description: z.string().max(2000).optional(),
    attributeValueIds: z.array(uuid).max(30).optional(), barcodes: z.array(z.object({ barcode: z.string().trim().min(1).max(80), barcodeType: z.enum(['ean13', 'ean8', 'upc', 'code128', 'qr', 'internal']).optional(), unitCode: z.string().max(40).optional(), isPrimary: z.boolean().optional() })).max(20).optional(),
  }).strict();

  app.post('/api/db/products/:id/variants', ...admin, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return fail(res, 400, 'INVALID_PRODUCT_ID');
    const parsed = variantSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_VARIANT');
    const d = parsed.data;
    try {
      const created = await withTransaction(async (c) => {
        const product = (await c.query('SELECT id FROM products WHERE id=$1', [req.params.id])).rows[0];
        if (!product) throw Object.assign(new Error('PRODUCT_NOT_FOUND'), { status: 404 });
        const v = (await c.query(`INSERT INTO product_variants(product_id,sku,name,name_en,short_name,barcode,sale_price,purchase_cost,last_purchase_cost,min_stock,reorder_point,max_stock,image_url,description)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$8,$9,$10,$11,$12,$13) RETURNING *`,
          [req.params.id, d.sku.toUpperCase(), d.name || null, d.nameEn || null, d.shortName || null, d.barcode || null,
           d.salePrice ?? null, d.purchaseCost ?? null, d.minStock ?? 0, d.reorderPoint ?? 0, d.maxStock ?? null, d.imageUrl || null, d.description || null])).rows[0];
        for (const id of d.attributeValueIds || []) {
          const av = (await c.query('SELECT id FROM attribute_values WHERE id=$1', [id])).rows[0];
          if (!av) throw Object.assign(new Error('ATTRIBUTE_VALUE_NOT_FOUND'), { status: 400 });
          await c.query('INSERT INTO variant_attribute_values(variant_id,attribute_value_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [v.id, id]);
        }
        const barcodes = [];
        if (d.barcode) barcodes.push({ barcode: d.barcode, barcodeType: 'internal', isPrimary: true });
        for (const b of d.barcodes || []) barcodes.push({ barcode: b.barcode, barcodeType: b.barcodeType || 'code128', unitCode: b.unitCode || null, isPrimary: b.isPrimary ?? false });
        for (const b of barcodes) await c.query('INSERT INTO barcodes(entity_type,entity_id,barcode,barcode_type,unit_code,is_primary) VALUES(\'variant\',$1,$2,$3,$4,$5) ON CONFLICT(barcode) DO NOTHING', [v.id, b.barcode, b.barcodeType, b.unitCode, b.isPrimary]);
        if (d.salePrice !== undefined && d.salePrice !== null) await c.query('INSERT INTO product_prices(product_id,price) VALUES($1,$2)', [req.params.id, d.salePrice]);
        await c.query('INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5)', [req.user.sub, 'variant_created', 'product_variant', v.id, { productId: req.params.id, sku: d.sku }]);
        return v;
      });
      res.status(201).json({ variant: created });
    } catch (e) {
      if (e?.code === '23505') return fail(res, 409, 'SKU_OR_BARCODE_EXISTS');
      return fail(res, e?.status || 500, e?.status ? e.message : 'VARIANT_CREATE_FAILED');
    }
  });

  app.patch('/api/db/variants/:id', ...admin, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return fail(res, 400, 'INVALID_VARIANT_ID');
    const parsed = z.object({
      name: z.string().max(250).nullable().optional(), nameEn: z.string().max(250).nullable().optional(),
      shortName: z.string().max(120).nullable().optional(), barcode: z.string().max(80).nullable().optional(),
      status: z.enum(['active', 'suspended', 'discontinued', 'not_for_sale']).optional(), active: z.boolean().optional(),
      salePrice: z.number().nonnegative().nullable().optional(), purchaseCost: z.number().nonnegative().nullable().optional(),
      lastPurchaseCost: z.number().nonnegative().nullable().optional(), averageCost: z.number().nonnegative().nullable().optional(),
      minStock: z.number().nonnegative().optional(), reorderPoint: z.number().nonnegative().optional(), maxStock: z.number().nonnegative().nullable().optional(),
      imageUrl: z.string().max(500).nullable().optional(), description: z.string().max(2000).nullable().optional(),
      customFields: z.record(z.any()).optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success || !Object.keys(parsed.data).length) return fail(res, 400, 'INVALID_VARIANT_UPDATE');
    const map = { nameEn: 'name_en', shortName: 'short_name', salePrice: 'sale_price', purchaseCost: 'purchase_cost', lastPurchaseCost: 'last_purchase_cost', averageCost: 'average_cost', minStock: 'min_stock', reorderPoint: 'reorder_point', maxStock: 'max_stock', imageUrl: 'image_url', customFields: 'custom_fields' };
    const body = {};
    for (const [k, v] of Object.entries(parsed.data)) body[map[k] || k] = k === 'customFields' ? JSON.stringify(v) : v;
    try {
      const keys = Object.keys(body);
      const item = (await query(`UPDATE product_variants SET ${keys.map((k, i) => `${k}=$${i + 1}`).join(', ')}, updated_at=now() WHERE id=$${keys.length + 1} RETURNING *`, [...keys.map((k) => body[k]), req.params.id])).rows[0];
      if (!item) return fail(res, 404, 'VARIANT_NOT_FOUND');
      await audit(req.user.sub, 'variant_updated', 'product_variant', req.params.id, { fields: keys });
      res.json({ variant: item });
    } catch (e) { return fail(res, e?.code === '23505' ? 409 : 500, e?.code === '23505' ? 'SKU_OR_BARCODE_EXISTS' : 'VARIANT_UPDATE_FAILED'); }
  });

  app.put('/api/db/variants/:id/attributes', ...admin, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return fail(res, 400, 'INVALID_VARIANT_ID');
    const parsed = z.object({ attributeValueIds: z.array(uuid).max(30) }).strict().safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_ATTRIBUTE_LINK');
    try {
      const result = await withTransaction(async (c) => {
        const v = (await c.query('SELECT id FROM product_variants WHERE id=$1', [req.params.id])).rows[0];
        if (!v) throw Object.assign(new Error('VARIANT_NOT_FOUND'), { status: 404 });
        await c.query('DELETE FROM variant_attribute_values WHERE variant_id=$1', [req.params.id]);
        for (const id of parsed.data.attributeValueIds) {
          const av = (await c.query('SELECT id FROM attribute_values WHERE id=$1', [id])).rows[0];
          if (!av) throw Object.assign(new Error('ATTRIBUTE_VALUE_NOT_FOUND'), { status: 400 });
          await c.query('INSERT INTO variant_attribute_values(variant_id,attribute_value_id) VALUES($1,$2)', [req.params.id, id]);
        }
        return parsed.data.attributeValueIds.length;
      });
      await audit(req.user.sub, 'variant_attributes_updated', 'product_variant', req.params.id, { count: result });
      res.json({ linked: result });
    } catch (e) { return fail(res, e?.status || 500, e?.status ? e.message : 'ATTRIBUTE_LINK_FAILED'); }
  });

  // -------------------------------------------------------------------------
  // Product units with conversion factors
  // -------------------------------------------------------------------------
  app.post('/api/db/products/:id/units', ...admin, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return fail(res, 400, 'INVALID_PRODUCT_ID');
    const parsed = z.object({
      unitCode: z.string().trim().min(1).max(40), unitLabel: z.string().trim().min(1).max(80),
      conversion: z.number().positive(), isBaseUnit: z.boolean().optional(), isPurchaseUnit: z.boolean().optional(),
      isSaleUnit: z.boolean().optional(), unitId: uuid.nullable().optional(), decimals: z.number().int().min(0).max(6).optional(),
      barcode: z.string().max(80).optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_PRODUCT_UNIT');
    const d = parsed.data;
    try {
      if (d.isBaseUnit && d.conversion !== 1) return fail(res, 400, 'BASE_UNIT_CONVERSION_MUST_BE_ONE');
      const item = (await query(`INSERT INTO product_units(product_id,unit_id,unit_code,unit_label,conversion_to_base,is_base_unit,allow_purchase,allow_sale,is_purchase_unit,is_sale_unit,decimals,barcode)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
        ON CONFLICT(product_id,unit_code) DO UPDATE SET unit_id=EXCLUDED.unit_id,unit_label=EXCLUDED.unit_label,
          conversion_to_base=EXCLUDED.conversion_to_base,is_base_unit=EXCLUDED.is_base_unit,
          allow_purchase=EXCLUDED.allow_purchase,allow_sale=EXCLUDED.allow_sale,
          is_purchase_unit=EXCLUDED.is_purchase_unit,is_sale_unit=EXCLUDED.is_sale_unit,
          decimals=EXCLUDED.decimals,barcode=EXCLUDED.barcode RETURNING *`,
        [req.params.id, d.unitId || null, d.unitCode.toUpperCase(), d.unitLabel, d.conversion, d.isBaseUnit ?? false,
         d.isPurchaseUnit ?? true, d.isSaleUnit ?? true, d.isPurchaseUnit ?? false, d.isSaleUnit ?? false, d.decimals ?? 0, d.barcode || null])).rows[0];
      if (d.barcode) await query("INSERT INTO barcodes(entity_type,entity_id,barcode,barcode_type,unit_code,is_primary) VALUES('product',$1,$2,'internal',$3,false) ON CONFLICT(barcode) DO NOTHING", [req.params.id, d.barcode, d.unitCode]);
      await audit(req.user.sub, 'product_unit_saved', 'product', req.params.id, { unit: d.unitCode, conversion: d.conversion });
      res.status(201).json({ unit: item });
    } catch (e) { return fail(res, e?.code === '23505' ? 409 : 500, e?.code === '23505' ? 'UNIT_EXISTS' : 'PRODUCT_UNIT_FAILED'); }
  });

  // -------------------------------------------------------------------------
  // Barcodes
  // -------------------------------------------------------------------------
  app.get('/api/db/barcodes/lookup', ...readAll, async (req, res) => {
    const code = String(req.query.code || '').trim();
    if (!code) return fail(res, 400, 'BARCODE_REQUIRED');
    try {
      const found = (await query(`SELECT b.*, CASE b.entity_type
        WHEN 'product' THEN (SELECT name FROM products WHERE id=b.entity_id)
        WHEN 'variant' THEN (SELECT name FROM product_variants WHERE id=b.entity_id)
        WHEN 'batch' THEN (SELECT batch_no FROM batches WHERE id=b.entity_id)
        ELSE b.unit_code END AS label FROM barcodes b WHERE b.barcode=$1`, [code])).rows;
      res.json({ items: found });
    } catch { return fail(res, 500, 'BARCODE_LOOKUP_FAILED'); }
  });

  app.post('/api/db/barcodes', ...admin, async (req, res) => {
    const parsed = z.object({
      entityType: z.enum(['product', 'variant', 'unit', 'batch']), entityId: uuid,
      barcode: z.string().trim().min(1).max(80), barcodeType: z.enum(['ean13', 'ean8', 'upc', 'code128', 'qr', 'internal']).optional(),
      unitCode: z.string().max(40).optional(), isPrimary: z.boolean().optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_BARCODE');
    const d = parsed.data;
    try {
      if (d.isPrimary) await query('UPDATE barcodes SET is_primary=false WHERE entity_type=$1 AND entity_id=$2', [d.entityType, d.entityId]);
      const item = (await query('INSERT INTO barcodes(entity_type,entity_id,barcode,barcode_type,unit_code,is_primary) VALUES($1,$2,$3,$4,$5,$6) RETURNING *', [d.entityType, d.entityId, d.barcode, d.barcodeType || 'code128', d.unitCode || null, d.isPrimary ?? false])).rows[0];
      await audit(req.user.sub, 'barcode_created', d.entityType, d.entityId, { barcode: d.barcode });
      res.status(201).json({ item });
    } catch (e) { return fail(res, e?.code === '23505' ? 409 : 500, e?.code === '23505' ? 'BARCODE_EXISTS' : 'BARCODE_CREATE_FAILED'); }
  });

  // -------------------------------------------------------------------------
  // Warehouse locations and stock by variant
  // -------------------------------------------------------------------------
  app.get('/api/db/warehouses/:id/locations', ...readOps, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return fail(res, 400, 'INVALID_WAREHOUSE_ID');
    try { res.json({ items: (await query('SELECT * FROM warehouse_locations WHERE warehouse_id=$1 ORDER BY code', [req.params.id])).rows }); }
    catch { return fail(res, 500, 'LOCATION_QUERY_FAILED'); }
  });

  app.post('/api/db/warehouses/:id/locations', ...admin, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return fail(res, 400, 'INVALID_WAREHOUSE_ID');
    const parsed = z.object({ code: z.string().trim().min(1).max(40), name: z.string().trim().min(1).max(120), aisle: z.string().max(40).optional(), rack: z.string().max(40).optional(), shelf: z.string().max(40).optional(), bin: z.string().max(40).optional(), temperatureMin: z.number().nullable().optional(), temperatureMax: z.number().nullable().optional(), capacity: z.number().nonnegative().nullable().optional() }).strict().safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_LOCATION');
    const d = parsed.data;
    try {
      const item = (await query(`INSERT INTO warehouse_locations(warehouse_id,code,name,aisle,rack,shelf,bin,temperature_min,temperature_max,capacity)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(warehouse_id,code) DO UPDATE SET name=EXCLUDED.name,aisle=EXCLUDED.aisle,rack=EXCLUDED.rack,shelf=EXCLUDED.shelf,bin=EXCLUDED.bin,
        temperature_min=EXCLUDED.temperature_min,temperature_max=EXCLUDED.temperature_max,capacity=EXCLUDED.capacity,active=true RETURNING *`,
        [req.params.id, d.code, d.name, d.aisle || null, d.rack || null, d.shelf || null, d.bin || null, d.temperatureMin ?? null, d.temperatureMax ?? null, d.capacity ?? null])).rows[0];
      await audit(req.user.sub, 'location_saved', 'warehouse_location', item.id, { warehouseId: req.params.id });
      res.status(201).json({ item });
    } catch { return fail(res, 500, 'LOCATION_WRITE_FAILED'); }
  });

  app.get('/api/db/stock-by-variant', ...readOps, async (req, res) => {
    const values = [];
    const where = [];
    if (req.query.productId) { if (!uuid.safeParse(req.query.productId).success) return fail(res, 400, 'INVALID_PRODUCT_ID'); values.push(req.query.productId); where.push(`product_id=$${values.length}`); }
    if (req.query.warehouseId) { if (!uuid.safeParse(req.query.warehouseId).success) return fail(res, 400, 'INVALID_WAREHOUSE_ID'); values.push(req.query.warehouseId); where.push(`warehouse_id=$${values.length}`); }
    if (req.query.variantId) { if (!uuid.safeParse(req.query.variantId).success) return fail(res, 400, 'INVALID_VARIANT_ID'); values.push(req.query.variantId); where.push(`variant_id=$${values.length}`); }
    values.push(Math.min(Math.max(Number(req.query.limit) || 200, 1), 1000));
    try {
      const items = (await query(`SELECT * FROM vw_stock_by_variant ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY product_name LIMIT $${values.length}`, values)).rows;
      res.json({ items });
    } catch { return fail(res, 500, 'STOCK_BY_VARIANT_FAILED'); }
  });

  // -------------------------------------------------------------------------
  // Serial numbers
  // -------------------------------------------------------------------------
  app.get('/api/db/serials', ...readOps, async (req, res) => {
    const values = []; const where = [];
    if (req.query.productId) { values.push(req.query.productId); where.push(`product_id=$${values.length}`); }
    if (req.query.status) { values.push(String(req.query.status).slice(0, 40)); where.push(`status=$${values.length}`); }
    values.push(Math.min(Math.max(Number(req.query.limit) || 100, 1), 500));
    try { res.json({ items: (await query(`SELECT sn.*, p.name AS product_name, v.sku AS variant_sku FROM serial_numbers sn JOIN products p ON p.id=sn.product_id LEFT JOIN product_variants v ON v.id=sn.variant_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY sn.created_at DESC LIMIT $${values.length}`, values)).rows }); }
    catch { return fail(res, 500, 'SERIAL_QUERY_FAILED'); }
  });

  app.post('/api/db/serials', ...[auth, allow('admin', 'warehouse')], async (req, res) => {
    const parsed = z.object({
      productId: uuid, variantId: uuid.nullable().optional(), serialNumber: z.string().trim().min(1).max(120),
      model: z.string().max(120).optional(), warehouseId: uuid.nullable().optional(), locationId: uuid.nullable().optional(),
      batchId: uuid.nullable().optional(), purchasedAt: z.string().date().nullable().optional(),
      warrantyStart: z.string().date().nullable().optional(), warrantyEnd: z.string().date().nullable().optional(),
      customerId: uuid.nullable().optional(), notes: z.string().max(1000).optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_SERIAL');
    const d = parsed.data;
    try {
      const item = (await query(`INSERT INTO serial_numbers(product_id,variant_id,serial_number,model,warehouse_id,location_id,batch_id,purchased_at,warranty_start,warranty_end,customer_id,notes)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
        [d.productId, d.variantId || null, d.serialNumber, d.model || null, d.warehouseId || null, d.locationId || null, d.batchId || null, d.purchasedAt || null, d.warrantyStart || null, d.warrantyEnd || null, d.customerId || null, d.notes || null])).rows[0];
      await audit(req.user.sub, 'serial_created', 'serial_number', item.id, { serial: d.serialNumber });
      res.status(201).json({ item });
    } catch (e) { return fail(res, e?.code === '23505' ? 409 : 500, e?.code === '23505' ? 'SERIAL_EXISTS' : 'SERIAL_CREATE_FAILED'); }
  });

  app.patch('/api/db/serials/:id', ...[auth, allow('admin', 'warehouse')], async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return fail(res, 400, 'INVALID_SERIAL_ID');
    const parsed = z.object({
      status: z.enum(['in_stock', 'sold', 'assigned', 'under_maintenance', 'out_of_service', 'returned', 'scrapped']).optional(),
      warehouseId: uuid.nullable().optional(), locationId: uuid.nullable().optional(), customerId: uuid.nullable().optional(),
      soldAt: z.string().date().nullable().optional(), warrantyStart: z.string().date().nullable().optional(),
      warrantyEnd: z.string().date().nullable().optional(), notes: z.string().max(1000).nullable().optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success || !Object.keys(parsed.data).length) return fail(res, 400, 'INVALID_SERIAL_UPDATE');
    const map = { warehouseId: 'warehouse_id', locationId: 'location_id', customerId: 'customer_id', soldAt: 'sold_at', warrantyStart: 'warranty_start', warrantyEnd: 'warranty_end' };
    const body = {}; for (const [k, v] of Object.entries(parsed.data)) body[map[k] || k] = v;
    try {
      const keys = Object.keys(body);
      const item = (await query(`UPDATE serial_numbers SET ${keys.map((k, i) => `${k}=$${i + 1}`).join(', ')}, updated_at=now() WHERE id=$${keys.length + 1} RETURNING *`, [...keys.map((k) => body[k]), req.params.id])).rows[0];
      if (!item) return fail(res, 404, 'SERIAL_NOT_FOUND');
      await audit(req.user.sub, 'serial_updated', 'serial_number', req.params.id, { fields: keys });
      res.json({ item });
    } catch { return fail(res, 500, 'SERIAL_UPDATE_FAILED'); }
  });

  // -------------------------------------------------------------------------
  // Accessories, bundles, attachments
  // -------------------------------------------------------------------------
  app.get('/api/db/product-relations', ...readAll, async (req, res) => {
    const values = []; const where = [];
    if (req.query.productId) { values.push(req.query.productId); where.push(`pr.product_id=$${values.length}`); }
    if (req.query.relatedId) { values.push(req.query.relatedId); where.push(`pr.related_id=$${values.length}`); }
    try {
      const items = (await query(`SELECT pr.*, p.sku AS product_sku, p.name AS product_name, r.sku AS related_sku, r.name AS related_name
        FROM product_relations pr JOIN products p ON p.id=pr.product_id JOIN products r ON r.id=pr.related_id
        ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY pr.relation_type LIMIT 200`, values)).rows;
      res.json({ items });
    } catch { return fail(res, 500, 'RELATION_QUERY_FAILED'); }
  });

  app.post('/api/db/product-relations', ...admin, async (req, res) => {
    const parsed = z.object({
      productId: uuid, relatedId: uuid, relationType: z.enum(['essential_accessory', 'optional_accessory', 'spare_part', 'substitute', 'complement']),
      required: z.boolean().optional(), quantity: z.number().positive().optional(), includedInPrice: z.boolean().optional(), notes: z.string().max(1000).optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_RELATION');
    if (parsed.data.productId === parsed.data.relatedId) return fail(res, 400, 'RELATION_SELF_REFERENCE');
    const d = parsed.data;
    try {
      const item = (await query(`INSERT INTO product_relations(product_id,related_id,relation_type,required,quantity,included_in_price,notes)
        VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(product_id,related_id,relation_type) DO UPDATE SET required=EXCLUDED.required,quantity=EXCLUDED.quantity,included_in_price=EXCLUDED.included_in_price,notes=EXCLUDED.notes RETURNING *`,
        [d.productId, d.relatedId, d.relationType, d.required ?? false, d.quantity ?? 1, d.includedInPrice ?? false, d.notes || null])).rows[0];
      await audit(req.user.sub, 'product_relation_saved', 'product', d.productId, { relatedId: d.relatedId, type: d.relationType });
      res.status(201).json({ item });
    } catch { return fail(res, 500, 'RELATION_WRITE_FAILED'); }
  });

  app.get('/api/db/bundles', ...readAll, async (_req, res) => {
    try {
      const bundles = (await query('SELECT * FROM bundles ORDER BY created_at DESC LIMIT 100')).rows;
      const items = (await query('SELECT bi.*, p.sku AS product_sku, p.name AS product_name, v.sku AS variant_sku FROM bundle_items bi JOIN products p ON p.id=bi.product_id LEFT JOIN product_variants v ON v.id=bi.variant_id')).rows;
      res.json({ items: bundles.map((b) => ({ ...b, lines: items.filter((i) => i.bundle_id === b.id) })) });
    } catch { return fail(res, 500, 'BUNDLE_QUERY_FAILED'); }
  });

  app.post('/api/db/bundles', ...admin, async (req, res) => {
    const parsed = z.object({
      code: z.string().trim().min(1).max(40), name: z.string().trim().min(1).max(160), description: z.string().max(1000).optional(),
      productId: uuid.nullable().optional(), price: z.number().nonnegative().nullable().optional(),
      items: z.array(z.object({ productId: uuid, variantId: uuid.nullable().optional(), quantity: z.number().positive(), deductStock: z.boolean().optional() })).min(1).max(50),
    }).strict().safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_BUNDLE');
    const d = parsed.data;
    try {
      const item = await withTransaction(async (c) => {
        const b = (await c.query('INSERT INTO bundles(code,name,description,product_id,price) VALUES($1,$2,$3,$4,$5) ON CONFLICT(code) DO UPDATE SET name=EXCLUDED.name,description=EXCLUDED.description,product_id=EXCLUDED.product_id,price=EXCLUDED.price,active=true RETURNING *', [d.code, d.name, d.description || null, d.productId || null, d.price ?? null])).rows[0];
        await c.query('DELETE FROM bundle_items WHERE bundle_id=$1', [b.id]);
        for (const line of d.items) await c.query('INSERT INTO bundle_items(bundle_id,product_id,variant_id,quantity,deduct_stock) VALUES($1,$2,$3,$4,$5)', [b.id, line.productId, line.variantId || null, line.quantity, line.deductStock ?? true]);
        await c.query('INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5)', [req.user.sub, 'bundle_saved', 'bundle', b.id, { lines: d.items.length }]);
        return b;
      });
      res.status(201).json({ item });
    } catch (e) { return fail(res, e?.code === '23505' ? 409 : 500, e?.code === '23505' ? 'BUNDLE_CODE_EXISTS' : 'BUNDLE_WRITE_FAILED'); }
  });

  app.get('/api/db/attachments', ...readAll, async (req, res) => {
    const entityType = String(req.query.entityType || ''); const entityId = String(req.query.entityId || '');
    if ((entityType && !entityId) || (!entityType && entityId)) return fail(res, 400, 'INVALID_ATTACHMENT_FILTER');
    try {
      const items = (await query(`SELECT a.*, u.full_name AS uploaded_by_name FROM attachments a LEFT JOIN app_users u ON u.id=a.uploaded_by
        WHERE ($1='' OR (a.entity_type=$1 AND a.entity_id=$2::uuid)) ORDER BY a.created_at DESC LIMIT 200`, [entityType, entityId || null])).rows;
      res.json({ items });
    } catch { return fail(res, 500, 'ATTACHMENT_QUERY_FAILED'); }
  });

  app.post('/api/db/attachments', ...[auth, allow('admin', 'warehouse', 'sales')], async (req, res) => {
    const parsed = z.object({
      entityType: z.enum(['product', 'variant', 'batch', 'serial_number', 'organization', 'invoice', 'supplier']), entityId: uuid,
      fileName: z.string().trim().min(1).max(200), fileUrl: z.string().trim().min(1).max(1000),
      mimeType: z.string().max(120).optional(), category: z.string().max(80).optional(), description: z.string().max(1000).optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_ATTACHMENT');
    const d = parsed.data;
    try {
      const item = (await query('INSERT INTO attachments(entity_type,entity_id,file_name,file_url,mime_type,category,description,uploaded_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *', [d.entityType, d.entityId, d.fileName, d.fileUrl, d.mimeType || null, d.category || null, d.description || null, req.user.sub])).rows[0];
      await audit(req.user.sub, 'attachment_added', d.entityType, d.entityId, { fileName: d.fileName });
      res.status(201).json({ item });
    } catch { return fail(res, 500, 'ATTACHMENT_WRITE_FAILED'); }
  });

  // -------------------------------------------------------------------------
  // Reports
  // -------------------------------------------------------------------------
  app.get('/api/db/reports/catalog', ...readAll, async (req, res) => {
    const values = []; const where = [];
    if (req.query.categoryId) { if (!uuid.safeParse(req.query.categoryId).success) return fail(res, 400, 'INVALID_CATEGORY_ID'); values.push(req.query.categoryId); where.push(`v.category_id=$${values.length}`); }
    if (req.query.brandId) { if (!uuid.safeParse(req.query.brandId).success) return fail(res, 400, 'INVALID_BRAND_ID'); values.push(req.query.brandId); where.push(`product_id IN (SELECT id FROM products WHERE brand_id=$${values.length})`); }
    if (req.query.search) { values.push('%' + String(req.query.search).slice(0, 100) + '%'); where.push(`(v.product_name ILIKE $${values.length} OR v.product_sku ILIKE $${values.length} OR v.variant_sku ILIKE $${values.length} OR v.barcode ILIKE $${values.length})`); }
    values.push(Math.min(Math.max(Number(req.query.limit) || 200, 1), 1000));
    try { res.json({ items: (await query(`SELECT v.*, p.main_image FROM vw_catalog_items v JOIN products p ON p.id=v.product_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY v.category,v.product_name LIMIT $${values.length}`, values)).rows }); }
    catch { return fail(res, 500, 'CATALOG_REPORT_FAILED'); }
  });

  app.get('/api/db/reports/alerts', ...readOps, async (req, res) => {
    try {
      const [lowStock, expiring, expired, quarantined, missingBarcode, missingOrigin, warranty] = await Promise.all([
        query(`SELECT p.id,p.sku,p.name,COALESCE(SUM(sb.quantity-sb.reserved),0) AS available FROM products p LEFT JOIN batches b ON b.product_id=p.id AND b.status='active' LEFT JOIN stock_balances sb ON sb.batch_id=b.id WHERE p.active=true GROUP BY p.id HAVING COALESCE(SUM(sb.quantity-sb.reserved),0)<=COALESCE((SELECT threshold FROM alert_rules WHERE code='LOW_STOCK'),10) ORDER BY available LIMIT 200`),
        query(`SELECT p.sku,p.name,b.batch_no,b.expiry_date,(b.expiry_date-CURRENT_DATE) AS days FROM batches b JOIN products p ON p.id=b.product_id WHERE b.status='active' AND b.expiry_date BETWEEN CURRENT_DATE AND CURRENT_DATE+90 ORDER BY b.expiry_date LIMIT 200`),
        query(`SELECT p.sku,p.name,b.batch_no,b.expiry_date FROM batches b JOIN products p ON p.id=b.product_id WHERE b.expiry_date<CURRENT_DATE ORDER BY b.expiry_date LIMIT 200`),
        query(`SELECT p.sku,p.name,b.batch_no,b.status FROM batches b JOIN products p ON p.id=b.product_id WHERE b.status<>'active' ORDER BY b.batch_no LIMIT 200`),
        query("SELECT id,sku,name FROM products WHERE active=true AND barcode IS NULL AND NOT EXISTS (SELECT 1 FROM barcodes WHERE entity_type='product' AND entity_id=products.id) LIMIT 200"),
        query('SELECT id,sku,name FROM products WHERE active=true AND country_id IS NULL LIMIT 200'),
        query('SELECT serial_number,model,warranty_end,(warranty_end-CURRENT_DATE) AS days FROM serial_numbers WHERE warranty_end IS NOT NULL AND warranty_end<=CURRENT_DATE+30 ORDER BY warranty_end LIMIT 200'),
      ]);
      res.json({ lowStock: lowStock.rows, expiring: expiring.rows, expired: expired.rows, quarantined: quarantined.rows, missingBarcode: missingBarcode.rows, missingOrigin: missingOrigin.rows, warranty: warranty.rows });
    } catch { return fail(res, 500, 'ALERT_REPORT_FAILED'); }
  });

  app.get('/api/db/reports/inventory-transactions', ...readOps, async (req, res) => {
    const values = []; const where = [];
    if (req.query.productId) { if (!uuid.safeParse(req.query.productId).success) return fail(res, 400, 'INVALID_PRODUCT_ID'); values.push(req.query.productId); where.push(`product_id=$${values.length}`); }
    if (req.query.from) { values.push(req.query.from); where.push(`created_at>=$${values.length}::date`); }
    if (req.query.to) { values.push(req.query.to); where.push(`created_at<$${values.length}::date + interval '1 day'`); }
    values.push(Math.min(Math.max(Number(req.query.limit) || 200, 1), 1000));
    try { res.json({ items: (await query(`SELECT it.*, p.name AS product_name, w.name AS warehouse_name FROM inventory_transactions it JOIN products p ON p.id=it.product_id JOIN warehouses w ON w.id=it.warehouse_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY it.created_at DESC LIMIT $${values.length}`, values)).rows }); }
    catch { return fail(res, 500, 'INVENTORY_TRANSACTION_REPORT_FAILED'); }
  });

  // -------------------------------------------------------------------------
  // Excel-style import/export (CSV template + JSON rows)
  // -------------------------------------------------------------------------
  const importHeaders = ['SKU', 'اسم الصنف', 'الاسم بالإنجليزية', 'المجموعة الرئيسية', 'المجموعة الفرعية', 'العلامة التجارية', 'الموديل', 'الوصف', 'بلد الصنع', 'الشركة المصنعة', 'نوع الصنف', 'المقاس', 'اللون', 'النوع', 'المادة', 'الوحدة الأساسية', 'وحدة الشراء', 'معامل تحويل الشراء', 'وحدة البيع', 'معامل تحويل البيع', 'الباركود', 'باركود الوحدة', 'باركود العبوة', 'يحتاج تشغيلة', 'يحتاج تاريخ إنتاج', 'يحتاج تاريخ انتهاء', 'يحتاج رقم تسلسلي', 'مدة الضمان', 'تكلفة الشراء', 'سعر البيع', 'سعر الجملة', 'نسبة الضريبة', 'الحد الأدنى للمخزون', 'نقطة إعادة الطلب', 'المستودع', 'الرف', 'ملاحظات', 'حالة الصنف'];

  app.get('/api/db/import/template', ...readOps, (_req, res) => {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename=mednova-products-template.csv');
    res.send('\ufeff' + importHeaders.join(',') + '\r\n');
  });

  const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
  const bool = (v) => /^(1|true|yes|نعم|ي)$/i.test(String(v ?? ''));

  app.post('/api/db/import/products', ...admin, async (req, res) => {
    const parsed = z.object({ rows: z.array(z.record(z.any())).min(1).max(2000), dryRun: z.boolean().optional() }).strict().safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_IMPORT_PAYLOAD');
    const accepted = []; const rejected = [];
    try {
      await withTransaction(async (c) => {
        const seen = new Set();
        for (let i = 0; i < parsed.data.rows.length; i++) {
          const r = parsed.data.rows[i];
          const get = (...keys) => { for (const k of keys) if (r[k] !== undefined && r[k] !== null && String(r[k]).trim() !== '') return String(r[k]).trim(); return ''; };
          const sku = get('SKU', 'sku', 'رمز الصنف').toUpperCase();
          const name = get('اسم الصنف', 'name', 'Name');
          const errors = [];
          if (!sku) errors.push('SKU مطلوب');
          if (!name) errors.push('اسم الصنف مطلوب');
          if (seen.has(sku)) errors.push('SKU مكرر في الملف');
          seen.add(sku);
          const price = num(get('سعر البيع', 'price', 'Sale Price'));
          const cost = num(get('تكلفة الشراء', 'cost', 'Purchase Cost'));
          const wholesale = num(get('سعر الجملة', 'wholesale', 'Wholesale Price'));
          if (price !== null && price < 0) errors.push('سعر البيع سالب');
          if (cost !== null && cost < 0) errors.push('تكلفة الشراء سالبة');
          const categoryName = get('المجموعة الرئيسية', 'category', 'Category');
          const subCategory = get('المجموعة الفرعية', 'subcategory', 'Sub Category');
          if (errors.length) { rejected.push({ row: i + 1, sku, errors }); continue; }

          let categoryId = null;
          if (categoryName) {
            const cat = (await c.query('SELECT id FROM categories WHERE name=$1 OR code=$1 LIMIT 1', [categoryName])).rows[0];
            if (cat) categoryId = cat.id;
            else if (!parsed.data.dryRun) categoryId = (await c.query('INSERT INTO categories(code,name,description) VALUES($1,$1,$2) ON CONFLICT(name) DO UPDATE SET name=EXCLUDED.name RETURNING id', [categoryName.slice(0, 40).toUpperCase().replace(/\s+/g, '_'), subCategory || null])).rows[0].id;
          }
          const existing = (await c.query('SELECT id FROM products WHERE sku=$1', [sku])).rows[0];
          let productId;
          if (parsed.data.dryRun) productId = existing?.id || '00000000-0000-0000-0000-000000000000';
          else if (existing) {
            productId = existing.id;
            await c.query('UPDATE products SET name=$2,category_id=$3,min_stock=$4,reorder_point=$5,tax_rate=$6,active=true WHERE id=$1', [productId, name, categoryId, num(get('الحد الأدنى للمخزون')) ?? 0, num(get('نقطة إعادة الطلب')) ?? 0, num(get('نسبة الضريبة')) ?? 0]);
          } else {
            productId = (await c.query(`INSERT INTO products(sku,name,category_id,unit,product_type,barcode,storage_instructions,min_stock,reorder_point,tax_rate,technical_specs)
              VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
              [sku, name, categoryId, get('الوحدة الأساسية') || 'PIECE', 'consumable', get('الباركود') || null, get('ملاحظات') || null,
               num(get('الحد الأدنى للمخزون')) ?? 0, num(get('نقطة إعادة الطلب')) ?? 0, num(get('نسبة الضريبة')) ?? 0,
               JSON.stringify({ source: 'excel_import', sub_category: subCategory || null })])).rows[0].id;
            await c.query('INSERT INTO product_units(product_id,unit_code,unit_label,conversion_to_base,is_base_unit) VALUES($1,\'BASE\',$2,1,true)', [productId, get('الوحدة الأساسية') || 'قطعة']);
            const buy = get('وحدة الشراء'); const buyFactor = num(get('معامل تحويل الشراء'));
            if (buy && buyFactor && buyFactor > 0) await c.query('INSERT INTO product_units(product_id,unit_code,unit_label,conversion_to_base,is_purchase_unit) VALUES($1,$2,$2,$3,true) ON CONFLICT(product_id,unit_code) DO NOTHING', [productId, buy.toUpperCase(), buyFactor]);
            const sell = get('وحدة البيع'); const sellFactor = num(get('معامل تحويل البيع'));
            if (sell && sellFactor && sellFactor > 0) await c.query('INSERT INTO product_units(product_id,unit_code,unit_label,conversion_to_base,is_sale_unit) VALUES($1,$2,$2,$3,true) ON CONFLICT(product_id,unit_code) DO NOTHING', [productId, sell.toUpperCase(), sellFactor]);
          }

          const variantSku = [sku, get('المقاس'), get('اللون'), get('النوع')].filter(Boolean).join('-').toUpperCase();
          const hasVariant = Boolean(get('المقاس') || get('اللون') || get('النوع'));
          if (hasVariant && !parsed.data.dryRun) {
            const v = (await c.query(`INSERT INTO product_variants(product_id,sku,name,barcode,sale_price,purchase_cost,min_stock,reorder_point)
              VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(sku) DO UPDATE SET name=EXCLUDED.name,active=true RETURNING id`,
              [productId, variantSku, [name, get('المقاس'), get('اللون'), get('النوع')].filter(Boolean).join(' — '), get('باركود الوحدة') || null, price ?? null, cost ?? null, num(get('الحد الأدنى للمخزون')) ?? 0, num(get('نقطة إعادة الطلب')) ?? 0])).rows[0];
            for (const [attrCode, attrValue] of [['SIZE', get('المقاس')], ['COLOR', get('اللون')], ['TYPE', get('النوع')], ['MATERIAL', get('المادة')]]) {
              if (!attrValue) continue;
              const av = (await c.query('SELECT av.id FROM attribute_values av JOIN attributes a ON a.id=av.attribute_id WHERE a.code=$1 AND (av.value=$2 OR av.label=$2) LIMIT 1', [attrCode, attrValue])).rows[0];
              if (av) await c.query('INSERT INTO variant_attribute_values(variant_id,attribute_value_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [v.id, av.id]);
            }
          }
          if (!parsed.data.dryRun && price !== null) await c.query('INSERT INTO product_prices(product_id,price) VALUES($1,$2)', [productId, price]);
          if (!parsed.data.dryRun && wholesale !== null && wholesale !== price) await c.query('INSERT INTO product_prices(product_id,tier,price) VALUES($1,\'wholesale\',$2)', [productId, wholesale]);
          if (!parsed.data.dryRun) {
            const barcode = get('الباركود');
            if (barcode) await c.query("INSERT INTO barcodes(entity_type,entity_id,barcode,barcode_type,is_primary) VALUES('product',$1,$2,'ean13',true) ON CONFLICT(barcode) DO NOTHING", [productId, barcode]);
            await c.query('INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5)', [req.user.sub, 'product_imported', 'product', productId, { sku, row: i + 1 }]);
          }
          accepted.push({ row: i + 1, sku, name, variant: hasVariant ? variantSku : null });
        }
        if (parsed.data.dryRun) throw Object.assign(new Error('DRY_RUN'), { dryRun: true });
      });
      res.json({ accepted: accepted.length, rejected: rejected.length, acceptedRows: accepted, rejectedRows: rejected, dryRun: false });
    } catch (e) {
      if (e?.dryRun) return res.json({ accepted: accepted.length, rejected: rejected.length, acceptedRows: accepted, rejectedRows: rejected, dryRun: true });
      return fail(res, 500, 'IMPORT_FAILED');
    }
  });

  app.get('/api/db/export/products', ...readOps, async (_req, res) => {
    try {
      const rows = (await query(`SELECT p.sku,p.name,p.name_en,c.name AS category,p.unit,COALESCE(v.count,0) AS variants,pp.price,
        COALESCE(s.available,0) AS available FROM products p
        LEFT JOIN categories c ON c.id=p.category_id
        LEFT JOIN (SELECT product_id,count(*)::int AS count FROM product_variants GROUP BY product_id) v ON v.product_id=p.id
        LEFT JOIN product_prices pp ON pp.id=(SELECT id FROM product_prices WHERE product_id=p.id ORDER BY valid_from DESC LIMIT 1)
        LEFT JOIN (SELECT b.product_id,SUM(sb.quantity-sb.reserved) AS available FROM batches b JOIN stock_balances sb ON sb.batch_id=b.id WHERE b.status='active' GROUP BY b.product_id) s ON s.product_id=p.id
        WHERE p.active=true ORDER BY c.name,p.name LIMIT 5000`)).rows;
      const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const lines = [['SKU', 'الاسم', 'الاسم الإنجليزي', 'المجموعة', 'الوحدة', 'المتغيرات', 'السعر', 'المتاح'].map(esc).join(',')];
      for (const r of rows) lines.push([r.sku, r.name, r.name_en, r.category, r.unit, r.variants, r.price, r.available].map(esc).join(','));
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename=mednova-products.csv');
      res.send('\ufeff' + lines.join('\r\n'));
    } catch { return fail(res, 500, 'EXPORT_FAILED'); }
  });
  // -------------------------------------------------------------------------
  // Tranche K — phase 2 of the smart catalog knowledge plan
  // -------------------------------------------------------------------------

  app.get('/api/db/term-dictionary', ...readAll, async (req, res) => {
    try {
      const { q, family, type } = req.query || {};
      const params = [];
      const where = ['active = true'];
      if (q) { params.push(`%${String(q)}%`); where.push(`(term ILIKE $${params.length} OR normalized_term ILIKE $${params.length})`); }
      if (family) { params.push(String(family)); where.push(`family = $${params.length}`); }
      if (type) { params.push(String(type)); where.push(`term_type = $${params.length}`); }
      const rows = (await query(`SELECT * FROM term_dictionary WHERE ${where.join(' AND ')} ORDER BY language, term LIMIT 500`, params)).rows;
      res.json({ terms: rows, count: rows.length });
    } catch { return fail(res, 500, 'TERM_DICTIONARY_QUERY_FAILED'); }
  });

  const termSchema = z.object({
    term: z.string().trim().min(1).max(200),
    normalizedTerm: z.string().trim().min(1).max(200).optional(),
    language: z.enum(['ar', 'en', 'mixed']).optional(),
    termType: z.enum(['canonical', 'synonym', 'abbreviation', 'ocr_error', 'forbidden']).optional(),
    family: z.string().max(80).nullable().optional(),
    confidence: z.number().min(0).max(1).optional(),
    isForbidden: z.boolean().optional(),
    notes: z.string().max(500).nullable().optional(),
    active: z.boolean().optional(),
  }).strict();

  app.post('/api/db/term-dictionary', ...admin, async (req, res) => {
    const p = termSchema.safeParse(req.body || {});
    if (!p.success) return fail(res, 400, 'INVALID_TERM');
    const b = p.data;
    try {
      const r = await query(`INSERT INTO term_dictionary(term,normalized_term,language,term_type,family,confidence,is_forbidden,notes,active,source)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'manual') RETURNING *`,
        [b.term, b.normalizedTerm || b.term.toLowerCase(), b.language || 'ar', b.termType || 'synonym',
         b.family ?? null, b.confidence ?? 0.9, b.isForbidden ?? false, b.notes ?? null, b.active ?? true]);
      await audit(req.user.sub, 'term.create', 'term_dictionary', r.rows[0].id, { term: b.term });
      res.status(201).json(r.rows[0]);
    } catch { return fail(res, 400, 'TERM_CREATE_FAILED'); }
  });

  app.post('/api/db/terms/normalize', ...readAll, async (req, res) => {
    const text = String(req.body?.text || '').trim();
    if (!text) return fail(res, 400, 'TEXT_REQUIRED');
    try {
      const rows = (await query(`SELECT * FROM term_dictionary WHERE active=true`)).rows;
      const lowered = text.toLowerCase();
      const matches = rows.filter((r) => lowered.includes(String(r.term).toLowerCase()) || lowered.includes(String(r.normalized_term).toLowerCase()));
      const forbidden = matches.filter((r) => r.is_forbidden || r.term_type === 'forbidden');
      const canonical = matches.filter((r) => r.term_type === 'canonical');
      res.json({
        input: text,
        normalized: text.replace(/\s+/g, ' ').trim(),
        matches: matches.slice(0, 20),
        forbidden: forbidden.map((r) => ({ term: r.term, family: r.family, notes: r.notes })),
        suggestedFamily: canonical[0]?.family || matches[0]?.family || null,
        suggestedTerm: canonical[0]?.term || matches[0]?.term || null,
      });
    } catch { return fail(res, 500, 'TERM_NORMALIZE_FAILED'); }
  });

  app.post('/api/db/products/suggest-enhanced', ...readAll, async (req, res) => {
    const name = String(req.body?.name || '').trim();
    if (!name) return fail(res, 400, 'NAME_REQUIRED');
    try {
      const terms = (await query(`SELECT * FROM term_dictionary WHERE active=true`)).rows;
      const lowered = name.toLowerCase();
      const matchedTerms = terms.filter((t) => lowered.includes(String(t.term).toLowerCase()));
      const families = [...new Set(matchedTerms.map((t) => t.family).filter(Boolean))];
      const forbidden = matchedTerms.filter((t) => t.is_forbidden || t.term_type === 'forbidden');
      const similar = (await query(`SELECT id,name,sku,profile_id FROM products WHERE active=true AND (name ILIKE $1 OR name_en ILIKE $1) LIMIT 5`, [`%${name.slice(0, 20)}%`])).rows;
      res.json({
        name,
        matchedTerms: matchedTerms.slice(0, 30),
        families,
        forbiddenConflations: forbidden.map((t) => ({ term: t.term, family: t.family, notes: t.notes })),
        similarProducts: similar,
        hint: families.length ? `Detected families: ${families.join(', ')}` : 'No dictionary match — review manually',
      });
    } catch { return fail(res, 500, 'SUGGEST_ENHANCED_FAILED'); }
  });

  app.post('/api/db/extract-entities', ...readAll, async (req, res) => {
    const name = String(req.body?.name || '').trim();
    if (!name) return fail(res, 400, 'NAME_REQUIRED');
    try {
      const terms = (await query(`SELECT * FROM term_dictionary WHERE active=true`)).rows;
      const lowered = name.toLowerCase();
      const matched = terms.filter((t) => lowered.includes(String(t.term).toLowerCase()));
      const strengthMatch = name.match(/(\d+(?:[.,]\d+)?)\s*(mg|mcg|g|ml|iu|%|mmol)/i);
      const formKeywords = ['tablet', 'capsule', 'syrup', 'injection', 'ointment', 'cream', 'drops', 'spray', 'powder', 'solution', 'suspension', 'gel', 'patch', 'inhaler'];
      const forms = formKeywords.filter((f) => lowered.includes(f));
      const brands = (await query(`SELECT id, code, name FROM brands`)).rows;
      const brand = brands.find((b) => lowered.includes(String(b.name).toLowerCase()) || lowered.includes(String(b.code).toLowerCase()));
      const manufacturers = (await query(`SELECT id, code, name FROM manufacturers`)).rows;
      const manufacturer = manufacturers.find((m) => lowered.includes(String(m.name).toLowerCase()));
      const units = (await query(`SELECT id, code, name FROM units`)).rows;
      const unit = units.find((u) => lowered.includes(String(u.name).toLowerCase()) || lowered.includes(String(u.code).toLowerCase()));
      res.json({
        input: name,
        entities: {
          brand: brand ? { id: brand.id, name: brand.name } : null,
          manufacturer: manufacturer ? { id: manufacturer.id, name: manufacturer.name } : null,
          strength: strengthMatch ? { value: strengthMatch[1], unit: strengthMatch[2] } : null,
          form: forms[0] || null,
          unit: unit ? { id: unit.id, name: unit.name } : null,
          dictionaryTerms: matched.slice(0, 20).map((t) => ({ term: t.term, family: t.family, type: t.term_type })),
          forbiddenConflations: matched.filter((t) => t.is_forbidden).map((t) => ({ term: t.term, family: t.family, notes: t.notes })),
        },
        confidence: matched.length ? Math.min(0.9, 0.3 + matched.length * 0.1) : 0.2,
      });
    } catch { return fail(res, 500, 'ENTITY_EXTRACTION_FAILED'); }
  });

  const recallSchema = z.object({
    productId: uuid, title: z.string().trim().min(1).max(200), reason: z.string().trim().min(1).max(2000),
    severity: z.enum(['low', 'medium', 'high', 'critical']).optional(),
    status: z.enum(['open', 'investigating', 'resolved', 'closed']).optional(),
    batchNumber: z.string().max(80).nullable().optional(),
    lotNumber: z.string().max(80).nullable().optional(),
    affectedQuantity: z.number().nonnegative().nullable().optional(),
    resolutionNotes: z.string().max(2000).nullable().optional(),
  }).strict();

  app.get('/api/db/recalls', ...readOps, async (req, res) => {
    try {
      const { productId, status } = req.query || {};
      const params = []; const where = [];
      if (productId) { params.push(String(productId)); where.push(`product_id=$${params.length}`); }
      if (status) { params.push(String(status)); where.push(`status=$${params.length}`); }
      const sql = `SELECT r.*, p.name AS product_name, u.full_name AS reported_by_name FROM product_recall_cases r JOIN products p ON p.id=r.product_id LEFT JOIN app_users u ON u.id=r.reported_by ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY r.reported_at DESC LIMIT 200`;
      const rows = (await query(sql, params)).rows;
      res.json({ recalls: rows, count: rows.length });
    } catch { return fail(res, 500, 'RECALLS_QUERY_FAILED'); }
  });

  app.post('/api/db/recalls', ...admin, async (req, res) => {
    const p = recallSchema.safeParse(req.body || {});
    if (!p.success) return fail(res, 400, 'INVALID_RECALL');
    const b = p.data;
    try {
      const r = await withTransaction(async (c) => {
        const ins = await c.query(`INSERT INTO product_recall_cases(product_id,title,reason,severity,status,batch_number,lot_number,affected_quantity,reported_by)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
          [b.productId, b.title, b.reason, b.severity || 'medium', b.status || 'open', b.batchNumber ?? null, b.lotNumber ?? null, b.affectedQuantity ?? null, req.user.sub]);
        await c.query(`INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,'recall.create','product_recall',$2,$3)`,
          [req.user.sub, ins.rows[0].id, { productId: b.productId, severity: b.severity || 'medium' }]);
        return ins.rows[0];
      });
      res.status(201).json(r);
    } catch { return fail(res, 500, 'RECALL_CREATE_FAILED'); }
  });

  app.patch('/api/db/recalls/:id', ...admin, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return fail(res, 400, 'INVALID_ID');
    const p = z.object({
      status: z.enum(['open', 'investigating', 'resolved', 'closed']).optional(),
      severity: z.enum(['low', 'medium', 'high', 'critical']).optional(),
      resolutionNotes: z.string().max(2000).nullable().optional(),
      title: z.string().trim().min(1).max(200).optional(),
      reason: z.string().trim().min(1).max(2000).optional(),
    }).strict().safeParse(req.body || {});
    if (!p.success) return fail(res, 400, 'INVALID_RECALL_PATCH');
    const b = p.data;
    try {
      const sets = []; const params = [];
      if (b.status !== undefined) { params.push(b.status); sets.push(`status=$${params.length}`); if (b.status === 'resolved' || b.status === 'closed') { params.push(req.user.sub); sets.push(`resolved_by=$${params.length}`); sets.push('resolved_at=now()'); } }
      if (b.severity !== undefined) { params.push(b.severity); sets.push(`severity=$${params.length}`); }
      if (b.resolutionNotes !== undefined) { params.push(b.resolutionNotes); sets.push(`resolution_notes=$${params.length}`); }
      if (b.title !== undefined) { params.push(b.title); sets.push(`title=$${params.length}`); }
      if (b.reason !== undefined) { params.push(b.reason); sets.push(`reason=$${params.length}`); }
      if (!sets.length) return fail(res, 400, 'NO_FIELDS');
      sets.push('updated_at=now()');
      params.push(req.params.id);
      const r = await query(`UPDATE product_recall_cases SET ${sets.join(',')} WHERE id=$${params.length} RETURNING *`, params);
      if (!r.rowCount) return fail(res, 404, 'RECALL_NOT_FOUND');
      res.json(r.rows[0]);
    } catch { return fail(res, 500, 'RECALL_UPDATE_FAILED'); }
  });

  const complaintSchema = z.object({
    productId: uuid, description: z.string().trim().min(1).max(4000),
    complainant: z.string().max(200).nullable().optional(),
    channel: z.enum(['phone', 'email', 'portal', 'field', 'regulator', 'other']).optional(),
    severity: z.enum(['low', 'medium', 'high', 'critical']).optional(),
    status: z.enum(['open', 'triaged', 'investigating', 'resolved', 'closed']).optional(),
    resolutionNotes: z.string().max(2000).nullable().optional(),
  }).strict();

  app.get('/api/db/complaints', ...readOps, async (req, res) => {
    try {
      const { productId, status } = req.query || {};
      const params = []; const where = [];
      if (productId) { params.push(String(productId)); where.push(`product_id=$${params.length}`); }
      if (status) { params.push(String(status)); where.push(`status=$${params.length}`); }
      const sql = `SELECT c.*, p.name AS product_name, u.full_name AS reported_by_name FROM product_complaint_cases c JOIN products p ON p.id=c.product_id LEFT JOIN app_users u ON u.id=c.reported_by ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY c.reported_at DESC LIMIT 200`;
      const rows = (await query(sql, params)).rows;
      res.json({ complaints: rows, count: rows.length });
    } catch { return fail(res, 500, 'COMPLAINTS_QUERY_FAILED'); }
  });

  app.post('/api/db/complaints', ...readOps, async (req, res) => {
    const p = complaintSchema.safeParse(req.body || {});
    if (!p.success) return fail(res, 400, 'INVALID_COMPLAINT');
    const b = p.data;
    try {
      const r = await query(`INSERT INTO product_complaint_cases(product_id,complainant,channel,description,severity,status,reported_by)
        VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [b.productId, b.complainant ?? null, b.channel || 'phone', b.description, b.severity || 'medium', b.status || 'open', req.user.sub]);
      await audit(req.user.sub, 'complaint.create', 'product_complaint', r.rows[0].id, { productId: b.productId, severity: b.severity || 'medium' });
      res.status(201).json(r.rows[0]);
    } catch { return fail(res, 500, 'COMPLAINT_CREATE_FAILED'); }
  });

  app.patch('/api/db/complaints/:id', ...admin, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return fail(res, 400, 'INVALID_ID');
    const p = z.object({
      status: z.enum(['open', 'triaged', 'investigating', 'resolved', 'closed']).optional(),
      severity: z.enum(['low', 'medium', 'high', 'critical']).optional(),
      resolutionNotes: z.string().max(2000).nullable().optional(),
    }).strict().safeParse(req.body || {});
    if (!p.success) return fail(res, 400, 'INVALID_COMPLAINT_PATCH');
    const b = p.data;
    try {
      const sets = []; const params = [];
      if (b.status !== undefined) { params.push(b.status); sets.push(`status=$${params.length}`); if (b.status === 'resolved' || b.status === 'closed') { params.push(req.user.sub); sets.push(`resolved_by=$${params.length}`); sets.push('resolved_at=now()'); } }
      if (b.severity !== undefined) { params.push(b.severity); sets.push(`severity=$${params.length}`); }
      if (b.resolutionNotes !== undefined) { params.push(b.resolutionNotes); sets.push(`resolution_notes=$${params.length}`); }
      if (!sets.length) return fail(res, 400, 'NO_FIELDS');
      sets.push('updated_at=now()');
      params.push(req.params.id);
      const r = await query(`UPDATE product_complaint_cases SET ${sets.join(',')} WHERE id=$${params.length} RETURNING *`, params);
      if (!r.rowCount) return fail(res, 404, 'COMPLAINT_NOT_FOUND');
      res.json(r.rows[0]);
    } catch { return fail(res, 500, 'COMPLAINT_UPDATE_FAILED'); }
  });

  const marketSchema = z.object({
    productId: uuid.nullable().optional(),
    signalType: z.enum(['price', 'availability', 'demand', 'tender', 'competitor', 'regulation', 'other']),
    source: z.string().trim().min(1).max(200),
    value: z.string().max(500).nullable().optional(),
    numericValue: z.number().nullable().optional(),
    notes: z.string().max(2000).nullable().optional(),
  }).strict();

  app.get('/api/db/market-signals', ...readOps, async (req, res) => {
    try {
      const { productId, signalType } = req.query || {};
      const params = []; const where = [];
      if (productId) { params.push(String(productId)); where.push(`product_id=$${params.length}`); }
      if (signalType) { params.push(String(signalType)); where.push(`signal_type=$${params.length}`); }
      const sql = `SELECT m.*, p.name AS product_name, u.full_name AS created_by_name FROM market_signals m LEFT JOIN products p ON p.id=m.product_id LEFT JOIN app_users u ON u.id=m.created_by ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY m.observed_at DESC LIMIT 200`;
      const rows = (await query(sql, params)).rows;
      res.json({ signals: rows, count: rows.length });
    } catch { return fail(res, 500, 'MARKET_SIGNALS_QUERY_FAILED'); }
  });

  app.post('/api/db/market-signals', ...readOps, async (req, res) => {
    const p = marketSchema.safeParse(req.body || {});
    if (!p.success) return fail(res, 400, 'INVALID_MARKET_SIGNAL');
    const b = p.data;
    try {
      const r = await query(`INSERT INTO market_signals(product_id,signal_type,source,value,numeric_value,notes,created_by)
        VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [b.productId ?? null, b.signalType, b.source, b.value ?? null, b.numericValue ?? null, b.notes ?? null, req.user.sub]);
      res.status(201).json(r.rows[0]);
    } catch { return fail(res, 500, 'MARKET_SIGNAL_CREATE_FAILED'); }
  });

  app.post('/api/db/profile-values/bulk-verify', ...admin, async (req, res) => {
    const p = z.object({
      items: z.array(z.object({ productId: uuid, fieldCode: z.string().trim().min(1).max(80) })).min(1).max(500),
      toStatus: z.enum(['confirmed', 'reviewed', 'suggested']).default('confirmed'),
      reason: z.string().max(500).optional(),
    }).strict().safeParse(req.body || {});
    if (!p.success) return fail(res, 400, 'INVALID_BULK_VERIFY');
    const b = p.data;
    try {
      const result = await withTransaction(async (c) => {
        let updated = 0;
        for (const it of b.items) {
          const cur = (await c.query('SELECT verification_status FROM product_profile_values WHERE product_id=$1 AND field_code=$2', [it.productId, it.fieldCode])).rows[0];
          if (!cur) continue;
          await c.query(`UPDATE product_profile_values SET verification_status=$1, verified_by=$2, verified_at=now(), updated_at=now() WHERE product_id=$3 AND field_code=$4`,
            [b.toStatus, req.user.sub, it.productId, it.fieldCode]);
          await c.query(`INSERT INTO bulk_review_actions(product_id,field_code,from_status,to_status,reason,performed_by) VALUES($1,$2,$3,$4,$5,$6)`,
            [it.productId, it.fieldCode, cur.verification_status, b.toStatus, b.reason ?? null, req.user.sub]);
          updated++;
        }
        await c.query(`INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,'profile.bulk_verify','bulk_review',gen_random_uuid(),$2)`,
          [req.user.sub, { count: updated, toStatus: b.toStatus }]);
        return { updated, total: b.items.length };
      });
      res.json(result);
    } catch { return fail(res, 500, 'BULK_VERIFY_FAILED'); }
  });

  app.get('/api/db/bulk-review-actions', ...readOps, async (req, res) => {
    try {
      const rows = (await query(`SELECT b.*, p.name AS product_name, u.full_name AS performed_by_name FROM bulk_review_actions b JOIN products p ON p.id=b.product_id LEFT JOIN app_users u ON u.id=b.performed_by ORDER BY b.performed_at DESC LIMIT 200`)).rows;
      res.json({ actions: rows, count: rows.length });
    } catch { return fail(res, 500, 'BULK_REVIEW_QUERY_FAILED'); }
  });

  app.get('/api/store/products/:id/sources', async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return fail(res, 400, 'INVALID_PRODUCT_ID');
    try {
      const product = (await query('SELECT id,name,name_en,sku,active FROM products WHERE id=$1 AND active=true', [req.params.id])).rows[0];
      if (!product) return fail(res, 404, 'PRODUCT_NOT_FOUND');
      const values = (await query(`SELECT ppv.field_code, ppv.value, ppv.value_label, ppv.source, ppv.confidence, ppv.verification_status, ppv.verified_at,
        ae.source_type, ae.source_ref, ae.source_url, ae.source_page, ae.source_region, ae.raw_value, ae.normalized_value, ae.unit_original, ae.unit_normalized
        FROM product_profile_values ppv
        LEFT JOIN attribute_evidence ae ON ae.id = ppv.evidence_id
        WHERE ppv.product_id=$1 AND ppv.verification_status IN ('confirmed','reviewed') ORDER BY ppv.field_code`, [req.params.id])).rows;
      res.json({ product: { id: product.id, name: product.name, nameEn: product.name_en, sku: product.sku }, sources: values });
    } catch { return fail(res, 500, 'PUBLIC_SOURCES_FAILED'); }
  });

  app.post('/api/db/import/text', ...admin, async (req, res) => {
    const text = String(req.body?.text || '').trim();
    const format = String(req.body?.format || 'csv').toLowerCase();
    if (!text) return fail(res, 400, 'TEXT_REQUIRED');
    try {
      const lines = text.split(/\r?\n/).filter((l) => l.trim());
      const rows = [];
      for (const line of lines) {
        const cols = format === 'tsv' ? line.split('\t') : line.split(',').map((c) => c.replace(/^"|"$/g, '').replace(/""/g, '"'));
        rows.push(cols.map((c) => c.trim()));
      }
      res.json({ format, rowCount: rows.length, rows: rows.slice(0, 1000), truncated: rows.length > 1000 });
    } catch { return fail(res, 500, 'TEXT_IMPORT_FAILED'); }
  });

  // Phase 4.3: safe, preview-first CSV batches share this module's validated
  // createProductRecord path and audit helpers, but live in their own module.
  registerProductImportRoutes({ app, auth, allow, query, withTransaction, fullProductSchema, createProductRecord });
}
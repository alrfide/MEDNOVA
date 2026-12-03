// Idempotent fixtures for the live API test suite.
//
// The suite runs against a real migrated database and expects a handful of
// baseline rows (admin + buyer accounts, a supplier/buyer organization, a
// warehouse, units, a category tree, product profiles, facets, a compliant
// stock-free product and a published product with generated SVG artwork plus
// sellable stock). A freshly migrated schema has none of these, so this script
// provisions them without overwriting existing data. It is safe to run
// repeatedly and is wired as the API package `pretest` step.
//
// On a blank schema it first runs the project's canonical seeds in order
// (catalog -> directories -> profiles). On an already-seeded database those
// steps are skipped, so local data is not rewritten. Facets are seeded from the
// canonical directory values when none are visible yet, because migration 017
// can only copy them at migration time (before the profile seed exists).
//
// Usage (from the repository root):
//   DATABASE_URL=postgres://user:pass@localhost:5432/mednova \
//     node apps/api/scripts/seed-test-fixtures.mjs
//
// Set MEDNOVA_SKIP_FIXTURES=1 to opt out.
import pg from 'pg';
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashPassword } from '../src/security/userAuth.mjs';

if (process.env.MEDNOVA_SKIP_FIXTURES === '1') {
  console.log('Test fixtures skipped (MEDNOVA_SKIP_FIXTURES=1)');
  process.exit(0);
}

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.warn('DATABASE_URL is not set; skipping test fixtures');
  process.exit(0);
}

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'Admin@Mednova2026';
const BUYER_PASSWORD = process.env.BUYER_PASSWORD || 'Buyer@Mednova2026';
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));

const client = new pg.Client({ connectionString: databaseUrl });
await client.connect();

const tableExists = async name => Boolean(
  (await client.query('SELECT to_regclass($1) AS t', [name])).rows[0].t
);

const countRows = async (table, where = '') => {
  if (!(await tableExists(table))) return 0;
  const row = (await client.query(`SELECT count(*)::int AS c FROM ${table} ${where}`)).rows[0];
  return Number(row?.c || 0);
};

// Run one of the canonical seeds as a separate process. They need their own
// connections (and commit before this script opens a transaction), and they are
// already idempotent by design.
const runSeed = name => new Promise((resolve, reject) => {
  const child = spawn(process.execPath, [join(SCRIPT_DIR, name)], {
    cwd: process.cwd(),
    env: process.env,
    stdio: 'inherit',
  });
  child.on('error', reject);
  child.on('exit', code => code === 0
    ? resolve()
    : reject(new Error(`${name} exited with code ${code}`)));
});

const ensureUser = async ({ username, password, role, fullName, email }) => {
  const existing = (await client.query('SELECT id FROM app_users WHERE username=$1', [username])).rows[0];
  if (existing) {
    // Do not reset a real password; only make sure the fixture account can log in.
    await client.query(
      `UPDATE app_users SET status='active',failed_login_count=0,locked_until=NULL
       WHERE id=$1 AND (status<>'active' OR failed_login_count<>0 OR locked_until IS NOT NULL)`,
      [existing.id]
    );
    return { id: existing.id, created: false };
  }
  const hash = await hashPassword(password);
  const inserted = (await client.query(
    `INSERT INTO app_users(username,full_name,email,role,status,password_hash)
     VALUES($1,$2,$3,$4,'active',$5) RETURNING id`,
    [username, fullName, email, role, hash]
  )).rows[0];
  return { id: inserted.id, created: true };
};

const ensureOrganization = async ({ name, type, registrationNo }) => {
  const existing = (await client.query(
    'SELECT id FROM organizations WHERE type=$1 AND registration_no=$2',
    [type, registrationNo]
  )).rows[0];
  if (existing) return { id: existing.id, created: false };
  const inserted = (await client.query(
    `INSERT INTO organizations(name,type,registration_no,active)
     VALUES($1,$2,$3,true) RETURNING id`,
    [name, type, registrationNo]
  )).rows[0];
  return { id: inserted.id, created: true };
};

const ensureWarehouse = async () => {
  const existing = (await client.query("SELECT id FROM warehouses WHERE code='MAIN'")).rows[0];
  if (existing) {
    await client.query("UPDATE warehouses SET active=true WHERE id=$1 AND active=false", [existing.id]);
    return { id: existing.id, created: false };
  }
  const inserted = (await client.query(
    `INSERT INTO warehouses(code,name,address,active)
     VALUES('MAIN','المستودع الرئيسي','صنعاء - المجمع الطبي',true) RETURNING id`
  )).rows[0];
  return { id: inserted.id, created: true };
};

// A dedicated root section keeps the synthetic fixtures from polluting the
// canonical catalog groups while still giving them a public category.
const ensureCategory = async () => {
  const existing = (await client.query("SELECT id FROM categories WHERE code='TESTFIX'")).rows[0];
  if (existing) {
    await client.query("UPDATE categories SET active=true WHERE id=$1 AND active=false", [existing.id]);
    return { id: existing.id, created: false };
  }
  const inserted = (await client.query(
    `INSERT INTO categories(name,code,description,active)
     VALUES('أصناف اختبار','TESTFIX','Synthetic fixtures for the automated test suite',true)
     ON CONFLICT(name) DO UPDATE SET active=true,code=COALESCE(categories.code,'TESTFIX')
     RETURNING id`
  )).rows[0];
  return { id: inserted.id, created: true };
};

// A compliant product that stays sellable in the public catalog. The financial
// one never has stock so the purchase cycle can always pick it regardless of
// which warehouse the test selects; the gallery one carries sellable stock.
const ensureCompliantProduct = async ({ sku, name, categoryId, withStock }) => {
  const existing = (await client.query('SELECT id FROM products WHERE sku=$1', [sku])).rows[0];
  let id;
  if (existing) {
    id = existing.id;
    await client.query(
      `UPDATE products SET active=true,status='active',can_sell=true,
         category_id=COALESCE(category_id,$2),product_type='consumable',
         rx_required=false,controlled_schedule='none',registration_status='verified',
         registration_expiry=NULL,device_class=NULL,leaflet_required=false,
         main_image=COALESCE(main_image,$3)
       WHERE id=$1`,
      [id, categoryId, `/images/products/${sku}.svg`]
    );
  } else {
    id = (await client.query(
      `INSERT INTO products(sku,name,generic_name,category_id,unit,pack_size,
         product_type,active,status,can_sell,main_image,rx_required,
         controlled_schedule,registration_status,device_class,leaflet_required)
       VALUES($1,$2,$2,$3,'piece',1,'consumable',true,'active',true,$4,false,
         'none','verified',NULL,false)
       RETURNING id`,
      [sku, name, categoryId, `/images/products/${sku}.svg`]
    )).rows[0].id;
  }

  await client.query(
    `INSERT INTO product_units(product_id,unit_code,unit_label,conversion_to_base,is_base_unit,allow_purchase,allow_sale)
     VALUES($1,'piece','قطعة',1,true,true,true)
     ON CONFLICT(product_id,unit_code) DO NOTHING`,
    [id]
  );

  // Pin the base price to a date safely before any UTC/local day boundary so
  // the pricing engine (which uses the UTC day) always resolves it.
  await client.query(
    `INSERT INTO product_prices(product_id,organization_id,tier,price,currency,valid_from)
     SELECT $1,NULL,NULL,100,'YER',DATE '2020-01-01'
     WHERE NOT EXISTS (
       SELECT 1 FROM product_prices WHERE product_id=$1 AND organization_id IS NULL
     )`,
    [id]
  );
  await client.query(
    `UPDATE product_prices SET valid_from=DATE '2020-01-01'
     WHERE product_id=$1 AND organization_id IS NULL AND valid_from > DATE '2020-01-01'`,
    [id]
  );

  if (withStock) {
    const batch = (await client.query(
      `INSERT INTO batches(product_id,batch_no,expiry_date,unit_cost,status)
       VALUES($1,'TEST-GALLERY-BATCH',(CURRENT_DATE + interval '730 days')::date,10,'active')
       ON CONFLICT(product_id,batch_no) DO UPDATE SET status='active'
       RETURNING id`,
      [id]
    )).rows[0];
    const warehouse = (await client.query("SELECT id FROM warehouses WHERE code='MAIN'")).rows[0];
    await client.query(
      `INSERT INTO stock_balances(warehouse_id,batch_id,quantity,reserved)
       VALUES($1,$2,100,0)
       ON CONFLICT(warehouse_id,batch_id) DO UPDATE SET quantity=GREATEST(stock_balances.quantity,100)`,
      [warehouse.id, batch.id]
    );
  }

  return { id, created: !existing };
};

const facetOptions = async (attributeCode, fallback) => {
  if (!(await tableExists('attribute_values')) || !(await tableExists('attributes'))) return fallback;
  const rows = (await client.query(
    `SELECT av.label FROM attribute_values av JOIN attributes a ON a.id=av.attribute_id
     WHERE a.code=$1 AND av.label IS NOT NULL AND btrim(av.label)<>''
     ORDER BY av.sort_order,av.label LIMIT 8`,
    [attributeCode]
  )).rows.map(row => String(row.label).trim());
  const values = [...new Set(rows)];
  return (values.length ? values : fallback).map(value => ({ value, label: value }));
};

// Migration 017 copies facets from profile fields only when profiles already
// exist, so a fresh schema needs them seeded here after the profile seed.
const ensureFacet = async ({ code, label, inputType, multiple, sortOrder, options }) => {
  const exists = (await client.query(
    `SELECT 1 FROM search_facets
     WHERE visible=true AND channel_id IS NULL AND lower(field_code)=lower($1) LIMIT 1`,
    [code]
  )).rows[0];
  if (exists) return { created: false };
  await client.query(
    `INSERT INTO search_facets(field_code,label,input_type,multiple,visible,sort_order,config)
     VALUES($1,$2,$3,$4,true,$5,$6::jsonb)`,
    [code, label, inputType, multiple, sortOrder, JSON.stringify({ options })]
  );
  return { created: true };
};

try {
  if (!(await tableExists('app_users')) || !(await tableExists('products'))) {
    console.warn('Database is not migrated; skipping test fixtures');
    process.exit(0);
  }

  // Provision the canonical baseline only when the schema is still blank.
  const seeds = [];
  if ((await countRows('categories')) === 0) seeds.push('seed-medical-catalog.mjs');
  if ((await countRows('units')) === 0) seeds.push('seed-phase1-directories.mjs');
  if ((await countRows('product_profiles')) === 0) seeds.push('seed-product-profiles.mjs');
  for (const seed of seeds) {
    console.log(`Seeding canonical baseline: ${seed}`);
    await runSeed(seed);
  }

  // The catalog seed writes CURRENT_DATE (server local midnight) while the
  // pricing engine compares against the UTC day. In zones ahead of UTC that can
  // make today's seeded price look future-dated for a few hours. Clamp only
  // today's seed rows, so past prices and scheduled future prices are left
  // untouched on an existing database.
  await client.query(
    `UPDATE product_prices pp SET valid_from=DATE '2020-01-01'
     WHERE pp.valid_from = CURRENT_DATE
       AND CURRENT_DATE > (now() AT TIME ZONE 'UTC')::date
       AND EXISTS (SELECT 1 FROM products p
         WHERE p.id=pp.product_id AND p.technical_specs ? 'seed_kind')`
  );

  await client.query('BEGIN');

  const admin = await ensureUser({
    username: 'admin', password: ADMIN_PASSWORD, role: 'admin',
    fullName: 'مدير النظام', email: 'admin@mednova.local',
  });
  const buyer = await ensureUser({
    username: 'buyer', password: BUYER_PASSWORD, role: 'buyer',
    fullName: 'مشتري اختبار', email: 'buyer@mednova.local',
  });

  const supplier = await ensureOrganization({
    name: 'مورد اختبار', type: 'supplier', registrationNo: 'TEST-SUPPLIER',
  });
  const buyerOrg = await ensureOrganization({
    name: 'صيدلية اختبار', type: 'pharmacy', registrationNo: 'TEST-BUYER',
  });
  const warehouse = await ensureWarehouse();
  const category = await ensureCategory();

  const financialProduct = await ensureCompliantProduct({
    sku: 'TEST-FIN-COMPLIANT', name: 'منتج اختبار مالي', categoryId: category.id, withStock: false,
  });
  const galleryProduct = await ensureCompliantProduct({
    sku: 'TEST-GALLERY-SVG', name: 'منتج اختبار المعرض', categoryId: category.id, withStock: true,
  });

  const sizeFacet = await ensureFacet({
    code: 'SIZE', label: 'المقاس', inputType: 'select', multiple: false, sortOrder: 1,
    options: await facetOptions('SIZE', ['S', 'M', 'L', 'XL']),
  });
  const colorFacet = await ensureFacet({
    code: 'COLOR', label: 'اللون', inputType: 'multi_select', multiple: true, sortOrder: 2,
    options: await facetOptions('COLOR', ['أبيض', 'أزرق', 'أسود']),
  });

  await client.query(
    `INSERT INTO user_organizations(user_id,organization_id)
     VALUES($1,$2) ON CONFLICT(user_id,organization_id) DO NOTHING`,
    [buyer.id, buyerOrg.id]
  );

  await client.query('COMMIT');

  const status = value => (value.created ? 'created' : 'existing');
  console.log('Test fixtures ready:', JSON.stringify({
    seeds, admin: status(admin), buyer: status(buyer), supplier: status(supplier),
    buyerOrganization: status(buyerOrg), warehouse: status(warehouse), category: status(category),
    financialProduct: status(financialProduct), galleryProduct: status(galleryProduct),
    sizeFacet: status(sizeFacet), colorFacet: status(colorFacet),
  }));
} catch (error) {
  await client.query('ROLLBACK').catch(() => {});
  console.error('Test fixtures failed:', error.message);
  process.exitCode = 1;
} finally {
  await client.end();
}

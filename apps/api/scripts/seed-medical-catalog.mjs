// Seed MEDNOVA with a fully categorized medical-supplies catalog.
// Run from the repository root:
//   DATABASE_URL=postgres://user:pass@localhost:5432/mednova node apps/api/scripts/seed-medical-catalog.mjs
//
// Idempotent: categories/products are upserted by unique name/SKU, prices are
// inserted only when missing, and stock/batches use fixed seed numbers.
import pg from 'pg';
import { catalogGroups } from './medical-catalog-data.mjs';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error('DATABASE_URL is required');
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: databaseUrl });
const client = await pool.connect();
const expiryDate = new Date(Date.now() + 730 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

try {
  await client.query('BEGIN');

  const warehouse = await client.query(
    `INSERT INTO warehouses(code, name, address, active)
     VALUES('MAIN', 'المستودع الرئيسي', 'صنعاء - المجمع الطبي', true)
     ON CONFLICT(code) DO UPDATE SET name=EXCLUDED.name
     RETURNING id`
  );
  const warehouseId = warehouse.rows[0].id;

  const summary = [];

  for (const group of catalogGroups) {
    const category = await client.query(
      `INSERT INTO categories(name, parent_id)
       VALUES($1, NULL)
       ON CONFLICT(name) DO UPDATE SET name=EXCLUDED.name
       RETURNING id`,
      [group.name]
    );
    const categoryId = category.rows[0].id;
    let inserted = 0;

    for (const [name, sku, unit, kind, price] of group.items) {
      const product = await client.query(
        `INSERT INTO products(
           sku, name, category_id, unit, pack_size, product_type, active,
           sterile, single_use, requires_serial_tracking, warranty_months,
           storage_instructions, technical_specs, regulatory_details
         )
         VALUES($1,$2,$3,$4,1,$5,true,$6,$7,$8,$9,$10,$11,$12)
         ON CONFLICT(sku) DO UPDATE SET
           name=EXCLUDED.name,
           category_id=EXCLUDED.category_id,
           unit=EXCLUDED.unit,
           product_type=EXCLUDED.product_type,
           active=true
         RETURNING id`,
        [
          sku,
          name,
          categoryId,
          unit,
          kind,
          kind === 'consumable',
          kind === 'consumable',
          kind === 'device',
          kind === 'device' ? 12 : null,
          kind === 'medicine' ? 'يُحفظ في مكان بارد وجاف بعيداً عن الضوء المباشر.' : 'يُحفظ في مكان نظيف وجاف.',
          JSON.stringify({ seed_group: group.code, seed_unit: unit, seed_kind: kind }),
          JSON.stringify({ seed_group_name: group.name, source: 'local-seed' }),
        ]
      );
      const productId = product.rows[0].id;
      inserted += 1;

      await client.query(
        `INSERT INTO product_units(product_id, unit_code, unit_label, conversion_to_base, is_base_unit, allow_purchase, allow_sale)
         VALUES($1, 'BASE', $2, 1, true, true, true)
         ON CONFLICT(product_id, unit_code) DO UPDATE SET
           unit_label=EXCLUDED.unit_label, is_base_unit=true`,
        [productId, unit]
      );

      await client.query(
        `INSERT INTO product_prices(product_id, organization_id, tier, price, currency, valid_from, valid_to)
         SELECT $1, NULL, NULL, $2, 'YER', CURRENT_DATE, NULL
         WHERE NOT EXISTS (
           SELECT 1 FROM product_prices
           WHERE product_id=$1 AND organization_id IS NULL AND tier IS NULL AND valid_to IS NULL
         )`,
        [productId, price]
      );

      const batch = await client.query(
        `INSERT INTO batches(product_id, batch_no, expiry_date, unit_cost, status)
         VALUES($1, $2, $3, $4, 'active')
         ON CONFLICT(product_id, batch_no) DO UPDATE SET status='active'
         RETURNING id`,
        [productId, `SEED-${sku}`, expiryDate, (Number(price) * 0.78).toFixed(2)]
      );
      const batchId = batch.rows[0].id;
      const quantity = kind === 'device' ? 8 : kind === 'medicine' ? 40 : 120;

      await client.query(
        `INSERT INTO stock_balances(warehouse_id, batch_id, quantity, reserved)
         VALUES($1, $2, $3, 0)
         ON CONFLICT(warehouse_id, batch_id) DO NOTHING`,
        [warehouseId, batchId, quantity]
      );
    }

    summary.push([group.code, group.name, inserted]);
  }

  await client.query('COMMIT');

  const counts = await pool.query(
    `SELECT (SELECT count(*)::int FROM categories) AS categories,
            (SELECT count(*)::int FROM products) AS products,
            (SELECT count(*)::int FROM product_units) AS units,
            (SELECT count(*)::int FROM product_prices) AS prices,
            (SELECT count(*)::int FROM batches) AS batches,
            (SELECT count(*)::int FROM stock_balances) AS stock_rows`
  );
  console.log('Catalog seed complete:', JSON.stringify(counts.rows[0]));
  for (const [code, name, n] of summary) console.log(`${code.padEnd(4)} ${name}: ${n}`);
} catch (error) {
  await client.query('ROLLBACK');
  console.error('Catalog seed failed:', error.message);
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}

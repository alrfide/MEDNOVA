import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { pool } from './pool.js';
const here=path.dirname(fileURLToPath(import.meta.url));
const migrations=[
 {version:'001_initial',file:path.resolve(here,'../../migrations/001_initial.sql')},
 {version:'002_accounting',file:path.resolve(here,'../../migrations/002_accounting.sql')},
 {version:'003_notifications',file:path.resolve(here,'../../migrations/003_notifications.sql')},
 {version:'004_auth_hardening',file:path.resolve(here,'../../migrations/004_auth_hardening.sql')},
 {version:'005_medical_catalog_and_units',file:path.resolve(here,'../../migrations/005_medical_catalog_and_units.sql')},
 {version:'006_transaction_unit_snapshots',file:path.resolve(here,'../../migrations/006_transaction_unit_snapshots.sql')},
 {version:'007_password_reset',file:path.resolve(here,'../../migrations/007_password_reset.sql')},
 {version:'008_offers',file:path.resolve(here,'../../migrations/008_offers.sql')},
 {version:'009_pricing_reservations',file:path.resolve(here,'../../migrations/009_pricing_reservations.sql')},
 {version:'010_batch_safety',file:path.resolve(here,'../../migrations/010_batch_safety.sql')},
  {version:'011_phase1_catalog',file:path.resolve(here,'../../migrations/011_phase1_catalog.sql')},
  {version:'012_stage1_accountability',file:path.resolve(here,'../../migrations/012_stage1_accountability.sql')},
  {version:'013_product_timestamps',file:path.resolve(here,'../../migrations/013_product_timestamps.sql')},
  {version:'014_product_visuals',file:path.resolve(here,'../../migrations/014_product_visuals.sql')},
  {version:'015_expand_product_types',file:path.resolve(here,'../../migrations/015_expand_product_types.sql')},
  {version:'016_product_profiles',file:path.resolve(here,'../../migrations/016_product_profiles.sql')},
  {version:'017_admin_control_plane',file:path.resolve(here,'../../migrations/017_admin_control_plane.sql')},
  {version:'018_fix_page_block_unique',file:path.resolve(here,'../../migrations/018_fix_page_block_unique.sql')},
  {version:'019_public_storefront_settings',file:path.resolve(here,'../../migrations/019_public_storefront_settings.sql')},
  {version:'020_secure_preview_tokens',file:path.resolve(here,'../../migrations/020_secure_preview_tokens.sql')},
  {version:'021_sellable_stock_view',file:path.resolve(here,'../../migrations/021_sellable_stock_view.sql')},
  {version:'022_idempotency_keys',file:path.resolve(here,'../../migrations/022_idempotency_keys.sql')},
  {version:'023_product_reviews',file:path.resolve(here,'../../migrations/023_product_reviews.sql')},
  {version:'024_payment_providers',file:path.resolve(here,'../../migrations/024_payment_providers.sql')},
  {version:'025_tenant_rls',file:path.resolve(here,'../../migrations/025_tenant_rls.sql')},
  {version:'026_product_enrichment',file:path.resolve(here,'../../migrations/026_product_enrichment.sql')},
  {version:'027_regulated_product_compliance',file:path.resolve(here,'../../migrations/027_regulated_product_compliance.sql')},
  {version:'028_product_content_and_analytics',file:path.resolve(here,'../../migrations/028_product_content_and_analytics.sql')},
  {version:'029_product_content_snapshot_hardening',file:path.resolve(here,'../../migrations/029_product_content_snapshot_hardening.sql')},
  {version:'030_storefront_navigation_and_facets',file:path.resolve(here,'../../migrations/030_storefront_navigation_and_facets.sql')},
  {version:'031_catalog_knowledge_foundation',file:path.resolve(here,'../../migrations/031_catalog_knowledge_foundation.sql')},
  {version:'032_recall_complaint_market_and_bulk_review',file:path.resolve(here,'../../migrations/032_recall_complaint_market_and_bulk_review.sql')},
  {version:'033_quote_to_delivery',file:path.resolve(here,'../../migrations/033_quote_to_delivery.sql')},
  {version:'034_store_checkout_and_orders',file:path.resolve(here,'../../migrations/034_store_checkout_and_orders.sql')},
  {version:'035_storefront_merchandising',file:path.resolve(here,'../../migrations/035_storefront_merchandising.sql')},
  {version:'036_store_support_center',file:path.resolve(here,'../../migrations/036_store_support_center.sql')},
  {version:'037_storefront_rls_hardening',file:path.resolve(here,'../../migrations/037_storefront_rls_hardening.sql')},
  {version:'038_store_order_pack_selection',file:path.resolve(here,'../../migrations/038_store_order_pack_selection.sql')},
  {version:'039_user_permissions',file:path.resolve(here,'../../migrations/039_user_permissions.sql')},
  {version:'040_financial_core',file:path.resolve(here,'../../migrations/040_financial_core.sql')},
  {version:'041_banking_and_cheques',file:path.resolve(here,'../../migrations/041_banking_and_cheques.sql')},
  {version:'042_fixed_assets',file:path.resolve(here,'../../migrations/042_fixed_assets.sql')},
  {version:'043_budgets',file:path.resolve(here,'../../migrations/043_budgets.sql')},
  {version:'044_fiscal_closing',file:path.resolve(here,'../../migrations/044_fiscal_closing.sql')},
  {version:'045_payroll',file:path.resolve(here,'../../migrations/045_payroll.sql')},
  {version:'046_tax_reports',file:path.resolve(here,'../../migrations/046_tax_reports.sql')},
  {version:'047_cash_vouchers',file:path.resolve(here,'../../migrations/047_cash_vouchers.sql')},
  {version:'048_multi_currency',file:path.resolve(here,'../../migrations/048_multi_currency.sql')},
  {version:'049_advanced_payroll_assets_wht',file:path.resolve(here,'../../migrations/049_advanced_payroll_assets_wht.sql')},
  {version:'050_branches_profit_centers_approvals_dividends',file:path.resolve(here,'../../migrations/050_branches_profit_centers_approvals_dividends.sql')},
  {version:'051_inventory_write_off',file:path.resolve(here,'../../migrations/051_inventory_write_off.sql')}
];
export async function migrate(){
 if(!pool) throw new Error('DATABASE_NOT_CONFIGURED');
 const client=await pool.connect(); const applied:string[]=[];
 let locked=false;
 try {
  // Session-level advisory lock: two API instances cannot apply the same
  // migration at the same time during a rolling start.
  await client.query("SELECT pg_advisory_lock(hashtext('mednova_schema_migrations'))");
  locked=true;
  await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  await client.query('ALTER TABLE schema_migrations ADD COLUMN IF NOT EXISTS checksum text');
  const known=new Map<string,string|null>((await client.query('SELECT version,checksum FROM schema_migrations')).rows.map((r:any)=>[String(r.version),r.checksum??null]));
  for(const item of migrations){
   const sql=await fs.readFile(item.file,'utf8');
   const checksum=createHash('sha256').update(sql).digest('hex');
   const previous=known.get(item.version);
   if(previous && previous!==checksum) throw new Error(`MIGRATION_CHECKSUM_MISMATCH:${item.version}`);
   await client.query('BEGIN');
   try {
    const exists=await client.query('SELECT version FROM schema_migrations WHERE version=$1',[item.version]);
    if(exists.rowCount===0){
     await client.query(sql.replace(/^BEGIN;\s*/,'').replace(/\s*COMMIT;\s*$/,''));
     await client.query('INSERT INTO schema_migrations(version,checksum) VALUES ($1,$2)',[item.version,checksum]);
     applied.push(item.version);
    }
    await client.query('COMMIT');
   } catch(error){await client.query('ROLLBACK');throw error;}
  }
  return {applied,latest:migrations.at(-1)?.version};
 } finally {
  if(locked) await client.query("SELECT pg_advisory_unlock(hashtext('mednova_schema_migrations'))").catch(()=>{});
  client.release();
 }
}

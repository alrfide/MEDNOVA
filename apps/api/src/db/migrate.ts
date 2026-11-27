import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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
  {version:'019_public_storefront_settings',file:path.resolve(here,'../../migrations/019_public_storefront_settings.sql')}
];
export async function migrate(){
 if(!pool) throw new Error('DATABASE_NOT_CONFIGURED');
 const client=await pool.connect(); const applied:string[]=[];
 try {
  await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  for(const item of migrations){
   await client.query('BEGIN');
   try {
    const exists=await client.query('SELECT version FROM schema_migrations WHERE version=$1',[item.version]);
    if(exists.rowCount===0){const sql=await fs.readFile(item.file,'utf8');await client.query(sql.replace(/^BEGIN;\s*/,'').replace(/\s*COMMIT;\s*$/,''));await client.query('INSERT INTO schema_migrations(version) VALUES ($1)',[item.version]);applied.push(item.version);}
    await client.query('COMMIT');
   } catch(error){await client.query('ROLLBACK');throw error;}
  }
  return {applied,latest:migrations.at(-1)?.version};
 } finally {client.release();}
}

import { Pool, type QueryResultRow } from 'pg';
import { AsyncLocalStorage } from 'node:async_hooks';

const connectionString = process.env.DATABASE_URL;
export const pool = connectionString ? new Pool({
  connectionString,
  max: Number(process.env.DB_POOL_MAX || 10),
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
  ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED !== 'false' } : undefined,
}) : null;

export type TenantContext = { tenantId?: string | null; userId?: string | null; bypass?: boolean };
const tenantStorage = new AsyncLocalStorage<TenantContext>();

/** Runs the rest of a request with RLS context available to every query. */
export function withTenantContext<T>(context: TenantContext, fn: () => T | Promise<T>): Promise<T> {
  return Promise.resolve(tenantStorage.run(context, fn));
}
export function currentTenantContext(): TenantContext {
  return tenantStorage.getStore() || {};
}

const contextParams = (context: TenantContext) => [
  ['app.tenant_id', context.tenantId || ''],
  ['app.user_id', context.userId || ''],
  ['app.bypass_tenant', context.bypass ? 'true' : 'false'],
];
async function applyContext(client:any, context:TenantContext, local:boolean) {
  for (const [key, value] of contextParams(context)) {
    await client.query('SELECT set_config($1,$2,$3)', [key, value, local]);
  }
}
async function clearContext(client:any) {
  for (const [key] of contextParams({})) {
    await client.query('SELECT set_config($1,$2,false)', [key, '']);
  }
}

export async function query<T extends QueryResultRow = any>(sql:string, params:unknown[]=[]){
  if(!pool) throw new Error('DATABASE_NOT_CONFIGURED');
  const context = currentTenantContext();
  if (!context.tenantId && !context.userId && !context.bypass) return pool.query<T>(sql, params as any);
  const client = await pool.connect();
  try {
    await applyContext(client, context, false);
    return await client.query<T>(sql, params as any);
  } finally {
    await clearContext(client).catch(() => {});
    client.release();
  }
}
export async function withTransaction<T>(fn:(client:any)=>Promise<T>):Promise<T>{
  if(!pool) throw new Error('DATABASE_NOT_CONFIGURED');
  const client=await pool.connect();
  try {
    await client.query('BEGIN');
    await applyContext(client, currentTenantContext(), true);
    const result=await fn(client);
    await client.query('COMMIT');
    return result;
  }
  catch(error){ await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}
export async function closePool(){ if(pool) await pool.end(); }

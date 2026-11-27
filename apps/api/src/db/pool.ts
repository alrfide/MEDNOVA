import { Pool, type QueryResultRow } from 'pg';

const connectionString = process.env.DATABASE_URL;
export const pool = connectionString ? new Pool({
  connectionString,
  max: Number(process.env.DB_POOL_MAX || 10),
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
  ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED !== 'false' } : undefined,
}) : null;

export async function query<T extends QueryResultRow = any>(sql:string, params:unknown[]=[]){
  if(!pool) throw new Error('DATABASE_NOT_CONFIGURED');
  return pool.query<T>(sql, params as any);
}
export async function withTransaction<T>(fn:(client:any)=>Promise<T>):Promise<T>{
  if(!pool) throw new Error('DATABASE_NOT_CONFIGURED');
  const client=await pool.connect();
  try { await client.query('BEGIN'); const result=await fn(client); await client.query('COMMIT'); return result; }
  catch(error){ await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}
export async function closePool(){ if(pool) await pool.end(); }

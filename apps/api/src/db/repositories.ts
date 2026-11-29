import { query, withTransaction } from './pool.js';
export const productRepository={
 list:async({limit=50,offset=0,search=''}:{limit?:number;offset?:number;search?:string}={})=>{
  const term=String(search).trim();
  return (await query(`SELECT p.id,p.sku,p.barcode,p.name,p.generic_name,p.unit,p.pack_size,p.dosage_form,p.concentration,p.manufacturer,p.active,p.product_type,p.brand,p.model,p.origin_country,p.color,p.size_label,p.material,p.sterile,p.single_use,p.requires_serial_tracking,p.warranty_months,p.storage_instructions,p.technical_specs,p.regulatory_details,p.main_image,
    COALESCE((SELECT jsonb_agg(jsonb_build_object('id',u.id,'unit_code',u.unit_code,'unit_label',u.unit_label,'conversion_to_base',u.conversion_to_base,'is_base_unit',u.is_base_unit,'allow_purchase',u.allow_purchase,'allow_sale',u.allow_sale) ORDER BY u.is_base_unit DESC,u.unit_label) FROM product_units u WHERE u.product_id=p.id),'[]'::jsonb) AS units, (SELECT pp.price FROM product_prices pp WHERE pp.product_id=p.id AND (pp.valid_to IS NULL OR pp.valid_to>=CURRENT_DATE) ORDER BY pp.valid_from DESC LIMIT 1) AS price, c.name AS category
   FROM products p LEFT JOIN categories c ON c.id=p.category_id WHERE p.active=true AND ($1 = '' OR p.sku ILIKE '%' || $1 || '%' OR p.name ILIKE '%' || $1 || '%' OR p.generic_name ILIKE '%' || $1 || '%' OR p.barcode ILIKE '%' || $1 || '%' OR p.brand ILIKE '%' || $1 || '%' OR p.model ILIKE '%' || $1 || '%' OR p.color ILIKE '%' || $1 || '%' OR p.size_label ILIKE '%' || $1 || '%') ORDER BY p.name LIMIT $2 OFFSET $3`,[term,limit,offset])).rows;
 },
 create:async(input:any)=>withTransaction(async(client)=>{
  const result=await client.query(`INSERT INTO products(sku,barcode,name,generic_name,unit,pack_size,dosage_form,concentration,manufacturer,product_type,brand,model,origin_country,color,size_label,material,sterile,single_use,requires_serial_tracking,warranty_months,storage_instructions,technical_specs,regulatory_details)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22::jsonb,$23::jsonb) RETURNING *`,
   [input.sku,input.barcode||null,input.name,input.generic_name||null,input.unit||'piece',input.pack_size||1,input.dosage_form||null,input.concentration||null,input.manufacturer||null,input.product_type||'medicine',input.brand||null,input.model||null,input.origin_country||null,input.color||null,input.size_label||null,input.material||null,input.sterile??null,input.single_use??null,input.requires_serial_tracking??false,input.warranty_months??null,input.storage_instructions||null,JSON.stringify(input.technical_specs||{}),JSON.stringify(input.regulatory_details||{})]);
  const product=result.rows[0];
  const units=Array.isArray(input.units)&&input.units.length?input.units:[{unit_code:input.unit||'piece',unit_label:input.unit||'حبة',conversion_to_base:1,is_base_unit:true,allow_purchase:true,allow_sale:true}];
  if(units.filter((u:any)=>u.is_base_unit).length!==1) throw new Error('EXACTLY_ONE_BASE_UNIT_REQUIRED');
  for(const unit of units){
   const factor=Number(unit.conversion_to_base);
   if(!unit.unit_code||!unit.unit_label||!Number.isFinite(factor)||factor<=0) throw new Error('INVALID_PRODUCT_UNIT');
   if(unit.is_base_unit&&factor!==1) throw new Error('BASE_UNIT_FACTOR_MUST_BE_ONE');
   await client.query('INSERT INTO product_units(product_id,unit_code,unit_label,conversion_to_base,is_base_unit,allow_purchase,allow_sale) VALUES($1,$2,$3,$4,$5,$6,$7)',[product.id,unit.unit_code,unit.unit_label,factor,Boolean(unit.is_base_unit),unit.allow_purchase!==false,unit.allow_sale!==false]);
  }
  if(input.price!==undefined&&input.price!==null&&Number.isFinite(Number(input.price))&&Number(input.price)>=0){await client.query('INSERT INTO product_prices(product_id,price) VALUES($1,$2)',[product.id,Number(input.price)]);}
  return {...product,units:(await client.query('SELECT id,unit_code,unit_label,conversion_to_base,is_base_unit,allow_purchase,allow_sale FROM product_units WHERE product_id=$1 ORDER BY is_base_unit DESC,unit_label',[product.id])).rows};
 }),
 update:async(id:string,input:any)=>{const allowed:Record<string,string>={name:'name',generic_name:'generic_name',manufacturer:'manufacturer',dosage_form:'dosage_form',concentration:'concentration',storage_instructions:'storage_instructions',brand:'brand',active:'active'};const sets:string[]=[];const values:unknown[]=[];for(const [key,column] of Object.entries(allowed)){if(input[key]!==undefined){values.push(input[key]);sets.push(column+'=$'+values.length);}}if(!sets.length)return null;values.push(id);const result=await query('UPDATE products SET '+sets.join(', ')+' WHERE id=$'+values.length+' RETURNING *',values);return result.rows[0]||null;}
};
export const warehouseRepository={list:async()=> (await query('SELECT id,code,name,address,active FROM warehouses WHERE active=true ORDER BY name')).rows};

// Fixed-table repository factory. Table/column identifiers are compile-time constants;
// all user values remain parameterized. This is intentionally not a generic SQL endpoint.
function createRepository(table:string, fields:string[], orderBy:string='created_at') {
 const columns=fields.join(', ');
 return {
  list:async({limit=50,offset=0,filters={}}:{limit?:number;offset?:number;filters?:Record<string,unknown>}={})=>{
   const safeLimit=Math.max(1,Math.min(Number(limit)||50,100));
   const safeOffset=Math.max(0,Number(offset)||0);
   const clauses:string[]=[]; const values:unknown[]=[];
   for(const [key,value] of Object.entries(filters)){
    if(!fields.includes(key)) throw new Error('FILTER_NOT_ALLOWED');
    values.push(value); clauses.push(`${key} = $${values.length}`);
   }
   values.push(safeLimit); const limitParam=values.length;
   values.push(safeOffset); const offsetParam=values.length;
   const where=clauses.length?` WHERE ${clauses.join(' AND ')}`:'';
   return (await query(`SELECT ${columns} FROM ${table}${where} ORDER BY ${orderBy} DESC LIMIT $${limitParam} OFFSET $${offsetParam}`,values)).rows;
  },
  getById:async(id:string)=> (await query(`SELECT ${columns} FROM ${table} WHERE id=$1 LIMIT 1`,[id])).rows[0]||null,
  create:async(input:Record<string,unknown>)=>{
   const keys=Object.keys(input).filter(k=>fields.includes(k));
   if(!keys.length) throw new Error('REPOSITORY_FIELDS_REQUIRED');
   const values=keys.map(k=>input[k]);
   const placeholders=keys.map((_,i)=>`$${i+1}`).join(',');
   return (await query(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${placeholders}) RETURNING ${columns}`,values)).rows[0];
  }
 };
}

export const organizationRepository=createRepository('organizations',['id','name','type','registration_no','tax_no','phone','email','address','credit_limit','active','created_at'],'created_at');
export const supplierRepository={...createRepository('organizations',['id','name','type','registration_no','phone','email','address','active','created_at'],'created_at'),list:async({limit=50,offset=0}={})=>(await query("SELECT id,name,type,registration_no,phone,email,address,active,created_at FROM organizations WHERE type='supplier' AND active=true ORDER BY name LIMIT $1 OFFSET $2",[Math.max(1,Math.min(Number(limit)||50,100)),Math.max(0,Number(offset)||0)])).rows};
export const customerRepository={...createRepository('organizations',['id','name','type','registration_no','phone','email','address','credit_limit','active','created_at'],'created_at'),list:async({limit=50,offset=0}={})=>(await query("SELECT id,name,type,registration_no,phone,email,address,credit_limit,active,created_at FROM organizations WHERE type IN ('pharmacy','hospital','clinic','medical_center','other') AND active=true ORDER BY name LIMIT $1 OFFSET $2",[Math.max(1,Math.min(Number(limit)||50,100)),Math.max(0,Number(offset)||0)])).rows};
export const purchaseOrderRepository=createRepository('purchase_orders',['id','order_no','supplier_id','warehouse_id','status','currency','created_by','created_at'],'created_at');
export const salesOrderRepository=createRepository('sales_orders',['id','order_no','buyer_id','warehouse_id','status','created_by','created_at'],'created_at');
export const invoiceRepository=createRepository('invoices',['id','invoice_no','organization_id','order_id','type','total','paid','status','issued_at'],'issued_at');
export const paymentRepository=createRepository('payments',['id','invoice_id','amount','method','reference','status','recorded_by','created_at'],'created_at');
export const returnRepository=createRepository('returns',['id','return_no','source_invoice_id','organization_id','status','created_at'],'created_at');
export const transferRepository=createRepository('warehouse_transfers',['id','transfer_no','from_warehouse','to_warehouse','status','created_by','created_at'],'created_at');
export const batchRepository=createRepository('batches',['id','product_id','batch_no','expiry_date','unit_cost','supplier_id'],'expiry_date');
export const priceRepository=createRepository('product_prices',['id','product_id','organization_id','tier','price','currency','valid_from','valid_to'],'valid_from');
export const auditRepository=createRepository('audit_events',['id','actor_id','action','entity_type','entity_id','metadata','created_at'],'created_at');
export const notificationRepository=createRepository('notifications',['id','user_id','title','body','read_at','created_at'],'created_at');

export const inventoryRepository={
 getStock:async({productId,warehouseId}:{productId:string;warehouseId:string})=>(await query('SELECT sb.warehouse_id,b.product_id,b.id AS batch_id,b.batch_no,b.expiry_date,sb.quantity,sb.reserved,(sb.quantity-sb.reserved) AS available FROM stock_balances sb JOIN batches b ON b.id=sb.batch_id WHERE b.product_id=$1 AND sb.warehouse_id=$2 ORDER BY b.expiry_date NULLS LAST',[productId,warehouseId])).rows,
 movements:async({warehouseId,batchId,limit=100}:{warehouseId?:string;batchId?:string;limit?:number}={})=> (await query('SELECT id,warehouse_id,batch_id,type,quantity,reference_type,reference_id,notes,actor_id,created_at FROM stock_movements WHERE ($1::uuid IS NULL OR warehouse_id=$1) AND ($2::uuid IS NULL OR batch_id=$2) ORDER BY created_at DESC LIMIT $3',[warehouseId||null,batchId||null,Math.max(1,Math.min(Number(limit)||100,500))])).rows
};

export const userRepository={
 getById:async(id:string)=>(await query('SELECT id,username,full_name,email,phone,role,status,created_at,updated_at FROM app_users WHERE id=$1',[id])).rows[0]||null,
 list:async({limit=50,offset=0}={})=>(await query('SELECT id,username,full_name,email,phone,role,status,created_at,updated_at FROM app_users ORDER BY created_at DESC LIMIT $1 OFFSET $2',[Math.max(1,Math.min(Number(limit)||50,100)),Math.max(0,Number(offset)||0)])).rows
};

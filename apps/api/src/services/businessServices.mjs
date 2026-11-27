/** Application services: business rules and orchestration, independent of HTTP and SQL. */
const requiredString=(value,label,max=250)=>{const v=String(value??'').trim();if(!v||v.length>max)throw new Error(`${label}_INVALID`);return v;};
export class ProductService {
 constructor(repository){if(!repository)throw new Error('PRODUCT_REPOSITORY_REQUIRED');this.repository=repository;}
 list(input={}){const limit=Math.max(1,Math.min(Number(input.limit)||50,100));const offset=Math.max(0,Number(input.offset)||0);return this.repository.list({limit,offset,search:String(input.search||'').trim()});}
 create(input={}){const normalized={...input,sku:requiredString(input.sku,'SKU',80),name:requiredString(input.name,'NAME'),barcode:input.barcode?requiredString(input.barcode,'BARCODE',80):undefined};if(input.pack_size!==undefined&&(!Number.isFinite(Number(input.pack_size))||Number(input.pack_size)<=0))throw new Error('PACK_SIZE_INVALID');return this.repository.create(normalized);}
}
export class WarehouseService {
 constructor(repository){if(!repository)throw new Error('WAREHOUSE_REPOSITORY_REQUIRED');this.repository=repository;}
 list(){return this.repository.list();}
}
export class SupplierService {
 constructor(repository){if(!repository)throw new Error('SUPPLIER_REPOSITORY_REQUIRED');this.repository=repository;}
 list(filters={}){return this.repository.list(filters);}
 getById(id){return this.repository.getById(requiredString(id,'SUPPLIER_ID',120));}
 create(input={}){return this.repository.create({...input,name:requiredString(input.name,'SUPPLIER_NAME')});}
}
export class OrderService {
 constructor(repository,workflow){if(!repository||!workflow)throw new Error('ORDER_DEPENDENCIES_REQUIRED');this.repository=repository;this.workflow=workflow;}
 create(input={}){if(!Array.isArray(input.lines)||input.lines.length===0)throw new Error('ORDER_LINES_REQUIRED');for(const line of input.lines){if(!line.productId||!Number.isFinite(Number(line.quantity))||Number(line.quantity)<=0)throw new Error('ORDER_LINE_INVALID');}return this.workflow.create(input);}
 getById(id){return this.repository.getById(requiredString(id,'ORDER_ID',120));}
}
export class InvoiceService {
 constructor(repository){if(!repository)throw new Error('INVOICE_REPOSITORY_REQUIRED');this.repository=repository;}
 getById(id){return this.repository.getById(requiredString(id,'INVOICE_ID',120));}
 create(input={}){if(!Array.isArray(input.lines)||input.lines.length===0)throw new Error('INVOICE_LINES_REQUIRED');const total=input.lines.reduce((sum,line)=>{const qty=Number(line.quantity),price=Number(line.unitPrice);if(!Number.isFinite(qty)||qty<=0||!Number.isFinite(price)||price<0)throw new Error('INVOICE_LINE_INVALID');return sum+qty*price;},0);return this.repository.create({...input,total});}
}
export class InventoryService {
 constructor(repository){if(!repository)throw new Error('INVENTORY_REPOSITORY_REQUIRED');this.repository=repository;}
 getStock({productId,warehouseId}){if(!productId||!warehouseId)throw new Error('STOCK_SCOPE_REQUIRED');return this.repository.getStock({productId,warehouseId});}
 transfer(input={}){if(!input.sourceWarehouseId||!input.destinationWarehouseId||input.sourceWarehouseId===input.destinationWarehouseId)throw new Error('TRANSFER_WAREHOUSES_INVALID');if(!Array.isArray(input.lines)||!input.lines.length)throw new Error('TRANSFER_LINES_REQUIRED');for(const l of input.lines)if(!l.productId||!Number.isInteger(Number(l.quantity))||Number(l.quantity)<=0)throw new Error('TRANSFER_LINE_INVALID');return this.repository.transfer(input);}
}
export function createServiceRegistry(repositories,workflows={}){
 return Object.freeze({products:new ProductService(repositories.products),warehouses:new WarehouseService(repositories.warehouses),suppliers:repositories.suppliers?new SupplierService(repositories.suppliers):null,orders:repositories.orders&&workflows.orders?new OrderService(repositories.orders,workflows.orders):null,invoices:repositories.invoices?new InvoiceService(repositories.invoices):null,inventory:repositories.inventory?new InventoryService(repositories.inventory):null});
}

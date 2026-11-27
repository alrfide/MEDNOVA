export const priceTiers = ['عام','جملة','مميز','مستشفى'];
export function validatePriceRule(input, existing = []) {
  const errors=[];
  const name=String(input.name||'').trim();
  const sku=String(input.sku||'').trim().toUpperCase();
  const tier=String(input.tier||'');
  const minQty=Number(input.minQty);
  const price=Number(input.price);
  const discount=Number(input.discount ?? 0);
  if(!name) errors.push('اسم القاعدة مطلوب');
  if(!sku) errors.push('SKU مطلوب');
  if(!priceTiers.includes(tier)) errors.push('مستوى السعر غير صحيح');
  if(!Number.isInteger(minQty)||minQty<1) errors.push('الحد الأدنى للكمية يجب أن يكون عددًا صحيحًا موجبًا');
  if(!Number.isFinite(price)||price<0) errors.push('السعر يجب أن يكون رقمًا غير سالب');
  if(!Number.isFinite(discount)||discount<0||discount>100) errors.push('الخصم يجب أن يكون بين 0 و100');
  if(existing.some(r=>r.sku?.toUpperCase()===sku&&r.tier===tier&&(!input.id||r.id!==input.id)&&r.minQty===minQty)) errors.push('قاعدة سعر مماثلة موجودة مسبقًا');
  return {valid:errors.length===0,errors,rule:errors.length?null:{...input,id:input.id||`PRC-${Date.now()}`,name,sku,tier,minQty,price,discount,active:input.active!==false}};
}
export function resolvePrice(product, rules=[], {tier='عام',quantity=1,customerId=null}={}) {
  const base=Number(product?.price);
  if(!Number.isFinite(base)||base<0) return {valid:false,error:'السعر الأساسي غير صالح'};
  const qty=Number(quantity);
  if(!Number.isInteger(qty)||qty<1) return {valid:false,error:'الكمية يجب أن تكون عددًا صحيحًا موجبًا'};
  const candidates=rules.filter(r=>r.active!==false&&r.sku===product.sku&&r.tier===tier&&r.minQty<=qty&&(r.customerId==null||r.customerId===customerId)).sort((a,b)=>b.minQty-a.minQty || Number(b.customerId!=null)-Number(a.customerId!=null));
  const rule=candidates[0];
  const unitPrice=rule?Number(rule.price):base;
  const discount=rule?Number(rule.discount||0):0;
  if(!Number.isFinite(unitPrice)||unitPrice<0||!Number.isFinite(discount)||discount<0||discount>100) return {valid:false,error:'قاعدة السعر غير صالحة'};
  const finalUnitPrice=Math.round((unitPrice*(1-discount/100)+Number.EPSILON)*100)/100;
  const total=Math.round((finalUnitPrice*qty+Number.EPSILON)*100)/100;
  return {valid:true,basePrice:base,unitPrice,discount,finalUnitPrice,total,ruleId:rule?.id||null,tier,quantity:qty};
}

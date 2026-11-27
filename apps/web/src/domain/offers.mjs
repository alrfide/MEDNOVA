export const offerTypes = ['نسبة خصم','خصم ثابت للوحدة','اشترِ كمية واحصل على كمية']
export function validateOffer(input, existing = []) {
  const errors=[]
  const name=String(input.name||'').trim(), sku=String(input.sku||'').trim().toUpperCase(), type=String(input.type||'')
  const start=input.startDate?new Date(input.startDate):null, end=input.endDate?new Date(input.endDate):null
  const minQty=Number(input.minQty ?? 1), value=Number(input.value), getQty=Number(input.getQty ?? 0)
  if(!name) errors.push('اسم العرض مطلوب')
  if(!sku) errors.push('رمز المنتج SKU مطلوب')
  if(!offerTypes.includes(type)) errors.push('نوع العرض غير صحيح')
  if(!Number.isInteger(minQty)||minQty<1) errors.push('الحد الأدنى للكمية غير صحيح')
  if(!Number.isFinite(value)||value<=0) errors.push('قيمة العرض يجب أن تكون موجبة')
  if(type==='نسبة خصم'&&value>100) errors.push('نسبة الخصم لا تتجاوز 100%')
  if(type==='خصم ثابت للوحدة'&&(!Number.isFinite(Number(input.unitPrice))||Number(input.unitPrice)<=value)) errors.push('الخصم الثابت يجب أن يكون أقل من سعر الوحدة')
  if(type==='اشترِ كمية واحصل على كمية'&&(!Number.isInteger(getQty)||getQty<1)) errors.push('كمية الهدية يجب أن تكون عددًا صحيحًا موجبًا')
  if(start&&Number.isNaN(start.getTime())) errors.push('تاريخ بداية العرض غير صالح')
  if(end&&Number.isNaN(end.getTime())) errors.push('تاريخ نهاية العرض غير صالح')
  if(start&&end&&start>end) errors.push('بداية العرض يجب ألا تتجاوز نهايته')
  if(existing.some(o=>o.sku?.toUpperCase()===sku&&o.name===name&&(!input.id||o.id!==input.id))) errors.push('عرض مماثل موجود مسبقًا')
  return {valid:errors.length===0,errors,offer:errors.length?null:{...input,id:input.id||`OFF-${Date.now()}`,name,sku,type,minQty,value,getQty,active:input.active!==false,startDate:input.startDate||null,endDate:input.endDate||null}}
}
function isDateEligible(offer, date) {
  const now=new Date(date)
  if(Number.isNaN(now.getTime())) return false
  if(offer.startDate && now < new Date(offer.startDate)) return false
  if(offer.endDate){ const end=new Date(offer.endDate); if(/^\d{4}-\d{2}-\d{2}$/.test(String(offer.endDate))) end.setHours(23,59,59,999); if(now>end) return false }
  return true
}
export function calculateOffer(product, offers=[], {quantity=1,customerId=null,tier='عام',date=new Date()}={}) {
  const qty=Number(quantity), unitPrice=Number(product?.price)
  if(!Number.isInteger(qty)||qty<1) return {valid:false,error:'الكمية يجب أن تكون عددًا صحيحًا موجبًا'}
  if(!Number.isFinite(unitPrice)||unitPrice<0) return {valid:false,error:'سعر المنتج غير صالح'}
  const eligible=offers.filter(o=>o.active!==false&&o.sku===product.sku&&qty>=Number(o.minQty||1)&&(!o.customerId||o.customerId===customerId)&&(!o.tier||o.tier===tier)&&isDateEligible(o,date))
  // Offers are deliberately non-stackable: choose one eligible offer with greatest savings.
  const candidates=eligible.map(o=>{
    let unit=unitPrice,free=0
    if(o.type==='نسبة خصم') unit=Math.round((unitPrice*(1-Number(o.value)/100)+Number.EPSILON)*100)/100
    else if(o.type==='خصم ثابت للوحدة') unit=Math.max(0,Math.round((unitPrice-Number(o.value)+Number.EPSILON)*100)/100)
    else if(o.type==='اشترِ كمية واحصل على كمية') free=Math.floor(qty/Number(o.minQty))*Number(o.getQty||0)
    const paidQty=Math.max(0,qty-free), total=Math.round((unit*paidQty+Number.EPSILON)*100)/100
    return {offer:o,unitPrice:unit,freeQty:free,total,savings:Math.round((unitPrice*qty-total+Number.EPSILON)*100)/100}
  }).sort((a,b)=>b.savings-a.savings)
  const best=candidates[0]
  return {valid:true,applied:!!best,offerId:best?.offer.id||null,offerName:best?.offer.name||null,quantity:qty,freeQty:best?.freeQty||0,unitPrice:best?.unitPrice??unitPrice,total:best?.total??Math.round((unitPrice*qty+Number.EPSILON)*100)/100,savings:best?.savings??0,stacking:false}
}

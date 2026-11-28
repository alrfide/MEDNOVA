export const productTypes = [
  { value: 'medicine', label: 'دواء' },
  { value: 'consumable', label: 'مستلزم طبي' },
  { value: 'device', label: 'جهاز / معدّة طبية' },
];

export const productCategories = [
  'أدوية', 'مستلزمات طبية', 'أجهزة تشخيص', 'أجهزة مراقبة', 'أجهزة علاج وتنفس',
  'أثاث طبي', 'معدات مختبر', 'تعقيم وحماية', 'مستهلكات مختبرية', 'أخرى'
];

const nonNegative = (value) => value !== '' && value !== null && value !== undefined && Number.isFinite(Number(value)) && Number(value) >= 0;

export function validateProduct(input, existing = []) {
  const errors = [];
  const name = String(input.name || '').trim();
  const sku = String(input.sku || '').trim().toUpperCase();
  const barcode = String(input.barcode || '').trim();
  const type = input.productType || 'medicine';
  if (!name) errors.push('اسم المنتج مطلوب');
  if (!sku) errors.push('رمز الصنف SKU مطلوب');
  if (!productTypes.some((item) => item.value === type)) errors.push('نوع المنتج غير صحيح');
  if (!productCategories.includes(input.category)) errors.push('تصنيف المنتج غير صحيح');
  if (!String(input.unit || '').trim()) errors.push('وحدة المخزون الأساسية مطلوبة');
  if (!nonNegative(input.price)) errors.push('السعر يجب أن يكون رقمًا غير سالب');
  if (!nonNegative(input.wholesalePrice ?? input.price)) errors.push('سعر الجملة غير صحيح');
  if (!nonNegative(input.retailPrice ?? input.price)) errors.push('سعر التجزئة غير صحيح');
  if (!nonNegative(input.stock ?? 0)) errors.push('الكمية يجب أن تكون رقمًا غير سالب');
  if (type === 'device' && input.trackSerial !== false && input.trackSerial !== true) errors.push('حدد هل يتطلب الجهاز رقمًا تسلسليًا');
  if (input.warrantyMonths !== '' && input.warrantyMonths != null && (!Number.isInteger(Number(input.warrantyMonths)) || Number(input.warrantyMonths) < 0)) errors.push('مدة الضمان يجب أن تكون عدد أشهر صحيحًا غير سالب');
  if (existing.some((p) => p.sku?.toUpperCase() === sku && (!input.id || p.id !== input.id))) errors.push('SKU مستخدم مسبقاً');
  if (barcode && existing.some((p) => p.barcode === barcode && (!input.id || p.id !== input.id))) errors.push('الباركود مستخدم مسبقاً');
  const normalized = {
    ...input, id: input.id || `PR-${Date.now()}`, name, sku, barcode, productType: type,
    price: Number(input.price ?? input.retailPrice ?? 0),
    wholesalePrice: Number(input.wholesalePrice ?? input.price ?? 0),
    retailPrice: Number(input.retailPrice ?? input.price ?? 0),
    stock: Number(input.stock ?? 0), warrantyMonths: input.warrantyMonths === '' || input.warrantyMonths == null ? null : Number(input.warrantyMonths),
    active: input.active !== false,
  };
  return { valid: errors.length === 0, errors, product: errors.length ? null : normalized };
}

/** Converts a sale quantity to the product's stock base unit. */
export function toBaseQuantity(quantity, conversionFactor) {
  const q = Number(quantity); const factor = Number(conversionFactor);
  if (!Number.isFinite(q) || q <= 0) throw new Error('الكمية يجب أن تكون أكبر من صفر');
  if (!Number.isFinite(factor) || factor <= 0) throw new Error('معامل التحويل يجب أن يكون أكبر من صفر');
  return Number((q * factor).toFixed(3));
}

/** Selects a price by explicit customer tier, with a safe retail fallback. */
export function resolveSellingPrice(product, tier = 'retail') {
  const value = tier === 'wholesale' ? product.wholesalePrice : product.retailPrice;
  const price = Number(value ?? product.price);
  if (!Number.isFinite(price) || price < 0) throw new Error('سعر البيع غير صالح');
  return price;
}

export function productSearch(products, query = '') {
  const q = query.trim().toLowerCase();
  if (!q) return products;
  return products.filter((p) => [p.name, p.sku, p.barcode, p.category, p.genericName, p.manufacturer, p.model, p.brand, p.color, p.size].some((v) => String(v || '').toLowerCase().includes(q)));
}

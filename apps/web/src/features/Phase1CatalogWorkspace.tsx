import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Download, FileSpreadsheet, Layers, MapPin, Package, Pencil, Plus, RefreshCw, Save, Search, Trash2 } from 'lucide-react';
import { apiRequest, getApiBase } from '../api/client.mjs';
import './phase1.css';

type Notify = (message: string) => void;
const tabs = ['إضافة صنف جديد', 'الأصناف والمتغيرات', 'إدارة المدخلات', 'المواقع والأرقام التسلسلية', 'الاستيراد والتصدير', 'التقارير والتنبيهات', 'الإسناد والمراجعة'];

const productTypes: [string, string][] = [
  ['medicine', 'دواء'], ['consumable', 'مستهلك طبي'], ['device', 'جهاز طبي'], ['asset', 'أصل ثابت'],
  ['accessory', 'ملحق'], ['measure', 'أداة قياس'], ['service', 'خدمة'],
];

const provenanceSourceLabels: Record<string, string> = {
  manual: 'إدخال يدوي', import: 'استيراد', enrichment: 'إثراء محلي', manufacturer_label: 'ملصق المصنع',
  ifu: 'نشرة الاستخدام', sds: 'بطاقة سلامة', certificate: 'شهادة', registration: 'تسجيل تنظيمي',
  manufacturer_site: 'موقع المصنع', catalog: 'كتالوج', other: 'أخرى', legacy: 'بيانات قديمة',
  suggestion: 'اقتراح', template_default: 'قيمة قالب',
};
const verificationStatusLabels: Record<string, string> = {
  confirmed: 'مؤكدة', reviewed: 'مراجَعة', suggested: 'مقترحة', conflicting: 'متعارضة',
  not_applicable: 'لا تنطبق', unknown: 'غير محددة',
};

const blankNewProduct = {
  sku: '', name: '', nameEn: '', shortName: '', productType: 'consumable', itemType: 'stock',
  categoryId: '', brandId: '', countryId: '', manufacturerId: '', barcode: '',
  colorIds: [] as string[], materialIds: [] as string[], sizeValueId: '', shapeValueId: '',
  baseUnitId: '', saleUnitId: '', purchaseUnitId: '', saleUnitConversion: '1', purchaseUnitConversion: '1',
  price: '', purchaseCost: '', minSalePrice: '', taxRate: '0', minStock: '0', reorderPoint: '0',
  requiresBatch: true, requiresExpiry: false, requiresSerial: false, requiresWarranty: false,
  description: '', registrationNo: '', regulator: '', mainImage: '', images: [] as string[],
  registrationStatus: 'unverified', registrationExpiry: '', rxRequired: false, controlledSchedule: 'none',
  deviceClass: '', udiDi: '', leafletRequired: false, warnings: '',
};

const blankProduct = {
  name: '', sku: '', nameEn: '', shortName: '', category_id: '', brand_id: '', country_id: '',
  description: '', item_type: 'stock', status: 'active', price: '0', min_sale_price: '', tax_rate: '0',
  min_stock: '0', reorder_point: '0', reorder_quantity: '0', storage_instructions: '',
  registration_no: '', regulator: '', manufacturer_part_no: '', internal_notes: '',
  registration_status: 'unverified', registration_expiry: '', rx_required: false, controlled_schedule: 'none',
  device_class: '', udi_di: '', leaflet_required: false, warnings: '', suspension_reason: '',
  requires_batch: true, requires_expiry: false, requires_manufacture_date: false,
  requires_serial: false, requires_warranty: false, requires_storage_conditions: false,
  can_sell: true, can_buy: true, requires_cold: false, requires_freezer: false,
  light_sensitive: false, humidity_sensitive: false, fragile: false, flammable: false,
};
const blankVariant = { sku: '', name: '', barcode: '', salePrice: '', purchaseCost: '', minStock: '0', reorderPoint: '0', attributeValueIds: [] as string[] };
const blankUnit = { unitCode: '', unitLabel: '', conversion: '1', isBaseUnit: false, isPurchaseUnit: true, isSaleUnit: true, barcode: '' };
const blankSerial = { productId: '', serialNumber: '', model: '', warehouseId: '', warrantyStart: '', warrantyEnd: '' };
const blankLocation = { code: '', name: '', aisle: '', rack: '', shelf: '' };

function parseCSV(text: string): Record<string, string>[] {
  const clean = text.replace(/^\ufeff/, '');
  const lines: string[][] = []; let row: string[] = []; let cell = ''; let quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (quoted) {
      if (ch === '"' && clean[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); lines.push(row); row = []; cell = ''; }
    else if (ch !== '\r') cell += ch;
  }
  if (cell || row.length) { row.push(cell); lines.push(row); }
  if (!lines.length) return [];
  const headers = lines[0].map((h) => h.trim());
  return lines.slice(1).filter((r) => r.some((c) => c.trim())).map((r) => Object.fromEntries(headers.map((h, i) => [h, (r[i] || '').trim()])));
}

export default function Phase1CatalogWorkspace({ notify }: { notify: Notify }) {
  const [tab, setTab] = useState(tabs[0]);
  const [dirs, setDirs] = useState<any>({ units: [], attributes: [], attributeValues: [], countries: [], brands: [], manufacturers: [], categories: [], priceLists: [], alertRules: [], customFields: [], warehouses: [], locations: [] });
  const [profiles, setProfiles] = useState<any[]>([]);
  const [entryMode, setEntryMode] = useState<'manual' | 'smart'>('manual');
  const [profileCode, setProfileCode] = useState('');
  const [profileValues, setProfileValues] = useState<Record<string, any>>({});
  const [similarProductId, setSimilarProductId] = useState('');
  const [enrichment, setEnrichment] = useState<any>(null);
  const [enrichmentLoading, setEnrichmentLoading] = useState(false);
  const [enrichmentCode, setEnrichmentCode] = useState('');
  const [enrichmentAttributes, setEnrichmentAttributes] = useState<any[]>([]);
  const [productAttributes, setProductAttributes] = useState<any[]>([]);
  const [attributeDraft, setAttributeDraft] = useState<any>({ code: '', label: '', valueLabel: '', unit: '' });
  const [display, setDisplay] = useState<any>(null);
  const [showSmartPreview, setShowSmartPreview] = useState(false);
  const [catalog, setCatalog] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [detail, setDetail] = useState<any>(null);
  const [productForm, setProductForm] = useState<any>(blankProduct);
  const [newProduct, setNewProduct] = useState<any>(blankNewProduct);
  const [uploadingImages, setUploadingImages] = useState(false);
  const [variant, setVariant] = useState<any>(blankVariant);
  const [unit, setUnit] = useState<any>(blankUnit);
  const [serial, setSerial] = useState<any>(blankSerial);
  const [location, setLocation] = useState<any>(blankLocation);
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [locations, setLocations] = useState<any[]>([]);
  const [serials, setSerials] = useState<any[]>([]);
  const [alerts, setAlerts] = useState<any>(null);
  const [transactions, setTransactions] = useState<any[]>([]);
  const [csvText, setCsvText] = useState('');
  const [preview, setPreview] = useState<any>(null);
  const [profileAudit, setProfileAudit] = useState<any>(null);
  const [profileDraft, setProfileDraft] = useState<Record<string, any>>({});
  const [profileSaving, setProfileSaving] = useState('');
  const [busy, setBusy] = useState(false);
  const [dirKind, setDirKind] = useState('categories');
  const [dirForm, setDirForm] = useState<Record<string, any>>({ code: '', name: '', parentId: '', description: '' });
  const [dirEdit, setDirEdit] = useState<string | null>(null);
  const [dirError, setDirError] = useState('');
  const [dirAttrFilter, setDirAttrFilter] = useState('');
  const [dirProfileFilter, setDirProfileFilter] = useState('');
  const [knowledgeText, setKnowledgeText] = useState('');
  const [knowledgeResult, setKnowledgeResult] = useState<any>(null);
  const [bulkVerifyText, setBulkVerifyText] = useState('');
  const [bulkVerifyResult, setBulkVerifyResult] = useState<any>(null);
  const [recalls, setRecalls] = useState<any[]>([]);
  const [complaints, setComplaints] = useState<any[]>([]);
  const [marketSignals, setMarketSignals] = useState<any[]>([]);

  const loadProfiles = async () => {
    try { const d: any = await apiRequest('/api/db/product-profiles'); setProfiles(d.profiles || []); return d.profiles || []; }
    catch (e: any) { notify('تعذر تحميل بروفايلات الأصناف: ' + e.message); return []; }
  };
  const loadDirectories = async () => {
    try {
      const d: any = await apiRequest('/api/db/directories'); setDirs(d);
      await loadProfiles();
      return d;
    }
    catch (e: any) { notify('تعذر تحميل الدلائل: ' + e.message); return null; }
  };
  const loadCatalog = async () => {
    try { const d: any = await apiRequest('/api/db/reports/catalog?limit=1000'); setCatalog(d.items || []); }
    catch (e: any) { notify('تعذر تحميل الكتالوج: ' + e.message); }
  };
  const loadDetail = async (id: string) => {
    setSelectedId(id);
    try {
      const d: any = await apiRequest(`/api/db/products/${id}/detail`);
      setDetail(d);
      setProductAttributes(d.customAttributes || []);
      const p = d.product;
      setProductForm({
        name: p.name || '', sku: p.sku || '', nameEn: p.name_en || '', shortName: p.short_name || '',
        category_id: p.category_id || '', brand_id: p.brand_id || '', country_id: p.country_id || '',
        description: p.description || '', item_type: p.item_type || 'stock', status: p.status || 'active',
        price: String(p.price ?? (d.units.length ? '' : '')), min_sale_price: p.min_sale_price ?? '', tax_rate: String(p.tax_rate ?? 0),
        min_stock: String(p.min_stock ?? 0), reorder_point: String(p.reorder_point ?? 0), reorder_quantity: String(p.reorder_quantity ?? 0),
        storage_instructions: p.storage_instructions || '', registration_no: p.registration_no || '', regulator: p.regulator || '',
        manufacturer_part_no: p.manufacturer_part_no || '', internal_notes: p.internal_notes || '',
        registration_status: p.registration_status || 'unverified', registration_expiry: p.registration_expiry || '',
        rx_required: !!p.rx_required, controlled_schedule: p.controlled_schedule || 'none',
        device_class: p.device_class || '', udi_di: p.udi_di || '', leaflet_required: !!p.leaflet_required,
        warnings: p.warnings || '', suspension_reason: p.suspension_reason || '',
        requires_batch: !!p.requires_batch, requires_expiry: !!p.requires_expiry, requires_manufacture_date: !!p.requires_manufacture_date,
        requires_serial: !!p.requires_serial, requires_warranty: !!p.requires_warranty, requires_storage_conditions: !!p.requires_storage_conditions,
        can_sell: !!p.can_sell, can_buy: !!p.can_buy, requires_cold: !!p.requires_cold, requires_freezer: !!p.requires_freezer,
        light_sensitive: !!p.light_sensitive, humidity_sensitive: !!p.humidity_sensitive, fragile: !!p.fragile, flammable: !!p.flammable,
      });
      setSerial((s: any) => ({ ...s, productId: id }));
      void apiRequest(`/api/db/products/${id}/display`).then((d: any) => setDisplay(d)).catch(() => setDisplay(null));
      void apiRequest(`/api/db/products/${id}/profile-values`).then((d: any) => { setProfileAudit(d); setProfileDraft({}); }).catch(() => setProfileAudit(null));
    } catch (e: any) { notify('تعذر تحميل تفاصيل الصنف: ' + e.message); }
  };

  useEffect(() => { void loadDirectories(); void loadCatalog(); void apiRequest('/api/db/warehouses').then((d: any) => setWarehouses(d.items || [])).catch(() => {}); }, []);
  useEffect(() => {
    if (!newProduct.baseUnitId && dirs.units?.length) {
      const u = dirs.units.find((x: any) => x.code === 'PIECE') || dirs.units[0];
      setNewProduct((p: any) => ({ ...p, baseUnitId: u.id }));
    }
  }, [dirs.units]);
  useEffect(() => {
    if (tab === 'الإسناد والمراجعة') {
      void apiRequest('/api/db/recalls').then((d: any) => setRecalls(d.recalls || [])).catch(() => setRecalls([]));
      void apiRequest('/api/db/complaints').then((d: any) => setComplaints(d.complaints || [])).catch(() => setComplaints([]));
      void apiRequest('/api/db/market-signals').then((d: any) => setMarketSignals(d.signals || [])).catch(() => setMarketSignals([]));
    }
  }, [tab]);
  useEffect(() => {
    if (tab === 'المواقع والأرقام التسلسلية') {
      const wid = warehouses[0]?.id;
      if (wid) void apiRequest(`/api/db/warehouses/${wid}/locations`).then((d: any) => setLocations(d.items || [])).catch(() => {});
      void apiRequest('/api/db/serials?limit=200').then((d: any) => setSerials(d.items || [])).catch(() => {});
    }
    if (tab === 'التقارير والتنبيهات') {
      void apiRequest('/api/db/reports/alerts').then(setAlerts).catch(() => {});
      void apiRequest('/api/db/reports/inventory-transactions?limit=100').then((d: any) => setTransactions(d.items || [])).catch(() => {});
    }
  }, [tab, warehouses.length]);

  const filtered = useMemo(() => catalog.filter((p) => !search || [p.product_sku, p.product_name, p.category, p.variant_sku, p.barcode].some((v) => String(v || '').includes(search))), [catalog, search]);

  const attrValues = (code: string): any[] => dirs.attributes?.find((a: any) => a.code === code)?.values || [];
  const setNew = (key: string, value: any) => setNewProduct((p: any) => ({ ...p, [key]: value }));
  const toggleNew = (key: string, value: string) => setNewProduct((p: any) => ({
    ...p, [key]: p[key].includes(value) ? p[key].filter((x: string) => x !== value) : [...p[key], value],
  }));

  const selectedProfile = profiles.find((p) => p.code === profileCode) || null;
  const smartFields = (selectedProfile?.fields || []).filter((f: any) => f.active !== false && f.source !== 'system');
  const setProfileValue = (code: string, value: any) => setProfileValues((v) => ({ ...v, [code]: value }));
  const toggleProfileValue = (code: string, value: string) => setProfileValues((v) => {
    const list = Array.isArray(v[code]) ? v[code] : [];
    return { ...v, [code]: list.includes(value) ? list.filter((x: string) => x !== value) : [...list, value] };
  });
  const chooseProfile = (code: string) => {
    const p = profiles.find((x) => x.code === code) || null;
    setProfileCode(code);
    setEnrichmentCode(''); setEnrichmentAttributes([]);
    const defaults: Record<string, any> = {};
    for (const f of (p?.fields || [])) {
      if (f.default_value !== null && f.default_value !== undefined) defaults[f.code] = f.default_value;
    }
    setProfileValues(defaults);
    setSimilarProductId('');
    setDisplay(null);
    if (p?.product_type) setNew('productType', p.product_type);
    const unitField = (p?.fields || []).find((f: any) => f.source === 'unit' && f.default_value);
    if (unitField) {
      const unit = dirs.units?.find((u: any) => u.code === unitField.default_value || u.id === unitField.default_value);
      if (unit) setNew('baseUnitId', unit.id);
    }
  };
  const fillFromSimilar = async () => {
    if (!profileCode) { notify('اختر بروفايل الصنف أولاً'); return; }
    const id = similarProductId || catalog.find((p) => p.category_code === profileCode)?.product_id;
    if (!id) { notify('اختر صنفاً مشابهاً من القائمة'); return; }
    setBusy(true);
    try {
      const r: any = await apiRequest(`/api/db/products/${id}/suggest`, { method: 'POST', body: { profileCode } });
      setProfileValues((prev) => ({ ...prev, ...(r.values || {}) }));
      setSimilarProductId(id);
      notify('تم ملء الحقول من الصنف المشابه — يمكنك تعديل القيم يدوياً');
    } catch (e: any) { notify('تعذر الملء من صنف مشابه: ' + e.message); }
    finally { setBusy(false); }
  };

  const applySuggestion = (suggestion: any) => {
    if (!suggestion?.code || suggestion.code === enrichmentCode) return;
    const profile = profiles.find((p) => p.code === suggestion.profileCode) || null;
    if (profile) {
      const defaults: Record<string, any> = {};
      for (const field of profile.fields || []) {
        if (field.default_value !== undefined && field.default_value !== null) defaults[field.code] = field.default_value;
      }
      setProfileCode(profile.code);
      setProfileValues({ ...defaults, ...(suggestion.profileValues || {}) });
      if (profile.product_type) setNew('productType', profile.product_type);
      const unitField = (profile.fields || []).find((f: any) => f.source === 'unit' && suggestion.profileValues?.[f.code]);
      const unit = unitField && dirs.units?.find((u: any) =>
        u.code === suggestion.profileValues[unitField.code] || u.id === suggestion.profileValues[unitField.code] || u.name === suggestion.profileValues[unitField.code]);
      if (unit) setNew('baseUnitId', unit.id);
    }
    const base = suggestion.baseFields || {};
    setNewProduct((prev: any) => ({
      ...prev,
      productType: suggestion.productType || profile?.product_type || prev.productType,
      description: prev.description || base.description || '',
      requiresBatch: base.requiresBatch === undefined ? prev.requiresBatch : !!base.requiresBatch,
      requiresExpiry: base.requiresExpiry === undefined ? prev.requiresExpiry : !!base.requiresExpiry,
      requiresSerial: base.requiresSerial === undefined ? prev.requiresSerial : !!base.requiresSerial,
      requiresWarranty: base.requiresWarranty === undefined ? prev.requiresWarranty : !!base.requiresWarranty,
    }));
    setEnrichmentAttributes((suggestion.customAttributes || []).map((a: any) => ({
      code: a.code, label: a.label, labelEn: a.labelEn || '', value: a.value,
      valueLabel: a.valueLabel || '', unit: a.unit || '',
      confidence: a.confidence ?? suggestion.adjustedConfidence ?? suggestion.confidence,
      source: 'enrichment', active: true,
    })));
    setEnrichmentCode(suggestion.code);
    notify(`اقترحت قاعدة المعرفة: ${suggestion.canonicalName} — راجع الحقول قبل الحفظ`);
  };

  useEffect(() => {
    if (entryMode !== 'smart') { setEnrichment(null); return; }
    const name = newProduct.name.trim();
    if (name.length < 2) { setEnrichment(null); setEnrichmentLoading(false); return; }
    let cancelled = false;
    setEnrichmentLoading(true);
    const timer = setTimeout(async () => {
      try {
        const response: any = await apiRequest('/api/admin/product-knowledge/suggest', {
          method: 'POST', body: { name, sku: newProduct.sku || undefined, barcode: newProduct.barcode || undefined },
        });
        if (cancelled) return;
        setEnrichment(response.suggestion || null);
        if (response.suggestion) applySuggestion(response.suggestion);
      } catch { if (!cancelled) setEnrichment(null); }
      finally { if (!cancelled) setEnrichmentLoading(false); }
    }, 320);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [newProduct.name, entryMode, enrichmentCode]);

  const parseAttributeValue = (text: string) => {
    const value = String(text ?? '').trim();
    if (!value) return null;
    try { return JSON.parse(value); } catch { return value; }
  };
  const saveProductAttribute = async () => {
    if (!selectedId) { notify('اختر صنفاً أولاً'); return; }
    if (!attributeDraft.code?.trim() || !attributeDraft.label?.trim()) { notify('أدخل رمز الخاصية واسمها'); return; }
    setBusy(true);
    try {
      const body = {
        code: attributeDraft.code.trim(), label: attributeDraft.label.trim(),
        labelEn: attributeDraft.labelEn || null, unit: attributeDraft.unit || null,
        valueLabel: attributeDraft.valueLabel || null, value: parseAttributeValue(attributeDraft.value),
        source: attributeDraft.source || 'manual',
      };
      if (attributeDraft.id) await apiRequest(`/api/admin/product-custom-attributes/${attributeDraft.id}`, { method: 'PATCH', body });
      else await apiRequest(`/api/admin/products/${selectedId}/custom-attributes`, { method: 'POST', body });
      setAttributeDraft({ code: '', label: '', labelEn: '', value: '', valueLabel: '', unit: '' });
      await loadDetail(selectedId);
      notify('تم حفظ الخاصية');
    } catch (e: any) { notify('تعذر حفظ الخاصية: ' + e.message); }
    finally { setBusy(false); }
  };
  const deleteProductAttribute = async (row: any) => {
    if (!window.confirm(`حذف خاصية ${row.label}؟`)) return;
    setBusy(true);
    try {
      await apiRequest(`/api/admin/product-custom-attributes/${row.id}`, { method: 'DELETE' });
      await loadDetail(selectedId);
      notify('تم حذف الخاصية');
    } catch (e: any) { notify('تعذر حذف الخاصية: ' + e.message); }
    finally { setBusy(false); }
  };

  type DirField = { key: string; row?: string; label: string; type?: 'text' | 'number' | 'select' | 'checkbox' | 'date'; options?: [string, string][]; def?: any; placeholder?: string; endpoint?: 'profiles' | 'fields' | 'rules' };
  type DirBranch = { kind: string; label: string; group: string; fields: DirField[]; columns: string[]; rows: () => any[]; filter?: 'attribute' | 'profile' };

  const countryOptions: [string, string][] = (dirs.countries || []).map((c: any) => [c.id, c.name] as [string, string]);
  const categoryOptions: [string, string][] = (dirs.categories || []).map((c: any) => [c.id, c.name] as [string, string]);
  const warehouseOptions: [string, string][] = (dirs.warehouses || []).map((w: any) => [w.id, w.name] as [string, string]);
  const attributeOptions: [string, string][] = (dirs.attributes || []).map((a: any) => [a.id, a.name] as [string, string]);
  const profileOptions: [string, string][] = profiles.map((p) => [p.id, p.name] as [string, string]);
  const productTypeOptions: [string, string][] = productTypes.map(([v, l]) => [v, l]);
  const fieldTypeOptions: [string, string][] = [['text', 'نص'], ['number', 'رقم'], ['boolean', 'نعم/لا'], ['date', 'تاريخ'], ['select', 'قائمة اختيار'], ['multi_select', 'اختيار متعدد'], ['attribute', 'خاصية من الدليل'], ['unit', 'وحدة من الدليل'], ['dimension', 'أبعاد']];
  const fieldSourceOptions: [string, string][] = [['custom', 'حقل مخصص'], ['attribute', 'خاصية من الدليل'], ['unit', 'وحدة من الدليل'], ['system', 'قاعدة نظام']];
  const unitOptions: [string, string][] = (dirs.units || []).map((u: any) => [u.code, `${u.code} — ${u.name}`] as [string, string]);
  const unitTypeOptions: [string, string][] = [['quantity', 'كمية'], ['weight', 'وزن'], ['volume', 'حجم'], ['length', 'طول'], ['area', 'مساحة'], ['package', 'عبوة']];
  const alertKindOptions: [string, string][] = [['low_stock', 'مخزون منخفض'], ['out_of_stock', 'نفاد المخزون'], ['expiry', 'انتهاء صلاحية'], ['quarantine', 'حجر صحي'], ['shipment', 'شحنة'], ['overdue_po', 'أمر شراء متأخر'], ['warranty', 'ضمان'], ['maintenance', 'صيانة'], ['below_min_price', 'سعر أقل من الحد'], ['price_change', 'تغير السعر'], ['missing_barcode', 'باركود مفقود'], ['missing_origin', 'منشأ مفقود'], ['missing_batch', 'تشغيلة مفقودة']];

  const directoryBranches: DirBranch[] = [
    { kind: 'categories', label: 'المجموعات', group: 'التصنيف', columns: ['code', 'name', 'parentId', 'description'], rows: () => dirs.categories || [], fields: [
      { key: 'code', label: 'الكود *', placeholder: 'PPE' }, { key: 'name', label: 'اسم المجموعة *' },
      { key: 'parentId', row: 'parent_id', label: 'المجموعة الأم', type: 'select', options: [['', 'بدون'], ...categoryOptions] },
      { key: 'description', label: 'الوصف' },
    ] },
    { kind: 'units', label: 'الوحدات ومعاملات التحويل', group: 'الوحدات والقياس', columns: ['code', 'name', 'unitType', 'factor', 'decimals', 'canSell', 'canBuy'], rows: () => dirs.units || [], fields: [
      { key: 'code', label: 'الرمز *', placeholder: 'BOX' }, { key: 'name', label: 'الاسم *' }, { key: 'nameEn', row: 'name_en', label: 'الاسم بالإنجليزية' },
      { key: 'unitType', row: 'unit_type', label: 'النوع', type: 'select', options: unitTypeOptions, def: 'quantity' },
      { key: 'factor', row: 'factor_to_base', label: 'المعامل إلى الأساس', type: 'number', def: '1' }, { key: 'decimals', label: 'الكسور العشرية', type: 'number', def: '0' },
      { key: 'canSell', row: 'can_sell', label: 'صلاحة للبيع', type: 'checkbox', def: true }, { key: 'canBuy', row: 'can_buy', label: 'صلاحة للشراء', type: 'checkbox', def: true },
    ] },
    { kind: 'countries', label: 'الدول', group: 'الشركاء والمنشأ', columns: ['code', 'name', 'nameEn'], rows: () => dirs.countries || [], fields: [
      { key: 'code', label: 'الكود *', placeholder: 'YE' }, { key: 'name', label: 'الاسم *' }, { key: 'nameEn', row: 'name_en', label: 'الاسم بالإنجليزية' },
    ] },
    { kind: 'brands', label: 'العلامات التجارية', group: 'الشركاء والمنشأ', columns: ['code', 'name', 'nameEn', 'countryId'], rows: () => dirs.brands || [], fields: [
      { key: 'code', label: 'الكود *' }, { key: 'name', label: 'الاسم *' }, { key: 'nameEn', row: 'name_en', label: 'الاسم بالإنجليزية' },
      { key: 'countryId', row: 'country_id', label: 'البلد', type: 'select', options: [['', 'بدون'], ...countryOptions] },
    ] },
    { kind: 'manufacturers', label: 'المصنعون', group: 'الشركاء والمنشأ', columns: ['code', 'name', 'nameEn', 'countryId', 'city', 'licenseNo'], rows: () => dirs.manufacturers || [], fields: [
      { key: 'code', label: 'الكود *' }, { key: 'name', label: 'الاسم *' }, { key: 'nameEn', row: 'name_en', label: 'الاسم بالإنجليزية' },
      { key: 'countryId', row: 'country_id', label: 'البلد', type: 'select', options: [['', 'بدون'], ...countryOptions] },
      { key: 'city', label: 'المدينة' }, { key: 'licenseNo', row: 'license_no', label: 'رقم الترخيص' }, { key: 'phone', label: 'الهاتف' }, { key: 'email', label: 'البريد الإلكتروني' },
    ] },
    { kind: 'attributes', label: 'الخصائص (أنواع المدخلات)', group: 'الخصائص وقيمها', columns: ['code', 'name', 'inputType', 'isDimension'], rows: () => dirs.attributes || [], fields: [
      { key: 'code', label: 'الكود *', placeholder: 'COLOR' }, { key: 'name', label: 'الاسم *' }, { key: 'nameEn', row: 'name_en', label: 'الاسم بالإنجليزية' },
      { key: 'inputType', row: 'input_type', label: 'نوع الإدخال', type: 'select', options: [['select', 'قائمة اختيار'], ['text', 'نص'], ['number', 'رقم'], ['date', 'تاريخ'], ['boolean', 'نعم/لا'], ['dimension', 'أبعاد']], def: 'select' },
      { key: 'isDimension', row: 'is_dimension', label: 'خاصية أبعاد', type: 'checkbox' },
    ] },
    { kind: 'attributeValues', label: 'قيم الخصائص (الألوان والمقاسات…)', group: 'الخصائص وقيمها', filter: 'attribute', columns: ['attributeId', 'value', 'label', 'labelEn', 'sortOrder'], rows: () => (dirs.attributeValues || []).filter((v: any) => !dirAttrFilter || v.attribute_id === dirAttrFilter), fields: [
      { key: 'attributeId', row: 'attribute_id', label: 'الخاصية *', type: 'select', options: attributeOptions },
      { key: 'value', label: 'القيمة *', placeholder: 'أزرق' }, { key: 'label', label: 'العرض *' }, { key: 'labelEn', row: 'label_en', label: 'العرض بالإنجليزية' },
      { key: 'sortOrder', row: 'sort_order', label: 'الترتيب', type: 'number', def: '0' },
    ] },
    { kind: 'priceLists', label: 'قوائم الأسعار', group: 'الأسعار والتنبيهات والخصائص المخصصة', columns: ['code', 'name', 'currency', 'validFrom', 'validTo'], rows: () => dirs.priceLists || [], fields: [
      { key: 'code', label: 'الكود *' }, { key: 'name', label: 'الاسم *' }, { key: 'currency', label: 'العملة', def: 'YER' },
      { key: 'validFrom', row: 'valid_from', label: 'من تاريخ', type: 'date' }, { key: 'validTo', row: 'valid_to', label: 'إلى تاريخ', type: 'date' },
    ] },
    { kind: 'alertRules', label: 'قواعد التنبيه', group: 'الأسعار والتنبيهات والخصائص المخصصة', columns: ['code', 'name', 'kind', 'threshold', 'enabled'], rows: () => dirs.alertRules || [], fields: [
      { key: 'code', label: 'الكود *' }, { key: 'name', label: 'الاسم *' },
      { key: 'kind', label: 'النوع *', type: 'select', options: alertKindOptions, def: 'low_stock' },
      { key: 'threshold', label: 'الحد', type: 'number' }, { key: 'enabled', label: 'مفعّلة', type: 'checkbox', def: true },
    ] },
    { kind: 'customFields', label: 'الحقول المخصصة', group: 'الأسعار والتنبيهات والخصائص المخصصة', columns: ['entityType', 'code', 'name', 'dataType', 'required'], rows: () => dirs.customFields || [], fields: [
      { key: 'entityType', row: 'entity_type', label: 'الجهة *', placeholder: 'product' }, { key: 'code', label: 'الكود *' }, { key: 'name', label: 'الاسم *' },
      { key: 'dataType', row: 'data_type', label: 'نوع البيانات', type: 'select', options: [['text', 'نص'], ['number', 'رقم'], ['date', 'تاريخ'], ['boolean', 'نعم/لا'], ['select', 'قائمة'], ['json', 'JSON']], def: 'text' },
      { key: 'required', label: 'مطلوب', type: 'checkbox' },
    ] },
    { kind: 'warehouses', label: 'المستودعات', group: 'المستودعات والمواقع', columns: ['code', 'name', 'address'], rows: () => dirs.warehouses || [], fields: [
      { key: 'code', label: 'الكود *' }, { key: 'name', label: 'الاسم *' }, { key: 'address', label: 'العنوان' },
    ] },
    { kind: 'locations', label: 'مواقع التخزين', group: 'المستودعات والمواقع', columns: ['warehouseId', 'code', 'name', 'aisle', 'rack', 'shelf', 'bin'], rows: () => dirs.locations || [], fields: [
      { key: 'warehouseId', row: 'warehouse_id', label: 'المستودع *', type: 'select', options: warehouseOptions },
      { key: 'code', label: 'الرمز *', placeholder: 'A-01' }, { key: 'name', label: 'الاسم *' },
      { key: 'aisle', label: 'الممر' }, { key: 'rack', label: 'الرف' }, { key: 'shelf', label: 'الطبقة' }, { key: 'bin', label: 'الخانة' },
    ] },
    { kind: 'profiles', label: 'بروفايلات الأصناف', group: 'بروفايلات الأصناف', endpoint: 'profiles', columns: ['code', 'name', 'productType', 'displayGroup', 'productCount'], rows: () => profiles, fields: [
      { key: 'code', label: 'الرمز *', placeholder: 'MED', endpoint: 'profiles' }, { key: 'name', label: 'اسم البروفايل *' },
      { key: 'nameEn', row: 'name_en', label: 'الاسم بالإنجليزية' },
      { key: 'productType', row: 'product_type', label: 'نوع المنتج *', type: 'select', options: productTypeOptions, def: 'consumable' },
      { key: 'displayGroup', row: 'display_group', label: 'مجموعة العرض', def: 'عام' },
      { key: 'sortOrder', row: 'sort_order', label: 'ترتيب العرض', type: 'number', def: '0' },
      { key: 'icon', label: 'الأيقونة' }, { key: 'description', label: 'الوصف' },
      { key: 'defaults', label: 'القيم الافتراضية (JSON)', def: '{}' }, { key: 'rules', label: 'القواعد (JSON)', def: '{}' },
    ] },
    { kind: 'profileFields', label: 'حقول العرض', group: 'بروفايلات الأصناف', endpoint: 'fields', filter: 'profile', columns: ['code', 'label', 'inputType', 'source', 'displaySection', 'sortOrder'], rows: () => profiles.flatMap((p) => (p.fields || []).map((f: any) => ({ ...f, profileName: p.name }))).filter((f: any) => !dirProfileFilter || f.profile_id === dirProfileFilter), fields: [
      { key: 'profileId', row: 'profile_id', label: 'البروفايل *', type: 'select', options: profileOptions },
      { key: 'code', label: 'رمز الحقل *', placeholder: 'SIZE', endpoint: 'fields' }, { key: 'label', label: 'التسمية *' },
      { key: 'labelEn', row: 'label_en', label: 'التسمية بالإنجليزية' },
      { key: 'inputType', row: 'input_type', label: 'نوع الإدخال', type: 'select', options: fieldTypeOptions, def: 'text' },
      { key: 'source', label: 'مصدر القيمة', type: 'select', options: fieldSourceOptions, def: 'custom' },
      { key: 'attributeCode', row: 'attribute_code', label: 'الخاصية', type: 'select', options: [['', 'بدون'], ...(dirs.attributes || []).map((a: any) => [a.code, a.name] as [string, string])] },
      { key: 'unitCode', row: 'unit_code', label: 'الوحدة', type: 'select', options: [['', 'بدون'], ...unitOptions] },
      { key: 'defaultValue', row: 'default_value', label: 'القيمة الافتراضية' },
      { key: 'displaySection', row: 'display_section', label: 'قسم العرض', def: 'المواصفات' },
      { key: 'sortOrder', row: 'sort_order', label: 'الترتيب', type: 'number', def: '0' },
      { key: 'required', label: 'مطلوب', type: 'checkbox' }, { key: 'display', label: 'يظهر في المتجر', type: 'checkbox', def: true },
    ] },
    { kind: 'profileRules', label: 'قواعد البروفايل', group: 'بروفايلات الأصناف', endpoint: 'rules', columns: ['code', 'name', 'config'], rows: () => profiles.flatMap((p) => (p.rules || []).map((r: any) => ({ ...r, profileName: p.name }))).filter((r: any) => !dirProfileFilter || r.profile_id === dirProfileFilter), fields: [
      { key: 'profileId', row: 'profile_id', label: 'البروفايل *', type: 'select', options: profileOptions },
      { key: 'code', label: 'رمز القاعدة *', placeholder: 'EXPIRY' }, { key: 'name', label: 'اسم القاعدة' },
      { key: 'config', label: 'الإعدادات (JSON)', def: '{"value":true}' },
      { key: 'sortOrder', row: 'sort_order', label: 'الترتيب', type: 'number', def: '0' },
      { key: 'active', label: 'مفعّلة', type: 'checkbox', def: true },
    ] },
  ];
  const dirBranch = directoryBranches.find((b) => b.kind === dirKind) || directoryBranches[0];

  const blankDirForm = (branch: DirBranch): Record<string, any> => Object.fromEntries(branch.fields.map((f) => [
    f.key, f.key === 'profileId' ? (dirProfileFilter || profiles[0]?.id || '') : (f.def ?? (f.type === 'checkbox' ? false : '')),
  ]));
  const dirErrorText = (code: string) => ({
    DIRECTORY_IN_USE: 'لا يمكن الحذف لأن هذا المدخل مستخدم في أصناف أو حركات سابقة',
    DIRECTORY_CODE_EXISTS: 'الرمز مستخدم بالفعل',
    DIRECTORY_ENTRY_NOT_FOUND: 'المدخل غير موجود',
    INVALID_DIRECTORY_ENTRY: 'تحقق من الحقول المطلوبة وصيغة البيانات',
    INVALID_DIRECTORY_UPDATE: 'لا توجد حقول لتعديلها',
    PROFILE_IN_USE: 'لا يمكن حذف البروفايل لأنه مستخدم في أصناف',
    PROFILE_NOT_FOUND: 'البروفايل غير موجود',
    INVALID_PROFILE_PAYLOAD: 'تحقق من بيانات البروفايل',
    INVALID_PROFILE_FIELD: 'تحقق من بيانات الحقل ونوع مصدره',
    INVALID_PROFILE_VALUE: 'القيمة غير موجودة في دليل الخصائص',
  } as Record<string, string>)[code] || code;

  const selectDirBranch = (kind: string) => {
    const branch = directoryBranches.find((b) => b.kind === kind) || directoryBranches[0];
    setDirKind(kind); setDirEdit(null); setDirError(''); setDirForm(blankDirForm(branch));
    if (kind === 'attributeValues' && !dirAttrFilter && dirs.attributes?.length) setDirAttrFilter(dirs.attributes[0].id);
    if (branch.filter === 'profile' && !dirProfileFilter && profiles.length) setDirProfileFilter(profiles[0].id);
  };
  const editDirEntry = (row: any) => {
    setDirForm(Object.fromEntries(dirBranch.fields.map((f) => {
      const raw = row[f.row || f.key];
      if (f.key === 'profileId') return ['profileId', row.profile_id || row.profileId || dirProfileFilter || ''];
      const text = raw === null || raw === undefined ? '' : typeof raw === 'object' ? JSON.stringify(raw) : String(raw);
      return [f.key, f.type === 'checkbox' ? !!raw : text];
    })));
    setDirEdit(row.id); setDirError('');
  };
  const parseJsonInput = (value: any, fallback: any) => {
    if (value === null || value === undefined || value === '') return fallback;
    if (typeof value === 'object') return value;
    try { return JSON.parse(String(value)); } catch { return String(value); }
  };
  const endpointRequest = async () => {
    const kind = dirBranch.endpoint;
    const body: Record<string, any> = {};
    for (const f of dirBranch.fields) {
      const value = dirForm[f.key];
      if (f.key === 'profileId') continue;
      if (f.type === 'number') { if (value === '' || value === undefined) continue; body[f.key] = Number(value); }
      else body[f.key] = f.type === 'checkbox' ? !!value : value ?? '';
    }
    if (kind === 'profiles') {
      body.defaults = parseJsonInput(body.defaults, {});
      body.rules = parseJsonInput(body.rules, {});
      if (typeof body.defaults !== 'object' || Array.isArray(body.defaults) || typeof body.rules !== 'object' || Array.isArray(body.rules))
        throw new Error('INVALID_PROFILE_JSON');
      await apiRequest('/api/db/product-profiles', { method: 'POST', body });
    } else if (kind === 'fields') {
      const profileId = dirForm.profileId || dirProfileFilter || profiles[0]?.id;
      if (!profileId) throw new Error('PROFILE_REQUIRED');
      body.defaultValue = body.defaultValue === '' ? null : parseJsonInput(body.defaultValue, body.defaultValue);
      if (!body.attributeCode) delete body.attributeCode;
      if (!body.unitCode) delete body.unitCode;
      const url = dirEdit ? `/api/db/profile-fields/${dirEdit}` : `/api/db/product-profiles/${profileId}/fields`;
      await apiRequest(url, { method: dirEdit ? 'PATCH' : 'POST', body });
    } else if (kind === 'rules') {
      const profileId = dirForm.profileId || dirProfileFilter || profiles[0]?.id;
      if (!profileId) throw new Error('PROFILE_REQUIRED');
      body.config = parseJsonInput(body.config, {});
      await apiRequest(`/api/db/product-profiles/${profileId}/rules`, { method: 'POST', body });
    } else {
      const url = dirEdit ? `/api/db/directories/${dirBranch.kind}/${dirEdit}` : `/api/db/directories/${dirBranch.kind}`;
      await apiRequest(url, { method: dirEdit ? 'PATCH' : 'POST', body });
    }
  };
  const saveDirEntry = async () => {
    setBusy(true); setDirError('');
    try {
      await endpointRequest();
      await loadDirectories();
      setDirEdit(null); setDirForm(blankDirForm(dirBranch));
      notify(dirEdit ? 'تم تعديل المدخل وتحديث قوائم الاختيار' : 'تمت إضافة المدخل وتحديث قوائم الاختيار');
    } catch (e: any) {
      const text = dirErrorText(e.code || e.message);
      setDirError(text); notify('تعذر حفظ المدخل: ' + text);
    } finally { setBusy(false); }
  };
  const deleteDirEntry = async (row: any) => {
    if (!window.confirm('هل تريد حذف هذا المدخل؟ لا يمكن التراجع.')) return;
    setBusy(true); setDirError('');
    try {
      const prefixes = { profiles: '/api/db/product-profiles', fields: '/api/db/profile-fields', rules: '/api/db/profile-rules' };
      const prefix = dirBranch.endpoint ? prefixes[dirBranch.endpoint] : `/api/db/directories/${dirBranch.kind}`;
      await apiRequest(`${prefix}/${row.id}`, { method: 'DELETE' });
      await loadDirectories();
      if (dirEdit === row.id) { setDirEdit(null); setDirForm(blankDirForm(dirBranch)); }
      notify('تم حذف المدخل وتحديث قوائم الاختيار');
    } catch (e: any) {
      const text = dirErrorText(e.code || e.message);
      setDirError(text); notify('تعذر حذف المدخل: ' + text);
    } finally { setBusy(false); }
  };
  const dirRowText = (row: any, field: DirField) => {
    const raw = row[field.row || field.key];
    if (raw === null || raw === undefined || raw === '') return '—';
    if (typeof raw === 'object') return JSON.stringify(raw);
    if (field.type === 'checkbox') return raw ? 'نعم' : 'لا';
    if (field.options) return field.options.find(([v]) => v === raw)?.[1] || String(raw);
    return String(raw);
  };

  const readFileAsDataUrl = (file: File): Promise<string> => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('تعذر قراءة الصورة'));
    reader.readAsDataURL(file);
  });

  const uploadImages = async (files: FileList | null, kind: 'main' | 'extra') => {
    const picked = Array.from(files || []).filter((f) => f.type.startsWith('image/')).slice(0, kind === 'main' ? 1 : 20);
    if (!picked.length) return;
    setUploadingImages(true);
    try {
      for (const file of picked) {
        const dataUrl = await readFileAsDataUrl(file);
        const r: any = await apiRequest('/api/db/uploads', { method: 'POST', body: { fileName: file.name, dataUrl } });
        if (kind === 'main') setNew('mainImage', r.item.url);
        else setNewProduct((p: any) => ({ ...p, images: [...p.images, r.item.url].slice(0, 20) }));
      }
      notify(kind === 'main' ? 'تم رفع الصورة الرئيسية' : 'تم رفع الصور الإضافية');
    } catch (e: any) { notify('تعذر رفع الصورة: ' + e.message); }
    finally { setUploadingImages(false); }
  };

  const buildNewProductBody = () => ({
      sku: newProduct.sku.trim(), name: newProduct.name.trim(), nameEn: newProduct.nameEn || undefined,
      shortName: newProduct.shortName || undefined, productType: newProduct.productType, itemType: newProduct.itemType,
      categoryId: newProduct.categoryId || null, brandId: newProduct.brandId || null,
      countryId: newProduct.countryId || null, manufacturerId: newProduct.manufacturerId || null,
      barcode: newProduct.barcode || undefined,
      colorValueIds: newProduct.colorIds, materialValueIds: newProduct.materialIds,
      sizeValueId: newProduct.sizeValueId || undefined, shapeValueId: newProduct.shapeValueId || undefined,
      baseUnitId: newProduct.baseUnitId,
      saleUnitId: newProduct.saleUnitId || undefined, purchaseUnitId: newProduct.purchaseUnitId || undefined,
      saleUnitConversion: Number(newProduct.saleUnitConversion) || 1,
      purchaseUnitConversion: Number(newProduct.purchaseUnitConversion) || 1,
      price: newProduct.price === '' ? null : Number(newProduct.price),
      purchaseCost: newProduct.purchaseCost === '' ? null : Number(newProduct.purchaseCost),
      minSalePrice: newProduct.minSalePrice === '' ? null : Number(newProduct.minSalePrice),
      taxRate: Number(newProduct.taxRate) || 0, minStock: Number(newProduct.minStock) || 0,
      reorderPoint: Number(newProduct.reorderPoint) || 0,
      requiresBatch: newProduct.requiresBatch, requiresExpiry: newProduct.requiresExpiry,
      requiresSerial: newProduct.requiresSerial, requiresWarranty: newProduct.requiresWarranty,
      description: newProduct.description || undefined, registrationNo: newProduct.registrationNo || undefined,
      regulator: newProduct.regulator || undefined,
      registrationStatus: newProduct.registrationStatus, registrationExpiry: newProduct.registrationExpiry || null,
      rxRequired: newProduct.rxRequired, controlledSchedule: newProduct.controlledSchedule,
      deviceClass: newProduct.deviceClass || null, udiDi: newProduct.udiDi || null,
      leafletRequired: newProduct.leafletRequired, warnings: newProduct.warnings || null,
      mainImage: newProduct.mainImage || null, images: newProduct.images,
  });

  const validateNewProduct = () => {
    if (!newProduct.sku.trim() || !newProduct.name.trim()) { notify('أدخل SKU واسم الصنف'); return false; }
    if (!newProduct.baseUnitId) { notify('اختر وحدة الأساس من دليل الوحدات'); return false; }
    return true;
  };
  const afterProductCreated = async (id: string, sku: string) => {
    setNewProduct(blankNewProduct);
    setProfileValues({}); setShowSmartPreview(false);
    setEnrichment(null); setEnrichmentCode(''); setEnrichmentAttributes([]);
    await loadCatalog();
    await loadDetail(id);
    try {
      const d: any = await apiRequest(`/api/db/products/${id}/display`);
      setDisplay(d);
    } catch { setDisplay(null); }
    setTab(tabs[1]);
    notify(`تم إنشاء الصنف ${sku} بنجاح`);
  };
  const createNewProduct = async () => {
    if (!validateNewProduct()) return;
    setBusy(true);
    try {
      const r: any = await apiRequest('/api/db/products/full', { method: 'POST', body: buildNewProductBody() });
      await afterProductCreated(r.product.id, r.product.sku);
    } catch (e: any) { notify('تعذر إنشاء الصنف: ' + e.message); }
    finally { setBusy(false); }
  };
  const createSmartProduct = async () => {
    if (!validateNewProduct()) return;
    if (!profileCode) { notify('اختر بروفايل الصنف لتعبئة البيانات تلقائياً'); return; }
    setBusy(true);
    try {
      const r: any = await apiRequest('/api/db/products/smart', {
        method: 'POST', body: {
          ...buildNewProductBody(), profileCode, values: profileValues,
          enrichmentCode: enrichmentCode || undefined,
          customAttributes: enrichmentAttributes.filter((a: any) => a.code && a.label && a.active !== false),
        },
      });
      await afterProductCreated(r.product.id, r.product.sku);
    } catch (e: any) {
      const msg = e?.message?.startsWith('REQUIRED_PROFILE_FIELD:')
        ? `حقل مطلوب لم يُملأ: ${e.message.split(':')[1]}` : e.message;
      notify('تعذر إنشاء الصنف بالوضع الذكي: ' + msg);
    }
    finally { setBusy(false); }
  };

  const saveProduct = async () => {
    if (!selectedId) { notify('اختر صنفاً أولاً من القائمة'); return; }
    setBusy(true);
    try {
      const body: any = { ...productForm };
      body.price = Number(productForm.price || 0);
      body.tax_rate = Number(productForm.tax_rate || 0);
      for (const k of ['min_stock', 'reorder_point', 'reorder_quantity']) body[k] = Number(productForm[k] || 0);
      for (const k of ['min_sale_price', 'brand_id', 'country_id', 'registration_expiry', 'device_class', 'udi_di']) {
        if (body[k] === '' || body[k] === undefined) body[k] = null;
      }
      delete body.sku;
      await apiRequest(`/api/db/products/${selectedId}/extended`, { method: 'PATCH', body });
      await loadDetail(selectedId); await loadCatalog(); notify('تم حفظ بيانات الصنف');
    } catch (e: any) { notify('تعذر الحفظ: ' + e.message); } finally { setBusy(false); }
  };

  const createVariant = async () => {
    if (!selectedId || !variant.sku.trim()) { notify('أدخل SKU للمتغير'); return; }
    setBusy(true);
    try {
      await apiRequest(`/api/db/products/${selectedId}/variants`, { method: 'POST', body: {
        sku: variant.sku.trim(), name: variant.name || undefined, barcode: variant.barcode || undefined,
        salePrice: variant.salePrice === '' ? null : Number(variant.salePrice),
        purchaseCost: variant.purchaseCost === '' ? null : Number(variant.purchaseCost),
        minStock: Number(variant.minStock || 0), reorderPoint: Number(variant.reorderPoint || 0),
        attributeValueIds: variant.attributeValueIds,
      } });
      setVariant(blankVariant); await loadDetail(selectedId); await loadCatalog(); notify('تم إنشاء المتغير وربط خصائصه');
    } catch (e: any) { notify('تعذر إنشاء المتغير: ' + e.message); } finally { setBusy(false); }
  };

  const addUnit = async () => {
    if (!selectedId || !unit.unitCode.trim()) { notify('أدخل رمز الوحدة'); return; }
    setBusy(true);
    try {
      await apiRequest(`/api/db/products/${selectedId}/units`, { method: 'POST', body: {
        unitCode: unit.unitCode.trim(), unitLabel: unit.unitLabel || unit.unitCode.trim(), conversion: Number(unit.conversion),
        isBaseUnit: unit.isBaseUnit, isPurchaseUnit: unit.isPurchaseUnit, isSaleUnit: unit.isSaleUnit, barcode: unit.barcode || undefined,
      } });
      setUnit(blankUnit); await loadDetail(selectedId); notify('تم حفظ الوحدة ومعامل التحويل');
    } catch (e: any) { notify('تعذر حفظ الوحدة: ' + e.message); } finally { setBusy(false); }
  };

  const createSerial = async () => {
    if (!serial.productId || !serial.serialNumber.trim()) { notify('اختر الصنف وأدخل الرقم التسلسلي'); return; }
    setBusy(true);
    try {
      await apiRequest('/api/db/serials', { method: 'POST', body: {
        productId: serial.productId, serialNumber: serial.serialNumber.trim(), model: serial.model || undefined,
        warehouseId: serial.warehouseId || null, warrantyStart: serial.warrantyStart || null, warrantyEnd: serial.warrantyEnd || null,
      } });
      setSerial({ ...blankSerial, productId: serial.productId });
      const d: any = await apiRequest('/api/db/serials?limit=200'); setSerials(d.items || []); notify('تم تسجيل الرقم التسلسلي');
    } catch (e: any) { notify('تعذر تسجيل الرقم التسلسلي: ' + e.message); } finally { setBusy(false); }
  };

  const createLocation = async () => {
    const wid = warehouses[0]?.id; if (!wid || !location.code.trim()) { notify('أدخل رمز الموقع'); return; }
    setBusy(true);
    try {
      await apiRequest(`/api/db/warehouses/${wid}/locations`, { method: 'POST', body: location });
      setLocation(blankLocation);
      const d: any = await apiRequest(`/api/db/warehouses/${wid}/locations`); setLocations(d.items || []); notify('تم حفظ موقع التخزين');
    } catch (e: any) { notify('تعذر حفظ الموقع: ' + e.message); } finally { setBusy(false); }
  };

  const runPreview = async () => {
    const rows = parseCSV(csvText);
    if (!rows.length) { notify('الملف فارغ أو غير صالح'); return; }
    setBusy(true);
    try {
      const r: any = await apiRequest('/api/db/import/products', { method: 'POST', body: { rows, dryRun: true } });
      setPreview(r); await loadCatalog(); notify(`فحص الملف: ${r.accepted} مقبول، ${r.rejected} مرفوض`);
    } catch (e: any) { notify('تعذر فحص الملف: ' + e.message); } finally { setBusy(false); }
  };
  const confirmImport = async () => {
    const rows = parseCSV(csvText); setBusy(true);
    try {
      const r: any = await apiRequest('/api/db/import/products', { method: 'POST', body: { rows, dryRun: false } });
      setPreview(r); await loadCatalog(); await loadDirectories(); notify(`تم الاستيراد: ${r.accepted} صنف، ${r.rejected} مرفوض`);
    } catch (e: any) { notify('تعذر الاستيراد: ' + e.message); } finally { setBusy(false); }
  };

  const download = async (path: string, filename: string) => {
    try {
      const response = await fetch(`${getApiBase()}${path}`, { credentials: 'include' });
      const blob = await response.blob();
      const url = URL.createObjectURL(blob); const a = document.createElement('a');
      a.href = url; a.download = filename; a.click(); URL.revokeObjectURL(url);
    } catch { notify('تعذر تنزيل الملف'); }
  };

  const profileValueLabel = (f: any, value: any): string => {
    if (value === null || value === undefined || value === '' || (Array.isArray(value) && !value.length)) return '—';
    if (f?.source === 'attribute') {
      const list = Array.isArray(value) ? value : [value];
      return list.map((id: string) => attrValues(f.attribute_code).find((v: any) => v.id === id)?.label || String(id)).join('، ');
    }
    if (f?.source === 'unit') return dirs.units?.find((u: any) => u.id === value || u.code === value)?.name || String(value);
    if (typeof value === 'boolean') return value ? 'نعم' : 'لا';
    return Array.isArray(value) ? value.join('، ') : String(value);
  };
  const displayProfileValue = (f: any, v: any): string => {
    if (!v || v.value === null || v.value === undefined || v.value === '' || (Array.isArray(v.value) && !v.value.length)) return 'غير محدد — يحتاج مراجعة';
    return v.value_label || profileValueLabel(f, v.value);
  };
  const startProfileEdit = (field: any, value: any) => {
    setProfileDraft((prev) => ({ ...prev, [field.code]: {
      value: value?.value ?? (field.input_type === 'multi_select' ? [] : ''),
      valueLabel: value?.value_label ?? '',
      source: value?.source || 'manual',
      confidence: value?.confidence ?? '',
      verificationStatus: value?.verification_status || 'reviewed',
      sourceRef: '',
      reason: '',
      force: false,
    } }));
  };
  const updateProfileDraft = (code: string, patch: any) =>
    setProfileDraft((prev) => ({ ...prev, [code]: { ...(prev[code] || {}), ...patch } }));
  const cancelProfileEdit = (code: string) =>
    setProfileDraft((prev) => { const next = { ...prev }; delete next[code]; return next; });
  const reloadProfileAudit = async () => {
    if (!selectedId) return;
    const d: any = await apiRequest(`/api/db/products/${selectedId}/profile-values`);
    setProfileAudit(d);
    void apiRequest(`/api/db/products/${selectedId}/display`).then((x: any) => setDisplay(x)).catch(() => {});
  };
  const saveProfileValue = async (field: any) => {
    const draft = profileDraft[field.code];
    if (!draft || !selectedId) return;
    setProfileSaving(field.code);
    try {
      await apiRequest(`/api/db/products/${selectedId}/profile-values/${encodeURIComponent(field.code)}`, {
        method: 'PATCH',
        body: {
          value: draft.value,
          valueLabel: draft.valueLabel || null,
          source: draft.source,
          confidence: draft.confidence === '' || draft.confidence === null ? null : Number(draft.confidence),
          verificationStatus: draft.verificationStatus,
          sourceRef: draft.sourceRef || null,
          reason: draft.reason || undefined,
          force: !!draft.force,
        },
      });
      await reloadProfileAudit();
      cancelProfileEdit(field.code);
      notify('حُفظت القيمة مع مصدرها وحالة تحققها');
    } catch (e: any) {
      if (e?.code === 'CONFIRMED_VALUE_LOCKED') notify('القيمة مؤكدة. فعّل «تجاوز القيمة المؤكدة» وأدخل سبب التغيير.');
      else if (e?.code === 'CONFIRMED_VALUE_CHANGE_REASON_REQUIRED') notify('أدخل سبب تغيير القيمة المؤكدة.');
      else notify('تعذر حفظ القيمة: ' + e.message);
    } finally { setProfileSaving(''); }
  };
  const verifyProfileValue = async (fieldCode: string, status: string) => {
    if (!selectedId) return;
    setProfileSaving(fieldCode);
    try {
      await apiRequest(`/api/db/products/${selectedId}/profile-values/${encodeURIComponent(fieldCode)}/verify`, { method: 'POST', body: { status } });
      await reloadProfileAudit();
      notify(status === 'confirmed' ? 'تم تأكيد القيمة' : 'تم تحديث حالة التحقق');
    } catch (e: any) {
      notify('تعذر تحديث حالة التحقق: ' + e.message);
    } finally { setProfileSaving(''); }
  };
  const renderProfileEditor = (f: any, draft: any) => {
    const set = (patch: any) => updateProfileDraft(f.code, patch);
    if (f.source === 'attribute') {
      const options = attrValues(f.attribute_code);
      if (f.input_type === 'multi_select') return <select multiple value={Array.isArray(draft.value) ? draft.value : []} onChange={(e) => set({ value: Array.from(e.target.selectedOptions).map((o: any) => o.value) })}>{options.map((v: any) => <option key={v.id} value={v.id}>{v.label}</option>)}</select>;
      return <select value={draft.value ?? ''} onChange={(e) => set({ value: e.target.value })}><option value="">غير محدد</option>{options.map((v: any) => <option key={v.id} value={v.id}>{v.label}</option>)}</select>;
    }
    if (f.source === 'unit') return <select value={draft.value ?? ''} onChange={(e) => set({ value: e.target.value })}><option value="">غير محدد</option>{dirs.units?.map((u: any) => <option key={u.id} value={u.id}>{u.code} — {u.name}</option>)}</select>;
    if (f.input_type === 'boolean') return <input type="checkbox" checked={!!draft.value} onChange={(e) => set({ value: e.target.checked })}/>;
    return <input type={f.input_type === 'number' ? 'number' : f.input_type === 'date' ? 'date' : 'text'} value={draft.value ?? ''} onChange={(e) => set({ value: f.input_type === 'number' ? (e.target.value === '' ? null : Number(e.target.value)) : e.target.value })}/>;
  };
  const renderSmartField = (f: any) => {
    const value = profileValues[f.code];
    const common = <span className="phase1-smart-label">{f.label}{f.required && <b title="مطلوب"> *</b>}{f.help_text && <small>{f.help_text}</small>}</span>;
    if (f.source === 'attribute' && (f.input_type === 'multi_select' || f.input_type === 'select')) {
      const options = attrValues(f.attribute_code);
      const multi = f.input_type === 'multi_select';
      const current = multi ? (Array.isArray(value) ? value : []) : value;
      return <label className="phase1-smart-field" key={f.code}>{common}<div className="phase1-chips">
        {options.map((v: any) => multi
          ? <label key={v.id} className={(current || []).includes(v.id) ? 'chip on' : 'chip'}><input type="checkbox" checked={(current || []).includes(v.id)} onChange={() => toggleProfileValue(f.code, v.id)}/> {v.label}</label>
          : <label key={v.id} className={current === v.id ? 'chip on' : 'chip'}><input type="radio" name={`pf-${f.code}`} checked={current === v.id} onChange={() => setProfileValue(f.code, v.id)}/> {v.label}</label>)}
      </div></label>;
    }
    if (f.source === 'unit') return <label className="phase1-smart-field" key={f.code}>{common}
      <select value={value ?? ''} onChange={(e) => setProfileValue(f.code, e.target.value)}><option value="">اختر الوحدة</option>{dirs.units?.map((u: any) => <option key={u.id} value={u.id}>{u.code} — {u.name}</option>)}</select></label>;
    if (f.input_type === 'boolean') return <label className="phase1-smart-field check" key={f.code}><input type="checkbox" checked={!!value} onChange={(e) => setProfileValue(f.code, e.target.checked)}/> {f.label}</label>;
    return <label className="phase1-smart-field" key={f.code}>{common}
      <input type={f.input_type === 'number' ? 'number' : f.input_type === 'date' ? 'date' : 'text'} value={value ?? ''} onChange={(e) => setProfileValue(f.code, f.input_type === 'number' ? (e.target.value === '' ? null : Number(e.target.value)) : e.target.value)}/></label>;
  };

  return <section className="card workspace">
    <div className="section-head"><div><h2>المنتجات والكتالوج</h2><p>إضافة الأصناف والمجموعات والخصائص والمتغيرات والوحدات والتشغيلات والأرقام التسلسلية في مكان واحد — بيانات فعلية من قاعدة البيانات.</p></div><span className="badge"><Layers size={13}/> المرحلة الأولى</span></div>
    <div className="phase1-tabs">{tabs.map((t) => <button className={tab === t ? 'phase1-tab active' : 'phase1-tab'} onClick={() => setTab(t)}>{t}</button>)}</div>

    {tab === 'إضافة صنف جديد' && <>
      <div className="phase1-add-head"><div><h3>إضافة صنف جديد</h3><p className="muted">الإدخال اليدوي هو الخيار الأول، أو استخدم الإدخال الذكي ليُملأ كل نوع ببياناته من البروفايل ثم تعدّلها قبل الحفظ.</p></div>
        <button className="primary" disabled={busy || uploadingImages} onClick={() => void (entryMode === 'smart' ? createSmartProduct() : createNewProduct())}><Plus size={15}/> {entryMode === 'smart' ? 'إنشاء بالوضع الذكي' : 'إنشاء الصنف'}</button></div>
      <div className="phase1-entry-mode"><span>طريقة الإدخال</span>
        <button className={entryMode === 'manual' ? 'on' : ''} onClick={() => setEntryMode('manual')}>يدوي</button>
        <button className={entryMode === 'smart' ? 'on' : ''} onClick={() => { setEntryMode('smart'); if (!profileCode && profiles.length) chooseProfile(profiles[0].code); }}>ذكي (بروفايل الصنف)</button>
      </div>
      {entryMode === 'smart' && <div className="workspace-card phase1-smart-panel">
        <h4>الإدخال الذكي</h4>
        <p className="muted">اختر بروفايلاً لتظهر حقوله وقيمه الافتراضية وترتيب عرضه من قاعدة البيانات. يمكنك تعديل الحقول أو ملؤها من صنف مشابه.</p>
        <div className="phase1-smart-top">
          <label>بروفايل الصنف<select value={profileCode} onChange={(e) => chooseProfile(e.target.value)}><option value="">اختر البروفايل</option>{profiles.map((p) => <option key={p.id} value={p.code}>{p.name} — {p.product_type}</option>)}</select></label>
          <label>صنف مشابه<select value={similarProductId} onChange={(e) => setSimilarProductId(e.target.value)}><option value="">اختر صنفاً</option>{catalog.slice(0, 300).map((p) => <option key={p.product_id} value={p.product_id}>{p.product_name} · {p.product_sku}</option>)}</select></label>
          <button className="ghost" disabled={busy || !profileCode} onClick={() => void fillFromSimilar()}>ملء تلقائي من الصنف</button>
        </div>
        {entryMode === 'smart' && <div className="phase1-enrichment">
          <div className="phase1-enrichment-head"><b>التعبئة التلقائية من قاعدة المعرفة المحلية</b><span className="muted">تظهر الخصائص بمجرد كتابة الاسم — الموجود وغير المعروف على حد سواء</span></div>
          {enrichmentLoading && <p className="muted">جارٍ البحث في قاعدة المعرفة…</p>}
          {!enrichmentLoading && !enrichment && newProduct.name.trim().length >= 2 && <p className="muted">لا يوجد مدخل مطابق بعد؛ أضف خصائصك يدوياً أو أضف المدخل من مركز التحكم ← قاعدة المعرفة الطبية.</p>}
          {!enrichmentLoading && enrichment && <>
            <div className="phase1-enrichment-summary">
              <span className="badge">{enrichment.canonicalName}</span>
              <span>الثقة: {Math.round((enrichment.adjustedConfidence ?? enrichment.confidence) * 100)}%</span>
              <span>البروفايل: {profiles.find((p) => p.code === enrichment.profileCode)?.name || enrichment.profileCode || '—'}</span>
              <span className="muted">المصدر: {enrichment.source}</span>
            </div>
            <div className="phase1-enrichment-coverage">
              {(enrichment.coverage || []).map((field: any) => <span key={field.code} className={`coverage ${field.status}`} title={field.reason}>
                {field.label || field.code}: {field.status === 'suggested' ? 'مقترح' : field.status === 'default' ? 'افتراضي' : field.status === 'missing_required' ? 'مطلوب — أكمله' : 'غير معروف'}
              </span>)}
            </div>
            <div className="phase1-enrichment-attrs">
              <div className="phase1-enrichment-head"><b>خصائص إضافية قابلة للتعديل والحذف</b>
                <button className="ghost" onClick={() => setEnrichmentAttributes((list: any[]) => [...list, { code: '', label: '', labelEn: '', value: '', valueLabel: '', unit: '', source: 'manual', active: true }])}><Plus size={13}/> إضافة خاصية</button>
              </div>
              {enrichmentAttributes.length ? enrichmentAttributes.map((attr: any, index: number) => <div className="phase1-enrichment-attr" key={`${attr.code || 'new'}-${index}`}>
                <input value={attr.code} placeholder="الكود" onChange={(e) => setEnrichmentAttributes((list: any[]) => list.map((a, i) => i === index ? { ...a, code: e.target.value.toUpperCase() } : a))}/>
                <input value={attr.label} placeholder="الاسم الظاهر" onChange={(e) => setEnrichmentAttributes((list: any[]) => list.map((a, i) => i === index ? { ...a, label: e.target.value } : a))}/>
                <input value={attr.valueLabel ?? String(attr.value ?? '')} placeholder="القيمة" onChange={(e) => setEnrichmentAttributes((list: any[]) => list.map((a, i) => i === index ? { ...a, value: e.target.value, valueLabel: e.target.value } : a))}/>
                <input value={attr.unit || ''} placeholder="الوحدة" onChange={(e) => setEnrichmentAttributes((list: any[]) => list.map((a, i) => i === index ? { ...a, unit: e.target.value } : a))}/>
                <label className="check"><input type="checkbox" checked={attr.active !== false} onChange={(e) => setEnrichmentAttributes((list: any[]) => list.map((a, i) => i === index ? { ...a, active: e.target.checked } : a))}/> تفعيل</label>
                <button className="ghost" title="حذف الخاصية" onClick={() => setEnrichmentAttributes((list: any[]) => list.filter((_, i) => i !== index))}><Trash2 size={13}/></button>
              </div>) : <p className="muted">لا توجد خصائص إضافية مقترحة لهذا المدخل — أضف ما تحتاجه.</p>}
            </div>
          </>}
        </div>}
        {selectedProfile ? <div className="phase1-smart-sections">
          {[...new Set(smartFields.map((f: any) => f.display_section))].map((section: any) => <div key={section} className="phase1-smart-section">
            <h5>{section}</h5>
            <div className="phase1-smart-grid">{smartFields.filter((f: any) => f.display_section === section).map((f: any) => renderSmartField(f))}</div>
          </div>)}
        </div> : <p className="muted">لا توجد بروفايلات بعد — أضفها من تبويب «إدارة المدخلات» ← «بروفايلات الأصناف».</p>}
        <div className="phase1-smart-actions"><button className="ghost" disabled={!selectedProfile} onClick={() => setShowSmartPreview((v) => !v)}>{showSmartPreview ? 'إخفاء المعاينة' : 'معاينة بطاقة المنتج'}</button>
          <span className="muted">{smartFields.length} حقل من بروفايل {selectedProfile?.name || '—'}</span></div>
      </div>}
      <div className="phase1-add-grid">
        <div className="workspace-card">
          <h4>البيانات الأساسية</h4>
          <div className="inventory-form compact">
            <label>اسم الصنف *<input value={newProduct.name} onChange={(e) => setNew('name', e.target.value)} placeholder="مثال: قفازات نيتريل"/></label>
            <label>SKU *<input value={newProduct.sku} onChange={(e) => setNew('sku', e.target.value.toUpperCase())} placeholder="NUR-001"/></label>
            <label>الاسم بالإنجليزية<input value={newProduct.nameEn} onChange={(e) => setNew('nameEn', e.target.value)}/></label>
            <label>الاسم المختصر<input value={newProduct.shortName} onChange={(e) => setNew('shortName', e.target.value)}/></label>
            <label>نوع المنتج<select value={newProduct.productType} onChange={(e) => setNew('productType', e.target.value)}>{productTypes.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
            <label>تصنيف الصنف<select value={newProduct.categoryId} onChange={(e) => setNew('categoryId', e.target.value)}><option value="">بدون تصنيف</option>{dirs.categories.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
            <label>نوع المخزون<select value={newProduct.itemType} onChange={(e) => setNew('itemType', e.target.value)}>{['stock', 'service', 'asset', 'accessory', 'consumable', 'measure'].map((v) => <option key={v} value={v}>{v}</option>)}</select></label>
            <label>العلامة التجارية<select value={newProduct.brandId} onChange={(e) => setNew('brandId', e.target.value)}><option value="">بدون</option>{dirs.brands.map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
            <label>بلد المنشأ<select value={newProduct.countryId} onChange={(e) => setNew('countryId', e.target.value)}><option value="">بدون</option>{dirs.countries.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
            <label>الشركة المصنعة<select value={newProduct.manufacturerId} onChange={(e) => setNew('manufacturerId', e.target.value)}><option value="">بدون</option>{dirs.manufacturers.map((m: any) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
            <label>الباركود<input value={newProduct.barcode} onChange={(e) => setNew('barcode', e.target.value)} placeholder="اختياري — فريد"/></label>
          </div>
        </div>

        <div className="workspace-card">
          <h4>الوحدات والسعر</h4>
          <div className="inventory-form compact">
            <label>وحدة الأساس (من الدليل)<select value={newProduct.baseUnitId} onChange={(e) => setNew('baseUnitId', e.target.value)}><option value="">اختر الوحدة</option>{dirs.units.map((u: any) => <option key={u.id} value={u.id}>{u.code} — {u.name}</option>)}</select></label>
            <label>وحدة البيع (من الدليل)<select value={newProduct.saleUnitId} onChange={(e) => { const u = dirs.units.find((x: any) => x.id === e.target.value); setNewProduct((p: any) => ({ ...p, saleUnitId: e.target.value, saleUnitConversion: String(u?.factor_to_base ?? 1) })); }}><option value="">بدون وحدة إضافية</option>{dirs.units.map((u: any) => <option key={u.id} value={u.id}>{u.code} — {u.name}</option>)}</select></label>
            <label>معامل التحويل إلى الأساس<input type="number" min="0.0001" step="0.001" value={newProduct.saleUnitConversion} onChange={(e) => setNew('saleUnitConversion', e.target.value)}/></label>
            <label>وحدة الشراء (من الدليل)<select value={newProduct.purchaseUnitId} onChange={(e) => { const u = dirs.units.find((x: any) => x.id === e.target.value); setNewProduct((p: any) => ({ ...p, purchaseUnitId: e.target.value, purchaseUnitConversion: String(u?.factor_to_base ?? 1) })); }}><option value="">بدون</option>{dirs.units.map((u: any) => <option key={u.id} value={u.id}>{u.code} — {u.name}</option>)}</select></label>
            <label>معامل الشراء<input type="number" min="0.0001" step="0.001" value={newProduct.purchaseUnitConversion} onChange={(e) => setNew('purchaseUnitConversion', e.target.value)}/></label>
            <label>سعر البيع<input type="number" min="0" step="0.01" value={newProduct.price} onChange={(e) => setNew('price', e.target.value)}/></label>
            <label>تكلفة الشراء<input type="number" min="0" step="0.01" value={newProduct.purchaseCost} onChange={(e) => setNew('purchaseCost', e.target.value)}/></label>
            <label>الحد الأدنى للسعر<input type="number" min="0" step="0.01" value={newProduct.minSalePrice} onChange={(e) => setNew('minSalePrice', e.target.value)}/></label>
            <label>الضريبة %<input type="number" min="0" step="0.1" value={newProduct.taxRate} onChange={(e) => setNew('taxRate', e.target.value)}/></label>
            <label>الحد الأدنى للمخزون<input type="number" min="0" value={newProduct.minStock} onChange={(e) => setNew('minStock', e.target.value)}/></label>
            <label>نقطة إعادة الطلب<input type="number" min="0" value={newProduct.reorderPoint} onChange={(e) => setNew('reorderPoint', e.target.value)}/></label>
          </div>
        </div>

        <div className="workspace-card">
          <h4>الألوان والمقاس والمواد والشكل</h4>
          <div className="phase1-attr-block"><b>الألوان (من دليل الخصائص)</b><div className="phase1-chips">{attrValues('COLOR').map((v: any) => <label key={v.id} className={newProduct.colorIds.includes(v.id) ? 'chip on' : 'chip'}><input type="checkbox" checked={newProduct.colorIds.includes(v.id)} onChange={() => toggleNew('colorIds', v.id)}/> {v.label}</label>)}</div></div>
          <div className="phase1-attr-block"><b>المقاس (من دليل الخصائص)</b><div className="inventory-form compact"><label>الاختيار<select value={newProduct.sizeValueId} onChange={(e) => setNew('sizeValueId', e.target.value)}><option value="">اختر المقاس</option>{attrValues('SIZE').map((v: any) => <option key={v.id} value={v.id}>{v.label}</option>)}</select></label></div></div>
          <div className="phase1-attr-block"><b>مواد التصنيع (من دليل الخصائص)</b><div className="phase1-chips">{attrValues('MATERIAL').map((v: any) => <label key={v.id} className={newProduct.materialIds.includes(v.id) ? 'chip on' : 'chip'}><input type="checkbox" checked={newProduct.materialIds.includes(v.id)} onChange={() => toggleNew('materialIds', v.id)}/> {v.label}</label>)}</div></div>
          <div className="phase1-attr-block"><b>الشكل (من دليل الخصائص)</b><div className="inventory-form compact"><label>الاختيار<select value={newProduct.shapeValueId} onChange={(e) => setNew('shapeValueId', e.target.value)}><option value="">اختر الشكل</option>{attrValues('SHAPE').map((v: any) => <option key={v.id} value={v.id}>{v.label}</option>)}</select></label></div></div>
          <p className="muted">لإضافة لون أو مقاس أو مادة أو شكل جديد، افتح تبويب «إدارة المدخلات» ثم أضف القيمة؛ ستظهر هنا فوراً.</p>
        </div>

        <div className="workspace-card">
          <h4>الصور</h4>
          <div className="phase1-attr-block"><b>الصورة الرئيسية</b><input type="file" accept="image/*" onChange={(e) => void uploadImages(e.target.files, 'main')}/>{newProduct.mainImage && <div className="phase1-thumbs"><div className="phase1-thumb"><img src={`${getApiBase()}${newProduct.mainImage}`} alt="الصورة الرئيسية"/><button className="ghost" onClick={() => setNew('mainImage', '')}>إزالة</button></div></div>}</div>
          <div className="phase1-attr-block"><b>الصور الإضافية ({newProduct.images.length}/20)</b><input type="file" accept="image/*" multiple onChange={(e) => void uploadImages(e.target.files, 'extra')}/><div className="phase1-thumbs">{newProduct.images.map((url: string, i: number) => <div className="phase1-thumb" key={url}><img src={`${getApiBase()}${url}`} alt={`صورة ${i + 1}`}/><button className="ghost" onClick={() => setNew('images', newProduct.images.filter((_: string, j: number) => j !== i))}>إزالة</button></div>)}</div></div>
          {uploadingImages && <p className="muted">جارٍ رفع الصور…</p>}
        </div>

        <div className="workspace-card">
          <h4>التتبع والترخيص</h4>
          <div className="phase1-checks">{[
            ['requiresBatch', 'يحتاج تشغيلة'], ['requiresExpiry', 'يحتاج تاريخ انتهاء'], ['requiresSerial', 'يحتاج رقم تسلسلي'], ['requiresWarranty', 'يحتاج ضمان'],
          ].map(([key, label]) => <label key={key}><input type="checkbox" checked={!!newProduct[key]} onChange={(e) => setNew(key, e.target.checked)}/> {label}</label>)}</div>
          <div className="inventory-form compact">
            <label>رقم التسجيل / الترخيص<input value={newProduct.registrationNo} onChange={(e) => setNew('registrationNo', e.target.value)}/></label>
            <label>الجهة الرقابية<input value={newProduct.regulator} onChange={(e) => setNew('regulator', e.target.value)}/></label>
            <label>الوصف<input value={newProduct.description} onChange={(e) => setNew('description', e.target.value)}/></label>
          </div>
          <h4>الامتثال الطبي (يُدخل صراحةً)</h4>
          <div className="inventory-form compact">
            <label>حالة التسجيل<select value={newProduct.registrationStatus} onChange={(e) => setNew('registrationStatus', e.target.value)}>{['unverified', 'verified', 'expired', 'rejected'].map((v) => <option key={v} value={v}>{v}</option>)}</select></label>
            <label>انتهاء التسجيل<input type="date" value={newProduct.registrationExpiry} onChange={(e) => setNew('registrationExpiry', e.target.value)}/></label>
            <label>تصنيف المادة<select value={newProduct.controlledSchedule} onChange={(e) => setNew('controlledSchedule', e.target.value)}>{['none', 'controlled', 'narcotic', 'psychotropic'].map((v) => <option key={v} value={v}>{v}</option>)}</select></label>
            <label>فئة الجهاز<select value={newProduct.deviceClass} onChange={(e) => setNew('deviceClass', e.target.value)}><option value="">—</option>{['I', 'IIa', 'IIb', 'III', 'IVD'].map((v) => <option key={v} value={v}>{v}</option>)}</select></label>
            <label>معرّف الجهاز UDI-DI<input value={newProduct.udiDi} onChange={(e) => setNew('udiDi', e.target.value)}/></label>
            <label>تحذيرات<input value={newProduct.warnings} onChange={(e) => setNew('warnings', e.target.value)}/></label>
          </div>
          <div className="phase1-checks">{[
            ['rxRequired', 'يتطلب وصفة طبية'], ['leafletRequired', 'يتطلب نشرة دوائية معتمدة'],
          ].map(([key, label]) => <label key={key}><input type="checkbox" checked={!!newProduct[key]} onChange={(e) => setNew(key, e.target.checked)}/> {label}</label>)}</div>
          <p className="muted">الأصناف المقيدة لا تُعرض ولا تُطلب دون تفويض صرف معتمد؛ الوثائق ترفق وتعتمد من «بوابة الامتثال» في مركز التحكم.</p>
        </div>
      </div>
      {entryMode === 'smart' && showSmartPreview && <div className="workspace-card phase1-smart-preview">
        <h4>معاينة بطاقة المنتج</h4>
        <div className="phase1-product-card">
          <div className="phase1-product-card-head"><b>{newProduct.name || 'اسم الصنف'}</b><small>{newProduct.sku || 'SKU'} · {selectedProfile?.name || '—'}</small></div>
          <div className="phase1-product-card-grid">{smartFields.filter((f: any) => f.display !== false).map((f: any) => <div key={f.code}><span>{f.label}</span><b>{profileValueLabel(f, profileValues[f.code])}</b></div>)}</div>
        </div>
      </div>}
    </>}

    {tab === 'الأصناف والمتغيرات' && <>
      <div className="workspace-tools"><div className="search"><Search size={16}/><input placeholder="بحث بالاسم أو SKU أو الباركود" value={search} onChange={(e) => setSearch(e.target.value)}/></div><button className="ghost" onClick={() => { void loadCatalog(); void loadDirectories(); }}><RefreshCw size={14}/> تحديث</button></div>
      <div className="phase1-split">
        <div className="phase1-list">
          {filtered.slice(0, 300).map((p) => <button key={`${p.product_id}-${p.variant_id || 'main'}`} className={'phase1-row ' + (selectedId === p.product_id ? 'selected' : '')} onClick={() => void loadDetail(p.product_id)}>
            <b>{p.product_name}</b><small>{p.product_sku}{p.variant_sku ? ' · ' + p.variant_sku : ''} · {p.category || 'بدون مجموعة'}</small>
            <span>{p.available} متاح · {p.price ?? '—'}</span>
          </button>)}
          {!filtered.length && <p className="muted">لا توجد أصناف مطابقة</p>}
        </div>
        <div className="phase1-detail">
          {!detail ? <p className="muted">اختر صنفاً من القائمة لعرض بياناته الكاملة.</p> : <>
            <div className="phase1-heading"><div><h3>{detail.product.name}</h3><p className="muted">{detail.product.sku} · {detail.product.category || 'بدون مجموعة'}</p></div><span className={'status ' + (detail.product.status === 'active' ? 's1' : 's4')}>{detail.product.status}</span></div>
            {display?.product?.id === selectedId && (display.sections || []).length > 0 && <div className="phase1-display-card">
              <div className="phase1-display-head"><b>{display.profile?.name || 'بروفايل غير محدد'}</b><span>{display.profile?.displayGroup || '—'}</span></div>
              {display.sections.map((section: any) => <div key={section.name} className="phase1-display-section"><h5>{section.name}</h5>
                <div className="phase1-product-card-grid">{section.fields.map((f: any) => <div key={f.code}><span>{f.fieldLabel || f.label}</span><b>{f.label || profileValueLabel(f, f.value) || '—'}</b></div>)}</div>
              </div>)}
            </div>}
            {profileAudit && (profileAudit.fields || []).length > 0 && <div className="phase1-display-card">
              <div className="phase1-display-head"><b>قيم البروفايل والإسناد</b><span>{profileAudit.profile?.name || '—'}</span></div>
              <div className="phase1-product-card-grid">
                {(profileAudit.fields || []).map((f: any) => {
                  const v = (profileAudit.values || []).find((x: any) => x.field_code === f.code);
                  const draft = profileDraft[f.code];
                  return <div key={f.code} style={{ gridColumn: '1 / -1' }}>
                    <span>{f.label}{f.required ? ' *' : ''}{f.display === false ? ' (مخفية)' : ''}</span>
                    {!draft && <>
                      <b>{displayProfileValue(f, v)}</b>
                      <small className="muted">المصدر: {provenanceSourceLabels[v?.source] || v?.source || '—'} · الثقة: {v?.confidence === null || v?.confidence === undefined ? '—' : Math.round(Number(v.confidence) * 100) + '%'} · الحالة: {verificationStatusLabels[v?.verification_status] || v?.verification_status || 'غير محددة'}</small>
                      <div>
                        <button className="ghost" onClick={() => startProfileEdit(f, v)}><Pencil size={13}/> تعديل</button>
                        {v && v.verification_status !== 'confirmed' && <button className="ghost" disabled={profileSaving === f.code} onClick={() => void verifyProfileValue(f.code, 'confirmed')}>تأكيد</button>}
                      </div>
                    </>}
                    {draft && <div className="phase1-smart-grid">
                      <label>القيمة{renderProfileEditor(f, draft)}</label>
                      <label>المصدر<select value={draft.source} onChange={(e) => updateProfileDraft(f.code, { source: e.target.value })}>{Object.entries(provenanceSourceLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
                      <label>الثقة (0–1)<input type="number" min="0" max="1" step="0.05" value={draft.confidence ?? ''} onChange={(e) => updateProfileDraft(f.code, { confidence: e.target.value })}/></label>
                      <label>حالة التحقق<select value={draft.verificationStatus} onChange={(e) => updateProfileDraft(f.code, { verificationStatus: e.target.value })}>{Object.entries(verificationStatusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
                      <label>المرجع / الصفحة<input value={draft.sourceRef} onChange={(e) => updateProfileDraft(f.code, { sourceRef: e.target.value })} placeholder="مثال: ملصق العلبة ص.2"/></label>
                      <label>سبب التغيير<input value={draft.reason} onChange={(e) => updateProfileDraft(f.code, { reason: e.target.value })}/></label>
                      <label className="check"><input type="checkbox" checked={!!draft.force} onChange={(e) => updateProfileDraft(f.code, { force: e.target.checked })}/> تجاوز القيمة المؤكدة (يتطلب سبباً)</label>
                      <div>
                        <button className="primary" disabled={profileSaving === f.code} onClick={() => void saveProfileValue(f)}><Save size={13}/> حفظ القيمة</button>
                        <button className="ghost" onClick={() => cancelProfileEdit(f.code)}>إلغاء</button>
                      </div>
                    </div>}
                  </div>;
                })}
              </div>
            </div>}
            <h4>بيانات الصنف الأساسية</h4>
            <div className="inventory-form">
              <label>اسم الصنف<input value={productForm.name} onChange={(e) => setProductForm({ ...productForm, name: e.target.value })}/></label>
              <label>الاسم بالإنجليزية<input value={productForm.nameEn} onChange={(e) => setProductForm({ ...productForm, nameEn: e.target.value })}/></label>
              <label>الاسم المختصر<input value={productForm.shortName} onChange={(e) => setProductForm({ ...productForm, shortName: e.target.value })}/></label>
              <label>المجموعة الرئيسية<select value={productForm.category_id} onChange={(e) => setProductForm({ ...productForm, category_id: e.target.value })}><option value="">بدون مجموعة</option>{dirs.categories.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
              <label>العلامة التجارية<select value={productForm.brand_id} onChange={(e) => setProductForm({ ...productForm, brand_id: e.target.value })}><option value="">بدون</option>{dirs.brands.map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
              <label>بلد الصنع<select value={productForm.country_id} onChange={(e) => setProductForm({ ...productForm, country_id: e.target.value })}><option value="">بدون</option>{dirs.countries.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
              <label>نوع الصنف<select value={productForm.item_type} onChange={(e) => setProductForm({ ...productForm, item_type: e.target.value })}>{['stock', 'service', 'asset', 'accessory', 'consumable', 'measure'].map((v) => <option key={v} value={v}>{v}</option>)}</select></label>
              <label>حالة الصنف<select value={productForm.status} onChange={(e) => setProductForm({ ...productForm, status: e.target.value })}>{['active', 'suspended', 'discontinued', 'not_for_sale'].map((v) => <option key={v} value={v}>{v}</option>)}</select></label>
              <label>رقم التسجيل / الترخيص<input value={productForm.registration_no} onChange={(e) => setProductForm({ ...productForm, registration_no: e.target.value })}/></label>
              <label>الجهة الرقابية<input value={productForm.regulator} onChange={(e) => setProductForm({ ...productForm, regulator: e.target.value })}/></label>
              <label>رقم المنتج لدى المصنع<input value={productForm.manufacturer_part_no} onChange={(e) => setProductForm({ ...productForm, manufacturer_part_no: e.target.value })}/></label>
              <label>سعر البيع الأساسي<input type="number" min="0" step="0.01" value={productForm.price} onChange={(e) => setProductForm({ ...productForm, price: e.target.value })}/></label>
              <label>الحد الأدنى للسعر<input type="number" min="0" step="0.01" value={productForm.min_sale_price} onChange={(e) => setProductForm({ ...productForm, min_sale_price: e.target.value })}/></label>
              <label>نسبة الضريبة %<input type="number" min="0" step="0.1" value={productForm.tax_rate} onChange={(e) => setProductForm({ ...productForm, tax_rate: e.target.value })}/></label>
              <label>الحد الأدنى للمخزون<input type="number" min="0" value={productForm.min_stock} onChange={(e) => setProductForm({ ...productForm, min_stock: e.target.value })}/></label>
              <label>نقطة إعادة الطلب<input type="number" min="0" value={productForm.reorder_point} onChange={(e) => setProductForm({ ...productForm, reorder_point: e.target.value })}/></label>
              <label>كمية إعادة الطلب<input type="number" min="0" value={productForm.reorder_quantity} onChange={(e) => setProductForm({ ...productForm, reorder_quantity: e.target.value })}/></label>
              <label>شروط التخزين<input value={productForm.storage_instructions} onChange={(e) => setProductForm({ ...productForm, storage_instructions: e.target.value })}/></label>
              <label>ملاحظات داخلية<input value={productForm.internal_notes} onChange={(e) => setProductForm({ ...productForm, internal_notes: e.target.value })}/></label>
            </div>
            <div className="phase1-checks">{[
              ['requires_batch', 'يحتاج تشغيلة'], ['requires_expiry', 'يحتاج تاريخ انتهاء'], ['requires_manufacture_date', 'يحتاج تاريخ إنتاج'],
              ['requires_serial', 'يحتاج رقم تسلسلي'], ['requires_warranty', 'يحتاج ضمان'], ['requires_storage_conditions', 'يحتاج شروط تخزين'],
              ['can_sell', 'قابل للبيع'], ['can_buy', 'قابل للشراء'], ['requires_cold', 'يحتاج تبريد'], ['requires_freezer', 'يحتاج تجميد'],
              ['light_sensitive', 'حساس للضوء'], ['humidity_sensitive', 'حساس للرطوبة'], ['fragile', 'قابل للكسر'], ['flammable', 'قابل للاشتعال'],
            ].map(([key, label]) => <label key={key}><input type="checkbox" checked={!!productForm[key]} onChange={(e) => setProductForm({ ...productForm, [key]: e.target.checked })}/> {label}</label>)}</div>
            <h4>الامتثال الطبي (يُدخل صراحةً)</h4>
            <div className="inventory-form">
              <label>حالة التسجيل<select value={productForm.registration_status} onChange={(e) => setProductForm({ ...productForm, registration_status: e.target.value })}>{['unverified', 'verified', 'expired', 'rejected'].map((v) => <option key={v} value={v}>{v}</option>)}</select></label>
              <label>انتهاء التسجيل<input type="date" value={productForm.registration_expiry} onChange={(e) => setProductForm({ ...productForm, registration_expiry: e.target.value })}/></label>
              <label>تصنيف المادة<select value={productForm.controlled_schedule} onChange={(e) => setProductForm({ ...productForm, controlled_schedule: e.target.value })}>{['none', 'controlled', 'narcotic', 'psychotropic'].map((v) => <option key={v} value={v}>{v}</option>)}</select></label>
              <label>فئة الجهاز<select value={productForm.device_class} onChange={(e) => setProductForm({ ...productForm, device_class: e.target.value })}><option value="">—</option>{['I', 'IIa', 'IIb', 'III', 'IVD'].map((v) => <option key={v} value={v}>{v}</option>)}</select></label>
              <label>معرّف الجهاز UDI-DI<input value={productForm.udi_di} onChange={(e) => setProductForm({ ...productForm, udi_di: e.target.value })}/></label>
              <label>تحذيرات<input value={productForm.warnings} onChange={(e) => setProductForm({ ...productForm, warnings: e.target.value })}/></label>
              <label>سبب الإيقاف<input value={productForm.suspension_reason} onChange={(e) => setProductForm({ ...productForm, suspension_reason: e.target.value })}/></label>
            </div>
            <div className="phase1-checks">{[
              ['rx_required', 'يتطلب وصفة طبية'], ['leaflet_required', 'يتطلب نشرة دوائية معتمدة'],
            ].map(([key, label]) => <label key={key}><input type="checkbox" checked={!!productForm[key]} onChange={(e) => setProductForm({ ...productForm, [key]: e.target.checked })}/> {label}</label>)}</div>
            {detail?.product?.suspended_at && <p className="muted">أُوقف الصنف في {String(detail.product.suspended_at).slice(0, 10)} · {detail.product.suspension_reason}</p>}
            <button className="primary" disabled={busy} onClick={() => void saveProduct()}><Save size={15}/> حفظ بيانات الصنف</button>

            <h4>الوحدات ومعاملات التحويل</h4>
            <div className="table-wrap"><table><thead><tr><th>الوحدة</th><th>الاختصار</th><th>المعامل إلى الأساس</th><th>شراء</th><th>بيع</th></tr></thead><tbody>{detail.units.length ? detail.units.map((u: any) => <tr key={u.id}><td>{u.unit_label}</td><td>{u.unit_code}</td><td>{Number(u.conversion_to_base).toLocaleString('ar')}</td><td>{u.allow_purchase ? 'نعم' : 'لا'}</td><td>{u.allow_sale ? 'نعم' : 'لا'}</td></tr>) : <tr><td colSpan={5}>لا توجد وحدات</td></tr>}</tbody></table></div>
            <div className="inventory-form compact">
              <label>رمز الوحدة<input value={unit.unitCode} onChange={(e) => setUnit({ ...unit, unitCode: e.target.value })} placeholder="مثال: BOX"/></label>
              <label>اسم الوحدة<input value={unit.unitLabel} onChange={(e) => setUnit({ ...unit, unitLabel: e.target.value })} placeholder="علبة 100 قطعة"/></label>
              <label>معامل التحويل<input type="number" min="0.0001" step="0.001" value={unit.conversion} onChange={(e) => setUnit({ ...unit, conversion: e.target.value })}/></label>
              <label>باركود الوحدة<input value={unit.barcode} onChange={(e) => setUnit({ ...unit, barcode: e.target.value })}/></label>
              <label className="check"><input type="checkbox" checked={unit.isBaseUnit} onChange={(e) => setUnit({ ...unit, isBaseUnit: e.target.checked })}/> وحدة أساسية</label>
              <button className="ghost" disabled={busy} onClick={() => void addUnit()}><Plus size={14}/> إضافة وحدة</button>
            </div>

            <h4>متغيرات الصنف ({detail.variants.length})</h4>
            <div className="table-wrap"><table><thead><tr><th>SKU المتغير</th><th>الاسم</th><th>الخصائص</th><th>السعر</th><th>الحالة</th></tr></thead><tbody>{detail.variants.length ? detail.variants.map((v: any) => <tr key={v.id}><td>{v.sku}</td><td>{v.name}</td><td>{(v.attributes || []).map((a: any) => `${a.attribute_code}: ${a.label}`).join(' · ') || '—'}</td><td>{v.sale_price ?? '—'}</td><td>{v.status}</td></tr>) : <tr><td colSpan={5}>لا توجد متغيرات — أضف متغيراً للمقاس أو اللون أو النوع</td></tr>}</tbody></table></div>
            <div className="inventory-form compact">
              <label>SKU المتغير<input value={variant.sku} onChange={(e) => setVariant({ ...variant, sku: e.target.value })} placeholder="GLV-NIT-BLU-M"/></label>
              <label>اسم المتغير<input value={variant.name} onChange={(e) => setVariant({ ...variant, name: e.target.value })}/></label>
              <label>باركود<input value={variant.barcode} onChange={(e) => setVariant({ ...variant, barcode: e.target.value })}/></label>
              <label>سعر البيع<input type="number" min="0" step="0.01" value={variant.salePrice} onChange={(e) => setVariant({ ...variant, salePrice: e.target.value })}/></label>
              <label>تكلفة الشراء<input type="number" min="0" step="0.01" value={variant.purchaseCost} onChange={(e) => setVariant({ ...variant, purchaseCost: e.target.value })}/></label>
              <label>الحد الأدنى<input type="number" min="0" value={variant.minStock} onChange={(e) => setVariant({ ...variant, minStock: e.target.value })}/></label>
            </div>
            <div className="phase1-attributes">{dirs.attributes.map((a: any) => <div key={a.id}><b>{a.name}</b><div>{a.values.map((v: any) => <label key={v.id}><input type="checkbox" checked={variant.attributeValueIds.includes(v.id)} onChange={(e) => setVariant({ ...variant, attributeValueIds: e.target.checked ? [...variant.attributeValueIds, v.id] : variant.attributeValueIds.filter((x: string) => x !== v.id) })}/> {v.label}</label>)}</div></div>)}</div>
            <button className="primary" disabled={busy} onClick={() => void createVariant()}><Plus size={15}/> إنشاء متغير</button>

            <h4>الدفعات والصلاحية</h4>
            <div className="table-wrap"><table><thead><tr><th>رقم الدفعة</th><th>الانتهاء</th><th>الحالة</th><th>الكمية</th></tr></thead><tbody>{detail.batches.length ? detail.batches.map((b: any) => <tr key={b.id}><td>{b.batch_no}</td><td>{b.expiry_date || '—'}</td><td>{b.status}</td><td>{Number(b.quantity).toLocaleString('ar')}</td></tr>) : <tr><td colSpan={4}>لا توجد دفعات</td></tr>}</tbody></table></div>
            <h4>الباركودات والمرفقات</h4>
            <p className="muted">{detail.barcodes.map((b: any) => b.barcode).join(' · ') || 'لا يوجد باركود'}</p>
            <p className="muted">المرفقات: {detail.attachments.length}</p>

            <h4>خصائص المنتج الإضافية ({productAttributes.length})</h4>
            <div className="table-wrap"><table><thead><tr><th>الخاصية</th><th>القيمة</th><th>المصدر</th><th>الوحدة</th><th></th></tr></thead><tbody>
              {productAttributes.length ? productAttributes.map((a: any) => <tr key={a.id}>
                <td>{a.label}{a.labelEn ? ` / ${a.labelEn}` : ''}</td>
                <td>{(a.valueLabel ?? (typeof a.value === 'object' ? JSON.stringify(a.value) : String(a.value ?? ''))) || '—'}</td>
                <td>{a.source === 'enrichment' ? 'قاعدة المعرفة' : 'يدوي'}{a.confidence ? ` · ${Math.round(Number(a.confidence) * 100)}%` : ''}</td>
                <td>{a.unit || '—'}</td>
                <td><button className="ghost" title="تعديل" onClick={() => setAttributeDraft({ id: a.id, code: a.code, label: a.label, labelEn: a.labelEn || '', value: typeof a.value === 'object' ? JSON.stringify(a.value) : String(a.value ?? ''), valueLabel: a.valueLabel || '', unit: a.unit || '', source: a.source })}><Pencil size={13}/></button>
                  <button className="ghost" title="حذف" onClick={() => void deleteProductAttribute(a)}><Trash2 size={13}/></button></td>
              </tr>) : <tr><td colSpan={5}>لا توجد خصائص إضافية — أضف أي خاصية طبية أدناه.</td></tr>}
            </tbody></table></div>
            <div className="inventory-form compact">
              <label>رمز الخاصية<input value={attributeDraft.code || ''} onChange={(e) => setAttributeDraft({ ...attributeDraft, code: e.target.value.toUpperCase() })} placeholder="STERILITY"/></label>
              <label>الاسم<input value={attributeDraft.label || ''} onChange={(e) => setAttributeDraft({ ...attributeDraft, label: e.target.value })} placeholder="التعقيم"/></label>
              <label>الاسم بالإنجليزية<input value={attributeDraft.labelEn || ''} onChange={(e) => setAttributeDraft({ ...attributeDraft, labelEn: e.target.value })}/></label>
              <label>القيمة (نص أو JSON)<input value={attributeDraft.value || ''} onChange={(e) => setAttributeDraft({ ...attributeDraft, value: e.target.value })} placeholder="معقم"/></label>
              <label>القيمة المعروضة<input value={attributeDraft.valueLabel || ''} onChange={(e) => setAttributeDraft({ ...attributeDraft, valueLabel: e.target.value })}/></label>
              <label>الوحدة<input value={attributeDraft.unit || ''} onChange={(e) => setAttributeDraft({ ...attributeDraft, unit: e.target.value })}/></label>
              <button className="primary" disabled={busy} onClick={() => void saveProductAttribute()}><Save size={14}/> {attributeDraft.id ? 'تعديل الخاصية' : 'إضافة خاصية'}</button>
              {attributeDraft.id && <button className="ghost" onClick={() => setAttributeDraft({ code: '', label: '', labelEn: '', value: '', valueLabel: '', unit: '' })}>إلغاء التعديل</button>}
            </div>
          </>}
        </div>
      </div>
    </>}

    {tab === 'إدارة المدخلات' && <>
      <div className="phase1-add-head"><div><h3>إدارة المدخلات</h3><p className="muted">أضف وعدّل واحذف مدخلات الأصناف من مكان واحد؛ قوائم الاختيار في نموذج الصنف تتحدث فوراً من هذه الدلائل.</p></div><button className="ghost" onClick={() => { void loadDirectories(); }}><RefreshCw size={14}/> تحديث</button></div>
      <div className="phase1-dir-manager">
        <div className="phase1-dir-tree">
          <h4>فروع المدخلات</h4>
          <small>اختر فرعاً لعرض مدخلاته وإضافتها أو تعديلها</small>
          {[...new Set(directoryBranches.map((b) => b.group))].map((group) => <div key={group}>
            <div className="phase1-dir-group">{group}</div>
            {directoryBranches.filter((b) => b.group === group).map((b) => <button key={b.kind} className={'phase1-dir-branch' + (dirKind === b.kind ? ' on' : '')} onClick={() => selectDirBranch(b.kind)}>{b.label}<span>{b.rows().length}</span></button>)}
          </div>)}
        </div>
        <div className="phase1-dir-panel">
          <h3>{dirBranch.label}</h3>
          <p>المدخلات المستخدمة في أصناف أو حركات سابقة لا يمكن حذفها؛ يمكن تعديلها فقط.</p>
          {dirBranch.filter && <div className="phase1-dir-form" style={{ marginBottom: 10 }}>
            {dirBranch.filter === 'attribute'
              ? <label>تصفية حسب الخاصية<select value={dirAttrFilter} onChange={(e) => setDirAttrFilter(e.target.value)}><option value="">كل الخصائص</option>{attributeOptions.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
              : <label>تصفية حسب البروفايل<select value={dirProfileFilter} onChange={(e) => { setDirProfileFilter(e.target.value); setDirEdit(null); setDirForm(blankDirForm({ ...dirBranch })); }}><option value="">كل البروفايلات</option>{profileOptions.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>}
          </div>}
          <div className="inventory-form compact">
            <div className="phase1-dir-form">
              {dirBranch.fields.map((f) => f.type === 'checkbox'
                ? <label key={f.key} className="check"><input type="checkbox" checked={!!dirForm[f.key]} onChange={(e) => setDirForm({ ...dirForm, [f.key]: e.target.checked })}/> {f.label}</label>
                : <label key={f.key}>{f.label}{f.type === 'select'
                  ? <select value={dirForm[f.key] ?? ''} onChange={(e) => setDirForm({ ...dirForm, [f.key]: e.target.value })}>{f.options?.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
                  : <input type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'} value={dirForm[f.key] ?? ''} placeholder={f.placeholder} onChange={(e) => setDirForm({ ...dirForm, [f.key]: e.target.value })}/>}</label>)}
              <div className="phase1-dir-actions">
                <button className={dirEdit ? 'primary' : 'ghost'} disabled={busy} onClick={() => void saveDirEntry()}><Save size={14}/> {dirEdit ? 'حفظ التعديل' : 'إضافة'}</button>
                {dirEdit && <button className="ghost" onClick={() => { setDirEdit(null); setDirForm(blankDirForm(dirBranch)); }}>إلغاء</button>}
              </div>
            </div>
          </div>
          {dirError && <p className="phase1-dir-form-error">{dirError}</p>}
          <div className="table-wrap"><table className="phase1-dir-table"><thead><tr>{dirBranch.columns.map((c) => <th key={c}>{dirBranch.fields.find((f) => f.key === c)?.label || c}</th>)}<th>إجراءات</th></tr></thead><tbody>
            {dirBranch.rows().map((row: any) => <tr key={row.id}>
              {dirBranch.columns.map((c) => <td key={c}>{dirRowText(row, dirBranch.fields.find((f) => f.key === c) || { key: c })}</td>)}
              <td><div className="phase1-dir-actions"><button className="ghost" onClick={() => editDirEntry(row)}>تعديل</button><button className="ghost" disabled={busy} onClick={() => void deleteDirEntry(row)}>حذف</button></div></td>
            </tr>)}
          </tbody></table></div>
        </div>
      </div>
    </>}

    {tab === 'المواقع والأرقام التسلسلية' && <>
      <h4><MapPin size={15}/> مواقع التخزين</h4>
      <div className="inventory-form compact">
        <label>المستودع<select value={warehouses[0]?.id || ''} readOnly>{warehouses.map((w: any) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></label>
        <label>الرمز<input value={location.code} onChange={(e) => setLocation({ ...location, code: e.target.value })} placeholder="A-01"/></label>
        <label>الاسم<input value={location.name} onChange={(e) => setLocation({ ...location, name: e.target.value })} placeholder="الرف A-01"/></label>
        <label>الممر<input value={location.aisle} onChange={(e) => setLocation({ ...location, aisle: e.target.value })}/></label>
        <label>الرف<input value={location.rack} onChange={(e) => setLocation({ ...location, rack: e.target.value })}/></label>
        <button className="ghost" disabled={busy} onClick={() => void createLocation()}><Plus size={14}/> إضافة موقع</button>
      </div>
      <div className="table-wrap"><table><thead><tr><th>الرمز</th><th>الموقع</th><th>الممر</th><th>الرف</th></tr></thead><tbody>{locations.map((l: any) => <tr key={l.id}><td>{l.code}</td><td>{l.name}</td><td>{l.aisle || '—'}</td><td>{l.rack || '—'}</td></tr>)}</tbody></table></div>
      <h4>الأرقام التسلسلية للأجهزة</h4>
      <div className="inventory-form compact">
        <label>الصنف<select value={serial.productId} onChange={(e) => setSerial({ ...serial, productId: e.target.value })}><option value="">اختر صنفاً</option>{catalog.map((p) => <option key={p.product_id} value={p.product_id}>{p.product_name} — {p.product_sku}</option>)}</select></label>
        <label>الرقم التسلسلي<input value={serial.serialNumber} onChange={(e) => setSerial({ ...serial, serialNumber: e.target.value })}/></label>
        <label>الموديل<input value={serial.model} onChange={(e) => setSerial({ ...serial, model: e.target.value })}/></label>
        <label>تاريخ الشراء/الضمان<input type="date" value={serial.warrantyStart} onChange={(e) => setSerial({ ...serial, warrantyStart: e.target.value })}/></label>
        <label>نهاية الضمان<input type="date" value={serial.warrantyEnd} onChange={(e) => setSerial({ ...serial, warrantyEnd: e.target.value })}/></label>
        <button className="primary" disabled={busy} onClick={() => void createSerial()}><Plus size={14}/> تسجيل الجهاز</button>
      </div>
      <div className="table-wrap"><table><thead><tr><th>الرقم التسلسلي</th><th>الصنف</th><th>الموديل</th><th>الحالة</th><th>الضمان</th></tr></thead><tbody>{serials.length ? serials.map((s: any) => <tr key={s.id}><td>{s.serial_number}</td><td>{s.product_name}</td><td>{s.model || '—'}</td><td>{s.status}</td><td>{s.warranty_end || '—'}</td></tr>) : <tr><td colSpan={5}>لا توجد أجهزة مسجلة بعد</td></tr>}</tbody></table></div>
    </>}

    {tab === 'الاستيراد والتصدير' && <>
      <div className="workspace-tools"><button className="ghost" onClick={() => void download('/api/db/import/template', 'mednova-products-template.csv')}><Download size={14}/> قالب Excel/CSV</button><button className="ghost" onClick={() => void download('/api/db/export/products', 'mednova-products.csv')}><Download size={14}/> تصدير الأصناف</button></div>
      <p className="muted">ارفع ملف CSV بالأعمدة الموجودة في القالب، ثم افحصه قبل الاعتماد. يتحقق النظام من SKU المكرر والأسعار والكميات ويُنتج تقريراً بالموصول والمرفوض.</p>
      <textarea className="phase1-csv" placeholder="الصق محتوى ملف CSV هنا أو افتحه من الجهاز..." value={csvText} onChange={(e) => setCsvText(e.target.value)}/>
      <div className="workspace-tools"><input type="file" accept=".csv,text/csv" onChange={(e) => { const f = e.target.files?.[0]; if (f) void f.text().then(setCsvText); }}/><button className="ghost" disabled={busy} onClick={() => void runPreview()}><FileSpreadsheet size={14}/> فحص الملف</button><button className="primary" disabled={busy || !preview || preview.rejected === preview.accepted + preview.rejected} onClick={() => void confirmImport()}>اعتماد الاستيراد</button></div>
      {preview && <div className="phase1-report"><b>النتيجة: {preview.accepted} مقبول · {preview.rejected} مرفوض {preview.dryRun ? '· معاينة فقط' : '· تم الحفظ'}</b>{preview.rejectedRows?.map((r: any) => <p key={r.row} className="status s4">صف {r.row} ({r.sku || 'بدون SKU'}): {r.errors.join('، ')}</p>)}</div>}
    </>}

    {tab === 'التقارير والتنبيهات' && alerts && <>
      <div className="workspace-grid">
        {[['منخفض المخزون', alerts.lowStock.length], ['قرب الانتهاء', alerts.expiring.length], ['منتهي', alerts.expired.length], ['في الحجر', alerts.quarantined.length], ['بدون باركود', alerts.missingBarcode.length], ['بدون بلد منشأ', alerts.missingOrigin.length], ['ضمان قارب على الانتهاء', alerts.warranty.length]].map(([label, value]: any) => <div className="workspace-card" key={label}><span className="badge">{label}</span><strong>{value}</strong></div>)}
      </div>
      <div className="phase1-dir-grid">
        <div><h4>الأصناف منخفضة المخزون</h4><div className="table-wrap"><table><thead><tr><th>SKU</th><th>الصنف</th><th>المتاح</th></tr></thead><tbody>{alerts.lowStock.slice(0, 30).map((r: any) => <tr key={r.id}><td>{r.sku}</td><td>{r.name}</td><td>{Number(r.available).toLocaleString('ar')}</td></tr>)}</tbody></table></div></div>
        <div><h4>دفعات قريبة من الانتهاء</h4><div className="table-wrap"><table><thead><tr><th>الصنف</th><th>الدفعة</th><th>الانتهاء</th><th>الأيام</th></tr></thead><tbody>{alerts.expiring.slice(0, 30).map((r: any) => <tr key={r.batch_no}><td>{r.name}</td><td>{r.batch_no}</td><td>{r.expiry_date}</td><td>{r.days}</td></tr>)}</tbody></table></div></div>
        <div><h4>دفعات منتهية أو محجوزة</h4><div className="table-wrap"><table><thead><tr><th>الصنف</th><th>الدفعة</th><th>الحالة</th></tr></thead><tbody>{[...alerts.expired, ...alerts.quarantined].slice(0, 30).map((r: any, i: number) => <tr key={i}><td>{r.name}</td><td>{r.batch_no}</td><td>{r.expiry_date || r.status}</td></tr>)}</tbody></table></div></div>
        <div><h4>سجل حركات المخزون</h4><div className="table-wrap"><table><thead><tr><th>النوع</th><th>الصنف</th><th>الكمية</th><th>التاريخ</th></tr></thead><tbody>{transactions.slice(0, 30).map((t: any) => <tr key={t.id}><td>{t.movement_type}</td><td>{t.product_name}</td><td>{Number(t.quantity).toLocaleString('ar')}</td><td>{new Date(t.created_at).toLocaleDateString('ar')}</td></tr>)}</tbody></table></div></div>
      </div>
    </>}
    {tab === 'الإسناد والمراجعة' && <>
      <div className="workspace-grid">
        <div className="workspace-card">
          <h4>استخراج كيانات من الاسم (Entity extraction)</h4>
          <textarea className="phase1-csv" style={{ minHeight: 60 }} placeholder="اسم الصنف..." value={knowledgeText} onChange={(e) => setKnowledgeText(e.target.value)} />
          <div className="workspace-tools">
            <button className="ghost" disabled={busy || !knowledgeText.trim()} onClick={async () => { setBusy(true); try { const d: any = await apiRequest('/api/db/extract-entities', { method: 'POST', body: { name: knowledgeText } }); setKnowledgeResult(d); } catch (e: any) { notify('تعذر الاستخراج: ' + e.message); } finally { setBusy(false); } }}>استخراج</button>
            <button className="ghost" disabled={busy || !knowledgeText.trim()} onClick={async () => { setBusy(true); try { const d: any = await apiRequest('/api/db/terms/normalize', { method: 'POST', body: { text: knowledgeText } }); setKnowledgeResult(d); } catch (e: any) { notify('تعذر التطبيع: ' + e.message); } finally { setBusy(false); } }}>تطبيع المصطلح</button>
            <button className="ghost" disabled={busy || !knowledgeText.trim()} onClick={async () => { setBusy(true); try { const d: any = await apiRequest('/api/db/products/suggest-enhanced', { method: 'POST', body: { name: knowledgeText } }); setKnowledgeResult(d); } catch (e: any) { notify('تعذر الاقتراح: ' + e.message); } finally { setBusy(false); } }}>اقتراح (قاموس)</button>
          </div>
          {knowledgeResult && <pre className="phase1-report" style={{ whiteSpace: 'pre-wrap', maxHeight: 260, overflow: 'auto' }}>{JSON.stringify(knowledgeResult, null, 2)}</pre>}
        </div>
        <div className="workspace-card">
          <h4>استيراد نص (CSV/TSV) — XLSX/PDF/OCR</h4>
          <p className="muted">الصق نصاً مستخرجاً من XLSX/PDF/OCR. التحليل (CSV أو TSV) يُنتج صفاً لكل سطر.</p>
          <textarea className="phase1-csv" style={{ minHeight: 80 }} placeholder="SKU,الاسم,..." value={csvText} onChange={(e) => setCsvText(e.target.value)} />
          <div className="workspace-tools">
            <select value={csvText.includes('\\t') ? 'tsv' : 'csv'} onChange={() => {}}><option value="csv">CSV</option><option value="tsv">TSV</option></select>
            <button className="ghost" disabled={busy || !csvText.trim()} onClick={async () => { setBusy(true); try { const d: any = await apiRequest('/api/db/import/text', { method: 'POST', body: { text: csvText, format: csvText.includes('\\t') ? 'tsv' : 'csv' } }); setPreview(d); notify(`تم تحليل ${d.rowCount} سطر`); } catch (e: any) { notify('تعذر التحليل: ' + e.message); } finally { setBusy(false); } }}>تحليل</button>
          </div>
          {preview?.rows && <div className="table-wrap"><table><thead><tr>{preview.rows[0]?.map((c: string, i: number) => <th key={i}>{c}</th>)}</tr></thead><tbody>{preview.rows.slice(1, 11).map((r: any, i: number) => <tr key={i}>{r.map((c: string, j: number) => <td key={j}>{c}</td>)}</tr>)}</tbody></table></div>}
        </div>
      </div>

      <div className="workspace-card">
        <h4>تأكيد جماعي (Bulk review)</h4>
        <p className="muted">أدخل كل سطر: <code>productId:fieldCode</code>. سيُؤكَّد (confirmed) كل قيمة.</p>
        <textarea className="phase1-csv" style={{ minHeight: 80 }} placeholder="uuid:PACK\nuuid:COLOR" value={bulkVerifyText} onChange={(e) => setBulkVerifyText(e.target.value)} />
        <div className="workspace-tools">
          <button className="primary" disabled={busy || !bulkVerifyText.trim()} onClick={async () => {
            setBusy(true);
            try {
              const items = bulkVerifyText.split('\\n').map((l) => l.trim()).filter(Boolean).map((l) => { const [productId, fieldCode] = l.split(':'); return { productId, fieldCode }; }).filter((x) => x.productId && x.fieldCode);
              const d: any = await apiRequest('/api/db/profile-values/bulk-verify', { method: 'POST', body: { items, toStatus: 'confirmed', reason: 'bulk review from catalog workspace' } });
              setBulkVerifyResult(d); notify(`تم تأكيد ${d.updated} من ${d.total}`);
            } catch (e: any) { notify('تعذر التأكيد: ' + e.message); }
            finally { setBusy(false); }
          }}>تأكيد جماعي</button>
        </div>
        {bulkVerifyResult && <p className="muted">تم تحديث {bulkVerifyResult.updated} من {bulkVerifyResult.total}</p>}
      </div>

      <div className="workspace-grid">
        <div className="workspace-card">
          <h4>استدعاءات (Recalls) — {recalls.length}</h4>
          <div className="table-wrap"><table><thead><tr><th>الصنف</th><th>العنوان</th><th>الخطورة</th><th>الحالة</th></tr></thead><tbody>{recalls.length ? recalls.map((r: any) => <tr key={r.id}><td>{r.product_name}</td><td>{r.title}</td><td>{r.severity}</td><td>{r.status}</td></tr>) : <tr><td colSpan={4}>لا توجد استدعاءات</td></tr>}</tbody></table></div>
        </div>
        <div className="workspace-card">
          <h4>شكاوى (Complaints) — {complaints.length}</h4>
          <div className="table-wrap"><table><thead><tr><th>الصنف</th><th>القناة</th><th>الخطورة</th><th>الحالة</th></tr></thead><tbody>{complaints.length ? complaints.map((c: any) => <tr key={c.id}><td>{c.product_name}</td><td>{c.channel}</td><td>{c.severity}</td><td>{c.status}</td></tr>) : <tr><td colSpan={4}>لا توجد شكاوى</td></tr>}</tbody></table></div>
        </div>
        <div className="workspace-card">
          <h4>إشارات السوق (Market signals) — {marketSignals.length}</h4>
          <div className="table-wrap"><table><thead><tr><th>الصنف</th><th>النوع</th><th>المصدر</th><th>القيمة</th></tr></thead><tbody>{marketSignals.length ? marketSignals.map((m: any) => <tr key={m.id}><td>{m.product_name || '—'}</td><td>{m.signal_type}</td><td>{m.source}</td><td>{m.value || '—'}</td></tr>) : <tr><td colSpan={4}>لا توجد إشارات</td></tr>}</tbody></table></div>
        </div>
      </div>
      <p className="muted">عرض مصدر للزائر: <code>GET /api/store/products/:id/sources</code> (يعرض فقط القيم confirmed/reviewed مع دليلها).</p>
    </>}

    {busy && <p className="muted"><AlertTriangle size={13}/> جارٍ التنفيذ…</p>}
  </section>;
}

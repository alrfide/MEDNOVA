import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity, AlertCircle, ArrowUpDown, Boxes, CheckCircle2, ChevronLeft, ChevronRight,
  Copy, Download, FileSpreadsheet, Grid2X2, HeartPulse, Image as ImageIcon, Layers,
  List, Package, Pencil, Pill, Plus, RefreshCw, Save, ScanLine, Search, ShieldCheck,
  Sparkles, Tag, Trash2, UploadCloud, Warehouse, X,
} from 'lucide-react';
import { apiRequest, apiDownload, getApiBase } from '../api/client.mjs';
import './catalog.css';

type Notify = (message: string) => void;
type Row = Record<string, any>;

type SubUnit = { code: string; label: string; conversion: number; sale: boolean; purchase: boolean; barcode: string };
type Product = {
  id: string; sku: string; name: string; nameEn: string; category: string; categoryId: string;
  brand: string; country: string; manufacturer: string; kind: string; status: string;
  price: number; cost: number; minPrice: number; tax: number; currency: string;
  stock: number; minStock: number; reorder: number; unit: string; barcode: string;
  colors: string[]; sizes: string[]; shapes: string[]; materials: string[]; units: SubUnit[];
  image: string; gallery: string[]; tone: string;
  description: string; requiresBatch: boolean; requiresExpiry: boolean;
  requiresSerial: boolean; requiresWarranty: boolean;
  registrationStatus: string; registrationNo: string; regulator: string; registrationExpiry: string;
  rxRequired: boolean; controlledSchedule: string; deviceClass: string; udiDi: string;
  leafletRequired: boolean; warnings: string;
};

const KINDS: [string, string][] = [
  ['medicine', 'دواء'], ['consumable', 'مستهلك طبي'], ['device', 'جهاز طبي'],
  ['asset', 'أصل ثابت'], ['accessory', 'ملحق'], ['measure', 'أداة قياس'], ['service', 'خدمة'],
];
const STATUSES: [string, string][] = [
  ['active', 'نشط'], ['suspended', 'موقوف'], ['discontinued', 'متوقف'], ['not_for_sale', 'غير للبيع'],
];
const REG_STATUS: [string, string][] = [
  ['unverified', 'غير موثق'], ['verified', 'موثق'], ['expired', 'منتهٍ'], ['rejected', 'مرفوض'],
];
const SCHEDULES: [string, string][] = [
  ['none', 'لا يخضع لتقييد'], ['controlled', 'مقيد'], ['narcotic', 'مخدر'], ['psychotropic', 'مؤثر عقلي'],
];
const TONES: [string, string, string][] = [
  ['#e6f4f6', '#c3e3e5', '#3f9c96'], ['#eaf1fb', '#cbdff5', '#3f7cb5'],
  ['#fff1e6', '#f6d9bf', '#c07a3e'], ['#f0ecfb', '#d9d0f5', '#6b57ae'],
  ['#eaf7ef', '#ccebd7', '#3f9466'], ['#fdeef2', '#f5d3de', '#b65a78'],
];
const ICONS: Record<string, any> = {
  medicine: Pill, consumable: HeartPulse, device: Activity, asset: Boxes,
  accessory: Layers, measure: ScanLine, service: ShieldCheck,
};

const LS_PRODUCTS = 'mednova_catalog_products';
const LS_DIRS = 'mednova_catalog_directories';

const DEMO_DIRS: Record<string, Row[]> = {
  categories: [
    { id: 'c1', code: 'PPE', name: 'مستلزمات الوقاية' }, { id: 'c2', code: 'DIA', name: 'أجهزة تشخيص' },
    { id: 'c3', code: 'DRS', name: 'ضمادات وتضميد' }, { id: 'c4', code: 'INJ', name: 'حقن ومحاليل' },
    { id: 'c5', code: 'LAB', name: 'مستلزمات مختبر' }, { id: 'c6', code: 'DIS', name: 'تعقيم وحماية' },
    { id: 'c7', code: 'MED', name: 'أدوية' }, { id: 'c8', code: 'RSP', name: 'أجهزة تنفس' },
  ],
  units: [
    { id: 'u1', code: 'PIECE', name: 'قطعة' }, { id: 'u2', code: 'BOX', name: 'علبة' },
    { id: 'u3', code: 'PACK', name: 'عبوة' }, { id: 'u4', code: 'CARTON', name: 'كرتون' },
    { id: 'u5', code: 'BOTTLE', name: 'زجاجة' },
  ],
  brands: [
    { id: 'b1', code: 'MEDX', name: 'MediX' }, { id: 'b2', code: 'NORA', name: 'NoraCare' },
    { id: 'b3', code: 'SANO', name: 'SanoMed' }, { id: 'b4', code: 'GLOB', name: 'GlobalMed' },
  ],
  countries: [
    { id: 'co1', code: 'YE', name: 'اليمن' }, { id: 'co2', code: 'SA', name: 'السعودية' },
    { id: 'co3', code: 'AE', name: 'الإمارات' }, { id: 'co4', code: 'DE', name: 'ألمانيا' },
    { id: 'co5', code: 'CN', name: 'الصين' },
  ],
  manufacturers: [
    { id: 'm1', code: 'MFR1', name: 'شركة الشفاء الطبية' }, { id: 'm2', code: 'MFR2', name: 'MedLine Industries' },
    { id: 'm3', code: 'MFR3', name: 'Shenzhen Care Co.' },
  ],
  attributes: [
    { id: 'a1', code: 'COLOR', name: 'اللون' }, { id: 'a2', code: 'SIZE', name: 'المقاس' },
    { id: 'a3', code: 'MATERIAL', name: 'مادة الصنع' }, { id: 'a4', code: 'SHAPE', name: 'الشكل' },
  ],
  attributeValues: [
    { id: 'av1', attribute_id: 'a1', attributeId: 'a1', value: 'أزرق', label: 'أزرق' },
    { id: 'av2', attribute_id: 'a1', attributeId: 'a1', value: 'أبيض', label: 'أبيض' },
    { id: 'av3', attribute_id: 'a1', attributeId: 'a1', value: 'أخضر', label: 'أخضر' },
    { id: 'av4', attribute_id: 'a1', attributeId: 'a1', value: 'رمادي', label: 'رمادي' },
    { id: 'av5', attribute_id: 'a2', attributeId: 'a2', value: 'S', label: 'صغير' },
    { id: 'av6', attribute_id: 'a2', attributeId: 'a2', value: 'M', label: 'متوسط' },
    { id: 'av7', attribute_id: 'a2', attributeId: 'a2', value: 'L', label: 'كبير' },
    { id: 'av8', attribute_id: 'a2', attributeId: 'a2', value: 'XL', label: 'كبير جداً' },
    { id: 'av9', attribute_id: 'a3', attributeId: 'a3', value: 'نيتريل', label: 'نيتريل' },
    { id: 'av10', attribute_id: 'a3', attributeId: 'a3', value: 'لاتكس', label: 'لاتكس' },
    { id: 'av11', attribute_id: 'a3', attributeId: 'a3', value: 'قطن', label: 'قطن' },
    { id: 'av12', attribute_id: 'a3', attributeId: 'a3', value: 'بلاستيك طبي', label: 'بلاستيك طبي' },
    { id: 'av13', attribute_id: 'a3', attributeId: 'a3', value: 'ستانلس ستيل', label: 'ستانلس ستيل' },
    { id: 'av14', attribute_id: 'a3', attributeId: 'a3', value: 'زجاج', label: 'زجاج' },
    { id: 'av15', attribute_id: 'a4', attributeId: 'a4', value: 'مستطيل', label: 'مستطيل' },
    { id: 'av16', attribute_id: 'a4', attributeId: 'a4', value: 'دائري', label: 'دائري' },
    { id: 'av17', attribute_id: 'a4', attributeId: 'a4', value: 'أسطواني', label: 'أسطواني' },
    { id: 'av18', attribute_id: 'a4', attributeId: 'a4', value: 'مربع', label: 'مربع' },
  ],
  warehouses: [{ id: 'w1', code: 'MAIN', name: 'المستودع الرئيسي' }, { id: 'w2', code: 'SANA', name: 'مستودع صنعاء' }],
  locations: [{ id: 'l1', warehouseId: 'w1', code: 'A-01', name: 'الرف A-01' }],
};

const DIR_BRANCHES: { key: string; label: string; group: string; columns: string[]; fields: { key: string; label: string; type?: string; options?: [string, string][] }[] }[] = [
  { key: 'categories', label: 'المجموعات', group: 'التصنيف', columns: ['code', 'name'], fields: [
    { key: 'code', label: 'الكود *' }, { key: 'name', label: 'الاسم *' },
  ] },
  { key: 'units', label: 'وحدات القياس', group: 'التصنيف', columns: ['code', 'name'], fields: [
    { key: 'code', label: 'الرمز *' }, { key: 'name', label: 'الاسم *' },
  ] },
  { key: 'brands', label: 'العلامات التجارية', group: 'الشركاء والمنشأ', columns: ['code', 'name'], fields: [
    { key: 'code', label: 'الكود *' }, { key: 'name', label: 'الاسم *' },
  ] },
  { key: 'countries', label: 'الدول', group: 'الشركاء والمنشأ', columns: ['code', 'name'], fields: [
    { key: 'code', label: 'الكود *' }, { key: 'name', label: 'الاسم *' },
  ] },
  { key: 'manufacturers', label: 'المصنعون', group: 'الشركاء والمنشأ', columns: ['code', 'name'], fields: [
    { key: 'code', label: 'الكود *' }, { key: 'name', label: 'الاسم *' },
  ] },
  { key: 'attributes', label: 'الخصائص', group: 'الخصائص', columns: ['code', 'name'], fields: [
    { key: 'code', label: 'الكود *' }, { key: 'name', label: 'الاسم *' },
  ] },
  { key: 'attributeValues', label: 'قيم الخصائص', group: 'الخصائص', columns: ['value', 'label'], fields: [
    { key: 'value', label: 'القيمة *' }, { key: 'label', label: 'العرض *' },
  ] },
  { key: 'warehouses', label: 'المستودعات', group: 'المواقع', columns: ['code', 'name'], fields: [
    { key: 'code', label: 'الكود *' }, { key: 'name', label: 'الاسم *' },
  ] },
  { key: 'locations', label: 'مواقع التخزين', group: 'المواقع', columns: ['code', 'name'], fields: [
    { key: 'code', label: 'الرمز *' }, { key: 'name', label: 'الاسم *' },
  ] },
];

const demo = (
  id: string, sku: string, name: string, nameEn: string, category: string, kind: string,
  price: number, stock: number, tone: string, barcode: string, extra: Partial<Product> = {},
): Product => ({
  id, sku, name, nameEn, category, categoryId: '', brand: '', country: '', manufacturer: '',
  kind, status: stock <= 0 ? 'discontinued' : 'active', price, cost: 0, minPrice: 0, tax: 0, currency: 'YER',
  stock, minStock: 20, reorder: 40, unit: 'قطعة', barcode,
  colors: [], sizes: [], shapes: [], materials: [], units: [],
  image: '', gallery: [], tone,
  description: '', requiresBatch: kind !== 'device', requiresExpiry: kind === 'medicine',
  requiresSerial: kind === 'device', requiresWarranty: kind === 'device',
  registrationStatus: 'unverified', registrationNo: '', regulator: '', registrationExpiry: '',
  rxRequired: false, controlledSchedule: 'none', deviceClass: '', udiDi: '',
  leafletRequired: false, warnings: '', ...extra,
});

const DEMO_PRODUCTS: Product[] = [
  demo('d1', 'NIT-GL-001', 'قفازات فحص نيتريل — عبوة 100', 'Nitrile Examination Gloves', 'مستلزمات الوقاية', 'consumable', 8.5, 240, '0', '6951234560012', {
    colors: ['أزرق'], sizes: ['متوسط', 'كبير'], materials: ['نيتريل'], units: [{ code: 'BOX', label: 'علبة 100 قطعة', conversion: 100, sale: true, purchase: true, barcode: '' }],
  }),
  demo('d2', 'MSK-3P-010', 'كمامة جراحية ثلاثية الطبقات', 'Surgical Face Mask 3-Ply', 'مستلزمات الوقاية', 'consumable', 1.2, 1500, '1', '6951234560109', {
    colors: ['أزرق', 'أبيض'], materials: ['قطن'], sizes: ['متوسط'], units: [{ code: 'BOX', label: 'علبة 50 قطعة', conversion: 50, sale: true, purchase: true, barcode: '' }],
  }),
  demo('d3', 'SYR-005-100', 'سرنجة 5 مل مع إبرة', 'Disposable Syringe 5ml', 'حقن ومحاليل', 'consumable', 1.6, 640, '2', '6951234560208', {
    shapes: ['أسطواني'], materials: ['بلاستيك طبي'], units: [{ code: 'BOX', label: 'علبة 100 سرنجة', conversion: 100, sale: true, purchase: true, barcode: '' }],
  }),
  demo('d4', 'BP-MON-220', 'جهاز قياس ضغط الدم الرقمي', 'Digital Blood Pressure Monitor', 'أجهزة تشخيص', 'device', 185, 34, '3', '6951234560307', {
    colors: ['رمادي'], shapes: ['مستطيل'], materials: ['بلاستيك طبي'],
  }),
  demo('d5', 'GAUZE-101', 'شاش طبي معقم 10×10 سم', 'Sterile Gauze Swab', 'ضمادات وتضميد', 'consumable', 3.2, 95, '4', '6951234560406', {
    shapes: ['مربع'], materials: ['قطن'], units: [{ code: 'PACK', label: 'عبوة 20 قطعة', conversion: 20, sale: true, purchase: false, barcode: '' }],
  }),
  demo('d6', 'STET-CL-01', 'سماعة طبية كلاسيكية مزدوجة', 'Dual Head Stethoscope', 'أجهزة تشخيص', 'device', 96, 12, '5', '6951234560505', {
    colors: ['رمادي', 'أزرق'], materials: ['ستانلس ستيل'],
  }),
  demo('d7', 'THRM-D-05', 'ميزان حرارة رقمي طبي', 'Digital Thermometer', 'أجهزة تشخيص', 'device', 22, 78, '0', '6951234560604'),
  demo('d8', 'SAL-500-M', 'محلول ملحي 0.9% — 500 مل', 'Normal Saline 0.9% 500ml', 'أدوية', 'medicine', 4.8, 320, '1', '6951234560703'),
  demo('d9', 'TUBE-VAC-02', 'أنبوب سحب عينات مفرغ', 'Vacuum Sample Tube', 'مستلزمات مختبر', 'consumable', 6.4, 120, '4', '6951234560802'),
  demo('d10', 'BAND-ADH-03', 'ضمادة لاصقة طبية 20 عبوة', 'Adhesive Bandage', 'ضمادات وتضميد', 'consumable', 2.5, 0, '2', '6951234560901'),
  demo('d11', 'OXY-CON-15', 'جهاز تركيز الأكسجين المنزلي', 'Oxygen Concentrator', 'أجهزة تنفس', 'device', 1250, 3, '3', '6951234561007'),
  demo('d12', 'ALC-70-100', 'كحول طبي 70% — 100 مل', 'Medical Alcohol 70%', 'تعقيم وحماية', 'consumable', 5.5, 8, '5', '6951234561106'),
];

const blankProduct = (): Product => ({
  id: '', sku: '', name: '', nameEn: '', category: '', categoryId: '', brand: '', country: '',
  manufacturer: '', kind: 'consumable', status: 'active', price: 0, cost: 0, minPrice: 0,
  tax: 0, currency: 'YER', stock: 0, minStock: 20, reorder: 40, unit: 'قطعة', barcode: '',
  colors: [], sizes: [], shapes: [], materials: [], units: [],
  image: '', gallery: [], tone: '0', description: '', requiresBatch: true, requiresExpiry: false,
  requiresSerial: false, requiresWarranty: false, registrationStatus: 'unverified',
  registrationNo: '', regulator: '', registrationExpiry: '', rxRequired: false,
  controlledSchedule: 'none', deviceClass: '', udiDi: '', leafletRequired: false, warnings: '',
});

function normalize(r: Row, i: number): Product {
  const base = blankProduct();
  return {
    ...base,
    id: String(r.product_id ?? r.id ?? `row-${i}`),
    sku: String(r.product_sku ?? r.sku ?? ''),
    name: String(r.product_name ?? r.name ?? 'بدون اسم'),
    nameEn: String(r.name_en ?? ''),
    category: String(r.category ?? ''),
    kind: String(r.product_type ?? 'consumable'),
    status: String(r.status ?? 'active'),
    price: Number(r.price ?? 0),
    stock: Number(r.available ?? r.stock ?? 0),
    barcode: String(r.barcode ?? ''),
    image: String(r.main_image ?? r.image ?? ''),
    brand: String(r.brand ?? ''),
    country: String(r.origin_country ?? ''),
    manufacturer: String(r.manufacturer ?? ''),
    material: String(r.material ?? '').split(',').map((x) => x.trim()).filter(Boolean),
    colors: String(r.color ?? '').split(',').map((x) => x.trim()).filter(Boolean),
    sizes: String(r.size_label ?? '').split(',').map((x) => x.trim()).filter(Boolean),
    unit: String(r.unit ?? r.unit_label ?? 'قطعة'),
  };
}

function readLocal<T>(key: string): T | null {
  try { const value = JSON.parse(localStorage.getItem(key) || 'null'); return value ?? null; } catch { return null; }
}
function writeLocal(key: string, value: any) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage quota */ }
}

function parseCSV(text: string): Row[] {
  const clean = String(text || '').replace(/^\ufeff/, '');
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

const STEPS: { key: string; label: string; icon: any }[] = [
  { key: 'base', label: 'المعلومات الأساسية', icon: Package },
  { key: 'specs', label: 'المواصفات والوحدات', icon: Layers },
  { key: 'media', label: 'الصور', icon: ImageIcon },
  { key: 'price', label: 'الأسعار', icon: Tag },
  { key: 'inventory', label: 'المخزون والتتبع', icon: Boxes },
  { key: 'compliance', label: 'الامتثال الطبي', icon: ShieldCheck },
];

export default function CatalogWorkspace({ notify }: { notify: Notify }) {
  const [tab, setTab] = useState<'products' | 'editor' | 'directories' | 'import' | 'reports' | 'knowledge' | 'sections'>('products');
  const [section, setSection] = useState<string | null>(null);
  const [knowledgeText, setKnowledgeText] = useState('');
  const [knowledgeResult, setKnowledgeResult] = useState<any>(null);
  const [importText, setImportText] = useState('');
  const [bulkVerifyText, setBulkVerifyText] = useState('');
  const [bulkVerifyResult, setBulkVerifyResult] = useState<any>(null);
  const [recalls, setRecalls] = useState<any[]>([]);
  const [complaints, setComplaints] = useState<any[]>([]);
  const [marketSignals, setMarketSignals] = useState<any[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [dirs, setDirs] = useState<Record<string, Row[]>>(DEMO_DIRS);
  const [loading, setLoading] = useState(true);
  const [offline, setOffline] = useState(false);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [kind, setKind] = useState('');
  const [status, setStatus] = useState('');
  const [stockFilter, setStockFilter] = useState('');
  const [sort, setSort] = useState('name');
  const [view, setView] = useState<'grid' | 'table'>('grid');
  const [pageNo, setPageNo] = useState(1);
  const [perPage, setPerPage] = useState(12);
  const [selected, setSelected] = useState<string[]>([]);
  const [form, setForm] = useState<Product>(blankProduct());
  const [editing, setEditing] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [dirKind, setDirKind] = useState('categories');
  const [dirForm, setDirForm] = useState<Row>({ code: '', name: '' });
  const [dirEdit, setDirEdit] = useState<string | null>(null);
  const [customSpec, setCustomSpec] = useState<Record<string, string>>({});
  const [csv, setCsv] = useState('');
  const [preview, setPreview] = useState<any>(null);
  const [alerts, setAlerts] = useState<any>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const load = async () => {
    setLoading(true);
    const [catalogResult, dirResult] = await Promise.allSettled([
      apiRequest('/api/db/reports/catalog?limit=1000'),
      apiRequest('/api/db/directories'),
    ]);
    if (catalogResult.status === 'fulfilled' && Array.isArray(catalogResult.value?.items)) {
      const seen = new Set<string>();
      const items = catalogResult.value.items.filter((row: Row) => {
        const id = String(row.product_id ?? row.id ?? '');
        if (seen.has(id)) return false;
        seen.add(id);
        return true;
      });
      setProducts(items.map(normalize));
      setOffline(false);
    } else {
      const stored = readLocal<Product[]>(LS_PRODUCTS) || DEMO_PRODUCTS;
      setProducts(stored.map((p) => ({ ...blankProduct(), ...p })));
      setOffline(true);
    }
    if (dirResult.status === 'fulfilled' && dirResult.value && typeof dirResult.value === 'object') {
      setDirs({ ...DEMO_DIRS, ...dirResult.value });
    } else {
      setDirs(readLocal<Record<string, Row[]>>(LS_DIRS) || DEMO_DIRS);
    }
    setLoading(false);
  };
  useEffect(() => { void load(); }, []);
  useEffect(() => {
    if (tab === 'knowledge') {
      void apiRequest('/api/db/recalls').then((d: any) => setRecalls(d.recalls || [])).catch(() => setRecalls([]));
      void apiRequest('/api/db/complaints').then((d: any) => setComplaints(d.complaints || [])).catch(() => setComplaints([]));
      void apiRequest('/api/db/market-signals').then((d: any) => setMarketSignals(d.signals || [])).catch(() => setMarketSignals([]));
    }
  }, [tab]);
  useEffect(() => { setPageNo(1); }, [search, category, kind, status, stockFilter, sort, perPage]);
  useEffect(() => {
    if (tab !== 'reports' || offline) return;
    void apiRequest('/api/db/reports/alerts').then(setAlerts).catch(() => setAlerts(null));
  }, [tab, offline]);

  const persist = (list: Product[]) => {
    setProducts(list);
    if (offline) writeLocal(LS_PRODUCTS, list);
  };
  const saveDirs = (next: Record<string, Row[]>) => {
    setDirs(next);
    if (offline) writeLocal(LS_DIRS, next);
  };

  const categories = dirs.categories || [];
  const categoryNames = Array.from(new Set([...products.map((p) => p.category), ...categories.map((c) => String(c.name))].filter(Boolean))).sort((a, b) => a.localeCompare(b, 'ar'));
  const attrValues = (code: string): Row[] => {
    const attr = (dirs.attributes || []).find((a) => String(a.code).toUpperCase() === code);
    if (!attr) return [];
    return (dirs.attributeValues || []).filter((v) => String(v.attribute_id ?? v.attributeId ?? '') === String(attr.id));
  };
  const specSummary = (p: Product) => {
    const unit = (p.units || []).find((u) => u.code?.trim());
    return [
      p.colors?.[0], p.materials?.[0], p.shapes?.[0],
      unit ? `${unit.label || unit.code} ×${unit.conversion}` : null,
    ].filter(Boolean).join(' · ');
  };
  const imageSrc = (url: string) => (url.startsWith('data:') || url.startsWith('http') || url.startsWith('/images/'))
    ? url : `${getApiBase()}${url}`;
  const toggleSpec = (key: 'colors' | 'sizes' | 'shapes' | 'materials', value: string) => setForm((f) => {
    const list = f[key] || [];
    return { ...f, [key]: list.includes(value) ? list.filter((x) => x !== value) : [...list, value] };
  });
  const addCustomSpec = (key: 'colors' | 'sizes' | 'shapes' | 'materials', code: string) => {
    const value = (customSpec[code] || '').trim();
    if (!value) return;
    toggleSpec(key, value);
    setCustomSpec((s) => ({ ...s, [code]: '' }));
  };
  const valueIds = (p: Product, key: 'colors' | 'sizes' | 'shapes' | 'materials', code: string) =>
    (p[key] || []).map((label) => attrValues(code).find((v) => String(v.label ?? v.value) === label)?.id).filter(Boolean) as string[];
  const setSubUnit = (index: number, key: keyof SubUnit, value: any) => setForm((f) => ({
    ...f, units: f.units.map((u, i) => i === index ? { ...u, [key]: value } : u),
  }));

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = products.filter((p) => {
      if (q && ![p.name, p.nameEn, p.sku, p.barcode, p.category].some((v) => String(v || '').toLowerCase().includes(q))) return false;
      if (category && p.category !== category) return false;
      if (kind && p.kind !== kind) return false;
      if (status && p.status !== status) return false;
      if (stockFilter === 'out' && p.stock > 0) return false;
      if (stockFilter === 'low' && !(p.stock > 0 && p.stock <= 20)) return false;
      if (stockFilter === 'ok' && p.stock <= 20) return false;
      return true;
    });
    return list.sort((a, b) => {
      if (sort === 'priceAsc') return a.price - b.price;
      if (sort === 'priceDesc') return b.price - a.price;
      if (sort === 'stock') return a.stock - b.stock;
      if (sort === 'sku') return a.sku.localeCompare(b.sku);
      return a.name.localeCompare(b.name, 'ar');
    });
  }, [products, search, category, kind, status, stockFilter, sort]);

  const pages = Math.max(1, Math.ceil(filtered.length / perPage));
  const currentPage = Math.min(pageNo, pages);
  const visible = filtered.slice((currentPage - 1) * perPage, currentPage * perPage);

  const stats = {
    total: products.length,
    active: products.filter((p) => p.status === 'active').length,
    low: products.filter((p) => p.stock > 0 && p.stock <= 20).length,
    out: products.filter((p) => p.stock <= 0).length,
    cats: new Set(products.map((p) => p.category).filter(Boolean)).size,
  };

  const setField = (key: keyof Product, value: any) => setForm((f) => ({ ...f, [key]: value }));
  const openNew = () => { setForm(blankProduct()); setEditing(false); setErrors({}); setStep(0); setSelected([]); setTab('editor'); };
  const openEdit = (p: Product) => { setForm({ ...p, gallery: [...p.gallery] }); setEditing(true); setErrors({}); setStep(0); setTab('editor'); };

  const validate = () => {
    const e: Record<string, string> = {};
    if (!form.name.trim()) e.name = 'اسم الصنف مطلوب';
    if (!form.sku.trim()) e.sku = 'رمز SKU مطلوب';
    else if (products.some((p) => p.sku.toUpperCase() === form.sku.trim().toUpperCase() && p.id !== form.id)) e.sku = 'رمز SKU مستخدم مسبقاً';
    if (form.price < 0) e.price = 'لا يمكن أن يكون السعر سالباً';
    if (form.cost < 0) e.cost = 'لا يمكن أن تكون التكلفة سالبة';
    if (!form.category.trim()) e.category = 'اختر مجموعة للصنف';
    setErrors(e);
    if (Object.keys(e).length) { notify('أكمل الحقول المشار إليها باللون الأحمر'); return false; }
    return true;
  };

  const apiBodyForCreate = (p: Product) => {
    const unit = (dirs.units || []).find((u) => u.name === p.unit || u.code === p.unit) || (dirs.units || [])[0];
    const cat = (dirs.categories || []).find((c) => String(c.name) === p.category);
    return {
      sku: p.sku.trim(), name: p.name.trim(), nameEn: p.nameEn || undefined,
      productType: p.kind, itemType: 'stock', categoryId: cat?.id || undefined,
      barcode: p.barcode || undefined, baseUnitId: unit?.id,
      price: p.price, purchaseCost: p.cost || null, minSalePrice: p.minPrice || null,
      taxRate: p.tax, minStock: p.minStock, reorderPoint: p.reorder,
      colors: p.colors, materials: p.materials,
      colorValueIds: valueIds(p, 'colors', 'COLOR'), materialValueIds: valueIds(p, 'materials', 'MATERIAL'),
      size: p.sizes[0], sizeValueId: valueIds(p, 'sizes', 'SIZE')[0],
      shape: p.shapes[0], shapeValueId: valueIds(p, 'shapes', 'SHAPE')[0],
      baseUnitLabel: p.unit,
      saleUnitCode: p.units.find((u) => u.sale)?.code || undefined,
      saleUnitLabel: p.units.find((u) => u.sale)?.label || undefined,
      saleUnitConversion: p.units.find((u) => u.sale)?.conversion || undefined,
      purchaseUnitCode: p.units.find((u) => u.purchase)?.code || undefined,
      purchaseUnitConversion: p.units.find((u) => u.purchase)?.conversion || undefined,
      description: p.description || undefined, mainImage: p.image || null, images: p.gallery,
      requiresBatch: p.requiresBatch, requiresExpiry: p.requiresExpiry,
      requiresSerial: p.requiresSerial, requiresWarranty: p.requiresWarranty,
      registrationStatus: p.registrationStatus, registrationNo: p.registrationNo || undefined,
      regulator: p.regulator || undefined, registrationExpiry: p.registrationExpiry || null,
      rxRequired: p.rxRequired, controlledSchedule: p.controlledSchedule,
      deviceClass: p.deviceClass || null, udiDi: p.udiDi || null,
      leafletRequired: p.leafletRequired, warnings: p.warnings || null,
    };
  };
  const apiBodyForPatch = (p: Product) => ({
    name_en: p.nameEn, description: p.description,
    tax_rate: p.tax, min_stock: p.minStock, reorder_point: p.reorder,
    registration_status: p.registrationStatus, registration_no: p.registrationNo,
    regulator: p.regulator, registration_expiry: p.registrationExpiry || null,
    rx_required: p.rxRequired, controlled_schedule: p.controlledSchedule,
    device_class: p.deviceClass || null, udi_di: p.udiDi || null, warnings: p.warnings || null,
    requires_batch: p.requiresBatch, requires_expiry: p.requiresExpiry,
    requires_serial: p.requiresSerial, requires_warranty: p.requiresWarranty,
  });

  const saveProduct = async () => {
    if (!validate()) return;
    setBusy(true);
    try {
      const isNew = !editing;
      if (offline) {
        const clean = { ...form, units: form.units.filter((u) => u.code.trim()) };
        const next = isNew
          ? [{ ...clean, id: `p-${Date.now()}` }, ...products]
          : products.map((p) => p.id === form.id ? { ...clean } : p);
        persist(next);
      } else if (isNew) {
        const body = apiBodyForCreate(form);
        if (!body.baseUnitId) { notify('أضف وحدة قياس من تبويب «التصنيفات والخصائص» أولاً'); return; }
        const created: any = await apiRequest('/api/db/products/full', { method: 'POST', body });
        const id = created.product?.id;
        if (id && form.units.length) {
          await Promise.allSettled(form.units.filter((u) => u.code.trim()).map((u) => apiRequest(`/api/db/products/${id}/units`, {
            method: 'POST', body: {
              unitCode: u.code.trim(), unitLabel: u.label.trim() || u.code.trim(),
              conversion: Number(u.conversion) || 1, isBaseUnit: false,
              isPurchaseUnit: u.purchase, isSaleUnit: u.sale, barcode: u.barcode || undefined,
            },
          })));
        }
        await load();
      } else {
        const id = encodeURIComponent(form.id);
        await Promise.allSettled([
          apiRequest(`/api/db/products/${id}`, { method: 'PATCH', body: { name: form.name.trim() } }),
          apiRequest(`/api/db/products/${id}/extended`, { method: 'PATCH', body: apiBodyForPatch(form) }),
        ]);
        await load();
      }
      notify(isNew ? `تم إنشاء الصنف ${form.sku}` : `تم حفظ تعديلات الصنف ${form.sku}`);
      setTab('products');
    } catch (e: any) {
      notify('تعذر حفظ الصنف: ' + (e?.message || 'خطأ غير معروف'));
    } finally { setBusy(false); }
  };

  const removeProduct = async (p: Product) => {
    if (!window.confirm(`حذف الصنف «${p.name}»؟`)) return;
    setBusy(true);
    try {
      if (offline) persist(products.filter((x) => x.id !== p.id));
      else await apiRequest(`/api/db/products/${encodeURIComponent(p.id)}/extended`, { method: 'PATCH', body: { status: 'discontinued' } });
      await load();
      setSelected((s) => s.filter((id) => id !== p.id));
      notify(offline ? 'تم حذف الصنف' : 'تم أرشفة الصنف (إيقاف البيع)');
    } catch (e: any) { notify('تعذر الحذف: ' + e.message); }
    finally { setBusy(false); }
  };

  const duplicateProduct = (p: Product) => {
    const copy: Product = { ...p, id: `p-${Date.now()}`, sku: `${p.sku}-COPY-${String(Date.now()).slice(-3)}`, name: `${p.name} (نسخة)`, status: 'active' };
    persist([copy, ...products]);
    notify(`تم إنشاء نسخة بالرمز ${copy.sku}`);
  };

  const bulkAction = async (action: 'active' | 'suspended' | 'discontinued' | 'delete') => {
    if (!selected.length) return;
    setBusy(true);
    try {
      if (offline) {
        if (action === 'delete') persist(products.filter((p) => !selected.includes(p.id)));
        else persist(products.map((p) => selected.includes(p.id) ? { ...p, status: action } : p));
      } else {
        await Promise.allSettled(selected.map((id) => apiRequest(`/api/db/products/${encodeURIComponent(id)}/extended`, {
          method: 'PATCH', body: { status: action === 'delete' ? 'discontinued' : action },
        })));
        await load();
      }
      notify(action === 'delete' ? `تم حذف ${selected.length} صنف` : `تم تحديث حالة ${selected.length} صنف`);
      setSelected([]);
    } catch (e: any) { notify('تعذر تنفيذ الإجراء: ' + e.message); }
    finally { setBusy(false); }
  };

  const upload = async (files: FileList | null) => {
    const picked = Array.from(files || []).filter((f) => f.type.startsWith('image/')).slice(0, 8);
    if (!picked.length) return;
    setUploading(true);
    try {
      const urls: string[] = [];
      for (const file of picked) {
        if (file.size > 4 * 1024 * 1024) { notify(`الصورة ${file.name} أكبر من 4 ميغابايت`); continue; }
        const dataUrl: string = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(new Error('تعذر قراءة الصورة'));
          reader.readAsDataURL(file);
        });
        if (offline) urls.push(dataUrl);
        else {
          const r: any = await apiRequest('/api/db/uploads', { method: 'POST', body: { fileName: file.name, dataUrl } });
          urls.push(r.item?.url || dataUrl);
        }
      }
      if (urls.length) {
        setForm((f) => ({ ...f, image: f.image || urls[0], gallery: [...f.gallery, ...urls].slice(0, 8) }));
        notify(`تمت إضافة ${urls.length} صورة`);
      }
    } catch (e: any) { notify('تعذر رفع الصور: ' + e.message); }
    finally { setUploading(false); if (fileInput.current) fileInput.current.value = ''; }
  };

  const dirBranch = DIR_BRANCHES.find((b) => b.key === dirKind) || DIR_BRANCHES[0];
  const dirRows = dirs[dirKind] || [];
  const chooseDir = (key: string) => {
    setDirKind(key); setDirEdit(null); setDirForm({ code: '', name: '' });
  };
  const saveDir = async () => {
    if (!dirForm.code?.trim() || !dirForm.name?.trim()) { notify('أدخل الكود والاسم'); return; }
    setBusy(true);
    try {
      if (offline) {
        const existing = dirs[dirKind] || [];
        const next = dirEdit
          ? existing.map((r) => r.id === dirEdit ? { ...r, ...dirForm } : r)
          : [...existing, { ...dirForm, id: `${dirKind}-${Date.now()}` }];
        saveDirs({ ...dirs, [dirKind]: next });
      } else {
        const url = dirEdit ? `/api/db/directories/${dirKind}/${dirEdit}` : `/api/db/directories/${dirKind}`;
        await apiRequest(url, { method: dirEdit ? 'PATCH' : 'POST', body: dirForm });
        const d: any = await apiRequest('/api/db/directories');
        setDirs({ ...DEMO_DIRS, ...d });
      }
      setDirForm({ code: '', name: '' }); setDirEdit(null);
      notify(dirEdit ? 'تم تعديل المدخل' : 'تمت إضافة المدخل');
    } catch (e: any) { notify('تعذر حفظ المدخل: ' + e.message); }
    finally { setBusy(false); }
  };
  const deleteDir = async (row: Row) => {
    if (!window.confirm(`حذف المدخل «${row.name}»؟`)) return;
    setBusy(true);
    try {
      if (offline) saveDirs({ ...dirs, [dirKind]: (dirs[dirKind] || []).filter((r) => r.id !== row.id) });
      else { await apiRequest(`/api/db/directories/${dirKind}/${row.id}`, { method: 'DELETE' }); const d: any = await apiRequest('/api/db/directories'); setDirs({ ...DEMO_DIRS, ...d }); }
      notify('تم حذف المدخل');
    } catch (e: any) { notify('تعذر الحذف: ' + e.message); }
    finally { setBusy(false); }
  };

  const rows = parseCSV(csv);
  const runPreview = () => {
    if (!rows.length) { notify('الملف فارغ أو غير صالح'); return; }
    const accepted = rows.filter((r) => (r['SKU'] || r['sku'] || r['رمز الصنف']) && (r['اسم الصنف'] || r['name']));
    setPreview({ accepted, rejected: rows.length - accepted.length, rows });
    notify(`فحص الملف: ${accepted.length} مقبول، ${rows.length - accepted.length} مرفوض`);
  };
  const confirmImport = async () => {
    if (!preview?.accepted?.length) return;
    setBusy(true);
    try {
      if (offline) {
        const additions: Product[] = preview.accepted.map((r: Row, i: number) => {
          const p = blankProduct();
          return {
            ...p, id: `imp-${Date.now()}-${i}`,
            sku: String(r['SKU'] || r['sku'] || r['رمز الصنف'] || '').toUpperCase(),
            name: String(r['اسم الصنف'] || r['name'] || ''),
            nameEn: String(r['الاسم بالإنجليزية'] || r['nameEn'] || ''),
            category: String(r['المجموعة الرئيسية'] || r['category'] || 'أخرى'),
            price: Number(r['سعر البيع'] || r['price'] || 0),
            cost: Number(r['تكلفة الشراء'] || r['cost'] || 0),
            stock: Number(r['الكمية'] || r['stock'] || 0),
            barcode: String(r['الباركود'] || r['barcode'] || ''),
          };
        });
        persist([...additions, ...products]);
      } else {
        await apiRequest('/api/db/import/products', { method: 'POST', body: { rows: preview.rows, dryRun: false } });
        await load();
      }
      notify(`تم استيراد ${preview.accepted.length} صنف`);
      setPreview(null); setCsv('');
    } catch (e: any) { notify('تعذر الاستيراد: ' + e.message); }
    finally { setBusy(false); }
  };
  const exportCsv = async () => {
    try {
      let text: string;
      if (offline) {
        const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
        text = ['SKU,اسم الصنف,المجموعة,السعر,المخزون,الباركود',
          ...products.map((p) => [p.sku, p.name, p.category, p.price, p.stock, p.barcode].map(esc).join(','))].join('\n');
      } else {
        const blob = await apiDownload('/api/db/export/products');
        text = await blob.text();
      }
      const url = URL.createObjectURL(new Blob(['\ufeff' + text], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a'); a.href = url; a.download = 'mednova-products.csv'; a.click();
      URL.revokeObjectURL(url);
      notify('تم تصدير الكتالوج');
    } catch (e: any) { notify('تعذر التصدير: ' + e.message); }
  };

  const toggleSelect = (id: string) => setSelected((s) => s.includes(id) ? s.filter((x) => x !== id) : [...s, id]);
  const selectVisible = () => setSelected((s) => s.length === visible.length ? [] : visible.map((p) => p.id));
  const tone = TONES[Number(form.tone) % TONES.length] || TONES[0];
  const FormIcon = ICONS[form.kind] || Package;
  const activeStep = STEPS[step];
  const StepIcon = activeStep.icon;

  const field = (key: keyof Product, label: string, opts: {
    placeholder?: string; type?: string; required?: boolean; wide?: boolean; help?: string;
    options?: [string, string][]; ltr?: boolean; min?: string; step?: string;
  } = {}) => (
    <div className={'cat-field' + (opts.wide ? ' wide' : '')} key={String(key)}>
      <label htmlFor={`f-${String(key)}`}>{label}{opts.required && <span className="cat-req">*</span>}</label>
      {opts.options ? (
        <select id={`f-${String(key)}`} className={'cat-input' + (errors[String(key)] ? ' bad' : '')}
          value={String(form[key] ?? '')} onChange={(e) => setField(key, e.target.value)}>
          {opts.options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      ) : opts.type === 'textarea' ? (
        <textarea id={`f-${String(key)}`} className="cat-textarea" rows={3} value={String(form[key] ?? '')}
          placeholder={opts.placeholder} onChange={(e) => setField(key, e.target.value)} />
      ) : (
        <input id={`f-${String(key)}`} className={'cat-input' + (opts.ltr ? ' cat-ltr' : '') + (errors[String(key)] ? ' bad' : '')}
          type={opts.type || 'text'} min={opts.min} step={opts.step} value={String(form[key] ?? '')}
          placeholder={opts.placeholder} onChange={(e) => setField(key, opts.type === 'number' ? (e.target.value === '' ? 0 : Number(e.target.value)) : e.target.value)} />
      )}
      {errors[String(key)] ? <span className="cat-err">{errors[String(key)]}</span> : opts.help ? <span className="cat-help">{opts.help}</span> : null}
    </div>
  );

  return <div className="cat-root">
    <div className="cat-header">
      <div>
        <span className="cat-eyebrow">إدارة الكتالوج</span>
        <h2>المنتجات والكتالوج</h2>
        <p>إدارة احترافية للأصناف والأسعار والمخزون والامتثال — بحث وتصفية متقدمان، معاينة مباشرة، واستيراد وتصدير بيانات.</p>
      </div>
      <div className="cat-actions">
        <button className="cat-btn ghost" disabled={busy} onClick={() => void load()}><RefreshCw size={14} /> تحديث</button>
        <button className="cat-btn ghost" onClick={() => void exportCsv()}><Download size={14} /> تصدير</button>
        <button className="cat-btn primary" onClick={openNew}><Plus size={15} /> إضافة منتج</button>
      </div>
    </div>

    <div className={'cat-banner' + (offline ? '' : ' ok')}>
      {offline ? <AlertCircle size={16} /> : <CheckCircle2 size={16} />}
      <div>
        <b>{offline ? 'وضع العرض التجريبي — قاعدة البيانات غير متصلة' : 'متصل بقاعدة البيانات'}</b>
        <div>{offline ? 'تظهر بيانات توضيحية قابلة للتعديل تُحفظ محلياً في هذا المتصفح. ستُستخدم البيانات الفعلية تلقائياً عند ربط PostgreSQL.' : 'جميع التعديلات تُحفظ مباشرة في قاعدة البيانات.'}</div>
      </div>
      {offline && <button className="cat-btn sm ghost" onClick={() => void load()}>إعادة المحاولة</button>}
    </div>

    <div className="cat-stats">
      <div className="cat-stat"><div className="cat-stat-icon"><Package size={19} /></div><div className="cat-stat-body"><span>إجمالي الأصناف</span><strong>{stats.total.toLocaleString('ar')}</strong><small>في الكتالوج</small></div></div>
      <div className="cat-stat"><div className="cat-stat-icon"><CheckCircle2 size={19} /></div><div className="cat-stat-body"><span>أصناف نشطة</span><strong>{stats.active.toLocaleString('ar')}</strong><small>متاحة للبيع</small></div></div>
      <div className="cat-stat"><div className="cat-stat-icon"><AlertCircle size={19} /></div><div className="cat-stat-body"><span>مخزون منخفض</span><strong>{stats.low.toLocaleString('ar')}</strong><small>يحتاج إعادة طلب</small></div></div>
      <div className="cat-stat"><div className="cat-stat-icon"><Boxes size={19} /></div><div className="cat-stat-body"><span>نفد المخزون</span><strong>{stats.out.toLocaleString('ar')}</strong><small>صنف غير متاح</small></div></div>
      <div className="cat-stat"><div className="cat-stat-icon"><Layers size={19} /></div><div className="cat-stat-body"><span>المجموعات</span><strong>{stats.cats.toLocaleString('ar')}</strong><small>تصنيفات مستخدمة</small></div></div>
    </div>

    <div className="cat-tabs">
      {([
        ['sections', Grid2X2, 'الأقسام', categoryNames.length],
        ['products', Package, 'المنتجات', products.length],
        ['editor', Plus, 'إضافة / تعديل', null],
        ['directories', Layers, 'التصنيفات والخصائص', categories.length],
        ['import', FileSpreadsheet, 'الاستيراد والتصدير', null],
        ['reports', Activity, 'التقارير والتنبيهات', null],
        ['knowledge', Sparkles, 'الإسناد والمراجعة', null],
      ] as [typeof tab, any, string, number | null][]).map(([key, Icon, label, count]) => (
        <button key={key} className={'cat-tab' + (tab === key ? ' on' : '')} onClick={() => setTab(key)}>
          <Icon size={15} /> {label}{count !== null && <span className="cat-count">{count}</span>}
        </button>
      ))}
    </div>


        {tab === 'sections' && <div className="cat-panel"><div className="cat-panel-pad">
      {!section ? <>
        <div className="cat-section-head"><h3>أقسام الكتالوج (صفحات مستقلة)</h3><p>كل قسم يعرض أصنافه ومميزاته في صفحة مستقلة. اضغط على قسم لفتحه.</p></div>
        <div className="cat-grid">
          {categoryNames.map((c) => {
            const items = products.filter((p) => p.category === c);
            const cat = categories.find((x) => String(x.name) === c);
            const stock = items.reduce((s, p) => s + p.stock, 0);
            const value = items.reduce((s, p) => s + p.price * p.stock, 0);
            const low = items.filter((p) => p.stock > 0 && p.stock <= 20).length;
            const out = items.filter((p) => p.stock <= 0).length;
            const T = TONES[categoryNames.indexOf(c) % TONES.length] || TONES[0];
            return (
              <article key={c} className="cat-card" style={{ cursor: 'pointer' }} onClick={() => setSection(c)}>
                <div className="cat-media" style={{ '--m1': T[0], '--m2': T[1], '--mi': T[2] } as any}>
                  <Layers className="cat-media-icon" size={46} strokeWidth={1.2} />
                  <div className="cat-badges">
                    <span className="cat-badge ok">{items.length} صنف</span>
                    <span className={'cat-badge ' + (out ? 'danger' : low ? 'warn' : 'ok')}>{out ? 'نفد' : low ? 'منخفض' : 'متوفر'}</span>
                  </div>
                </div>
                <div className="cat-body">
                  <div className="cat-title">{c}</div>
                  <div className="cat-sub">{(cat && cat.code) || '—'} · {(cat && cat.description) || 'قسم مستقل'}</div>
                  <div className="cat-meta">
                    <span><Package size={12} /> {items.length} صنف</span>
                    <span><Boxes size={12} /> {stock.toLocaleString('ar')} وحدة</span>
                    <span><Tag size={12} /> {value.toLocaleString('ar')} ر.ي</span>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
        {categoryNames.length === 0 && <div className="cat-empty"><b>لا توجد أقسام. أضف مجموعات من تبويب «التصنيفات والخصائص».</b></div>}
      </> : <>
        <div className="cat-section-head">
          <button className="cat-btn sm ghost" onClick={() => setSection(null)}><ChevronLeft size={14} /> رجوع للأقسام</button>
          <h3>{section}</h3>
          <p>صفحة مستقلة للقسم — أصنافه، مخزونه، تقاريره ومميزاته.</p>
        </div>
        <div className="cat-stats">
          <div className="cat-stat"><div className="cat-stat-icon"><Package size={19} /></div><div className="cat-stat-body"><span>أصناف القسم</span><strong>{products.filter((p) => p.category === section).length.toLocaleString('ar')}</strong><small>في هذا القسم</small></div></div>
          <div className="cat-stat"><div className="cat-stat-icon"><Boxes size={19} /></div><div className="cat-stat-body"><span>إجمالي المخزون</span><strong>{products.filter((p) => p.category === section).reduce((s, p) => s + p.stock, 0).toLocaleString('ar')}</strong><small>وحدة</small></div></div>
          <div className="cat-stat"><div className="cat-stat-icon"><Tag size={19} /></div><div className="cat-stat-body"><span>قيمة المخزون</span><strong>{products.filter((p) => p.category === section).reduce((s, p) => s + p.price * p.stock, 0).toLocaleString('ar')}</strong><small>ر.ي</small></div></div>
          <div className="cat-stat"><div className="cat-stat-icon"><AlertCircle size={19} /></div><div className="cat-stat-body"><span>منخفض / نفد</span><strong>{products.filter((p) => p.category === section && p.stock > 0 && p.stock <= 20).length + products.filter((p) => p.category === section && p.stock <= 0).length}</strong><small>منخفض ونفد</small></div></div>
        </div>
        <div className="cat-toolbar">
          <div className="cat-search"><Search size={16} /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="ابحث في هذا القسم…" /></div>
          <select className="cat-select" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">كل الأنواع</option>{KINDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          <select className="cat-select" value={stockFilter} onChange={(e) => setStockFilter(e.target.value)}><option value="">كل المخزون</option><option value="ok">متوفر</option><option value="low">منخفض</option><option value="out">نفد</option></select>
          <select className="cat-select" value={sort} onChange={(e) => setSort(e.target.value)}><option value="name">الاسم</option><option value="sku">SKU</option><option value="priceAsc">السعر: الأقل</option><option value="priceDesc">السعر: الأعلى</option><option value="stock">المخزون</option></select>
          <div className="cat-view"><button className={view === 'grid' ? 'on' : ''} onClick={() => setView('grid')}><Grid2X2 size={15} /></button><button className={view === 'table' ? 'on' : ''} onClick={() => setView('table')}><List size={15} /></button></div>
        </div>
        {products.filter((p) => p.category === section).length === 0 ? <div className="cat-empty"><b>لا توجد أصناف في هذا القسم</b></div>
          : view === 'grid' ? <div className="cat-grid">{products.filter((p) => p.category === section).map((p) => {
              const T = TONES[categoryNames.indexOf(p.category) % TONES.length] || TONES[0];
              const ProductIcon = ICONS[p.kind] || Package;
              const stockState = p.stock <= 0 ? 'danger' : p.stock <= 20 ? 'warn' : 'ok';
              return (
                <article key={p.id} className="cat-card" onClick={() => openEdit(p)}>
                  <div className="cat-media" style={{ '--m1': T[0], '--m2': T[1], '--mi': T[2] } as any}>
                    {p.image ? <img src={imageSrc(p.image)} alt={p.name} /> : <ProductIcon className="cat-media-icon" size={46} strokeWidth={1.2} />}
                    <div className="cat-badges"><span className={'cat-badge ' + (p.status === 'active' ? 'ok' : 'mute')}>{STATUSES.find(([v]) => v === p.status)?.[1] || p.status}</span><span className={'cat-badge ' + stockState}>{p.stock <= 0 ? 'نفد' : p.stock <= 20 ? 'منخفض' : 'متوفر'}</span></div>
                  </div>
                  <div className="cat-body">
                    <div className="cat-title">{p.name}</div>
                    <div className="cat-sub">{p.sku} · {p.kind}</div>
                    <div className="cat-meta"><span><Package size={12} /> {p.stock} وحدة</span><span><Tag size={12} /> {p.price.toLocaleString('ar')} ر.ي</span></div>
                  </div>
                </article>
              );
            })}</div>
          : <div className="cat-table-wrap"><table className="cat-table"><thead><tr><th>SKU</th><th>الصنف</th><th>النوع</th><th>المخزون</th><th>السعر</th><th>الحالة</th></tr></thead><tbody>{products.filter((p) => p.category === section).map((p) => <tr key={p.id} onClick={() => openEdit(p)} style={{ cursor: 'pointer' }}><td className="cat-code">{p.sku}</td><td>{p.name}</td><td>{KINDS.find(([v]) => v === p.kind)?.[1] || p.kind}</td><td className="cat-num">{p.stock}</td><td className="cat-num">{p.price.toLocaleString('ar')}</td><td>{p.status}</td></tr>)}</tbody></table></div>
        }
        <div className="cat-note" style={{ marginTop: 12 }}>صفحة مستقلة للقسم: {section}. تصفية، بحث، عرض شبكي/جدولي، تعديل صنف، مخزون/قيمة/تنبيهات.</div>
      </>}
    </div></div>}


        {tab === 'products' && <div className="cat-panel">
      <div className="cat-toolbar">
        <div className="cat-search"><Search size={16} /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="ابحث بالاسم أو SKU أو الباركود…" /></div>
        <select className="cat-select" value={category} onChange={(e) => setCategory(e.target.value)}><option value="">كل المجموعات</option>{categoryNames.map((c) => <option key={c} value={c}>{c}</option>)}</select>
        <select className="cat-select" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">كل الأنواع</option>{KINDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        <select className="cat-select" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">كل الحالات</option>{STATUSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        <select className="cat-select" value={stockFilter} onChange={(e) => setStockFilter(e.target.value)}><option value="">كل المخزون</option><option value="ok">متوفر</option><option value="low">منخفض</option><option value="out">نفد</option></select>
        <select className="cat-select" value={sort} onChange={(e) => setSort(e.target.value)} title="ترتيب"><option value="name">الاسم</option><option value="sku">SKU</option><option value="priceAsc">السعر: الأقل</option><option value="priceDesc">السعر: الأعلى</option><option value="stock">المخزون</option></select>
        <div className="cat-view"><button className={view === 'grid' ? 'on' : ''} title="شبكة" onClick={() => setView('grid')}><Grid2X2 size={15} /></button><button className={view === 'table' ? 'on' : ''} title="جدول" onClick={() => setView('table')}><List size={15} /></button></div>
        <span className="cat-spacer" />
        <span className="cat-result-count">{filtered.length} من {products.length} صنف</span>
      </div>

      {selected.length > 0 && <div className="cat-bulk">
        <b>تم تحديد {selected.length} صنف</b>
        <button className="cat-btn sm ghost" disabled={busy} onClick={() => void bulkAction('active')}>تفعيل</button>
        <button className="cat-btn sm ghost" disabled={busy} onClick={() => void bulkAction('suspended')}>إيقاف</button>
        <button className="cat-btn sm ghost" disabled={busy} onClick={() => void bulkAction('discontinued')}>أرشفة</button>
        <button className="cat-btn sm danger" disabled={busy} onClick={() => void bulkAction('delete')}><Trash2 size={12} /> حذف</button>
        <button className="cat-btn sm ghost" onClick={() => setSelected([])}>إلغاء التحديد</button>
      </div>}

      {loading ? <div className="cat-skeleton">{Array.from({ length: 8 }).map((_, i) => <div className="cat-sk" key={i}><div className="cat-sk-media" /><div className="cat-sk-line" /><div className="cat-sk-line short" /></div>)}</div>
        : !visible.length ? <div className="cat-empty"><div className="cat-empty-icon"><Package size={26} /></div><b>لا توجد أصناف مطابقة</b><p>جرّب تعديل كلمات البحث أو الفلاتر، أو أضف صنفاً جديداً بالضغط على «إضافة منتج».</p><button className="cat-btn primary sm" onClick={openNew}><Plus size={13} /> إضافة منتج</button></div>
          : view === 'grid' ? <div className="cat-grid">{visible.map((p) => {
            const [m1, m2, mi] = TONES[Number(p.tone) % TONES.length] || TONES[0];
            const ProductIcon = ICONS[p.kind] || Package;
            const stockState = p.stock <= 0 ? 'danger' : p.stock <= 20 ? 'warn' : 'ok';
            return <article key={p.id} className={'cat-card' + (selected.includes(p.id) ? ' sel' : '')} onClick={() => openEdit(p)}>
              <input className="cat-check" type="checkbox" checked={selected.includes(p.id)} onClick={(e) => e.stopPropagation()} onChange={() => toggleSelect(p.id)} aria-label={`تحديد ${p.name}`} />
              <div className="cat-media" style={{ ['--m1' as any]: m1, ['--m2' as any]: m2, ['--mi' as any]: mi }}>
                {p.image ? <img src={imageSrc(p.image)} alt={p.name} /> : <ProductIcon className="cat-media-icon" size={46} strokeWidth={1.2} />}
                <div className="cat-badges">
                  <span className={'cat-badge ' + (p.status === 'active' ? 'ok' : 'mute')}>{STATUSES.find(([v]) => v === p.status)?.[1] || p.status}</span>
                  <span className={'cat-badge ' + stockState}>{p.stock <= 0 ? 'نفد' : p.stock <= 20 ? 'مخزون منخفض' : 'متوفر'}</span>
                </div>
              </div>
              <div className="cat-body">
                <h4 className="cat-name">{p.name}</h4>
                <div className="cat-meta"><span className="cat-code">{p.sku}</span><span>{p.category || 'بدون مجموعة'}</span></div>
                {specSummary(p) && <div className="cat-card-spec">{specSummary(p)}</div>}
                <div className="cat-foot">
                  <div className="cat-price"><span>سعر البيع</span><b>{p.price.toLocaleString('ar')}</b><small>{p.currency}</small></div>
                  <div className="cat-stock"><span>المتاح</span><b className="cat-num">{p.stock.toLocaleString('ar')}</b></div>
                </div>
              </div>
              <div className="cat-card-actions" onClick={(e) => e.stopPropagation()}>
                <button className="cat-btn sm ghost" onClick={() => openEdit(p)}><Pencil size={12} /> تعديل</button>
                <button className="cat-btn sm ghost icon" title="نسخ" onClick={() => duplicateProduct(p)}><Copy size={12} /></button>
                <button className="cat-btn sm danger icon" title="حذف" disabled={busy} onClick={() => void removeProduct(p)}><Trash2 size={12} /></button>
              </div>
            </article>;
          })}</div>
            : <div className="cat-table-wrap"><table className="cat-table"><thead><tr>
              <th><input type="checkbox" checked={selected.length === visible.length && visible.length > 0} onChange={selectVisible} /></th>
              <th>الصنف</th><th>المجموعة</th><th>النوع</th><th>السعر</th><th>المخزون</th><th>الحالة</th><th>إجراءات</th>
            </tr></thead><tbody>{visible.map((p) => {
              const ProductIcon = ICONS[p.kind] || Package;
              const [m1, m2, mi] = TONES[Number(p.tone) % TONES.length] || TONES[0];
              return <tr key={p.id} className={selected.includes(p.id) ? 'sel' : ''}>
                <td><input type="checkbox" checked={selected.includes(p.id)} onChange={() => toggleSelect(p.id)} /></td>
                <td><div className="cat-cell-product"><div className="cat-thumb-sm" style={{ ['--m1' as any]: m1, ['--m2' as any]: m2, ['--mi' as any]: mi }}>
                  {p.image ? <img src={p.image} alt="" /> : <ProductIcon size={17} />}</div><div><b>{p.name}</b><small className="cat-code">{p.sku}</small>{specSummary(p) && <small>{specSummary(p)}</small>}</div></div></td>
                <td>{p.category || '—'}</td><td>{KINDS.find(([v]) => v === p.kind)?.[1] || p.kind}</td>
                <td className="cat-num">{p.price.toLocaleString('ar')}</td>
                <td className="cat-num"><span className={'cat-badge ' + (p.stock <= 0 ? 'danger' : p.stock <= 20 ? 'warn' : 'ok')}>{p.stock.toLocaleString('ar')}</span></td>
                <td><span className={'cat-badge ' + (p.status === 'active' ? 'ok' : 'mute')}>{STATUSES.find(([v]) => v === p.status)?.[1] || p.status}</span></td>
                <td><div className="cat-bulk" style={{ padding: 0, border: 0, background: 'transparent' }}>
                  <button className="cat-btn sm ghost icon" title="تعديل" onClick={() => openEdit(p)}><Pencil size={12} /></button>
                  <button className="cat-btn sm ghost icon" title="نسخ" onClick={() => duplicateProduct(p)}><Copy size={12} /></button>
                  <button className="cat-btn sm danger icon" title="حذف" onClick={() => void removeProduct(p)}><Trash2 size={12} /></button>
                </div></td>
              </tr>;
            })}</tbody></table></div>}

      <div className="cat-pagination">
        <div className="cat-actions">
          <select className="cat-select" value={perPage} onChange={(e) => setPerPage(Number(e.target.value))}><option value={12}>12 / صفحة</option><option value={24}>24 / صفحة</option><option value={48}>48 / صفحة</option></select>
          <span className="cat-result-count">صفحة {currentPage} من {pages}</span>
        </div>
        <div className="cat-pages">
          <button className="cat-page" disabled={currentPage <= 1} onClick={() => setPageNo(currentPage - 1)}><ChevronRight size={13} /></button>
          {Array.from({ length: Math.min(5, pages) }).map((_, i) => {
            const n = Math.max(1, Math.min(pages - 4, currentPage - 2)) + i;
            if (n > pages) return null;
            return <button key={n} className={'cat-page' + (n === currentPage ? ' on' : '')} onClick={() => setPageNo(n)}>{n}</button>;
          })}
          <button className="cat-page" disabled={currentPage >= pages} onClick={() => setPageNo(currentPage + 1)}><ChevronLeft size={13} /></button>
        </div>
      </div>
    </div>}

    {tab === 'editor' && <div className="cat-panel">
      <div className="cat-panel-head"><div><h3>{editing ? 'تعديل الصنف' : 'إضافة صنف جديد'}</h3><p>أكمل الأقسام بالترتيب، ويمكنك العودة لأي قسم في أي وقت. المعاينة على اليمين تتحدث لحظياً.</p></div>
        <div className="cat-actions"><button className="cat-btn ghost" onClick={() => setTab('products')}><X size={14} /> إلغاء</button><button className="cat-btn primary" disabled={busy} onClick={() => void saveProduct()}><Save size={14} /> {busy ? 'جارٍ الحفظ…' : 'حفظ الصنف'}</button></div>
      </div>
      <div className="cat-editor">
        <div className="cat-editor-main">
          <div className="cat-stepper">{STEPS.map((s, i) => <button key={s.key} className={'cat-step' + (step === i ? ' on' : '')} onClick={() => setStep(i)}><span className="cat-step-n">{i + 1}</span><s.icon size={13} /> {s.label}</button>)}</div>

          {step === 0 && <div className="cat-section"><div className="cat-section-head"><div className="cat-sec-icon"><Package size={16} /></div><div><h4>المعلومات الأساسية</h4><p>الاسم والرمز والتصنيف — الحقول المطلوبة تحمل علامة *</p></div></div>
            <div className="cat-section-body"><div className="cat-fields">
              {field('name', 'اسم الصنف', { required: true, placeholder: 'مثال: قفازات فحص نيتريل — عبوة 100' })}
              {field('nameEn', 'الاسم بالإنجليزية', { placeholder: 'Nitrile Examination Gloves' })}
              {field('sku', 'رمز SKU', { required: true, ltr: true, placeholder: 'NIT-GL-001' })}
              {field('barcode', 'الباركود', { ltr: true, placeholder: 'اختياري — فريد للصنف' })}
              {field('kind', 'نوع الصنف', { options: KINDS })}
              {field('category', 'المجموعة الرئيسية', { required: true, options: [['', 'اختر المجموعة'], ...categoryNames.map((c) => [c, c] as [string, string])] })}
              {field('brand', 'العلامة التجارية', { options: [['', 'بدون'], ...(dirs.brands || []).map((b) => [String(b.name), String(b.name)] as [string, string])] })}
              {field('country', 'بلد المنشأ', { options: [['', 'بدون'], ...(dirs.countries || []).map((c) => [String(c.name), String(c.name)] as [string, string])] })}
              {field('manufacturer', 'الشركة المصنعة', { options: [['', 'بدون'], ...(dirs.manufacturers || []).map((m) => [String(m.name), String(m.name)] as [string, string])] })}
              {field('status', 'حالة الصنف', { options: STATUSES })}
              {field('description', 'وصف الصنف', { type: 'textarea', wide: true, placeholder: 'وصف مختصر يظهر في الكتالوج والمتجر…' })}
            </div></div>
          </div>}

          {step === 1 && <div className="cat-section"><div className="cat-section-head"><div className="cat-sec-icon"><Layers size={16} /></div><div><h4>المواصفات والوحدات</h4><p>الوحدة الأساسية والوحدات الفرعية ومعاملات التحويل، مع الألوان والمقاسات والأشكال ومادة الصنع. تظهر المواصفات في بطاقة المنتج.</p></div></div>
            <div className="cat-section-body">
              <div className="cat-fields">
                {field('unit', 'الوحدة الأساسية للمخزون', { options: [['', 'اختر الوحدة'], ...(dirs.units || []).map((u) => [String(u.name), String(u.name)] as [string, string])] })}
                {field('barcode', 'باركود الوحدة الأساسية', { ltr: true, placeholder: 'اختياري — فريد' })}
              </div>

              <div className="cat-spec-block">
                <div className="cat-spec-head"><b>الوحدات الفرعية ومعاملات التحويل</b><span className="cat-help">مثال: عبوة من 100 قطعة = 100 وحدة أساسية</span></div>
                <div className="cat-units-table">
                  <div className="cat-units-head"><span>الرمز</span><span>الاسم / الوصف</span><span>المعامل</span><span>بيع</span><span>شراء</span><span>باركود</span><span></span></div>
                  {form.units.map((u, i) => <div className="cat-units-row" key={i}>
                    <input className="cat-input cat-ltr" value={u.code} placeholder="BOX" onChange={(e) => setSubUnit(i, 'code', e.target.value.toUpperCase())} />
                    <input className="cat-input" value={u.label} placeholder="علبة 100 قطعة" onChange={(e) => setSubUnit(i, 'label', e.target.value)} />
                    <input className="cat-input cat-ltr" type="number" min="0.0001" step="0.001" value={u.conversion} onChange={(e) => setSubUnit(i, 'conversion', Number(e.target.value))} />
                    <label className="cat-toggle" title="تُستخدم للبيع"><input type="checkbox" checked={u.sale} onChange={(e) => setSubUnit(i, 'sale', e.target.checked)} /></label>
                    <label className="cat-toggle" title="تُستخدم للشراء"><input type="checkbox" checked={u.purchase} onChange={(e) => setSubUnit(i, 'purchase', e.target.checked)} /></label>
                    <input className="cat-input cat-ltr" value={u.barcode} placeholder="—" onChange={(e) => setSubUnit(i, 'barcode', e.target.value)} />
                    <button className="cat-btn sm danger icon" title="إزالة الوحدة" onClick={() => setForm((f) => ({ ...f, units: f.units.filter((_, j) => j !== i) }))}><X size={13} /></button>
                  </div>)}
                  {!form.units.length && <p className="cat-help">لا توجد وحدات فرعية — أضف وحدة إذا كان الصنف يُباع بعبوة أو كرتون أو علبة.</p>}
                </div>
                <button className="cat-btn ghost sm" style={{ marginTop: 8 }} onClick={() => setForm((f) => ({ ...f, units: [...f.units, { code: '', label: '', conversion: 1, sale: true, purchase: true, barcode: '' }] }))}><Plus size={12} /> إضافة وحدة فرعية</button>
              </div>

              <div className="cat-spec-grid">
                {([
                  ['COLOR', 'الألوان', 'colors'],
                  ['SIZE', 'المقاسات', 'sizes'],
                  ['SHAPE', 'الأشكال', 'shapes'],
                  ['MATERIAL', 'مادة الصنع', 'materials'],
                ] as [string, string, 'colors' | 'sizes' | 'shapes' | 'materials'][]).map(([code, label, key]) => (
                  <div className="cat-spec-block" key={code}>
                    <div className="cat-spec-head"><b>{label}</b><span className="cat-help">{form[key].length} محدد</span></div>
                    <div className="cat-chips">
                      {attrValues(code).map((v) => {
                        const value = String(v.label ?? v.value);
                        return <label key={String(v.id ?? value)} className={'cat-chip' + ((form[key] as string[]).includes(value) ? ' on' : '')}>
                          <input type="checkbox" checked={(form[key] as string[]).includes(value)} onChange={() => toggleSpec(key, value)} /> {value}
                        </label>;
                      })}
                      {!attrValues(code).length && <span className="cat-help">لا توجد قيم في الدليل — أضف قيمة مخصصة أدناه.</span>}
                    </div>
                    <div className="cat-spec-custom">
                      <input className="cat-input" value={customSpec[code] || ''} placeholder={`إضافة ${label} مخصص`} onChange={(e) => setCustomSpec((s) => ({ ...s, [code]: e.target.value }))} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addCustomSpec(key, code); } }} />
                      <button className="cat-btn ghost sm" onClick={() => addCustomSpec(key, code)}><Plus size={12} /></button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>}

          {step === 2 && <div className="cat-section"><div className="cat-section-head"><div className="cat-sec-icon"><ImageIcon size={16} /></div><div><h4>صور المنتج</h4><p>اسحب الصور أو اخترها — أول صورة تظهر كصورة رئيسية. الحد الأقصى 4 ميغابايت للصورة.</p></div></div>
            <div className="cat-section-body">
              <div className="cat-upload" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void upload(e.dataTransfer.files); }}>
                <div className="cat-upload-icon"><UploadCloud size={21} /></div>
                <b>اسحب الصور هنا أو انقر للاختيار</b>
                <p>{uploading ? 'جارٍ رفع الصور…' : 'PNG / JPG / WEBP — حتى 8 صور'}</p>
                <input ref={fileInput} type="file" accept="image/*" multiple hidden onChange={(e) => void upload(e.target.files)} />
                <button className="cat-btn ghost sm" disabled={uploading} onClick={() => fileInput.current?.click()}>اختيار صور</button>
              </div>
              {form.gallery.length > 0 && <div className="cat-thumbs">{form.gallery.map((url, i) => <div key={`${url}-${i}`} className={'cat-thumb' + (url === form.image ? ' main' : '')}><img src={imageSrc(url)} alt={`صورة ${i + 1}`} /><button title="إزالة" onClick={() => setForm((f) => ({ ...f, gallery: f.gallery.filter((_, j) => j !== i), image: f.image === url ? (f.gallery.find((_, j) => j !== i) || '') : f.image }))}><X size={12} /></button></div>)}</div>}
              <div className="cat-fields" style={{ marginTop: 14 }}>
                <div className="cat-field wide"><label>لون خلفية البطاقة عند عدم وجود صورة</label><div className="cat-chip" style={{ gap: 8 }}> {TONES.map((t, i) => <button key={i} className={'cat-chip' + (Number(form.tone) === i ? ' on' : '')} style={{ width: 34, height: 34, padding: 0, background: `linear-gradient(135deg,${t[0]},${t[1]})`, borderColor: Number(form.tone) === i ? t[2] : undefined }} onClick={() => setField('tone', String(i))} aria-label={`لون ${i + 1}`} />)}</div><span className="cat-help">يظهر هذا اللون في بطاقة المنتج إذا لم تُرفق صورة.</span></div>
              </div>
            </div>
          </div>}

          {step === 3 && <div className="cat-section"><div className="cat-section-head"><div className="cat-sec-icon"><Tag size={16} /></div><div><h4>الأسعار والتكلفة</h4><p>حدد سعر البيع والتكلفة والحد الأدنى للبيع ونسبة الضريبة.</p></div></div>
            <div className="cat-section-body"><div className="cat-fields">
              {field('price', 'سعر البيع', { type: 'number', min: '0', step: '0.01', required: true })}
              {field('cost', 'تكلفة الشراء', { type: 'number', min: '0', step: '0.01' })}
              {field('minPrice', 'الحد الأدنى للسعر', { type: 'number', min: '0', step: '0.01', help: 'يمنع البيع بأقل من هذا الحد.' })}
              {field('tax', 'نسبة الضريبة %', { type: 'number', min: '0', step: '0.1' })}
              {field('currency', 'العملة', { options: [['YER', 'ريال يمني (YER)'], ['SAR', 'ريال سعودي (SAR)'], ['USD', 'دولار (USD)'], ['AED', 'درهم (AED)']] })}
              <div className="cat-field"><label>هامش الربح المتوقع</label><div className="cat-input" style={{ display: 'flex', alignItems: 'center', background: '#f6fafc' }}>{form.price > 0 && form.cost > 0 ? `${(((form.price - form.cost) / form.price) * 100).toFixed(1)} %` : '—'}</div></div>
            </div></div>
          </div>}

          {step === 4 && <div className="cat-section"><div className="cat-section-head"><div className="cat-sec-icon"><Boxes size={16} /></div><div><h4>المخزون ووحدات القياس والتتبع</h4><p>الوحدة الأساسية والكمية وحدود التنبيه، مع متطلبات التتبع الخاصة بالصنف.</p></div></div>
            <div className="cat-section-body">
              <div className="cat-fields">
                {field('unit', 'وحدة المخزون الأساسية', { options: [['', 'اختر الوحدة'], ...(dirs.units || []).map((u) => [String(u.name), String(u.name)] as [string, string])] })}
                {field('stock', 'الكمية المتاحة', { type: 'number', min: '0' })}
                {field('minStock', 'الحد الأدنى للمخزون', { type: 'number', min: '0', help: 'تنبيه عند وصول المخزون إلى هذا الحد.' })}
                {field('reorder', 'كمية إعادة الطلب', { type: 'number', min: '0' })}
              </div>
              <div className="cat-toggle-row" style={{ marginTop: 14 }}>
                {([['requiresBatch', 'يحتاج تشغيلة'], ['requiresExpiry', 'يحتاج تاريخ انتهاء'], ['requiresSerial', 'يحتاج رقم تسلسلي'], ['requiresWarranty', 'يحتاج ضمان']] as [keyof Product, string][]).map(([key, label]) => (
                  <label key={key} className={'cat-toggle' + (form[key] ? ' on' : '')}><input type="checkbox" checked={!!form[key]} onChange={(e) => setField(key, e.target.checked)} /> {label}</label>
                ))}
              </div>
            </div>
          </div>}

          {step === 5 && <div className="cat-section"><div className="cat-section-head"><div className="cat-sec-icon"><ShieldCheck size={16} /></div><div><h4>الامتثال الطبي</h4><p>بيانات التسجيل والترخيص والتصنيف — تُدخل صراحةً ولا تُستنتج تلقائياً.</p></div></div>
            <div className="cat-section-body"><div className="cat-fields">
              {field('registrationStatus', 'حالة التسجيل', { options: REG_STATUS })}
              {field('registrationNo', 'رقم التسجيل / الترخيص', { ltr: true })}
              {field('regulator', 'الجهة الرقابية', { placeholder: 'مثال: هيئة الدواء' })}
              {field('registrationExpiry', 'تاريخ انتهاء التسجيل', { type: 'date' })}
              {field('controlledSchedule', 'تصنيف المادة', { options: SCHEDULES })}
              {field('deviceClass', 'فئة الجهاز', { options: [['', '—'], ['I', 'I'], ['IIa', 'IIa'], ['IIb', 'IIb'], ['III', 'III'], ['IVD', 'IVD']] })}
              {field('udiDi', 'معرّف الجهاز UDI-DI', { ltr: true })}
              {field('warnings', 'تحذيرات الاستخدام', { type: 'textarea', wide: true })}
            </div>
              <div className="cat-toggle-row" style={{ marginTop: 14 }}>
                {([['rxRequired', 'يتطلب وصفة طبية'], ['leafletRequired', 'يتطلب نشرة دوائية معتمدة']] as [keyof Product, string][]).map(([key, label]) => (
                  <label key={key} className={'cat-toggle' + (form[key] ? ' on' : '')}><input type="checkbox" checked={!!form[key]} onChange={(e) => setField(key, e.target.checked)} /> {label}</label>
                ))}
              </div>
            </div>
          </div>}

          <div className="cat-editor-foot">
            {step > 0 && <button className="cat-btn ghost" onClick={() => setStep(step - 1)}>السابق</button>}
            {step < STEPS.length - 1 ? <button className="cat-btn primary" onClick={() => setStep(step + 1)}>التالي: {STEPS[step + 1].label} <ChevronLeft size={13} /></button>
              : <button className="cat-btn primary" disabled={busy} onClick={() => void saveProduct()}><Save size={14} /> حفظ الصنف</button>}
            <span className="cat-help">الخطوة {step + 1} من {STEPS.length}</span>
          </div>
        </div>

        <aside className="cat-editor-side"><div className="cat-preview">
          <div className="cat-preview-head"><Sparkles size={14} /> معاينة بطاقة المنتج</div>
          <div className="cat-preview-media" style={{ ['--m1' as any]: tone[0], ['--m2' as any]: tone[1], ['--mi' as any]: tone[2] }}>
            {form.image ? <img src={form.image} alt="معاينة" /> : <FormIcon size={64} strokeWidth={1} />}
          </div>
          <div className="cat-preview-body">
            <h4>{form.name || 'اسم الصنف'}</h4>
            <span className="cat-code">{form.sku || 'SKU'}</span>
            <div className="cat-preview-line"><span>التصنيف</span><b>{form.category || '—'}</b></div>
            <div className="cat-preview-line"><span>النوع</span><b>{KINDS.find(([v]) => v === form.kind)?.[1] || '—'}</b></div>
            <div className="cat-preview-line"><span>الوحدة</span><b>{form.unit || '—'}</b></div>
            <div className="cat-preview-line"><span>الألوان</span><b>{form.colors.join('، ') || '—'}</b></div>
            <div className="cat-preview-line"><span>المقاسات</span><b>{form.sizes.join('، ') || '—'}</b></div>
            <div className="cat-preview-line"><span>الأشكال</span><b>{form.shapes.join('، ') || '—'}</b></div>
            <div className="cat-preview-line"><span>مادة الصنع</span><b>{form.materials.join('، ') || '—'}</b></div>
            <div className="cat-preview-line"><span>وحدات فرعية</span><b>{form.units.filter((u) => u.code).map((u) => `${u.code} ×${u.conversion}`).join('، ') || '—'}</b></div>
            <div className="cat-preview-line"><span>المتاح</span><b className="cat-num">{Number(form.stock || 0).toLocaleString('ar')}</b></div>
            {form.description && <span className="cat-help">{form.description}</span>}
          </div>
          <div className="cat-preview-foot"><strong>{Number(form.price || 0).toLocaleString('ar')}</strong><span className="cat-badge ok">{form.currency}</span></div>
        </div></aside>
      </div>
    </div>}

    {tab === 'directories' && <div className="cat-panel">
      <div className="cat-panel-head"><div><h3>التصنيفات والخصائص</h3><p>مدخلات الكتالوج — قوائم الاختيار في نموذج الصنف تتحدث فوراً من هنا.</p></div><button className="cat-btn ghost sm" onClick={() => void load()}><RefreshCw size={13} /> تحديث</button></div>
      <div className="cat-dir-layout">
        <div className="cat-dir-tree">{Array.from(new Set(DIR_BRANCHES.map((b) => b.group))).map((group) => <React.Fragment key={group}>
          <div className="cat-dir-group">{group}</div>
          {DIR_BRANCHES.filter((b) => b.group === group).map((b) => <button key={b.key} className={'cat-dir-item' + (dirKind === b.key ? ' on' : '')} onClick={() => chooseDir(b.key)}>{b.label}<span>{(dirs[b.key] || []).length}</span></button>)}
        </React.Fragment>)}</div>
        <div className="cat-dir-panel">
          <div className="cat-dir-form">{dirBranch.fields.map((f) => <div className="cat-field" key={f.key}><label>{f.label}</label><input className="cat-input" value={String(dirForm[f.key] ?? '')} placeholder={f.label.replace(' *', '')} onChange={(e) => setDirForm({ ...dirForm, [f.key]: e.target.value })} /></div>)}
            <div className="cat-dir-actions"><button className="cat-btn primary sm" disabled={busy} onClick={() => void saveDir()}><Save size={12} /> {dirEdit ? 'حفظ التعديل' : 'إضافة مدخل'}</button>
              {dirEdit && <button className="cat-btn ghost sm" onClick={() => { setDirEdit(null); setDirForm({ code: '', name: '' }); }}>إلغاء</button>}</div>
          </div>
          <div className="cat-table-wrap" style={{ maxHeight: 480 }}><table className="cat-table"><thead><tr>{dirBranch.columns.map((c) => <th key={c}>{dirBranch.fields.find((f) => f.key === c)?.label || c}</th>)}<th>إجراءات</th></tr></thead><tbody>
            {dirRows.map((r) => <tr key={String(r.id)}>{dirBranch.columns.map((c) => <td key={c}>{String(r[c] ?? '—')}</td>)}<td><div className="cat-bulk" style={{ padding: 0, border: 0, background: 'transparent' }}>
              <button className="cat-btn sm ghost" onClick={() => { setDirForm(Object.fromEntries(dirBranch.fields.map((f) => [f.key, String(r[f.key] ?? '')]))); setDirEdit(String(r.id)); }}><Pencil size={12} /> تعديل</button>
              <button className="cat-btn sm danger" disabled={busy} onClick={() => void deleteDir(r)}><Trash2 size={12} /> حذف</button></div></td></tr>)}
            {!dirRows.length && <tr><td colSpan={dirBranch.columns.length + 1}>لا توجد مدخلات بعد — أضف أول مدخل من النموذج أعلاه.</td></tr>}
          </tbody></table></div>
        </div>
      </div>
    </div>}

    {tab === 'import' && <div className="cat-panel"><div className="cat-panel-pad">
      <div className="cat-note">الصق محتوى ملف CSV بالأعمدة: SKU، اسم الصنف، الاسم بالإنجليزية، المجموعة الرئيسية، سعر البيع، تكلفة الشراء، الكمية، الباركود. يمكن فحص الملف قبل الاعتماد لعرض المقبول والمرفوض.</div>
      <div className="cat-actions" style={{ margin: '12px 0' }}>
        <button className="cat-btn ghost" onClick={() => {
          const header = 'SKU,اسم الصنف,الاسم بالإنجليزية,المجموعة الرئيسية,سعر البيع,تكلفة الشراء,الكمية,الباركود\nNIT-GL-001,قفازات فحص نيتريل,Nitrile Gloves,مستلزمات الوقاية,8.5,5.2,100,6951234560012\n';
          const url = URL.createObjectURL(new Blob(['\ufeff' + header], { type: 'text/csv;charset=utf-8' }));
          const a = document.createElement('a'); a.href = url; a.download = 'mednova-products-template.csv'; a.click(); URL.revokeObjectURL(url);
        }}><Download size={14} /> تحميل قالب CSV</button>
        <label className="cat-btn ghost"><UploadCloud size={14} /> اختيار ملف<input type="file" accept=".csv,text/csv" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void f.text().then(setCsv); }} /></label>
        <button className="cat-btn ghost" disabled={busy} onClick={runPreview}><FileSpreadsheet size={14} /> فحص الملف</button>
        <button className="cat-btn primary" disabled={busy || !preview?.accepted?.length} onClick={() => void confirmImport()}>اعتماد الاستيراد</button>
      </div>
      <textarea className="cat-csv" dir="ltr" value={csv} onChange={(e) => setCsv(e.target.value)} placeholder="SKU,اسم الصنف,..." />
      {preview && <div className="cat-toast-inline" style={{ marginTop: 12 }}><CheckCircle2 size={15} /> {preview.accepted.length} صف مقبول · {preview.rejected} صف مرفوض {preview.rows.length ? `— ${preview.rows.length} صف إجمالاً` : ''}</div>}
      <div style={{ marginTop: 14 }}><button className="cat-btn ghost" onClick={() => void exportCsv()}><Download size={14} /> تصدير كل الأصناف</button></div>
    </div></div>}

    {tab === 'reports' && <div className="cat-panel">
      <div className="cat-panel-head"><div><h3>التقارير والتنبيهات</h3><p>{offline ? 'مؤشرات محسوبة من بيانات الكتالوج المحلية.' : 'بيانات التنبيهات من قاعدة البيانات.'}</p></div><button className="cat-btn ghost sm" onClick={() => void load()}><RefreshCw size={13} /> تحديث</button></div>
      <div className="cat-alert-grid">
        {[
          ['منخفض المخزون', stats.low, AlertCircle, '#fff3e4', '#c98317'],
          ['نفد المخزون', stats.out, Boxes, '#fdeeee', '#c44444'],
          ['أصناف نشطة', stats.active, CheckCircle2, '#eaf8f2', '#1f9d6b'],
          ['بدون باركود', products.filter((p) => !p.barcode).length, ScanLine, '#eaf1fb', '#3f7cb5'],
          ['تحتاج تشغيلة', products.filter((p) => p.requiresBatch).length, Layers, '#f0ecfb', '#6b54b5'],
        ].map(([label, value, Icon, bg, color]: any) => <div className="cat-alert" key={label}><div className="cat-stat-icon" style={{ background: bg, color }}><Icon size={17} /></div><div><b>{Number(value).toLocaleString('ar')}</b><span>{label}</span></div></div>)}
      </div>
      <div className="cat-report">
        <div className="cat-report-card"><h4>أصناف منخفضة المخزون</h4><div className="cat-table-wrap" style={{ maxHeight: 320 }}><table className="cat-table"><thead><tr><th>SKU</th><th>الصنف</th><th>المتاح</th></tr></thead><tbody>{products.filter((p) => p.stock > 0 && p.stock <= 20).slice(0, 30).map((p) => <tr key={p.id}><td className="cat-code">{p.sku}</td><td>{p.name}</td><td className="cat-num">{p.stock}</td></tr>)}</tbody></table></div></div>
        <div className="cat-report-card"><h4>أصناف نفدت</h4><div className="cat-table-wrap" style={{ maxHeight: 320 }}><table className="cat-table"><thead><tr><th>SKU</th><th>الصنف</th><th>المجموعة</th></tr></thead><tbody>{products.filter((p) => p.stock <= 0).slice(0, 30).map((p) => <tr key={p.id}><td className="cat-code">{p.sku}</td><td>{p.name}</td><td>{p.category}</td></tr>)}</tbody></table></div></div>
        <div className="cat-report-card"><h4>أصناف بدون باركود</h4><div className="cat-table-wrap" style={{ maxHeight: 320 }}><table className="cat-table"><thead><tr><th>SKU</th><th>الصنف</th><th>الحالة</th></tr></thead><tbody>{products.filter((p) => !p.barcode).slice(0, 30).map((p) => <tr key={p.id}><td className="cat-code">{p.sku}</td><td>{p.name}</td><td>{p.status}</td></tr>)}</tbody></table></div></div>
        <div className="cat-report-card"><h4>توزيع الأصناف حسب المجموعة</h4><div className="cat-table-wrap" style={{ maxHeight: 320 }}><table className="cat-table"><thead><tr><th>المجموعة</th><th>عدد الأصناف</th><th>القيمة</th></tr></thead><tbody>{categoryNames.map((c) => {
          const items = products.filter((p) => p.category === c);
          return <tr key={c}><td>{c}</td><td className="cat-num">{items.length}</td><td className="cat-num">{items.reduce((s, p) => s + p.price * p.stock, 0).toLocaleString('ar')}</td></tr>;
        })}</tbody></table></div></div>
      </div>
      {!offline && alerts && <div className="cat-note" style={{ margin: '0 14px 14px' }}>تنبيهات المخزون والصلاحية من الخادم: {alerts?.lowStock?.length || 0} منخفض المخزون · {alerts?.expiring?.length || 0} قريب الانتهاء · {alerts?.expired?.length || 0} منتهٍ.</div>}
    </div>}

    {tab === 'knowledge' && <div className="cat-panel"><div className="cat-panel-pad">
      <div className="cat-section-head"><h3>الإسناد والمراجعة (Tranche K)</h3><p>استخراج كيانات، تطبيع مصطلحات، اقتراح، استيراد نص، تأكيد جماعي، استدعاءات، شكاوى، إشارات سوق.</p></div>
      <div className="cat-form-grid">
        <label className="cat-field" style={{ gridColumn: '1 / -1' }}><span>اسم الصنف / نص</span><textarea className="cat-textarea" value={knowledgeText} onChange={(e) => setKnowledgeText(e.target.value)} placeholder="Paracetamol 500mg tablets" /></label>
      </div>
      <div className="cat-actions">
        <button className="cat-btn ghost" disabled={busy || !knowledgeText.trim()} onClick={async () => { setBusy(true); try { const d: any = await apiRequest('/api/db/extract-entities', { method: 'POST', body: { name: knowledgeText } }); setKnowledgeResult(d); } catch (e: any) { notify('تعذر الاستخراج: ' + e.message); } finally { setBusy(false); } }}><Sparkles size={14} /> استخراج كيانات</button>
        <button className="cat-btn ghost" disabled={busy || !knowledgeText.trim()} onClick={async () => { setBusy(true); try { const d: any = await apiRequest('/api/db/terms/normalize', { method: 'POST', body: { text: knowledgeText } }); setKnowledgeResult(d); } catch (e: any) { notify('تعذر التطبيع: ' + e.message); } finally { setBusy(false); } }}>تطبيع مصطلح</button>
        <button className="cat-btn ghost" disabled={busy || !knowledgeText.trim()} onClick={async () => { setBusy(true); try { const d: any = await apiRequest('/api/db/products/suggest-enhanced', { method: 'POST', body: { name: knowledgeText } }); setKnowledgeResult(d); } catch (e: any) { notify('تعذر الاقتراح: ' + e.message); } finally { setBusy(false); } }}>اقتراح (قاموس)</button>
      </div>
      {knowledgeResult && <pre className="cat-note" style={{ whiteSpace: 'pre-wrap', maxHeight: 220, overflow: 'auto' }}>{JSON.stringify(knowledgeResult, null, 2)}</pre>}

      <div className="cat-section-head" style={{ marginTop: 16 }}><h3>استيراد نص (CSV/TSV)</h3></div>
      <textarea className="cat-textarea" value={importText} onChange={(e) => setImportText(e.target.value)} placeholder="SKU,الاسم,..." style={{ minHeight: 80 }} />
      <div className="cat-actions">
        <button className="cat-btn ghost" disabled={busy || !importText.trim()} onClick={async () => { setBusy(true); try { const d: any = await apiRequest('/api/db/import/text', { method: 'POST', body: { text: importText, format: importText.includes('\\t') ? 'tsv' : 'csv' } }); setKnowledgeResult(d); notify('تم تحليل ' + d.rowCount + ' سطر'); } catch (e: any) { notify('تعذر التحليل: ' + e.message); } finally { setBusy(false); } }}><FileSpreadsheet size={14} /> تحليل</button>
      </div>

      <div className="cat-section-head" style={{ marginTop: 16 }}><h3>تأكيد جماعي (Bulk review)</h3><p>أدخل كل سطر: <code>productId:fieldCode</code></p></div>
      <textarea className="cat-textarea" value={bulkVerifyText} onChange={(e) => setBulkVerifyText(e.target.value)} placeholder="uuid:PACK" style={{ minHeight: 80 }} />
      <div className="cat-actions">
        <button className="cat-btn primary" disabled={busy || !bulkVerifyText.trim()} onClick={async () => { setBusy(true); try { const items = bulkVerifyText.split('\\n').map((l) => l.trim()).filter(Boolean).map((l) => { const [productId, fieldCode] = l.split(':'); return { productId, fieldCode }; }).filter((x) => x.productId && x.fieldCode); const d: any = await apiRequest('/api/db/profile-values/bulk-verify', { method: 'POST', body: { items, toStatus: 'confirmed', reason: 'bulk review' } }); setBulkVerifyResult(d); notify('تم تأكيد ' + d.updated + ' من ' + d.total); } catch (e: any) { notify('تعذر التأكيد: ' + e.message); } finally { setBusy(false); } }}>تأكيد جماعي</button>
      </div>
      {bulkVerifyResult && <p className="cat-note">تم تحديث {bulkVerifyResult.updated} من {bulkVerifyResult.total}</p>}

      <div className="cat-section-head" style={{ marginTop: 16 }}><h3>استدعاءات / شكاوى / إشارات سوق</h3></div>
      <div className="cat-report">
        <div className="cat-report-card"><h4>استدعاءات ({recalls.length})</h4><div className="cat-table-wrap" style={{ maxHeight: 200 }}><table className="cat-table"><thead><tr><th>الصنف</th><th>العنوان</th><th>الخطورة</th><th>الحالة</th></tr></thead><tbody>{recalls.length ? recalls.map((r: any) => <tr key={r.id}><td>{r.product_name}</td><td>{r.title}</td><td>{r.severity}</td><td>{r.status}</td></tr>) : <tr><td colSpan={4}>لا توجد</td></tr>}</tbody></table></div></div>
        <div className="cat-report-card"><h4>شكاوى ({complaints.length})</h4><div className="cat-table-wrap" style={{ maxHeight: 200 }}><table className="cat-table"><thead><tr><th>الصنف</th><th>القناة</th><th>الخطورة</th><th>الحالة</th></tr></thead><tbody>{complaints.length ? complaints.map((c: any) => <tr key={c.id}><td>{c.product_name}</td><td>{c.channel}</td><td>{c.severity}</td><td>{c.status}</td></tr>) : <tr><td colSpan={4}>لا توجد</td></tr>}</tbody></table></div></div>
        <div className="cat-report-card"><h4>إشارات السوق ({marketSignals.length})</h4><div className="cat-table-wrap" style={{ maxHeight: 200 }}><table className="cat-table"><thead><tr><th>الصنف</th><th>النوع</th><th>المصدر</th><th>القيمة</th></tr></thead><tbody>{marketSignals.length ? marketSignals.map((m: any) => <tr key={m.id}><td>{m.product_name || '—'}</td><td>{m.signal_type}</td><td>{m.source}</td><td>{m.value || '—'}</td></tr>) : <tr><td colSpan={4}>لا توجد</td></tr>}</tbody></table></div></div>
      </div>
      <p className="cat-note">عرض مصدر للزائر: GET /api/store/products/:id/sources (قيم confirmed/reviewed فقط مع دليلها).</p>
    </div></div>}

    {busy && <div className="cat-toast-inline"><RefreshCw size={14} /> جارٍ التنفيذ…</div>}
  </div>;
}

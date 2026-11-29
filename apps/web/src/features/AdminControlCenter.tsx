import React, { useEffect, useState } from 'react';
import {
  Activity, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, Copy, CreditCard, Eye, FileSpreadsheet, FileText, Image, Layers,
  LayoutDashboard, ListFilter, Menu, MessageSquare, Package, Pencil, Plus, RefreshCw, Save, Search,
  Send, Settings2, ShieldCheck, SlidersHorizontal, Star, Store, Trash2, Webhook, X,
} from 'lucide-react';
import { apiRequest } from '../api/client.mjs';
import ProductContentWorkspace from './ProductContentWorkspace';
import ProductBatchImportWorkspace from './ProductBatchImportWorkspace';
import StoreSupportWorkspace from './StoreSupportWorkspace';
import './controlCenter.css';

type Notify = (message: string) => void;
type Options = [string, string][];
type Field = {
  key: string;
  label: string;
  type?: 'text' | 'number' | 'checkbox' | 'select' | 'json';
  options?: Options | ((form: Record<string, any>) => Options);
  def?: any;
};
type CrudSpec = {
  key: string;
  title: string;
  note?: string;
  columns: string[];
  fields: Field[];
  load: () => Promise<any[]>;
  save: (form: any, editId: string | null) => Promise<any>;
  remove?: (row: any) => Promise<any>;
  rowMap?: (row: any) => any;
  bodyMap?: (form: any) => any;
  extra?: (row: any, reload: () => void) => React.ReactNode;
  editable?: boolean;
  readOnly?: boolean;
  upload?: boolean;
};

const moduleGroups: { group: string; items: { key: string; label: string; icon: React.ReactNode }[] }[] = [
  { group: 'نظرة عامة', items: [{ key: 'overview', label: 'لوحة التحكم', icon: <LayoutDashboard size={15} /> }] },
  { group: 'المتجر والواجهات', items: [
    { key: 'channels', label: 'قنوات البيع', icon: <Store size={15} /> },
    { key: 'pages', label: 'الصفحات والمحتوى', icon: <FileText size={15} /> },
    { key: 'menus', label: 'قوائم التنقل', icon: <Menu size={15} /> },
    { key: 'collections', label: 'مجموعات العرض', icon: <Layers size={15} /> },
    { key: 'media', label: 'مكتبة الوسائط', icon: <Image size={15} /> },
    { key: 'product-content', label: 'محتوى المنتج المتقدم', icon: <Layers size={15} /> },
    { key: 'store-support', label: 'خدمة ما بعد البيع', icon: <MessageSquare size={15} /> },
  ] },
  { group: 'البيانات والعرض', items: [
    { key: 'display', label: 'إعدادات العرض', icon: <SlidersHorizontal size={15} /> },
    { key: 'product-import', label: 'استيراد دفعات المنتجات', icon: <FileSpreadsheet size={15} /> },
    { key: 'facets', label: 'فلاتر البحث', icon: <ListFilter size={15} /> },
    { key: 'knowledge', label: 'قاعدة المعرفة الطبية', icon: <Package size={15} /> },
    { key: 'promo-metrics', label: 'قياس العروض', icon: <Activity size={15} /> },
  ] },
  { group: 'الامتثال الطبي', items: [
    { key: 'compliance', label: 'بوابة الامتثال', icon: <ShieldCheck size={15} /> },
    { key: 'documents', label: 'الوثائق والنشرات', icon: <FileText size={15} /> },
    { key: 'authorizations', label: 'تفويضات الصرف', icon: <ShieldCheck size={15} /> },
  ] },
  { group: 'النظام', items: [
    { key: 'settings', label: 'الإعدادات العامة', icon: <Settings2 size={15} /> },
    { key: 'permissions', label: 'الصلاحيات', icon: <ShieldCheck size={15} /> },
    { key: 'jobs', label: 'المهام والعمليات', icon: <Activity size={15} /> },
    { key: 'webhooks', label: 'الربوط الخارجية', icon: <Webhook size={15} /> },
    { key: 'enrichment', label: 'سجل الإثراء التلقائي', icon: <Activity size={15} /> },
    { key: 'reviews', label: 'مراجعات العملاء', icon: <Star size={15} /> },
    { key: 'payment-providers', label: 'مزودو الدفع', icon: <CreditCard size={15} /> },
    { key: 'payments', label: 'سجل المدفوعات', icon: <CreditCard size={15} /> },
  ] },
];

const searchTargets: Record<string, string> = {
  products: 'display', pages: 'pages', collections: 'collections', media: 'media', settings: 'settings', users: 'overview',
};
const blockTypes: Options = [
  ['hero', 'بانر رئيسي'], ['rich_text', 'نص'], ['product_grid', 'شبكة منتجات'],
  ['product_carousel', 'شريط منتجات'], ['category_grid', 'شبكة تصنيفات'], ['banner', 'بانر'],
  ['collection', 'مجموعة'], ['testimonials', 'آراء العملاء'], ['faq', 'أسئلة شائعة'],
  ['features', 'مميزات'], ['newsletter', 'نشرة بريدية'], ['spacer', 'فاصل'], ['custom_html', 'HTML مخصص'],
];
const pageTypes: Options = [
  ['home', 'رئيسية'], ['listing', 'قائمة منتجات'], ['product', 'صفحة صنف'], ['cart', 'سلة'],
  ['checkout', 'دفع'], ['account', 'حساب'], ['content', 'محتوى'], ['custom', 'مخصص'],
];
const menuLocations: Options = [['header', 'رئيسية'], ['footer', 'تذييل'], ['sidebar', 'جانبية'], ['mobile', 'جوال']];
const linkTypes: Options = [['url', 'رابط'], ['page', 'صفحة'], ['category', 'تصنيف'], ['product', 'صنف'], ['collection', 'مجموعة'], ['profile', 'بروفايل']];
const roleList = ['admin', 'accountant', 'warehouse', 'sales', 'buyer'];

const jsonText = (value: any) => value === null || value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
const tryJson = (value: any, fallback: any = {}) => {
  if (value === '' || value === null || value === undefined) return fallback;
  if (typeof value === 'object') return value;
  try { return JSON.parse(value); } catch { return value; }
};
const blankForm = (fields: Field[]): Record<string, any> => Object.fromEntries(fields.map((field) => [field.key,
  field.def !== undefined ? field.def : field.type === 'checkbox' ? false : field.type === 'json' ? '{}' : '']));
const readFileAsDataUrl = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result || ''));
  reader.onerror = () => reject(reader.error || new Error('FILE_READ_FAILED'));
  reader.readAsDataURL(file);
});

function CrudPanel({ spec, notify, reloadKey }: { spec: CrudSpec; notify: Notify; reloadKey: number }) {
  const [rows, setRows] = useState<any[]>([]);
  const [form, setForm] = useState<Record<string, any>>(() => blankForm(spec.fields));
  const [editId, setEditId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try { setRows(await spec.load()); }
    catch (e: any) { notify('تعذر التحميل: ' + e.message); }
  };
  useEffect(() => { void load(); }, [reloadKey]);

  const startEdit = (row: any) => {
    const mapped = spec.rowMap ? spec.rowMap(row) : row;
    setForm(Object.fromEntries(spec.fields.map((field) => {
      const value = mapped[field.key];
      return [field.key, field.type === 'json' ? jsonText(value) : field.type === 'checkbox' ? !!value : value ?? ''];
    })));
    setEditId(row.id ?? row.code ?? null);
    setError('');
  };
  const reset = () => { setForm(blankForm(spec.fields)); setEditId(null); setError(''); };

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const body = { ...form };
      for (const field of spec.fields) {
        if (field.type === 'json') body[field.key] = tryJson(form[field.key]);
        if (field.type === 'number') body[field.key] = form[field.key] === '' ? null : Number(form[field.key]);
      }
      await spec.save(spec.bodyMap ? spec.bodyMap(body) : body, editId);
      notify(editId ? 'تم التعديل بنجاح' : 'تمت الإضافة بنجاح');
      reset();
      await load();
    } catch (e: any) {
      setError(e.message);
      notify('تعذر الحفظ: ' + e.message);
    } finally { setBusy(false); }
  };

  const remove = async (row: any) => {
    if (!spec.remove || !window.confirm('هل تريد الحذف؟')) return;
    setBusy(true);
    try { await spec.remove(row); notify('تم الحذف'); await load(); }
    catch (e: any) { notify('تعذر الحذف: ' + e.message); }
    finally { setBusy(false); }
  };

  const upload = async (file: File) => {
    setBusy(true);
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const result: any = await apiRequest('/api/db/uploads', {
        method: 'POST', body: { fileName: file.name, dataUrl },
      });
      setForm((current) => ({ ...current, fileName: file.name, url: result.item.url, mimeType: file.type }));
      notify('تم رفع الصورة — أضف بياناتها الآن');
    } catch (e: any) { notify('تعذر رفع الصورة: ' + e.message); }
    finally { setBusy(false); }
  };

  const cell = (row: any, col: string) => {
    const value = row[col];
    if (value === null || value === undefined || value === '') return '—';
    if (typeof value === 'object' || Array.isArray(value)) return JSON.stringify(value);
    if (typeof value === 'boolean') return value ? 'نعم' : 'لا';
    const text = String(value);
    return text.length > 70 ? text.slice(0, 70) + '…' : text;
  };

  return <div className="ac-crud">
    <div className="ac-panel-head">
      <div><h4>{spec.title}</h4>{spec.note && <p className="muted">{spec.note}</p>}</div>
      <button className="ghost" onClick={() => { reset(); void load(); }}><RefreshCw size={13} /> تحديث</button>
    </div>
    {!spec.readOnly && <div className="ac-form-grid">
      {spec.fields.map((field) => {
        const options = typeof field.options === 'function' ? field.options(form) : field.options || [];
        return <label key={field.key} className={field.type === 'json' ? 'wide' : ''}>{field.label}
          {field.type === 'checkbox'
            ? <input type="checkbox" checked={!!form[field.key]} onChange={(e) => setForm({ ...form, [field.key]: e.target.checked })} />
            : field.type === 'select'
              ? <select value={form[field.key] ?? ''} onChange={(e) => setForm({ ...form, [field.key]: e.target.value })}>
                <option value="">—</option>{options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
              : field.type === 'json'
                ? <textarea rows={2} dir="ltr" value={jsonText(form[field.key])} onChange={(e) => setForm({ ...form, [field.key]: e.target.value })} />
                : <input type={field.type === 'number' ? 'number' : 'text'} value={form[field.key] ?? ''}
                  onChange={(e) => setForm({ ...form, [field.key]: e.target.value })} />}
        </label>;
      })}
      {spec.upload && <label className="wide">رفع صورة جديدة
        <input className="ac-file" type="file" accept="image/png,image/jpeg,image/webp,image/gif"
          onChange={(e) => { const file = e.target.files?.[0]; if (file) void upload(file); }} />
      </label>}
      <div className="ac-form-actions">
        <button className="primary" disabled={busy} onClick={() => void save()}><Save size={13} /> {editId ? 'حفظ التعديل' : 'إضافة'}</button>
        {editId && <button className="ghost" onClick={reset}><X size={13} /> إلغاء</button>}
      </div>
    </div>}
    {error && <div className="ac-error">{error}</div>}
    <div className="ac-table-wrap"><table className="ac-table">
      <thead><tr>{spec.columns.map((col) => <th key={col}>{col}</th>)}<th>إجراءات</th></tr></thead>
      <tbody>{rows.map((row, index) => <tr key={row.id || index}>
        {spec.columns.map((col) => <td key={col}>{cell(row, col)}</td>)}
        <td className="ac-row-actions">
          {spec.editable !== false && <button title="تعديل" onClick={() => startEdit(row)}><Pencil size={13} /></button>}
          {spec.extra?.(row, () => void load())}
          {spec.remove && <button title="حذف" onClick={() => void remove(row)}><Trash2 size={13} /></button>}
        </td>
      </tr>)}{!rows.length && <tr><td colSpan={spec.columns.length + 1} className="muted">لا توجد بيانات</td></tr>}</tbody>
    </table></div>
  </div>;
}

export default function AdminControlCenter({ notify }: { notify: Notify }) {
  const [module, setModule] = useState('overview');
  const [reloadKey, setReloadKey] = useState(0);
  const [overview, setOverview] = useState<any>(null);
  const [contract, setContract] = useState<any>(null);
  const [settings, setSettings] = useState<any[]>([]);
  const [settingsDraft, setSettingsDraft] = useState<Record<string, any>>({});
  const [channels, setChannels] = useState<any[]>([]);
  const [profiles, setProfiles] = useState<any[]>([]);
  const [pages, setPages] = useState<any[]>([]);
  const [pageDetail, setPageDetail] = useState<any>(null);
  const [pageForm, setPageForm] = useState<any>(blankForm([]));
  const [blockForm, setBlockForm] = useState<any>({ blockType: 'hero', code: '', title: '', config: '{}', dataSource: '{}', visible: true, sortOrder: 0 });
  const [editBlockId, setEditBlockId] = useState<string | null>(null);
  const [menus, setMenus] = useState<any[]>([]);
  const [selectedMenu, setSelectedMenu] = useState('');
  const [menuForm, setMenuForm] = useState<any>({ code: '', name: '', location: 'header', channelId: '', active: true, sortOrder: 0 });
  const [itemForm, setItemForm] = useState<any>({ label: '', labelEn: '', linkType: 'url', linkValue: '', parentId: '', icon: '', visible: true, sortOrder: 0 });
  const [editItemId, setEditItemId] = useState<string | null>(null);
  const [permMatrix, setPermMatrix] = useState<any>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [picker, setPicker] = useState<{ id: string; name: string; products: any[]; selected: string[] } | null>(null);
  const [pickerQuery, setPickerQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [promoMetrics, setPromoMetrics] = useState<any>(null);

  const bump = () => setReloadKey((value) => value + 1);

  useEffect(() => {
    void apiRequest('/api/admin/overview').then((data: any) => setOverview(data)).catch(() => {});
    void apiRequest('/api/admin/store-contract').then((data: any) => setContract(data)).catch(() => {});
    void apiRequest('/api/admin/channels').then((data: any) => setChannels(data.items || [])).catch(() => {});
    void apiRequest('/api/db/product-profiles').then((data: any) => setProfiles(data.profiles || [])).catch(() => {});
  }, [reloadKey]);

  useEffect(() => {
    if (module === 'settings') void apiRequest('/api/admin/settings').then((data: any) => {
      setSettings(data.items || []);
      setSettingsDraft(Object.fromEntries((data.items || []).map((item: any) => {
        const value = item.value;
        const text = typeof value === 'object' ? JSON.stringify(value) : String(value ?? '');
        return [item.key, {
          value: item.value_type === 'boolean' ? value === true || text === 'true' : text,
          publicVisible: item.public_visible === true || item.public_visible === 'true',
        }];
      })));
    }).catch(() => {});
    if (module === 'pages') void apiRequest('/api/admin/pages').then((data: any) => setPages(data.items || [])).catch(() => {});
    if (module === 'promo-metrics') void apiRequest('/api/admin/promo-metrics?days=30').then((data: any) => setPromoMetrics(data)).catch(() => setPromoMetrics(null));
    if (module === 'menus') void apiRequest('/api/admin/menus').then((data: any) => {
      setMenus(data.items || []);
      setSelectedMenu((current) => current || data.items?.[0]?.id || '');
    }).catch(() => {});
    if (module === 'permissions') void apiRequest('/api/admin/permissions').then((data: any) => setPermMatrix(data.matrix)).catch(() => {});
  }, [module, reloadKey]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        (document.getElementById('ac-global-search') as HTMLInputElement | null)?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const globalSearch = async () => {
    if (searchQuery.trim().length < 2) return;
    try {
      const result: any = await apiRequest(`/api/admin/search?q=${encodeURIComponent(searchQuery)}`);
      setSearchResults(result.groups || []);
    } catch (e: any) { notify('تعذر البحث: ' + e.message); }
  };

  const saveSettings = async () => {
    setBusy(true);
    try {
      const values: Record<string, any> = {};
      const flags: Record<string, boolean> = {};
      for (const item of settings) {
        const draft = settingsDraft[item.key] ?? {};
        const value = typeof draft === 'object' && draft !== null ? draft.value : draft;
        values[item.key] = item.value_type === 'boolean' ? !!value
          : item.value_type === 'number' ? Number(value || 0)
            : item.value_type === 'json' ? tryJson(value) : value;
        flags[item.key] = typeof draft === 'object' && draft !== null
          ? !!draft.publicVisible : item.public_visible === true;
      }
      await apiRequest('/api/admin/settings/bulk', { method: 'POST', body: { values } });
      // Bulk saves values only; visibility flags are audited individually.
      for (const item of settings) {
        if (flags[item.key] !== (item.public_visible === true)) {
          await apiRequest(`/api/admin/settings/${encodeURIComponent(item.key)}`, {
            method: 'PUT', body: { publicVisible: flags[item.key] },
          });
        }
      }
      notify('تم حفظ الإعدادات العامة');
      bump();
    } catch (e: any) { notify('تعذر حفظ الإعدادات: ' + e.message); }
    finally { setBusy(false); }
  };

  const openPage = async (id: string) => {
    try {
      const data: any = await apiRequest(`/api/admin/pages/${id}`);
      setPageDetail(data);
      setPageForm({
        code: data.page.code, slug: data.page.slug, title: data.page.title, titleEn: data.page.title_en || '',
        pageType: data.page.page_type, channelId: data.page.channel_id || '',
        seo: jsonText(data.page.seo), settings: jsonText(data.page.settings),
      });
    } catch (e: any) { notify('تعذر تحميل الصفحة: ' + e.message); }
  };
  const savePage = async () => {
    setBusy(true);
    try {
      const result: any = await apiRequest('/api/admin/pages', { method: 'POST', body: {
        code: pageForm.code, slug: pageForm.slug, title: pageForm.title, titleEn: pageForm.titleEn || undefined,
        pageType: pageForm.pageType || 'custom', channelId: pageForm.channelId || null,
        seo: tryJson(pageForm.seo, {}), settings: tryJson(pageForm.settings, {}),
      } });
      notify('تم حفظ الصفحة');
      bump();
      await openPage(result.item.id);
    } catch (e: any) { notify('تعذر حفظ الصفحة: ' + e.message); }
    finally { setBusy(false); }
  };
  const pageAction = async (action: string) => {
    if (!pageDetail) return;
    setBusy(true);
    try {
      const result: any = await apiRequest(`/api/admin/pages/${pageDetail.page.id}/${action}`, { method: 'POST', body: {} });
      const labels: Record<string, string> = { publish: 'تم نشر الصفحة', unpublish: 'تم إلغاء النشر', duplicate: 'تم إنشاء نسخة' };
      if (action === 'preview') { setContract((current: any) => ({ ...current, preview: result })); notify(`رابط المعاينة: ${result.url}`); }
      else { notify(labels[action] || 'تم تنفيذ العملية'); bump(); await openPage((result.item || result.page).id); }
    } catch (e: any) { notify('تعذر تنفيذ العملية: ' + e.message); }
    finally { setBusy(false); }
  };
  const saveBlock = async () => {
    if (!pageDetail) return;
    setBusy(true);
    try {
      const body = {
        blockType: blockForm.blockType, code: blockForm.code || undefined, title: blockForm.title || undefined,
        config: tryJson(blockForm.config, {}), dataSource: tryJson(blockForm.dataSource, {}),
        visible: !!blockForm.visible, sortOrder: Number(blockForm.sortOrder) || 0,
      };
      if (editBlockId) await apiRequest(`/api/admin/page-blocks/${editBlockId}`, { method: 'PATCH', body });
      else await apiRequest(`/api/admin/pages/${pageDetail.page.id}/blocks`, { method: 'POST', body });
      notify(editBlockId ? 'تم تعديل القسم' : 'تمت إضافة القسم');
      setEditBlockId(null);
      setBlockForm({ blockType: 'hero', code: '', title: '', config: '{}', dataSource: '{}', visible: true, sortOrder: 0 });
      await openPage(pageDetail.page.id);
      bump();
    } catch (e: any) { notify('تعذر حفظ القسم: ' + e.message); }
    finally { setBusy(false); }
  };
  const reorderBlocks = async (ids: string[]) => {
    if (!pageDetail) return;
    try {
      await apiRequest(`/api/admin/pages/${pageDetail.page.id}/blocks/reorder`, { method: 'POST', body: { ids } });
      await openPage(pageDetail.page.id);
    } catch (e: any) { notify('تعذر ترتيب الأقسام: ' + e.message); }
  };
  const moveBlock = async (index: number, direction: -1 | 1) => {
    if (!pageDetail) return;
    const ids: string[] = pageDetail.blocks.map((block: any) => block.id);
    const target = index + direction;
    if (target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target], ids[index]];
    await reorderBlocks(ids);
  };
  const deleteBlock = async (id: string) => {
    if (!pageDetail || !window.confirm('حذف القسم؟')) return;
    try {
      await apiRequest(`/api/admin/page-blocks/${id}`, { method: 'DELETE' });
      await openPage(pageDetail.page.id);
      bump();
    } catch (e: any) { notify('تعذر حذف القسم: ' + e.message); }
  };

  const saveMenu = async () => {
    try {
      await apiRequest('/api/admin/menus', { method: 'POST', body: {
        ...menuForm, channelId: menuForm.channelId || null, sortOrder: Number(menuForm.sortOrder) || 0,
      } });
      notify('تم حفظ القائمة');
      setMenuForm({ code: '', name: '', location: 'header', channelId: '', active: true, sortOrder: 0 });
      bump();
    } catch (e: any) { notify('تعذر حفظ القائمة: ' + e.message); }
  };
  const refreshMenus = async () => { const data: any = await apiRequest('/api/admin/menus'); setMenus(data.items || []); };
  const saveMenuItem = async () => {
    if (!selectedMenu) return;
    try {
      const body: any = { ...itemForm, parentId: itemForm.parentId || null, sortOrder: Number(itemForm.sortOrder) || 0 };
      if (editItemId) await apiRequest(`/api/admin/menu-items/${editItemId}`, { method: 'PATCH', body });
      else await apiRequest(`/api/admin/menus/${selectedMenu}/items`, { method: 'POST', body });
      notify('تم حفظ عنصر القائمة');
      setEditItemId(null);
      setItemForm({ label: '', labelEn: '', linkType: 'url', linkValue: '', parentId: '', icon: '', visible: true, sortOrder: 0 });
      await refreshMenus();
    } catch (e: any) { notify('تعذر حفظ العنصر: ' + e.message); }
  };
  const togglePermission = async (permissionModule: string, action: string, role: string, allowed: boolean) => {
    try {
      await apiRequest(`/api/admin/permissions/${role}`, { method: 'PUT', body: { module: permissionModule, action, allowed } });
      setPermMatrix((matrix: any) => ({
        ...matrix,
        [permissionModule]: { ...matrix[permissionModule], [action]: { ...matrix[permissionModule][action], [role]: allowed } },
      }));
    } catch (e: any) { notify('تعذر تعديل الصلاحية: ' + e.message); }
  };

  const openPicker = async (row: any) => {
    try {
      const [catalog, attached] = await Promise.all([
        apiRequest('/api/db/reports/catalog?limit=1000'),
        apiRequest(`/api/admin/collections/${row.id}/products`),
      ]);
      const seen = new Set<string>();
      const products = (catalog.items || []).filter((item: any) => {
        const id = String(item.product_id || item.id);
        if (seen.has(id)) return false;
        seen.add(id);
        return true;
      });
      setPicker({ id: row.id, name: row.name, products, selected: (attached.items || []).map((item: any) => String(item.id)) });
      setPickerQuery('');
    } catch (e: any) { notify('تعذر تحميل منتجات المجموعة: ' + e.message); }
  };
  const savePicker = async () => {
    if (!picker) return;
    setBusy(true);
    try {
      await apiRequest(`/api/admin/collections/${picker.id}/products`, {
        method: 'POST', body: { productIds: picker.selected, mode: 'replace' },
      });
      notify(`تم حفظ ${picker.selected.length} منتج في المجموعة`);
      setPicker(null);
      bump();
    } catch (e: any) { notify('تعذر حفظ منتجات المجموعة: ' + e.message); }
    finally { setBusy(false); }
  };

  const channelOptions: Options = channels.map((channel) => [channel.id, channel.name]);
  const profileOptions: Options = profiles.map((profile) => [profile.id, profile.name]);
  const displayFieldOptions = (form: Record<string, any>): Options => {
    const profile = profiles.find((item) => item.id === form.profileId);
    return (profile?.fields || []).map((field: any) => [field.code, field.label || field.code]);
  };
  const profileCodeOptions: Options = profiles.map((profile) => [profile.code, profile.name]);

  const specs: Record<string, CrudSpec> = {
    channels: {
      key: 'channels', title: 'قنوات البيع', note: 'لكل قناة عملتها ولغتها وإعداداتها؛ المتجر يقرأ إعدادات القناة المختارة.',
      columns: ['code', 'name', 'kind', 'currency', 'active'],
      fields: [
        { key: 'code', label: 'الرمز *' }, { key: 'name', label: 'الاسم *' }, { key: 'nameEn', label: 'الاسم بالإنجليزية' },
        { key: 'kind', label: 'النوع', type: 'select', def: 'web', options: [['web', 'متجر ويب'], ['b2b', 'بوابة عملاء'], ['mobile', 'تطبيق'], ['pos', 'نقطة بيع'], ['marketplace', 'سوق']] },
        { key: 'currency', label: 'العملة', def: 'YER' }, { key: 'locale', label: 'اللغة', def: 'ar' }, { key: 'domain', label: 'النطاق' },
        { key: 'active', label: 'مفعّلة', type: 'checkbox', def: true },
        { key: 'settings', label: 'إعدادات إضافية (JSON)', type: 'json', def: '{}' },
      ],
      load: async () => (await apiRequest('/api/admin/channels')).items,
      save: (form, id) => id ? apiRequest(`/api/admin/channels/${id}`, { method: 'PATCH', body: form }) : apiRequest('/api/admin/channels', { method: 'POST', body: form }),
      remove: (row) => apiRequest(`/api/admin/channels/${row.id}`, { method: 'DELETE' }),
    },
    collections: {
      key: 'collections', title: 'مجموعات العرض', note: 'المجموعات اليدوية تُملأ بالمنتجات، والذكية تُبنى من قواعد البروفايل والخصائص.',
      columns: ['code', 'name', 'kind', 'product_count', 'active'],
      fields: [
        { key: 'code', label: 'الرمز *' }, { key: 'name', label: 'الاسم *' }, { key: 'nameEn', label: 'بالإنجليزية' },
        { key: 'kind', label: 'النوع', type: 'select', def: 'manual', options: [['manual', 'يدوية'], ['smart', 'ذكية']] },
        { key: 'channelId', label: 'القناة', type: 'select', options: channelOptions },
        { key: 'sortOrder', label: 'الترتيب', type: 'number', def: 0 },
        { key: 'active', label: 'مفعّلة', type: 'checkbox', def: true },
        { key: 'rules', label: 'القواعد (JSON)', type: 'json', def: '{}' },
      ],
      load: async () => (await apiRequest('/api/admin/collections')).items,
      save: (form, id) => id ? apiRequest(`/api/admin/collections/${id}`, { method: 'PATCH', body: form }) : apiRequest('/api/admin/collections', { method: 'POST', body: form }),
      remove: (row) => apiRequest(`/api/admin/collections/${row.id}`, { method: 'DELETE' }),
      extra: (row) => <button title="إدارة منتجات المجموعة" onClick={() => void openPicker(row)}><Package size={13} /></button>,
    },
    media: {
      key: 'media', title: 'مكتبة الوسائط', note: 'ارفع الصورة من هنا أو من تبويب الأصناف، ثم استخدم مسارها في الصفحات والمنتجات.',
      columns: ['file_name', 'title', 'folder', 'alt_text'],
      fields: [
        { key: 'fileName', label: 'اسم الملف *' }, { key: 'url', label: 'المسار/الرابط *' },
        { key: 'title', label: 'العنوان' }, { key: 'altText', label: 'النص البديل' },
        { key: 'folder', label: 'المجلد', def: 'general' }, { key: 'mimeType', label: 'نوع الملف' },
      ],
      rowMap: (row) => ({ ...row, fileName: row.file_name, altText: row.alt_text, mimeType: row.mime_type }),
      load: async () => (await apiRequest('/api/admin/media')).items,
      save: (form, id) => id ? apiRequest(`/api/admin/media/${id}`, { method: 'PATCH', body: form }) : apiRequest('/api/admin/media', { method: 'POST', body: form }),
      remove: (row) => apiRequest(`/api/admin/media/${row.id}`, { method: 'DELETE' }),
      upload: true,
    },
    display: {
      key: 'display', title: 'إعدادات عرض حقول البروفايل', note: 'تحكّم في تسمية كل حقل وترتيبه وظهوره وقسمه لكل قناة — بدون تعديل كود.',
      columns: ['profile_name', 'field_code', 'channel_name', 'label', 'visible', 'sort_order'],
      fields: [
        { key: 'profileId', label: 'البروفايل *', type: 'select', options: profileOptions },
        { key: 'fieldCode', label: 'الحقل *', type: 'select', options: displayFieldOptions },
        { key: 'channelId', label: 'القناة', type: 'select', options: [['', 'عامة (كل القنوات)'], ...channelOptions] },
        { key: 'label', label: 'التسمية المعروضة' }, { key: 'section', label: 'قسم العرض' },
        { key: 'component', label: 'مكوّن العرض' }, { key: 'sortOrder', label: 'الترتيب', type: 'number', def: 0 },
        { key: 'visible', label: 'ظاهر', type: 'checkbox', def: true }, { key: 'required', label: 'مطلوب', type: 'checkbox' },
        { key: 'config', label: 'إعدادات (JSON)', type: 'json', def: '{}' },
      ],
      rowMap: (row) => ({ ...row, sortOrder: row.sort_order }),
      bodyMap: (form) => ({ ...form, channelId: form.channelId || null, sortOrder: Number(form.sortOrder) || 0 }),
      load: async () => (await apiRequest('/api/admin/profile-overrides')).items,
      save: (form, id) => id ? apiRequest(`/api/admin/profile-overrides/${id}`, { method: 'PATCH', body: form }) : apiRequest('/api/admin/profile-overrides', { method: 'POST', body: form }),
      remove: (row) => apiRequest(`/api/admin/profile-overrides/${row.id}`, { method: 'DELETE' }),
    },
    facets: {
      key: 'facets', title: 'فلاتر البحث', note: 'تظهر هذه الحقول كخيارات تصفية في صفحة المنتجات لكل قناة.',
      columns: ['field_code', 'label', 'profile_code', 'input_type', 'visible', 'sort_order'],
      fields: [
        { key: 'fieldCode', label: 'رمز الحقل *' }, { key: 'label', label: 'التسمية' },
        { key: 'profileCode', label: 'البروفايل', type: 'select', options: profileCodeOptions },
        { key: 'channelId', label: 'القناة', type: 'select', options: channelOptions },
        { key: 'inputType', label: 'نوع الإدخال', def: 'select' }, { key: 'sortOrder', label: 'الترتيب', type: 'number', def: 0 },
        { key: 'multiple', label: 'اختيار متعدد', type: 'checkbox' }, { key: 'visible', label: 'ظاهر', type: 'checkbox', def: true },
      ],
      rowMap: (row) => ({ ...row, sortOrder: row.sort_order }),
      bodyMap: (form) => ({ ...form, channelId: form.channelId || null, profileCode: form.profileCode || null, sortOrder: Number(form.sortOrder) || 0 }),
      load: async () => (await apiRequest('/api/admin/facets')).items,
      save: (form, id) => id ? apiRequest(`/api/admin/facets/${id}`, { method: 'PATCH', body: form }) : apiRequest('/api/admin/facets', { method: 'POST', body: form }),
      remove: (row) => apiRequest(`/api/admin/facets/${row.id}`, { method: 'DELETE' }),
    },
    knowledge: {
      key: 'knowledge', title: 'قاعدة المعرفة الطبية', note: 'مدخلات محلية منسّقة تُقترح تلقائياً عند كتابة اسم الصنف؛ كل مقترح قابل للإضافة والتعديل والحذف، ولا يتجاوز قواعد الأمان.',
      columns: ['code', 'canonicalName', 'profileCode', 'confidence', 'active'],
      fields: [
        { key: 'code', label: 'الكود *' }, { key: 'canonicalName', label: 'الاسم المعياري *' },
        { key: 'canonicalNameEn', label: 'الاسم بالإنجليزية' },
        { key: 'aliases', label: 'الأسماء والمرادفات (JSON مصفوفة)', type: 'json', def: '[]' },
        { key: 'profileCode', label: 'بروفايل الصنف', type: 'select', options: profileCodeOptions },
        { key: 'productType', label: 'نوع المنتج', type: 'select', options: [
          ['medicine', 'دواء'], ['consumable', 'مستهلك طبي'], ['device', 'جهاز طبي'],
          ['asset', 'أصل ثابت'], ['accessory', 'ملحق'], ['measure', 'أداة قياس'], ['service', 'خدمة'],
        ] },
        { key: 'baseFields', label: 'قواعد الأمان والوصف (JSON)', type: 'json', def: '{}' },
        { key: 'profileValues', label: 'قيم خصائص البروفايل (JSON)', type: 'json', def: '{}' },
        { key: 'attributes', label: 'خصائص إضافية (JSON مصفوفة)', type: 'json', def: '[]' },
        { key: 'confidence', label: 'درجة الثقة', type: 'number', def: 0.9 },
        { key: 'source', label: 'المصدر', def: 'local_curated' },
        { key: 'active', label: 'مفعّلة', type: 'checkbox', def: true },
      ],
      // Empty optional selects arrive as '' from the form; the API enum/nullable
      // fields require null instead (an empty productType fails validation).
      bodyMap: (form) => ({
        ...form,
        canonicalNameEn: form.canonicalNameEn || null,
        profileCode: form.profileCode || null,
        productType: form.productType || null,
      }),
      load: async () => (await apiRequest('/api/admin/product-knowledge?active=false')).items,
      save: (form, id) => id ? apiRequest(`/api/admin/product-knowledge/${id}`, { method: 'PATCH', body: form }) : apiRequest('/api/admin/product-knowledge', { method: 'POST', body: form }),
      remove: (row) => apiRequest(`/api/admin/product-knowledge/${row.id}`, { method: 'DELETE' }),
    },
    enrichment: {
      key: 'enrichment', title: 'سجل الإثراء التلقائي', note: 'كل اقتراح تم اعتماده أو تجاهله موثّق باسم الصنف والبروفايل والمستخدم والوقت.',
      columns: ['inputName', 'matchedCode', 'status', 'createdAt'],
      fields: [],
      readOnly: true, editable: false,
      load: async () => (await apiRequest('/api/admin/product-enrichment/runs')).items,
      save: async () => undefined,
      extra: (row, reload) => row.status === 'suggested'
        ? <>
            <button title="اعتماد" onClick={() => void apiRequest(`/api/admin/product-enrichment/runs/${row.id}/resolve`, { method: 'POST', body: { status: 'accepted' } }).then(reload).catch((e: any) => notify('تعذر الاعتماد: ' + e.message))}><Check size={13} /></button>
            <button title="تجاهل" onClick={() => void apiRequest(`/api/admin/product-enrichment/runs/${row.id}/resolve`, { method: 'POST', body: { status: 'dismissed' } }).then(reload).catch((e: any) => notify('تعذر التجاهل: ' + e.message))}><X size={13} /></button>
          </>
        : null,
    },
    compliance: {
      key: 'compliance', title: 'بوابة الامتثال الطبي',
      note: 'الأصناف التي تحتاج قراراً تنظيمياً: تسجيل منتهٍ أو رخصة مصنع غير سارية أو نشرة دوائية مفقودة أو انحراف حراري غير محسوم. أي قرار هنا موثّق ولا يغيّر قواعد FEFO أو المخزون.',
      columns: ['sku', 'name', 'reasons', 'registration_status', 'license_status', 'open_excursions'],
      fields: [], readOnly: true, editable: false,
      load: async () => (await apiRequest('/api/admin/compliance/queue')).items,
      save: async () => undefined,
      extra: (row, reload) => <>
        <button title="تحقق من التسجيل" onClick={() => void apiRequest(`/api/admin/compliance/products/${row.id}/verify-registration`, { method: 'POST', body: { status: 'verified' } }).then(reload).catch((e: any) => notify('تعذر التحقق: ' + e.message))}><Check size={13} /></button>
        <button title="رفض التسجيل" onClick={() => void apiRequest(`/api/admin/compliance/products/${row.id}/verify-registration`, { method: 'POST', body: { status: 'rejected' } }).then(reload).catch((e: any) => notify('تعذر الرفض: ' + e.message))}><X size={13} /></button>
      </>,
    },
    documents: {
      key: 'documents', title: 'الوثائق والنشرات المعتمدة',
      note: 'النسخ المعتمدة فقط التي تُعلَّم للعامة تظهر في صفحة المنتج. المسودة والمرفوضة تبقى في قائمة المراجعة.',
      columns: ['product_name', 'doc_type', 'language', 'version', 'approval_status'],
      fields: [], readOnly: true, editable: false,
      load: async () => (await apiRequest('/api/admin/compliance/documents')).items,
      save: async () => undefined,
      extra: (row, reload) => <>
        <button title="اعتماد ونشر" onClick={() => void apiRequest(`/api/admin/compliance/documents/${row.id}`, { method: 'PATCH', body: { approvalStatus: 'approved', publicVisible: true } }).then(reload).catch((e: any) => notify('تعذر الاعتماد: ' + e.message))}><Check size={13} /></button>
        <button title="رفض" onClick={() => void apiRequest(`/api/admin/compliance/documents/${row.id}`, { method: 'PATCH', body: { approvalStatus: 'rejected', publicVisible: false } }).then(reload).catch((e: any) => notify('تعذر الرفض: ' + e.message))}><X size={13} /></button>
      </>,
    },
    authorizations: {
      key: 'authorizations', title: 'تفويضات صرف الأدوية المقيدة',
      note: 'لا يُطلب دواء بوصفة أو مادة مقيدة دون تفويض معتمد. التفويض موثّق، محدد بوقت، ويُعاد فحصه عند تأكيد الطلب.',
      columns: ['product_name', 'authorization_ref', 'prescriber', 'decision', 'created_at'],
      fields: [
        { key: 'productId', label: 'معرّف الصنف *' },
        { key: 'authorizationRef', label: 'رقم التفويض *' },
        { key: 'prescriber', label: 'الطبيب المصفّح' },
        { key: 'patientRef', label: 'رقم المريض/الملف' },
        { key: 'expiresAt', label: 'ينتهي في (ISO)' },
      ],
      editable: false,
      bodyMap: (form) => ({ productId: form.productId, authorizationRef: form.authorizationRef,
        prescriber: form.prescriber || null, patientRef: form.patientRef || null, expiresAt: form.expiresAt || null }),
      load: async () => (await apiRequest('/api/admin/compliance/authorizations')).items,
      save: (form) => apiRequest('/api/admin/compliance/authorizations', { method: 'POST', body: form }),
      extra: (row, reload) => <>
        <button title="اعتماد" onClick={() => void apiRequest(`/api/admin/compliance/authorizations/${row.id}/decision`, { method: 'POST', body: { decision: 'approved' } }).then(reload).catch((e: any) => notify('تعذر الاعتماد: ' + e.message))}><Check size={13} /></button>
        <button title="رفض" onClick={() => void apiRequest(`/api/admin/compliance/authorizations/${row.id}/decision`, { method: 'POST', body: { decision: 'rejected' } }).then(reload).catch((e: any) => notify('تعذر الرفض: ' + e.message))}><X size={13} /></button>
      </>,
    },
    jobs: {
      key: 'jobs', title: 'المهام والعمليات', note: 'سجل العمليات الخلفية (استيراد، فهرسة، معالجة صور) وحالتها.',
      columns: ['kind', 'status', 'attempts', 'created_at'],
      fields: [
        { key: 'kind', label: 'نوع المهمة *' }, { key: 'runAt', label: 'موعد التنفيذ' },
        { key: 'payload', label: 'البيانات (JSON)', type: 'json', def: '{}' },
      ],
      editable: false,
      load: async () => (await apiRequest('/api/admin/jobs')).items,
      save: (form) => apiRequest('/api/admin/jobs', { method: 'POST', body: form }),
      extra: (row, reload) => row.status === 'queued'
        ? <button title="إلغاء المهمة" onClick={() => void apiRequest(`/api/admin/jobs/${row.id}`, { method: 'PATCH', body: { status: 'cancelled' } }).then(reload).catch((e: any) => notify('تعذر الإلغاء: ' + e.message))}><X size={13} /></button>
        : null,
    },
    webhooks: {
      key: 'webhooks', title: 'الربوط الخارجية', note: 'أحداث النظام تُرسل إلى أنظمة خارجية عند توفر الخدمة.',
      columns: ['name', 'url', 'active', 'events'],
      fields: [
        { key: 'name', label: 'الاسم *' }, { key: 'url', label: 'الرابط *' },
        { key: 'events', label: 'الأحداث (JSON array)', type: 'json', def: '[]' },
        { key: 'secret', label: 'المفتاح السري' }, { key: 'active', label: 'مفعّل', type: 'checkbox', def: true },
      ],
      load: async () => (await apiRequest('/api/admin/webhooks')).items,
      save: (form, id) => id ? apiRequest(`/api/admin/webhooks/${id}`, { method: 'PATCH', body: form }) : apiRequest('/api/admin/webhooks', { method: 'POST', body: form }),
      remove: (row) => apiRequest(`/api/admin/webhooks/${row.id}`, { method: 'DELETE' }),
    },
    reviews: {
      key: 'reviews', title: 'مراجعات العملاء', note: 'لا تظهر المراجعة للمتجر العام إلا بعد نشرها هنا.',
      columns: ['product_name', 'author_name', 'rating', 'status', 'body', 'helpful_count'],
      fields: [], readOnly: true, editable: false,
      load: async () => (await apiRequest('/api/admin/reviews')).items,
      save: async () => ({}),
      extra: (row, reload) => row.status === 'pending' ? <>
        <button title="نشر" onClick={() => void apiRequest(`/api/admin/reviews/${row.id}/moderate`, { method: 'POST', body: { status: 'published' } }).then(reload).catch((e: any) => notify('تعذر النشر: ' + e.message))}><Check size={13} /></button>
        <button title="رفض" onClick={() => void apiRequest(`/api/admin/reviews/${row.id}/moderate`, { method: 'POST', body: { status: 'rejected' } }).then(reload).catch((e: any) => notify('تعذر الرفض: ' + e.message))}><X size={13} /></button>
      </> : null,
    },
    'payment-providers': {
      key: 'payment-providers', title: 'مزودو الدفع', note: 'تحويل بنكي يعمل بدون مفاتيح خارجية؛ سترايب يعمل في وضع الاختبار عند توفر مفتاحه على الخادم.',
      columns: ['code', 'name', 'kind', 'active', 'sort_order'],
      fields: [
        { key: 'code', label: 'الرمز *' }, { key: 'name', label: 'الاسم *' }, { key: 'nameEn', label: 'بالإنجليزية' },
        { key: 'kind', label: 'النوع', type: 'select', def: 'bank_transfer', options: [['bank_transfer', 'تحويل بنكي'], ['stripe', 'سترايب اختبار']] },
        { key: 'active', label: 'مفعّل', type: 'checkbox', def: true }, { key: 'sortOrder', label: 'الترتيب', type: 'number', def: 0 },
        { key: 'config', label: 'التعليمات والحساب (JSON)', type: 'json', def: '{}' },
      ],
      rowMap: (row) => ({ ...row, nameEn: row.name_en, sortOrder: row.sort_order }),
      load: async () => (await apiRequest('/api/admin/payment-providers')).items,
      save: (form, id) => id ? apiRequest(`/api/admin/payment-providers/${encodeURIComponent(id)}`, { method: 'PATCH', body: form }) : apiRequest('/api/admin/payment-providers', { method: 'POST', body: form }),
      remove: (row) => apiRequest(`/api/admin/payment-providers/${encodeURIComponent(row.code || row.id)}`, { method: 'DELETE' }),
    },
    payments: {
      key: 'payments', title: 'سجل المدفوعات', note: 'تأكيد التحويل البنكي يدوياً، أو استقبال نتيجة سترايب عبر ال webhook الموقّع.',
      columns: ['order_no', 'provider_code', 'amount', 'status', 'reference', 'organization_name'],
      fields: [], readOnly: true, editable: false,
      load: async () => (await apiRequest('/api/admin/payments')).items,
      save: async () => ({}),
      extra: (row, reload) => row.status === 'awaiting_payment' || row.status === 'processing' ? <>
        <button title="تأكيد الاستلام" onClick={() => void apiRequest(`/api/admin/payments/${row.id}/confirm`, { method: 'POST', body: { status: 'succeeded' } }).then(reload).catch((e: any) => notify('تعذر التأكيد: ' + e.message))}><Check size={13} /></button>
        <button title="رفض" onClick={() => void apiRequest(`/api/admin/payments/${row.id}/confirm`, { method: 'POST', body: { status: 'failed' } }).then(reload).catch((e: any) => notify('تعذر التحديث: ' + e.message))}><X size={13} /></button>
      </> : null,
    },
  };

  return <section className="card workspace ac-root">
    <div className="ac-head">
      <div><h3>مركز التحكم</h3><p className="muted">مكان واحد لإدارة كل واجهات المتجر وإعداداتها وقواعدها.</p></div>
      <div className="ac-search"><Search size={15} />
        <input id="ac-global-search" value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') void globalSearch(); }}
          placeholder="بحث عام في الأصناف والصفحات والإعدادات… (Ctrl+K)" />
      </div>
    </div>
    {searchResults.length > 0 && <div className="ac-search-results">
      {searchResults.map((group) => <div key={group.type}>
        <b>{group.label}</b>
        <span>{group.items.map((item: any) => item.name || item.title || item.label || item.key || item.file_name).join(' · ')}</span>
        <button title="فتح الوحدة" onClick={() => { setModule(searchTargets[group.type] || 'overview'); setSearchResults([]); }}><ArrowLeft size={13} /></button>
      </div>)}
      <button title="إغلاق" onClick={() => setSearchResults([])}><X size={13} /></button>
    </div>}
    <div className="ac-body">
      <aside className="ac-nav">{moduleGroups.map((group) => <div key={group.group} className="ac-nav-group">
        <span>{group.group}</span>
        {group.items.map((item) => <button key={item.key} className={module === item.key ? 'on' : ''} onClick={() => setModule(item.key)}>{item.icon}{item.label}</button>)}
      </div>)}</aside>
      <div className="ac-content">
        {module === 'overview' && <>
          <div className="ac-panel-head"><div><h4>نظرة عامة</h4><p className="muted">حالة المتجر والوحدات الجاهزة للإدارة.</p></div>
            <button className="ghost" onClick={bump}><RefreshCw size={13} /> تحديث</button></div>
          <div className="ac-stats">{[
            ['قنوات البيع', overview?.counts?.store_channels], ['صفحات', overview?.counts?.store_pages],
            ['صفحات منشورة', overview?.published], ['مسودات', overview?.drafts],
            ['أقسام صفحات', overview?.counts?.page_blocks], ['مجموعات عرض', overview?.counts?.product_collections],
            ['وسائط', overview?.counts?.media_assets], ['فلاتر بحث', overview?.counts?.search_facets],
            ['إعدادات عرض', overview?.counts?.profile_field_overrides], ['مهام معلّقة', overview?.pendingJobs],
          ].map(([label, value]) => <div key={String(label)} className="ac-stat"><span>{label}</span><b>{value ?? '—'}</b></div>)}</div>
          <div className="ac-overview-row">
            <div className="ac-mini-card"><h5>بيانات الكتالوج</h5>
              <p>الأصناف: <b>{overview?.summary?.products ?? '—'}</b> · بروفايلات: <b>{overview?.summary?.profiles ?? '—'}</b> · صنف مربوط ببروفايل: <b>{overview?.summary?.assigned_products ?? '—'}</b></p>
              <button className="ghost" onClick={() => setModule('display')}>إعدادات العرض <ArrowUp size={12} /></button></div>
            <div className="ac-mini-card"><h5>عقد المتجر</h5>
              <p>صفحات منشورة: <b>{contract?.pages?.length ?? '—'}</b> · عناصر تنقل: <b>{contract?.menus?.length ?? '—'}</b> · مجموعات: <b>{contract?.collections?.length ?? '—'}</b></p>
              {contract?.preview && <p className="ac-preview-url">معاينة: {contract.preview.url}</p>}
              <button className="ghost" onClick={() => setModule('pages')}>إدارة الصفحات <ArrowUp size={12} /></button></div>
          </div>
          <h5 className="ac-sub">آخر العمليات</h5>
          <div className="ac-table-wrap"><table className="ac-table"><thead><tr><th>الإجراء</th><th>الكيان</th><th>الوقت</th></tr></thead><tbody>
            {(overview?.recentAudit || []).map((event: any) => <tr key={event.id}><td>{event.action}</td><td>{event.entity_type}</td><td>{new Date(event.created_at).toLocaleString('ar')}</td></tr>)}
          </tbody></table></div>
        </>}

        {module === 'settings' && <>
          <div className="ac-panel-head"><div><h4>الإعدادات العامة</h4><p className="muted">تُطبّق التغييرات هنا على كل الواجهات فوراً.</p></div>
            <button className="primary" disabled={busy} onClick={() => void saveSettings()}><Save size={13} /> حفظ الإعدادات</button></div>
          {[...new Set(settings.map((item) => item.group_name))].map((group) => <div key={String(group)} className="ac-settings-group">
            <h5>{String(group)}</h5>
            <div className="ac-form-grid">{settings.filter((item) => item.group_name === group).map((item) => {
              const options: Options = Array.isArray(item.options) && item.options.length
                ? item.options.map((option: any) => typeof option === 'object' ? [String(option.value), String(option.label)] : [String(option), String(option)])
                : [['ar', 'العربية'], ['en', 'English']];
              const draft = settingsDraft[item.key] ?? { value: '', publicVisible: false };
              const setValue = (value: any) => setSettingsDraft((current) => ({ ...current, [item.key]: { ...draft, value } }));
              const setPublic = (publicVisible: boolean) => setSettingsDraft((current) => ({ ...current, [item.key]: { ...draft, publicVisible } }));
              return <div className="ac-setting-field" key={item.key}>
                <label>{item.label}<small>{item.key}</small>
                  {item.value_type === 'boolean'
                    ? <input type="checkbox" checked={!!draft.value} onChange={(e) => setValue(e.target.checked)} />
                    : item.value_type === 'number'
                      ? <input type="number" value={draft.value ?? 0} onChange={(e) => setValue(e.target.value)} />
                      : item.value_type === 'select'
                        ? <select value={draft.value ?? ''} onChange={(e) => setValue(e.target.value)}>
                          {options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                        </select>
                        : item.value_type === 'json'
                          ? <textarea rows={2} dir="ltr" value={jsonText(draft.value)} onChange={(e) => setValue(e.target.value)} />
                          : <input type="text" value={draft.value ?? ''} onChange={(e) => setValue(e.target.value)} />}
                </label>
                <label className="ac-public-flag" title="Public storefront / المتجر العام">
                  <input type="checkbox" checked={!!draft.publicVisible} onChange={(e) => setPublic(e.target.checked)} />
                  <span>عرض للمتجر العام</span>
                </label>
              </div>;
            })}</div>
          </div>)}
        </>}

        {module === 'pages' && <>
          <div className="ac-panel-head"><div><h4>الصفحات والمحتوى</h4><p className="muted">صفحات مسودة تُنشر بنقرة واحدة، وكل قسم يُرتب ويعدّل من هنا.</p></div>
            <button className="ghost" onClick={() => { setPageDetail(null); setPageForm({ code: '', slug: '', title: '', titleEn: '', pageType: 'content', channelId: '', seo: '{}', settings: '{}' }); }}><Plus size={13} /> صفحة جديدة</button></div>
          <div className="ac-split">
            <div className="ac-list"><h5>الصفحات</h5>{pages.map((page) => <button key={page.id} className={pageDetail?.page?.id === page.id ? 'on' : ''} onClick={() => void openPage(page.id)}>
              <span>{page.title}</span><small>{page.status} · {page.slug}</small></button>)}</div>
            <div className="ac-editor">
              <div className="ac-form-grid">
                {([['code', 'الرمز'], ['slug', 'المسار'], ['title', 'العنوان'], ['titleEn', 'بالإنجليزية']] as Options).map(([key, label]) => <label key={key}>{label}
                  <input value={pageForm[key] ?? ''} onChange={(e) => setPageForm({ ...pageForm, [key]: e.target.value })} /></label>)}
                <label>النوع<select value={pageForm.pageType || 'content'} onChange={(e) => setPageForm({ ...pageForm, pageType: e.target.value })}>
                  {pageTypes.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
                <label>القناة<select value={pageForm.channelId || ''} onChange={(e) => setPageForm({ ...pageForm, channelId: e.target.value })}>
                  <option value="">عامة</option>{channelOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
                <label className="wide">SEO (JSON)<textarea rows={2} dir="ltr" value={jsonText(pageForm.seo)} onChange={(e) => setPageForm({ ...pageForm, seo: e.target.value })} /></label>
                <div className="ac-form-actions">
                  <button className="primary" disabled={busy} onClick={() => void savePage()}><Save size={13} /> حفظ الصفحة</button>
                  {pageDetail && <>
                    <button className="ghost" disabled={busy} onClick={() => void pageAction('publish')}><Send size={13} /> نشر</button>
                    <button className="ghost" disabled={busy} onClick={() => void pageAction('unpublish')}><Eye size={13} /> إلغاء النشر</button>
                    <button className="ghost" disabled={busy} onClick={() => void pageAction('duplicate')}><Copy size={13} /> نسخة</button>
                    <button className="ghost" disabled={busy} onClick={() => void pageAction('preview')}><Eye size={13} /> معاينة</button>
                  </>}
                </div>
              </div>
              {pageDetail && <>
                <h5>أقسام الصفحة ({pageDetail.blocks.length}) · الإصدار المنشور: {pageDetail.page.published_version || '—'}</h5>
                <div className="ac-blocks">{pageDetail.blocks.map((block: any, index: number) => <div key={block.id} className="ac-block">
                  <span className="ac-block-type">{block.block_type}</span><b>{block.title || block.code}</b>
                  <small>{block.visible ? 'ظاهر' : 'مخفي'} · ترتيب {block.sort_order}</small>
                  <button title="أعلى" onClick={() => void moveBlock(index, -1)}><ArrowUp size={12} /></button>
                  <button title="أسفل" onClick={() => void moveBlock(index, 1)}><ArrowDown size={12} /></button>
                  <button title="تعديل" onClick={() => {
                    setEditBlockId(block.id);
                    setBlockForm({ blockType: block.block_type, code: block.code || '', title: block.title || '',
                      config: jsonText(block.config), dataSource: jsonText(block.data_source), visible: block.visible, sortOrder: block.sort_order });
                  }}><Pencil size={12} /></button>
                  <button title="حذف" onClick={() => void deleteBlock(block.id)}><Trash2 size={12} /></button>
                </div>)}</div>
                <div className="ac-form-grid ac-block-form">
                  <label>نوع القسم<select value={blockForm.blockType} onChange={(e) => setBlockForm({ ...blockForm, blockType: e.target.value })}>
                    {blockTypes.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
                  <label>الرمز<input value={blockForm.code} onChange={(e) => setBlockForm({ ...blockForm, code: e.target.value })} /></label>
                  <label>العنوان<input value={blockForm.title} onChange={(e) => setBlockForm({ ...blockForm, title: e.target.value })} /></label>
                  <label>الترتيب<input type="number" value={blockForm.sortOrder} onChange={(e) => setBlockForm({ ...blockForm, sortOrder: Number(e.target.value) })} /></label>
                  <label>ظاهر<input type="checkbox" checked={!!blockForm.visible} onChange={(e) => setBlockForm({ ...blockForm, visible: e.target.checked })} /></label>
                  <label className="wide" title="أضف promoCode داخل الإعدادات لقياس المشاهدات والنقر بعد نشر الصفحة">الإعدادات ( JSON ) — استخدم promoCode لقياس العرض التجاري<textarea rows={2} dir="ltr" value={blockForm.config} onChange={(e) => setBlockForm({ ...blockForm, config: e.target.value })} /></label>
                  <label className="wide">مصدر البيانات (JSON)<textarea rows={2} dir="ltr" value={blockForm.dataSource} onChange={(e) => setBlockForm({ ...blockForm, dataSource: e.target.value })} /></label>
                  <div className="ac-form-actions">
                    <button className="primary" disabled={busy} onClick={() => void saveBlock()}><Save size={13} /> {editBlockId ? 'حفظ القسم' : 'إضافة قسم'}</button>
                    {editBlockId && <button className="ghost" onClick={() => setEditBlockId(null)}>إلغاء</button>}
                  </div>
                </div>
              </>}
            </div>
          </div>
        </>}

        {module === 'menus' && <>
          <div className="ac-panel-head"><div><h4>قوائم التنقل</h4><p className="muted">اربط عناصر القائمة بصفحة أو تصنيف أو مجموعة أو بروفايل.</p></div></div>
          <div className="ac-form-grid">
            {([['code', 'رمز القائمة'], ['name', 'الاسم'], ['sortOrder', 'الترتيب']] as Options).map(([key, label]) => <label key={key}>{label}
              <input value={menuForm[key] ?? ''} onChange={(e) => setMenuForm({ ...menuForm, [key]: e.target.value })} /></label>)}
            <label>الموقع<select value={menuForm.location} onChange={(e) => setMenuForm({ ...menuForm, location: e.target.value })}>
              {menuLocations.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
            <label>القناة<select value={menuForm.channelId || ''} onChange={(e) => setMenuForm({ ...menuForm, channelId: e.target.value })}>
              <option value="">عامة</option>{channelOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
            <label>مفعّلة<input type="checkbox" checked={!!menuForm.active} onChange={(e) => setMenuForm({ ...menuForm, active: e.target.checked })} /></label>
            <div className="ac-form-actions"><button className="primary" onClick={() => void saveMenu()}><Save size={13} /> حفظ القائمة</button></div>
          </div>
          <div className="ac-split">
            <div className="ac-list"><h5>القوائم</h5>{menus.map((menu) => <button key={menu.id} className={selectedMenu === menu.id ? 'on' : ''} onClick={() => setSelectedMenu(menu.id)}>
              <span>{menu.name}</span><small>{menu.location} · {menu.items.length} عناصر</small></button>)}</div>
            <div className="ac-editor"><h5>عناصر القائمة</h5>
              <div className="ac-form-grid">
                {([['label', 'التسمية'], ['labelEn', 'بالإنجليزية'], ['linkValue', 'الرابط/المعرّف'], ['icon', 'الأيقونة'], ['sortOrder', 'الترتيب']] as Options).map(([key, label]) => <label key={key}>{label}
                  <input value={itemForm[key] ?? ''} onChange={(e) => setItemForm({ ...itemForm, [key]: e.target.value })} /></label>)}
                <label>النوع<select value={itemForm.linkType} onChange={(e) => setItemForm({ ...itemForm, linkType: e.target.value })}>
                  {linkTypes.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
                <label>عنصر أب<select value={itemForm.parentId || ''} onChange={(e) => setItemForm({ ...itemForm, parentId: e.target.value })}>
                  <option value="">بدون</option>{(menus.find((menu) => menu.id === selectedMenu)?.items || []).map((item: any) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
                <label>ظاهر<input type="checkbox" checked={!!itemForm.visible} onChange={(e) => setItemForm({ ...itemForm, visible: e.target.checked })} /></label>
                <div className="ac-form-actions"><button className="primary" disabled={!selectedMenu} onClick={() => void saveMenuItem()}>
                  <Save size={13} /> {editItemId ? 'حفظ العنصر' : 'إضافة عنصر'}</button></div>
              </div>
              <div className="ac-blocks">{(menus.find((menu) => menu.id === selectedMenu)?.items || []).map((item: any) => <div key={item.id} className="ac-block">
                <b>{item.label}</b><small>{item.link_type}: {item.link_value || '—'}</small>
                <button title="تعديل" onClick={() => {
                  setEditItemId(item.id);
                  setItemForm({ label: item.label, labelEn: item.label_en || '', linkType: item.link_type, linkValue: item.link_value || '',
                    parentId: item.parent_id || '', icon: item.icon || '', visible: item.visible, sortOrder: item.sort_order });
                }}><Pencil size={12} /></button>
                <button title="حذف" onClick={() => void apiRequest(`/api/admin/menu-items/${item.id}`, { method: 'DELETE' }).then(refreshMenus).catch((e: any) => notify('تعذر الحذف: ' + e.message))}><Trash2 size={12} /></button>
              </div>)}</div>
            </div>
          </div>
        </>}

        {module === 'permissions' && <>
          <div className="ac-panel-head"><div><h4>الصلاحيات</h4><p className="muted">حدد ما يستطيع كل دور تنفيذه على كل وحدة. التغيير يُحفظ فوراً ويُسجّل في التدقيق.</p></div></div>
          <div className="ac-table-wrap"><table className="ac-table ac-perm"><thead><tr><th>الوحدة</th><th>الإجراء</th>{roleList.map((role) => <th key={role}>{role}</th>)}</tr></thead><tbody>
            {Object.entries(permMatrix || {}).flatMap(([permissionModule, actions]: any) => Object.entries(actions).map(([action, roles]: any) => <tr key={`${permissionModule}-${action}`}>
              <td>{permissionModule}</td><td>{action}</td>
              {roleList.map((role) => <td key={role}><input type="checkbox" checked={!!roles[role]} onChange={(e) => void togglePermission(permissionModule, action, role, e.target.checked)} /></td>)}
            </tr>))}
          </tbody></table></div>
        </>}

        {module === 'promo-metrics' && <>
          <div className="ac-panel-head"><div><h4>قياس العروض المنشورة</h4>
            <p className="muted">المشاهدات والنقر تُسجَّل فقط لكتلة منشورة تحمل promoCode داخل إعداداتها، دون هوية أو عنوان IP.</p></div>
            <button className="ghost" onClick={bump}><RefreshCw size={13} /> تحديث</button></div>
          <div className="ac-stats">{[
            ['إجمالي الأحداث (30 يوماً)', promoMetrics?.total], ['رموز العروض', promoMetrics?.codes],
            ['أعلى كود', promoMetrics?.summary?.[0]?.promo_code],
          ].map(([label, value]) => <div key={String(label)} className="ac-stat"><span>{label}</span><b>{value ?? '—'}</b></div>)}</div>
          <div className="ac-table-wrap"><table className="ac-table"><thead><tr><th>الرمز</th><th>الحدث</th><th>القناة</th><th>الصفحة</th><th>العدد</th></tr></thead><tbody>
            {(promoMetrics?.summary || []).map((row: any, index: number) => <tr key={`${row.promo_code}-${row.event_type}-${index}`}>
              <td>{row.promo_code}</td><td>{row.event_type}</td><td>{row.channel_code}</td><td>{row.pageSlug || '—'}</td><td>{row.count}</td>
            </tr>)}
          </tbody></table></div>
        </>}
        {module === 'product-content' && <ProductContentWorkspace notify={notify} />}
        {module === 'product-import' && <ProductBatchImportWorkspace notify={notify} />}
        {module === 'store-support' && <StoreSupportWorkspace notify={notify} />}
        {specs[module] && <CrudPanel key={module} spec={specs[module]} notify={notify} reloadKey={reloadKey} />}
      </div>
    </div>

    {picker && <div className="ac-modal-backdrop" onClick={() => setPicker(null)}>
      <div className="ac-modal" onClick={(event) => event.stopPropagation()}>
        <div className="ac-panel-head"><div><h4>منتجات مجموعة: {picker.name}</h4><p className="muted">اختر الأصناف التي تظهر في هذه المجموعة.</p></div>
          <button className="ghost" onClick={() => setPicker(null)}><X size={13} /></button></div>
        <input className="ac-picker-search" value={pickerQuery} onChange={(e) => setPickerQuery(e.target.value)} placeholder="بحث بالاسم أو الرمز…" />
        <div className="ac-picker-list">
          {picker.products.filter((item) => !pickerQuery || String(item.product_name || '').includes(pickerQuery) || String(item.product_sku || '').toLowerCase().includes(pickerQuery.toLowerCase())).map((item) => {
            const id = String(item.product_id || item.id);
            return <label key={id}>
              <input type="checkbox" checked={picker.selected.includes(id)} onChange={(e) => setPicker({
                ...picker, selected: e.target.checked ? [...picker.selected, id] : picker.selected.filter((value) => value !== id),
              })} />
              <span className="ac-picker-sku">{item.product_sku || item.sku}</span>
              <span>{item.product_name || item.name}</span>
            </label>;
          })}
        </div>
        <div className="ac-form-actions">
          <button className="primary" disabled={busy} onClick={() => void savePicker()}><Save size={13} /> حفظ ({picker.selected.length})</button>
          <button className="ghost" onClick={() => setPicker(null)}><ArrowRight size={13} /> إلغاء</button>
        </div>
      </div>
    </div>}
  </section>;
}

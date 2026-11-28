import React, { useEffect, useMemo, useState } from 'react';
import { BarChart3, Eye, Pencil, Plus, RefreshCw, Save, Send, Trash2 } from 'lucide-react';
import { apiRequest } from '../api/client.mjs';
import './controlCenter.css';

type Notify = (message: string) => void;
type Row = Record<string, any>;

const MODULE_TYPES: [string, string][] = [
  ['rich_text', 'نص غني'], ['feature_grid', 'شبكة مميزات'], ['image', 'صورة'],
  ['video', 'فيديو'], ['guide', 'دليل/نشرة'], ['safety', 'معلومات سلامة'],
];
const CONFIG_HINT: Record<string, string> = {
  rich_text: '{"body":"نص واضح بدون HTML"}',
  feature_grid: '{"items":[{"label":"ميزة","value":"تفاصيل"}]}',
  image: '{"src":"https://… أو /media/…","alt":"وصف الصورة"}',
  video: '{"provider":"youtube","videoId":"dQw4w9WgXcQ","title":"فيديو الاستخدام"}',
  guide: '{"documentId":"uuid من الوثائق المعتمدة","label":"دليل الاستخدام"}',
  safety: '{"body":"تحذيرات وتعليمات سلامة مكتوبة"}',
};
const blankForm = () => ({
  moduleType: 'rich_text', code: '', title: '', titleEn: '', channelId: '',
  config: CONFIG_HINT.rich_text, visible: true, sortOrder: 0,
});
const jsonText = (value: any) => value === null || value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
const tryJson = (value: any) => {
  if (value === '' || value === null || value === undefined) return {};
  if (typeof value === 'object') return value;
  try { return JSON.parse(value); } catch { return value; }
};

export default function ProductContentWorkspace({ notify }: { notify: Notify }) {
  const [catalog, setCatalog] = useState<Row[]>([]);
  const [productQuery, setProductQuery] = useState('');
  const [productId, setProductId] = useState('');
  const [productName, setProductName] = useState('');
  const [items, setItems] = useState<Row[]>([]);
  const [documentIds, setDocumentIds] = useState<string[]>([]);
  const [channels, setChannels] = useState<Row[]>([]);
  const [form, setForm] = useState<any>(blankForm());
  const [editId, setEditId] = useState<string | null>(null);
  const [interactions, setInteractions] = useState<Row>({ summary: [], recent: [], total: 0 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    void Promise.all([
      apiRequest('/api/db/reports/catalog?limit=1000').catch(() => ({ items: [] })),
      apiRequest('/api/admin/channels').catch(() => ({ items: [] })),
    ]).then(([catalogData, channelData]: any[]) => {
      const seen = new Set<string>();
      setCatalog((catalogData.items || []).filter((item: Row) => {
        const id = String(item.product_id || item.id);
        if (seen.has(id)) return false;
        seen.add(id);
        return true;
      }));
      setChannels(channelData.items || []);
    });
  }, []);

  const loadProduct = async (id: string) => {
    if (!id) return;
    setBusy(true);
    try {
      const [content, analytics] = await Promise.all([
        apiRequest(`/api/admin/products/${encodeURIComponent(id)}/content`),
        apiRequest(`/api/admin/storefront-interactions?productId=${encodeURIComponent(id)}&days=30`),
      ]);
      setItems(content.items || []);
      setDocumentIds(content.documentIds || []);
      setInteractions(analytics || { summary: [], recent: [], total: 0 });
      setError('');
    } catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  };
  useEffect(() => { if (productId) void loadProduct(productId); }, [productId]);

  const visibleCatalog = useMemo(() => {
    const q = productQuery.trim().toLowerCase();
    return catalog.filter((item) => !q || String(item.product_name || item.name || '').toLowerCase().includes(q)
      || String(item.product_sku || item.sku || '').toLowerCase().includes(q)).slice(0, 40);
  }, [catalog, productQuery]);

  const action = async (path: string, message: string) => {
    setBusy(true);
    try {
      const result = await apiRequest(path, { method: 'POST' });
      if (result.url) window.open(result.url, '_blank', 'noopener,noreferrer');
      notify(message);
      await loadProduct(productId);
    } catch (e: any) { notify('تعذر التنفيذ: ' + e.message); }
    finally { setBusy(false); }
  };

  const remove = async (id: string) => {
    setBusy(true);
    try {
      await apiRequest(`/api/admin/product-content/${id}`, { method: 'DELETE' });
      notify('تم حذف الوحدة.');
      await loadProduct(productId);
    } catch (e: any) { notify('تعذر الحذف: ' + e.message); }
    finally { setBusy(false); }
  };

  const save = async () => {
    const config = tryJson(form.config);
    if (!config || typeof config !== 'object' || Array.isArray(config)) { setError('الإعدادات يجب أن تكون كائن JSON.'); return; }
    setBusy(true);
    try {
      const body = {
        moduleType: form.moduleType, code: form.code.trim(), title: form.title || null,
        titleEn: form.titleEn || null, channelId: form.channelId || null,
        config, visible: !!form.visible, sortOrder: Number(form.sortOrder || 0),
      };
      if (editId) await apiRequest(`/api/admin/product-content/${editId}`, { method: 'PATCH', body });
      else await apiRequest(`/api/admin/products/${productId}/content`, { method: 'POST', body });
      setForm(blankForm());
      setEditId(null);
      setError('');
      notify(editId ? 'تم حفظ المسودة.' : 'تمت إضافة الوحدة.');
      await loadProduct(productId);
    } catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  };

  const startEdit = (row: Row) => {
    setEditId(row.id);
    setForm({
      moduleType: row.module_type, code: row.code, title: row.title || '', titleEn: row.title_en || '',
      channelId: row.channel_id || '', config: jsonText(row.config), visible: row.visible, sortOrder: row.sort_order,
    });
    setError('');
  };

  const selectProduct = (row: Row) => {
    const id = String(row.product_id || row.id);
    setProductId(id);
    setProductName(String(row.product_name || row.name || row.sku || ''));
    setEditId(null);
    setForm(blankForm());
  };

  return <div className="ac-crud">
    <div className="ac-panel-head"><div><h4>محتوى المنتج المتقدم (A+)</h4>
      <p className="muted">وحدات قابلة للتحرير تُنتقل للمتجر العام بعد النشر فقط. الفيديو بمعرّف مزوّد موثوق، والأدلة تشير إلى وثائق معتمدة، ولا يُقبل HTML خام.</p></div>
      <button className="ghost" disabled={!productId || busy} onClick={() => void loadProduct(productId)}><RefreshCw size={13} /> تحديث</button></div>
    {error && <p className="ac-error" role="alert">{error}</p>}
    <div className="ac-split">
      <div className="ac-list">
        <h5>اختر صنفاً</h5>
        <input className="ac-picker-search" value={productQuery} onChange={(e) => setProductQuery(e.target.value)} placeholder="بحث بالاسم أو الرمز…" />
        {visibleCatalog.map((row) => {
          const id = String(row.product_id || row.id);
          return <button key={id} className={productId === id ? 'on' : ''} onClick={() => selectProduct(row)}>
            <span>{row.product_name || row.name}</span><small dir="ltr">{row.product_sku || row.sku}</small></button>;
        })}
      </div>
      <div className="ac-editor">
        <h5>{productName || 'لم يُختر صنف'} · الوحدات ({items.length})</h5>
        <div className="ac-blocks">{items.map((row) => <div className="ac-block" key={row.id}>
          <span className="ac-block-type">{row.module_type}</span><b>{row.title || row.code}</b>
          <small>{row.status === 'published' ? `منشور v${row.published_version}` : 'مسودة'} · {row.visible ? 'ظاهر' : 'مخفي'} · ترتيب {row.sort_order}
            {row.status === 'published' && String(row.updated_at || '') > String(row.published_at || '') ? ' · تعديلات بانتظار النشر' : ''}</small>
          <button title="تعديل" disabled={!productId} onClick={() => startEdit(row)}><Pencil size={12} /></button>
          <button title="نشر" disabled={!productId || busy} onClick={() => void action(`/api/admin/product-content/${row.id}/publish`, 'تم نشر الوحدة.')}><Send size={12} /></button>
          <button title="إلغاء النشر" disabled={!productId || busy} onClick={() => void action(`/api/admin/product-content/${row.id}/unpublish`, 'تم إلغاء نشر الوحدة.')}><Eye size={12} /></button>
          <button title="معاينة المسودة" disabled={!productId || busy} onClick={() => void action(`/api/admin/product-content/${row.id}/preview`, 'تم إنشاء رابط معاينة مؤقت.')}><Eye size={12} /></button>
          <button title="حذف" disabled={!productId || busy} onClick={() => void remove(row.id)}><Trash2 size={12} /></button>
        </div>)}</div>
        <div className="ac-form-grid ac-block-form">
          <label>النوع<select value={form.moduleType} onChange={(e) => setForm({ ...form, moduleType: e.target.value, config: CONFIG_HINT[e.target.value] || '{}' })}>
            {MODULE_TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <label>الرمز<input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} /></label>
          <label>العنوان<input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></label>
          <label>بالإنجليزية<input value={form.titleEn} onChange={(e) => setForm({ ...form, titleEn: e.target.value })} /></label>
          <label>القناة<select value={form.channelId} onChange={(e) => setForm({ ...form, channelId: e.target.value })}>
            <option value="">عامة</option>{channels.map((channel) => <option key={channel.id} value={channel.id}>{channel.name}</option>)}</select></label>
          <label>الترتيب<input type="number" value={form.sortOrder} onChange={(e) => setForm({ ...form, sortOrder: Number(e.target.value) })} /></label>
          <label>ظاهر<input type="checkbox" checked={!!form.visible} onChange={(e) => setForm({ ...form, visible: e.target.checked })} /></label>
          <label className="wide">الإعدادات (JSON) - مثال: {CONFIG_HINT[form.moduleType]}
            <textarea rows={3} dir="ltr" value={form.config} onChange={(e) => setForm({ ...form, config: e.target.value })} /></label>
          <div className="ac-form-actions">
            <button className="primary" disabled={!productId || busy} onClick={() => void save()}><Save size={13} /> {editId ? 'حفظ المسودة' : 'إضافة وحدة'}</button>
            {editId && <button className="ghost" onClick={() => { setEditId(null); setForm(blankForm()); }}>إلغاء</button>}
            <button className="ghost" disabled={!productId} onClick={() => { setForm(blankForm()); setEditId(null); }}><Plus size={13} /> وحدة جديدة</button>
          </div>
        </div>
        <div className="ac-form-grid">
          <label className="wide"><span><BarChart3 size={13} /> تفاعلات آخر 30 يوماً: {Number(interactions.total || 0)}</span></label>
          {(interactions.summary || []).map((row: Row, index: number) => <div className="ac-block" key={`${row.event_type}-${row.target}-${index}`}>
            <span className="ac-block-type">{row.event_type}</span><b>{row.target || '—'}</b><small>{row.count} تفاعل</small>
          </div>)}
          {!(interactions.summary || []).length && <p className="muted">لا توجد تفاعلات مسجلة لهذا الصنف بعد.</p>}
          <small className="wide">تُسجَّل أحداث مجهولة (نوع الحدث والصنف والوحدة والقناة فقط) بلا عنوان IP أو هوية أو روابط.</small>
        </div>
      </div>
    </div>
  </div>;
}

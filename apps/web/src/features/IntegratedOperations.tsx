import React, { useEffect, useMemo, useState } from 'react';
import { Activity, Building2, FileText, MapPin, Plus, RefreshCw, Save, Truck, Wallet } from 'lucide-react';
import { apiRequest } from '../api/client.mjs';

type Notify = (message: string) => void;
type Row = Record<string, any>;
const n = (v: any) => Number(v || 0).toLocaleString('ar');

function useLoad<T>(path: string[]) {
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => {
    let alive = true;
    Promise.all(path.map((p) => apiRequest(p)))
      .then((res) => { if (alive) { setData(res as T); setFailed(false); } })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [path.join('|'), reloadKey]);
  return { data, failed, refresh: () => setReloadKey((k) => k + 1) };
}

function Shell({ title, description, badge, children, onRefresh }: {
  title: string; description: string; badge: string; children: React.ReactNode; onRefresh: () => void;
}) {
  return <section className="card workspace">
    <div className="section-head"><div><h2>{title}</h2><p>{description}</p></div>
      <div className="workspace-tools"><span className="badge">{badge}</span><button className="ghost" onClick={onRefresh}><RefreshCw size={14} /> تحديث</button></div>
    </div>{children}
  </section>;
}

/** Warehouses + real stock balances. */
export function WarehousesWorkspace({ notify }: { notify: Notify }) {
  const { data, failed, refresh } = useLoad<[any, any]>(['/api/db/warehouses', '/api/db/stock-balances']);
  const [form, setForm] = useState({ code: '', name: '', address: '' });
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState('');
  const warehouses = data?.[0]?.items || [];
  const balances = data?.[1]?.items || [];
  const create = async () => {
    if (!form.code.trim() || !form.name.trim()) { notify('أدخل الرمز والاسم'); return; }
    setBusy(true);
    try { await apiRequest('/api/db/warehouses', { method: 'POST', body: form }); setForm({ code: '', name: '', address: '' }); notify('تم إنشاء المستودع'); refresh(); }
    catch (e: any) { notify('تعذر إنشاء المستودع: ' + e.message); }
    finally { setBusy(false); }
  };
  if (failed) return <Shell title="المستودعات" description="تعذر الاتصال بالخادم." badge="غير متصل" onRefresh={refresh}><p className="muted">تحقق من اتصال API ثم أعد المحاولة.</p></Shell>;
  if (!data) return <Shell title="المستودعات" description="جارٍ التحميل…" badge="تحميل" onRefresh={refresh}><p className="muted">جارٍ تحميل المستودعات والأرصدة…</p></Shell>;
  const shown = selected ? balances.filter((b: Row) => b.warehouse_id === selected) : balances;
  return <Shell title="المستودعات والأرصدة" description="المستودعات الفعلية وأرصدة الدفعات المسجلة في قاعدة البيانات." badge="متصل بالخادم" onRefresh={refresh}>
    <div className="workspace-grid">
      <div className="workspace-card"><span className="badge">المستودعات</span><strong>{warehouses.length}</strong><small>مواقع تخزين نشطة</small></div>
      <div className="workspace-card"><span className="badge">أرصدة الدفعات</span><strong>{balances.length}</strong><small>سجلات في المخزون</small></div>
      <div className="workspace-card"><span className="badge">إجمالي الكمية</span><strong>{n(balances.reduce((s: number, b: Row) => s + Number(b.quantity || 0), 0))}</strong><small>وحدة أساسية</small></div>
      <div className="workspace-card"><span className="badge">المحجوز</span><strong>{n(balances.reduce((s: number, b: Row) => s + Number(b.reserved || 0), 0))}</strong><small>لطلبات قيد التجهيز</small></div>
    </div>
    <div className="inventory-form purchase-form">
      <label>الرمز<input value={form.code} placeholder="MAIN" onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} /></label>
      <label>الاسم<input value={form.name} placeholder="المستودع الرئيسي" onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
      <label>العنوان<input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} /></label>
      <button className="primary" disabled={busy} onClick={() => void create()}><Plus size={14} /> إضافة مستودع</button>
    </div>
    <div className="section-head"><div><h3>الأرصدة حسب المستودع</h3><p>اختر مستودعاً لعرض دفعاته، أو اتركه فارغاً لعرض الكل.</p></div>
      <select className="cat-select" value={selected} onChange={(e) => setSelected(e.target.value)}><option value="">كل المستودعات</option>{warehouses.map((w: Row) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
    </div>
    <div className="table-wrap"><table><thead><tr><th>المستودع</th><th>الصنف</th><th>الدفعة</th><th>الانتهاء</th><th>الكمية</th><th>المحجوز</th><th>المتاح</th></tr></thead><tbody>
      {shown.length === 0 ? <tr><td colSpan={7}>لا توجد أرصدة مطابقة</td></tr> : shown.map((b: Row, i: number) => <tr key={`${b.batch_id}-${b.warehouse_id}-${i}`}>
        <td>{b.warehouse_name}</td><td>{b.product_name} <small className="cat-code">{b.sku}</small></td><td>{b.batch_no}</td><td>{b.expiry_date || '—'}</td>
        <td className="cat-num">{n(b.quantity)}</td><td className="cat-num">{n(b.reserved)}</td><td className="cat-num">{n(Number(b.quantity || 0) - Number(b.reserved || 0))}</td>
      </tr>)}
    </tbody></table></div>
  </Shell>;
}

/** Supplier directory + RFQs (local draft until a quotation API exists). */
export function SuppliersWorkspace({ notify }: { notify: Notify }) {
  const { data, failed, refresh } = useLoad<[any, any]>(['/api/db/organizations?type=supplier', '/api/db/purchase-orders']);
  const [form, setForm] = useState({ name: '', phone: '', email: '', registration: '' });
  const [busy, setBusy] = useState(false);
  const [rfqs, setRfqs] = useState<Row[]>(() => { try { return JSON.parse(localStorage.getItem('mednova_rfqs') || '[]'); } catch { return []; } });
  const [rfq, setRfq] = useState({ supplier: '', items: '', due: '' });
  const suppliers = data?.[0]?.items || [];
  const orders = data?.[1]?.items || [];
  const saveRfqs = (list: Row[]) => { setRfqs(list); try { localStorage.setItem('mednova_rfqs', JSON.stringify(list)); } catch { /* ignore */ } };
  const create = async () => {
    if (!form.name.trim()) { notify('أدخل اسم المورد'); return; }
    setBusy(true);
    try {
      await apiRequest('/api/db/organizations', { method: 'POST', body: { name: form.name.trim(), type: 'supplier', phone: form.phone || null, email: form.email || null, registration_no: form.registration || null } });
      setForm({ name: '', phone: '', email: '', registration: '' }); notify('تم إضافة المورد'); refresh();
    } catch (e: any) { notify('تعذر إضافة المورد: ' + e.message); }
    finally { setBusy(false); }
  };
  if (failed) return <Shell title="الموردون وطلبات الأسعار" description="تعذر الاتصال بالخادم." badge="غير متصل" onRefresh={refresh}><p className="muted">تحقق من اتصال API ثم أعد المحاولة.</p></Shell>;
  if (!data) return <Shell title="الموردون وطلبات الأسعار" description="جارٍ التحميل…" badge="تحميل" onRefresh={refresh}><p className="muted">جارٍ تحميل الموردين وأوامر الشراء…</p></Shell>;
  return <Shell title="الموردون وطلبات الأسعار" description="دليل الموردين المرتبط بأوامر الشراء، مع مسودة طلبات أسعار محلية." badge="متصل بالخادم" onRefresh={refresh}>
    <div className="workspace-grid">
      <div className="workspace-card"><span className="badge">الموردون</span><strong>{suppliers.length}</strong><small>منشآت مسجلة</small></div>
      <div className="workspace-card"><span className="badge">أوامر الشراء</span><strong>{orders.length}</strong><small>كل الموردين</small></div>
      <div className="workspace-card"><span className="badge">قيمة المشتريات</span><strong>{n(orders.reduce((s: number, o: Row) => s + Number(o.total || 0), 0))}</strong><small>ريال يمني</small></div>
    </div>
    <div className="inventory-form purchase-form">
      <label>اسم المورد<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
      <label>الهاتف<input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
      <label>البريد الإلكتروني<input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
      <label>رقم السجل<input value={form.registration} onChange={(e) => setForm({ ...form, registration: e.target.value })} /></label>
      <button className="primary" disabled={busy} onClick={() => void create()}><Plus size={14} /> إضافة مورد</button>
    </div>
    <div className="table-wrap"><table><thead><tr><th>المورد</th><th>الهاتف</th><th>البريد</th><th>أوامر الشراء</th><th>القيمة</th></tr></thead><tbody>
      {suppliers.length === 0 ? <tr><td colSpan={5}>لا يوجد موردون مسجلون بعد</td></tr> : suppliers.map((s: Row) => {
        const own = orders.filter((o: Row) => o.supplier_id === s.id);
        return <tr key={s.id}><td>{s.name}</td><td>{s.phone || '—'}</td><td>{s.email || '—'}</td><td>{own.length}</td><td className="cat-num">{n(own.reduce((sum: number, o: Row) => sum + Number(o.total || 0), 0))}</td></tr>;
      })}
    </tbody></table></div>
    <div className="section-head"><div><h3>طلبات الأسعار (RFQ)</h3><p>مسودات محلية على هذا الجهاز — تُحوّل إلى أوامر شراء بعد اعتماد العرض.</p></div><span className="badge">مسودات محلية</span></div>
    <div className="inventory-form purchase-form">
      <label>المورد<select value={rfq.supplier} onChange={(e) => setRfq({ ...rfq, supplier: e.target.value })}><option value="">اختر المورد</option>{suppliers.map((s: Row) => <option key={s.id} value={s.name}>{s.name}</option>)}</select></label>
      <label>الأصناف المطلوبة<input value={rfq.items} placeholder="اسم الصنف، الكمية…" onChange={(e) => setRfq({ ...rfq, items: e.target.value })} /></label>
      <label>موعد الرد<input type="date" value={rfq.due} onChange={(e) => setRfq({ ...rfq, due: e.target.value })} /></label>
      <button className="primary" disabled={!rfq.supplier || !rfq.items.trim()} onClick={() => { saveRfqs([{ id: `RFQ-${Date.now()}`, ...rfq, status: 'draft', date: new Date().toLocaleDateString('ar') }, ...rfqs]); setRfq({ supplier: '', items: '', due: '' }); notify('تم حفظ طلب السعر'); }}><Plus size={14} /> إنشاء طلب سعر</button>
    </div>
    <div className="table-wrap"><table><thead><tr><th>الرقم</th><th>المورد</th><th>الأصناف</th><th>الموعد</th><th>الحالة</th><th></th></tr></thead><tbody>
      {rfqs.length === 0 ? <tr><td colSpan={6}>لا توجد طلبات أسعار بعد</td></tr> : rfqs.map((r) => <tr key={r.id}><td>{r.id}</td><td>{r.supplier}</td><td>{r.items}</td><td>{r.due || '—'}</td><td>{r.status}</td><td><button className="ghost" onClick={() => saveRfqs(rfqs.filter((x) => x.id !== r.id))}>حذف</button></td></tr>)}
    </tbody></table></div>
  </Shell>;
}

/** Invoices and their payments — sales + purchase. */
export function InvoicesWorkspace({ notify }: { notify: Notify }) {
  const { data, failed, refresh } = useLoad<[any, any, any]>(['/api/db/invoices', '/api/db/organizations', '/api/db/sales-orders']);
  const [busy, setBusy] = useState(false);
  const [org, setOrg] = useState(''); const [order, setOrder] = useState(''); const [type, setType] = useState('sales'); const [total, setTotal] = useState('');
  const [payFor, setPayFor] = useState(''); const [amount, setAmount] = useState(''); const [method, setMethod] = useState('bank transfer');
  const invoices = data?.[0]?.items || []; const orgs = data?.[1]?.items || []; const orders = data?.[2]?.items || [];
  const create = async () => {
    if (!org || (!total && !order)) { notify('اختر المنشأة وأدخل المبلغ أو اختر أمراً'); return; }
    setBusy(true);
    try { await apiRequest('/api/db/invoices', { method: 'POST', body: { organizationId: org, type, ...(order ? { orderId: order } : { total: Number(total) }) } }); notify('تم إنشاء الفاتورة'); refresh(); }
    catch (e: any) { notify('تعذر إنشاء الفاتورة: ' + e.message); }
    finally { setBusy(false); }
  };
  const pay = async () => {
    if (!payFor || !Number(amount)) { notify('أدخل مبلغ السداد'); return; }
    setBusy(true);
    try { await apiRequest(`/api/db/invoices/${payFor}/payments`, { method: 'POST', body: { amount: Number(amount), method } }); setPayFor(''); setAmount(''); notify('تم تسجيل السداد'); refresh(); }
    catch (e: any) { notify('تعذر تسجيل السداد: ' + e.message); }
    finally { setBusy(false); }
  };
  if (failed) return <Shell title="الفواتير والمدفوعات" description="تعذر الاتصال بالخادم." badge="غير متصل" onRefresh={refresh}><p className="muted">تحقق من اتصال API ثم أعد المحاولة.</p></Shell>;
  if (!data) return <Shell title="الفواتير والمدفوعات" description="جارٍ التحميل…" badge="تحميل" onRefresh={refresh}><p className="muted">جارٍ تحميل الفواتير…</p></Shell>;
  return <Shell title="الفواتير والمدفوعات" description="فواتير المبيعات والمشتريات والسداد من قاعدة البيانات." badge="متصل بالخادم" onRefresh={refresh}>
    <div className="workspace-grid">
      <div className="workspace-card"><span className="badge">الفواتير</span><strong>{invoices.length}</strong><small>سجلات محفوظة</small></div>
      <div className="workspace-card"><span className="badge">إجمالي الفواتير</span><strong>{n(invoices.reduce((s: number, i: Row) => s + Number(i.total || 0), 0))}</strong><small>ريال يمني</small></div>
      <div className="workspace-card"><span className="badge">المحصّل</span><strong>{n(invoices.reduce((s: number, i: Row) => s + Number(i.paid || 0), 0))}</strong><small>مدفوعات مسجلة</small></div>
      <div className="workspace-card"><span className="badge">المتبقي</span><strong>{n(invoices.reduce((s: number, i: Row) => s + (Number(i.total || 0) - Number(i.paid || 0)), 0))}</strong><small>ذمم مفتوحة</small></div>
    </div>
    <div className="inventory-form purchase-form">
      <label>النوع<select value={type} onChange={(e) => setType(e.target.value)}><option value="sales">فاتورة مبيعات</option><option value="purchase">فاتورة مشتريات</option></select></label>
      <label>المنشأة / المورد<select value={org} onChange={(e) => setOrg(e.target.value)}><option value="">اختر المنشأة</option>{orgs.map((o: Row) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
      <label>أمر البيع (اختياري)<select value={order} onChange={(e) => setOrder(e.target.value)}><option value="">بدون أمر — أدخل المبلغ</option>{orders.map((o: Row) => <option key={o.id} value={o.id}>{o.order_no} — {o.status}</option>)}</select></label>
      <label>المبلغ<input type="number" min="0" step="0.01" value={total} disabled={!!order} onChange={(e) => setTotal(e.target.value)} /></label>
      <button className="primary" disabled={busy} onClick={() => void create()}><Plus size={14} /> إنشاء فاتورة</button>
    </div>
    <div className="section-head"><div><h3>سداد فاتورة</h3><p>يُسجّل السداد مباشرة ويمنع تجاوز المبلغ المستحق.</p></div></div>
    <div className="inventory-form purchase-form">
      <label>الفاتورة<select value={payFor} onChange={(e) => setPayFor(e.target.value)}><option value="">اختر الفاتورة</option>{invoices.filter((i: Row) => i.status !== 'paid' && i.status !== 'void').map((i: Row) => <option key={i.id} value={i.id}>{i.invoice_no} — المتبقي {n(Number(i.total || 0) - Number(i.paid || 0))}</option>)}</select></label>
      <label>المبلغ<input type="number" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
      <label>الطريقة<input value={method} onChange={(e) => setMethod(e.target.value)} /></label>
      <button className="primary" disabled={busy} onClick={() => void pay()}><Wallet size={14} /> تسجيل السداد</button>
    </div>
    <div className="table-wrap"><table><thead><tr><th>رقم الفاتورة</th><th>المنشأة</th><th>النوع</th><th>الإجمالي</th><th>المدفوع</th><th>المتبقي</th><th>الحالة</th></tr></thead><tbody>
      {invoices.length === 0 ? <tr><td colSpan={7}>لا توجد فواتير بعد</td></tr> : invoices.map((i: Row) => <tr key={i.id}><td>{i.invoice_no}</td><td>{i.organization_name}</td><td>{i.type === 'purchase' ? 'مشتريات' : 'مبيعات'}</td><td className="cat-num">{n(i.total)}</td><td className="cat-num">{n(i.paid)}</td><td className="cat-num">{n(Number(i.total || 0) - Number(i.paid || 0))}</td><td>{i.status}</td></tr>)}
    </tbody></table></div>
  </Shell>;
}

/** Financial statements from the existing reporting endpoints. */
const REPORTS: [string, string, string][] = [
  ['trial-balance', 'ميزان المراجعة', 'التحقق من توازن الحسابات'],
  ['profit-loss', 'الربح والخسارة', 'الإيرادات والمصروفات وصافي النتيجة'],
  ['balance-sheet', 'الميزانية العمومية', 'الأصول والخصوم وحقوق الملكية'],
  ['cash-flow', 'تدفق النقد', 'حركة النقد والبنوك'],
  ['general-ledger', 'دفتر الأستاذ العام', 'قيود اليومية التفصيلية'],
  ['aging', 'أعمار الذمم', 'الذمم المستحقة حسب الفترة'],
  ['inventory-valuation', 'تقييم المخزون', 'قيمة المخزون بالتكلفة'],
  ['inventory-reconciliation', 'مطابقة المخزون', 'الفروق بين النظام والمحاسبة'],
];
export function ReportsWorkspace({ notify }: { notify: Notify }) {
  const [report, setReport] = useState(REPORTS[0][0]);
  const [from, setFrom] = useState(''); const [to, setTo] = useState('');
  const [agingType, setAgingType] = useState<'sales' | 'purchase'>('sales');
  const [data, setData] = useState<any>(null); const [loading, setLoading] = useState(false); const [failed, setFailed] = useState(false);
  const load = async () => {
    setLoading(true); setFailed(false);
    const q = new URLSearchParams();
    const asOfReport = report === 'trial-balance' || report === 'balance-sheet';
    if (report === 'aging') q.set('type', agingType);
    if (!asOfReport && from) q.set('from', from);
    if (to) q.set('to', to);
    try { setData(await apiRequest(`/api/db/reports/${report}?${q.toString()}`)); }
    catch (e: any) { setFailed(true); notify('تعذر تحميل التقرير: ' + e.message); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, [report, agingType]);
  const table = useMemo(() => {
    if (!data) return [];
    if (Array.isArray(data)) return data;
    if (Array.isArray(data.rows)) return data.rows;
    if (Array.isArray(data.items)) return data.items;
    const first = Object.values(data).find((v) => Array.isArray(v));
    return Array.isArray(first) ? first : [];
  }, [data]);
  const columns = table.length ? Object.keys(table[0]).filter((k) => typeof table[0][k] !== 'object') : [];
  const summaryLabels: Record<string, string> = {
    total_debit: 'إجمالي الأرصدة المدينة', total_credit: 'إجمالي الأرصدة الدائنة',
    total_debit_turnover: 'حركة مدين', total_credit_turnover: 'حركة دائن', balanced: 'حالة التوازن',
    revenue: 'الإيرادات', expenses: 'المصروفات', net_profit: 'صافي الربح',
    assets: 'الأصول', liabilities: 'الخصوم', equity: 'حقوق الملكية',
    current_period_profit: 'صافي ربح الفترة', liabilities_and_equity: 'الخصوم وحقوق الملكية',
    inflow: 'المقبوضات النقدية', outflow: 'المدفوعات النقدية', net: 'صافي التدفق النقدي',
    total: 'الإجمالي', inventory_value: 'قيمة المخزون', general_ledger_inventory: 'رصيد المخزون بالدفتر',
    difference: 'فرق المطابقة', reconciled: 'حالة المطابقة', as_of: 'كما في',
  };
  const summary = data && !Array.isArray(data)
    ? Object.entries(data).filter(([key, value]) => key !== 'items' && key !== 'rows' && key !== 'buckets' && typeof value !== 'object' && value !== null)
    : [];
  const buckets = data?.buckets && typeof data.buckets === 'object' ? Object.entries(data.buckets) : [];
  const bucketLabels: Record<string, string> = {
    current: 'غير مستحق', days_1_30: '1–30 يوماً', days_31_60: '31–60 يوماً',
    days_61_90: '61–90 يوماً', over_90: 'أكثر من 90 يوماً',
  };
  const displayValue = (key: string, value: any) => typeof value === 'boolean'
    ? (value ? 'نعم' : 'لا')
    : typeof value === 'number' ? value.toLocaleString('ar-YE', { maximumFractionDigits: 2 }) : String(value ?? '—');
  return <Shell title="التقارير المالية" description="تقارير محاسبية فعلية من قاعدة البيانات — اختر التقرير والفترة." badge="متصل بالخادم" onRefresh={() => void load()}>
    <div className="inventory-form purchase-form">
      <label>التقرير<select value={report} onChange={(e) => setReport(e.target.value)}>{REPORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      {report === 'aging' && <label>نوع الذمم<select value={agingType} onChange={(e) => setAgingType(e.target.value as 'sales' | 'purchase')}><option value="sales">ذمم العملاء</option><option value="purchase">ذمم الموردين</option></select></label>}
      {report !== 'trial-balance' && report !== 'balance-sheet' && <label>من<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>}
      <label>{report === 'trial-balance' || report === 'balance-sheet' ? 'كما في' : 'إلى'}<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      <button className="primary" disabled={loading} onClick={() => void load()}><Activity size={14} /> تشغيل التقرير</button>
    </div>
    <p className="muted">{REPORTS.find(([k]) => k === report)?.[2]}</p>
    {failed && <p className="status s4">تعذر تحميل التقرير — تحقق من الصلاحيات أو الفترة.</p>}
    {loading && <p className="muted">جارٍ تشغيل التقرير…</p>}
    {!loading && !failed && summary.length > 0 && <div className="workspace-grid">{summary.map(([key, value]) => <div className="workspace-card" key={key}><span className="badge">{summaryLabels[key] || key.replace(/_/g, ' ')}</span><strong>{displayValue(key, value)}</strong></div>)}</div>}
    {!loading && !failed && buckets.length > 0 && <div className="workspace-grid">{buckets.map(([key, value]) => <div className="workspace-card" key={key}><span className="badge">{bucketLabels[key] || key}</span><strong>{displayValue(key, value)}</strong></div>)}</div>}
    {!loading && !failed && (columns.length > 0 || summary.length === 0) && <div className="table-wrap"><table><thead><tr>{columns.map((c) => <th key={c}>{c.replace(/_/g, ' ')}</th>)}</tr></thead><tbody>
      {table.length === 0 ? <tr><td colSpan={Math.max(1, columns.length)}>لا توجد بيانات لهذا التقرير في الفترة المحددة</td></tr>
        : table.map((row: Row, i: number) => <tr key={i}>{columns.map((c) => <td key={c}>{displayValue(c, row[c])}</td>)}</tr>)}
    </tbody></table></div>}
  </Shell>;
}

import React, { useEffect, useState } from 'react';
import { CheckCircle2, FileText, RefreshCw, Send, ShoppingBag, Truck, Wallet, XCircle } from 'lucide-react';
import { apiRequest } from '../api/client.mjs';

type Notify = (message: string) => void;
type Row = Record<string, any>;
const n = (v: any) => Number(v || 0).toLocaleString('ar');
const LABELS: Record<string, string> = {
  requested: 'بانتظار العرض', quoted: 'تم إرسال العرض', accepted: 'موافقة العميل',
  rejected: 'مرفوض', converted: 'حوّل لطلب بيع', cancelled: 'ملغي',
};
const BADGE: Record<string, string> = {
  requested: 's2', quoted: 's3', accepted: 's1', rejected: 's4', converted: 's1', cancelled: 's4',
};

export default function QuoteWorkspace({ notify, buyer }: { notify: Notify; buyer?: boolean }) {
  const [quotes, setQuotes] = useState<Row[]>([]);
  const [selected, setSelected] = useState<Row | null>(null);
  const [warehouses, setWarehouses] = useState<Row[]>([]);
  const [whId, setWhId] = useState('');
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [validUntil, setValidUntil] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  const load = async () => {
    setLoading(true); setFailed(false);
    try {
      const [list, whs] = await Promise.all([
        apiRequest(buyer ? '/api/account/quotes' : '/api/db/quotes'),
        buyer ? Promise.resolve({ items: [] }) : apiRequest('/api/db/warehouses').catch(() => ({ items: [] })),
      ]);
      setQuotes(list.items || []);
      setWarehouses(whs.items || []);
      if (whs.items?.[0]) setWhId(whs.items[0].id);
      setSelected((current) => current ? (list.items || []).find((q: Row) => q.id === current.id) || null : (list.items || [])[0] || null);
    } catch { setFailed(true); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, [buyer]);
  useEffect(() => {
    if (selected?.lines) setPrices(Object.fromEntries(selected.lines.map((l: Row) => [l.id, String(l.quoted_unit_price ?? '')])));
    setValidUntil(selected?.valid_until || '');
  }, [selected?.id]);

  const detail = async (q: Row) => {
    try { const d: any = await apiRequest(`${buyer ? '/api/account/quotes' : '/api/db/quotes'}/${q.id}`); setSelected(d.quote); }
    catch (e: any) { notify('تعذر تحميل تفاصيل الطلب: ' + e.message); }
  };
  const act = async (path: string, body: any, message: string) => {
    if (!selected) return;
    setBusy(true);
    try { await apiRequest(path, { method: 'POST', body }); notify(message); await load(); }
    catch (e: any) { notify('تعذر التنفيذ: ' + e.message); }
    finally { setBusy(false); }
  };
  const sendQuote = () => act(`/api/db/quotes/${selected.id}/quote`, {
    lines: selected.lines.map((l: Row) => ({ id: l.id, quotedUnitPrice: Number(prices[l.id] || 0) })),
    ...(validUntil ? { validUntil } : {}),
  }, 'تم إرسال عرض السعر للعميل');
  const convert = () => act(`/api/db/quotes/${selected.id}/convert`, { warehouseId: whId }, 'تم تحويل العرض إلى طلب بيع');

  if (loading) return <section className="card workspace"><p className="muted">جارٍ تحميل طلبات الأسعار…</p></section>;
  if (failed) return <section className="card workspace"><div className="section-head"><div><h2>طلبات الأسعار</h2><p>تعذر الاتصال بالخادم.</p></div><button className="primary" onClick={() => void load()}>إعادة المحاولة</button></div></section>;

  return <section className="card workspace">
    <div className="section-head"><div>
      <h2>{buyer ? 'عروض الأسعار' : 'طلبات الأسعار وعروض المبيعات'}</h2>
      <p>{buyer ? 'تابع طلباتك، وافق على العرض أو ارفضه، ثم ادفع وأكمل الطلب.'
        : 'دورة كاملة: طلب السعر → إرسال العرض → موافقة العميل → طلب بيع → دفع → توصيل.'}</p>
    </div><button className="ghost" onClick={() => void load()}><RefreshCw size={14}/> تحديث</button></div>

    <div className="workspace-grid">
      <div className="workspace-card"><span className="badge">الطلبات</span><strong>{quotes.length}</strong><small>إجمالي طلبات الأسعار</small></div>
      <div className="workspace-card"><span className="badge">بانتظار العرض</span><strong>{quotes.filter((q) => q.status === 'requested').length}</strong><small>تحتاج تسعير</small></div>
      <div className="workspace-card"><span className="badge">عروض مرسلة</span><strong>{quotes.filter((q) => q.status === 'quoted').length}</strong><small>بانتظار موافقة العميل</small></div>
      <div className="workspace-card"><span className="badge">موافقات</span><strong>{quotes.filter((q) => q.status === 'accepted' || q.status === 'converted').length}</strong><small>جاهزة للبيع</small></div>
    </div>

    <div className="table-wrap"><table><thead><tr><th>رقم الطلب</th><th>العميل</th><th>الوحدات</th><th>القيمة المعروضة</th><th>الحالة</th><th>التاريخ</th></tr></thead><tbody>
      {quotes.length === 0 ? <tr><td colSpan={6}>لا توجد طلبات أسعار بعد.</td></tr> : quotes.map((q) => <tr key={q.id} onClick={() => void detail(q)} style={{ cursor: 'pointer' }}>
        <td dir="ltr">{q.request_no}</td><td>{q.organization_name}</td><td>{n(q.units)}</td><td>{n(q.total)}</td>
        <td><span className={`status ${BADGE[q.status] || 's3'}`}>{LABELS[q.status] || q.status}</span></td><td>{String(q.created_at || '').slice(0, 10)}</td>
      </tr>)}
    </tbody></table></div>

    {selected && <div style={{ marginTop: 16 }}>
      <div className="section-head"><div><h3>تفاصيل الطلب {selected.request_no}</h3><p>{selected.organization_name} · {LABELS[selected.status] || selected.status}</p></div></div>
      {selected.notes && <p className="muted">ملاحظات العميل: {selected.notes}</p>}
      <div className="table-wrap"><table><thead><tr><th>المنتج</th><th>SKU</th><th>العبوة</th><th>الكمية</th><th>سعر الوحدة المعروض</th></tr></thead><tbody>
        {(selected.lines || []).map((l: Row) => <tr key={l.id}>
          <td>{l.product_name}</td><td dir="ltr">{l.sku}</td><td>{l.pack_label || l.variant_sku || l.unit_label || '—'}</td><td>{n(l.quantity)}</td>
          <td>{buyer || selected.status !== 'requested'
            ? n(l.quoted_unit_price)
            : <input type="number" min="0" step="0.01" value={prices[l.id] ?? ''} onChange={(e) => setPrices({ ...prices, [l.id]: e.target.value })} style={{ width: 120 }}/>}</td>
        </tr>)}
      </tbody></table></div>

      <div className="inventory-form purchase-form" style={{ marginTop: 12 }}>
        {!buyer && selected.status === 'requested' && <>
          <label>صلاحية العرض<input type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)}/></label>
          <button className="primary" disabled={busy} onClick={() => void sendQuote()}><Send size={14}/> إرسال عرض السعر</button>
        </>}
        {!buyer && selected.status === 'accepted' && <>
          <label>مستودع التجهيز<select value={whId} onChange={(e) => setWhId(e.target.value)}>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></label>
          <button className="primary" disabled={busy || !whId} onClick={() => void convert()}><ShoppingBag size={14}/> تحويل إلى طلب بيع</button>
        </>}
        {buyer && selected.status === 'quoted' && <>
          <button className="primary" disabled={busy} onClick={() => act(`/api/account/quotes/${selected.id}/accept`, {}, 'تمت الموافقة على العرض')}><CheckCircle2 size={14}/> موافقة على العرض</button>
          <button className="ghost" disabled={busy} onClick={() => act(`/api/account/quotes/${selected.id}/reject`, {}, 'تم رفض العرض')}><XCircle size={14}/> رفض</button>
        </>}
        {selected.sales_order_id && <span className="badge">طلب البيع: {String(selected.sales_order_id).slice(0, 8)}</span>}
      </div>

      {selected.sales_order_id && <div className="inventory-form purchase-form" style={{ marginTop: 10 }}>
        <button className="ghost" disabled={busy} onClick={() => act('/api/db/sales-orders/' + selected.sales_order_id + '/confirm', {}, 'تم تأكيد الطلب')}><FileText size={14}/> تأكيد الطلب</button>
        <button className="ghost" disabled={busy} onClick={() => act('/api/db/sales-orders/' + selected.sales_order_id + '/fulfill', {}, 'تم صرف المخزون')}><ShoppingBag size={14}/> تجهيز وصرف</button>
        <button className="ghost" disabled={busy} onClick={() => act('/api/db/sales-orders/' + selected.sales_order_id + '/deliver', {}, 'تم تأكيد التوصيل')}><Truck size={14}/> توصيل</button>
        <button className="primary" disabled={busy} onClick={() => act('/api/account/orders/' + selected.sales_order_id + '/payments', { providerCode: 'bank_transfer' }, 'تم إرسال تعليمات الدفع')}><Wallet size={14}/> الدفع</button>
      </div>}
    </div>}
  </section>;
}

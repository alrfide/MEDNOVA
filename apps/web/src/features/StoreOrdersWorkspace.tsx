import React, {useCallback, useEffect, useState} from 'react';
import {apiRequest} from '../api/client.mjs';

type Locale = 'ar';
type Props = {notify: (message: string) => void};

const statusLabels: Record<string, string> = {
  placed: 'تم الاستلام', confirmed: 'مؤكد', processing: 'قيد التجهيز',
  shipped: 'تم الشحن', delivered: 'تم التسليم', cancelled: 'ملغي',
};
const nextStatus: Record<string, string[]> = {
  placed: ['confirmed', 'cancelled'], confirmed: ['processing', 'cancelled'],
  processing: ['shipped', 'cancelled'], shipped: ['delivered'], delivered: [], cancelled: [],
};
const money = (value: any, currency: string) => {
  try { return new Intl.NumberFormat('ar-YE', {style: 'currency', currency: currency || 'YER'}).format(Number(value || 0)); }
  catch { return `${Number(value || 0).toFixed(2)} ${currency || 'YER'}`; }
};

export default function StoreOrdersWorkspace({notify}: Props) {
  const [items, setItems] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<any>(null);
  const [detail, setDetail] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [orgs, setOrgs] = useState<any[]>([]);
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [conversion, setConversion] = useState({organizationId: '', warehouseId: ''});

  const load = useCallback(() => {
    setLoading(true);
    const params = new URLSearchParams({limit: '100'});
    if (status) params.set('status', status);
    if (q.trim()) params.set('q', q.trim());
    apiRequest(`/api/admin/store-orders?${params}`)
      .then((data: any) => { setItems(Array.isArray(data.items) ? data.items : []); setTotal(Number(data.total || 0)); })
      .catch(() => notify('تعذر تحميل طلبات المتجر.'))
      .finally(() => setLoading(false));
  }, [notify, status, q]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    Promise.allSettled([
      apiRequest('/api/db/organizations?limit=100'),
      apiRequest('/api/db/warehouses'),
    ]).then(([orgResult, whResult]) => {
      if (orgResult.status === 'fulfilled') {
        const list = Array.isArray((orgResult.value as any).items) ? (orgResult.value as any).items : [];
        setOrgs(list);
        setConversion((current) => ({...current, organizationId: current.organizationId || list[0]?.id || ''}));
      }
      if (whResult.status === 'fulfilled') {
        const list = Array.isArray((whResult.value as any).items) ? (whResult.value as any).items : [];
        setWarehouses(list);
        setConversion((current) => ({...current, warehouseId: current.warehouseId || list[0]?.id || ''}));
      }
    });
  }, []);

  const open = (item: any) => {
    setSelected(item); setDetail(null); setNote('');
    apiRequest(`/api/admin/store-orders/${encodeURIComponent(item.id)}`)
      .then((data: any) => setDetail(data))
      .catch(() => notify('تعذر تحميل تفاصيل الطلب.'));
  };

  const changeStatus = async (next: string) => {
    if (!selected) return;
    setBusy(true);
    try {
      await apiRequest(`/api/admin/store-orders/${encodeURIComponent(selected.id)}/status`, {
        method: 'POST', body: {status: next, note},
      });
      notify(`تم تحديث الطلب إلى ${statusLabels[next] || next}`);
      setNote('');
      load(); open(selected);
    } catch (error: any) { notify(error?.code ? `تعذر التحديث: ${error.code}` : 'تعذر تحديث حالة الطلب.'); }
    finally { setBusy(false); }
  };

  const convert = async () => {
    if (!selected || !conversion.organizationId || !conversion.warehouseId) return;
    setBusy(true);
    try {
      const result: any = await apiRequest(`/api/admin/store-orders/${encodeURIComponent(selected.id)}/convert`, {
        method: 'POST', body: conversion,
      });
      notify(`تم تحويل الطلب إلى أمر البيع ${result.salesOrderNo}`);
      load(); open(selected);
    } catch (error: any) { notify(error?.code ? `تعذر التحويل: ${error.code}` : 'تعذر تحويل الطلب.'); }
    finally { setBusy(false); }
  };

  return <section className="card workspace">
    <div className="section-head"><div><h2>طلبات المتجر الإلكتروني</h2>
      <p>طلبات العملاء والضيوف، تحديث الحالة، والتحويل إلى أمر بيع داخل سير البيع والتسليم.</p></div>
      <span className="badge">{total} طلب</span></div>
    <div className="workspace-tools">
      <div className="search"><input placeholder="ابحث برقم الطلب أو الاسم أو الهاتف" value={q} onChange={(event) => setQ(event.target.value)}/></div>
      <select value={status} onChange={(event) => setStatus(event.target.value)} aria-label="تصفية حسب الحالة">
        <option value="">كل الحالات</option>
        {Object.entries(statusLabels).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
      </select>
      <button className="ghost" onClick={() => { setQ(''); setStatus(''); }}>إعادة تعيين</button>
    </div>
    {loading ? <p>جارٍ تحميل الطلبات…</p> : <div className="table-wrap">
      <table><thead><tr><th>رقم الطلب</th><th>العميل</th><th>الهاتف</th><th>المنطقة</th><th>الأصناف</th><th>الإجمالي</th><th>الحالة</th><th>الدفع</th><th>التاريخ</th></tr></thead>
        <tbody>{items.length === 0 ? <tr><td colSpan={9}>لا توجد طلبات مطابقة.</td></tr> : items.map((item) => <tr key={item.id}>
          <td><button className="link-btn" onClick={() => open(item)} dir="ltr">{item.order_no}</button></td>
          <td>{item.customer_name}</td><td dir="ltr">{item.customer_phone}</td>
          <td>{item.zone_name} — {item.city}</td><td>{item.line_count}</td>
          <td>{money(item.total, item.currency)}</td>
          <td><span className={`status ${item.status === 'delivered' ? 's2' : item.status === 'cancelled' ? 's4' : 's1'}`}>{statusLabels[item.status] || item.status}</span></td>
          <td>{item.payment_status === 'paid' ? 'مدفوع' : item.payment_status === 'awaiting_payment' ? 'بانتظار التحويل' : 'غير مدفوع'}</td>
          <td>{new Date(item.created_at).toLocaleString('ar-YE')}</td>
        </tr>)}</tbody></table>
    </div>}

    {selected && <div className="store-order-admin-detail">
      <div className="section-head"><div><h2>تفاصيل الطلب {selected.order_no}</h2>
        <p>{selected.customer_name} · {selected.customer_phone} · {selected.city}، {selected.address}</p></div>
        <button className="ghost" onClick={() => { setSelected(null); setDetail(null); }}>إغلاق</button></div>
      {!detail ? <p>جارٍ تحميل التفاصيل…</p> : <>
        <div className="table-wrap"><table><thead><tr><th>الصنف</th><th>SKU</th><th>الكمية</th><th>سعر الوحدة</th><th>الإجمالي</th></tr></thead>
          <tbody>{(detail.lines || []).map((line: any) => <tr key={line.id}>
            <td>{line.name}</td><td dir="ltr">{line.sku}</td><td>{line.quantity}</td>
            <td>{money(line.unit_price, detail.order.currency)}</td><td>{money(line.line_total, detail.order.currency)}</td>
          </tr>)}</tbody></table></div>
        <div className="store-order-admin-actions">
          <label>ملاحظة التحديث<input maxLength={300} value={note} onChange={(event) => setNote(event.target.value)}/></label>
          <div className="store-order-admin-buttons">
            {(nextStatus[detail.order.status] || []).map((next) => <button key={next} className={next === 'cancelled' ? 'ghost' : 'primary'}
              disabled={busy} onClick={() => void changeStatus(next)}>
              {next === 'cancelled' ? 'إلغاء الطلب' : `نقل إلى: ${statusLabels[next]}`}
            </button>)}
          </div>
        </div>
        {detail.order.sales_order_id ? <p className="badge">مرتبط بأمر بيع: {detail.order.sales_order_id}</p> : <div className="store-order-admin-convert">
          <div><b>تحويل إلى أمر بيع</b><small>يدخل الطلب في سير عرض السعر والتسليم المعتمد.</small></div>
          <select value={conversion.organizationId} onChange={(event) => setConversion((current) => ({...current, organizationId: event.target.value}))}>
            <option value="">اختر المنشأة…</option>
            {orgs.map((org) => <option key={org.id} value={org.id}>{org.name}</option>)}
          </select>
          <select value={conversion.warehouseId} onChange={(event) => setConversion((current) => ({...current, warehouseId: event.target.value}))}>
            <option value="">اختر المستودع…</option>
            {warehouses.map((warehouse) => <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>)}
          </select>
          <button className="primary" disabled={busy || !conversion.organizationId || !conversion.warehouseId} onClick={() => void convert()}>تحويل الطلب</button>
        </div>}
      </>}
    </div>}
  </section>;
}

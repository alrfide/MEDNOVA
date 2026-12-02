import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Download, Plus, RefreshCw, Trash2, XCircle } from 'lucide-react';
import { apiDownload, apiRequest } from '../api/client.mjs';

type Notify = (message: string) => void;
type Row = Record<string, any>;

const money = (value: any) => Number(value || 0).toLocaleString('ar', { maximumFractionDigits: 2 });
const day = (value: any) => (value ? String(value).slice(0, 10) : '—');
const today = () => new Date().toISOString().slice(0, 10);
const yearStart = () => `${new Date().getFullYear()}-01-01`;

const LABELS: Record<string, string> = {
  WHT_CODE_NOT_FOUND: 'رمز الاستقطاع غير موجود أو غير مفعّل.',
  INVALID_WHT_CODE: 'بيانات رمز الاستقطاع غير مكتملة.',
  INVALID_WHT_CODE_UPDATE: 'لا توجد حقول صالحة لتحديث الرمز.',
  WHT_RATE_INVALID: 'نسبة الاستقطاع يجب أن تكون أكبر من صفر.',
  WHT_AMOUNT_INVALID: 'مبلغ الاستقطاع غير صالح.',
  INVALID_WHT_CERTIFICATE: 'بيانات شهادة الاستقطاع غير مكتملة.',
  WHT_INVOICE_NOT_FOUND: 'الفاتورة غير موجودة أو لا تتبع هذا المورد.',
  WHT_EXCEEDS_INVOICE_OUTSTANDING: 'مبلغ الاستقطاع يتجاوز المتبقي على الفاتورة بعد الاستقطاعات السابقة.',
  WHT_CERTIFICATE_NOT_FOUND: 'شهادة الاستقطاع غير موجودة.',
  WHT_CERTIFICATE_NOT_DRAFT: 'الشهادة ليست مسودة — لا يمكن ترحيلها.',
  WHT_CERTIFICATE_ALREADY_CANCELLED: 'الشهادة ملغاة مسبقاً.',
  WHT_CERTIFICATE_ALREADY_REMITTED: 'تم توريد هذه الشهادة ضمن دفعة — لا يمكن إلغاؤها.',
  WHT_NOTHING_TO_REMIT: 'لا توجد شهادات مرحّلة غير مورّدة في هذه الفترة.',
  WHT_REMITTANCE_EXISTS: 'توجد دفعة توريد لنفس الفترة مسبقاً.',
  WHT_REMITTANCE_NOT_FOUND: 'دفعة التوريد غير موجودة.',
  WHT_REMITTANCE_ALREADY_PAID: 'تم توريد هذه الدفعة مسبقاً.',
  WHT_REMITTANCE_PAID_CANNOT_DELETE: 'لا يمكن حذف دفعة مورّدة.',
  INVALID_WHT_REMITTANCE: 'بيانات دفعة التوريد غير مكتملة.',
  INVALID_WHT_PAYMENT: 'بيانات سداد التوريد غير صالحة.',
  INVALID_DATE_RANGE: 'نطاق التاريخ غير صالح.',
  INVALID_SUPPLIER_ID: 'معرّف المورد غير صالح.',
  SUPPLIER_NOT_FOUND: 'المورد غير موجود.',
  ACCOUNTING_PERIOD_CLOSED: 'الفترة المحاسبية مقفلة — اختر تاريخاً في فترة مفتوحة.',
  JOURNAL_ACCOUNT_UNKNOWN: 'حساب الضريبة المستقطعة غير موجود في دليل الحسابات.',
};
const errorText = (error: any, fallback: string) => {
  const code = error?.code || error?.message || '';
  return LABELS[code] || code || fallback;
};

const saveBlob = (blob: Blob, filename: string) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
};

export function WithholdingTaxWorkspace({ notify }: { notify: Notify }) {
  const [codes, setCodes] = useState<Row[]>([]);
  const [suppliers, setSuppliers] = useState<Row[]>([]);
  const [certificates, setCertificates] = useState<Row[]>([]);
  const [remittances, setRemittances] = useState<Row[]>([]);
  const [report, setReport] = useState<any>(null);
  const [invoices, setInvoices] = useState<Row[]>([]);
  const [range, setRange] = useState({ from: yearStart(), to: today() });
  const [codeForm, setCodeForm] = useState({ code: '', name: '', ratePercent: '' });
  const [certForm, setCertForm] = useState({
    organizationId: '', invoiceId: '', certificateDate: today(), baseAmount: '', whtCode: '', notes: '',
  });
  const [remitForm, setRemitForm] = useState({ periodStart: yearStart(), periodEnd: today(), method: 'bank' as 'bank' | 'cash' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  const activeCodes = useMemo(() => codes.filter(code => code.active), [codes]);
  const selectedSupplier = useMemo(
    () => suppliers.find(supplier => supplier.id === certForm.organizationId),
    [suppliers, certForm.organizationId]
  );

  useEffect(() => {
    let alive = true;
    const query = `from=${range.from}&to=${range.to}`;
    Promise.all([
      apiRequest('/api/db/finance/wht/codes'),
      apiRequest('/api/db/finance/wht/suppliers'),
      apiRequest(`/api/db/finance/wht/certificates?${query}`),
      apiRequest('/api/db/finance/wht/remittances'),
      apiRequest(`/api/db/finance/wht/report?${query}`),
    ]).then(([codeList, supplierList, certificateList, remittanceList, reportData]) => {
      if (!alive) return;
      setCodes(codeList.items || []);
      setSuppliers(supplierList.items || []);
      setCertificates(certificateList.items || []);
      setRemittances(remittanceList.items || []);
      setReport(reportData);
      setCertForm(previous => previous.organizationId ? previous : {
        ...previous, organizationId: supplierList.items?.[0]?.id || '',
      });
    }).catch((e: any) => { if (alive) setError(errorText(e, 'تعذر تحميل بيانات الضريبة المستقطعة.')); });
    return () => { alive = false; };
  }, [reloadKey, range.from, range.to]);

  useEffect(() => {
    if (!certForm.organizationId) { setInvoices([]); return; }
    let alive = true;
    apiRequest(`/api/db/finance/wht/suppliers/${certForm.organizationId}/invoices`).then(result => {
      if (!alive) return;
      setInvoices(result.items || []);
    }).catch(() => { if (alive) setInvoices([]); });
    return () => { alive = false; };
  }, [certForm.organizationId]);

  useEffect(() => {
    if (!selectedSupplier) return;
    if (selectedSupplier.wht_code) {
      setCertForm(previous => previous.whtCode ? previous : { ...previous, whtCode: selectedSupplier.wht_code });
    }
  }, [selectedSupplier]);

  const run = async (action: () => Promise<any>, success: string) => {
    setBusy(true); setError('');
    try {
      const result = await action();
      notify(success);
      setReloadKey(key => key + 1);
      return result;
    } catch (e: any) {
      setError(errorText(e, 'فشل تنفيذ العملية.'));
    } finally { setBusy(false); }
  };

  const createCode = () => {
    const rate = Number(codeForm.ratePercent) / 100;
    if (!codeForm.code.trim() || !codeForm.name.trim() || !(rate > 0)) {
      setError('أدخل رمز الاستقطاع واسمه ونسبته (أكبر من صفر).'); return;
    }
    return run(async () => {
      await apiRequest('/api/db/finance/wht/codes', {
        method: 'POST', body: {
          code: codeForm.code.trim().toUpperCase(), name: codeForm.name.trim(), rate,
        },
      });
      setCodeForm({ code: '', name: '', ratePercent: '' });
    }, 'تم إضافة رمز الاستقطاع');
  };

  const createCertificate = () => {
    if (!certForm.organizationId || !certForm.whtCode || !(Number(certForm.baseAmount) > 0)) {
      setError('اختر المورد ورمز الاستقطاع وأدخل الوعاء.'); return;
    }
    return run(async () => {
      await apiRequest('/api/db/finance/wht/certificates', {
        method: 'POST', body: {
          organizationId: certForm.organizationId,
          invoiceId: certForm.invoiceId || null,
          certificateDate: certForm.certificateDate,
          baseAmount: Number(certForm.baseAmount),
          whtCode: certForm.whtCode,
          notes: certForm.notes || null,
        },
      });
      setCertForm({ ...certForm, invoiceId: '', baseAmount: '', notes: '' });
    }, 'تم إنشاء شهادة الاستقطاع كمسودة');
  };

  const postCertificate = (item: Row) => {
    if (!confirm(`ترحيل الشهادة ${item.certificate_no}؟ سيُقيَّد مدين ذمم المورد ودائن الضريبة المستقطعة.`)) return;
    return run(() => apiRequest(`/api/db/finance/wht/certificates/${item.id}/post`, { method: 'POST', body: {} }), 'تم ترحيل شهادة الاستقطاع');
  };

  const cancelCertificate = (item: Row) => {
    const reason = prompt(`سبب إلغاء الشهادة ${item.certificate_no}`, 'إلغاء شهادة اختبار');
    if (reason === null) return;
    return run(() => apiRequest(`/api/db/finance/wht/certificates/${item.id}/cancel`, {
      method: 'POST', body: { reason },
    }), 'تم إلغاء الشهادة وعكس قيدها إن كان مرحّلاً');
  };

  const createRemittance = () => run(async () => {
    await apiRequest('/api/db/finance/wht/remittances', {
      method: 'POST', body: {
        periodStart: remitForm.periodStart, periodEnd: remitForm.periodEnd,
        paymentAccountCode: remitForm.method === 'bank' ? '1010' : '1000',
      },
    });
  }, 'تم إنشاء دفعة التوريد كمسودة');

  const payRemittance = (item: Row) => {
    if (!confirm(`توريد ${money(item.amount)} عن الفترة ${day(item.period_start)} → ${day(item.period_end)}؟`)) return;
    return run(() => apiRequest(`/api/db/finance/wht/remittances/${item.id}/pay`, {
      method: 'POST', body: { date: today(), method: remitForm.method },
    }), 'تم توريد الضريبة المستقطعة وترحيل القيد');
  };

  const deleteRemittance = (item: Row) => {
    if (!confirm('حذف دفعة التوريد المسودة؟')) return;
    return run(() => apiRequest(`/api/db/finance/wht/remittances/${item.id}`, { method: 'DELETE' }), 'تم حذف دفعة التوريد');
  };

  const exportReport = () => run(async () => {
    const blob = await apiDownload(`/api/db/finance/wht/report?from=${range.from}&to=${range.to}&format=csv`);
    saveBlob(blob, `wht-${range.from}-${range.to}.csv`);
  }, 'تم تنزيل تقرير الاستقطاع');

  const statusLabel = (status: string) => status === 'posted' ? 'مرحّلة' : status === 'cancelled' ? 'ملغاة' : status === 'paid' ? 'مورّدة' : 'مسودة';

  return <div>
    {error && <p className="status s4" role="alert">{error}</p>}

    <div className="section-head inventory-table-head">
      <div><h3>الضريبة المستقطعة من الموردين</h3><p>رموز استقطاع قابلة للتهيئة، شهادات استقطاع على فواتير المشتريات، ترحيلها على حساب 2250، وتوريد شهري للجهة الضريبية.</p></div>
      <div className="workspace-tools"><button className="ghost" disabled={busy} onClick={() => setReloadKey(key => key + 1)}><RefreshCw size={14}/> تحديث</button></div>
    </div>

    <h4>رموز الاستقطاع</h4>
    <div className="inventory-form purchase-form">
      <label>الرمز<input value={codeForm.code} placeholder="WHT-SERV" onChange={e => setCodeForm({ ...codeForm, code: e.target.value })}/></label>
      <label>الاسم<input value={codeForm.name} placeholder="استقطاع خدمات" onChange={e => setCodeForm({ ...codeForm, name: e.target.value })}/></label>
      <label>النسبة %<input type="number" min="0" max="100" step="0.01" value={codeForm.ratePercent} onChange={e => setCodeForm({ ...codeForm, ratePercent: e.target.value })}/></label>
      <button className="primary" disabled={busy} onClick={() => void createCode()}><Plus size={14}/> إضافة رمز</button>
    </div>
    <div className="table-wrap"><table>
      <thead><tr><th>الرمز</th><th>الاسم</th><th>النسبة</th><th>حساب الالتزام</th><th>الحالة</th></tr></thead>
      <tbody>
        {codes.length === 0 ? <tr><td colSpan={5}>لا توجد رموز استقطاع — أضف رمزاً أولاً.</td></tr>
          : codes.map(code => <tr key={code.code}>
            <td>{code.code}</td><td>{code.name}</td>
            <td className="cat-num">{(Number(code.rate) * 100).toFixed(2)}%</td>
            <td>{code.account_code} {code.account_name || ''}</td>
            <td>{code.active ? <span className="badge">مفعّل</span> : <span className="badge">موقوف</span>}</td>
          </tr>)}
      </tbody>
    </table></div>

    <h4>شهادة استقطاع جديدة</h4>
    <div className="inventory-form purchase-form">
      <label>المورد<select value={certForm.organizationId} onChange={e => setCertForm({
        ...certForm, organizationId: e.target.value, invoiceId: '', whtCode: '',
      })}>
        <option value="">اختر مورداً</option>
        {suppliers.map(supplier => <option key={supplier.id} value={supplier.id}>{supplier.name}{supplier.exempt ? ' — معفى' : ''}</option>)}
      </select></label>
      <label>الفاتورة (اختياري)<select value={certForm.invoiceId} onChange={e => setCertForm({ ...certForm, invoiceId: e.target.value })}>
        <option value="">بدون ربط بفاتورة</option>
        {invoices.map(invoice => <option key={invoice.id} value={invoice.id}>
          {invoice.invoice_no} — متبقٍ {money(invoice.outstanding)}
        </option>)}
      </select></label>
      <label>التاريخ<input type="date" value={certForm.certificateDate} onChange={e => setCertForm({ ...certForm, certificateDate: e.target.value })}/></label>
      <label>الوعاء<input type="number" min="0" step="0.01" value={certForm.baseAmount} onChange={e => setCertForm({ ...certForm, baseAmount: e.target.value })}/></label>
      <label>رمز الاستقطاع<select value={certForm.whtCode} onChange={e => setCertForm({ ...certForm, whtCode: e.target.value })}>
        <option value="">اختر رمزاً</option>
        {activeCodes.map(code => <option key={code.code} value={code.code}>{code.code} — {(Number(code.rate) * 100).toFixed(2)}%</option>)}
      </select></label>
      <label>ملاحظات<input value={certForm.notes} onChange={e => setCertForm({ ...certForm, notes: e.target.value })}/></label>
      <button className="primary" disabled={busy || selectedSupplier?.exempt} onClick={() => void createCertificate()}><Plus size={14}/> إنشاء شهادة</button>
    </div>
    {selectedSupplier?.exempt && <p className="muted">هذا المورد معلَّم كمعفى من الاستقطاع — أزل الإعفاء من ملفه قبل إنشاء شهادة.</p>}

    <h4>الشهادات</h4>
    <div className="table-wrap"><table>
      <thead><tr><th>الرقم</th><th>المورد</th><th>الفاتورة</th><th>التاريخ</th><th>الوعاء</th><th>النسبة</th><th>الاستقطاع</th><th>الحالة</th><th>إجراء</th></tr></thead>
      <tbody>
        {certificates.length === 0 ? <tr><td colSpan={9}>لا توجد شهادات في هذه الفترة.</td></tr>
          : certificates.map(item => <tr key={item.id}>
            <td>{item.certificate_no}</td><td>{item.supplier_name}</td><td>{item.invoice_no || '—'}</td>
            <td>{day(item.certificate_date)}</td><td className="cat-num">{money(item.base_amount)}</td>
            <td className="cat-num">{(Number(item.rate) * 100).toFixed(2)}%</td>
            <td className="cat-num"><b>{money(item.wht_amount)}</b></td>
            <td>{statusLabel(item.status)}</td>
            <td className="workspace-tools">
              {item.status === 'draft' && <button className="ghost" disabled={busy} onClick={() => void postCertificate(item)}><CheckCircle2 size={14}/> ترحيل</button>}
              {item.status !== 'cancelled' && !item.remittance_id && <button className="ghost" disabled={busy} onClick={() => void cancelCertificate(item)}><XCircle size={14}/> إلغاء</button>}
            </td>
          </tr>)}
      </tbody>
    </table></div>

    <div className="section-head inventory-table-head" style={{ marginTop: 14 }}>
      <div><h3>تقرير الاستقطاع</h3><p>من {day(range.from)} إلى {day(range.to)} — المتبقي = المرحّل − المورّد.</p></div>
      <div className="workspace-tools">
        <input type="date" value={range.from} onChange={e => setRange({ ...range, from: e.target.value })}/>
        <input type="date" value={range.to} onChange={e => setRange({ ...range, to: e.target.value })}/>
        <button className="ghost" disabled={busy} onClick={() => void exportReport()}><Download size={14}/> CSV</button>
      </div>
    </div>
    {report && <div>
      <div className="workspace-grid">
        <div className="workspace-card"><span className="badge">الشهادات</span><strong>{report.totals.certificate_count}</strong></div>
        <div className="workspace-card"><span className="badge">الوعاء</span><strong>{money(report.totals.base_amount)}</strong></div>
        <div className="workspace-card"><span className="badge">الاستقطاع</span><strong>{money(report.totals.wht_amount)}</strong></div>
        <div className="workspace-card"><span className="badge">المرحّل</span><strong>{money(report.totals.posted_amount)}</strong></div>
        <div className="workspace-card"><span className="badge">المورّد</span><strong>{money(report.totals.remitted_amount)}</strong></div>
        <div className="workspace-card"><span className="badge">المتبقي</span><strong>{money(report.totals.outstanding)}</strong></div>
      </div>
      <div className="table-wrap"><table>
        <thead><tr><th>المورد</th><th>عدد الشهادات</th><th>الوعاء</th><th>الاستقطاع</th><th>المرحّل</th><th>المورّد</th><th>المتبقي</th></tr></thead>
        <tbody>
          {report.rows.length === 0 ? <tr><td colSpan={7}>لا توجد حركة استقطاع في الفترة.</td></tr>
            : report.rows.map((row: Row) => <tr key={row.organization_id}>
              <td>{row.supplier_name}</td><td>{row.certificate_count}</td>
              <td className="cat-num">{money(row.base_amount)}</td><td className="cat-num">{money(row.wht_amount)}</td>
              <td className="cat-num">{money(row.posted_amount)}</td><td className="cat-num">{money(row.remitted_amount)}</td>
              <td className="cat-num"><b>{money(row.outstanding)}</b></td>
            </tr>)}
        </tbody>
      </table></div>
    </div>}

    <h4>دفعات التوريد</h4>
    <div className="inventory-form purchase-form">
      <label>من<input type="date" value={remitForm.periodStart} onChange={e => setRemitForm({ ...remitForm, periodStart: e.target.value })}/></label>
      <label>إلى<input type="date" value={remitForm.periodEnd} onChange={e => setRemitForm({ ...remitForm, periodEnd: e.target.value })}/></label>
      <label>طريقة السداد<select value={remitForm.method} onChange={e => setRemitForm({ ...remitForm, method: e.target.value as 'bank' | 'cash' })}>
        <option value="bank">بنك</option><option value="cash">صندوق</option>
      </select></label>
      <button className="primary" disabled={busy} onClick={() => void createRemittance()}><Plus size={14}/> إنشاء دفعة</button>
    </div>
    <div className="table-wrap"><table>
      <thead><tr><th>الفترة</th><th>المبلغ</th><th>الشهادات</th><th>الحالة</th><th>تاريخ السداد</th><th>إجراء</th></tr></thead>
      <tbody>
        {remittances.length === 0 ? <tr><td colSpan={6}>لا توجد دفعات توريد.</td></tr>
          : remittances.map(item => <tr key={item.id}>
            <td>{day(item.period_start)} → {day(item.period_end)}</td>
            <td className="cat-num">{money(item.amount)}</td><td>{item.certificate_count}</td>
            <td>{statusLabel(item.status)}</td><td>{day(item.paid_at)}</td>
            <td className="workspace-tools">
              {item.status === 'draft' && <>
                <button className="ghost" disabled={busy} onClick={() => void payRemittance(item)}><CheckCircle2 size={14}/> توريد</button>
                <button className="ghost" disabled={busy} onClick={() => void deleteRemittance(item)}><Trash2 size={14}/> حذف</button>
              </>}
            </td>
          </tr>)}
      </tbody>
    </table></div>
  </div>;
}

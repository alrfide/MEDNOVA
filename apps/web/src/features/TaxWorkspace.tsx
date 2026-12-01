import React, { useEffect, useState } from 'react';
import { CheckCircle2, FileText, Plus, RefreshCw, Trash2, Wallet } from 'lucide-react';
import { apiRequest } from '../api/client.mjs';

type Notify = (message: string) => void;
type Row = Record<string, any>;

const money = (value: any) => Number(value || 0).toLocaleString('ar', { maximumFractionDigits: 2 });
const day = (value: any) => (value ? String(value).slice(0, 10) : '—');
const yearStart = () => `${new Date().getFullYear()}-01-01`;
const today = () => new Date().toISOString().slice(0, 10);

const LABELS: Record<string, string> = {
  TAX_CODE_NOT_FOUND: 'رمز الضريبة غير موجود.',
  TAX_RETURN_NOT_FOUND: 'الإقرار الضريبي غير موجود.',
  TAX_RETURN_ALREADY_FILED: 'تم تقديم هذا الإقرار مسبقاً — لا يمكن تعديله.',
  TAX_RETURN_ALREADY_PAID: 'تم سداد هذا الإقرار مسبقاً.',
  TAX_RETURN_NOT_FILED: 'يجب تقديم الإقرار قبل سداده.',
  TAX_RETURN_NOTHING_TO_PAY: 'لا يوجد صافي ضريبة مستحقة للسداد.',
  TAX_RETURN_FILED_CANNOT_DELETE: 'لا يمكن حذف إقرار مُقدَّم.',
  INVALID_TAX_RANGE: 'نطاق التاريخ غير صالح.',
  INVALID_TAX_RETURN: 'بيانات الإقرار غير مكتملة.',
  INVALID_TAX_PAYMENT: 'بيانات السداد غير صالحة.',
  INVALID_TAX_RETURN_ID: 'معرّف الإقرار غير صالح.',
  FISCAL_YEAR_NOT_FOUND: 'السنة المالية غير موجودة.',
  ACCOUNTING_PERIOD_CLOSED: 'الفترة المحاسبية مقفلة — اختر تاريخاً في فترة مفتوحة.',
};

const errorText = (error: any, fallback: string) => {
  const code = error?.code || error?.message || '';
  return LABELS[code] || code || fallback;
};

export function TaxWorkspace({ notify }: { notify: Notify }) {
  const [codes, setCodes] = useState<Row[]>([]);
  const [returns, setReturns] = useState<Row[]>([]);
  const [years, setYears] = useState<Row[]>([]);
  const [summary, setSummary] = useState<any>(null);
  const [taxCode, setTaxCode] = useState('VAT5');
  const [from, setFrom] = useState(yearStart());
  const [to, setTo] = useState(today());
  const [form, setForm] = useState({ periodStart: yearStart(), periodEnd: today(), fiscalYearId: '', notes: '' });
  const [method, setMethod] = useState<'bank' | 'cash'>('bank');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let alive = true;
    Promise.all([
      apiRequest('/api/db/finance/tax/codes'),
      apiRequest('/api/db/finance/tax/returns'),
      apiRequest('/api/db/finance/fiscal-years'),
    ]).then(([codeList, returnList, yearList]) => {
      if (!alive) return;
      setCodes(codeList.items || []);
      setReturns(returnList.items || []);
      setYears(yearList.items || []);
      setForm(previous => previous.fiscalYearId ? previous : { ...previous, fiscalYearId: yearList.items?.[0]?.id || '' });
      const code = (codeList.items || []).find((item: Row) => Number(item.rate) > 0) || (codeList.items || [])[0];
      if (code) setTaxCode(code.code);
    }).catch((e: any) => { if (alive) setError(errorText(e, 'تعذر تحميل بيانات الضريبة.')); });
    return () => { alive = false; };
  }, [reloadKey]);

  useEffect(() => {
    let alive = true;
    setBusy(true);
    apiRequest(`/api/db/finance/tax/summary?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&taxCode=${encodeURIComponent(taxCode)}`)
      .then(result => { if (alive) { setSummary(result); setError(''); } })
      .catch((e: any) => { if (alive) setError(errorText(e, 'تعذر حساب ملخص الضريبة.')); })
      .finally(() => { if (alive) setBusy(false); });
    return () => { alive = false; };
  }, [from, to, taxCode, reloadKey]);

  const run = async (action: () => Promise<any>, success: string) => {
    setBusy(true); setError('');
    try {
      await action();
      notify(success);
      setReloadKey(key => key + 1);
    } catch (e: any) {
      setError(errorText(e, 'فشل تنفيذ العملية.'));
    } finally { setBusy(false); }
  };

  const createReturn = () => {
    if (!form.periodStart || !form.periodEnd || form.periodStart > form.periodEnd) { setError(LABELS.INVALID_TAX_RANGE); return; }
    return run(() => apiRequest('/api/db/finance/tax/returns', { method: 'POST', body: {
      taxCode, periodStart: form.periodStart, periodEnd: form.periodEnd,
      fiscalYearId: form.fiscalYearId || null, notes: form.notes.trim() || null,
    } }), 'تم حفظ الإقرار الضريبي');
  };

  const fileReturn = (item: Row) => {
    if (!confirm(`تقديم إقرار ${item.tax_code} للفترة ${day(item.period_start)} → ${day(item.period_end)}؟`)) return;
    return run(() => apiRequest(`/api/db/finance/tax/returns/${item.id}/file`, { method: 'POST', body: {} }), 'تم تقديم الإقرار الضريبي');
  };

  const payReturn = (item: Row) => {
    return run(() => apiRequest(`/api/db/finance/tax/returns/${item.id}/pay`, { method: 'POST', body: { method } }), 'تم سداد الضريبة وترحيل القيد');
  };

  const removeReturn = (item: Row) => {
    if (!confirm('حذف الإقرار المسودة؟')) return;
    return run(() => apiRequest(`/api/db/finance/tax/returns/${item.id}`, { method: 'DELETE' }), 'تم حذف الإقرار');
  };

  const statusLabel = (status: string) => status === 'paid' ? 'مسدّد' : status === 'filed' ? 'مُقدَّم' : 'مسودة';

  return <div>
    {error && <p className="status s4" role="alert">{error}</p>}

    <div className="section-head inventory-table-head">
      <div><h3>الضريبة والقيمة المضافة</h3><p>ملخص ضريبة المخرجات من حساب 2200 وضريبة المدخلات من حساب 1205 على الحركة المرحّلة، مع إقرارات دورية وتقديم وسداد.</p></div>
      <div className="workspace-tools"><button className="ghost" disabled={busy} onClick={() => setReloadKey(key => key + 1)}><RefreshCw size={14}/> تحديث</button></div>
    </div>

    <div className="inventory-form purchase-form">
      <label>رمز الضريبة<select value={taxCode} onChange={e => setTaxCode(e.target.value)}>
        {codes.map(code => <option key={code.code} value={code.code}>{code.code} — {code.name} ({Number(code.rate)}%)</option>)}
      </select></label>
      <label>من<input type="date" value={from} onChange={e => setFrom(e.target.value)}/></label>
      <label>إلى<input type="date" value={to} onChange={e => setTo(e.target.value)}/></label>
    </div>

    {summary && <div>
      <div className="workspace-grid">
        <div className="workspace-card"><span className="badge">ضريبة المخرجات</span><strong>{money(summary.output_tax)}</strong></div>
        <div className="workspace-card"><span className="badge">ضريبة المدخلات</span><strong>{money(summary.input_tax)}</strong></div>
        <div className="workspace-card"><span className="badge">صافي المستحق</span><strong>{money(summary.net_tax)}</strong></div>
        <div className="workspace-card"><span className="badge">قيود الفترة</span><strong>{summary.journal_count}</strong></div>
      </div>

      <div className="table-wrap"><table>
        <thead><tr><th>الشهر</th><th>ضريبة المخرجات</th><th>ضريبة المدخلات</th><th>الصافي</th></tr></thead>
        <tbody>
          {(summary.monthly || []).length === 0 ? <tr><td colSpan={4}>لا توجد حركة ضريبية في هذه الفترة.</td></tr>
            : summary.monthly.map((row: Row) => <tr key={row.month}>
              <td>{row.month}</td>
              <td className="cat-num">{money(row.output_tax)}</td>
              <td className="cat-num">{money(row.input_tax)}</td>
              <td className="cat-num"><b>{money(row.net_tax)}</b></td>
            </tr>)}
        </tbody>
      </table></div>
    </div>}

    <h4>إنشاء إقرار ضريبي</h4>
    <div className="inventory-form purchase-form">
      <label>من<input type="date" value={form.periodStart} onChange={e => setForm({ ...form, periodStart: e.target.value })}/></label>
      <label>إلى<input type="date" value={form.periodEnd} onChange={e => setForm({ ...form, periodEnd: e.target.value })}/></label>
      <label>السنة المالية<select value={form.fiscalYearId} onChange={e => setForm({ ...form, fiscalYearId: e.target.value })}>
        <option value="">بدون ربط</option>
        {years.map(year => <option key={year.id} value={year.id}>{year.name}</option>)}
      </select></label>
      <label>ملاحظات<input value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} placeholder="اختياري"/></label>
      <button className="primary" disabled={busy} onClick={() => void createReturn()}><Plus size={14}/> حفظ الإقرار</button>
    </div>

    <h4>الإقرارات الضريبية</h4>
    <div className="inventory-form purchase-form">
      <label>طريقة السداد<select value={method} onChange={e => setMethod(e.target.value as 'bank' | 'cash')}>
        <option value="bank">بنك</option><option value="cash">صندوق</option>
      </select></label>
    </div>

    <div className="table-wrap"><table>
      <thead><tr><th>الرمز</th><th>الفترة</th><th>المخرجات</th><th>المدخلات</th><th>الصافي</th><th>الحالة</th><th>الإجراءات</th></tr></thead>
      <tbody>
        {returns.length === 0 ? <tr><td colSpan={7}>لا توجد إقرارات ضريبية بعد.</td></tr>
          : returns.map(item => <tr key={item.id}>
            <td>{item.tax_code}</td>
            <td>{day(item.period_start)} → {day(item.period_end)}</td>
            <td className="cat-num">{money(item.output_tax)}</td>
            <td className="cat-num">{money(item.input_tax)}</td>
            <td className="cat-num"><b>{money(item.net_tax)}</b></td>
            <td>{statusLabel(item.status)}</td>
            <td>
              {item.status === 'draft' && <>
                <button className="ghost" disabled={busy} onClick={() => void fileReturn(item)}><FileText size={14}/> تقديم</button>
                <button className="ghost" disabled={busy} onClick={() => void removeReturn(item)}><Trash2 size={14}/> حذف</button>
              </>}
              {item.status === 'filed' && <button className="primary" disabled={busy || Number(item.net_tax) <= 0} onClick={() => void payReturn(item)}><Wallet size={14}/> سداد</button>}
              {item.status === 'paid' && <span className="badge"><CheckCircle2 size={14}/> مسدّد</span>}
            </td>
          </tr>)}
      </tbody>
    </table></div>
  </div>;
}

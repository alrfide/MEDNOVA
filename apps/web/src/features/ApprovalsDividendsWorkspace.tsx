import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, FileText, Plus, RefreshCw, Trash2, XCircle } from 'lucide-react';
import { apiRequest } from '../api/client.mjs';

type Notify = (message: string) => void;
type Row = Record<string, any>;

const money = (value: any) => Number(value || 0).toLocaleString('ar', { maximumFractionDigits: 2 });
const day = (value: any) => (value ? String(value).slice(0, 10) : '—');
const today = () => new Date().toISOString().slice(0, 10);

const LABELS: Record<string, string> = {
  INVALID_APPROVAL_REQUEST: 'بيانات طلب الموافقة غير مكتملة.',
  INVALID_APPROVAL_ID: 'معرّف طلب الموافقة غير صالح.',
  APPROVAL_NOT_FOUND: 'طلب الموافقة غير موجود.',
  APPROVAL_NOT_PENDING: 'الطلب ليس قيد الانتظار.',
  APPROVAL_ALREADY_PENDING: 'يوجد طلب موافقة معلّق لهذا القيد مسبقاً.',
  APPROVAL_REASON_REQUIRED: 'سبب الرفض مطلوب.',
  JOURNAL_NOT_FOUND: 'القيد غير موجود.',
  JOURNAL_NOT_DRAFT: 'القيد ليس مسودة — لا يمكن طلب موافقة أو اعتماده.',
  JOURNAL_ACCOUNT_NOT_POSTABLE: 'القيد يحتوي حساباً تجميعياً — لا يمكن ترحيله.',
  ACCOUNTING_PERIOD_CLOSED: 'الفترة المحاسبية مقفلة.',
  INVALID_PARTNER: 'بيانات الشريك غير مكتملة.',
  INVALID_PARTNER_UPDATE: 'لا توجد حقول صالحة لتحديث الشريك.',
  PARTNER_NOT_FOUND: 'الشريك غير موجود.',
  PARTNER_UNKNOWN: 'أحد الشركاء غير موجود أو غير مفعّل.',
  INVALID_DIVIDEND: 'بيانات توزيع الأرباح غير مكتملة.',
  DUPLICATE_PARTNER: 'لا يمكن تكرار الشريك في التوزيع نفسه.',
  DIVIDEND_AMOUNT_INVALID: 'إجمالي التوزيع يجب أن يكون أكبر من صفر.',
  DIVIDEND_NOT_FOUND: 'توزيع الأرباح غير موجود.',
  DIVIDEND_NOT_DRAFT: 'التوزيع ليس مسودة.',
  DIVIDEND_NOT_POSTED: 'يجب ترحيل التوزيع قبل سداده.',
  DIVIDEND_ALREADY_CANCELLED: 'التوزيع ملغى مسبقاً.',
  DIVIDEND_REASON_REQUIRED: 'سبب الإلغاء مطلوب.',
  INVALID_DIVIDEND_PAYMENT: 'بيانات سداد التوزيع غير صالحة.',
  INVALID_DIVIDEND_ID: 'معرّف التوزيع غير صالح.',
  INVALID_FISCAL_YEAR_ID: 'معرّف السنة المالية غير صالح.',
};
const errorText = (error: any, fallback: string) => {
  const code = error?.code || error?.message || '';
  return LABELS[code] || code || fallback;
};

const emptyDividendLine = () => ({ partnerId: '', amount: '' });

export function ApprovalsDividendsWorkspace({ notify }: { notify: Notify }) {
  const [approvals, setApprovals] = useState<Row[]>([]);
  const [draftJournals, setDraftJournals] = useState<Row[]>([]);
  const [partners, setPartners] = useState<Row[]>([]);
  const [dividends, setDividends] = useState<Row[]>([]);
  const [years, setYears] = useState<Row[]>([]);
  const [detail, setDetail] = useState<any>(null);
  const [report, setReport] = useState<any>(null);
  const [approvalForm, setApprovalForm] = useState({ journalEntryId: '', notes: '' });
  const [partnerForm, setPartnerForm] = useState({ code: '', name: '', sharePercent: '', notes: '' });
  const [dividendForm, setDividendForm] = useState({
    declarationDate: today(), fiscalYearId: '', paymentAccountCode: '1010', notes: '',
  });
  const [dividendLines, setDividendLines] = useState<Row[]>([emptyDividendLine()]);
  const [reportYear, setReportYear] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  const activePartners = useMemo(() => partners.filter(partner => partner.active), [partners]);
  const dividendTotal = useMemo(
    () => dividendLines.reduce((sum, line) => sum + Number(line.amount || 0), 0),
    [dividendLines]
  );

  useEffect(() => {
    let alive = true;
    Promise.all([
      apiRequest('/api/db/finance/approvals'),
      apiRequest('/api/db/finance/journal-entries?status=draft&limit=100').catch(() => ({ items: [] })),
      apiRequest('/api/db/finance/partners'),
      apiRequest('/api/db/finance/dividends'),
      apiRequest('/api/db/finance/fiscal-years').catch(() => ({ items: [] })),
    ]).then(([approvalList, journalList, partnerList, dividendList, yearList]) => {
      if (!alive) return;
      setApprovals(approvalList.items || []);
      setDraftJournals(journalList.items || []);
      setPartners(partnerList.items || []);
      setDividends(dividendList.items || []);
      setYears(yearList.items || []);
      setDividendForm(previous => previous.fiscalYearId ? previous : {
        ...previous, fiscalYearId: yearList.items?.[0]?.id || '',
      });
      setReportYear(previous => previous || (yearList.items?.[0]?.id || ''));
      setApprovalForm(previous => previous.journalEntryId ? previous : {
        ...previous, journalEntryId: journalList.items?.[0]?.id || '',
      });
    }).catch((e: any) => { if (alive) setError(errorText(e, 'تعذر تحميل الموافقات والأرباح.')); });
    return () => { alive = false; };
  }, [reloadKey]);

  useEffect(() => {
    let alive = true;
    apiRequest(`/api/db/finance/dividends/report${reportYear ? `?fiscalYearId=${reportYear}` : ''}`)
      .then(data => { if (alive) setReport(data); })
      .catch((e: any) => { if (alive) setError(errorText(e, 'تعذر تحميل تقرير التوزيع.')); });
    return () => { alive = false; };
  }, [reportYear, reloadKey]);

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

  const requestApproval = () => {
    if (!approvalForm.journalEntryId) { setError('اختر قيداً مسودة.'); return; }
    return run(async () => {
      await apiRequest('/api/db/finance/approvals', {
        method: 'POST', body: {
          journalEntryId: approvalForm.journalEntryId, notes: approvalForm.notes || undefined,
        },
      });
      setApprovalForm({ journalEntryId: '', notes: '' });
    }, 'تم إرسال القيد لطلب الموافقة');
  };

  const approve = (item: Row) => {
    if (!confirm(`اعتماد القيد "${item.journal_description}" وترحيله؟`)) return;
    return run(() => apiRequest(`/api/db/finance/approvals/${item.id}/approve`, { method: 'POST', body: {} }),
      'تم اعتماد القيد وترحيله');
  };

  const reject = (item: Row) => {
    const reason = prompt('سبب رفض القيد (إلزامي)');
    if (!reason || !reason.trim()) return;
    return run(() => apiRequest(`/api/db/finance/approvals/${item.id}/reject`, {
      method: 'POST', body: { reason: reason.trim() },
    }), 'تم رفض طلب الموافقة');
  };

  const cancelApproval = (item: Row) => {
    if (!confirm('سحب طلب الموافقة؟')) return;
    return run(() => apiRequest(`/api/db/finance/approvals/${item.id}/cancel`, { method: 'POST', body: {} }),
      'تم سحب طلب الموافقة');
  };

  const createPartner = () => {
    if (!partnerForm.code.trim() || !partnerForm.name.trim()) { setError('أدخل رمز الشريك واسمه.'); return; }
    return run(async () => {
      await apiRequest('/api/db/finance/partners', {
        method: 'POST', body: {
          code: partnerForm.code.trim(), name: partnerForm.name.trim(),
          sharePercent: Number(partnerForm.sharePercent || 0),
          notes: partnerForm.notes || undefined,
        },
      });
      setPartnerForm({ code: '', name: '', sharePercent: '', notes: '' });
    }, 'تم إضافة الشريك');
  };

  const togglePartner = (partner: Row) => run(
    () => apiRequest(`/api/db/finance/partners/${partner.id}`, { method: 'PUT', body: { active: !partner.active } }),
    partner.active ? 'تم تعطيل الشريك' : 'تم تفعيل الشريك'
  );

  const createDividend = () => {
    const lines = dividendLines
      .filter(line => line.partnerId && Number(line.amount) > 0)
      .map(line => ({ partnerId: line.partnerId, amount: Number(line.amount) }));
    if (lines.length === 0) { setError('أضف شريكاً واحداً على الأقل بمبلغ موجب.'); return; }
    return run(async () => {
      await apiRequest('/api/db/finance/dividends', {
        method: 'POST', body: {
          declarationDate: dividendForm.declarationDate,
          fiscalYearId: dividendForm.fiscalYearId || undefined,
          paymentAccountCode: dividendForm.paymentAccountCode,
          notes: dividendForm.notes || undefined,
          lines,
        },
      });
      setDividendLines([emptyDividendLine()]);
      setDividendForm({ ...dividendForm, notes: '' });
    }, 'تم إنشاء توزيع الأرباح كمسودة');
  };

  const openDetail = (item: Row) => run(async () => {
    const result = await apiRequest(`/api/db/finance/dividends/${item.id}`);
    setDetail(result);
  }, 'تم تحميل تفاصيل التوزيع');

  const postDividend = (item: Row) => {
    if (!confirm(`ترحيل توزيع ${item.declaration_no} بمبلغ ${money(item.total_amount)}؟ سيُقيَّد مدين 3200 / دائن 2260.`)) return;
    return run(() => apiRequest(`/api/db/finance/dividends/${item.id}/post`, { method: 'POST', body: {} }),
      'تم ترحيل توزيع الأرباح');
  };

  const payDividend = (item: Row) => {
    if (!confirm(`سداد توزيع ${item.declaration_no} من ${item.payment_account_code === '1000' ? 'الصندوق' : 'البنك'}؟`)) return;
    return run(() => apiRequest(`/api/db/finance/dividends/${item.id}/pay`, {
      method: 'POST', body: { date: today(), method: item.payment_account_code === '1000' ? 'cash' : 'bank' },
    }), 'تم سداد توزيع الأرباح');
  };

  const cancelDividend = (item: Row) => {
    const reason = prompt(`سبب إلغاء توزيع ${item.declaration_no}`, 'إلغاء توزيع أرباح');
    if (reason === null) return;
    return run(() => apiRequest(`/api/db/finance/dividends/${item.id}/cancel`, {
      method: 'POST', body: { reason },
    }), 'تم إلغاء التوزيع وعكس قيوده');
  };

  const statusLabel = (status: string) => status === 'paid' ? 'مسدّد' : status === 'posted' ? 'مرحّل'
    : status === 'cancelled' ? 'ملغى' : status === 'approved' ? 'معتمد' : status === 'rejected' ? 'مرفوض' : 'مسودة';

  return <div>
    {error && <p className="status s4" role="alert">{error}</p>}

    <div className="section-head inventory-table-head">
      <div><h3>الموافقات والأرباح الموزعة</h3><p>اعتماد القيود المسودة عبر مسار موافقة، وتوزيع الأرباح على الشركاء مع ترحيل الاستحقاق والسداد.</p></div>
      <div className="workspace-tools"><button className="ghost" disabled={busy} onClick={() => setReloadKey(key => key + 1)}><RefreshCw size={14}/> تحديث</button></div>
    </div>

    <h4>طلب موافقة على قيد مسودة</h4>
    <div className="inventory-form purchase-form">
      <label>القيد المسودة<select value={approvalForm.journalEntryId} onChange={e => setApprovalForm({ ...approvalForm, journalEntryId: e.target.value })}>
        <option value="">اختر قيداً</option>
        {draftJournals.map(entry => <option key={entry.id} value={entry.id}>
          {day(entry.entry_date)} — {entry.description} ({money(entry.total_debit)})
        </option>)}
      </select></label>
      <label>ملاحظات<input value={approvalForm.notes} onChange={e => setApprovalForm({ ...approvalForm, notes: e.target.value })}/></label>
      <button className="primary" disabled={busy || !approvalForm.journalEntryId} onClick={() => void requestApproval()}><Plus size={14}/> إرسال الطلب</button>
    </div>

    <h4>طلبات الموافقة</h4>
    <div className="table-wrap"><table>
      <thead><tr><th>التاريخ</th><th>القيد</th><th>المبلغ</th><th>مقدّم الطلب</th><th>الحالة</th><th>السبب</th><th>إجراء</th></tr></thead>
      <tbody>
        {approvals.length === 0 ? <tr><td colSpan={7}>لا توجد طلبات موافقة.</td></tr>
          : approvals.map(item => <tr key={item.id}>
            <td>{day(item.entry_date)}</td>
            <td>{item.journal_description}<small className="cat-code"> · {item.journal_status}</small></td>
            <td className="cat-num">{money(item.total_debit)}</td>
            <td>{item.requested_by_name || '—'}</td>
            <td>{statusLabel(item.status)}</td>
            <td>{item.reason || '—'}</td>
            <td className="workspace-tools">
              {item.status === 'pending' && <>
                <button className="ghost" disabled={busy} onClick={() => void approve(item)}><CheckCircle2 size={14}/> اعتماد</button>
                <button className="ghost" disabled={busy} onClick={() => void reject(item)}><XCircle size={14}/> رفض</button>
                <button className="ghost" disabled={busy} onClick={() => void cancelApproval(item)}>سحب</button>
              </>}
            </td>
          </tr>)}
      </tbody>
    </table></div>

    <h4 style={{ marginTop: 16 }}>الشركاء</h4>
    <div className="inventory-form purchase-form">
      <label>الرمز<input value={partnerForm.code} placeholder="P-01" onChange={e => setPartnerForm({ ...partnerForm, code: e.target.value })}/></label>
      <label>الاسم<input value={partnerForm.name} placeholder="شريك" onChange={e => setPartnerForm({ ...partnerForm, name: e.target.value })}/></label>
      <label>نسبة الملكية %<input type="number" min="0" max="100" step="0.001" value={partnerForm.sharePercent} onChange={e => setPartnerForm({ ...partnerForm, sharePercent: e.target.value })}/></label>
      <label>ملاحظات<input value={partnerForm.notes} onChange={e => setPartnerForm({ ...partnerForm, notes: e.target.value })}/></label>
      <button className="primary" disabled={busy} onClick={() => void createPartner()}><Plus size={14}/> إضافة شريك</button>
    </div>
    <div className="table-wrap"><table>
      <thead><tr><th>الرمز</th><th>الاسم</th><th>نسبة الملكية</th><th>إجمالي الموزّع</th><th>الحالة</th><th>إجراء</th></tr></thead>
      <tbody>
        {partners.length === 0 ? <tr><td colSpan={6}>لا يوجد شركاء — أضف شريكاً أولاً.</td></tr>
          : partners.map(partner => <tr key={partner.id}>
            <td>{partner.code}</td><td>{partner.name}</td>
            <td className="cat-num">{Number(partner.share_percent || 0).toFixed(3)}%</td>
            <td className="cat-num">{money(partner.distributed_total)}</td>
            <td>{partner.active ? <span className="badge">نشط</span> : <span className="badge">معطّل</span>}</td>
            <td><button className="ghost" disabled={busy} onClick={() => void togglePartner(partner)}>{partner.active ? 'تعطيل' : 'تفعيل'}</button></td>
          </tr>)}
      </tbody>
    </table></div>

    <h4 style={{ marginTop: 16 }}>توزيع أرباح جديد</h4>
    <div className="inventory-form purchase-form">
      <label>التاريخ<input type="date" value={dividendForm.declarationDate} onChange={e => setDividendForm({ ...dividendForm, declarationDate: e.target.value })}/></label>
      <label>السنة المالية<select value={dividendForm.fiscalYearId} onChange={e => setDividendForm({ ...dividendForm, fiscalYearId: e.target.value })}>
        <option value="">بدون</option>
        {years.map(year => <option key={year.id} value={year.id}>{year.name}</option>)}
      </select></label>
      <label>السداد من<select value={dividendForm.paymentAccountCode} onChange={e => setDividendForm({ ...dividendForm, paymentAccountCode: e.target.value })}>
        <option value="1010">البنك 1010</option><option value="1000">الصندوق 1000</option>
      </select></label>
      <label>ملاحظات<input value={dividendForm.notes} onChange={e => setDividendForm({ ...dividendForm, notes: e.target.value })}/></label>
    </div>
    <div className="table-wrap"><table>
      <thead><tr><th>الشريك</th><th>المبلغ</th><th></th></tr></thead>
      <tbody>
        {dividendLines.map((line, index) => <tr key={index}>
          <td><select value={line.partnerId} onChange={e => setDividendLines(lines => lines.map((item, i) => i === index ? { ...item, partnerId: e.target.value } : item))}>
            <option value="">اختر شريكاً</option>
            {activePartners.map(partner => <option key={partner.id} value={partner.id}>{partner.code} — {partner.name}</option>)}
          </select></td>
          <td><input type="number" min="0" step="0.01" value={line.amount} onChange={e => setDividendLines(lines => lines.map((item, i) => i === index ? { ...item, amount: e.target.value } : item))}/></td>
          <td><button className="ghost" onClick={() => setDividendLines(lines => lines.length > 1 ? lines.filter((_, i) => i !== index) : lines)}><Trash2 size={14}/></button></td>
        </tr>)}
      </tbody>
    </table></div>
    <div className="workspace-tools" style={{ marginTop: 8 }}>
      <button className="ghost" onClick={() => setDividendLines(lines => [...lines, emptyDividendLine()])}><Plus size={14}/> شريك</button>
      <span className="badge">الإجمالي {money(dividendTotal)}</span>
      <button className="primary" disabled={busy || dividendTotal <= 0} onClick={() => void createDividend()}>حفظ التوزيع كمسودة</button>
    </div>

    <h4 style={{ marginTop: 16 }}>التوزيعات</h4>
    <div className="table-wrap"><table>
      <thead><tr><th>الرقم</th><th>التاريخ</th><th>السنة</th><th>المبلغ</th><th>الشركاء</th><th>الحالة</th><th>إجراء</th></tr></thead>
      <tbody>
        {dividends.length === 0 ? <tr><td colSpan={7}>لا توجد توزيعات أرباح.</td></tr>
          : dividends.map(item => <tr key={item.id}>
            <td>{item.declaration_no}</td><td>{day(item.declaration_date)}</td>
            <td>{item.fiscal_year_name || '—'}</td><td className="cat-num">{money(item.total_amount)}</td>
            <td>{item.line_count}</td><td>{statusLabel(item.status)}</td>
            <td className="workspace-tools">
              <button className="ghost" disabled={busy} onClick={() => void openDetail(item)}><FileText size={14}/> تفاصيل</button>
              {item.status === 'draft' && <button className="ghost" disabled={busy} onClick={() => void postDividend(item)}><CheckCircle2 size={14}/> ترحيل</button>}
              {item.status === 'posted' && <button className="ghost" disabled={busy} onClick={() => void payDividend(item)}>سداد</button>}
              {item.status !== 'cancelled' && <button className="ghost" disabled={busy} onClick={() => void cancelDividend(item)}><XCircle size={14}/> إلغاء</button>}
            </td>
          </tr>)}
      </tbody>
    </table></div>

    {detail && <div style={{ marginTop: 12 }}>
      <div className="section-head inventory-table-head">
        <div><h3>تفاصيل {detail.item.declaration_no}</h3><p>{day(detail.item.declaration_date)} — {statusLabel(detail.item.status)} — الإجمالي {money(detail.item.total_amount)}</p></div>
        <div className="workspace-tools"><button className="ghost" onClick={() => setDetail(null)}>إغلاق</button></div>
      </div>
      <div className="table-wrap"><table>
        <thead><tr><th>الرمز</th><th>الشريك</th><th>المبلغ</th></tr></thead>
        <tbody>
          {(detail.lines || []).map((line: Row) => <tr key={line.id}>
            <td>{line.partner_code}</td><td>{line.partner_name}</td>
            <td className="cat-num">{money(line.amount)}</td>
          </tr>)}
        </tbody>
      </table></div>
    </div>}

    <div className="section-head inventory-table-head" style={{ marginTop: 16 }}>
      <div><h3>تقرير التوزيع حسب الشريك</h3><p>الموزّع = التوزيعات المرحّلة + المسدّدة؛ المسدّد منها فقط يُخصم من المستحق.</p></div>
      <div className="workspace-tools">
        <select value={reportYear} onChange={e => setReportYear(e.target.value)}>
          <option value="">كل السنوات</option>
          {years.map(year => <option key={year.id} value={year.id}>{year.name}</option>)}
        </select>
      </div>
    </div>
    {report && <div>
      <div className="workspace-grid">
        <div className="workspace-card"><span className="badge">الموزّع</span><strong>{money(report.totals.declared)}</strong></div>
        <div className="workspace-card"><span className="badge">المسدّد</span><strong>{money(report.totals.paid)}</strong></div>
        <div className="workspace-card"><span className="badge">المتبقي</span><strong>{money(report.totals.outstanding)}</strong></div>
      </div>
      <div className="table-wrap"><table>
        <thead><tr><th>الرمز</th><th>الشريك</th><th>عدد التوزيعات</th><th>الموزّع</th><th>المسدّد</th><th>المتبقي</th></tr></thead>
        <tbody>
          {report.rows.length === 0 ? <tr><td colSpan={6}>لا توجد توزيعات مرحّلة.</td></tr>
            : report.rows.map((row: Row) => <tr key={row.partner_id}>
              <td>{row.code}</td><td>{row.name}</td><td>{row.declaration_count}</td>
              <td className="cat-num">{money(row.declared_amount)}</td>
              <td className="cat-num">{money(row.paid_amount)}</td>
              <td className="cat-num"><b>{money(row.outstanding)}</b></td>
            </tr>)}
        </tbody>
      </table></div>
    </div>}
  </div>;
}

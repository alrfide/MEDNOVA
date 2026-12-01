import React, { useEffect, useState } from 'react';
import { ArrowDownCircle, ArrowUpCircle, CheckCircle2, Pause, Play, Plus, RefreshCw, Repeat, Trash2, XCircle } from 'lucide-react';
import { apiRequest } from '../api/client.mjs';

type Notify = (message: string) => void;
type Row = Record<string, any>;

const money = (value: any) => Number(value || 0).toLocaleString('ar', { maximumFractionDigits: 2 });
const day = (value: any) => (value ? String(value).slice(0, 10) : '—');
const today = () => new Date().toISOString().slice(0, 10);

const LABELS: Record<string, string> = {
  VOUCHER_NOT_FOUND: 'السند غير موجود.',
  VOUCHER_NOT_DRAFT: 'لا يمكن تعديل سند غير مسودة.',
  VOUCHER_ALREADY_POSTED: 'السند مرحّل مسبقاً.',
  VOUCHER_ALREADY_CANCELLED: 'السند ملغى مسبقاً.',
  VOUCHER_CANCELLED: 'السند ملغى — لا يمكن ترحيله.',
  VOUCHER_EMPTY: 'أضف بنداً واحداً على الأقل بمبلغ أكبر من صفر.',
  VOUCHER_SAME_ACCOUNT: 'لا يمكن أن يكون حساب الصندوق/البنك أحد بنود التوزيع.',
  VOUCHER_PAYMENT_ACCOUNT_INVALID: 'حساب الصندوق/البنك غير صالح أو غير قابل للترحيل.',
  VOUCHER_POSTED_DELETE: 'لا يمكن حذف سند مرحّل — استخدم الإلغاء.',
  VOUCHER_CANCEL_REASON_REQUIRED: 'سبب الإلغاء مطلوب (3 أحرف على الأقل).',
  INVALID_VOUCHER: 'بيانات السند غير مكتملة.',
  INVALID_VOUCHER_UPDATE: 'لا توجد حقول صالحة للتحديث.',
  INVALID_VOUCHER_ID: 'معرّف السند غير صالح.',
  JOURNAL_ACCOUNT_UNKNOWN: 'أحد الحسابات غير موجود في دليل الحسابات.',
  JOURNAL_ACCOUNT_NOT_POSTABLE: 'أحد الحسابات تجميعي وغير قابل للترحيل.',
  ACCOUNTING_PERIOD_CLOSED: 'الفترة المحاسبية مقفلة — اختر تاريخاً في فترة مفتوحة.',
  RECURRING_NOT_FOUND: 'القالب المتكرر غير موجود.',
  RECURRING_NOT_ACTIVE: 'القالب غير نشط.',
  RECURRING_ENDED: 'انتهت مدة القالب المتكرر.',
  RECURRING_HAS_RUNS: 'لا يمكن حذف قالب تم تشغيله — أوقفه بدلاً من ذلك.',
  INVALID_RECURRING_JOURNAL: 'بيانات القالب المتكرر غير مكتملة.',
  INVALID_RECURRING_LINES: 'بنود القالب غير متوازنة أو غير صالحة.',
  INVALID_RECURRING_DATES: 'تاريخ الانتهاء قبل تاريخ البداية.',
  INVALID_RECURRING_UPDATE: 'لا توجد حقول صالحة للتحديث.',
};
const errorText = (error: any, fallback: string) => {
  const code = error?.code || error?.message || '';
  return LABELS[code] || code || fallback;
};

const emptyLine = () => ({ accountCode: '', description: '', amount: '' });
const newVoucherForm = () => ({
  kind: 'receipt' as 'receipt' | 'payment',
  date: today(),
  paymentAccount: '1010',
  partyType: 'other',
  partyName: '',
  reference: '',
  notes: '',
  lines: [emptyLine()],
});

export function CashVouchersWorkspace({ notify }: { notify: Notify }) {
  const [items, setItems] = useState<Row[]>([]);
  const [accounts, setAccounts] = useState<Row[]>([]);
  const [kindFilter, setKindFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [form, setForm] = useState(newVoucherForm());
  const [detail, setDetail] = useState<any>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    Promise.all([
      apiRequest(`/api/db/finance/cash-vouchers?kind=${kindFilter}&status=${statusFilter}`),
      apiRequest('/api/db/finance/accounts'),
    ]).then(([list, accountList]) => {
      if (!alive) return;
      setItems(list.items || []);
      setAccounts(accountList.items || []);
    }).catch((e: any) => { if (alive) setError(errorText(e, 'تعذر تحميل السندات.')); });
    return () => { alive = false; };
  }, [kindFilter, statusFilter, reloadKey]);

  const run = async (action: () => Promise<any>, success: string) => {
    setBusy(true); setError('');
    try { const result = await action(); notify(success); setReloadKey(key => key + 1); return result; }
    catch (e: any) { setError(errorText(e, 'تعذر تنفيذ العملية.')); return null; }
    finally { setBusy(false); }
  };

  const linesTotal = form.lines.reduce((sum, line) => sum + Number(line.amount || 0), 0);
  const postableAccounts = accounts.filter(account => account.is_postable !== false);

  const save = () => run(async () => {
    const lines = form.lines
      .map(line => ({ accountCode: line.accountCode, description: line.description || null, amount: Number(line.amount || 0) }))
      .filter(line => line.accountCode && line.amount > 0);
    if (!lines.length) throw { code: 'VOUCHER_EMPTY' };
    const created: any = await apiRequest('/api/db/finance/cash-vouchers', {
      method: 'POST',
      body: {
        kind: form.kind, date: form.date, paymentAccount: form.paymentAccount,
        partyType: form.partyType, partyName: form.partyName || null,
        reference: form.reference || null, notes: form.notes || null, lines,
      },
    });
    setForm(newVoucherForm());
    setDetail(created);
    return created;
  }, 'تم حفظ السند كمسودة');

  const post = (id: string) => run(async () => {
    const result: any = await apiRequest(`/api/db/finance/cash-vouchers/${id}/post`, { method: 'POST' });
    setDetail(result);
    return result;
  }, 'تم ترحيل السند إلى دفتر اليومية');

  const cancel = (id: string) => {
    const reason = window.prompt('سبب إلغاء السند (إلزامي)');
    if (!reason || reason.trim().length < 3) return;
    return run(() => apiRequest(`/api/db/finance/cash-vouchers/${id}/cancel`, {
      method: 'POST', body: { reason: reason.trim() },
    }), 'تم إلغاء السند وعكس قيده إن كان مرحّلاً');
  };

  const remove = (id: string) => run(() => apiRequest(`/api/db/finance/cash-vouchers/${id}`, { method: 'DELETE' }), 'تم حذف المسودة');

  const open = (id: string) => run(async () => {
    const result: any = await apiRequest(`/api/db/finance/cash-vouchers/${id}`);
    setDetail(result);
    return result;
  }, 'تم فتح السند');

  return <div>
    <div className="section-head"><div>
      <h3>أذون القبض والصرف</h3>
      <p>سندات مستقلة للصندوق والبنك: تُحفظ كمسودة ثم تُرحّل قيداً متوازناً، والإلغاء يعكس القيد تلقائياً.</p>
    </div>
    <div className="workspace-tools"><button className="ghost" disabled={busy} onClick={() => setReloadKey(key => key + 1)}><RefreshCw size={14}/> تحديث</button></div></div>

    {error && <p className="status s4" role="alert">{error}</p>}

    <div className="inventory-form purchase-form">
      <label>نوع السند<select value={form.kind} onChange={e => setForm({ ...form, kind: e.target.value as 'receipt' | 'payment' })}>
        <option value="receipt">سند قبض</option><option value="payment">سند صرف</option>
      </select></label>
      <label>التاريخ<input type="date" value={form.date} onChange={e => setForm({ ...form, date: e.target.value })}/></label>
      <label>الصندوق / البنك<select value={form.paymentAccount} onChange={e => setForm({ ...form, paymentAccount: e.target.value })}>
        <option value="">اختر حساب</option>
        {postableAccounts.map(account => <option key={account.code} value={account.code}>{account.code} — {account.name}</option>)}
      </select></label>
      <label>نوع الطرف<select value={form.partyType} onChange={e => setForm({ ...form, partyType: e.target.value })}>
        <option value="other">أخرى</option><option value="customer">عميل</option>
        <option value="supplier">مورد</option><option value="employee">موظف</option>
      </select></label>
      <label>اسم الطرف<input value={form.partyName} placeholder="اسم العميل/المورد" onChange={e => setForm({ ...form, partyName: e.target.value })}/></label>
      <label>المرجع<input value={form.reference} placeholder="رقم فاتورة أو مستند" onChange={e => setForm({ ...form, reference: e.target.value })}/></label>
      <label>ملاحظات<input value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })}/></label>
    </div>

    <h4>بنود التوزيع {form.kind === 'receipt' ? '(دائنة)' : '(مدينة)'}</h4>
    <div className="table-wrap"><table>
      <thead><tr><th>الحساب</th><th>الوصف</th><th>المبلغ</th><th></th></tr></thead>
      <tbody>
        {form.lines.map((line, index) => <tr key={index}>
          <td><select value={line.accountCode} onChange={e => setForm({ ...form, lines: form.lines.map((item, i) => i === index ? { ...item, accountCode: e.target.value } : item) })}>
            <option value="">اختر حساب</option>
            {postableAccounts.map(account => <option key={account.code} value={account.code}>{account.code} — {account.name}</option>)}
          </select></td>
          <td><input value={line.description} onChange={e => setForm({ ...form, lines: form.lines.map((item, i) => i === index ? { ...item, description: e.target.value } : item) })}/></td>
          <td><input type="number" min="0" step="0.01" value={line.amount} onChange={e => setForm({ ...form, lines: form.lines.map((item, i) => i === index ? { ...item, amount: e.target.value } : item) })}/></td>
          <td><button className="ghost" disabled={form.lines.length === 1} onClick={() => setForm({ ...form, lines: form.lines.filter((_, i) => i !== index) })}><Trash2 size={14}/></button></td>
        </tr>)}
      </tbody>
    </table></div>
    <div className="workspace-tools" style={{ marginTop: 8 }}>
      <button className="ghost" onClick={() => setForm({ ...form, lines: [...form.lines, emptyLine()] })}><Plus size={14}/> إضافة بند</button>
      <span className="badge">الإجمالي: {money(linesTotal)}</span>
      <button className="primary" disabled={busy || !form.paymentAccount || linesTotal <= 0} onClick={() => void save()}>
        {form.kind === 'receipt' ? <ArrowDownCircle size={14}/> : <ArrowUpCircle size={14}/>} حفظ كمسودة
      </button>
    </div>

    {detail?.item && <div style={{ marginTop: 14 }}>
      <div className="workspace-grid">
        <div className="workspace-card"><span className="badge">السند</span><strong>{detail.item.voucher_no}</strong></div>
        <div className="workspace-card"><span className="badge">النوع</span><strong>{detail.item.kind === 'receipt' ? 'قبض' : 'صرف'}</strong></div>
        <div className="workspace-card"><span className="badge">التاريخ</span><strong>{day(detail.item.voucher_date)}</strong></div>
        <div className="workspace-card"><span className="badge">الإجمالي</span><strong>{money(detail.item.total)}</strong></div>
        <div className="workspace-card"><span className="badge">الحالة</span><strong>{detail.item.status === 'draft' ? 'مسودة' : detail.item.status === 'posted' ? 'مرحّل' : 'ملغى'}</strong></div>
        <div className="workspace-card"><span className="badge">قيد اليومية</span><strong>{detail.item.journal_entry_id ? 'مرحّل' : '—'}</strong></div>
      </div>
      <div className="workspace-tools" style={{ marginTop: 8 }}>
        {detail.item.status === 'draft' && <>
          <button className="primary" disabled={busy} onClick={() => void post(detail.item.id)}><CheckCircle2 size={14}/> ترحيل</button>
          <button className="ghost" disabled={busy} onClick={() => void remove(detail.item.id)}><Trash2 size={14}/> حذف</button>
        </>}
        {detail.item.status === 'posted' && <button className="ghost" disabled={busy} onClick={() => void cancel(detail.item.id)}><XCircle size={14}/> إلغاء وعكس</button>}
        {detail.item.status === 'cancelled' && <span className="badge">{detail.item.cancel_reason || 'ملغى'}</span>}
      </div>
    </div>}

    <h4>السندات</h4>
    <div className="workspace-tools" style={{ marginBottom: 8 }}>
      <label>النوع<select value={kindFilter} onChange={e => setKindFilter(e.target.value)}>
        <option value="">الكل</option><option value="receipt">قبض</option><option value="payment">صرف</option>
      </select></label>
      <label>الحالة<select value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
        <option value="">الكل</option><option value="draft">مسودة</option><option value="posted">مرحّل</option><option value="cancelled">ملغى</option>
      </select></label>
    </div>
    <div className="table-wrap"><table>
      <thead><tr><th>الرقم</th><th>النوع</th><th>التاريخ</th><th>الطرف</th><th>البيان</th><th>الإجمالي</th><th>الحالة</th><th></th></tr></thead>
      <tbody>
        {items.length === 0 ? <tr><td colSpan={8}>لا توجد سندات بعد.</td></tr>
          : items.map(item => <tr key={item.id}>
            <td>{item.voucher_no}</td><td>{item.kind === 'receipt' ? 'قبض' : 'صرف'}</td>
            <td>{day(item.voucher_date)}</td><td>{item.party_name || '—'}</td>
            <td>{item.reference || item.notes || '—'}</td>
            <td className="cat-num">{money(item.total)}</td>
            <td>{item.status === 'draft' ? 'مسودة' : item.status === 'posted' ? 'مرحّل' : 'ملغى'}</td>
            <td><button className="ghost" onClick={() => void open(item.id)}>فتح</button></td>
          </tr>)}
      </tbody>
    </table></div>
  </div>;
}

const emptyRecurringLine = () => ({ accountCode: '', debit: '', credit: '', memo: '' });
const newRecurringForm = () => ({
  name: '', description: '', frequency: 'monthly', startDate: today(), endDate: '',
  lines: [emptyRecurringLine(), emptyRecurringLine()],
});

export function RecurringJournalsWorkspace({ notify }: { notify: Notify }) {
  const [items, setItems] = useState<Row[]>([]);
  const [accounts, setAccounts] = useState<Row[]>([]);
  const [form, setForm] = useState(newRecurringForm());
  const [reloadKey, setReloadKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    Promise.all([
      apiRequest('/api/db/finance/recurring-journals'),
      apiRequest('/api/db/finance/accounts'),
    ]).then(([list, accountList]) => {
      if (!alive) return;
      setItems(list.items || []);
      setAccounts(accountList.items || []);
    }).catch((e: any) => { if (alive) setError(errorText(e, 'تعذر تحميل القيود المتكررة.')); });
    return () => { alive = false; };
  }, [reloadKey]);

  const run = async (action: () => Promise<any>, success: string) => {
    setBusy(true); setError('');
    try { const result = await action(); notify(success); setReloadKey(key => key + 1); return result; }
    catch (e: any) { setError(errorText(e, 'تعذر تنفيذ العملية.')); return null; }
    finally { setBusy(false); }
  };

  const postableAccounts = accounts.filter(account => account.is_postable !== false);
  const debitTotal = form.lines.reduce((sum, line) => sum + Number(line.debit || 0), 0);
  const creditTotal = form.lines.reduce((sum, line) => sum + Number(line.credit || 0), 0);

  const create = () => run(async () => {
    const lines = form.lines
      .map(line => ({ accountCode: line.accountCode, debit: Number(line.debit || 0), credit: Number(line.credit || 0), memo: line.memo || null }))
      .filter(line => line.accountCode && (line.debit > 0 || line.credit > 0));
    const created: any = await apiRequest('/api/db/finance/recurring-journals', {
      method: 'POST',
      body: {
        name: form.name, description: form.description, frequency: form.frequency,
        startDate: form.startDate, endDate: form.endDate || null, lines,
      },
    });
    setForm(newRecurringForm());
    return created;
  }, 'تم إنشاء القالب المتكرر');

  const toggle = (row: Row) => run(() => apiRequest(`/api/db/finance/recurring-journals/${row.id}`, {
    method: 'PATCH', body: { status: row.status === 'active' ? 'paused' : 'active' },
  }), row.status === 'active' ? 'تم إيقاف القالب مؤقتاً' : 'تم تنشيط القالب');

  const runNow = (row: Row) => run(() => apiRequest(`/api/db/finance/recurring-journals/${row.id}/run`, { method: 'POST' }), 'تم ترحيل القيد المتكرر');

  const runDue = () => run(async () => {
    const result: any = await apiRequest('/api/db/finance/recurring-journals/run-due', { method: 'POST', body: {} });
    if (result.failures?.length) throw { code: result.failures[0].error };
    return result;
  }, 'تم تشغيل كل القوالب المستحقة');

  const remove = (row: Row) => run(() => apiRequest(`/api/db/finance/recurring-journals/${row.id}`, { method: 'DELETE' }), 'تم حذف القالب');

  return <div>
    <div className="section-head"><div>
      <h3>القيود المتكررة</h3>
      <p>قوالب متوازنة تتكرر شهرياً أو ربعياً أو سنوياً، وتُرحّل قيودها في موعدها دون إدخال يدوي.</p>
    </div>
    <div className="workspace-tools">
      <button className="ghost" disabled={busy} onClick={() => setReloadKey(key => key + 1)}><RefreshCw size={14}/> تحديث</button>
      <button className="primary" disabled={busy} onClick={() => void runDue()}><Play size={14}/> تشغيل المستحق</button>
    </div></div>

    {error && <p className="status s4" role="alert">{error}</p>}

    <div className="inventory-form purchase-form">
      <label>اسم القالب<input value={form.name} placeholder="إيجار المكتب" onChange={e => setForm({ ...form, name: e.target.value })}/></label>
      <label>الوصف<input value={form.description} placeholder="إيجار شهري" onChange={e => setForm({ ...form, description: e.target.value })}/></label>
      <label>التكرار<select value={form.frequency} onChange={e => setForm({ ...form, frequency: e.target.value })}>
        <option value="monthly">شهري</option><option value="quarterly">ربع سنوي</option><option value="yearly">سنوي</option>
      </select></label>
      <label>تاريخ البداية<input type="date" value={form.startDate} onChange={e => setForm({ ...form, startDate: e.target.value })}/></label>
      <label>تاريخ الانتهاء<input type="date" value={form.endDate} onChange={e => setForm({ ...form, endDate: e.target.value })}/></label>
    </div>

    <div className="table-wrap"><table>
      <thead><tr><th>الحساب</th><th>مدين</th><th>دائن</th><th>البيان</th><th></th></tr></thead>
      <tbody>
        {form.lines.map((line, index) => <tr key={index}>
          <td><select value={line.accountCode} onChange={e => setForm({ ...form, lines: form.lines.map((item, i) => i === index ? { ...item, accountCode: e.target.value } : item) })}>
            <option value="">اختر حساب</option>
            {postableAccounts.map(account => <option key={account.code} value={account.code}>{account.code} — {account.name}</option>)}
          </select></td>
          <td><input type="number" min="0" step="0.01" value={line.debit} onChange={e => setForm({ ...form, lines: form.lines.map((item, i) => i === index ? { ...item, debit: e.target.value, credit: '' } : item) })}/></td>
          <td><input type="number" min="0" step="0.01" value={line.credit} onChange={e => setForm({ ...form, lines: form.lines.map((item, i) => i === index ? { ...item, credit: e.target.value, debit: '' } : item) })}/></td>
          <td><input value={line.memo} onChange={e => setForm({ ...form, lines: form.lines.map((item, i) => i === index ? { ...item, memo: e.target.value } : item) })}/></td>
          <td><button className="ghost" disabled={form.lines.length <= 2} onClick={() => setForm({ ...form, lines: form.lines.filter((_, i) => i !== index) })}><Trash2 size={14}/></button></td>
        </tr>)}
      </tbody>
    </table></div>
    <div className="workspace-tools" style={{ marginTop: 8 }}>
      <button className="ghost" onClick={() => setForm({ ...form, lines: [...form.lines, emptyRecurringLine()] })}><Plus size={14}/> إضافة سطر</button>
      <span className={debitTotal === creditTotal && debitTotal > 0 ? 'badge' : 'status s4'}>مدين {money(debitTotal)} / دائن {money(creditTotal)}</span>
      <button className="primary" disabled={busy || !form.name || !form.description || debitTotal <= 0 || debitTotal !== creditTotal} onClick={() => void create()}>
        <Repeat size={14}/> إنشاء القالب
      </button>
    </div>

    <h4>القوالب</h4>
    <div className="table-wrap"><table>
      <thead><tr><th>الاسم</th><th>التكرار</th><th>الاستحقاق التالي</th><th>الانتهاء</th><th>التشغيلات</th><th>الحالة</th><th></th></tr></thead>
      <tbody>
        {items.length === 0 ? <tr><td colSpan={7}>لا توجد قوالب متكررة بعد.</td></tr>
          : items.map(row => <tr key={row.id}>
            <td>{row.name}<div className="muted" style={{ fontSize: 11 }}>{row.description}</div></td>
            <td>{row.frequency === 'monthly' ? 'شهري' : row.frequency === 'quarterly' ? 'ربع سنوي' : 'سنوي'}</td>
            <td>{day(row.next_run_date)}</td><td>{day(row.end_date)}</td><td>{row.run_count}</td>
            <td>{row.status === 'active' ? 'نشط' : row.status === 'paused' ? 'موقوف' : 'منتهي'}</td>
            <td>
              {row.status !== 'ended' && <button className="ghost" disabled={busy} onClick={() => void toggle(row)}>{row.status === 'active' ? <Pause size={14}/> : <Play size={14}/>}</button>}
              {row.status === 'active' && <button className="ghost" disabled={busy} onClick={() => void runNow(row)}><Repeat size={14}/> تشغيل</button>}
              {row.run_count === 0 && <button className="ghost" disabled={busy} onClick={() => void remove(row)}><Trash2 size={14}/></button>}
            </td>
          </tr>)}
      </tbody>
    </table></div>
  </div>;
}

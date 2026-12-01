import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Landmark, Link2, Plus, RefreshCw, Undo2 } from 'lucide-react';
import { apiRequest } from '../api/client.mjs';

type Notify = (message: string) => void;
type Row = Record<string, any>;

const money = (value: any) => Number(value || 0).toLocaleString('ar', { maximumFractionDigits: 2 });
const day = (value: any) => (value ? String(value).slice(0, 10) : '—');
const today = () => new Date().toISOString().slice(0, 10);

const LABELS: Record<string, string> = {
  BANK_ACCOUNT_NOT_FOUND: 'الحساب البنكي غير موجود.',
  STATEMENT_LINE_NOT_FOUND: 'سطر كشف الحساب غير موجود.',
  STATEMENT_LINE_ALREADY_HANDLED: 'سطر الكشف تمت معالجته مسبقاً.',
  STATEMENT_LINE_NOT_MATCHED: 'سطر الكشف غير مطابق حالياً.',
  STATEMENT_LINE_NOT_UNMATCHED: 'سطر الكشف ليس في حالة غير مطابق.',
  STATEMENT_LINE_AMOUNT_MISMATCH: 'مبلغ سطر الكشف لا يطابق حركة القيد على حساب البنك.',
  JOURNAL_ENTRY_NOT_POSTED: 'القيد المختار غير مرحّل.',
  RECONCILIATION_NOT_FOUND: 'مطابقة البنك غير موجودة.',
  RECONCILIATION_ALREADY_COMPLETED: 'المطابقة مكتملة مسبقاً.',
  RECONCILIATION_PERIOD_INVALID: 'نهاية الفترة يجب أن تكون بعد بدايتها.',
  CHEQUE_NOT_FOUND: 'الشيك غير موجود.',
  CHEQUE_TRANSITION_NOT_ALLOWED: 'هذا الانتقال غير مسموح لحالة الشيك الحالية.',
  CHEQUE_AMOUNT_INVALID: 'مبلغ الشيك غير صالح.',
  INVALID_CHEQUE: 'بيانات الشيك غير مكتملة أو غير صحيحة.',
  INVALID_STATEMENT_LINES: 'سطور الكشف غير صالحة.',
  STATEMENT_LINE_SIDE_INVALID: 'كل سطر يجب أن يكون إما مديناً أو دائناً، لا الاثنين.',
  INVALID_BANK_ACCOUNT: 'بيانات الحساب البنكي غير صالحة.',
  INVALID_RECONCILIATION: 'بيانات المطابقة غير صالحة.',
};
const errorText = (error: any, fallback: string) => {
  const code = error?.code || error?.message || '';
  return LABELS[code] || code || fallback;
};

function useBanks() {
  const [banks, setBanks] = useState<Row[]>([]);
  useEffect(() => {
    let alive = true;
    apiRequest('/api/db/finance/bank-accounts')
      .then(data => { if (alive) setBanks(data.items || []); })
      .catch(() => { /* surfaced by the workspace */ });
    return () => { alive = false; };
  }, []);
  return [banks, setBanks] as const;
}

export function BankingWorkspace({ notify }: { notify: Notify }) {
  const [banks, setBanks] = useBanks();
  const [bankId, setBankId] = useState('');
  const [from, setFrom] = useState(`${new Date().getFullYear()}-01-01`);
  const [to, setTo] = useState(today());
  const [ledger, setLedger] = useState<any>(null);
  const [reconciliations, setReconciliations] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [lineForm, setLineForm] = useState({ valueDate: today(), description: '', reference: '', debit: '', credit: '' });
  const [matchChoice, setMatchChoice] = useState<Record<string, string>>({});
  const [recForm, setRecForm] = useState({ periodStart: `${new Date().getFullYear()}-01-01`, periodEnd: today(), statementOpening: '0', statementClosing: '', notes: '' });

  const bank = useMemo(() => banks.find(item => item.id === bankId), [banks, bankId]);

  useEffect(() => {
    if (!bankId && banks.length) setBankId(banks[0].id);
  }, [banks, bankId]);

  useEffect(() => {
    if (!bankId) return;
    let alive = true;
    Promise.all([
      apiRequest(`/api/db/finance/bank-accounts/${bankId}/ledger?from=${from}&to=${to}`),
      apiRequest(`/api/db/finance/bank-reconciliations?bankAccountId=${bankId}`),
    ]).then(([data, recs]) => {
      if (!alive) return;
      setLedger(data);
      setReconciliations(recs.items || []);
    }).catch((e: any) => { if (alive) setError(errorText(e, 'تعذر تحميل بيانات البنك.')); });
    return () => { alive = false; };
  }, [bankId, from, to, reloadKey]);

  const run = async (action: () => Promise<any>, success: string) => {
    setBusy(true); setError('');
    try {
      await action();
      notify(success);
      setReloadKey(key => key + 1);
    } catch (e: any) {
      setError(errorText(e, 'فشل تنفيذ العملية البنكية.'));
    } finally { setBusy(false); }
  };

  const addLine = () => run(async () => {
    const debit = Number(lineForm.debit || 0);
    const credit = Number(lineForm.credit || 0);
    if ((debit > 0) === (credit > 0)) throw new Error('STATEMENT_LINE_SIDE_INVALID');
    await apiRequest(`/api/db/finance/bank-accounts/${bankId}/statement-lines`, {
      method: 'POST',
      body: { lines: [{
        valueDate: lineForm.valueDate, description: lineForm.description || undefined,
        reference: lineForm.reference || undefined, debit, credit,
      }] },
    });
    setLineForm({ valueDate: lineForm.valueDate, description: '', reference: '', debit: '', credit: '' });
  }, 'تمت إضافة سطر كشف الحساب');

  const matchLine = (line: Row) => {
    const entryId = matchChoice[line.id];
    if (!entryId) { setError('اختر قيداً مطابقاً أولاً.'); return; }
    return run(() => apiRequest(`/api/db/finance/bank-statement-lines/${line.id}/match`, { method: 'POST', body: { journalEntryId: entryId } }), 'تمت مطابقة سطر الكشف');
  };
  const unmatchLine = (line: Row) => run(() => apiRequest(`/api/db/finance/bank-statement-lines/${line.id}/unmatch`, { method: 'POST', body: {} }), 'تم إلغاء المطابقة');
  const ignoreLine = (line: Row) => run(() => apiRequest(`/api/db/finance/bank-statement-lines/${line.id}/ignore`, { method: 'POST', body: {} }), 'تم تجاهل سطر الكشف');

  const createReconciliation = () => run(async () => {
    if (!recForm.statementClosing) throw new Error('أدخل رصيد كشف البنك الختامي.');
    await apiRequest('/api/db/finance/bank-reconciliations', {
      method: 'POST',
      body: {
        bankAccountId: bankId, periodStart: recForm.periodStart, periodEnd: recForm.periodEnd,
        statementOpening: Number(recForm.statementOpening || 0), statementClosing: Number(recForm.statementClosing),
        notes: recForm.notes || undefined,
      },
    });
    setRecForm({ ...recForm, statementClosing: '', notes: '' });
  }, 'تم إنشاء مسودة المطابقة');

  const completeReconciliation = (id: string) => {
    if (!confirm('إكمال المطابقة يثبّت الفرق الحالي كسجل تدقيق. متابعة؟')) return;
    return run(() => apiRequest(`/api/db/finance/bank-reconciliations/${id}/complete`, { method: 'POST', body: {} }), 'تم إكمال مطابقة البنك');
  };

  const summary = ledger?.summary;
  const candidatesFor = (line: Row) => {
    const bookLines = ledger?.book_lines || [];
    return line.debit > 0
      ? bookLines.filter((entry: Row) => Number(entry.debit) === Number(line.debit))
      : bookLines.filter((entry: Row) => Number(entry.credit) === Number(line.credit));
  };

  return <div>
    <div className="inventory-form purchase-form">
      <label>الحساب البنكي<select value={bankId} onChange={e => { setBankId(e.target.value); setLedger(null); }}>
        <option value="">اختر حساباً</option>{banks.map(item => <option key={item.id} value={item.id}>{item.code} — {item.name} ({item.account_code})</option>)}
      </select></label>
      <label>من<input type="date" value={from} onChange={e => setFrom(e.target.value)}/></label>
      <label>إلى<input type="date" value={to} onChange={e => setTo(e.target.value)}/></label>
      <button className="ghost" disabled={busy || !bankId} onClick={() => setReloadKey(key => key + 1)}><RefreshCw size={14}/> تحديث</button>
    </div>
    {error && <p className="status s4" role="alert">{error}</p>}
    {!bank ? <p className="muted">لا يوجد حساب بنكي بعد.</p> : <>
      <div className="workspace-grid">
        <div className="workspace-card"><span className="badge">رصيد الدفاتر</span><strong>{money(summary?.book_balance)}</strong><small>افتتاحي {money(summary?.book_opening)} + حركة {money(summary?.book_movement)}</small></div>
        <div className="workspace-card"><span className="badge">حركة كشف البنك</span><strong>{money(summary?.statement_movement)}</strong><small>مطابق {summary?.matched_count || 0} · غير مطابق {summary?.unmatched_count || 0}</small></div>
        <div className="workspace-card"><span className="badge">الفرق</span><strong>{money(summary?.difference)}</strong><small>كشف − دفاتر (يجب أن يكون صفراً بعد المطابقة)</small></div>
      </div>

      <div className="section-head inventory-table-head"><div><h3>سطور كشف البنك</h3><p>أضف حركة من الكشف ثم طابقها مع قيد مرحّل على حساب البنك بنفس الاتجاه والمبلغ.</p></div></div>
      <div className="inventory-form purchase-form">
        <label>التاريخ<input type="date" value={lineForm.valueDate} onChange={e => setLineForm({ ...lineForm, valueDate: e.target.value })}/></label>
        <label>الوصف<input value={lineForm.description} onChange={e => setLineForm({ ...lineForm, description: e.target.value })}/></label>
        <label>المرجع<input value={lineForm.reference} onChange={e => setLineForm({ ...lineForm, reference: e.target.value })}/></label>
        <label>إيداع<input type="number" min="0" step="0.01" value={lineForm.debit} onChange={e => setLineForm({ ...lineForm, debit: e.target.value, credit: '' })}/></label>
        <label>سحب<input type="number" min="0" step="0.01" value={lineForm.credit} onChange={e => setLineForm({ ...lineForm, credit: e.target.value, debit: '' })}/></label>
        <button className="primary" disabled={busy} onClick={() => void addLine()}><Plus size={14}/> إضافة سطر</button>
      </div>
      <div className="table-wrap"><table><thead><tr><th>التاريخ</th><th>الوصف</th><th>المرجع</th><th>إيداع</th><th>سحب</th><th>الحالة</th><th>مطابقة</th></tr></thead><tbody>
        {(ledger?.statement_lines || []).length === 0 ? <tr><td colSpan={7}>لا توجد سطور كشف في الفترة.</td></tr> : (ledger?.statement_lines || []).map((line: Row) => <tr key={line.id}>
          <td>{day(line.value_date)}</td>
          <td>{line.description || '—'}</td>
          <td>{line.reference || '—'}</td>
          <td className="cat-num">{money(line.debit)}</td>
          <td className="cat-num">{money(line.credit)}</td>
          <td>{line.status === 'matched' ? <span className="badge">مطابق</span> : line.status === 'ignored' ? <span className="badge">متجاهل</span> : <span className="badge">غير مطابق</span>}</td>
          <td>
            {line.status === 'unmatched' && <div className="workspace-tools" style={{ flexWrap: 'wrap' }}>
              <select value={matchChoice[line.id] || ''} onChange={e => setMatchChoice(values => ({ ...values, [line.id]: e.target.value }))}>
                <option value="">اختر قيداً</option>
                {candidatesFor(line).map((entry: Row) => <option key={entry.entry_id} value={entry.entry_id}>{day(entry.entry_date)} · {entry.description || entry.source_type} · {money(entry.debit || entry.credit)}</option>)}
              </select>
              <button className="ghost" disabled={busy} onClick={() => void matchLine(line)}><Link2 size={14}/> مطابقة</button>
              <button className="ghost" disabled={busy} onClick={() => void ignoreLine(line)}>تجاهل</button>
            </div>}
            {line.status === 'matched' && <button className="ghost" disabled={busy} onClick={() => void unmatchLine(line)}><Undo2 size={14}/> إلغاء</button>}
          </td>
        </tr>)}
      </tbody></table></div>

      <div className="section-head inventory-table-head"><div><h3>مطابقة البنك</h3><p>أدخل رصيد كشف البنك الختامي؛ يُحسب الفرق مقابل رصيد الدفاتر في نهاية الفترة.</p></div></div>
      <div className="inventory-form purchase-form">
        <label>من<input type="date" value={recForm.periodStart} onChange={e => setRecForm({ ...recForm, periodStart: e.target.value })}/></label>
        <label>إلى<input type="date" value={recForm.periodEnd} onChange={e => setRecForm({ ...recForm, periodEnd: e.target.value })}/></label>
        <label>رصيد افتتاحي (كشف)<input type="number" step="0.01" value={recForm.statementOpening} onChange={e => setRecForm({ ...recForm, statementOpening: e.target.value })}/></label>
        <label>رصيد ختامي (كشف)<input type="number" step="0.01" value={recForm.statementClosing} onChange={e => setRecForm({ ...recForm, statementClosing: e.target.value })}/></label>
        <label>ملاحظات<input value={recForm.notes} onChange={e => setRecForm({ ...recForm, notes: e.target.value })}/></label>
        <button className="primary" disabled={busy} onClick={() => void createReconciliation()}><CheckCircle2 size={14}/> إنشاء مسودة</button>
      </div>
      <div className="table-wrap"><table><thead><tr><th>الفترة</th><th>افتتاحي كشف</th><th>ختامي كشف</th><th>رصيد الدفاتر</th><th>الفرق</th><th>الحالة</th><th>إجراء</th></tr></thead><tbody>
        {reconciliations.length === 0 ? <tr><td colSpan={7}>لا توجد مطابقات بعد.</td></tr> : reconciliations.map(item => <tr key={item.id}>
          <td>{day(item.period_start)} → {day(item.period_end)}</td>
          <td className="cat-num">{money(item.statement_opening)}</td>
          <td className="cat-num">{money(item.statement_closing)}</td>
          <td className="cat-num">{money(item.book_balance)}</td>
          <td className="cat-num"><b>{money(item.difference)}</b></td>
          <td>{item.status === 'completed' ? <span className="badge">مكتملة</span> : <span className="badge">مسودة</span>}</td>
          <td>{item.status === 'draft' && <button className="ghost" disabled={busy} onClick={() => void completeReconciliation(item.id)}>إكمال</button>}</td>
        </tr>)}
      </tbody></table></div>
    </>}
  </div>;
}

const TRANSITIONS: Record<string, Record<string, string[]>> = {
  received: { in_hand: ['deposited', 'cleared', 'bounced', 'cancelled'], deposited: ['cleared', 'bounced', 'cancelled'] },
  issued: { issued: ['paid', 'bounced', 'cancelled'] },
};
const STATUS_LABELS: Record<string, string> = {
  in_hand: 'بحوزتنا', deposited: 'مودع', cleared: 'محصّل', bounced: 'مرتجع', cancelled: 'ملغي', issued: 'صادر', paid: 'مدفوع',
};

export function ChequesWorkspace({ notify }: { notify: Notify }) {
  const [banks] = useBanks();
  const [items, setItems] = useState<Row[]>([]);
  const [direction, setDirection] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [form, setForm] = useState({ direction: 'received', chequeNo: '', amount: '', dueDate: today(), bankAccountId: '', notes: '' });

  useEffect(() => {
    if (!form.bankAccountId && banks.length) setForm(previous => ({ ...previous, bankAccountId: banks[0].id }));
  }, [banks, form.bankAccountId]);

  useEffect(() => {
    let alive = true;
    const params = new URLSearchParams();
    if (direction) params.set('direction', direction);
    if (status) params.set('status', status);
    apiRequest(`/api/db/finance/cheques${params.toString() ? `?${params}` : ''}`)
      .then(data => { if (alive) setItems(data.items || []); })
      .catch((e: any) => { if (alive) setError(errorText(e, 'تعذر تحميل الشيكات.')); });
    return () => { alive = false; };
  }, [direction, status, reloadKey]);

  const run = async (action: () => Promise<any>, success: string) => {
    setBusy(true); setError('');
    try {
      await action();
      notify(success);
      setReloadKey(key => key + 1);
    } catch (e: any) {
      setError(errorText(e, 'فشل تنفيذ عملية الشيك.'));
    } finally { setBusy(false); }
  };

  const createCheque = () => run(async () => {
    if (!form.chequeNo.trim() || !(Number(form.amount) > 0)) throw new Error('أدخل رقم الشيك ومبلغاً موجباً.');
    await apiRequest('/api/db/finance/cheques', {
      method: 'POST',
      body: {
        direction: form.direction, chequeNo: form.chequeNo.trim(), amount: Number(form.amount),
        dueDate: form.dueDate, bankAccountId: form.bankAccountId || undefined, notes: form.notes || undefined,
      },
    });
    setForm({ ...form, chequeNo: '', amount: '', notes: '' });
  }, 'تم تسجيل الشيك وقيده المحاسبي');

  const transition = (cheque: Row, next: string) => {
    if (!confirm(`تغيير حالة الشيك إلى «${STATUS_LABELS[next] || next}»؟ سيُنشأ قيد محاسبي مطابق.`)) return;
    return run(() => apiRequest(`/api/db/finance/cheques/${cheque.id}/transition`, { method: 'POST', body: { status: next } }), 'تم تحديث حالة الشيك');
  };

  return <div>
    <div className="section-head inventory-table-head"><div><h3>شيك جديد</h3><p>الشيك الوارد يُقيَّد على «شيكات برسم التحصيل» حتى التحصيل، والصادر على «شيكات صادرة معلقة» حتى الدفع.</p></div></div>
    <div className="inventory-form purchase-form">
      <label>الاتجاه<select value={form.direction} onChange={e => setForm({ ...form, direction: e.target.value })}>
        <option value="received">وارد (من عميل)</option><option value="issued">صادر (لمورد)</option>
      </select></label>
      <label>رقم الشيك<input value={form.chequeNo} onChange={e => setForm({ ...form, chequeNo: e.target.value })}/></label>
      <label>المبلغ<input type="number" min="0" step="0.01" value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })}/></label>
      <label>الاستحقاق<input type="date" value={form.dueDate} onChange={e => setForm({ ...form, dueDate: e.target.value })}/></label>
      <label>الحساب البنكي<select value={form.bankAccountId} onChange={e => setForm({ ...form, bankAccountId: e.target.value })}>
        <option value="">افتراضي</option>{banks.map(item => <option key={item.id} value={item.id}>{item.code} — {item.name}</option>)}
      </select></label>
      <label>ملاحظات<input value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })}/></label>
      <button className="primary" disabled={busy} onClick={() => void createCheque()}><Plus size={14}/> تسجيل الشيك</button>
    </div>
    {error && <p className="status s4" role="alert">{error}</p>}
    <div className="section-head inventory-table-head"><div><h3>الشيكات ({items.length})</h3></div>
      <div className="workspace-tools">
        <select value={direction} onChange={e => setDirection(e.target.value)}><option value="">كل الاتجاهات</option><option value="received">وارد</option><option value="issued">صادر</option></select>
        <select value={status} onChange={e => setStatus(e.target.value)}><option value="">كل الحالات</option>{Object.entries(STATUS_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
      </div>
    </div>
    <div className="table-wrap"><table><thead><tr><th>الاتجاه</th><th>رقم الشيك</th><th>الطرف</th><th>المبلغ</th><th>الاستحقاق</th><th>الحالة</th><th>إجراءات</th></tr></thead><tbody>
      {items.length === 0 ? <tr><td colSpan={7}>لا توجد شيكات مطابقة.</td></tr> : items.map(cheque => <tr key={cheque.id}>
        <td>{cheque.direction === 'received' ? <><Landmark size={14}/> وارد</> : 'صادر'}</td>
        <td>{cheque.cheque_no}</td>
        <td>{cheque.organization_name || cheque.bank_name || '—'}</td>
        <td className="cat-num">{money(cheque.amount)}</td>
        <td>{day(cheque.due_date)}</td>
        <td><span className="badge">{STATUS_LABELS[cheque.status] || cheque.status}</span></td>
        <td><div className="workspace-tools" style={{ flexWrap: 'wrap' }}>
          {(TRANSITIONS[cheque.direction]?.[cheque.status] || []).map(next => <button key={next} className="ghost" disabled={busy} onClick={() => void transition(cheque, next)}>{STATUS_LABELS[next] || next}</button>)}
        </div></td>
      </tr>)}
    </tbody></table></div>
  </div>;
}

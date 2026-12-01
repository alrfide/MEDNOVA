import React, { useEffect, useState } from 'react';
import { CheckCircle2, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { apiRequest } from '../api/client.mjs';

type Notify = (message: string) => void;
type Row = Record<string, any>;

const money = (value: any) => Number(value || 0).toLocaleString('ar', { maximumFractionDigits: 2 });
const day = (value: any) => (value ? String(value).slice(0, 10) : '—');

const LABELS: Record<string, string> = {
  BUDGET_NOT_FOUND: 'الميزانية غير موجودة.',
  BUDGET_ALREADY_APPROVED: 'الميزانية معتمدة مسبقاً.',
  BUDGET_APPROVED_CANNOT_DELETE: 'لا يمكن حذف ميزانية معتمدة.',
  BUDGET_ACCOUNT_UNKNOWN: 'أحد الحسابات غير موجود.',
  FISCAL_YEAR_NOT_FOUND: 'السنة المالية غير موجودة.',
  INVALID_BUDGET: 'بيانات الميزانية غير مكتملة.',
  INVALID_BUDGET_ID: 'معرّف الميزانية غير صالح.',
};
const errorText = (error: any, fallback: string) => {
  const code = error?.code || error?.message || '';
  return LABELS[code] || code || fallback;
};

const emptyLine = () => ({ accountCode: '', amount: '' });

export function BudgetsWorkspace({ notify }: { notify: Notify }) {
  const [budgets, setBudgets] = useState<Row[]>([]);
  const [years, setYears] = useState<Row[]>([]);
  const [accounts, setAccounts] = useState<Row[]>([]);
  const [variance, setVariance] = useState<any>(null);
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [form, setForm] = useState({ fiscalYearId: '', name: '', notes: '', lines: [emptyLine(), emptyLine()] });

  useEffect(() => {
    let alive = true;
    Promise.all([
      apiRequest('/api/db/finance/budgets'),
      apiRequest('/api/db/finance/fiscal-years'),
      apiRequest('/api/db/finance/accounts'),
    ]).then(([budgetList, yearList, accountList]) => {
      if (!alive) return;
      setBudgets(budgetList.items || []);
      setYears(yearList.items || []);
      setAccounts((accountList.items || []).filter((account: Row) => account.is_postable && account.active));
      setForm(previous => previous.fiscalYearId ? previous : { ...previous, fiscalYearId: yearList.items?.[0]?.id || '' });
    }).catch((e: any) => { if (alive) setError(errorText(e, 'تعذر تحميل الميزانيات.')); });
    return () => { alive = false; };
  }, [reloadKey]);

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

  const create = () => run(async () => {
    const lines = form.lines
      .filter(line => line.accountCode && Number(line.amount) >= 0 && line.amount !== '')
      .map(line => ({ accountCode: line.accountCode, amount: Number(line.amount) }));
    if (!form.fiscalYearId || !form.name.trim() || lines.length === 0) throw new Error('اختر السنة وأدخل اسم الميزانية وسطراً واحداً على الأقل.');
    await apiRequest('/api/db/finance/budgets', {
      method: 'POST',
      body: { fiscalYearId: form.fiscalYearId, name: form.name.trim(), notes: form.notes || undefined, lines },
    });
    setForm({ ...form, name: '', notes: '', lines: [emptyLine(), emptyLine()] });
  }, 'تم إنشاء الميزانية كمسودة');

  const approve = (id: string) => {
    if (!confirm('اعتماد الميزانية يمنع حذفها. متابعة؟')) return;
    return run(() => apiRequest(`/api/db/finance/budgets/${id}/approve`, { method: 'POST', body: {} }), 'تم اعتماد الميزانية');
  };
  const remove = (id: string) => {
    if (!confirm('حذف مسودة الميزانية؟')) return;
    return run(() => apiRequest(`/api/db/finance/budgets/${id}`, { method: 'DELETE' }), 'تم حذف المسودة');
  };
  const loadVariance = (id: string) => run(async () => {
    setSelected(id);
    const data = await apiRequest(`/api/db/finance/budgets/${id}/variance`);
    setVariance(data);
  }, 'تم تحديث تحليل الميزانية');

  return <div>
    {error && <p className="status s4" role="alert">{error}</p>}

    <div className="section-head inventory-table-head"><div><h3>ميزانية جديدة</h3><p>أدخل المبلغ السنوي المخطط لكل حساب. تُقارن بالحركة الفعلية للقيود المرحّلة داخل السنة المالية.</p></div></div>
    <div className="inventory-form purchase-form">
      <label>السنة المالية<select value={form.fiscalYearId} onChange={e => setForm({ ...form, fiscalYearId: e.target.value })}>
        <option value="">اختر سنة</option>{years.map(year => <option key={year.id} value={year.id}>{year.name}</option>)}
      </select></label>
      <label>اسم الميزانية<input value={form.name} placeholder="ميزانية 2027" onChange={e => setForm({ ...form, name: e.target.value })}/></label>
      <label>ملاحظات<input value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })}/></label>
    </div>
    <div className="table-wrap"><table><thead><tr><th>الحساب</th><th>المبلغ السنوي</th><th></th></tr></thead><tbody>
      {form.lines.map((line, index) => <tr key={index}>
        <td><select value={line.accountCode} onChange={e => setForm({ ...form, lines: form.lines.map((item, i) => i === index ? { ...item, accountCode: e.target.value } : item) })}>
          <option value="">اختر حساباً</option>{accounts.map(account => <option key={account.code} value={account.code}>{account.code} — {account.name}</option>)}
        </select></td>
        <td><input type="number" min="0" step="0.01" value={line.amount} onChange={e => setForm({ ...form, lines: form.lines.map((item, i) => i === index ? { ...item, amount: e.target.value } : item) })}/></td>
        <td><button className="ghost" onClick={() => setForm({ ...form, lines: form.lines.length > 1 ? form.lines.filter((_, i) => i !== index) : form.lines })}><Trash2 size={14}/></button></td>
      </tr>)}
    </tbody></table></div>
    <div className="workspace-tools" style={{ marginTop: 8 }}>
      <button className="ghost" onClick={() => setForm({ ...form, lines: [...form.lines, emptyLine()] })}><Plus size={14}/> سطر</button>
      <span className="badge">الإجمالي {money(form.lines.reduce((sum, line) => sum + Number(line.amount || 0), 0))}</span>
      <button className="primary" disabled={busy} onClick={() => void create()}><Plus size={14}/> إنشاء الميزانية</button>
    </div>

    <div className="section-head inventory-table-head"><div><h3>الميزانيات ({budgets.length})</h3></div>
      <div className="workspace-tools"><button className="ghost" disabled={busy} onClick={() => setReloadKey(key => key + 1)}><RefreshCw size={14}/> تحديث</button></div>
    </div>
    <div className="table-wrap"><table><thead><tr><th>الاسم</th><th>السنة</th><th>الإجمالي</th><th>السطور</th><th>الحالة</th><th>إجراءات</th></tr></thead><tbody>
      {budgets.length === 0 ? <tr><td colSpan={6}>لا توجد ميزانيات.</td></tr> : budgets.map(budget => <tr key={budget.id}>
        <td>{budget.name}</td><td>{budget.fiscal_year_name}</td><td className="cat-num">{money(budget.total)}</td><td>{budget.line_count}</td>
        <td>{budget.status === 'approved' ? <span className="badge">معتمدة</span> : <span className="badge">مسودة</span>}</td>
        <td><div className="workspace-tools" style={{ flexWrap: 'wrap' }}>
          <button className="ghost" disabled={busy} onClick={() => void loadVariance(budget.id)}>تحليل</button>
          {budget.status === 'draft' && <button className="ghost" disabled={busy} onClick={() => void approve(budget.id)}><CheckCircle2 size={14}/> اعتماد</button>}
          {budget.status === 'draft' && <button className="ghost" disabled={busy} onClick={() => void remove(budget.id)}><Trash2 size={14}/></button>}
        </div></td>
      </tr>)}
    </tbody></table></div>

    {variance && <div>
      <div className="section-head inventory-table-head"><div><h3>تحليل الميزانية: {variance.budget.name}</h3>
        <p>{day(variance.budget.starts_on)} → {day(variance.budget.ends_on)} · المخطط {money(variance.totals.budget)} · الفعلي {money(variance.totals.actual)} · الفرق {money(variance.totals.variance)}</p></div>
        <span className="badge">{variance.budget.status === 'approved' ? 'معتمدة' : 'مسودة'}</span>
      </div>
      <div className="table-wrap"><table><thead><tr><th>الحساب</th><th>المخطط</th><th>الفعلي</th><th>الفرق</th><th>النسبة</th></tr></thead><tbody>
        {variance.items.length === 0 ? <tr><td colSpan={5}>لا توجد بيانات.</td></tr> : variance.items.map((line: Row) => <tr key={line.account_code}>
          <td>{line.account_code} — {line.account_name}</td>
          <td className="cat-num">{money(line.budget)}</td>
          <td className="cat-num">{money(line.actual)}</td>
          <td className="cat-num"><b>{money(line.variance)}</b></td>
          <td className="cat-num">{line.variance_pct === null ? '—' : `${money(line.variance_pct)}%`}</td>
        </tr>)}
      </tbody></table></div>
    </div>}
    {selected && !variance && <p className="muted">جارٍ تحميل التحليل…</p>}
  </div>;
}

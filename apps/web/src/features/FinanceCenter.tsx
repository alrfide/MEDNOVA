import React, { useEffect, useMemo, useState } from 'react';
import { Banknote, BookOpen, Building2, CalendarDays, CheckCircle2, Coins, FileText, Landmark, Layers, Lock, PieChart, Plus, Receipt, RefreshCw, Repeat, Scale, Trash2, Undo2, Users, Wallet } from 'lucide-react';
import { apiRequest } from '../api/client.mjs';
import { InvoicesWorkspace, ReportsWorkspace } from './IntegratedOperations';
import { BankingWorkspace, ChequesWorkspace } from './BankingWorkspace';
import { FixedAssetsWorkspace } from './FixedAssetsWorkspace';
import { BudgetsWorkspace } from './BudgetsWorkspace';
import { FiscalClosingWorkspace } from './FiscalClosingWorkspace';
import { PayrollWorkspace } from './PayrollWorkspace';
import { TaxWorkspace } from './TaxWorkspace';
import { ClosingReportsWorkspace } from './ClosingReportsWorkspace';
import { CashVouchersWorkspace, RecurringJournalsWorkspace } from './CashVouchersWorkspace';
import { CurrencyWorkspace } from './CurrencyWorkspace';
import { PartyStatementsWorkspace } from './PartyStatementsWorkspace';
import { WithholdingTaxWorkspace } from './WithholdingTaxWorkspace';
import { OrgStructureWorkspace } from './OrgStructureWorkspace';
import { ApprovalsDividendsWorkspace } from './ApprovalsDividendsWorkspace';

type Notify = (message: string) => void;
type Row = Record<string, any>;

const money = (value: any) => Number(value || 0).toLocaleString('ar', { maximumFractionDigits: 2 });
const day = (value: any) => (value ? String(value).slice(0, 10) : '—');
const errorText = (error: any, fallback: string) => {
  const code = error?.code || error?.message || '';
  const labels: Record<string, string> = {
    ACCOUNTING_PERIOD_CLOSED: 'الفترة المحاسبية مقفلة — أعد فتحها أو اختر تاريخاً في فترة مفتوحة.',
    JOURNAL_UNBALANCED: 'القيد غير متوازن: مجموع المدين يجب أن يساوي مجموع الدائن.',
    JOURNAL_LINE_INVALID: 'كل سطر يجب أن يحتوي مديناً أو دائناً واحداً فقط وبقيمة موجبة.',
    JOURNAL_ACCOUNT_UNKNOWN: 'أحد الحسابات غير موجود أو غير مفعّل.',
    JOURNAL_ACCOUNT_NOT_POSTABLE: 'لا يمكن الترحيل إلى حساب تجميعي — اختر حساباً فرعياً قابلاً للترحيل.',
    COST_CENTER_UNKNOWN: 'مركز التكلفة غير موجود.',
    PERIOD_HAS_DRAFT_ENTRIES: 'لا يمكن إقفال الفترة قبل ترحيل أو حذف القيود المسودة.',
    PERIOD_ALREADY_CLOSED: 'الفترة مقفلة بالفعل.',
    OPENING_ALREADY_POSTED: 'تم ترحيل الأرصدة الافتتاحية مسبقاً؛ اعكس قيد الافتتاح أولاً.',
    FISCAL_YEAR_EXISTS: 'السنة المالية موجودة مسبقاً.',
    OVERPAYMENT: 'المبلغ يتجاوز المتبقي على الفاتورة.',
    INVOICE_NOT_PAYABLE: 'الفاتورة غير قابلة للدفع (مدفوعة أو ملغاة).',
    REVERSAL_REASON_REQUIRED: 'سبب العكس مطلوب.',
  };
  return labels[code] || code || fallback;
};

const emptyLine = () => ({ accountCode: '', debit: '', credit: '', memo: '', costCenterId: '', profitCenterId: '' });

export default function FinanceCenter({ notify }: { notify: Notify }) {
  const [tab, setTab] = useState('overview');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [overview, setOverview] = useState<any>(null);
  const [accounts, setAccounts] = useState<Row[]>([]);
  const [centers, setCenters] = useState<Row[]>([]);
  const [branches, setBranches] = useState<Row[]>([]);
  const [profitCenters, setProfitCenters] = useState<Row[]>([]);
  const [years, setYears] = useState<Row[]>([]);
  const [journals, setJournals] = useState<{ items: Row[]; total: number }>({ items: [], total: 0 });
  const [journalStatus, setJournalStatus] = useState('');
  const [journalFrom, setJournalFrom] = useState('');
  const [journalTo, setJournalTo] = useState('');
  const [journalForm, setJournalForm] = useState({ date: new Date().toISOString().slice(0, 10), description: '', reference: '', status: 'posted', branchId: '' });
  const [journalLines, setJournalLines] = useState<Row[]>([emptyLine(), emptyLine()]);
  const [accountForm, setAccountForm] = useState({ code: '', name: '', accountType: 'asset', normalBalance: 'debit', parentCode: '', isPostable: true });
  const [centerForm, setCenterForm] = useState({ code: '', name: '' });
  const [newYear, setNewYear] = useState(String(new Date().getFullYear() + 1));
  const [statementCode, setStatementCode] = useState('');
  const [statementFrom, setStatementFrom] = useState(`${new Date().getFullYear()}-01-01`);
  const [statementTo, setStatementTo] = useState(new Date().toISOString().slice(0, 10));
  const [statement, setStatement] = useState<any>(null);
  const [openingYear, setOpeningYear] = useState('');
  const [opening, setOpening] = useState<any>(null);
  const [openingValues, setOpeningValues] = useState<Record<string, { debit: string; credit: string }>>({});

  const postable = useMemo(() => accounts.filter(a => a.is_postable && a.active), [accounts]);
  const totals = useMemo(() => {
    const debit = journalLines.reduce((sum, line) => sum + Number(line.debit || 0), 0);
    const credit = journalLines.reduce((sum, line) => sum + Number(line.credit || 0), 0);
    return { debit, credit, balanced: debit > 0 && Math.abs(debit - credit) < 0.005 };
  }, [journalLines]);

  const loadCore = async () => {
    setError('');
    try {
      const [ov, ac, cc, fy, br, pc] = await Promise.all([
        apiRequest('/api/db/finance/overview'),
        apiRequest('/api/db/finance/accounts'),
        apiRequest('/api/db/finance/cost-centers'),
        apiRequest('/api/db/finance/fiscal-years'),
        apiRequest('/api/db/finance/branches').catch(() => ({ items: [] })),
        apiRequest('/api/db/finance/profit-centers').catch(() => ({ items: [] })),
      ]);
      setOverview(ov);
      setAccounts(ac.items || []);
      setCenters(cc.items || []);
      setYears(fy.items || []);
      setBranches(br.items || []);
      setProfitCenters(pc.items || []);
      setOpeningYear(previous => previous || (fy.items?.[0]?.id || ''));
    } catch (e: any) {
      setError(errorText(e, 'تعذر تحميل البيانات المالية — تحقق من اتصال الخادم.'));
    }
  };

  useEffect(() => { void loadCore(); }, [reloadKey]);

  useEffect(() => {
    if (tab !== 'journals') return;
    let alive = true;
    const params = new URLSearchParams();
    if (journalStatus) params.set('status', journalStatus);
    if (journalFrom) params.set('from', journalFrom);
    if (journalTo) params.set('to', journalTo);
    params.set('limit', '100');
    apiRequest(`/api/db/finance/journal-entries?${params.toString()}`)
      .then(data => { if (alive) setJournals({ items: data.items || [], total: data.total || 0 }); })
      .catch((e: any) => { if (alive) setError(errorText(e, 'تعذر تحميل القيود.')); });
    return () => { alive = false; };
  }, [tab, journalStatus, journalFrom, journalTo, reloadKey]);

  useEffect(() => {
    if (tab !== 'opening' || !openingYear) return;
    let alive = true;
    apiRequest(`/api/db/finance/opening-balances?fiscalYearId=${encodeURIComponent(openingYear)}`)
      .then(data => {
        if (!alive) return;
        setOpening(data);
        const values: Record<string, { debit: string; credit: string }> = {};
        for (const item of data.items || []) values[item.account_code] = { debit: String(item.debit || ''), credit: String(item.credit || '') };
        setOpeningValues(values);
      })
      .catch((e: any) => { if (alive) setError(errorText(e, 'تعذر تحميل الأرصدة الافتتاحية.')); });
    return () => { alive = false; };
  }, [tab, openingYear, reloadKey]);

  const run = async (action: () => Promise<any>, success: string) => {
    setBusy(true);
    setError('');
    try {
      await action();
      notify(success);
      setReloadKey(key => key + 1);
    } catch (e: any) {
      setError(errorText(e, 'فشل تنفيذ العملية المالية.'));
    } finally {
      setBusy(false);
    }
  };

  const createAccount = () => run(async () => {
    if (!accountForm.code.trim() || !accountForm.name.trim()) throw new Error('أدخل رمز الحساب واسمه');
    await apiRequest('/api/db/finance/accounts', {
      method: 'POST',
      body: {
        code: accountForm.code.trim(), name: accountForm.name.trim(),
        accountType: accountForm.accountType, normalBalance: accountForm.normalBalance,
        parentCode: accountForm.parentCode || undefined, isPostable: accountForm.isPostable,
      },
    });
    setAccountForm({ code: '', name: '', accountType: 'asset', normalBalance: 'debit', parentCode: '', isPostable: true });
  }, 'تم إنشاء الحساب');

  const createCenter = () => run(async () => {
    if (!centerForm.code.trim() || !centerForm.name.trim()) throw new Error('أدخل رمز مركز التكلفة واسمه');
    await apiRequest('/api/db/finance/cost-centers', { method: 'POST', body: { code: centerForm.code.trim(), name: centerForm.name.trim() } });
    setCenterForm({ code: '', name: '' });
  }, 'تم إنشاء مركز التكلفة');

  const createYear = () => run(async () => {
    await apiRequest('/api/db/finance/fiscal-years', { method: 'POST', body: { year: Number(newYear) } });
  }, 'تم إنشاء السنة المالية وفتراتها');

  const createJournal = (status: 'draft' | 'posted') => run(async () => {
    const lines = journalLines
      .filter(line => line.accountCode && (Number(line.debit) > 0 || Number(line.credit) > 0))
      .map(line => ({
        accountCode: line.accountCode,
        debit: Number(line.debit || 0), credit: Number(line.credit || 0),
        memo: line.memo || undefined,
        costCenterId: line.costCenterId || undefined,
        profitCenterId: line.profitCenterId || undefined,
      }));
    if (lines.length < 2) throw new Error('أضف سطرين على الأقل');
    await apiRequest('/api/db/finance/journal-entries', {
      method: 'POST',
      body: { date: journalForm.date, description: journalForm.description, reference: journalForm.reference || undefined, voucherType: 'manual', status, branchId: journalForm.branchId || undefined, lines },
    });
    setJournalForm({ ...journalForm, description: '', reference: '' });
    setJournalLines([emptyLine(), emptyLine()]);
  }, status === 'draft' ? 'تم حفظ القيد كمسودة' : 'تم ترحيل القيد');

  const postJournal = (id: string) => run(() => apiRequest(`/api/db/finance/journal-entries/${id}/post`, { method: 'POST', body: {} }), 'تم ترحيل القيد');
  const reverseJournal = (id: string) => {
    const reason = prompt('سبب عكس القيد (إلزامي)');
    if (!reason || !reason.trim()) return;
    return run(() => apiRequest(`/api/db/finance/journal-entries/${id}/reverse`, { method: 'POST', body: { reason: reason.trim() } }), 'تم إنشاء قيد العكس');
  };

  const closePeriod = (id: string) => {
    if (!confirm('إقفال الفترة يمنع أي ترحيل جديد فيها. متابعة؟')) return;
    return run(() => apiRequest(`/api/db/finance/periods/${id}/close`, { method: 'POST', body: { mode: 'closed' } }), 'تم إقفال الفترة');
  };
  const reopenPeriod = (id: string) => {
    const reason = prompt('سبب إعادة فتح الفترة (إلزامي)');
    if (!reason || !reason.trim()) return;
    return run(() => apiRequest(`/api/db/finance/periods/${id}/reopen`, { method: 'POST', body: { reason: reason.trim() } }), 'تم إعادة فتح الفترة');
  };

  const loadStatement = () => run(async () => {
    if (!statementCode) throw new Error('اختر حساباً');
    const data = await apiRequest(`/api/db/finance/account-statement/${statementCode}?from=${statementFrom}&to=${statementTo}`);
    setStatement(data);
  }, 'تم تحديث كشف الحساب');

  const saveOpening = (post: boolean) => run(async () => {
    if (!openingYear) throw new Error('اختر السنة المالية');
    const lines = Object.entries(openingValues)
      .map(([accountCode, value]) => ({ accountCode, debit: Number(value.debit || 0), credit: Number(value.credit || 0) }))
      .filter(line => line.debit > 0 || line.credit > 0);
    await apiRequest('/api/db/finance/opening-balances', { method: 'POST', body: { fiscalYearId: openingYear, lines, post } });
  }, post ? 'تم حفظ وترحيل الأرصدة الافتتاحية' : 'تم حفظ الأرصدة الافتتاحية كمسودة');

  const tabs = [
    ['overview', 'نظرة عامة', Wallet],
    ['accounts', 'دليل الحسابات', BookOpen],
    ['journals', 'القيود اليومية', Scale],
    ['vouchers', 'أذون القبض والصرف', Receipt],
    ['recurring', 'القيود المتكررة', Repeat],
    ['currency', 'العملات وإعادة التقييم', Coins],
    ['parties', 'كشوفات الأطراف والتصدير', Users],
    ['periods', 'الفترات المحاسبية', CalendarDays],
    ['opening', 'الأرصدة الافتتاحية', Layers],
    ['centers', 'مراكز التكلفة', Layers],
    ['banking', 'البنوك والمطابقة', Landmark],
    ['cheques', 'الشيكات', Banknote],
    ['assets', 'الأصول الثابتة', Building2],
    ['budgets', 'الميزانيات', PieChart],
    ['payroll', 'الرواتب', Wallet],
    ['tax', 'الضرائب', FileText],
    ['wht', 'الضريبة المستقطعة', FileText],
    ['org', 'الفروع ومراكز الربح', Building2],
    ['approvals', 'الموافقات والأرباح', CheckCircle2],
    ['closing', 'الإقفال السنوي', Lock],
    ['closing-reports', 'تقارير الإقفال', Landmark],
    ['invoices', 'الفواتير والمدفوعات', FileText],
    ['reports', 'التقارير المالية', Landmark],
  ] as const;

  return <section className="card workspace">
    <div className="section-head">
      <div><h2>المركز المالي</h2><p>محاسبة مزدوجة كاملة: دليل حسابات شجري، قيود يومية ومسودات وعكس، فترات مقفلة، مراكز تكلفة، أرصدة افتتاحية، مطابقة بنكية وشيكات، أصول ثابتة، ميزانيات وإقفال سنوي — كلها على قاعدة البيانات.</p></div>
      <div className="workspace-tools"><span className="badge">متصل بالخادم</span><button className="ghost" onClick={() => setReloadKey(key => key + 1)}><RefreshCw size={14}/> تحديث</button></div>
    </div>
    <div className="workspace-tools" style={{ flexWrap: 'wrap', gap: 6 }}>
      {tabs.map(([key, label, Icon]) => <button key={key} className={tab === key ? 'primary' : 'ghost'} onClick={() => { setTab(key); setError(''); }}><Icon size={14}/> {label}</button>)}
    </div>
    {error && <p className="status s4" role="alert">{error}</p>}

    {tab === 'overview' && <Overview overview={overview} onGo={setTab}/>}

    {tab === 'accounts' && <div>
      <div className="inventory-form purchase-form">
        <label>رمز الحساب<input value={accountForm.code} placeholder="1101" onChange={e => setAccountForm({ ...accountForm, code: e.target.value })}/></label>
        <label>الاسم<input value={accountForm.name} placeholder="ذمم عملاء - فرع صنعاء" onChange={e => setAccountForm({ ...accountForm, name: e.target.value })}/></label>
        <label>النوع<select value={accountForm.accountType} onChange={e => setAccountForm({ ...accountForm, accountType: e.target.value })}>
          <option value="asset">أصل</option><option value="liability">التزام</option><option value="equity">حقوق ملكية</option><option value="revenue">إيراد</option><option value="expense">مصروف</option>
        </select></label>
        <label>طبيعة الرصيد<select value={accountForm.normalBalance} onChange={e => setAccountForm({ ...accountForm, normalBalance: e.target.value })}>
          <option value="debit">مدين</option><option value="credit">دائن</option>
        </select></label>
        <label>الحساب الأب<select value={accountForm.parentCode} onChange={e => setAccountForm({ ...accountForm, parentCode: e.target.value })}>
          <option value="">بدون (مستوى أول)</option>{accounts.map(a => <option key={a.code} value={a.code}>{a.code} — {a.name}</option>)}
        </select></label>
        <label>قابل للترحيل<select value={accountForm.isPostable ? 'yes' : 'no'} onChange={e => setAccountForm({ ...accountForm, isPostable: e.target.value === 'yes' })}>
          <option value="yes">نعم (حساب فرعي)</option><option value="no">لا (حساب تجميعي)</option>
        </select></label>
        <button className="primary" disabled={busy} onClick={() => void createAccount()}><Plus size={14}/> إضافة حساب</button>
      </div>
      <div className="table-wrap"><table><thead><tr><th>الرمز</th><th>الحساب</th><th>النوع</th><th>الطبيعة</th><th>مدين</th><th>دائن</th><th>الرصيد</th><th>الترحيل</th><th>كشف</th></tr></thead><tbody>
        {accounts.length === 0 ? <tr><td colSpan={9}>لا توجد حسابات</td></tr> : accounts.map(a => <tr key={a.code}>
          <td style={{ paddingInlineStart: `${Math.max(0, Number(a.level || 1) - 1) * 14 + 8}px` }}>{a.code}</td>
          <td>{a.name}{a.parent_code ? <small className="cat-code"> ← {a.parent_code}</small> : null}</td>
          <td>{{ asset: 'أصل', liability: 'التزام', equity: 'حقوق ملكية', revenue: 'إيراد', expense: 'مصروف' }[a.account_type as string] || a.account_type}</td>
          <td>{a.normal_balance === 'debit' ? 'مدين' : 'دائن'}</td>
          <td className="cat-num">{money(a.debit)}</td><td className="cat-num">{money(a.credit)}</td>
          <td className="cat-num"><b>{money(a.balance)}</b></td>
          <td>{a.is_postable ? <span className="badge">قابل</span> : <span className="badge">تجميعي</span>}</td>
          <td><button className="ghost" onClick={() => { setStatementCode(a.code); setStatement(null); }}>عرض</button></td>
        </tr>)}
      </tbody></table></div>
      <div className="section-head inventory-table-head"><div><h3>كشف حساب</h3><p>رصيد افتتاحي + حركة الفترة + رصيد ختامي من القيود المرحّلة فقط.</p></div></div>
      <div className="inventory-form purchase-form">
        <label>الحساب<select value={statementCode} onChange={e => { setStatementCode(e.target.value); setStatement(null); }}>
          <option value="">اختر حساباً</option>{accounts.map(a => <option key={a.code} value={a.code}>{a.code} — {a.name}</option>)}
        </select></label>
        <label>من<input type="date" value={statementFrom} onChange={e => setStatementFrom(e.target.value)}/></label>
        <label>إلى<input type="date" value={statementTo} onChange={e => setStatementTo(e.target.value)}/></label>
        <button className="primary" disabled={busy || !statementCode} onClick={() => void loadStatement()}>عرض كشف الحساب</button>
      </div>
      {statement && <Statement data={statement}/>}
    </div>}

    {tab === 'journals' && <div>
      <div className="section-head inventory-table-head"><div><h3>قيد يومية جديد</h3><p>القيد يُرفض إن لم يكن متوازناً أو احتوى حساباً تجميعياً. الحفظ كمسودة لا يؤثر على التقارير حتى الترحيل.</p></div></div>
      <div className="inventory-form purchase-form">
        <label>التاريخ<input type="date" value={journalForm.date} onChange={e => setJournalForm({ ...journalForm, date: e.target.value })}/></label>
        <label>الوصف<input value={journalForm.description} placeholder="مثال: إثبات مصروف إيجار" onChange={e => setJournalForm({ ...journalForm, description: e.target.value })}/></label>
        <label>المرجع<input value={journalForm.reference} placeholder="رقم مستند اختياري" onChange={e => setJournalForm({ ...journalForm, reference: e.target.value })}/></label>
        <label>الفرع<select value={journalForm.branchId} onChange={e => setJournalForm({ ...journalForm, branchId: e.target.value })}>
          <option value="">بدون فرع</option>
          {branches.filter(branch => branch.active).map(branch => <option key={branch.id} value={branch.id}>{branch.code} — {branch.name}</option>)}
        </select></label>
      </div>
      <div className="table-wrap"><table><thead><tr><th>الحساب</th><th>مركز التكلفة</th><th>مركز الربح</th><th>مدين</th><th>دائن</th><th>ملاحظة</th><th></th></tr></thead><tbody>
        {journalLines.map((line, index) => <tr key={index}>
          <td><select value={line.accountCode} onChange={e => setJournalLines(lines => lines.map((item, i) => i === index ? { ...item, accountCode: e.target.value } : item))}>
            <option value="">اختر حساباً</option>{postable.map(a => <option key={a.code} value={a.code}>{a.code} — {a.name}</option>)}
          </select></td>
          <td><select value={line.costCenterId} onChange={e => setJournalLines(lines => lines.map((item, i) => i === index ? { ...item, costCenterId: e.target.value } : item))}>
            <option value="">بدون</option>{centers.filter(c => c.active).map(c => <option key={c.id} value={c.id}>{c.code} — {c.name}</option>)}
          </select></td>
          <td><select value={line.profitCenterId} onChange={e => setJournalLines(lines => lines.map((item, i) => i === index ? { ...item, profitCenterId: e.target.value } : item))}>
            <option value="">بدون</option>{profitCenters.filter(c => c.active).map(c => <option key={c.id} value={c.id}>{c.code} — {c.name}</option>)}
          </select></td>
          <td><input type="number" min="0" step="0.01" value={line.debit} onChange={e => setJournalLines(lines => lines.map((item, i) => i === index ? { ...item, debit: e.target.value, credit: '' } : item))}/></td>
          <td><input type="number" min="0" step="0.01" value={line.credit} onChange={e => setJournalLines(lines => lines.map((item, i) => i === index ? { ...item, credit: e.target.value, debit: '' } : item))}/></td>
          <td><input value={line.memo} onChange={e => setJournalLines(lines => lines.map((item, i) => i === index ? { ...item, memo: e.target.value } : item))}/></td>
          <td><button className="ghost" onClick={() => setJournalLines(lines => lines.length > 2 ? lines.filter((_, i) => i !== index) : lines)}><Trash2 size={14}/></button></td>
        </tr>)}
      </tbody></table></div>
      <div className="workspace-tools" style={{ marginTop: 8 }}>
        <button className="ghost" onClick={() => setJournalLines(lines => [...lines, emptyLine()])}><Plus size={14}/> سطر</button>
        <span className={'badge ' + (totals.balanced ? '' : 's4')}>مدين {money(totals.debit)} / دائن {money(totals.credit)}</span>
        <button className="ghost" disabled={busy || !totals.balanced || !journalForm.description.trim()} onClick={() => void createJournal('draft')}>حفظ كمسودة</button>
        <button className="primary" disabled={busy || !totals.balanced || !journalForm.description.trim()} onClick={() => void createJournal('posted')}><CheckCircle2 size={14}/> ترحيل القيد</button>
      </div>
      <div className="section-head inventory-table-head"><div><h3>القيود ({journals.total})</h3></div>
        <div className="workspace-tools">
          <select value={journalStatus} onChange={e => setJournalStatus(e.target.value)}><option value="">كل الحالات</option><option value="draft">مسودة</option><option value="posted">مرحّل</option><option value="reversed">معكوس</option></select>
          <input type="date" value={journalFrom} onChange={e => setJournalFrom(e.target.value)}/>
          <input type="date" value={journalTo} onChange={e => setJournalTo(e.target.value)}/>
        </div>
      </div>
      <div className="table-wrap"><table><thead><tr><th>التاريخ</th><th>الوصف</th><th>النوع</th><th>مدين</th><th>دائن</th><th>الحالة</th><th>إجراءات</th></tr></thead><tbody>
        {journals.items.length === 0 ? <tr><td colSpan={7}>لا توجد قيود مطابقة</td></tr> : journals.items.map(entry => <tr key={entry.id}>
          <td>{day(entry.entry_date)}</td>
          <td>{entry.description}{entry.reference ? <small className="cat-code"> · {entry.reference}</small> : null}
            <details><summary className="muted">السطور ({entry.line_count})</summary>
              <table><tbody>{(entry.lines || []).map((line: Row, i: number) => <tr key={i}><td>{line.account_code} {line.account_name}</td><td>{money(line.debit)}</td><td>{money(line.credit)}</td><td>{line.memo || ''}</td></tr>)}</tbody></table>
            </details>
          </td>
          <td>{entry.voucher_type === 'manual' ? 'يدوي' : entry.voucher_type === 'opening' ? 'افتتاحي' : entry.source_type}</td>
          <td className="cat-num">{money(entry.total_debit)}</td><td className="cat-num">{money(entry.total_credit)}</td>
          <td>{entry.status === 'posted' ? <span className="badge">مرحّل</span> : entry.status === 'draft' ? <span className="badge">مسودة</span> : <span className="badge">معكوس</span>}</td>
          <td>
            {entry.status === 'draft' && <button className="ghost" disabled={busy} onClick={() => void postJournal(entry.id)}>ترحيل</button>}
            {entry.status === 'posted' && <button className="ghost" disabled={busy} onClick={() => void reverseJournal(entry.id)}><Undo2 size={14}/> عكس</button>}
          </td>
        </tr>)}
      </tbody></table></div>
    </div>}

    {tab === 'periods' && <div>
      <div className="inventory-form purchase-form">
        <label>سنة مالية جديدة<input type="number" min="2000" max="2100" value={newYear} onChange={e => setNewYear(e.target.value)}/></label>
        <button className="primary" disabled={busy} onClick={() => void createYear()}><Plus size={14}/> إنشاء السنة وفتراتها</button>
      </div>
      {years.length === 0 ? <p className="muted">لا توجد سنوات مالية — أضف سنة من الأعلى.</p> : years.map(year => <div key={year.id} style={{ marginBottom: 18 }}>
        <div className="section-head"><div><h3>{year.name} <small className="muted">({day(year.starts_on)} → {day(year.ends_on)})</small></h3></div><span className="badge">{year.status === 'open' ? 'مفتوحة' : 'مقفلة'}</span></div>
        <div className="workspace-grid">
          {(year.periods || []).map((period: Row) => <div key={period.id} className="workspace-card">
            <span className="badge">{period.name}</span>
            <strong>{period.status === 'open' ? 'مفتوحة' : period.status === 'locked' ? 'مقفلة مؤقتاً' : 'مقفلة'}</strong>
            <small>{day(period.starts_on)} → {day(period.ends_on)}</small>
            {period.status === 'open'
              ? <button className="ghost" disabled={busy} onClick={() => void closePeriod(period.id)}>إقفال</button>
              : <button className="ghost" disabled={busy} onClick={() => void reopenPeriod(period.id)}>إعادة فتح</button>}
          </div>)}
        </div>
      </div>)}
    </div>}

    {tab === 'opening' && <div>
      <div className="inventory-form purchase-form">
        <label>السنة المالية<select value={openingYear} onChange={e => setOpeningYear(e.target.value)}>
          <option value="">اختر سنة</option>{years.map(year => <option key={year.id} value={year.id}>{year.name}</option>)}
        </select></label>
        <button className="ghost" disabled={busy || !openingYear} onClick={() => void saveOpening(false)}>حفظ كمسودة</button>
        <button className="primary" disabled={busy || !openingYear} onClick={() => void saveOpening(true)}>حفظ وترحيل قيد الافتتاح</button>
        {opening?.journal && <span className="badge">قيد افتتاحي: {opening.journal.status === 'posted' ? 'مرحّل' : 'معكوس'}</span>}
      </div>
      <p className="muted">أدخل الأرصدة الافتتاحية بالمدين أو الدائن لكل حساب فرعي. يجب أن يتساوى مجموع المدين مع الدائن قبل الترحيل. بعد الترحيل لا يمكن التعديل إلا بعكس القيد أولاً.</p>
      <div className="table-wrap"><table><thead><tr><th>الحساب</th><th>مدين</th><th>دائن</th></tr></thead><tbody>
        {postable.map(account => <tr key={account.code}>
          <td>{account.code} — {account.name}</td>
          <td><input type="number" min="0" step="0.01" value={openingValues[account.code]?.debit || ''} onChange={e => setOpeningValues(values => ({ ...values, [account.code]: { debit: e.target.value, credit: '' } }))}/></td>
          <td><input type="number" min="0" step="0.01" value={openingValues[account.code]?.credit || ''} onChange={e => setOpeningValues(values => ({ ...values, [account.code]: { debit: '', credit: e.target.value } }))}/></td>
        </tr>)}
      </tbody></table></div>
    </div>}

    {tab === 'centers' && <div>
      <div className="inventory-form purchase-form">
        <label>الرمز<input value={centerForm.code} placeholder="01" onChange={e => setCenterForm({ ...centerForm, code: e.target.value })}/></label>
        <label>الاسم<input value={centerForm.name} placeholder="فرع صنعاء" onChange={e => setCenterForm({ ...centerForm, name: e.target.value })}/></label>
        <button className="primary" disabled={busy} onClick={() => void createCenter()}><Plus size={14}/> إضافة مركز تكلفة</button>
      </div>
      <div className="table-wrap"><table><thead><tr><th>الرمز</th><th>الاسم</th><th>عدد السطور المرتبطة</th><th>الحالة</th></tr></thead><tbody>
        {centers.length === 0 ? <tr><td colSpan={4}>لا توجد مراكز تكلفة</td></tr> : centers.map(center => <tr key={center.id}>
          <td>{center.code}</td><td>{center.name}</td><td>{money(center.usage_count)}</td><td>{center.active ? 'نشط' : 'معطّل'}</td>
        </tr>)}
      </tbody></table></div>
    </div>}

    {tab === 'banking' && <BankingWorkspace notify={notify}/>}
    {tab === 'cheques' && <ChequesWorkspace notify={notify}/>}
    {tab === 'assets' && <FixedAssetsWorkspace notify={notify}/>}
    {tab === 'budgets' && <BudgetsWorkspace notify={notify}/>}
    {tab === 'payroll' && <PayrollWorkspace notify={notify}/>}
    {tab === 'tax' && <TaxWorkspace notify={notify}/>}
    {tab === 'wht' && <WithholdingTaxWorkspace notify={notify}/>}
    {tab === 'org' && <OrgStructureWorkspace notify={notify}/>}
    {tab === 'approvals' && <ApprovalsDividendsWorkspace notify={notify}/>}
    {tab === 'closing' && <FiscalClosingWorkspace notify={notify}/>}
    {tab === 'closing-reports' && <ClosingReportsWorkspace notify={notify}/>}
    {tab === 'vouchers' && <CashVouchersWorkspace notify={notify}/>}
    {tab === 'recurring' && <RecurringJournalsWorkspace notify={notify}/>}
    {tab === 'currency' && <CurrencyWorkspace notify={notify}/>}
    {tab === 'parties' && <PartyStatementsWorkspace notify={notify}/>}
    {tab === 'invoices' && <InvoicesWorkspace notify={notify}/>}

    {tab === 'reports' && <ReportsWorkspace notify={notify}/>}
  </section>;
}

function Overview({ overview, onGo }: { overview: any; onGo: (tab: string) => void }) {
  if (!overview) return <p className="muted">جارٍ تحميل الملخص المالي…</p>;
  const cards = [
    ['النقدية والبنك', overview.cash, 'الصندوق + البنك'],
    ['ذمم العملاء', overview.receivables, 'مستحق لنا'],
    ['ذمم الموردين', overview.payables, 'مستحق علينا'],
    ['قيمة المخزون', overview.inventory, 'بالتكلفة'],
    ['الإيرادات', overview.revenue, 'مبيعات مرحّلة'],
    ['المصروفات', overview.expenses, 'تشغيلية + تكلفة مبيعات'],
    ['صافي الربح', overview.net_profit, 'إيراد − مصروف'],
    ['قيود مسودة', overview.draft_entries, 'بانتظار الترحيل'],
    ['قيود معلّقة', overview.pending_journals, 'تحتاج معالجة'],
  ];
  return <div>
    <div className="workspace-grid">{cards.map(([label, value, hint]) => <div key={String(label)} className="workspace-card"><span className="badge">{label}</span><strong>{money(value)}</strong><small>{hint}</small></div>)}</div>
    <div className="workspace-tools" style={{ marginTop: 12 }}>
      <button className="primary" onClick={() => onGo('journals')}><Scale size={14}/> قيد يومية</button>
      <button className="ghost" onClick={() => onGo('accounts')}><BookOpen size={14}/> دليل الحسابات</button>
      <button className="ghost" onClick={() => onGo('periods')}><CalendarDays size={14}/> الفترات</button>
      <button className="ghost" onClick={() => onGo('reports')}><Landmark size={14}/> التقارير</button>
    </div>
    <p className="muted">الملخص محسوب من القيود المرحّلة فقط. القيود المسودة لا تؤثر على الأرصدة حتى ترحيلها.</p>
  </div>;
}

function Statement({ data }: { data: any }) {
  return <div>
    <div className="section-head inventory-table-head"><div><h3>كشف حساب {data.account.code} — {data.account.name}</h3><p>{data.from} → {data.to}</p></div><span className="badge">رصيد افتتاحي {money(data.opening)}</span></div>
    <div className="table-wrap"><table><thead><tr><th>التاريخ</th><th>الوصف</th><th>مدين</th><th>دائن</th><th>الرصيد</th></tr></thead><tbody>
      {data.items.length === 0 ? <tr><td colSpan={5}>لا توجد حركة في الفترة</td></tr> : data.items.map((row: Row, i: number) => <tr key={i}>
        <td>{day(row.entry_date)}</td><td>{row.description}{row.memo ? <small className="cat-code"> · {row.memo}</small> : null}</td>
        <td className="cat-num">{money(row.debit)}</td><td className="cat-num">{money(row.credit)}</td><td className="cat-num"><b>{money(row.balance)}</b></td>
      </tr>)}
    </tbody></table></div>
    <p className="muted">الرصيد الختامي: <b>{money(data.closing)}</b></p>
  </div>;
}

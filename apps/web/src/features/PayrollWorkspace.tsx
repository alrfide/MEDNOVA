import React, { useEffect, useState } from 'react';
import { CheckCircle2, Plus, RefreshCw, Trash2, Wallet } from 'lucide-react';
import { apiRequest } from '../api/client.mjs';

type Notify = (message: string) => void;
type Row = Record<string, any>;

const money = (value: any) => Number(value || 0).toLocaleString('ar', { maximumFractionDigits: 2 });
const day = (value: any) => (value ? String(value).slice(0, 10) : '—');

const LABELS: Record<string, string> = {
  EMPLOYEE_NOT_FOUND: 'الموظف غير موجود.',
  EMPLOYEE_CREATE_FAILED: 'تعذر إنشاء الموظف — تحقق من الرمز الفريد.',
  INVALID_EMPLOYEE: 'بيانات الموظف غير مكتملة.',
  INVALID_EMPLOYEE_UPDATE: 'لا توجد حقول صالحة للتحديث.',
  PAYROLL_RUN_NOT_FOUND: 'كشف الرواتب غير موجود.',
  PAYROLL_RUN_EXISTS: 'يوجد كشف رواتب لهذا الشهر مسبقاً.',
  PAYROLL_RUN_NOT_DRAFT: 'الكشف ليس مسودة — لا يمكن تعديله أو حذفه.',
  PAYROLL_RUN_NOT_APPROVED: 'يجب اعتماد الكشف قبل الصرف.',
  PAYROLL_ALREADY_PAID: 'تم صرف هذا الكشف مسبقاً.',
  PAYROLL_NO_EMPLOYEES: 'لا يوجد موظفون نشطون لإنشاء الكشف.',
  PAYROLL_NET_NEGATIVE: 'صافي الراتب سالب — راجع الاستقطاعات.',
  PAYROLL_EMPTY: 'كشف الرواتب فارغ.',
  ACCOUNTING_PERIOD_CLOSED: 'الفترة المحاسبية مقفلة — اختر شهراً في فترة مفتوحة.',
  ACCOUNTING_PERIOD_NOT_FOUND: 'لا توجد فترة محاسبية لهذا الشهر.',
  FISCAL_YEAR_CLOSED: 'السنة المالية مقفلة.',
  FISCAL_YEAR_NOT_FOUND: 'السنة المالية غير موجودة.',
  INVALID_PAYROLL_RUN: 'بيانات كشف الرواتب غير مكتملة.',
  INVALID_PAYROLL_PAYMENT: 'بيانات الصرف غير صالحة.',
  INVALID_FISCAL_YEAR_ID: 'معرّف السنة المالية غير صالح.',
};

const errorText = (error: any, fallback: string) => {
  const code = error?.code || error?.message || '';
  return LABELS[code] || code || fallback;
};

const emptyEmployee = () => ({
  code: '', fullName: '', jobTitle: '', department: '', hireDate: '',
  baseSalary: '', allowances: '', bankAccountId: '',
});

export function PayrollWorkspace({ notify }: { notify: Notify }) {
  const [employees, setEmployees] = useState<Row[]>([]);
  const [runs, setRuns] = useState<Row[]>([]);
  const [years, setYears] = useState<Row[]>([]);
  const [banks, setBanks] = useState<Row[]>([]);
  const [selectedRun, setSelectedRun] = useState('');
  const [detail, setDetail] = useState<any>(null);
  const [employeeForm, setEmployeeForm] = useState(emptyEmployee());
  const [runForm, setRunForm] = useState({ fiscalYearId: '', periodMonth: String(new Date().getMonth() + 1) });
  const [method, setMethod] = useState<'bank' | 'cash'>('bank');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let alive = true;
    Promise.all([
      apiRequest('/api/db/finance/employees'),
      apiRequest('/api/db/finance/payroll-runs'),
      apiRequest('/api/db/finance/fiscal-years'),
      apiRequest('/api/db/finance/bank-accounts').catch(() => ({ items: [] })),
    ]).then(([employeeList, runList, yearList, bankList]) => {
      if (!alive) return;
      setEmployees(employeeList.items || []);
      setRuns(runList.items || []);
      setYears(yearList.items || []);
      setBanks(bankList.items || []);
      setRunForm(previous => previous.fiscalYearId ? previous : { ...previous, fiscalYearId: yearList.items?.[0]?.id || '' });
    }).catch((e: any) => { if (alive) setError(errorText(e, 'تعذر تحميل بيانات الرواتب.')); });
    return () => { alive = false; };
  }, [reloadKey]);

  useEffect(() => {
    if (!selectedRun) { setDetail(null); return; }
    let alive = true;
    apiRequest(`/api/db/finance/payroll-runs/${selectedRun}`).then(result => {
      if (alive) setDetail(result);
    }).catch((e: any) => { if (alive) setError(errorText(e, 'تعذر تحميل كشف الرواتب.')); });
    return () => { alive = false; };
  }, [selectedRun, reloadKey]);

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

  const createEmployee = () => {
    const form = employeeForm;
    if (!form.code.trim() || form.fullName.trim().length < 2) { setError(LABELS.INVALID_EMPLOYEE); return; }
    return run(async () => {
      await apiRequest('/api/db/finance/employees', { method: 'POST', body: {
        code: form.code.trim(), fullName: form.fullName.trim(),
        jobTitle: form.jobTitle.trim() || null, department: form.department.trim() || null,
        hireDate: form.hireDate || null,
        baseSalary: Number(form.baseSalary || 0), allowances: Number(form.allowances || 0),
        bankAccountId: form.bankAccountId || null,
      } });
      setEmployeeForm(emptyEmployee());
    }, 'تم إضافة الموظف');
  };

  const createRun = () => {
    if (!runForm.fiscalYearId) { setError(LABELS.INVALID_FISCAL_YEAR_ID); return; }
    return run(async () => {
      const result = await apiRequest('/api/db/finance/payroll-runs', { method: 'POST', body: {
        fiscalYearId: runForm.fiscalYearId,
        periodMonth: Number(runForm.periodMonth),
      } });
      setSelectedRun(result.item.id);
    }, 'تم إنشاء كشف الرواتب من بيانات الموظفين النشطين');
  };

  const approve = () => {
    if (!selectedRun) return;
    if (!confirm('اعتماد الكشف سيرحّل قيد مصروف الرواتب والاستقطاعات. متابعة؟')) return;
    return run(() => apiRequest(`/api/db/finance/payroll-runs/${selectedRun}/approve`, { method: 'POST', body: {} }), 'تم اعتماد الكشف وترحيل قيد الرواتب');
  };

  const pay = () => {
    if (!selectedRun) return;
    return run(() => apiRequest(`/api/db/finance/payroll-runs/${selectedRun}/pay`, { method: 'POST', body: { method } }), 'تم صرف صافي الرواتب');
  };

  const remove = () => {
    if (!selectedRun) return;
    if (!confirm('حذف كشف الرواتب المسودة؟')) return;
    return run(async () => {
      await apiRequest(`/api/db/finance/payroll-runs/${selectedRun}`, { method: 'DELETE' });
      setSelectedRun('');
    }, 'تم حذف كشف الرواتب');
  };

  const statusLabel = (status: string) => status === 'paid' ? 'مصروف' : status === 'approved' ? 'معتمد' : 'مسودة';
  const current = detail?.item;

  return <div>
    {error && <p className="status s4" role="alert">{error}</p>}

    <div className="section-head inventory-table-head">
      <div><h3>الرواتب والأجور</h3><p>بيانات الموظفين، كشوف رواتب شهرية، اعتماد يرحّل قيد المصروف والاستقطاعات، ثم صرف الصافي من البنك أو الصندوق.</p></div>
      <div className="workspace-tools"><button className="ghost" disabled={busy} onClick={() => setReloadKey(key => key + 1)}><RefreshCw size={14}/> تحديث</button></div>
    </div>

    <h4>الموظفون</h4>
    <div className="inventory-form purchase-form">
      <label>الرمز<input value={employeeForm.code} placeholder="EMP-001" onChange={e => setEmployeeForm({ ...employeeForm, code: e.target.value })}/></label>
      <label>الاسم الكامل<input value={employeeForm.fullName} placeholder="اسم الموظف" onChange={e => setEmployeeForm({ ...employeeForm, fullName: e.target.value })}/></label>
      <label>المسمى الوظيفي<input value={employeeForm.jobTitle} placeholder="محاسب" onChange={e => setEmployeeForm({ ...employeeForm, jobTitle: e.target.value })}/></label>
      <label>القسم<input value={employeeForm.department} placeholder="المالية" onChange={e => setEmployeeForm({ ...employeeForm, department: e.target.value })}/></label>
      <label>تاريخ التعيين<input type="date" value={employeeForm.hireDate} onChange={e => setEmployeeForm({ ...employeeForm, hireDate: e.target.value })}/></label>
      <label>الراتب الأساسي<input type="number" min="0" value={employeeForm.baseSalary} onChange={e => setEmployeeForm({ ...employeeForm, baseSalary: e.target.value })}/></label>
      <label>البدلات<input type="number" min="0" value={employeeForm.allowances} onChange={e => setEmployeeForm({ ...employeeForm, allowances: e.target.value })}/></label>
      <label>حساب البنك<select value={employeeForm.bankAccountId} onChange={e => setEmployeeForm({ ...employeeForm, bankAccountId: e.target.value })}>
        <option value="">بدون</option>
        {banks.map(bank => <option key={bank.id} value={bank.id}>{bank.name}</option>)}
      </select></label>
      <button className="primary" disabled={busy} onClick={() => void createEmployee()}><Plus size={14}/> إضافة موظف</button>
    </div>

    <div className="table-wrap"><table>
      <thead><tr><th>الرمز</th><th>الاسم</th><th>الوظيفة</th><th>القسم</th><th>الأساسي</th><th>البدلات</th><th>الحالة</th></tr></thead>
      <tbody>
        {employees.length === 0 ? <tr><td colSpan={7}>لا يوجد موظفون بعد.</td></tr>
          : employees.map(employee => <tr key={employee.id}>
            <td>{employee.code}</td><td>{employee.full_name}</td><td>{employee.job_title || '—'}</td>
            <td>{employee.department || '—'}</td>
            <td className="cat-num">{money(employee.base_salary)}</td>
            <td className="cat-num">{money(employee.allowances)}</td>
            <td>{employee.status === 'active' ? 'نشط' : 'غير نشط'}</td>
          </tr>)}
      </tbody>
    </table></div>

    <h4>كشوف الرواتب</h4>
    <div className="inventory-form purchase-form">
      <label>السنة المالية<select value={runForm.fiscalYearId} onChange={e => setRunForm({ ...runForm, fiscalYearId: e.target.value })}>
        <option value="">اختر سنة</option>
        {years.map(year => <option key={year.id} value={year.id}>{year.name}</option>)}
      </select></label>
      <label>الشهر<select value={runForm.periodMonth} onChange={e => setRunForm({ ...runForm, periodMonth: e.target.value })}>
        {Array.from({ length: 12 }, (_, index) => index + 1).map(month => <option key={month} value={month}>{month}</option>)}
      </select></label>
      <button className="primary" disabled={busy || !runForm.fiscalYearId} onClick={() => void createRun()}><Plus size={14}/> إنشاء كشف</button>
    </div>

    <div className="table-wrap"><table>
      <thead><tr><th>السنة</th><th>الشهر</th><th>الموظفون</th><th>الإجمالي</th><th>الاستقطاعات</th><th>الصافي</th><th>الحالة</th><th></th></tr></thead>
      <tbody>
        {runs.length === 0 ? <tr><td colSpan={8}>لا توجد كشوف رواتب بعد.</td></tr>
          : runs.map(item => <tr key={item.id}>
            <td>{item.fiscal_year_name}</td><td>{item.period_month}</td><td>{item.line_count}</td>
            <td className="cat-num">{money(item.gross_total)}</td>
            <td className="cat-num">{money(item.deductions_total)}</td>
            <td className="cat-num"><b>{money(item.net_total)}</b></td>
            <td>{statusLabel(item.status)}</td>
            <td><button className="ghost" onClick={() => setSelectedRun(item.id)}>تفاصيل</button></td>
          </tr>)}
      </tbody>
    </table></div>

    {current && <div style={{ marginTop: 10 }}>
      <div className="workspace-grid">
        <div className="workspace-card"><span className="badge">الفترة</span><strong>{current.period_month}/{current.fiscal_year_name}</strong></div>
        <div className="workspace-card"><span className="badge">الحالة</span><strong>{statusLabel(current.status)}</strong></div>
        <div className="workspace-card"><span className="badge">الإجمالي</span><strong>{money(current.gross_total)}</strong></div>
        <div className="workspace-card"><span className="badge">الاستقطاعات</span><strong>{money(current.deductions_total)}</strong></div>
        <div className="workspace-card"><span className="badge">الصافي</span><strong>{money(current.net_total)}</strong></div>
        <div className="workspace-card"><span className="badge">قيد الاعتماد</span><strong>{current.journal_entry_id ? 'مرحّل' : '—'}</strong></div>
      </div>

      <div className="table-wrap"><table>
        <thead><tr><th>الموظف</th><th>الأساسي</th><th>البدلات</th><th>إضافي</th><th>تأمينات</th><th>ضريبة</th><th>استقطاعات أخرى</th><th>الإجمالي</th><th>الصافي</th></tr></thead>
        <tbody>
          {(detail.lines || []).map((line: Row) => <tr key={line.id}>
            <td>{line.employee_code} — {line.full_name}</td>
            <td className="cat-num">{money(line.base_salary)}</td>
            <td className="cat-num">{money(line.allowances)}</td>
            <td className="cat-num">{money(line.overtime)}</td>
            <td className="cat-num">{money(line.social_insurance)}</td>
            <td className="cat-num">{money(line.income_tax)}</td>
            <td className="cat-num">{money(line.other_deductions)}</td>
            <td className="cat-num">{money(line.gross)}</td>
            <td className="cat-num"><b>{money(line.net_pay)}</b></td>
          </tr>)}
        </tbody>
      </table></div>

      <div className="inventory-form purchase-form" style={{ marginTop: 8 }}>
        {current.status === 'draft' && <>
          <button className="primary" disabled={busy} onClick={() => void approve()}><CheckCircle2 size={14}/> اعتماد وترحيل</button>
          <button className="ghost" disabled={busy} onClick={() => void remove()}><Trash2 size={14}/> حذف المسودة</button>
        </>}
        {current.status === 'approved' && <>
          <label>طريقة الصرف<select value={method} onChange={e => setMethod(e.target.value as 'bank' | 'cash')}>
            <option value="bank">بنك</option><option value="cash">صندوق</option>
          </select></label>
          <button className="primary" disabled={busy} onClick={() => void pay()}><Wallet size={14}/> صرف الصافي</button>
        </>}
        {current.status === 'paid' && <span className="badge"><CheckCircle2 size={14}/> تم صرف الرواتب في {day(current.paid_at)}</span>}
      </div>
    </div>}
  </div>;
}

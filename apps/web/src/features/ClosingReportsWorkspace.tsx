import React, { useEffect, useState } from 'react';
import { BarChart3, FileSpreadsheet, RefreshCw, Scale } from 'lucide-react';
import { apiRequest } from '../api/client.mjs';

type Notify = (message: string) => void;
type Row = Record<string, any>;

const money = (value: any) => Number(value || 0).toLocaleString('ar', { maximumFractionDigits: 2 });
const day = (value: any) => (value ? String(value).slice(0, 10) : '—');

const REPORTS = [
  ['trial', 'ميزان المراجعة', Scale],
  ['income', 'قائمة الدخل', BarChart3],
  ['balance', 'الميزانية العمومية', FileSpreadsheet],
  ['summary', 'ملخص الإقفال', FileSpreadsheet],
] as const;

const LABELS: Record<string, string> = {
  FISCAL_YEAR_NOT_FOUND: 'السنة المالية غير موجودة.',
  INVALID_FISCAL_YEAR_ID: 'معرّف السنة المالية غير صالح.',
  INVALID_DATE_RANGE: 'نطاق التاريخ غير صالح.',
  TRIAL_BALANCE_FAILED: 'تعذر إنشاء ميزان المراجعة.',
  INCOME_STATEMENT_FAILED: 'تعذر إنشاء قائمة الدخل.',
  BALANCE_SHEET_FAILED: 'تعذر إنشاء الميزانية العمومية.',
  CLOSING_SUMMARY_FAILED: 'تعذر إنشاء ملخص الإقفال.',
};
const errorText = (error: any, fallback: string) => {
  const code = error?.code || error?.message || '';
  return LABELS[code] || code || fallback;
};

export function ClosingReportsWorkspace({ notify }: { notify: Notify }) {
  const [years, setYears] = useState<Row[]>([]);
  const [selected, setSelected] = useState('');
  const [report, setReport] = useState<string>('trial');
  const [data, setData] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let alive = true;
    apiRequest('/api/db/finance/fiscal-years').then(result => {
      if (!alive) return;
      const items = result.items || [];
      setYears(items);
      setSelected(previous => previous || items[0]?.id || '');
    }).catch((e: any) => { if (alive) setError(errorText(e, 'تعذر تحميل السنوات المالية.')); });
    return () => { alive = false; };
  }, [reloadKey]);

  useEffect(() => {
    if (!selected) { setData(null); return; }
    let alive = true;
    setBusy(true); setError('');
    const paths: Record<string, string> = {
      trial: `/api/db/finance/reports/trial-balance?fiscalYearId=${encodeURIComponent(selected)}`,
      income: `/api/db/finance/reports/income-statement?fiscalYearId=${encodeURIComponent(selected)}`,
      balance: `/api/db/finance/reports/balance-sheet?fiscalYearId=${encodeURIComponent(selected)}`,
      summary: `/api/db/finance/reports/closing-summary?fiscalYearId=${encodeURIComponent(selected)}`,
    };
    apiRequest(paths[report]).then(result => {
      if (alive) setData(result);
    }).catch((e: any) => {
      if (alive) { setData(null); setError(errorText(e, 'تعذر تحميل التقرير.')); }
    }).finally(() => { if (alive) setBusy(false); });
    return () => { alive = false; };
  }, [selected, report, reloadKey]);

  return <div>
    {error && <p className="status s4" role="alert">{error}</p>}

    <div className="section-head inventory-table-head">
      <div><h3>تقارير الإقفال المالي</h3><p>ميزان مراجعة بأرصدة افتتاحية وحركة وإقفال، قائمة دخل تشغيلية، ميزانية عمومية كما في نهاية السنة، وملخص إقفال يجمع الفترات والقيود والأرباح المحتجزة.</p></div>
      <div className="workspace-tools">
        <select value={selected} onChange={e => setSelected(e.target.value)}>
          <option value="">اختر سنة مالية</option>
          {years.map(year => <option key={year.id} value={year.id}>{year.name} — {year.status === 'closed' ? 'مقفلة' : 'مفتوحة'}</option>)}
        </select>
        <button className="ghost" disabled={busy || !selected} onClick={() => setReloadKey(key => key + 1)}><RefreshCw size={14}/> تحديث</button>
      </div>
    </div>

    <div className="workspace-tools" style={{ flexWrap: 'wrap', gap: 6 }}>
      {REPORTS.map(([key, label, Icon]) => <button key={key} className={report === key ? 'primary' : 'ghost'} onClick={() => { setReport(key); setError(''); }}><Icon size={14}/> {label}</button>)}
    </div>

    {!selected ? <p className="muted">اختر سنة مالية لعرض التقارير.</p>
      : busy && !data ? <p className="muted">جارٍ إنشاء التقرير…</p>
      : !data ? null
      : report === 'trial' ? <div>
        <div className="workspace-grid">
          <div className="workspace-card"><span className="badge">من</span><strong>{day(data.from)}</strong></div>
          <div className="workspace-card"><span className="badge">إلى</span><strong>{day(data.to)}</strong></div>
          <div className="workspace-card"><span className="badge">إجمالي المدين</span><strong>{money(data.totals?.debit)}</strong></div>
          <div className="workspace-card"><span className="badge">إجمالي الدائن</span><strong>{money(data.totals?.credit)}</strong></div>
          <div className="workspace-card"><span className="badge">التوازن</span><strong>{data.balanced ? 'متوازن' : 'غير متوازن'}</strong></div>
        </div>
        <div className="table-wrap"><table>
          <thead><tr><th>الحساب</th><th>النوع</th><th>رصيد افتتاحي</th><th>مدين</th><th>دائن</th><th>رصيد مدين</th><th>رصيد دائن</th></tr></thead>
          <tbody>
            {(data.items || []).length === 0 ? <tr><td colSpan={7}>لا توجد حركة في هذه السنة.</td></tr>
              : data.items.map((row: Row) => <tr key={row.account_code}>
                <td>{row.account_code} — {row.account_name}</td>
                <td>{row.account_type === 'asset' ? 'أصل' : row.account_type === 'liability' ? 'التزام' : row.account_type === 'equity' ? 'حقوق ملكية' : row.account_type === 'revenue' ? 'إيراد' : 'مصروف'}</td>
                <td className="cat-num">{money(row.opening)}</td>
                <td className="cat-num">{money(row.debit)}</td>
                <td className="cat-num">{money(row.credit)}</td>
                <td className="cat-num">{money(row.closing_debit)}</td>
                <td className="cat-num">{money(row.closing_credit)}</td>
              </tr>)}
          </tbody>
        </table></div>
      </div>
      : report === 'income' ? <div>
        <div className="workspace-grid">
          <div className="workspace-card"><span className="badge">الإيرادات</span><strong>{money(data.revenue)}</strong></div>
          <div className="workspace-card"><span className="badge">المصروفات</span><strong>{money(data.expenses)}</strong></div>
          <div className="workspace-card"><span className="badge">صافي الربح</span><strong>{money(data.net_profit)}</strong></div>
        </div>
        <div className="table-wrap"><table>
          <thead><tr><th>الحساب</th><th>النوع</th><th>المبلغ</th></tr></thead>
          <tbody>
            {(data.items || []).length === 0 ? <tr><td colSpan={3}>لا توجد إيرادات أو مصروفات في هذه السنة.</td></tr>
              : data.items.map((row: Row) => <tr key={row.account_code}>
                <td>{row.account_code} — {row.account_name}</td>
                <td>{row.account_type === 'revenue' ? 'إيراد' : 'مصروف'}</td>
                <td className="cat-num"><b>{money(row.amount)}</b></td>
              </tr>)}
          </tbody>
        </table></div>
      </div>
      : report === 'balance' ? <div>
        <div className="workspace-grid">
          <div className="workspace-card"><span className="badge">كما في</span><strong>{day(data.as_of)}</strong></div>
          <div className="workspace-card"><span className="badge">الأصول</span><strong>{money(data.assets)}</strong></div>
          <div className="workspace-card"><span className="badge">الالتزامات</span><strong>{money(data.liabilities)}</strong></div>
          <div className="workspace-card"><span className="badge">حقوق الملكية</span><strong>{money(data.equity)}</strong></div>
          <div className="workspace-card"><span className="badge">ربح الفترة</span><strong>{money(data.current_period_profit)}</strong></div>
          <div className="workspace-card"><span className="badge">التوازن</span><strong>{data.balanced ? 'متوازن' : 'غير متوازن'}</strong></div>
        </div>
        <div className="table-wrap"><table>
          <thead><tr><th>الحساب</th><th>النوع</th><th>الرصيد</th></tr></thead>
          <tbody>
            {(data.items || []).length === 0 ? <tr><td colSpan={3}>لا توجد أرصدة في هذه السنة.</td></tr>
              : data.items.map((row: Row) => <tr key={row.account_code}>
                <td>{row.account_code} — {row.account_name}</td>
                <td>{row.account_type === 'asset' ? 'أصل' : row.account_type === 'liability' ? 'التزام' : row.account_type === 'equity' ? 'حقوق ملكية' : row.account_type === 'revenue' ? 'إيراد' : 'مصروف'}</td>
                <td className="cat-num"><b>{money(row.balance)}</b></td>
              </tr>)}
          </tbody>
        </table></div>
      </div>
      : <div>
        <div className="workspace-grid">
          <div className="workspace-card"><span className="badge">الفترة</span><strong>{day(data.year?.starts_on)} → {day(data.year?.ends_on)}</strong></div>
          <div className="workspace-card"><span className="badge">الحالة</span><strong>{data.year?.status === 'closed' ? 'مقفلة' : 'مفتوحة'}</strong></div>
          <div className="workspace-card"><span className="badge">الفترات</span><strong>{data.periods?.closed}/{data.periods?.total} مقفلة</strong></div>
          <div className="workspace-card"><span className="badge">قيود مسودة</span><strong>{data.draft_entries}</strong></div>
          <div className="workspace-card"><span className="badge">الإيرادات</span><strong>{money(data.statement?.revenue)}</strong></div>
          <div className="workspace-card"><span className="badge">المصروفات</span><strong>{money(data.statement?.expenses)}</strong></div>
          <div className="workspace-card"><span className="badge">صافي الربح</span><strong>{money(data.statement?.net_profit)}</strong></div>
          <div className="workspace-card"><span className="badge">الأرباح المحتجزة</span><strong>{money(data.retained_earnings)}</strong></div>
          <div className="workspace-card"><span className="badge">توازن ميزان المراجعة</span><strong>{data.trial_balance_balanced ? 'متوازن' : 'غير متوازن'}</strong></div>
        </div>

        <div className="table-wrap"><table>
          <thead><tr><th>البند</th><th>القيمة</th></tr></thead>
          <tbody>
            <tr><td>الأصول</td><td className="cat-num">{money(data.balance?.assets)}</td></tr>
            <tr><td>الالتزامات</td><td className="cat-num">{money(data.balance?.liabilities)}</td></tr>
            <tr><td>حقوق الملكية</td><td className="cat-num">{money(data.balance?.equity)}</td></tr>
            <tr><td>توازن الميزانية</td><td>{data.balance?.balanced ? 'متوازن' : 'غير متوازن'}</td></tr>
            <tr><td>قيد الإقفال</td><td>{data.closing?.journal_entry_id ? 'مرحّل' : 'لا يوجد'}</td></tr>
            <tr><td>أُقفلت بواسطة</td><td>{data.closing?.closed_by_name || '—'}</td></tr>
            <tr><td>تاريخ الإقفال</td><td>{day(data.closing?.closed_at)}</td></tr>
          </tbody>
        </table></div>
      </div>}
  </div>;
}

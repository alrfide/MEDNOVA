import React, { useEffect, useState } from 'react';
import { Download, FileSpreadsheet, Printer, RefreshCw, Users } from 'lucide-react';
import { apiDownload, apiRequest } from '../api/client.mjs';

type Notify = (message: string) => void;
type Row = Record<string, any>;

const money = (value: any) => Number(value || 0).toLocaleString('ar', { maximumFractionDigits: 2 });
const day = (value: any) => (value ? String(value).slice(0, 10) : '—');
const today = () => new Date().toISOString().slice(0, 10);
const yearStart = () => `${new Date().getFullYear()}-01-01`;

const LABELS: Record<string, string> = {
  INVALID_PARTY_TYPE: 'نوع الطرف غير صالح.',
  INVALID_PARTY_ID: 'معرّف الطرف غير صالح.',
  PARTY_NOT_FOUND: 'الطرف غير موجود.',
  INVALID_DATE_RANGE: 'نطاق التاريخ غير صالح.',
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

const REPORTS = [
  { key: 'trial-balance', label: 'ميزان المراجعة', path: '/api/db/finance/reports/trial-balance' },
  { key: 'income-statement', label: 'قائمة الدخل', path: '/api/db/finance/reports/income-statement' },
  { key: 'balance-sheet', label: 'الميزانية العمومية', path: '/api/db/finance/reports/balance-sheet' },
  { key: 'equity-statement', label: 'قائمة حقوق الملكية', path: '/api/db/finance/reports/equity-statement' },
];

export function PartyStatementsWorkspace({ notify }: { notify: Notify }) {
  const [partyType, setPartyType] = useState<'customer' | 'supplier'>('customer');
  const [search, setSearch] = useState('');
  const [parties, setParties] = useState<Row[]>([]);
  const [selected, setSelected] = useState<Row | null>(null);
  const [from, setFrom] = useState(yearStart());
  const [to, setTo] = useState(today());
  const [statement, setStatement] = useState<any>(null);
  const [equity, setEquity] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let alive = true;
    apiRequest(`/api/db/finance/parties?type=${partyType}&search=${encodeURIComponent(search)}`)
      .then(data => { if (alive) setParties(data.items || []); })
      .catch((e: any) => { if (alive) setError(errorText(e, 'تعذر تحميل الأطراف.')); });
    return () => { alive = false; };
  }, [partyType, search, reloadKey]);

  const run = async (action: () => Promise<any>, success: string) => {
    setBusy(true); setError('');
    try { const result = await action(); notify(success); return result; }
    catch (e: any) { setError(errorText(e, 'تعذر تنفيذ العملية.')); return null; }
    finally { setBusy(false); }
  };

  const loadStatement = (party: Row) => run(async () => {
    const data = await apiRequest(`/api/db/finance/parties/${party.id}/statement?type=${partyType}&from=${from}&to=${to}`);
    setSelected(party);
    setStatement(data);
    return data;
  }, 'تم تحديث كشف الحساب');

  const refreshSelected = () => {
    if (selected) return loadStatement(selected);
  };

  const downloadStatement = () => {
    if (!selected) return;
    return run(async () => {
      const blob = await apiDownload(`/api/db/finance/parties/${selected.id}/statement?type=${partyType}&from=${from}&to=${to}&format=csv`);
      saveBlob(blob, `statement-${to}.csv`);
      return true;
    }, 'تم تنزيل كشف الحساب');
  };

  const downloadReport = (report: Row) => run(async () => {
    const blob = await apiDownload(`${report.path}?from=${from}&to=${to}&format=csv`);
    saveBlob(blob, `${report.key}-${from}-${to}.csv`);
    return true;
  }, `تم تنزيل ${report.label}`);

  const loadEquity = () => run(async () => {
    const data = await apiRequest(`/api/db/finance/reports/equity-statement?from=${from}&to=${to}`);
    setEquity(data);
    return data;
  }, 'تم تحديث قائمة حقوق الملكية');

  return <div>
    <div className="section-head"><div>
      <h3>كشوفات الأطراف والتصدير</h3>
      <p>كشف حساب تفصيلي لكل عميل أو مورد مع رصيد افتتاحي وحركة ورصيد ختامي، وقائمة حقوق الملكية، وتصدير كل التقارير إلى CSV جاهز لإكسل.</p>
    </div>
    <div className="workspace-tools"><button className="ghost" disabled={busy} onClick={() => setReloadKey(key => key + 1)}><RefreshCw size={14}/> تحديث</button></div></div>

    {error && <p className="status s4" role="alert">{error}</p>}

    <h4>الأطراف</h4>
    <div className="workspace-tools" style={{ marginBottom: 8 }}>
      <label>النوع<select value={partyType} onChange={e => { setPartyType(e.target.value as 'customer' | 'supplier'); setSelected(null); setStatement(null); }}>
        <option value="customer">عملاء</option><option value="supplier">موردون</option>
      </select></label>
      <label>بحث<input value={search} placeholder="اسم أو هاتف" onChange={e => setSearch(e.target.value)}/></label>
    </div>
    <div className="table-wrap"><table>
      <thead><tr><th>الطرف</th><th>الهاتف</th><th>فواتير</th><th>إجمالي</th><th>مسدد</th><th>الرصيد</th><th></th></tr></thead>
      <tbody>
        {parties.length === 0 ? <tr><td colSpan={7}>لا توجد أطراف لديهم فواتير من هذا النوع.</td></tr>
          : parties.map(party => <tr key={party.id} className={selected?.id === party.id ? 'selected' : ''}>
            <td>{party.name}</td><td>{party.phone || '—'}</td><td>{party.invoice_count}</td>
            <td className="cat-num">{money(party.invoiced)}</td><td className="cat-num">{money(party.paid)}</td>
            <td className="cat-num">{money(party.balance)}</td>
            <td><button className="ghost" disabled={busy} onClick={() => void loadStatement(party)}><Users size={14}/> كشف</button></td>
          </tr>)}
      </tbody>
    </table></div>

    <div className="workspace-tools" style={{ margin: '14px 0 8px' }}>
      <label>من تاريخ<input type="date" value={from} onChange={e => setFrom(e.target.value)}/></label>
      <label>إلى تاريخ<input type="date" value={to} onChange={e => setTo(e.target.value)}/></label>
      {selected && <button className="ghost" disabled={busy} onClick={() => void refreshSelected()}><RefreshCw size={14}/> تحديث الكشف</button>}
      {statement && <button className="ghost" disabled={busy} onClick={() => window.print()}><Printer size={14}/> طباعة</button>}
      {statement && <button className="ghost" disabled={busy} onClick={() => void downloadStatement()}><Download size={14}/> CSV</button>}
    </div>

    {statement && <div className="print-area">
      <h4>كشف حساب: {statement.party.name}</h4>
      <div className="workspace-grid">
        <div className="workspace-card"><span className="badge">النوع</span><strong>{statement.party_type === 'customer' ? 'عميل' : 'مورد'}</strong></div>
        <div className="workspace-card"><span className="badge">من</span><strong>{day(statement.from)}</strong></div>
        <div className="workspace-card"><span className="badge">إلى</span><strong>{day(statement.to)}</strong></div>
        <div className="workspace-card"><span className="badge">رصيد افتتاحي</span><strong>{money(statement.opening)}</strong></div>
        <div className="workspace-card"><span className="badge">الرصيد الختامي</span><strong>{money(statement.closing)}</strong></div>
      </div>
      <div className="table-wrap"><table>
        <thead><tr><th>التاريخ</th><th>المستند</th><th>البيان</th><th>مدين</th><th>دائن</th><th>الرصيد</th></tr></thead>
        <tbody>
          {statement.lines.length === 0 ? <tr><td colSpan={6}>لا توجد حركة في هذه الفترة.</td></tr>
            : statement.lines.map((line: Row, index: number) => <tr key={index}>
              <td>{day(line.date)}</td><td>{line.doc_no || '—'}</td><td>{line.description}</td>
              <td className="cat-num">{money(line.debit)}</td><td className="cat-num">{money(line.credit)}</td>
              <td className="cat-num">{money(line.balance)}</td>
            </tr>)}
        </tbody>
      </table></div>
      <p className="muted">إجمالي المدين {money(statement.totals.debit)} — إجمالي الدائن {money(statement.totals.credit)} — الرصيد الختامي {money(statement.closing)}</p>
    </div>}

    <h4>تصدير التقارير المالية</h4>
    <div className="workspace-tools" style={{ marginBottom: 8 }}>
      {REPORTS.map(report => <button key={report.key} className="ghost" disabled={busy} onClick={() => void downloadReport(report)}>
        <FileSpreadsheet size={14}/> {report.label}
      </button>)}
      <button className="ghost" disabled={busy} onClick={() => void loadEquity()}><RefreshCw size={14}/> عرض حقوق الملكية</button>
    </div>

    {equity && <div className="print-area">
      <h4>قائمة حقوق الملكية {day(equity.from)} — {day(equity.to)}</h4>
      <div className="table-wrap"><table>
        <thead><tr><th>الحساب</th><th>افتتاحي</th><th>مدين</th><th>دائن</th><th>الرصيد</th></tr></thead>
        <tbody>
          {equity.items.length === 0 ? <tr><td colSpan={5}>لا توجد حركة على حسابات حقوق الملكية.</td></tr>
            : equity.items.map((row: Row) => <tr key={row.account_code}>
              <td>{row.account_code} — {row.account_name}</td>
              <td className="cat-num">{money(row.opening)}</td><td className="cat-num">{money(row.debit)}</td>
              <td className="cat-num">{money(row.credit)}</td>
              <td className="cat-num">{money(row.closing_credit - row.closing_debit)}</td>
            </tr>)}
        </tbody>
      </table></div>
      <div className="workspace-grid">
        <div className="workspace-card"><span className="badge">حسابات حقوق الملكية</span><strong>{money(equity.equity_accounts)}</strong></div>
        <div className="workspace-card"><span className="badge">أرباح الفترة</span><strong>{money(equity.current_period_profit)}</strong></div>
        <div className="workspace-card"><span className="badge">إجمالي حقوق الملكية</span><strong>{money(equity.total_equity)}</strong></div>
      </div>
    </div>}
  </div>;
}

import React, { useEffect, useState } from 'react';
import { CheckCircle2, Lock, RefreshCw, Unlock } from 'lucide-react';
import { apiRequest } from '../api/client.mjs';

type Notify = (message: string) => void;
type Row = Record<string, any>;

const money = (value: any) => Number(value || 0).toLocaleString('ar', { maximumFractionDigits: 2 });
const day = (value: any) => (value ? String(value).slice(0, 10) : '—');

const LABELS: Record<string, string> = {
  FISCAL_YEAR_NOT_FOUND: 'السنة المالية غير موجودة.',
  FISCAL_YEAR_ALREADY_CLOSED: 'السنة المالية مقفلة مسبقاً.',
  FISCAL_YEAR_NOT_CLOSED: 'السنة المالية غير مقفلة.',
  YEAR_HAS_DRAFT_ENTRIES: 'توجد قيود مسودة داخل السنة — رحّلها أو احذفها قبل الإقفال.',
  LATER_FISCAL_YEAR_CLOSED: 'لا يمكن إعادة فتح سنة قبل إعادة فتح السنوات اللاحقة المقفلة.',
  REOPEN_REASON_REQUIRED: 'أدخل سبباً واضحاً لإعادة الفتح (3 أحرف على الأقل).',
  INVALID_FISCAL_YEAR_ID: 'معرّف السنة المالية غير صالح.',
  FORBIDDEN: 'إعادة فتح السنة متاحة لمدير النظام فقط.',
  ACCOUNTING_PERIOD_CLOSED: 'إحدى الفترات مقفلة — أعد فتحها أولاً.',
};
const errorText = (error: any, fallback: string) => {
  const code = error?.code || error?.message || '';
  return LABELS[code] || code || fallback;
};

export function FiscalClosingWorkspace({ notify }: { notify: Notify }) {
  const [years, setYears] = useState<Row[]>([]);
  const [selected, setSelected] = useState('');
  const [data, setData] = useState<any>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let alive = true;
    apiRequest('/api/db/finance/fiscal-years').then(list => {
      if (!alive) return;
      const items = list.items || [];
      setYears(items);
      setSelected(previous => previous || items[0]?.id || '');
    }).catch((e: any) => { if (alive) setError(errorText(e, 'تعذر تحميل السنوات المالية.')); });
    return () => { alive = false; };
  }, [reloadKey]);

  useEffect(() => {
    if (!selected) { setData(null); return; }
    let alive = true;
    setBusy(true); setError('');
    apiRequest(`/api/db/finance/fiscal-years/${selected}/closing`).then(result => {
      if (alive) setData(result);
    }).catch((e: any) => {
      if (alive) setError(errorText(e, 'تعذر حساب أرصدة الإقفال.'));
    }).finally(() => { if (alive) setBusy(false); });
    return () => { alive = false; };
  }, [selected, reloadKey]);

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

  const closeYear = () => {
    if (!data) return;
    const message = `إقفال السنة ${data.year.name} سيرحّل قيد إقفال للإيرادات والمصروفات إلى الأرباح المحتجزة ويقفل كل فتراتها. متابعة؟`;
    if (!confirm(message)) return;
    return run(() => apiRequest(`/api/db/finance/fiscal-years/${data.year.id}/close-year`, { method: 'POST', body: {} }), 'تم إقفال السنة المالية وترحيل قيد الإقفال');
  };

  const reopenYear = () => {
    if (!data) return;
    if (reason.trim().length < 3) { setError(LABELS.REOPEN_REASON_REQUIRED); return; }
    if (!confirm('إعادة الفتح ستعكس قيد الإقفال وتعيد فتح كل فترات السنة. متابعة؟')) return;
    return run(() => apiRequest(`/api/db/finance/fiscal-years/${data.year.id}/reopen-year`, {
      method: 'POST', body: { reason: reason.trim() },
    }), 'تمت إعادة فتح السنة المالية وعكس قيد الإقفال');
  };

  const isClosed = data?.year?.status === 'closed';
  const hasDrafts = Number(data?.draft_entries || 0) > 0;

  return <div>
    {error && <p className="status s4" role="alert">{error}</p>}

    <div className="section-head inventory-table-head">
      <div><h3>الإقفال السنوي</h3><p>يرحّل أرصدة الإيرادات والمصروفات إلى حساب الأرباح المحتجزة 3100 ثم يقفل السنة وفتراتها. إعادة الفتح تعكس القيد وتعيد الفترات.</p></div>
      <div className="workspace-tools">
        <select value={selected} onChange={e => setSelected(e.target.value)}>
          <option value="">اختر سنة مالية</option>
          {years.map(year => <option key={year.id} value={year.id}>{year.name} — {year.status === 'closed' ? 'مقفلة' : 'مفتوحة'}</option>)}
        </select>
        <button className="ghost" disabled={busy || !selected} onClick={() => setReloadKey(key => key + 1)}><RefreshCw size={14}/> تحديث</button>
      </div>
    </div>

    {!data ? <p className="muted">{busy ? 'جارٍ الحساب…' : 'اختر سنة مالية لعرض أرصدة الإقفال.'}</p> : <div>
      <div className="workspace-grid">
        <div className="workspace-card"><span className="badge">الفترة</span><strong>{day(data.year.starts_on)} → {day(data.year.ends_on)}</strong></div>
        <div className="workspace-card"><span className="badge">الحالة</span><strong>{isClosed ? 'مقفلة' : 'مفتوحة'}</strong></div>
        <div className="workspace-card"><span className="badge">الإيرادات</span><strong>{money(data.totals.revenue)}</strong></div>
        <div className="workspace-card"><span className="badge">المصروفات</span><strong>{money(data.totals.expense)}</strong></div>
        <div className="workspace-card"><span className="badge">صافي الربح</span><strong>{money(data.totals.net_profit)}</strong></div>
        <div className="workspace-card"><span className="badge">قيود مسودة</span><strong>{data.draft_entries}</strong></div>
      </div>

      {hasDrafts && <p className="status s4">لا يمكن الإقفال قبل ترحيل أو حذف القيود المسودة داخل السنة.</p>}

      <div className="table-wrap"><table>
        <thead><tr><th>الحساب</th><th>النوع</th><th>الرصيد قبل الإقفال</th></tr></thead>
        <tbody>
          {data.items.length === 0 ? <tr><td colSpan={3}>لا توجد أرصدة إيرادات أو مصروفات في هذه السنة.</td></tr>
            : data.items.map((row: Row) => <tr key={row.account_code}>
              <td>{row.account_code} — {row.account_name}</td>
              <td>{row.account_type === 'revenue' ? 'إيراد' : 'مصروف'}</td>
              <td className="cat-num"><b>{money(row.balance)}</b></td>
            </tr>)}
        </tbody>
      </table></div>

      {data.closing && <div className="workspace-grid" style={{ marginTop: 8 }}>
        <div className="workspace-card"><span className="badge">قيد الإقفال</span><strong>{data.closing.journal_entry_id ? 'مرحّل' : 'بدون حركة'}</strong></div>
        <div className="workspace-card"><span className="badge">أُقفلت بواسطة</span><strong>{data.closing.closed_by_name || '—'}</strong></div>
        <div className="workspace-card"><span className="badge">تاريخ الإقفال</span><strong>{day(data.closing.closed_at)}</strong></div>
      </div>}

      <div className="inventory-form purchase-form" style={{ marginTop: 8 }}>
        {!isClosed && <button className="primary" disabled={busy || hasDrafts} onClick={() => void closeYear()}><Lock size={14}/> إقفال السنة</button>}
        {isClosed && <>
          <label>سبب إعادة الفتح<input value={reason} onChange={e => setReason(e.target.value)} placeholder="مثال: تصحيح قيد مرتجع" /></label>
          <button className="ghost" disabled={busy} onClick={() => void reopenYear()}><Unlock size={14}/> إعادة فتح السنة</button>
        </>}
        {isClosed && <span className="badge"><CheckCircle2 size={14}/> السنة مقفلة وكل فتراتها مقفلة</span>}
      </div>
    </div>}
  </div>;
}

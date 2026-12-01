import React, { useEffect, useState } from 'react';
import { CheckCircle2, Coins, RefreshCw, Save, Undo2 } from 'lucide-react';
import { apiRequest } from '../api/client.mjs';

type Notify = (message: string) => void;
type Row = Record<string, any>;

const money = (value: any) => Number(value || 0).toLocaleString('ar', { maximumFractionDigits: 2 });
const rateText = (value: any) => (value === null || value === undefined ? '—' : Number(value).toLocaleString('ar', { maximumFractionDigits: 6 }));
const day = (value: any) => (value ? String(value).slice(0, 10) : '—');
const today = () => new Date().toISOString().slice(0, 10);

const LABELS: Record<string, string> = {
  INVALID_CURRENCY: 'بيانات العملة غير مكتملة.',
  CURRENCY_UNKNOWN: 'العملة غير مسجلة في النظام.',
  INVALID_EXCHANGE_RATE: 'بيانات سعر الصرف غير صالحة.',
  FX_RATE_BASE_INVALID: 'لا يمكن تسعير العملة الأساسية مقابل نفسها.',
  INVALID_FX_DATE: 'تاريخ التقييم غير صالح.',
  INVALID_FX_PREVIEW: 'بيانات المعاينة غير صالحة.',
  INVALID_FX_REVALUATION: 'بيانات إعادة التقييم غير صالحة.',
  FX_NO_REVALUATION: 'لا توجد فروق تستحق الترحيل في هذا التاريخ.',
  FX_REVALUATION_EXISTS: 'توجد إعادة تقييم مرحّلة لهذا التاريخ — اعكسها أولاً.',
  FX_RATE_MISSING: 'سعر صرف أحد الأرصدة غير محدد قبل تاريخ التقييم.',
  REVALUATION_NOT_FOUND: 'إعادة التقييم غير موجودة.',
  FX_REVALUATION_NOT_POSTED: 'إعادة التقييم ليست مرحّلة.',
  REVERSAL_REASON_REQUIRED: 'سبب العكس مطلوب (3 أحرف على الأقل).',
  ACCOUNTING_PERIOD_CLOSED: 'الفترة المحاسبية مقفلة — اختر تاريخاً في فترة مفتوحة.',
  JOURNAL_ACCOUNT_UNKNOWN: 'أحد الحسابات غير موجود في دليل الحسابات.',
};
const errorText = (error: any, fallback: string) => {
  const code = error?.code || error?.message || '';
  return LABELS[code] || code || fallback;
};

export function CurrencyWorkspace({ notify }: { notify: Notify }) {
  const [currencies, setCurrencies] = useState<Row[]>([]);
  const [rates, setRates] = useState<Row[]>([]);
  const [revaluations, setRevaluations] = useState<Row[]>([]);
  const [asOf, setAsOf] = useState(today());
  const [positions, setPositions] = useState<Row[]>([]);
  const [totals, setTotals] = useState<any>(null);
  const [previewed, setPreviewed] = useState(false);
  const [rateForm, setRateForm] = useState({ currency: 'USD', rate: '', effectiveDate: today() });
  const [reloadKey, setReloadKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    Promise.all([
      apiRequest('/api/db/finance/currencies'),
      apiRequest('/api/db/finance/exchange-rates'),
      apiRequest('/api/db/finance/fx/revaluations'),
    ]).then(([currencyData, rateData, revaluationData]) => {
      if (!alive) return;
      setCurrencies(currencyData.items || []);
      setRates(rateData.items || []);
      setRevaluations(revaluationData.items || []);
    }).catch((e: any) => { if (alive) setError(errorText(e, 'تعذر تحميل بيانات العملات.')); });
    return () => { alive = false; };
  }, [reloadKey]);

  const run = async (action: () => Promise<any>, success: string) => {
    setBusy(true); setError('');
    try { const result = await action(); notify(success); setReloadKey(key => key + 1); return result; }
    catch (e: any) { setError(errorText(e, 'تعذر تنفيذ العملية.')); return null; }
    finally { setBusy(false); }
  };

  const saveRate = () => run(async () => {
    const created: any = await apiRequest('/api/db/finance/exchange-rates', {
      method: 'POST',
      body: { currency: rateForm.currency, rate: Number(rateForm.rate), effectiveDate: rateForm.effectiveDate },
    });
    setRateForm({ ...rateForm, rate: '' });
    return created;
  }, 'تم حفظ سعر الصرف');

  const preview = () => run(async () => {
    const result: any = await apiRequest('/api/db/finance/fx/revaluations/preview', {
      method: 'POST', body: { asOf },
    });
    setPositions(result.positions || []);
    setTotals(result.totals || null);
    setPreviewed(true);
    return result;
  }, 'تم احتساب فروق إعادة التقييم');

  const post = () => run(async () => {
    const result: any = await apiRequest('/api/db/finance/fx/revaluations', {
      method: 'POST', body: { asOf },
    });
    setPositions([]); setTotals(null); setPreviewed(false);
    return result;
  }, 'تم ترحيل قيد إعادة التقييم');

  const reverse = (row: Row) => {
    const reason = window.prompt('سبب عكس إعادة التقييم (إلزامي)');
    if (!reason || reason.trim().length < 3) return;
    return run(() => apiRequest(`/api/db/finance/fx/revaluations/${row.id}/reverse`, {
      method: 'POST', body: { reason: reason.trim() },
    }), 'تم عكس قيد إعادة التقييم');
  };

  const foreignCurrencies = currencies.filter(currency => !currency.is_base);
  const previewReady = previewed && positions.length > 0 && !positions.some(row => row.missing_rate);

  return <div>
    <div className="section-head"><div>
      <h3>العملات وإعادة التقييم</h3>
      <p>أسعار صرف مؤرخة لكل عملة، وأرصدة العملات الأجنبية مع إعادة تقييم نهاية الفترة وترحيل فروق العملة إلى الأرباح أو الخسائر.</p>
    </div>
    <div className="workspace-tools"><button className="ghost" disabled={busy} onClick={() => setReloadKey(key => key + 1)}><RefreshCw size={14}/> تحديث</button></div></div>

    {error && <p className="status s4" role="alert">{error}</p>}

    <div className="inventory-form purchase-form">
      <label>العملة<select value={rateForm.currency} onChange={e => setRateForm({ ...rateForm, currency: e.target.value })}>
        {foreignCurrencies.map(currency => <option key={currency.code} value={currency.code}>{currency.code} — {currency.name_ar}</option>)}
      </select></label>
      <label>السعر مقابل الريال<input type="number" min="0" step="0.0001" value={rateForm.rate} placeholder="530" onChange={e => setRateForm({ ...rateForm, rate: e.target.value })}/></label>
      <label>تاريخ السريان<input type="date" value={rateForm.effectiveDate} onChange={e => setRateForm({ ...rateForm, effectiveDate: e.target.value })}/></label>
      <label>&nbsp;<button className="primary" disabled={busy || !rateForm.currency || !(Number(rateForm.rate) > 0)} onClick={() => void saveRate()}><Save size={14}/> حفظ السعر</button></label>
    </div>

    <h4>العملات</h4>
    <div className="table-wrap"><table>
      <thead><tr><th>الرمز</th><th>الاسم</th><th>الرمز النقدي</th><th>الكسور</th><th>آخر سعر</th><th>تاريخ السعر</th></tr></thead>
      <tbody>
        {currencies.map(currency => <tr key={currency.code}>
          <td>{currency.code}</td><td>{currency.name_ar}</td><td>{currency.symbol || '—'}</td>
          <td>{currency.decimals}</td><td className="cat-num">{rateText(currency.latest_rate)}</td>
          <td>{currency.is_base ? 'العملة الأساسية' : day(currency.latest_rate_date)}</td>
        </tr>)}
      </tbody>
    </table></div>

    <h4>سجل أسعار الصرف</h4>
    <div className="table-wrap"><table>
      <thead><tr><th>العملة</th><th>السعر</th><th>العملة الأساسية</th><th>تاريخ السريان</th><th>المصدر</th></tr></thead>
      <tbody>
        {rates.length === 0 ? <tr><td colSpan={5}>لا توجد أسعار صرف مسجلة بعد.</td></tr>
          : rates.slice(0, 40).map(row => <tr key={row.id}>
            <td>{row.currency} — {row.currency_name}</td><td className="cat-num">{rateText(row.rate)}</td>
            <td>{row.base_currency}</td><td>{day(row.effective_date)}</td><td>{row.source}</td>
          </tr>)}
      </tbody>
    </table></div>

    <h4>إعادة تقييم الأرصدة الأجنبية</h4>
    <div className="workspace-tools" style={{ marginBottom: 8 }}>
      <label>حتى تاريخ<input type="date" value={asOf} onChange={e => { setAsOf(e.target.value); setPreviewed(false); }}/></label>
      <button className="ghost" disabled={busy} onClick={() => void preview()}><Coins size={14}/> احتساب الفروق</button>
      {previewReady && <button className="primary" disabled={busy} onClick={() => void post()}><CheckCircle2 size={14}/> ترحيل القيد</button>}
    </div>

    {previewed && <div className="table-wrap"><table>
      <thead><tr><th>الحساب</th><th>العملة</th><th>الرصيد الأجنبي</th><th>القيمة الدفترية</th><th>السعر</th><th>القيمة المعاد تقييمها</th><th>الفرق</th></tr></thead>
      <tbody>
        {positions.length === 0 ? <tr><td colSpan={7}>لا توجد أرصدة بعملات أجنبية في هذا التاريخ.</td></tr>
          : positions.map((row, index) => <tr key={`${row.account_code}-${row.currency}-${index}`}>
            <td>{row.account_code} — {row.account_name}</td><td>{row.currency}</td>
            <td className="cat-num">{row.foreign_balance}</td><td className="cat-num">{money(row.base_balance)}</td>
            <td className="cat-num">{row.missing_rate ? 'سعر مفقود' : rateText(row.rate)}</td>
            <td className="cat-num">{row.missing_rate ? '—' : money(row.base_after)}</td>
            <td className="cat-num">{row.missing_rate ? '—' : money(row.delta)}</td>
          </tr>)}
      </tbody>
    </table></div>}

    {totals && <div className="workspace-grid" style={{ marginTop: 10 }}>
      <div className="workspace-card"><span className="badge">أرباح فروق العملة</span><strong>{money(totals.gain)}</strong></div>
      <div className="workspace-card"><span className="badge">خسائر فروق العملة</span><strong>{money(totals.loss)}</strong></div>
      <div className="workspace-card"><span className="badge">الصافي</span><strong>{money(totals.net)}</strong></div>
    </div>}

    <h4>سجل إعادة التقييم</h4>
    <div className="table-wrap"><table>
      <thead><tr><th>التاريخ</th><th>الأرباح</th><th>الخسائر</th><th>الصافي</th><th>الحالة</th><th>بواسطة</th><th></th></tr></thead>
      <tbody>
        {revaluations.length === 0 ? <tr><td colSpan={7}>لا توجد عمليات إعادة تقييم بعد.</td></tr>
          : revaluations.map(row => <tr key={row.id}>
            <td>{day(row.as_of)}</td><td className="cat-num">{money(row.gain_total)}</td>
            <td className="cat-num">{money(row.loss_total)}</td><td className="cat-num">{money(row.net_amount)}</td>
            <td>{row.status === 'posted' ? 'مرحّل' : row.status === 'reversed' ? 'معكوس' : 'مسودة'}</td>
            <td>{row.created_by_name || '—'}</td>
            <td>{row.status === 'posted' && <button className="ghost" disabled={busy} onClick={() => void reverse(row)}><Undo2 size={14}/> عكس</button>}</td>
          </tr>)}
      </tbody>
    </table></div>
  </div>;
}

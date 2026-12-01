import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { apiRequest } from '../api/client.mjs';

type Notify = (message: string) => void;
type Row = Record<string, any>;

const money = (value: any) => Number(value || 0).toLocaleString('ar', { maximumFractionDigits: 2 });
const day = (value: any) => (value ? String(value).slice(0, 10) : '—');
const today = () => new Date().toISOString().slice(0, 10);

const LABELS: Record<string, string> = {
  ASSET_CATEGORY_NOT_FOUND: 'فئة الأصل غير موجودة أو غير مفعّلة.',
  ASSET_NOT_FOUND: 'الأصل غير موجود.',
  ASSET_ALREADY_DISPOSED: 'تم استبعاد هذا الأصل مسبقاً.',
  ASSET_SALVAGE_INVALID: 'القيمة التخريدية لا يمكن أن تتجاوز التكلفة.',
  ASSET_COST_INVALID: 'تكلفة الأصل غير صالحة.',
  DEPRECIATION_RUN_EXISTS: 'يوجد إهلاك مسجّل لهذا الشهر مسبقاً.',
  DEPRECIATION_RUN_NOT_FOUND: 'دورة الإهلاك غير موجودة.',
  DEPRECIATION_RUN_ALREADY_POSTED: 'دورة الإهلاك مرحّلة مسبقاً.',
  NO_DEPRECIATION_DUE: 'لا يوجد إهلاك مستحق لهذا الشهر (كل الأصول مهلكة بالكامل أو لا توجد أصول).',
  INVALID_DEPRECIATION_PERIOD: 'سنة أو شهر الإهلاك غير صالح.',
  INVALID_ASSET: 'بيانات الأصل غير مكتملة.',
  INVALID_DISPOSAL: 'بيانات الاستبعاد غير صالحة.',
  INVALID_ASSET_CATEGORY: 'بيانات فئة الأصل غير صالحة.',
  ACCOUNTING_PERIOD_CLOSED: 'الفترة المحاسبية مقفلة — اختر تاريخاً في فترة مفتوحة.',
};
const errorText = (error: any, fallback: string) => {
  const code = error?.code || error?.message || '';
  return LABELS[code] || code || fallback;
};

export function FixedAssetsWorkspace({ notify }: { notify: Notify }) {
  const [categories, setCategories] = useState<Row[]>([]);
  const [assets, setAssets] = useState<Row[]>([]);
  const [runs, setRuns] = useState<Row[]>([]);
  const [preview, setPreview] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const now = new Date();
  const [period, setPeriod] = useState({ year: String(now.getUTCFullYear()), month: String(now.getUTCMonth() + 1) });
  const [categoryForm, setCategoryForm] = useState({ code: '', name: '', usefulLifeMonths: '60', salvageRate: '0' });
  const [assetForm, setAssetForm] = useState({
    code: '', name: '', categoryId: '', acquisitionDate: today(), cost: '',
    salvageValue: '', usefulLifeMonths: '', paymentAccountCode: '1010', notes: '',
  });

  const activeCategories = useMemo(() => categories.filter(item => item.active), [categories]);

  useEffect(() => {
    let alive = true;
    Promise.all([
      apiRequest('/api/db/finance/asset-categories'),
      apiRequest('/api/db/finance/fixed-assets'),
      apiRequest('/api/db/finance/depreciation/runs'),
    ]).then(([cat, list, runList]) => {
      if (!alive) return;
      setCategories(cat.items || []);
      setAssets(list.items || []);
      setRuns(runList.items || []);
      setAssetForm(previous => previous.categoryId ? previous : { ...previous, categoryId: cat.items?.[0]?.id || '' });
    }).catch((e: any) => { if (alive) setError(errorText(e, 'تعذر تحميل الأصول الثابتة.')); });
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

  const createCategory = () => run(async () => {
    if (!categoryForm.code.trim() || !categoryForm.name.trim()) throw new Error('أدخل رمز الفئة واسمها.');
    await apiRequest('/api/db/finance/asset-categories', {
      method: 'POST',
      body: {
        code: categoryForm.code.trim(), name: categoryForm.name.trim(),
        usefulLifeMonths: Number(categoryForm.usefulLifeMonths || 60), salvageRate: Number(categoryForm.salvageRate || 0),
      },
    });
    setCategoryForm({ code: '', name: '', usefulLifeMonths: '60', salvageRate: '0' });
  }, 'تم إنشاء فئة الأصل');

  const createAsset = () => run(async () => {
    if (!assetForm.code.trim() || !assetForm.name.trim() || !assetForm.categoryId || !(Number(assetForm.cost) > 0)) {
      throw new Error('أدخل رمز الأصل واسمه وفئته وتكلفته.');
    }
    await apiRequest('/api/db/finance/fixed-assets', {
      method: 'POST',
      body: {
        code: assetForm.code.trim(), name: assetForm.name.trim(), categoryId: assetForm.categoryId,
        acquisitionDate: assetForm.acquisitionDate, cost: Number(assetForm.cost),
        salvageValue: assetForm.salvageValue === '' ? undefined : Number(assetForm.salvageValue),
        usefulLifeMonths: assetForm.usefulLifeMonths ? Number(assetForm.usefulLifeMonths) : undefined,
        paymentAccountCode: assetForm.paymentAccountCode, notes: assetForm.notes || undefined,
      },
    });
    setAssetForm({ ...assetForm, code: '', name: '', cost: '', salvageValue: '', notes: '' });
  }, 'تم تسجيل الأصل وترحيل قيد الشراء');

  const dispose = (asset: Row) => {
    const input = prompt(`متحصلات بيع/استبعاد ${asset.code} (اتركها 0 للاستبعاد بدون متحصلات)`, '0');
    if (input === null) return;
    const proceeds = Number(input || 0);
    if (!Number.isFinite(proceeds) || proceeds < 0) { setError('متحصلات البيع غير صالحة.'); return; }
    return run(() => apiRequest(`/api/db/finance/fixed-assets/${asset.id}/dispose`, {
      method: 'POST', body: { disposalDate: today(), proceeds, paymentAccountCode: '1010' },
    }), 'تم استبعاد الأصل وترحيل قيد البيع');
  };

  const loadPreview = () => run(async () => {
    const data = await apiRequest(`/api/db/finance/depreciation/preview?year=${period.year}&month=${period.month}`);
    setPreview(data);
  }, 'تم حساب الإهلاك المتوقع');

  const createRun = (status: 'draft' | 'posted') => run(async () => {
    await apiRequest('/api/db/finance/depreciation/runs', {
      method: 'POST', body: { year: Number(period.year), month: Number(period.month), status },
    });
    setPreview(null);
  }, status === 'posted' ? 'تم إنشاء وترحيل إهلاك الشهر' : 'تم حفظ إهلاك الشهر كمسودة');

  const postRun = (id: string) => {
    if (!confirm('ترحيل دورة الإهلاك يحدّث مجمع الإهلاك في الأصول. متابعة؟')) return;
    return run(() => apiRequest(`/api/db/finance/depreciation/runs/${id}/post`, { method: 'POST', body: {} }), 'تم ترحيل دورة الإهلاك');
  };

  return <div>
    {error && <p className="status s4" role="alert">{error}</p>}

    <div className="section-head inventory-table-head"><div><h3>فئات الأصول</h3><p>العمر الإنتاجي والنسبة التخريدية الافتراضية لكل فئة.</p></div></div>
    <div className="inventory-form purchase-form">
      <label>الرمز<input value={categoryForm.code} placeholder="IT" onChange={e => setCategoryForm({ ...categoryForm, code: e.target.value })}/></label>
      <label>الاسم<input value={categoryForm.name} placeholder="أجهزة حاسوب" onChange={e => setCategoryForm({ ...categoryForm, name: e.target.value })}/></label>
      <label>العمر (شهور)<input type="number" min="1" max="600" value={categoryForm.usefulLifeMonths} onChange={e => setCategoryForm({ ...categoryForm, usefulLifeMonths: e.target.value })}/></label>
      <label>نسبة التخريد<input type="number" min="0" max="1" step="0.01" value={categoryForm.salvageRate} onChange={e => setCategoryForm({ ...categoryForm, salvageRate: e.target.value })}/></label>
      <button className="primary" disabled={busy} onClick={() => void createCategory()}><Plus size={14}/> إضافة فئة</button>
    </div>
    <div className="table-wrap"><table><thead><tr><th>الرمز</th><th>الفئة</th><th>العمر (شهور)</th><th>التخريد</th><th>عدد الأصول</th></tr></thead><tbody>
      {categories.length === 0 ? <tr><td colSpan={5}>لا توجد فئات.</td></tr> : categories.map(category => <tr key={category.id}>
        <td>{category.code}</td><td>{category.name}</td><td>{category.useful_life_months}</td>
        <td>{Math.round(Number(category.salvage_rate || 0) * 100)}%</td><td>{category.asset_count}</td>
      </tr>)}
    </tbody></table></div>

    <div className="section-head inventory-table-head"><div><h3>أصل جديد</h3><p>يُقيَّد الشراء مديناً لحساب الأصل 1300 ودائناً للصندوق/البنك.</p></div></div>
    <div className="inventory-form purchase-form">
      <label>الرمز<input value={assetForm.code} placeholder="FA-001" onChange={e => setAssetForm({ ...assetForm, code: e.target.value })}/></label>
      <label>الاسم<input value={assetForm.name} onChange={e => setAssetForm({ ...assetForm, name: e.target.value })}/></label>
      <label>الفئة<select value={assetForm.categoryId} onChange={e => setAssetForm({ ...assetForm, categoryId: e.target.value })}>
        <option value="">اختر فئة</option>{activeCategories.map(category => <option key={category.id} value={category.id}>{category.code} — {category.name}</option>)}
      </select></label>
      <label>تاريخ الاقتناء<input type="date" value={assetForm.acquisitionDate} onChange={e => setAssetForm({ ...assetForm, acquisitionDate: e.target.value })}/></label>
      <label>التكلفة<input type="number" min="0" step="0.01" value={assetForm.cost} onChange={e => setAssetForm({ ...assetForm, cost: e.target.value })}/></label>
      <label>القيمة التخريدية<input type="number" min="0" step="0.01" value={assetForm.salvageValue} onChange={e => setAssetForm({ ...assetForm, salvageValue: e.target.value })}/></label>
      <label>العمر (شهور)<input type="number" min="1" max="600" value={assetForm.usefulLifeMonths} placeholder="افتراضي الفئة" onChange={e => setAssetForm({ ...assetForm, usefulLifeMonths: e.target.value })}/></label>
      <label>الدفع من<select value={assetForm.paymentAccountCode} onChange={e => setAssetForm({ ...assetForm, paymentAccountCode: e.target.value })}>
        <option value="1010">البنك 1010</option><option value="1000">الصندوق 1000</option>
      </select></label>
      <label>ملاحظات<input value={assetForm.notes} onChange={e => setAssetForm({ ...assetForm, notes: e.target.value })}/></label>
      <button className="primary" disabled={busy} onClick={() => void createAsset()}><Plus size={14}/> تسجيل الأصل</button>
    </div>

    <div className="section-head inventory-table-head"><div><h3>الأصول ({assets.length})</h3></div>
      <div className="workspace-tools"><button className="ghost" disabled={busy} onClick={() => setReloadKey(key => key + 1)}><RefreshCw size={14}/> تحديث</button></div>
    </div>
    <div className="table-wrap"><table><thead><tr><th>الرمز</th><th>الأصل</th><th>الفئة</th><th>التكلفة</th><th>مجمع الإهلاك</th><th>القيمة الدفترية</th><th>إهلاك شهري</th><th>الحالة</th><th>إجراء</th></tr></thead><tbody>
      {assets.length === 0 ? <tr><td colSpan={9}>لا توجد أصول مسجلة.</td></tr> : assets.map(asset => <tr key={asset.id}>
        <td>{asset.code}</td><td>{asset.name}</td><td>{asset.category_code}</td>
        <td className="cat-num">{money(asset.cost)}</td>
        <td className="cat-num">{money(asset.accumulated_depreciation)}</td>
        <td className="cat-num"><b>{money(asset.net_book_value)}</b></td>
        <td className="cat-num">{money(asset.monthly_depreciation)}</td>
        <td>{asset.status === 'active' ? <span className="badge">نشط</span> : <span className="badge">مستبعد</span>}</td>
        <td>{asset.status === 'active' && <button className="ghost" disabled={busy} onClick={() => void dispose(asset)}><Trash2 size={14}/> استبعاد</button>}</td>
      </tr>)}
    </tbody></table></div>

    <div className="section-head inventory-table-head"><div><h3>الإهلاك الشهري</h3><p>قسط ثابت = (التكلفة − القيمة التخريدية) ÷ العمر الإشهري، ولا يتجاوز المتبقي القابل للإهلاك.</p></div></div>
    <div className="inventory-form purchase-form">
      <label>السنة<input type="number" min="2000" max="2100" value={period.year} onChange={e => setPeriod({ ...period, year: e.target.value })}/></label>
      <label>الشهر<input type="number" min="1" max="12" value={period.month} onChange={e => setPeriod({ ...period, month: e.target.value })}/></label>
      <button className="ghost" disabled={busy} onClick={() => void loadPreview()}><RefreshCw size={14}/> حساب الإهلاك</button>
      <button className="ghost" disabled={busy} onClick={() => void createRun('draft')}>حفظ كمسودة</button>
      <button className="primary" disabled={busy} onClick={() => void createRun('posted')}><CheckCircle2 size={14}/> إنشاء وترحيل</button>
    </div>
    {preview && <div>
      <p className="muted">إجمالي الإهلاك المتوقع: <b>{money(preview.total)}</b> — تاريخ التشغيل {day(preview.run_date)}</p>
      <div className="table-wrap"><table><thead><tr><th>الأصل</th><th>التكلفة</th><th>مجمع سابق</th><th>قسط الشهر</th><th>المجمع بعد</th></tr></thead><tbody>
        {preview.items.length === 0 ? <tr><td colSpan={5}>لا يوجد إهلاك مستحق.</td></tr> : preview.items.map((line: Row) => <tr key={line.asset_id}>
          <td>{line.code} — {line.name}</td><td className="cat-num">{money(line.cost)}</td>
          <td className="cat-num">{money(line.accumulated)}</td><td className="cat-num"><b>{money(line.amount)}</b></td>
          <td className="cat-num">{money(line.accumulated_after)}</td>
        </tr>)}
      </tbody></table></div>
    </div>}

    <div className="section-head inventory-table-head"><div><h3>دورات الإهلاك</h3></div></div>
    <div className="table-wrap"><table><thead><tr><th>الفترة</th><th>التاريخ</th><th>الإجمالي</th><th>عدد الأصول</th><th>الحالة</th><th>إجراء</th></tr></thead><tbody>
      {runs.length === 0 ? <tr><td colSpan={6}>لا توجد دورات إهلاك.</td></tr> : runs.map(item => <tr key={item.id}>
        <td>{String(item.period_month).padStart(2, '0')}/{item.fiscal_year}</td>
        <td>{day(item.run_date)}</td><td className="cat-num">{money(item.total)}</td><td>{item.line_count}</td>
        <td>{item.status === 'posted' ? <span className="badge">مرحّلة</span> : item.status === 'draft' ? <span className="badge">مسودة</span> : <span className="badge">معكوسة</span>}</td>
        <td>{item.status === 'draft' && <button className="ghost" disabled={busy} onClick={() => void postRun(item.id)}>ترحيل</button>}</td>
      </tr>)}
    </tbody></table></div>
  </div>;
}

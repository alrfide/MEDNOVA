import React, { useEffect, useMemo, useState } from 'react';
import { Building2, Plus, RefreshCw, ToggleLeft, ToggleRight } from 'lucide-react';
import { apiRequest } from '../api/client.mjs';

type Notify = (message: string) => void;
type Row = Record<string, any>;

const money = (value: any) => Number(value || 0).toLocaleString('ar', { maximumFractionDigits: 2 });
const today = () => new Date().toISOString().slice(0, 10);
const yearStart = () => `${new Date().getFullYear()}-01-01`;

const LABELS: Record<string, string> = {
  INVALID_BRANCH: 'بيانات الفرع غير مكتملة.',
  INVALID_BRANCH_UPDATE: 'لا توجد حقول صالحة لتحديث الفرع.',
  BRANCH_NOT_FOUND: 'الفرع غير موجود.',
  INVALID_PROFIT_CENTER: 'بيانات مركز الربح غير مكتملة.',
  INVALID_PROFIT_CENTER_UPDATE: 'لا توجد حقول صالحة لتحديث مركز الربح.',
  PROFIT_CENTER_NOT_FOUND: 'مركز الربح غير موجود.',
  BRANCH_UNKNOWN: 'الفرع غير موجود أو غير مفعّل.',
  PROFIT_CENTER_UNKNOWN: 'مركز الربح غير موجود أو غير مفعّل.',
  COST_CENTER_UNKNOWN: 'مركز التكلفة غير موجود.',
  COST_CENTER_REPORT_FAILED: 'تعذر إنشاء تقرير مراكز التكلفة.',
};
const errorText = (error: any, fallback: string) => {
  const code = error?.code || error?.message || '';
  return LABELS[code] || code || fallback;
};

export function OrgStructureWorkspace({ notify }: { notify: Notify }) {
  const [branches, setBranches] = useState<Row[]>([]);
  const [profitCenters, setProfitCenters] = useState<Row[]>([]);
  const [centers, setCenters] = useState<Row[]>([]);
  const [branchReport, setBranchReport] = useState<any>(null);
  const [pcReport, setPcReport] = useState<any>(null);
  const [ccReport, setCcReport] = useState<any>(null);
  const [range, setRange] = useState({ from: yearStart(), to: today() });
  const [branchForm, setBranchForm] = useState({ code: '', name: '', address: '', phone: '', managerName: '', costCenterId: '' });
  const [pcForm, setPcForm] = useState({ code: '', name: '', parentId: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  const activeCenters = useMemo(() => centers.filter(center => center.active), [centers]);

  useEffect(() => {
    let alive = true;
    const query = `from=${range.from}&to=${range.to}`;
    Promise.all([
      apiRequest('/api/db/finance/branches'),
      apiRequest('/api/db/finance/profit-centers'),
      apiRequest('/api/db/finance/cost-centers').catch(() => ({ items: [] })),
      apiRequest(`/api/db/finance/reports/branches?${query}`),
      apiRequest(`/api/db/finance/reports/profit-centers?${query}`),
      apiRequest(`/api/db/finance/reports/cost-centers?${query}`),
    ]).then(([branchList, pcList, centerList, branchData, pcData, ccData]) => {
      if (!alive) return;
      setBranches(branchList.items || []);
      setProfitCenters(pcList.items || []);
      setCenters(centerList.items || []);
      setBranchReport(branchData);
      setPcReport(pcData);
      setCcReport(ccData);
    }).catch((e: any) => { if (alive) setError(errorText(e, 'تعذر تحميل الفروع ومراكز الربح.')); });
    return () => { alive = false; };
  }, [reloadKey, range.from, range.to]);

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

  const createBranch = () => {
    if (!branchForm.code.trim() || !branchForm.name.trim()) { setError('أدخل رمز الفرع واسمه.'); return; }
    return run(async () => {
      await apiRequest('/api/db/finance/branches', {
        method: 'POST', body: {
          code: branchForm.code.trim(), name: branchForm.name.trim(),
          address: branchForm.address || undefined, phone: branchForm.phone || undefined,
          managerName: branchForm.managerName || undefined,
          costCenterId: branchForm.costCenterId || undefined,
        },
      });
      setBranchForm({ code: '', name: '', address: '', phone: '', managerName: '', costCenterId: '' });
    }, 'تم إضافة الفرع');
  };

  const toggleBranch = (branch: Row) => run(
    () => apiRequest(`/api/db/finance/branches/${branch.id}`, { method: 'PUT', body: { active: !branch.active } }),
    branch.active ? 'تم تعطيل الفرع' : 'تم تفعيل الفرع'
  );

  const createProfitCenter = () => {
    if (!pcForm.code.trim() || !pcForm.name.trim()) { setError('أدخل رمز مركز الربح واسمه.'); return; }
    return run(async () => {
      await apiRequest('/api/db/finance/profit-centers', {
        method: 'POST', body: {
          code: pcForm.code.trim(), name: pcForm.name.trim(),
          parentId: pcForm.parentId || undefined,
        },
      });
      setPcForm({ code: '', name: '', parentId: '' });
    }, 'تم إضافة مركز الربح');
  };

  const toggleProfitCenter = (center: Row) => run(
    () => apiRequest(`/api/db/finance/profit-centers/${center.id}`, { method: 'PUT', body: { active: !center.active } }),
    center.active ? 'تم تعطيل مركز الربح' : 'تم تفعيل مركز الربح'
  );

  const renderReport = (data: any, title: string, hint: string) => {
    if (!data) return null;
    return <div style={{ marginTop: 14 }}>
      <div className="section-head inventory-table-head"><div><h3>{title}</h3><p>{hint} — {data.from} → {data.to}</p></div></div>
      <div className="workspace-grid">
        <div className="workspace-card"><span className="badge">الإيرادات</span><strong>{money(data.totals.revenue)}</strong></div>
        <div className="workspace-card"><span className="badge">المصروفات</span><strong>{money(data.totals.expenses)}</strong></div>
        <div className="workspace-card"><span className="badge">صافي المساهمة</span><strong>{money(data.totals.net)}</strong></div>
      </div>
      <div className="table-wrap"><table>
        <thead><tr><th>الرمز</th><th>الاسم</th><th>عدد القيود</th><th>الإيرادات</th><th>المصروفات</th><th>الصافي</th></tr></thead>
        <tbody>
          {data.rows.length === 0 ? <tr><td colSpan={6}>لا توجد حركة في الفترة.</td></tr>
            : data.rows.map((row: Row) => <tr key={row.key}>
              <td>{row.code}</td><td>{row.name}</td><td>{row.entry_count}</td>
              <td className="cat-num">{money(row.revenue)}</td>
              <td className="cat-num">{money(row.expenses)}</td>
              <td className="cat-num"><b>{money(row.net)}</b></td>
            </tr>)}
        </tbody>
      </table></div>
    </div>;
  };

  return <div>
    {error && <p className="status s4" role="alert">{error}</p>}

    <div className="section-head inventory-table-head">
      <div><h3>الفروع ومراكز الربح والتكلفة</h3><p>أبعاد تحليلية للقيود: الفرع على مستوى القيد والسطر، ومركز الربح ومركز التكلفة على مستوى السطر. التقارير تجمع الإيرادات والمصروفات من القيود المرحّلة.</p></div>
      <div className="workspace-tools"><button className="ghost" disabled={busy} onClick={() => setReloadKey(key => key + 1)}><RefreshCw size={14}/> تحديث</button></div>
    </div>

    <h4>فرع جديد</h4>
    <div className="inventory-form purchase-form">
      <label>الرمز<input value={branchForm.code} placeholder="BR-SANAA" onChange={e => setBranchForm({ ...branchForm, code: e.target.value })}/></label>
      <label>الاسم<input value={branchForm.name} placeholder="فرع صنعاء" onChange={e => setBranchForm({ ...branchForm, name: e.target.value })}/></label>
      <label>العنوان<input value={branchForm.address} onChange={e => setBranchForm({ ...branchForm, address: e.target.value })}/></label>
      <label>الهاتف<input value={branchForm.phone} onChange={e => setBranchForm({ ...branchForm, phone: e.target.value })}/></label>
      <label>المدير<input value={branchForm.managerName} onChange={e => setBranchForm({ ...branchForm, managerName: e.target.value })}/></label>
      <label>مركز التكلفة<select value={branchForm.costCenterId} onChange={e => setBranchForm({ ...branchForm, costCenterId: e.target.value })}>
        <option value="">بدون</option>
        {activeCenters.map(center => <option key={center.id} value={center.id}>{center.code} — {center.name}</option>)}
      </select></label>
      <button className="primary" disabled={busy} onClick={() => void createBranch()}><Plus size={14}/> إضافة فرع</button>
    </div>
    <div className="table-wrap"><table>
      <thead><tr><th>الرمز</th><th>الاسم</th><th>المدير</th><th>الهاتف</th><th>مركز التكلفة</th><th>قيود</th><th>الحالة</th><th>إجراء</th></tr></thead>
      <tbody>
        {branches.length === 0 ? <tr><td colSpan={8}>لا توجد فروع — أضف فرعاً أولاً.</td></tr>
          : branches.map(branch => <tr key={branch.id}>
            <td>{branch.code}</td><td>{branch.name}</td><td>{branch.manager_name || '—'}</td>
            <td>{branch.phone || '—'}</td><td>{branch.cost_center_name || '—'}</td><td>{branch.entry_count}</td>
            <td>{branch.active ? <span className="badge">نشط</span> : <span className="badge">معطّل</span>}</td>
            <td><button className="ghost" disabled={busy} onClick={() => void toggleBranch(branch)}>
              {branch.active ? <ToggleRight size={14}/> : <ToggleLeft size={14}/>} {branch.active ? 'تعطيل' : 'تفعيل'}
            </button></td>
          </tr>)}
      </tbody>
    </table></div>

    <h4 style={{ marginTop: 16 }}>مركز ربح جديد</h4>
    <div className="inventory-form purchase-form">
      <label>الرمز<input value={pcForm.code} placeholder="PC-RETAIL" onChange={e => setPcForm({ ...pcForm, code: e.target.value })}/></label>
      <label>الاسم<input value={pcForm.name} placeholder="التجزئة" onChange={e => setPcForm({ ...pcForm, name: e.target.value })}/></label>
      <label>المركز الأب<select value={pcForm.parentId} onChange={e => setPcForm({ ...pcForm, parentId: e.target.value })}>
        <option value="">بدون</option>
        {profitCenters.map(center => <option key={center.id} value={center.id}>{center.code} — {center.name}</option>)}
      </select></label>
      <button className="primary" disabled={busy} onClick={() => void createProfitCenter()}><Plus size={14}/> إضافة مركز</button>
    </div>
    <div className="table-wrap"><table>
      <thead><tr><th>الرمز</th><th>الاسم</th><th>عدد السطور</th><th>الحالة</th><th>إجراء</th></tr></thead>
      <tbody>
        {profitCenters.length === 0 ? <tr><td colSpan={5}>لا توجد مراكز ربح — أضف مركزاً أولاً.</td></tr>
          : profitCenters.map(center => <tr key={center.id}>
            <td>{center.code}</td><td>{center.name}</td><td>{center.usage_count}</td>
            <td>{center.active ? <span className="badge">نشط</span> : <span className="badge">معطّل</span>}</td>
            <td><button className="ghost" disabled={busy} onClick={() => void toggleProfitCenter(center)}>
              {center.active ? <ToggleRight size={14}/> : <ToggleLeft size={14}/>} {center.active ? 'تعطيل' : 'تفعيل'}
            </button></td>
          </tr>)}
      </tbody>
    </table></div>

    <div className="section-head inventory-table-head" style={{ marginTop: 16 }}>
      <div><h3>تقارير المساهمة</h3><p>الإيراد = دائن − مدين على حسابات الإيراد؛ المصروف = مدين − دائن على حسابات المصروف.</p></div>
      <div className="workspace-tools">
        <input type="date" value={range.from} onChange={e => setRange({ ...range, from: e.target.value })}/>
        <input type="date" value={range.to} onChange={e => setRange({ ...range, to: e.target.value })}/>
      </div>
    </div>
    {renderReport(branchReport, 'مساهمة الفروع', 'حسب الفرع المرتبط بالقيد أو السطر')}
    {renderReport(pcReport, 'مساهمة مراكز الربح', 'حسب مركز الربح المرتبط بالسطر')}
    {renderReport(ccReport, 'مساهمة مراكز التكلفة', 'حسب مركز التكلفة المرتبط بسطر القيد')}
  </div>;
}

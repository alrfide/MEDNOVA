import React, { useEffect, useState } from 'react';
import {
  BadgeCheck, Check, Clock3, Loader2, MessageSquare, RefreshCw, Search, Send, X,
} from 'lucide-react';
import { apiRequest } from '../api/client.mjs';

type Notify = (message: string) => void;

const kindLabels: Record<string, string> = {
  return: 'إرجاع', exchange: 'استبدال', refund: 'استرداد',
};
const statusLabels: Record<string, string> = {
  open: 'مفتوح', in_review: 'قيد المراجعة', waiting_customer: 'بانتظار العميل',
  resolved: 'تمت المعالجة', rejected: 'مرفوض', closed: 'مغلق',
};
const decisionLabels: Record<string, string> = {
  approve: 'موافقة', reject: 'رفض', info: 'طلب معلومات', close: 'إغلاق',
};

const when = (value: any) => {
  if (!value) return '—';
  try { return new Date(value).toLocaleString('ar-YE', {dateStyle: 'medium', timeStyle: 'short'}); }
  catch { return String(value); }
};

export default function StoreSupportWorkspace({notify}: {notify: Notify}) {
  const [items, setItems] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [filters, setFilters] = useState({status: '', kind: '', q: ''});
  const [selected, setSelected] = useState('');
  const [detail, setDetail] = useState<any>(null);
  const [reply, setReply] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const loadList = async () => {
    const params = new URLSearchParams({limit: '60'});
    if (filters.status) params.set('status', filters.status);
    if (filters.kind) params.set('kind', filters.kind);
    if (filters.q.trim()) params.set('q', filters.q.trim());
    try {
      const data: any = await apiRequest(`/api/admin/store-support?${params}`);
      setItems(Array.isArray(data.items) ? data.items : []);
      setTotal(Number(data.total || 0));
    } catch (e: any) {
      setError(e?.message || 'تعذر تحميل طلبات الدعم.');
    }
  };

  const loadDetail = async (caseNo: string) => {
    setSelected(caseNo); setError(''); setReply(''); setNote('');
    try {
      const data: any = await apiRequest(`/api/admin/store-support/${encodeURIComponent(caseNo)}`);
      setDetail(data.case); setNote(data.case?.resolutionNote || '');
    } catch (e: any) { setError(e?.message || 'تعذر تحميل تفاصيل الطلب.'); }
  };

  useEffect(() => { void loadList(); }, [filters.status, filters.kind]); // eslint-disable-line react-hooks/exhaustive-deps

  const refresh = async () => {
    await loadList();
    if (selected) await loadDetail(selected);
  };

  const sendReply = async () => {
    if (!selected || !reply.trim()) return;
    setBusy(true); setError('');
    try {
      const data: any = await apiRequest(`/api/admin/store-support/${encodeURIComponent(selected)}/reply`, {
        method: 'POST', body: {body: reply.trim()},
      });
      setDetail(data.case); setReply('');
      notify('تم إرسال الرد على الطلب.');
      await loadList();
    } catch (e: any) { setError(e?.message || 'تعذر إرسال الرد.'); }
    finally { setBusy(false); }
  };

  const decide = async (decision: 'approve' | 'reject' | 'info' | 'close') => {
    if (!selected || note.trim().length < 2) {
      setError('اكتب رداً واضحاً للعميل قبل اعتماد القرار.');
      return;
    }
    setBusy(true); setError('');
    try {
      const data: any = await apiRequest(`/api/admin/store-support/${encodeURIComponent(selected)}/decision`, {
        method: 'POST', body: {decision, note: note.trim()},
      });
      setDetail(data.case);
      notify('تم تسجيل القرار وتحديث حالة الطلب.');
      await loadList();
    } catch (e: any) { setError(e?.message || 'تعذر تسجيل القرار.'); }
    finally { setBusy(false); }
  };

  return <div className="ac-support">
    <div className="ac-panel-head"><div>
      <h4>مركز خدمة ما بعد البيع</h4>
      <p>طلبات الإرجاع والاستبدال والاسترداد المرتبطة بطلبات المتجر. القرارات موثقة ولا تغيّر المخزون أو المحاسبة.</p>
    </div><button type="button" className="ghost" onClick={() => void refresh()}><RefreshCw size={13}/> تحديث</button></div>

    <div className="ac-form-grid">
      <label><span>الحالة</span><select value={filters.status} onChange={(event) => setFilters((current) => ({...current, status: event.target.value}))}>
        <option value="">كل الحالات</option>
        {Object.entries(statusLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      <label><span>النوع</span><select value={filters.kind} onChange={(event) => setFilters((current) => ({...current, kind: event.target.value}))}>
        <option value="">كل الأنواع</option>
        {Object.entries(kindLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      <label><span>بحث</span><input type="text" value={filters.q} placeholder="رقم الطلب أو الحالة أو العميل"
        onChange={(event) => setFilters((current) => ({...current, q: event.target.value}))}
        onKeyDown={(event) => { if (event.key === 'Enter') void loadList(); }}/></label>
      <div className="ac-form-actions"><button type="button" className="primary" onClick={() => void loadList()}><Search size={13}/> بحث</button>
        <span className="muted">{total} طلب</span></div>
    </div>

    {error && <p className="ac-error" role="alert">{error}</p>}

    <div className="ac-table-wrap"><table className="ac-table"><thead><tr>
      <th>رقم الحالة</th><th>رقم الطلب</th><th>العميل</th><th>النوع</th><th>الحالة</th><th>الرسائل</th><th>آخر تحديث</th><th></th>
    </tr></thead><tbody>
      {items.map((item: any) => <tr key={item.caseNo}>
        <td dir="ltr">{item.caseNo}</td><td dir="ltr">{item.orderNo}</td><td>{item.customerName}</td>
        <td>{kindLabels[item.kind] || item.kind}</td><td>{statusLabels[item.status] || item.status}</td>
        <td>{item.messageCount}</td><td>{when(item.updatedAt)}</td>
        <td><div className="ac-row-actions"><button type="button" title="فتح" onClick={() => void loadDetail(item.caseNo)}>
          {selected === item.caseNo ? <Check size={13}/> : <MessageSquare size={13}/>}</button></div></td>
      </tr>)}
      {items.length === 0 && <tr><td colSpan={8}>لا توجد طلبات مطابقة.</td></tr>}
    </tbody></table></div>

    {detail && <section className="ac-support-detail">
      <div className="ac-panel-head"><div>
        <h4>{detail.caseNo} — {kindLabels[detail.kind] || detail.kind}</h4>
        <p>طلب المتجر {detail.orderNo} · الحالة الحالية: {statusLabels[detail.status] || detail.status}</p>
      </div></div>
      <p className="ac-support-reason">{detail.reason}</p>
      {detail.resolutionNote && <p className="ac-support-decision"><BadgeCheck size={14}/>{decisionLabels[detail.decision] || ''}: {detail.resolutionNote}</p>}
      <ol className="ac-support-thread">
        {(detail.messages || []).map((message: any) => <li key={message.id} className={message.authorRole}>
          <b>{message.authorRole === 'customer' ? 'العميل' : message.authorRole === 'admin' ? 'فريق MEDNOVA' : 'النظام'}</b>
          <p>{message.body}</p><small>{when(message.createdAt)}</small>
        </li>)}
      </ol>
      <div className="ac-form-grid">
        <label className="wide"><span>رد للعميل</span><textarea rows={2} value={reply} maxLength={2000}
          onChange={(event) => setReply(event.target.value)} placeholder="اكتب رداً أو طلب معلومات…"/></label>
        <div className="ac-form-actions">
          <button type="button" className="primary" disabled={busy || !reply.trim()} onClick={() => void sendReply()}><Send size={13}/> إرسال الرد</button>
        </div>
      </div>
      {detail.status !== 'closed' && <div className="ac-support-decisions">
        <h5> قرار الفريق</h5>
        <label className="wide"><span>ملاحظة القرار (تظهر للعميل)</span><textarea rows={2} value={note} maxLength={2000}
          onChange={(event) => setNote(event.target.value)} placeholder="اكتب سبب القرار أو التعليمات…"/></label>
        <div className="ac-form-actions">
          <button type="button" className="primary" disabled={busy || note.trim().length < 2} onClick={() => void decide('approve')}><Check size={13}/> موافقة</button>
          <button type="button" className="ghost" disabled={busy || note.trim().length < 2} onClick={() => void decide('info')}><Clock3 size={13}/> طلب معلومات</button>
          <button type="button" className="ghost" disabled={busy || note.trim().length < 2} onClick={() => void decide('reject')}><X size={13}/> رفض</button>
          <button type="button" className="ghost" disabled={busy || note.trim().length < 2} onClick={() => void decide('close')}><BadgeCheck size={13}/> إغلاق</button>
        </div>
      </div>}
      {busy && <p className="muted"><Loader2 className="ps-spin" size={13}/> جارٍ الحفظ…</p>}
    </section>}
  </div>;
}

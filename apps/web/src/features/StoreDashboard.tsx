import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle, ArrowUpRight, Boxes, CheckCircle2, Eye, Layers, Package,
  RefreshCw, ShoppingBag, ShoppingCart, Star, Store, Tags, TrendingUp, Wallet,
} from 'lucide-react';
import { apiRequest } from '../api/client.mjs';
import './storeDashboard.css';

type Notify = (message: string) => void;
type Row = Record<string, any>;
const n = (v: any) => Number(v || 0).toLocaleString('ar');

export default function StoreDashboard({ notify, onNavigate }: { notify: Notify; onNavigate?: (page: string) => void }) {
  const [data, setData] = useState<{
    catalog: Row[]; alerts: Row; orders: Row[]; reviews: Row[];
    dashboard: Row; interactions: Row; channel: Row;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  const load = async () => {
    setLoading(true); setFailed(false);
    const paths = [
      '/api/db/reports/catalog?limit=1000',
      '/api/db/reports/alerts',
      '/api/db/sales-orders',
      '/api/admin/reviews',
      '/api/db/reports/executive-dashboard',
      '/api/admin/storefront-interactions?days=30',
      '/api/store/bootstrap',
    ];
    const results = await Promise.allSettled(paths.map((p) => apiRequest(p)));
    const value = (i: number): any => results[i].status === 'fulfilled' ? (results[i] as PromiseFulfilledResult<any>).value : null;
    const catalog = value(0)?.items || [];
    if (!catalog.length && results[0].status === 'rejected') { setFailed(true); setLoading(false); notify('تعذر تحميل بيانات لوحة المتجر'); return; }
    setData({
      catalog,
      alerts: value(1) || {},
      orders: value(2)?.items || [],
      reviews: value(3)?.items || [],
      dashboard: value(4) || {},
      interactions: value(5) || {},
      channel: value(6)?.channel || {},
    });
    setLoading(false);
  };
  useEffect(() => { void load(); }, []);

  const products = useMemo(() => {
    const seen = new Set<string>();
    return (data?.catalog || []).filter((p: Row) => {
      const id = String(p.product_id || p.id || '');
      if (seen.has(id)) return false;
      seen.add(id); return true;
    });
  }, [data]);
  const stats = {
    total: products.length,
    active: products.filter((p: Row) => p.status === 'active').length,
    out: products.filter((p: Row) => Number(p.available || 0) <= 0).length,
    low: products.filter((p: Row) => Number(p.available || 0) > 0 && Number(p.available || 0) <= 20).length,
    cats: new Set(products.map((p: Row) => p.category).filter(Boolean)).size,
    orders: data?.orders?.length || 0,
    revenue: data?.dashboard?.summary?.total_sales ?? data?.dashboard?.summary?.sales_total ?? 0,
    views: data?.interactions?.total || 0,
  };
  const topProducts = Array.isArray(data?.dashboard?.topProducts) ? data.dashboard.topProducts : [];
  const alertCards = [
    ['منخفض المخزون', data?.alerts?.lowStock?.length || 0, AlertCircle, '#fff3e4', '#c98317'],
    ['قرب الانتهاء', data?.alerts?.expiring?.length || 0, Boxes, '#fff6e8', '#b8801a'],
    ['منتهي الصلاحية', data?.alerts?.expired?.length || 0, AlertCircle, '#fdeeee', '#c44444'],
    ['بدون باركود', data?.alerts?.missingBarcode?.length || 0, Tags, '#eaf1fb', '#3f7cb5'],
  ] as [string, number, any, string, string][];

  if (loading) return <div className="card workspace"><p className="muted">جارٍ تحميل لوحة المتجر…</p></div>;
  if (failed) return <div className="card workspace"><div className="section-head"><div><h2>لوحة المتجر</h2><p>تعذر تحميل بيانات المتجر من الخادم.</p></div><button className="primary" onClick={() => void load()}>إعادة المحاولة</button></div></div>;

  return <div className="sd-root">
    <div className="sd-head">
      <div>
        <h2>لوحة تحكم المتجر</h2>
        <p>نظرة حية على الكتالوج والمخزون والطلبات والتفاعلات — نفس البيانات التي يراها الزائر في المتجر العام.</p>
      </div>
      <div className="sd-actions">
        <button className="sd-btn" onClick={() => void load()}><RefreshCw size={14}/> تحديث</button>
        <a className="sd-btn primary" href="/store" target="_blank" rel="noopener noreferrer"><Store size={14}/> افتح المتجر <ArrowUpRight size={12}/></a>
      </div>
    </div>

    <div className="sd-stats">
      <div className="sd-stat"><div className="sd-stat-icon"><Package size={19}/></div><div className="sd-stat-body"><span>منتجات الكتالوج</span><strong>{n(stats.total)}</strong><small>من قاعدة البيانات</small></div></div>
      <div className="sd-stat"><div className="sd-stat-icon"><CheckCircle2 size={19}/></div><div className="sd-stat-body"><span>نشطة للبيع</span><strong>{n(stats.active)}</strong><small>تظهر في المتجر</small></div></div>
      <div className="sd-stat"><div className="sd-stat-icon"><AlertCircle size={19}/></div><div className="sd-stat-body"><span>مخزون منخفض</span><strong>{n(stats.low)}</strong><small>يحتاج إعادة طلب</small></div></div>
      <div className="sd-stat"><div className="sd-stat-icon"><Boxes size={19}/></div><div className="sd-stat-body"><span>نفد المخزون</span><strong>{n(stats.out)}</strong><small>غير متاح للطلب</small></div></div>
      <div className="sd-stat"><div className="sd-stat-icon"><ShoppingBag size={19}/></div><div className="sd-stat-body"><span>طلبات البيع</span><strong>{n(stats.orders)}</strong><small>سجلات حقيقية</small></div></div>
      <div className="sd-stat"><div className="sd-stat-icon"><Eye size={19}/></div><div className="sd-stat-body"><span>تفاعلات 30 يوماً</span><strong>{n(stats.views)}</strong><small>مشاهدات ونقرات مجهولة</small></div></div>
    </div>

    <div className="sd-card"><div className="sd-card-head"><h3>تنبيهات الكتالوج</h3><small>من تقارير المخزون والصلاحية</small></div>
      <div className="sd-alerts">{alertCards.map(([label, value, Icon, bg, color]) => <div className="sd-alert" key={label}>
        <div className="sd-stat-icon" style={{ background: bg, color }}><Icon size={17}/></div><div><b>{n(value)}</b><span>{label}</span></div>
      </div>)}</div>
    </div>

    <div className="sd-grid">
      <div className="sd-card"><div className="sd-card-head"><h3>الأكثر مبيعاً</h3><small>من لوحة الأداء التنفيذية</small></div>
        {topProducts.length ? <div className="sd-card-body"><table className="sd-table"><thead><tr><th>المنتج</th><th>الكمية</th><th>القيمة</th></tr></thead><tbody>
          {topProducts.slice(0, 8).map((p: Row, i: number) => <tr key={i}><td>{p.name || p.product_name || '—'}</td><td className="cat-num">{n(p.quantity ?? p.units ?? 0)}</td><td className="cat-num">{n(p.total ?? p.revenue ?? 0)}</td></tr>)}
        </tbody></table></div> : <div className="sd-empty">لا توجد مبيعات مسجلة بعد لهذه الفترة.</div>}
      </div>
      <div className="sd-card"><div className="sd-card-head"><h3>آخر الطلبات</h3><small>من أوامر البيع</small></div>
        {(data?.orders || []).length ? <div className="sd-card-body"><table className="sd-table"><thead><tr><th>رقم الطلب</th><th>العميل</th><th>الإجمالي</th><th>الحالة</th></tr></thead><tbody>
          {data.orders.slice(0, 8).map((o: Row) => <tr key={o.id}><td dir="ltr">{o.order_no}</td><td>{o.organization_name || '—'}</td><td className="cat-num">{n(o.total)}</td><td><span className={'sd-badge ' + (o.status === 'fulfilled' ? '' : 'warn')}>{o.status}</span></td></tr>)}
        </tbody></table></div> : <div className="sd-empty">لا توجد طلبات بعد.</div>}
      </div>
      <div className="sd-card"><div className="sd-card-head"><h3>قناة المتجر</h3><small>من إعدادات المتجر العام</small></div>
        <div className="sd-card-body">
          <div className="sd-channel">
            <div className="sd-stat-icon" style={{ borderRadius: 12 }}><Store size={22}/></div>
            <div><b>{data?.channel?.name || 'متجر MEDNOVA'}</b><small>{data?.channel?.nameEn || 'MEDNOVA Store'}</small></div>
          </div>
          <table className="sd-table" style={{ marginTop: 12 }}><tbody>
            <tr><td>الرمز</td><td dir="ltr">{data?.channel?.code || 'WEB'}</td></tr>
            <tr><td>العملة</td><td>{data?.channel?.currency || 'YER'}</td></tr>
            <tr><td>اللغة</td><td>{data?.channel?.locale === 'en' ? 'الإنجليزية' : 'العربية'}</td></tr>
            <tr><td>الصفحات المنشورة</td><td>{n((data as any)?.pages?.length || 0)}</td></tr>
          </tbody></table>
        </div>
      </div>
      <div className="sd-card"><div className="sd-card-head"><h3>وصول سريع</h3><small>إلى مساحات العمل</small></div>
        <div className="sd-card-body sd-links">
          {onNavigate && <>
            <button onClick={() => onNavigate('المنتجات والكتالوج')}><Package size={15}/> إدارة المنتجات والكتالوج <ArrowUpRight size={13} style={{ marginInlineStart: 'auto' }}/></button>
            <button onClick={() => onNavigate('المشتريات')}><ShoppingCart size={15}/> المشتريات والموردون <ArrowUpRight size={13} style={{ marginInlineStart: 'auto' }}/></button>
            <button onClick={() => onNavigate('المبيعات والطلبات')}><ShoppingBag size={15}/> المبيعات والطلبات <ArrowUpRight size={13} style={{ marginInlineStart: 'auto' }}/></button>
            <button onClick={() => onNavigate('التقارير والتحليلات')}><TrendingUp size={15}/> التقارير والتحليلات <ArrowUpRight size={13} style={{ marginInlineStart: 'auto' }}/></button>
          </>}
          <a className="sd-btn" href="/store" target="_blank" rel="noopener noreferrer" style={{ width: '100%' }}><Store size={15}/> المتجر العام</a>
        </div>
      </div>
    </div>

    <div className="sd-card"><div className="sd-card-head"><h3>مراجعات العملاء</h3><small>{n(data?.reviews?.length || 0)} مراجعة مسجلة</small></div>
      {(data?.reviews || []).length ? <div className="sd-card-body"><table className="sd-table"><thead><tr><th>المنتج</th><th>التقييم</th><th>الحالة</th><th>التاريخ</th></tr></thead><tbody>
        {data.reviews.slice(0, 8).map((r: Row) => <tr key={r.id}><td>{r.product_name || r.product_id || '—'}</td><td><span className="sd-badge"><Star size={10}/> {Number(r.rating || 0)}</span></td><td>{r.status}</td><td>{String(r.created_at || '').slice(0, 10)}</td></tr>)}
      </tbody></table></div> : <div className="sd-empty">لا توجد مراجعات بعد.</div>}
    </div>

    <div className="sd-note">ملاحظة: الأرقام أعلاه من قاعدة البيانات الفعلية. بيانات التفاعلات مجهولة الهوية ولا تتضمن عناوين IP أو معلومات شخصية.</div>
  </div>;
}

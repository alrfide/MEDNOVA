import React, {useEffect, useMemo, useState} from 'react';
import {
  ArrowRight, BadgeCheck, Banknote, Check, ChevronLeft, CircleCheck, CircleX, Clock3,
  Copy, CreditCard, Loader2, MapPin, Package, Phone, Printer, ReceiptText, ShoppingBag,
  Truck, User,
} from 'lucide-react';
import {apiRequest} from '../api/client.mjs';

type Locale = 'ar' | 'en';
type Props = {
  locale: Locale;
  currency: string;
  orderNo: string;
  token: string;
  onBack: () => void;
  onOpenAccount: () => void;
};

const money = (value: any, currency: string, locale: Locale) => {
  const amount = Number(value || 0);
  try {
    return new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'ar-YE', {
      style: 'currency', currency: currency || 'YER', maximumFractionDigits: 2,
    }).format(amount);
  } catch { return `${amount.toFixed(2)} ${currency || 'YER'}`; }
};

const imageUrl = (value: any) => {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (/^(https?:|data:|\/)/i.test(raw)) return raw;
  return `/${raw.replace(/^\.?\//, '')}`;
};

const STEPS = ['placed', 'confirmed', 'processing', 'shipped', 'delivered'] as const;
const stepMeta: Record<string, {ar: string; en: string; icon: any}> = {
  placed: {ar: 'تم استلام الطلب', en: 'Order placed', icon: ReceiptText},
  confirmed: {ar: 'تم تأكيد الطلب', en: 'Confirmed', icon: BadgeCheck},
  processing: {ar: 'قيد التجهيز', en: 'Processing', icon: Package},
  shipped: {ar: 'تم الشحن', en: 'Shipped', icon: Truck},
  delivered: {ar: 'تم التسليم', en: 'Delivered', icon: CircleCheck},
  cancelled: {ar: 'ملغي', en: 'Cancelled', icon: CircleX},
};
const paymentLabels: Record<string, [string, string]> = {
  cash_on_delivery: ['الدفع عند الاستلام', 'Cash on delivery'],
  bank_transfer: ['تحويل بنكي', 'Bank transfer'],
};
const paymentStatusLabels: Record<string, [string, string]> = {
  unpaid: ['غير مدفوع', 'Unpaid'],
  awaiting_payment: ['بانتظار التحويل', 'Awaiting payment'],
  paid: ['مدفوع', 'Paid'],
  refunded: ['مسترجع', 'Refunded'],
};

export default function StoreOrder({locale, currency, orderNo, token, onBack, onOpenAccount}: Props) {
  const t = (ar: string, en: string) => locale === 'en' ? en : ar;
  const [order, setOrder] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [notice, setNotice] = useState('');

  const load = () => {
    setLoading(true); setError('');
    const query = token ? `?token=${encodeURIComponent(token)}` : '';
    apiRequest(`/api/store/orders/${encodeURIComponent(orderNo)}${query}`)
      .then((data: any) => setOrder(data.order))
      .catch((err: any) => setError(err?.status === 404
        ? t('لم نجد هذا الطلب. تحقق من رقم الطلب أو افتح الرابط المرسل مع التأكيد.', 'Order not found. Check the order number or use the confirmation link.')
        : t('تعذر تحميل الطلب حالياً. حاول مرة أخرى.', 'Could not load the order. Please try again.')))
      .finally(() => setLoading(false));
  };

  useEffect(load, [orderNo, token]); // eslint-disable-line react-hooks/exhaustive-deps

  const cancelled = order?.status === 'cancelled';
  const activeStep = order ? (cancelled ? -1 : STEPS.indexOf(order.status)) : -1;
  const canCancel = Boolean(token && order && ['placed', 'confirmed'].includes(order.status));
  const created = useMemo(() => {
    if (!order?.createdAt) return '';
    try { return new Date(order.createdAt).toLocaleString(locale === 'en' ? 'en-US' : 'ar-YE', {dateStyle: 'medium', timeStyle: 'short'}); }
    catch { return String(order.createdAt); }
  }, [order?.createdAt, locale]);

  const cancelOrder = async () => {
    if (!token || !order) return;
    setCancelling(true); setNotice('');
    try {
      await apiRequest(`/api/store/orders/${encodeURIComponent(order.orderNo)}/cancel`, {method: 'POST', body: {token}});
      setNotice(t('تم إلغاء الطلب.', 'Order cancelled.'));
      load();
    } catch {
      setNotice(t('تعذر إلغاء الطلب — قد يكون قيد التجهيز بالفعل.', 'Could not cancel — the order may already be processing.'));
    } finally { setCancelling(false); }
  };

  const copyLink = async () => {
    try { await navigator.clipboard.writeText(window.location.href); setNotice(t('تم نسخ رابط التتبع.', 'Tracking link copied.')); }
    catch { setNotice(t('انسخ الرابط من شريط العنوان.', 'Copy the link from the address bar.')); }
  };

  if (loading) return <div className="ps-co-shell"><div className="ps-co-loading"><Loader2 className="ps-spin" size={22}/>{t('جارٍ تحميل الطلب…', 'Loading order…')}</div></div>;
  if (error) return <div className="ps-co-shell"><div className="ps-co-missing"><Package size={34}/><b>{error}</b>
    <div className="ps-co-missing-actions"><button type="button" className="ps-primary" onClick={load}>{t('إعادة المحاولة', 'Retry')}</button>
      <button type="button" className="ps-co-ghost" onClick={onOpenAccount}>{t('طلباتي', 'My orders')}</button></div>
  </div></div>;
  if (!order) return null;

  const StatusIcon = stepMeta[order.status]?.icon || Package;
  const bank = order.paymentInstructions;

  return <div className="ps-co-shell ps-order-shell">
    <nav className="ps-breadcrumb" aria-label={t('مسار التنقل', 'Breadcrumb')}>
      <button type="button" onClick={onBack}>{t('المتجر', 'Store')}</button>
      <span aria-hidden="true">/</span>
      <span aria-current="page">{t('تفاصيل الطلب', 'Order details')}</span>
    </nav>

    <section className={'ps-order-hero' + (cancelled ? ' cancelled' : '')}>
      <div className="ps-order-hero-main">
        <span className="ps-order-status-icon"><StatusIcon size={30}/></span>
        <div>
          <span className="ps-co-eyebrow">{t('تأكيد الطلب', 'Order confirmation')}</span>
          <h1>{cancelled ? t('تم إلغاء الطلب', 'Order cancelled') : (locale === 'en' ? stepMeta[order.status]?.en : stepMeta[order.status]?.ar) || t('طلبك', 'Your order')}</h1>
          <p>{cancelled
            ? t('تم إلغاء هذا الطلب ولن يتم شحنه. تواصل مع المبيعات إن كنت بحاجة إلى مساعدة.', 'This order was cancelled and will not be shipped. Contact sales if you need help.')
            : t('شكراً لثقتك بـ MEDNOVA. سنتواصل معك لتأكيد التفاصيل قبل الشحن.', 'Thank you for choosing MEDNOVA. We will contact you to confirm details before dispatch.')}</p>
          <div className="ps-order-meta">
            <span><ReceiptText size={14}/><b dir="ltr">{order.orderNo}</b></span>
            <span><Clock3 size={14}/>{created}</span>
            <span><CreditCard size={14}/>{t(...(paymentLabels[order.paymentMethod] || ['دفع', 'Payment']) as [string, string])}</span>
          </div>
        </div>
      </div>
      <div className="ps-order-total"><span>{t('إجمالي الطلب', 'Order total')}</span><b>{money(order.total, order.currency || currency, locale)}</b>
        <small>{t('شامل التوصيل', 'Delivery included')}</small></div>
    </section>

    {notice && <p className="ps-co-notice" role="status"><BadgeCheck size={15}/>{notice}</p>}

    {!cancelled && <section className="ps-order-progress" aria-label={t('مراحل الطلب', 'Order progress')}>
      {STEPS.map((step, index) => {
        const Icon = stepMeta[step].icon;
        const state = index < activeStep ? 'done' : index === activeStep ? 'current' : 'todo';
        return <div className={'ps-order-step ' + state} key={step}>
          <span className="ps-order-step-icon">{index < activeStep ? <Check size={16}/> : <Icon size={16}/>}</span>
          <b>{locale === 'en' ? stepMeta[step].en : stepMeta[step].ar}</b>
          {index < STEPS.length - 1 && <i aria-hidden="true"/>}
        </div>;
      })}
    </section>}

    <div className="ps-order-grid">
      <section className="ps-co-card ps-order-items">
        <div className="ps-co-card-head"><span className="ps-co-step"><ShoppingBag size={16}/></span><div><h2>{t('أصناف الطلب', 'Order items')}</h2><p>{order.lines?.length || 0} {t('صنف', 'items')}</p></div></div>
        <div className="ps-co-lines">
          {(order.lines || []).map((line: any) => <div className="ps-co-line" key={line.productId + line.sku}>
            <span className="ps-co-line-img">{imageUrl(line.image) ? <img src={imageUrl(line.image)} alt=""/> : <Package size={18}/>}</span>
            <div className="ps-co-line-body"><b>{locale === 'en' && line.nameEn ? line.nameEn : line.name}</b><small dir="ltr">{line.sku}</small>
              <span>{line.quantity} × {money(line.unitPrice, order.currency || currency, locale)}</span></div>
            <b className="ps-co-line-total">{money(line.lineTotal, order.currency || currency, locale)}</b>
          </div>)}
        </div>
        <div className="ps-co-totals">
          <div><span>{t('المجموع الفرعي', 'Subtotal')}</span><b>{money(order.subtotal, order.currency || currency, locale)}</b></div>
          {Number(order.discountTotal) > 0 && <div className="ps-co-discount"><span>{t('الخصم', 'Discount')} {order.couponCode ? `(${order.couponCode})` : ''}</span><b>− {money(order.discountTotal, order.currency || currency, locale)}</b></div>}
          <div><span>{t('التوصيل', 'Delivery')}</span><b>{Number(order.deliveryFee) > 0 ? money(order.deliveryFee, order.currency || currency, locale) : t('مجاني', 'Free')}</b></div>
          <div className="ps-co-grand"><span>{t('الإجمالي', 'Total')}</span><b>{money(order.total, order.currency || currency, locale)}</b></div>
        </div>
      </section>

      <div className="ps-order-side">
        <section className="ps-co-card">
          <div className="ps-co-card-head"><span className="ps-co-step"><MapPin size={16}/></span><div><h2>{t('التوصيل', 'Delivery')}</h2><p>{order.zoneName}</p></div></div>
          <div className="ps-order-info">
            <div><User size={15}/><span>{order.customerName}</span></div>
            <div><Phone size={15}/><span dir="ltr">{order.customerPhone}</span></div>
            {order.customerEmail && <div><ReceiptText size={15}/><span dir="ltr">{order.customerEmail}</span></div>}
            <div><MapPin size={15}/><span>{order.city} — {order.address}</span></div>
            {order.notes && <div className="ps-order-notes"><ReceiptText size={15}/><span>{order.notes}</span></div>}
          </div>
        </section>

        <section className="ps-co-card">
          <div className="ps-co-card-head"><span className="ps-co-step">{order.paymentMethod === 'bank_transfer' ? <CreditCard size={16}/> : <Banknote size={16}/>}</span><div><h2>{t('الدفع', 'Payment')}</h2><p>{t(...(paymentStatusLabels[order.paymentStatus] || ['—', '—']) as [string, string])}</p></div></div>
          {order.paymentMethod === 'bank_transfer' && bank && <div className="ps-co-bank">
            {(bank.bankName || bank.accountNumber || bank.iban) ? <dl>
              {bank.bankName && <><dt>{t('البنك', 'Bank')}</dt><dd>{bank.bankName}</dd></>}
              {bank.accountName && <><dt>{t('اسم الحساب', 'Account name')}</dt><dd>{bank.accountName}</dd></>}
              {bank.accountNumber && <><dt>{t('رقم الحساب', 'Account number')}</dt><dd dir="ltr">{bank.accountNumber}</dd></>}
              {bank.iban && <><dt>{t('الآيبان', 'IBAN')}</dt><dd dir="ltr">{bank.iban}</dd></>}
            </dl> : <p>{t('تواصل مع المبيعات للحصول على بيانات التحويل.', 'Contact sales for transfer details.')}</p>}
            {bank.note && <small>{bank.note}</small>}
          </div>}
          {order.paymentMethod === 'cash_on_delivery' && <p className="ps-order-pay-note"><Banknote size={15}/>{t('جهّز المبلغ نقداً عند الاستلام. سيتصل بك المندوب قبل الوصول.', 'Have the amount ready on delivery. Our courier will call before arriving.')}</p>}
        </section>

        {order.events?.length > 0 && <section className="ps-co-card">
          <div className="ps-co-card-head"><span className="ps-co-step"><Clock3 size={16}/></span><div><h2>{t('سجل الطلب', 'Order timeline')}</h2><p>{t('كل تحديث يظهر هنا.', 'Every update appears here.')}</p></div></div>
          <ol className="ps-order-events">
            {[...order.events].reverse().map((event: any, index: number) => <li key={index}>
              <span className="ps-order-event-dot"/>
              <div><b>{locale === 'en' ? stepMeta[event.status]?.en : stepMeta[event.status]?.ar || event.status}</b>
                <small>{new Date(event.createdAt).toLocaleString(locale === 'en' ? 'en-US' : 'ar-YE', {dateStyle: 'medium', timeStyle: 'short'})}</small>
                {event.note && <p>{event.note}</p>}</div>
            </li>)}
          </ol>
        </section>}
      </div>
    </div>

    <div className="ps-order-actions">
      <button type="button" className="ps-co-place ps-co-place-inline" onClick={onBack}><ArrowRight size={16}/>{t('متابعة التسوق', 'Continue shopping')}</button>
      <button type="button" className="ps-co-ghost" onClick={onOpenAccount}><User size={15}/>{t('طلباتي', 'My orders')}</button>
      <button type="button" className="ps-co-ghost" onClick={() => window.print()}><Printer size={15}/>{t('طباعة', 'Print')}</button>
      {token && <button type="button" className="ps-co-ghost" onClick={() => void copyLink()}><Copy size={15}/>{t('نسخ رابط التتبع', 'Copy tracking link')}</button>}
      {canCancel && <button type="button" className="ps-co-ghost ps-co-danger" disabled={cancelling} onClick={() => void cancelOrder()}>
        {cancelling ? <Loader2 className="ps-spin" size={15}/> : <CircleX size={15}/>}{t('إلغاء الطلب', 'Cancel order')}</button>}
    </div>
  </div>;
}

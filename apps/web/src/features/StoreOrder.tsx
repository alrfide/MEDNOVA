import React, {useEffect, useMemo, useState} from 'react';
import {
  ArrowRight, BadgeCheck, Banknote, Check, ChevronLeft, CircleCheck, CircleX, Clock3,
  Copy, CreditCard, Loader2, MapPin, MessageSquare, Package, Phone, Printer, ReceiptText,
  Send, ShoppingBag, Truck, User,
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
const supportKinds: Record<string, [string, string]> = {
  return: ['إرجاع', 'Return'],
  exchange: ['استبدال', 'Exchange'],
  refund: ['استرداد', 'Refund'],
};
const supportStatuses: Record<string, [string, string]> = {
  open: ['مفتوح', 'Open'],
  in_review: ['قيد المراجعة', 'In review'],
  waiting_customer: ['بانتظار ردك', 'Awaiting your reply'],
  resolved: ['تمت المعالجة', 'Resolved'],
  rejected: ['مرفوض', 'Rejected'],
  closed: ['مغلق', 'Closed'],
};

export default function StoreOrder({locale, currency, orderNo, token, onBack, onOpenAccount}: Props) {
  const t = (ar: string, en: string) => locale === 'en' ? en : ar;
  const [order, setOrder] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [notice, setNotice] = useState('');
  const [cases, setCases] = useState<any[]>([]);
  const [supportForm, setSupportForm] = useState({kind: 'return', reason: ''});
  const [supportBusy, setSupportBusy] = useState(false);
  const [supportError, setSupportError] = useState('');
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [replyBusy, setReplyBusy] = useState('');

  const loadCases = () => {
    const query = token ? `?token=${encodeURIComponent(token)}` : '';
    apiRequest(`/api/store/orders/${encodeURIComponent(orderNo)}/support${query}`)
      .then((data: any) => setCases(Array.isArray(data.items) ? data.items : []))
      .catch(() => setCases([]));
  };

  const load = () => {
    setLoading(true); setError('');
    const query = token ? `?token=${encodeURIComponent(token)}` : '';
    apiRequest(`/api/store/orders/${encodeURIComponent(orderNo)}${query}`)
      .then((data: any) => { setOrder(data.order); loadCases(); })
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

  const createCase = async () => {
    const reason = supportForm.reason.trim();
    if (reason.length < 2) return;
    setSupportBusy(true); setSupportError('');
    try {
      await apiRequest(`/api/store/orders/${encodeURIComponent(orderNo)}/support`, {
        method: 'POST', body: {kind: supportForm.kind, reason, token: token || undefined},
      });
      setSupportForm({kind: 'return', reason: ''});
      setNotice(t('تم إنشاء طلب الخدمة. سيتابع فريق MEDNOVA الحالة هنا.', 'Support request created. MEDNOVA will update its status here.'));
      loadCases();
    } catch (err: any) {
      setSupportError(err?.code === 'SUPPORT_LIMIT_REACHED'
        ? t('لديك طلبات خدمة نشطة كافية لهذا الطلب.', 'This order already has enough active support requests.')
        : t('تعذر إنشاء الطلب. حاول مرة أخرى.', 'Could not create the request. Please try again.'));
    } finally { setSupportBusy(false); }
  };

  const sendReply = async (caseNo: string) => {
    const body = (replyDrafts[caseNo] || '').trim();
    if (!body) return;
    setReplyBusy(caseNo);
    try {
      await apiRequest(`/api/store/support/${encodeURIComponent(caseNo)}/reply`, {
        method: 'POST', body: {body, token: token || undefined},
      });
      setReplyDrafts((current) => ({...current, [caseNo]: ''}));
      setNotice(t('تم إرسال ردك.', 'Your reply was sent.'));
      loadCases();
    } catch { setSupportError(t('تعذر إرسال الرد. حاول مرة أخرى.', 'Could not send your reply. Please try again.')); }
    finally { setReplyBusy(''); }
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
          {(order.lines || []).map((line: any) => <div className="ps-co-line" key={`${line.productId}|${line.variantId || ''}|${line.unitId || ''}|${line.packLabel || ''}|${line.sku || ''}`}>
            <span className="ps-co-line-img">{imageUrl(line.image) ? <img src={imageUrl(line.image)} alt=""/> : <Package size={18}/>}</span>
            <div className="ps-co-line-body"><b>{locale === 'en' && line.nameEn ? line.nameEn : line.name}</b><small dir="ltr">{line.sku}</small>
              {(line.packLabel || line.variantName || line.unitLabel) && <em className="ps-co-pack">{line.packLabel || line.variantName || line.unitLabel}</em>}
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

    <section className="ps-co-card ps-support-card" aria-label={t('خدمة ما بعد البيع', 'After-sales support')}>
      <div className="ps-co-card-head"><span className="ps-co-step"><MessageSquare size={16}/></span><div>
        <h2>{t('خدمة ما بعد البيع', 'After-sales support')}</h2>
        <p>{t('اطلب إرجاعاً أو استبدالاً أو استرداداً مرتبطاً بهذا الطلب وتابع الردود هنا.', 'Request a return, exchange or refund linked to this order and follow replies here.')}</p>
      </div></div>
      <div className="ps-support-form">
        <label className="ps-co-field"><span>{t('نوع الطلب', 'Request type')}</span>
          <select value={supportForm.kind} onChange={(event) => setSupportForm((current) => ({...current, kind: event.target.value}))}>
            {Object.entries(supportKinds).map(([key, pair]) => <option key={key} value={key}>{locale === 'en' ? pair[1] : pair[0]}</option>)}
          </select></label>
        <label className="ps-co-field ps-co-wide"><span>{t('وصف الطلب', 'Describe your request')} *</span>
          <textarea rows={3} maxLength={2000} value={supportForm.reason}
            onChange={(event) => setSupportForm((current) => ({...current, reason: event.target.value}))}
            placeholder={t('اشرح المشكلة أو الأصناف المطلوبة…', 'Explain the issue or the items involved…')}/></label>
        <button type="button" className="ps-co-place ps-co-place-inline" disabled={supportBusy || supportForm.reason.trim().length < 2}
          onClick={() => void createCase()}>
          {supportBusy ? <Loader2 className="ps-spin" size={16}/> : <Send size={16}/>}{t('إرسال الطلب', 'Submit request')}
        </button>
      </div>
      {supportError && <p className="ps-co-error" role="alert">{supportError}</p>}

      <div className="ps-support-cases">
        {cases.length === 0
          ? <p className="ps-support-empty">{t('لا توجد طلبات خدمة لهذا الطلب بعد.', 'No support requests for this order yet.')}</p>
          : cases.map((item: any) => {
            const pair = supportStatuses[item.status] || [item.status, item.status];
            const kindPair = supportKinds[item.kind] || [item.kind, item.kind];
            return <article className={'ps-support-case ' + item.status} key={item.caseNo}>
              <header className="ps-support-case-head">
                <div><b dir="ltr">{item.caseNo}</b><span>{locale === 'en' ? kindPair[1] : kindPair[0]}</span></div>
                <span className={'ps-support-status ' + item.status}>{locale === 'en' ? pair[1] : pair[0]}</span>
              </header>
              <p className="ps-support-reason">{item.reason}</p>
              {item.resolutionNote && <p className="ps-support-resolution"><BadgeCheck size={14}/>{item.resolutionNote}</p>}
              {(item.messages || []).length > 0 && <ol className="ps-support-thread">
                {item.messages.map((message: any) => <li key={message.id} className={'ps-support-message ' + message.authorRole}>
                  <b>{message.authorRole === 'customer'
                    ? t('أنت', 'You')
                    : message.authorRole === 'admin' ? t('فريق MEDNOVA', 'MEDNOVA team') : t('تحديث الحالة', 'Status update')}</b>
                  <p>{message.body}</p>
                  <small>{new Date(message.createdAt).toLocaleString(locale === 'en' ? 'en-US' : 'ar-YE', {dateStyle: 'medium', timeStyle: 'short'})}</small>
                </li>)}
              </ol>}
              {item.status !== 'closed' && <div className="ps-support-reply">
                <textarea rows={2} maxLength={2000} value={replyDrafts[item.caseNo] || ''}
                  placeholder={t('أضف رداً أو معلومة إضافية…', 'Add a reply or extra detail…')}
                  onChange={(event) => setReplyDrafts((current) => ({...current, [item.caseNo]: event.target.value}))}/>
                <button type="button" className="ps-co-ghost" disabled={replyBusy === item.caseNo || !(replyDrafts[item.caseNo] || '').trim()}
                  onClick={() => void sendReply(item.caseNo)}>
                  {replyBusy === item.caseNo ? <Loader2 className="ps-spin" size={14}/> : <Send size={14}/>}{t('إرسال الرد', 'Send reply')}
                </button>
              </div>}
            </article>;
          })}
      </div>
    </section>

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

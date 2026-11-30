import React, {useEffect, useState} from 'react';
import {
  ArrowRight, BadgeCheck, Check, Clock3, Home, Loader2, MapPin, Package, Phone,
  Plus, ReceiptText, RotateCcw, ShieldCheck, ShoppingBag, Star, Trash2, Truck, User, X,
} from 'lucide-react';
import {apiRequest} from '../api/client.mjs';

type Locale = 'ar' | 'en';
type Props = {
  locale: Locale;
  currency: string;
  signedIn: boolean;
  onBack: () => void;
  onOpenOrder: (orderNo: string, token: string) => void;
  onReorder: (lines: any[]) => void;
};

const money = (value: any, currency: string, locale: Locale) => {
  const amount = Number(value || 0);
  try {
    return new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'ar-YE', {
      style: 'currency', currency: currency || 'YER', maximumFractionDigits: 2,
    }).format(amount);
  } catch { return `${amount.toFixed(2)} ${currency || 'YER'}`; }
};

const statusLabels: Record<string, [string, string]> = {
  placed: ['تم استلام الطلب', 'Placed'],
  confirmed: ['مؤكد', 'Confirmed'],
  processing: ['قيد التجهيز', 'Processing'],
  shipped: ['تم الشحن', 'Shipped'],
  delivered: ['تم التسليم', 'Delivered'],
  cancelled: ['ملغي', 'Cancelled'],
};

const emptyAddress = {label: '', recipientName: '', phone: '', zoneCode: '', city: '', address: '', isDefault: false};

export default function StoreAccount({locale, currency, signedIn, onBack, onOpenOrder, onReorder}: Props) {
  const t = (ar: string, en: string) => locale === 'en' ? en : ar;
  const [orders, setOrders] = useState<any[]>([]);
  const [addresses, setAddresses] = useState<any[]>([]);
  const [zones, setZones] = useState<any[]>([]);
  const [loading, setLoading] = useState(signedIn);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'orders' | 'addresses'>('orders');
  const [trackNo, setTrackNo] = useState('');
  const [trackPhone, setTrackPhone] = useState('');
  const [trackBusy, setTrackBusy] = useState(false);
  const [trackError, setTrackError] = useState('');
  const [addressForm, setAddressForm] = useState({...emptyAddress});
  const [addressBusy, setAddressBusy] = useState(false);
  const [addressError, setAddressError] = useState('');
  const [notice, setNotice] = useState('');

  const load = () => {
    if (!signedIn) return;
    setLoading(true); setError('');
    Promise.allSettled([
      apiRequest('/api/store/my-orders?limit=50'),
      apiRequest('/api/store/addresses'),
      apiRequest('/api/store/checkout/options'),
    ]).then(([orderResult, addressResult, optionResult]) => {
      if (orderResult.status === 'fulfilled') setOrders(Array.isArray((orderResult.value as any).items) ? (orderResult.value as any).items : []);
      else setError(t('تعذر تحميل طلباتك. تأكد من تسجيل الدخول بحساب مشترٍ مرتبط بمنشأة.', 'Could not load your orders. Make sure you are signed in as a buyer linked to an organisation.'));
      if (addressResult.status === 'fulfilled') setAddresses(Array.isArray((addressResult.value as any).items) ? (addressResult.value as any).items : []);
      if (optionResult.status === 'fulfilled') setZones(Array.isArray((optionResult.value as any).zones) ? (optionResult.value as any).zones : []);
    }).finally(() => setLoading(false));
  };

  useEffect(load, [signedIn]); // eslint-disable-line react-hooks/exhaustive-deps

  const track = async () => {
    setTrackError(''); setTrackBusy(true);
    try {
      const result: any = await apiRequest('/api/store/orders/lookup', {method: 'POST', body: {orderNo: trackNo.trim(), phone: trackPhone.trim()}});
      onOpenOrder(result.orderNo, result.trackingToken);
    } catch (err: any) {
      setTrackError(err?.status === 404
        ? t('لم نجد طلباً بهذا الرقم وهاتف المستلم.', 'No order matches this number and phone.')
        : t('تعذر البحث عن الطلب. حاول مرة أخرى.', 'Could not look up the order. Try again.'));
    } finally { setTrackBusy(false); }
  };

  const reorder = async (order: any) => {
    try {
      const result: any = await apiRequest(`/api/store/orders/${encodeURIComponent(order.orderNo)}${order.trackingToken ? `?token=${encodeURIComponent(order.trackingToken)}` : ''}`);
      const lines = (result.order?.lines || []).map((line: any) => ({
        productId: line.productId, sku: line.sku, name: line.name, price: line.unitPrice, quantity: line.quantity,
        optionId: line.variantId ? `variant:${line.variantId}` : line.unitId ? `unit:${line.unitId}` : 'base',
        variantId: line.variantId || undefined, variantSku: line.variantSku || undefined,
        variantName: line.variantName || undefined, unitId: line.unitId || undefined,
        unitLabel: line.unitLabel || undefined, packLabel: line.packLabel || undefined,
      }));
      if (lines.length) onReorder(lines);
    } catch {
      setNotice(t('تعذر تجهيز إعادة الطلب. افتح الطلب ثم أضف الأصناف يدوياً.', 'Could not prepare the reorder. Open the order and add items manually.'));
    }
  };

  const addAddress = async () => {
    setAddressError(''); setAddressBusy(true);
    try {
      await apiRequest('/api/store/addresses', {method: 'POST', body: {
        label: addressForm.label.trim(), recipientName: addressForm.recipientName.trim(), phone: addressForm.phone.trim(),
        zoneCode: addressForm.zoneCode, city: addressForm.city.trim(), address: addressForm.address.trim(),
        isDefault: addressForm.isDefault,
      }});
      setAddressForm({...emptyAddress});
      setNotice(t('تم حفظ العنوان.', 'Address saved.'));
      const data: any = await apiRequest('/api/store/addresses');
      setAddresses(Array.isArray(data.items) ? data.items : []);
    } catch (err: any) {
      const code = String(err?.code || '');
      setAddressError(code === 'ADDRESS_LIMIT_REACHED'
        ? t('يمكنك حفظ 10 عناوين كحد أقصى.', 'You can save up to 10 addresses.')
        : code === 'INVALID_PHONE' ? t('رقم الهاتف غير صالح.', 'Invalid phone number.')
          : t('تعذر حفظ العنوان. تحقق من الحقول.', 'Could not save the address. Check the fields.'));
    } finally { setAddressBusy(false); }
  };

  const removeAddress = async (id: string) => {
    if (!window.confirm(t('حذف هذا العنوان؟', 'Delete this address?'))) return;
    try {
      await apiRequest(`/api/store/addresses/${encodeURIComponent(id)}`, {method: 'DELETE'});
      setAddresses((current) => current.filter((item) => item.id !== id));
    } catch { setNotice(t('تعذر حذف العنوان.', 'Could not delete the address.')); }
  };

  const makeDefault = async (id: string) => {
    try {
      await apiRequest(`/api/store/addresses/${encodeURIComponent(id)}/default`, {method: 'POST', body: {}});
      const data: any = await apiRequest('/api/store/addresses');
      setAddresses(Array.isArray(data.items) ? data.items : []);
    } catch { setNotice(t('تعذر تعيين العنوان الافتراضي.', 'Could not set the default address.')); }
  };

  const totalSpent = orders.filter((order) => order.status !== 'cancelled').reduce((sum, order) => sum + Number(order.total || 0), 0);
  const activeOrders = orders.filter((order) => !['delivered', 'cancelled'].includes(order.status)).length;

  if (!signedIn) {
    return <div className="ps-co-shell">
      <nav className="ps-breadcrumb"><button type="button" onClick={onBack}>{t('المتجر', 'Store')}</button><span aria-hidden="true">/</span><span aria-current="page">{t('طلباتي', 'My orders')}</span></nav>
      <header className="ps-co-head"><div><span className="ps-co-eyebrow"><Package size={13}/>{t('متابعة الطلب', 'Order tracking')}</span>
        <h1>{t('تتبع طلبك', 'Track your order')}</h1>
        <p>{t('أدخل رقم الطلب ورقم هاتف المستلم لعرض الحالة والتفاصيل.', 'Enter the order number and recipient phone to see status and details.')}</p></div></header>
      <div className="ps-account-guest">
        <section className="ps-co-card">
          <div className="ps-co-card-head"><span className="ps-co-step"><ReceiptText size={16}/></span><div><h2>{t('طلب كضيف', 'Guest order')}</h2><p>{t('رقم الطلب يبدأ بـ MN- ويظهر في صفحة التأكيد.', 'Order numbers start with MN- and appear on the confirmation page.')}</p></div></div>
          <div className="ps-co-fields">
            <label className="ps-co-field"><span>{t('رقم الطلب', 'Order number')} *</span><input dir="ltr" value={trackNo} onChange={(event) => setTrackNo(event.target.value)} placeholder="MN-261129-XXXXX"/></label>
            <label className="ps-co-field"><span>{t('هاتف المستلم', 'Recipient phone')} *</span><input dir="ltr" inputMode="tel" value={trackPhone} onChange={(event) => setTrackPhone(event.target.value)} placeholder="7XXXXXXXX"/></label>
          </div>
          {trackError && <p className="ps-co-error" role="alert">{trackError}</p>}
          <button type="button" className="ps-co-place" disabled={trackBusy || !trackNo.trim() || !trackPhone.trim()} onClick={() => void track()}>
            {trackBusy ? <Loader2 className="ps-spin" size={17}/> : <Package size={17}/>}{t('عرض الطلب', 'View order')}</button>
        </section>
        <aside className="ps-account-signin">
          <span className="ps-account-signin-icon"><User size={28}/></span>
          <h2>{t('لديك حساب مشترٍ؟', 'Have a buyer account?')}</h2>
          <p>{t('سجّل الدخول لعرض كل طلباتك وعناوينك المحفوظة وإعادة الطلب بضغطة واحدة.', 'Sign in to see all orders, saved addresses and reorder in one click.')}</p>
          <a className="ps-primary" href="/store/login">{t('تسجيل الدخول', 'Sign in')}</a>
          <a className="ps-link" href="/store/register">{t('إنشاء حساب', 'Create account')}</a>
          <small><ShieldCheck size={13}/>{t('جلسة آمنة مرتبطة بمنشأتك', 'Secure session linked to your organisation')}</small>
        </aside>
      </div>
    </div>;
  }

  return <div className="ps-co-shell">
    <nav className="ps-breadcrumb"><button type="button" onClick={onBack}>{t('المتجر', 'Store')}</button><span aria-hidden="true">/</span><span aria-current="page">{t('حسابي', 'My account')}</span></nav>
    <header className="ps-co-head"><div><span className="ps-co-eyebrow"><User size={13}/>{t('حساب المشتري', 'Buyer account')}</span>
      <h1>{t('طلباتي وعناويني', 'My orders & addresses')}</h1>
      <p>{t('تابع طلباتك، أعد الطلب، وأدر عناوين التوصيل المحفوظة.', 'Track orders, reorder, and manage saved delivery addresses.')}</p></div></header>

    {notice && <p className="ps-co-notice" role="status"><BadgeCheck size={15}/>{notice}<button type="button" onClick={() => setNotice('')}><X size={13}/></button></p>}

    <div className="ps-account-stats">
      <div><span className="ps-account-stat-icon"><ShoppingBag size={18}/></span><div><b>{orders.length}</b><small>{t('كل الطلبات', 'All orders')}</small></div></div>
      <div><span className="ps-account-stat-icon"><Truck size={18}/></span><div><b>{activeOrders}</b><small>{t('طلبات نشطة', 'Active orders')}</small></div></div>
      <div><span className="ps-account-stat-icon"><ReceiptText size={18}/></span><div><b>{money(totalSpent, currency, locale)}</b><small>{t('إجمالي المشتريات', 'Total spent')}</small></div></div>
      <div><span className="ps-account-stat-icon"><MapPin size={18}/></span><div><b>{addresses.length}</b><small>{t('عناوين محفوظة', 'Saved addresses')}</small></div></div>
    </div>

    <div className="ps-account-tabs" role="tablist">
      <button type="button" role="tab" aria-selected={tab === 'orders'} className={tab === 'orders' ? 'on' : ''} onClick={() => setTab('orders')}><ShoppingBag size={15}/>{t('الطلبات', 'Orders')} <span>{orders.length}</span></button>
      <button type="button" role="tab" aria-selected={tab === 'addresses'} className={tab === 'addresses' ? 'on' : ''} onClick={() => setTab('addresses')}><MapPin size={15}/>{t('العناوين', 'Addresses')} <span>{addresses.length}</span></button>
    </div>

    {loading ? <div className="ps-co-loading"><Loader2 className="ps-spin" size={22}/>{t('جارٍ تحميل حسابك…', 'Loading your account…')}</div>
      : error ? <div className="ps-co-missing"><User size={32}/><b>{error}</b><button type="button" className="ps-primary" onClick={load}>{t('إعادة المحاولة', 'Retry')}</button></div>
        : tab === 'orders' ? <section className="ps-account-orders">
          {orders.length === 0 ? <div className="ps-co-missing"><ShoppingBag size={32}/><b>{t('لا توجد طلبات بعد', 'No orders yet')}</b>
            <p>{t('ابدأ التسوق من الكتالوج وستظهر طلباتك هنا.', 'Start shopping and your orders will appear here.')}</p>
            <button type="button" className="ps-primary" onClick={onBack}>{t('تصفح المنتجات', 'Browse products')}</button></div>
            : orders.map((order) => {
              const pair = statusLabels[order.status] || [order.status, order.status];
              return <article className={'ps-account-order ' + order.status} key={order.orderNo}>
                <div className="ps-account-order-main">
                  <span className="ps-account-order-icon">{order.status === 'delivered' ? <Check size={18}/> : order.status === 'cancelled' ? <X size={18}/> : <Package size={18}/>}</span>
                  <div>
                    <div className="ps-account-order-top"><b dir="ltr">{order.orderNo}</b><span className={'ps-account-status ' + order.status}>{locale === 'en' ? pair[1] : pair[0]}</span></div>
                    <small><Clock3 size={12}/>{new Date(order.createdAt).toLocaleString(locale === 'en' ? 'en-US' : 'ar-YE', {dateStyle: 'medium', timeStyle: 'short'})} · {order.lineCount} {t('صنف', 'items')} · {order.zoneName}</small>
                  </div>
                </div>
                <div className="ps-account-order-total"><span>{t('الإجمالي', 'Total')}</span><b>{money(order.total, order.currency || currency, locale)}</b></div>
                <div className="ps-account-order-actions">
                  <button type="button" className="ps-co-ghost" onClick={() => onOpenOrder(order.orderNo, order.trackingToken || '')}><ReceiptText size={14}/>{t('عرض', 'View')}</button>
                  <button type="button" className="ps-co-ghost" onClick={() => void reorder(order)}><RotateCcw size={14}/>{t('إعادة الطلب', 'Reorder')}</button>
                </div>
              </article>;
            })}
        </section> : <div className="ps-account-addresses">
          <div className="ps-account-address-grid">
            {addresses.map((address) => <article className={'ps-account-address' + (address.is_default ? ' default' : '')} key={address.id}>
              <div className="ps-account-address-head"><b>{address.label || address.city}</b>{address.is_default && <span><Star size={12}/>{t('افتراضي', 'Default')}</span>}</div>
              <p><User size={13}/>{address.recipient_name}</p>
              <p><Phone size={13}/><span dir="ltr">{address.phone}</span></p>
              <p><MapPin size={13}/>{address.zone_code} — {address.city}، {address.address}</p>
              <div className="ps-account-address-actions">
                {!address.is_default && <button type="button" onClick={() => void makeDefault(address.id)}><Star size={13}/>{t('تعيين افتراضي', 'Set default')}</button>}
                <button type="button" className="danger" onClick={() => void removeAddress(address.id)}><Trash2 size={13}/>{t('حذف', 'Delete')}</button>
              </div>
            </article>)}
            {addresses.length === 0 && <div className="ps-co-missing"><MapPin size={30}/><b>{t('لا توجد عناوين محفوظة', 'No saved addresses')}</b><p>{t('أضف عنواناً ليُملأ تلقائياً في المرة القادمة.', 'Add an address to fill checkout automatically next time.')}</p></div>}
          </div>
          <section className="ps-co-card ps-account-address-form">
            <div className="ps-co-card-head"><span className="ps-co-step"><Plus size={16}/></span><div><h2>{t('إضافة عنوان', 'Add address')}</h2><p>{t('الحد الأقصى 10 عناوين.', 'Up to 10 addresses.')}</p></div></div>
            <div className="ps-co-fields">
              <label className="ps-co-field"><span>{t('اسم العنوان', 'Label')}</span><input maxLength={60} value={addressForm.label} onChange={(event) => setAddressForm((current) => ({...current, label: event.target.value}))} placeholder={t('المنزل، المكتب…', 'Home, office…')}/></label>
              <label className="ps-co-field"><span>{t('اسم المستلم', 'Recipient')} *</span><input maxLength={120} value={addressForm.recipientName} onChange={(event) => setAddressForm((current) => ({...current, recipientName: event.target.value}))}/></label>
              <label className="ps-co-field"><span>{t('الهاتف', 'Phone')} *</span><input dir="ltr" inputMode="tel" maxLength={30} value={addressForm.phone} onChange={(event) => setAddressForm((current) => ({...current, phone: event.target.value}))}/></label>
              <label className="ps-co-field"><span>{t('منطقة التوصيل', 'Delivery zone')} *</span>
                <select value={addressForm.zoneCode} onChange={(event) => setAddressForm((current) => ({...current, zoneCode: event.target.value}))}>
                  <option value="">{t('اختر…', 'Choose…')}</option>
                  {zones.map((zone: any) => <option key={zone.code} value={zone.code}>{locale === 'en' ? (zone.nameEn || zone.name) : zone.name}</option>)}
                </select></label>
              <label className="ps-co-field"><span>{t('المدينة', 'City')} *</span><input maxLength={80} value={addressForm.city} onChange={(event) => setAddressForm((current) => ({...current, city: event.target.value}))}/></label>
              <label className="ps-co-field ps-co-wide"><span>{t('العنوان التفصيلي', 'Detailed address')} *</span><textarea rows={2} maxLength={300} value={addressForm.address} onChange={(event) => setAddressForm((current) => ({...current, address: event.target.value}))}/></label>
              <label className="ps-co-check ps-co-wide"><input type="checkbox" checked={addressForm.isDefault} onChange={(event) => setAddressForm((current) => ({...current, isDefault: event.target.checked}))}/><span>{t('اجعله العنوان الافتراضي', 'Make this the default address')}</span></label>
            </div>
            {addressError && <p className="ps-co-error" role="alert">{addressError}</p>}
            <button type="button" className="ps-co-place" disabled={addressBusy || !addressForm.recipientName.trim() || !addressForm.phone.trim() || !addressForm.zoneCode || !addressForm.city.trim() || addressForm.address.trim().length < 5} onClick={() => void addAddress()}>
              {addressBusy ? <Loader2 className="ps-spin" size={17}/> : <Plus size={17}/>}{t('حفظ العنوان', 'Save address')}</button>
          </section>
        </div>}

    <div className="ps-order-actions">
      <button type="button" className="ps-co-ghost" onClick={onBack}><ArrowRight size={15}/>{t('العودة إلى المتجر', 'Back to store')}</button>
      <a className="ps-co-ghost" href="/"><Home size={15}/>{t('لوحة الحساب', 'Account dashboard')}</a>
    </div>
  </div>;
}

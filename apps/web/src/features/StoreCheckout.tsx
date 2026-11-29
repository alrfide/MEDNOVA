import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  ArrowRight, BadgeCheck, Banknote, Check, ChevronLeft, CreditCard, Loader2, MapPin,
  Package, Phone, ShieldCheck, ShoppingBag, TicketPercent, Truck, User, X,
} from 'lucide-react';
import {apiRequest} from '../api/client.mjs';
import type {CartLine} from '../cart/guestCart.mjs';

type Locale = 'ar' | 'en';
type Props = {
  locale: Locale;
  currency: string;
  channelCode: string;
  cart: CartLine[];
  signedIn: boolean;
  onBack: () => void;
  onPlaced: (orderNo: string, token: string) => void;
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

const errorText = (error: any, locale: Locale) => {
  const code = String(error?.code || error?.message || '');
  const messages: Record<string, [string, string]> = {
    CART_EMPTY: ['سلتك فارغة.', 'Your cart is empty.'],
    PRODUCT_NOT_AVAILABLE: ['أحد الأصناف لم يعد متاحاً. حدّث السلة ثم أعد المحاولة.', 'One of the items is no longer available. Refresh your cart and try again.'],
    PRODUCT_NOT_COMPLIANT: ['أحد الأصناف يتطلب مستندات أو ترخيصاً غير مكتمل، ولا يمكن بيعه عبر المتجر حالياً.', 'One item has incomplete regulatory documents and cannot be sold online yet.'],
    INSUFFICIENT_STOCK: ['الكمية المطلوبة من أحد الأصناف غير متوفرة حالياً.', 'One item does not have enough stock for the requested quantity.'],
    PRICE_NOT_CONFIGURED: ['سعر أحد الأصناف غير مهيأ للبيع. تواصل مع المبيعات.', 'One item has no configured selling price. Please contact sales.'],
    COUPON_INVALID: ['كود الخصم غير صالح أو منتهي الصلاحية.', 'The coupon is invalid or expired.'],
    COUPON_MIN_SUBTOTAL: ['قيمة الطلب أقل من الحد الأدنى لاستخدام كود الخصم.', 'Your subtotal is below the coupon minimum.'],
    DELIVERY_ZONE_REQUIRED: ['اختر منطقة التوصيل.', 'Choose a delivery zone.'],
    DELIVERY_ZONE_INVALID: ['منطقة التوصيل المختارة غير صالحة.', 'The selected delivery zone is invalid.'],
    PAYMENT_METHOD_DISABLED: ['طريقة الدفع المختارة غير متاحة حالياً.', 'The selected payment method is currently unavailable.'],
    INVALID_PHONE: ['أدخل رقم هاتف صحيحاً (أرقام فقط، 6–15 رقماً).', 'Enter a valid phone number (digits only, 6–15).'],
    INVALID_EMAIL: ['أدخل بريداً إلكترونياً صحيحاً أو اتركه فارغاً.', 'Enter a valid email or leave it empty.'],
    INVALID_CHECKOUT: ['تحقق من الحقول المطلوبة ثم أعد المحاولة.', 'Check the required fields and try again.'],
    VARIANT_NOT_AVAILABLE: ['النسخة المختارة لم تعد متاحة. أعد اختيار العبوة.', 'The selected variant is no longer available. Choose another pack.'],
    UNIT_NOT_AVAILABLE: ['وحدة البيع المختارة لم تعد متاحة. أعد اختيار العبوة.', 'The selected sales unit is no longer available. Choose another pack.'],
    CHECKOUT_RATE_LIMITED: ['محاولات كثيرة. انتظر قليلاً ثم أعد المحاولة.', 'Too many attempts. Please wait and try again.'],
    RX_AUTHORIZATION_REQUIRED: ['أحد الأصناف يتطلب وصفة طبية أو تفويضاً معتمداً قبل الشراء.', 'One item requires a prescription or approved authorisation before purchase.'],
    REGISTRATION_INVALID: ['أحد الأصناف لديه تسجيل غير ساري، ولا يمكن بيعه.', 'One item has an invalid registration and cannot be sold.'],
    MANUFACTURER_LICENSE_INVALID: ['ترخيص مصنّع أحد الأصناف غير ساري.', 'One item has an invalid manufacturer licence.'],
    REQUIRED_LEAFLET_MISSING: ['نشرة أحد الأصناف المطلوبة غير متوفرة.', 'A required leaflet for one item is missing.'],
  };
  const pair = messages[code];
  if (pair) return pair[locale === 'en' ? 1 : 0];
  return locale === 'en' ? 'We could not complete the order. Please review the data and try again.' : 'تعذر إتمام الطلب. راجع البيانات وحاول مرة أخرى.';
};

const emptyForm = {
  customerName: '', customerPhone: '', customerEmail: '',
  zoneCode: '', city: '', address: '', notes: '',
  paymentMethod: 'cash_on_delivery',
};

export default function StoreCheckout({locale, currency, channelCode, cart, signedIn, onBack, onPlaced, onOpenAccount}: Props) {
  const t = (ar: string, en: string) => locale === 'en' ? en : ar;
  const [options, setOptions] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [form, setForm] = useState({...emptyForm});
  const [addresses, setAddresses] = useState<any[]>([]);
  const [quote, setQuote] = useState<any>(null);
  const [quoteBusy, setQuoteBusy] = useState(false);
  const [quoteError, setQuoteError] = useState('');
  const [couponInput, setCouponInput] = useState('');
  const [coupon, setCoupon] = useState('');
  const [couponError, setCouponError] = useState('');
  const [placing, setPlacing] = useState(false);
  const [placeError, setPlaceError] = useState('');
  const idemRef = useRef<string>('');

  const newIdem = useCallback(() => {
    const value = typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `co-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    idemRef.current = value;
  }, []);

  useEffect(() => { newIdem(); }, [newIdem]);

  const zones = Array.isArray(options?.zones) ? options.zones : [];
  const methods = (Array.isArray(options?.paymentMethods) ? options.paymentMethods : []).filter((item: any) => item.enabled !== false);
  const selectedZone = zones.find((zone: any) => zone.code === form.zoneCode) || null;
  const selectedMethod = methods.find((method: any) => method.code === form.paymentMethod) || methods[0] || null;
  const bank = selectedMethod?.details || {};
  const totalQty = cart.reduce((sum, line) => sum + Number(line.quantity || 0), 0);
  // Pack identity travels with the line. Client prices never do: the server
  // re-resolves the selected variant/unit before quoting or placing the order.
  const checkoutLines = useMemo(() => cart.map((line) => ({
    productId: line.productId,
    quantity: line.quantity,
    variantId: line.variantId || undefined,
    unitId: line.unitId || undefined,
  })), [cart]);

  useEffect(() => {
    let alive = true;
    setLoading(true); setLoadError('');
    apiRequest(`/api/store/checkout/options?channel=${encodeURIComponent(channelCode)}`)
      .then((data: any) => {
        if (!alive) return;
        setOptions(data);
        const zones = Array.isArray(data.zones) ? data.zones : [];
        const firstZone = zones[0];
        // The store shell's zone selection is a convenience; the server still
        // calculates the authoritative fee and ETA on every quote and order.
        let savedZone = '';
        try { savedZone = localStorage.getItem('mednova_store_zone') || ''; } catch { /* storage disabled */ }
        const preferredZone = zones.find((zone: any) => String(zone.code) === savedZone);
        const firstMethod = (data.paymentMethods || []).find((item: any) => item.enabled !== false);
        setForm((current) => ({
          ...current,
          zoneCode: current.zoneCode || preferredZone?.code || firstZone?.code || '',
          paymentMethod: firstMethod?.code || current.paymentMethod,
        }));
      })
      .catch((error: any) => { if (alive) setLoadError(errorText(error, locale)); })
      .finally(() => { if (alive) setLoading(false); });
    if (signedIn) {
      apiRequest('/api/store/addresses').then((data: any) => { if (alive) setAddresses(Array.isArray(data.items) ? data.items : []); }).catch(() => {});
    }
    return () => { alive = false; };
  }, [channelCode, signedIn, locale]);

  // The server is the only source of totals. A short debounce keeps typing in
  // the address form from flooding the quote endpoint.
  useEffect(() => {
    if (!cart.length || !form.zoneCode) { setQuote(null); return; }
    let alive = true;
    const timer = window.setTimeout(() => {
      setQuoteBusy(true); setQuoteError('');
      apiRequest('/api/store/checkout/quote', {
        method: 'POST',
        body: {
          channelCode,
          zoneCode: form.zoneCode,
          couponCode: coupon || undefined,
          lines: checkoutLines,
        },
      }).then((data: any) => { if (alive) setQuote(data); })
        .catch((error: any) => {
          if (!alive) return;
          if (coupon && String(error?.code || '').startsWith('COUPON')) {
            setCouponError(errorText(error, locale));
            setCoupon('');
            return;
          }
          setQuote(null);
          setQuoteError(errorText(error, locale));
        })
        .finally(() => { if (alive) setQuoteBusy(false); });
    }, 220);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [cart, form.zoneCode, coupon, channelCode, locale]);

  const update = (key: string, value: string) => setForm((current) => ({...current, [key]: value}));
  const applyAddress = (address: any) => {
    setForm((current) => ({
      ...current,
      customerName: address.recipient_name || current.customerName,
      customerPhone: address.phone || current.customerPhone,
      zoneCode: address.zone_code || current.zoneCode,
      city: address.city || current.city,
      address: address.address || current.address,
    }));
  };
  const applyCoupon = () => {
    const code = couponInput.trim().toUpperCase();
    setCouponError('');
    if (!code) { setCoupon(''); return; }
    setCoupon(code);
  };

  const placeOrder = async () => {
    setPlaceError('');
    if (!form.customerName.trim() || form.customerName.trim().length < 2) return setPlaceError(t('أدخل اسم المستلم.', 'Enter the recipient name.'));
    if (!/^\+?\d{6,15}$/.test(form.customerPhone.replace(/[^\d+]/g, ''))) return setPlaceError(t('أدخل رقم هاتف صحيحاً.', 'Enter a valid phone number.'));
    if (!form.zoneCode) return setPlaceError(t('اختر منطقة التوصيل.', 'Choose a delivery zone.'));
    if (!form.city.trim()) return setPlaceError(t('أدخل المدينة.', 'Enter the city.'));
    if (form.address.trim().length < 5) return setPlaceError(t('أدخل عنواناً تفصيلياً (5 أحرف على الأقل).', 'Enter a detailed address (at least 5 characters).'));
    if (!quote) return setPlaceError(t('انتظر احتساب الإجمالي من الخادم.', 'Wait for the server total.'));
    setPlacing(true);
    try {
      const result: any = await apiRequest('/api/store/checkout', {
        method: 'POST',
        headers: {'Idempotency-Key': idemRef.current},
        body: {
          channelCode,
          customerName: form.customerName.trim(),
          customerPhone: form.customerPhone.trim(),
          customerEmail: form.customerEmail.trim(),
          zoneCode: form.zoneCode,
          city: form.city.trim(),
          address: form.address.trim(),
          notes: form.notes.trim(),
          paymentMethod: form.paymentMethod,
          locale,
          couponCode: coupon || undefined,
          lines: checkoutLines,
        },
      });
      onPlaced(result.order.orderNo, result.trackingToken || result.order.trackingToken);
    } catch (error: any) {
      setPlaceError(errorText(error, locale));
      if (String(error?.code || '') === 'IDEMPOTENCY_KEY_REUSED') newIdem();
      setPlacing(false);
    }
  };

  const summaryLines = quote?.lines || cart.map((line) => ({
    productId: line.productId, sku: line.sku, name: line.name,
    variantId: line.variantId, variantSku: line.variantSku, variantName: line.variantName,
    unitId: line.unitId, unitLabel: line.unitLabel, packLabel: line.packLabel,
    image: '', quantity: line.quantity, unitPrice: line.price, lineTotal: line.price * line.quantity,
  }));

  if (loading) {
    return <div className="ps-co-shell"><div className="ps-co-loading"><Loader2 className="ps-spin" size={22}/>{t('جارٍ تحضير صفحة الدفع…', 'Preparing checkout…')}</div></div>;
  }
  if (loadError) {
    return <div className="ps-co-shell"><div className="ps-co-missing"><Package size={34}/><b>{loadError}</b>
      <button type="button" className="ps-primary" onClick={onBack}>{t('العودة إلى المتجر', 'Back to store')}</button></div></div>;
  }
  if (!cart.length) {
    return <div className="ps-co-shell"><div className="ps-co-missing"><ShoppingBag size={36}/>
      <b>{t('سلتك فارغة', 'Your cart is empty')}</b>
      <p>{t('أضف منتجات من الكتالوج ثم عد لإتمام الطلب.', 'Add products from the catalog, then return to checkout.')}</p>
      <button type="button" className="ps-primary" onClick={onBack}>{t('تصفح المنتجات', 'Browse products')}</button>
    </div></div>;
  }

  return <div className="ps-co-shell">
    <nav className="ps-breadcrumb" aria-label={t('مسار التنقل', 'Breadcrumb')}>
      <button type="button" onClick={onBack}>{t('المتجر', 'Store')}</button>
      <span aria-hidden="true">/</span>
      <span aria-current="page">{t('إتمام الطلب', 'Checkout')}</span>
    </nav>

    <header className="ps-co-head">
      <div>
        <span className="ps-co-eyebrow"><ShieldCheck size={13}/>{t('دفع آمن وبيانات محمية', 'Secure checkout')}</span>
        <h1>{t('إتمام الطلب', 'Checkout')}</h1>
        <p>{t('أكمل بيانات التوصيل والدفع، وسيتم تأكيد الأسعار والمخزون من الخادم عند إنشاء الطلب.', 'Complete delivery and payment details; prices and stock are confirmed by the server when the order is placed.')}</p>
      </div>
      {signedIn && <button type="button" className="ps-co-account-link" onClick={onOpenAccount}><User size={15}/>{t('طلباتي وعناويني', 'My orders & addresses')}</button>}
    </header>

    <div className="ps-co-grid">
      <form className="ps-co-form" onSubmit={(event) => { event.preventDefault(); void placeOrder(); }}>
        <section className="ps-co-card">
          <div className="ps-co-card-head"><span className="ps-co-step">1</span><div><h2>{t('بيانات المستلم', 'Recipient details')}</h2><p>{t('نتصل بك لتأكيد الطلب قبل الشحن.', 'We call to confirm the order before dispatch.')}</p></div></div>
          {signedIn && addresses.length > 0 && <div className="ps-co-addresses">
            <span className="ps-co-addresses-label"><MapPin size={13}/>{t('عناوين محفوظة', 'Saved addresses')}</span>
            <div className="ps-co-address-chips">{addresses.map((address) => <button key={address.id} type="button" className="ps-co-address-chip" onClick={() => applyAddress(address)}>
              <b>{address.label || address.city}</b><small>{address.recipient_name} · {address.phone}</small>
            </button>)}</div>
          </div>}
          <div className="ps-co-fields">
            <label className="ps-co-field"><span>{t('الاسم الكامل', 'Full name')} *</span>
              <input autoComplete="name" maxLength={120} value={form.customerName} onChange={(event) => update('customerName', event.target.value)} placeholder={t('مثال: د. أحمد علي', 'e.g. Dr. Ahmed Ali')}/></label>
            <label className="ps-co-field"><span>{t('رقم الهاتف', 'Phone number')} *</span>
              <input dir="ltr" inputMode="tel" autoComplete="tel" maxLength={30} value={form.customerPhone} onChange={(event) => update('customerPhone', event.target.value)} placeholder="7XXXXXXXX"/></label>
            <label className="ps-co-field ps-co-wide"><span>{t('البريد الإلكتروني (اختياري)', 'Email (optional)')}</span>
              <input dir="ltr" type="email" autoComplete="email" maxLength={160} value={form.customerEmail} onChange={(event) => update('customerEmail', event.target.value)} placeholder="name@example.com"/></label>
          </div>
        </section>

        <section className="ps-co-card">
          <div className="ps-co-card-head"><span className="ps-co-step">2</span><div><h2>{t('عنوان التوصيل', 'Delivery address')}</h2><p>{t('نوصل إلى جميع المحافظات عبر شركاء توصيل معتمدين.', 'We deliver to all governorates through approved partners.')}</p></div></div>
          <div className="ps-co-fields">
            <label className="ps-co-field"><span>{t('المحافظة / منطقة التوصيل', 'Governorate / delivery zone')} *</span>
              <select value={form.zoneCode} onChange={(event) => update('zoneCode', event.target.value)} required>
                <option value="">{t('اختر المنطقة…', 'Choose a zone…')}</option>
                {zones.map((zone: any) => <option key={zone.code} value={zone.code}>
                  {locale === 'en' ? (zone.nameEn || zone.name) : zone.name} — {money(zone.fee, currency, locale)}
                </option>)}
              </select></label>
            <label className="ps-co-field"><span>{t('المدينة / المديرية', 'City / district')} *</span>
              <input maxLength={80} value={form.city} onChange={(event) => update('city', event.target.value)} placeholder={t('مثال: صنعاء — السبعين', 'e.g. Sana’a — Al Sabeen')}/></label>
            <label className="ps-co-field ps-co-wide"><span>{t('العنوان التفصيلي', 'Detailed address')} *</span>
              <textarea rows={3} maxLength={300} value={form.address} onChange={(event) => update('address', event.target.value)} placeholder={t('الشارع، أقرب معلم، رقم المبنى…', 'Street, nearest landmark, building number…')}/></label>
            <label className="ps-co-field ps-co-wide"><span>{t('ملاحظات الطلب (اختياري)', 'Order notes (optional)')}</span>
              <textarea rows={2} maxLength={500} value={form.notes} onChange={(event) => update('notes', event.target.value)} placeholder={t('أي تعليمات خاصة بالتسليم أو الفاتورة…', 'Any delivery or invoice instructions…')}/></label>
          </div>
          {selectedZone && <p className="ps-co-eta"><Truck size={14}/>{t('التوصيل المتوقع', 'Estimated delivery')}: {selectedZone.etaMinDays === selectedZone.etaMaxDays
            ? `${selectedZone.etaMinDays} ${t('يوم', 'days')}`
            : `${selectedZone.etaMinDays}–${selectedZone.etaMaxDays} ${t('أيام', 'days')}`}
            {selectedZone.freeOver ? ` · ${t('شحن مجاني فوق', 'Free shipping over')} ${money(selectedZone.freeOver, currency, locale)}` : ''}</p>}
        </section>

        <section className="ps-co-card">
          <div className="ps-co-card-head"><span className="ps-co-step">3</span><div><h2>{t('طريقة الدفع', 'Payment method')}</h2><p>{t('لا نطلب بيانات بطاقة في هذه الصفحة.', 'No card details are requested on this page.')}</p></div></div>
          <div className="ps-co-pay-grid">
            {methods.map((method: any) => <label key={method.code} className={'ps-co-pay' + (form.paymentMethod === method.code ? ' on' : '')}>
              <input type="radio" name="paymentMethod" value={method.code} checked={form.paymentMethod === method.code}
                onChange={() => update('paymentMethod', method.code)}/>
              <span className="ps-co-pay-icon">{method.code === 'bank_transfer' ? <CreditCard size={19}/> : <Banknote size={19}/>}</span>
              <div><b>{locale === 'en' ? (method.nameEn || method.name) : method.name}</b>
                <small>{method.code === 'bank_transfer'
                  ? t('حوّل المبلغ إلى حساب المتجر وأرسل الإيصال.', 'Transfer to the store account and send the receipt.')
                  : t('ادفع نقداً عند استلام الطلب.', 'Pay cash when the order arrives.')}</small></div>
              {form.paymentMethod === method.code && <Check size={16} className="ps-co-pay-check"/>}
            </label>)}
          </div>
          {form.paymentMethod === 'bank_transfer' && <div className="ps-co-bank">
            <b><CreditCard size={15}/>{t('بيانات التحويل', 'Bank transfer details')}</b>
            {(bank.bankName || bank.accountNumber || bank.iban) ? <dl>
              {bank.bankName && <><dt>{t('البنك', 'Bank')}</dt><dd>{bank.bankName}</dd></>}
              {bank.accountName && <><dt>{t('اسم الحساب', 'Account name')}</dt><dd>{bank.accountName}</dd></>}
              {bank.accountNumber && <><dt>{t('رقم الحساب', 'Account number')}</dt><dd dir="ltr">{bank.accountNumber}</dd></>}
              {bank.iban && <><dt>{t('الآيبان', 'IBAN')}</dt><dd dir="ltr">{bank.iban}</dd></>}
            </dl> : <p>{t('ستظهر بيانات التحويل مع تأكيد الطلب، ويمكنك التواصل مع المبيعات لإرسالها فوراً.', 'Transfer details appear with the order confirmation; contact sales to receive them immediately.')}</p>}
            {bank.note && <small>{bank.note}</small>}
          </div>}
        </section>

        <section className="ps-co-card">
          <div className="ps-co-card-head"><span className="ps-co-step">4</span><div><h2>{t('كود الخصم', 'Coupon')}</h2><p>{t('أدخل الكود ثم اضغط تطبيق ليُحتسب من الخادم.', 'Enter a code and apply it; the discount is calculated server-side.')}</p></div></div>
          <div className="ps-co-coupon">
            <div className="ps-co-coupon-row">
              <span className="ps-co-coupon-icon"><TicketPercent size={17}/></span>
              <input dir="ltr" maxLength={40} value={couponInput} onChange={(event) => setCouponInput(event.target.value.toUpperCase())} placeholder="WELCOME10"/>
              {coupon ? <button type="button" className="ps-co-coupon-remove" onClick={() => { setCoupon(''); setCouponInput(''); setCouponError(''); }}><X size={14}/>{t('إزالة', 'Remove')}</button>
                : <button type="button" className="ps-co-coupon-apply" onClick={applyCoupon}>{t('تطبيق', 'Apply')}</button>}
            </div>
            {couponError && <p className="ps-co-error" role="alert">{couponError}</p>}
            {quote?.coupon && <p className="ps-co-coupon-ok"><BadgeCheck size={14}/>{t('تم تطبيق الخصم', 'Coupon applied')}: {quote.coupon.code}</p>}
          </div>
        </section>

        {placeError && <p className="ps-co-error ps-co-error-box" role="alert">{placeError}</p>}
      </form>

      <aside className="ps-co-summary" aria-label={t('ملخص الطلب', 'Order summary')}>
        <div className="ps-co-summary-head"><h2><ShoppingBag size={17}/>{t('ملخص الطلب', 'Order summary')}</h2><span>{totalQty} {t('قطعة', 'items')}</span></div>
        <div className="ps-co-lines">
          {summaryLines.map((line: any) => <div className="ps-co-line" key={`${line.productId}|${line.variantId || ''}|${line.unitId || ''}|${line.packLabel || ''}|${line.sku || ''}`}>
            <span className="ps-co-line-img">{imageUrl(line.image) ? <img src={imageUrl(line.image)} alt=""/> : <Package size={18}/>}</span>
            <div className="ps-co-line-body"><b>{locale === 'en' && line.nameEn ? line.nameEn : line.name}</b><small dir="ltr">{line.sku}</small>
              {(line.packLabel || line.variantName || line.unitLabel) && <em className="ps-co-pack">{line.packLabel || line.variantName || line.unitLabel}</em>}
              <span>{line.quantity} × {money(line.unitPrice, currency, locale)}</span></div>
            <b className="ps-co-line-total">{money(line.lineTotal, currency, locale)}</b>
          </div>)}
        </div>
        <div className="ps-co-totals">
          <div><span>{t('المجموع الفرعي', 'Subtotal')}</span><b>{money(quote?.subtotal ?? 0, currency, locale)}</b></div>
          {Number(quote?.discountTotal || 0) > 0 && <div className="ps-co-discount"><span>{t('الخصم', 'Discount')}</span><b>− {money(quote.discountTotal, currency, locale)}</b></div>}
          <div><span>{t('التوصيل', 'Delivery')}</span><b>{quote ? (Number(quote.deliveryFee) > 0 ? money(quote.deliveryFee, currency, locale) : t('مجاني', 'Free')) : '—'}</b></div>
          <div className="ps-co-grand"><span>{t('الإجمالي', 'Total')}</span><b>{quote ? money(quote.total, currency, locale) : '—'}</b></div>
        </div>
        {quoteBusy && <p className="ps-co-quote-status"><Loader2 className="ps-spin" size={14}/>{t('جارٍ احتساب الإجمالي…', 'Recalculating…')}</p>}
        {quoteError && <p className="ps-co-error" role="alert">{quoteError}</p>}
        <button type="button" className="ps-co-place" disabled={placing || !quote || quoteBusy} onClick={() => void placeOrder()}>
          {placing ? <><Loader2 className="ps-spin" size={17}/>{t('جارٍ إنشاء الطلب…', 'Placing order…')}</> : <>{t('تأكيد الطلب', 'Place order')}<ChevronLeft size={17}/></>}
        </button>
        <p className="ps-co-terms">{t('بالضغط على تأكيد الطلب أنت توافق على سياسة البيع والاستبدال، وتقر بصحة بيانات التوصيل.', 'By placing the order you accept the sales and returns policy and confirm the delivery details.')}</p>
        <ul className="ps-co-trust">
          <li><ShieldCheck size={14}/>{t('أسعار ومخزون مؤكدان من الخادم', 'Server-confirmed prices and stock')}</li>
          <li><Phone size={14}/>{t('تأكيد هاتفي قبل الشحن', 'Phone confirmation before dispatch')}</li>
          <li><Truck size={14}/>{t('تتبع الطلب برقم الطلب', 'Track your order by number')}</li>
        </ul>
        <button type="button" className="ps-co-back" onClick={onBack}><ArrowRight size={14}/>{t('العودة إلى المتجر', 'Back to store')}</button>
      </aside>
    </div>
  </div>;
}

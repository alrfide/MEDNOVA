import React, {useEffect, useState} from 'react';
import {CreditCard, Plus, RefreshCw} from 'lucide-react';
import {apiRequest} from '../api/client.mjs';
import {
  clampQuantity, consumeGuestCartIntoBuyerCart, loadBuyerCart, mergeCartLines, saveBuyerCart,
  cartLineKey, updateCartLineByKey, removeCartLineByKey,
} from '../cart/guestCart.mjs';
import type {CartLine} from '../cart/guestCart.mjs';

export default function BuyerStoreWorkspace({notify}:{notify:(s:string)=>void}) {
  const [srv, setSrv] = useState<any>(null);
  const [failed, setFailed] = useState('');
  const [cart, setCart] = useState<CartLine[]>(() => loadBuyerCart());
  const [whId, setWhId] = useState('');
  const [orders, setOrders] = useState<any[]>([]);
  const [methods, setMethods] = useState<any[]>([]);
  const [paymentOrderId, setPaymentOrderId] = useState('');
  const [payment, setPayment] = useState<any>(null);
  const [payBusy, setPayBusy] = useState(false);

  const refreshPayment = async (orderId: string) => {
    if (!orderId) return;
    const data: any = await apiRequest(`/api/account/orders/${encodeURIComponent(orderId)}/payment`);
    setPayment(data);
  };

  const load = async () => {
    try {
      const [cat, whs, ord, pay] = await Promise.all([
        apiRequest('/api/db/store/catalog'),
        apiRequest('/api/db/store/checkout/warehouses'),
        apiRequest('/api/db/store/orders').catch(() => ({ items: [] })),
        apiRequest('/api/store/payment-methods').catch(() => ({ items: [] })),
      ]);
      const warehouses = whs.items || [];
      setSrv({items: cat.items || [], organizationId: cat.organizationId, warehouses});
      setWhId((current) => current || warehouses[0]?.id || '');
      setOrders(Array.isArray(ord.items) ? ord.items : []);
      setMethods(Array.isArray(pay.items) ? pay.items : []);
      const first = ord.items?.[0]?.id;
      setPaymentOrderId((current) => current || first || '');
      if (first) await refreshPayment(first).catch(() => {});
    } catch (error: any) {
      setFailed(error?.message || 'error');
    }
  };

  useEffect(() => {
    // A guest cart created before login is merged in here (and in the auth callback).
    setCart(consumeGuestCartIntoBuyerCart());
    void load();
  }, []);
  useEffect(() => { saveBuyerCart(cart); }, [cart]);

  const checkout = async () => {
    const lines = cart.filter((line) => line.quantity > 0)
      .map((line) => ({
        productId: line.productId, enteredQuantity: line.quantity,
        variantId: line.variantId || undefined, unitId: line.unitId || undefined,
      }));
    if (!lines.length) { notify('السلة فارغة'); return; }
    try {
      const response: any = await apiRequest('/api/db/store/orders', {method: 'POST', body: {warehouseId: whId, lines}});
      setCart([]);
      setPaymentOrderId(response.order.id);
      setOrders((current) => [{...response.order, payment_status: 'unpaid'}, ...current]);
      await refreshPayment(response.order.id);
      notify('تم إنشاء طلبك على الخادم برقم ' + response.order.order_no + ' — اختر طريقة الدفع أدناه');
    } catch {
      notify('تعذر إنشاء الطلب — تحقق من ربط حسابك بمنشأتك والمخزون');
    }
  };

  const startPayment = async (providerCode: string) => {
    if (!paymentOrderId || payBusy) return;
    setPayBusy(true);
    try {
      const result: any = await apiRequest(`/api/account/orders/${encodeURIComponent(paymentOrderId)}/payments`,
        {method: 'POST', body: {providerCode}});
      await refreshPayment(paymentOrderId);
      if (result.checkoutUrl) {
        notify('سيتم فتح صفحة الدفع الآمنة');
        window.location.assign(result.checkoutUrl);
      } else {
        notify(providerCode === 'bank_transfer' ? 'تم توليد تعليمات التحويل — أرفق رقم الطلب' : 'تم بدء الدفع');
      }
    } catch (error: any) {
      notify('تعذر بدء الدفع: ' + (error?.message || 'error'));
    } finally { setPayBusy(false); }
  };

  if (failed) return <section className="card workspace"><div className="section-head"><div><h2>متجر المنشأة</h2><p>تعذر تحميل كتالوج الخادم. إذا لم يربط المدير حسابك بمنشأتك بعد، تواصل معه — الأسعار والطلبات الحقيقية تعمل من الخادم فقط.</p></div><button className="primary" onClick={() => { setFailed(''); void load(); }}>إعادة المحاولة</button></div></section>;
  if (!srv) return <section className="card workspace"><p className="muted">جارٍ تحميل كتالوج منشأتك بأسعارها الخاصة…</p></section>;

  const cartLines = cart.map((line) => {
    const product = srv.items.find((item: any) => item.id === line.productId);
    return {...line, product, name: product?.name || line.name, price: product?.price ?? line.price, sku: product?.sku || line.sku};
  }).filter((line) => line.product);
  const cartTotal = cartLines.reduce((sum: number, line) => sum + Number(line.price || 0) * line.quantity, 0);

  return <>
    <section className="card catalog"><div className="section-head"><div><h2>كتالوج منشأتك — أسعارك الخاصة</h2><p>الأسعار محسوبة من الخادم لمنشأتك (تشمل عروضك عند إنشاء الطلب)، والتوفر هو الرصيد الفعلي ناقص المحجوز.</p></div><span className="badge">متجر الخادم</span></div>
      <div className="product-grid">{srv.items.map((item: any) => <div className="product card" key={item.id}>
        <div className="product-symbol"><Plus size={27}/></div><span className="badge">{item.category || 'عام'}</span><h3>{item.name}</h3>
        <small>رمز: {item.sku} — متاح: {Number(item.available).toLocaleString('ar')}</small>
        <div className="product-bottom"><b>{item.price === null ? 'السعر عند الطلب' : Number(item.price).toFixed(2) + ' ر.ي'}</b>
          <button className="add" disabled={Number(item.available) <= 0} aria-label={`أضف ${item.name}`}
            onClick={() => setCart((current) => mergeCartLines(current, [{productId: item.id, sku: item.sku, name: item.name, price: item.price, quantity: 1}]))}><Plus size={16}/></button>
        </div>
      </div>)}</div>
    </section>
    {cartLines.length > 0 && <section className="card cart-panel"><div className="section-head"><div><h2>سلة المنشأة</h2><p>طلب حقيقي يدخل دورة المبيعات: تأكيد وحجز مخزون ثم صرف.</p></div>
      <label>مستودع الصرف<select value={whId} onChange={(event) => setWhId(event.target.value)}>{srv.warehouses.map((warehouse: any) => <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>)}</select></label>
      <button className="primary" onClick={() => void checkout()}>إرسال الطلب للخادم</button></div>
      <div className="cart-lines">{cartLines.map((line) => {
        const lineKey = cartLineKey(line);
        return <div className="cart-line" key={lineKey}>
          <span>{line.name}{(line.packLabel || line.unitLabel || line.variantName) && <em className="cart-pack">{line.packLabel || line.unitLabel || line.variantName}</em>}</span>
          <span>{line.quantity} × {Number(line.price || 0).toFixed(2)} ر.ي</span>
          <button className="ghost" aria-label="تقليل الكمية" onClick={() => setCart((current) => updateCartLineByKey(current, lineKey, line.quantity - 1))}>−</button>
          <button className="add" aria-label="زيادة الكمية" disabled={line.quantity >= 9999}
            onClick={() => setCart((current) => updateCartLineByKey(current, lineKey, clampQuantity(line.quantity + 1)))}>+</button>
          <button className="ghost" aria-label="حذف الصنف" onClick={() => setCart((current) => removeCartLineByKey(current, lineKey))}>×</button>
        </div>;
      })}</div>
      <div className="cart-total">الإجمالي قبل عروض الخادم: <b>{cartTotal.toFixed(2)} ر.ي</b></div>
    </section>}
    <section className="card payment-panel"><div className="section-head"><div><h2>الدفع وحالة الطلب</h2>
      <p>المبالغ تُحسب على الخادم من الطلب نفسه؛ لا تُرسل بيانات بطاقة إلى قاعدة البيانات.</p></div>
      <button className="ghost" onClick={() => void refreshPayment(paymentOrderId).catch(() => {})}><RefreshCw size={14}/> تحديث الحالة</button></div>
      {orders.length > 0 && <label>الطلب
        <select value={paymentOrderId} onChange={(event) => { setPaymentOrderId(event.target.value); void refreshPayment(event.target.value).catch(() => {}); }}>
          {orders.map((order: any) => <option key={order.id} value={order.id}>{order.order_no} — {order.payment_status || 'unpaid'}</option>)}
        </select></label>}
      {!paymentOrderId ? <p className="muted">أنشئ طلباً أولاً ليظهر ملخص الدفع.</p> : <>
        <div className="payment-status"><CreditCard size={17}/>
          <span>حالة الدفع:</span><b>{payment?.order?.payment_status || 'unpaid'}</b>
          {(payment?.attempts || []).length > 0 && <small>آخر محاولة: {payment.attempts[0].status}</small>}</div>
        <div className="payment-methods">{methods.map((method: any) => <div className="payment-method" key={method.code}>
          <div><b>{method.name}</b><small>{method.kind === 'stripe' ? 'اختبار' : 'تحويل بنكي'}</small></div>
          <button className="primary" disabled={payBusy || payment?.order?.payment_status === 'paid'} onClick={() => void startPayment(method.code)}>
            {method.kind === 'stripe' ? 'الدفع بسرايب' : 'إنشاء تعليمات التحويل'}</button>
          {method.kind === 'bank_transfer' && (method.instructionsAr || method.iban) && <div className="payment-instructions" dir="ltr">
            <span>{method.bank} {method.accountName}</span><span>{method.iban}</span><small>{method.instructionsAr || method.instructionsEn}</small>
          </div>}
        </div>)}</div>
      </>}
    </section>
  </>;
}

import React, {useEffect, useState} from 'react';
import {Plus} from 'lucide-react';
import {apiRequest} from '../api/client.mjs';
import {
  clampQuantity, consumeGuestCartIntoBuyerCart, loadBuyerCart, mergeCartLines, saveBuyerCart,
  updateCartQuantity, removeCartLine,
} from '../cart/guestCart.mjs';
import type {CartLine} from '../cart/guestCart.mjs';

export default function BuyerStoreWorkspace({notify}:{notify:(s:string)=>void}) {
  const [srv, setSrv] = useState<any>(null);
  const [failed, setFailed] = useState('');
  const [cart, setCart] = useState<CartLine[]>(() => loadBuyerCart());
  const [whId, setWhId] = useState('');

  const load = async () => {
    try {
      const [cat, whs] = await Promise.all([
        apiRequest('/api/db/store/catalog'),
        apiRequest('/api/db/store/checkout/warehouses'),
      ]);
      const warehouses = whs.items || [];
      setSrv({items: cat.items || [], organizationId: cat.organizationId, warehouses});
      setWhId((current) => current || warehouses[0]?.id || '');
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
      .map((line) => ({productId: line.productId, enteredQuantity: line.quantity}));
    if (!lines.length) { notify('السلة فارغة'); return; }
    try {
      const response: any = await apiRequest('/api/db/store/orders', {method: 'POST', body: {warehouseId: whId, lines}});
      setCart([]);
      notify('تم إنشاء طلبك على الخادم برقم ' + response.order.order_no + ' — بانتظار تأكيد المبيعات');
    } catch {
      notify('تعذر إنشاء الطلب — تحقق من ربط حسابك بمنشأتك والمخزون');
    }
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
      <div className="cart-lines">{cartLines.map((line) => <div className="cart-line" key={line.productId}>
        <span>{line.name}</span><span>{line.quantity} × {Number(line.price || 0).toFixed(2)} ر.ي</span>
        <button className="ghost" aria-label="تقليل الكمية" onClick={() => setCart((current) => updateCartQuantity(current, line.productId, line.quantity - 1))}>−</button>
        <button className="add" aria-label="زيادة الكمية" disabled={line.quantity >= 9999}
          onClick={() => setCart((current) => updateCartQuantity(current, line.productId, clampQuantity(line.quantity + 1)))}>+</button>
        <button className="ghost" aria-label="حذف الصنف" onClick={() => setCart((current) => removeCartLine(current, line.productId))}>×</button>
      </div>)}</div>
      <div className="cart-total">الإجمالي قبل عروض الخادم: <b>{cartTotal.toFixed(2)} ر.ي</b></div>
    </section>}
  </>;
}

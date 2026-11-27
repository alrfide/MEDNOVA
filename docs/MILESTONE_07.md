# MEDNOVA Milestone 07 — Sales Orders & Fulfillment (Local Demo)

## Implemented in this milestone
- Shared demo orders from the buyer's cart are visible in sales/admin/warehouse workflow views through local browser storage.
- Order status flow: `طلب تجريبي جديد` → `تم اعتماد الطلب` → `قيد التجهيز` → `تم صرفه` → `تم تسليمه`.
- Orders may be cancelled before dispatch; dispatched orders cannot be cancelled through this workflow.
- Dispatch checks aggregate available demo stock for each SKU before changing stock.
- Dispatch decrements stock across demo warehouse rows, creates issue movement records, and updates order status. Repeated dispatch is blocked by the status guard and by the action UI.
- Status changes persist to `mednova_demo_orders`; inventory updates persist to `mednova_demo_stock`; movements persist to `mednova_demo_movements`.
- Workflow view is wired to Admin (sales/orders), Sales (sales orders), and Warehouse (prepare/issue orders) navigation.

## Demo constraints
- Browser LocalStorage only; not a server/database transaction.
- Stock availability is summed across demo warehouses; issue decrements warehouse rows in order. There is no picking warehouse selection yet.
- Orders are not authenticated or isolated per customer. Price/stock values are sample data.
- No invoice, payment, shipping provider, or production audit integration.
- Do not use for real commercial operations.

## Manual verification scenarios
1. Switch to buyer, add products, create a demo order.
2. Switch to admin > sales/orders or sales > sales orders; order should appear.
3. Approve → start preparing → dispatch. Stock should decrease and issue movements should be recorded.
4. After dispatch, confirm delivery; no dispatch action should remain.
5. Create another order with quantity exceeding stock; dispatch should be blocked.
6. Cancel a new or preparing order; it should not change stock.

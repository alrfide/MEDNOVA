const round = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const positive = n => Number.isFinite(Number(n)) && Number(n) > 0;

/**
 * Build and validate a double-entry journal. Every entry must have at least
 * two lines, exactly one side per line, positive totals and balanced debit/credit.
 */
export function buildJournal({ sourceType, sourceId, date = new Date().toISOString(), description, lines,
  voucherType, reference, currency, exchangeRate, notes }) {
  if (!sourceType || !sourceId || !description || !Array.isArray(lines) || lines.length < 2) throw new Error('JOURNAL_SOURCE_INVALID');
  const normalized = lines.map(l => ({
    accountCode: String(l.accountCode),
    debit: round(l.debit || 0),
    credit: round(l.credit || 0),
    memo: l.memo || '',
    costCenterId: l.costCenterId || null,
  }));
  if (normalized.some(l => !l.accountCode || l.debit < 0 || l.credit < 0 || (l.debit > 0) === (l.credit > 0))) throw new Error('JOURNAL_LINE_INVALID');
  const debit = round(normalized.reduce((s, l) => s + l.debit, 0));
  const credit = round(normalized.reduce((s, l) => s + l.credit, 0));
  if (debit <= 0 || debit !== credit) throw new Error('JOURNAL_UNBALANCED');
  return {
    sourceType, sourceId, date, description, lines: normalized, totalDebit: debit, totalCredit: credit,
    voucherType: voucherType || 'auto', reference: reference || null, currency: currency || 'YER',
    exchangeRate: exchangeRate || 1, notes: notes || null,
  };
}

const cashAccount = method => (method === 'bank' ? '1010' : '1000');

/**
 * Goods receipt: inventory in, goods-received-not-invoiced (GRNI) out.
 * The supplier invoice later clears GRNI against payables, so inventory is
 * never debited twice for the same purchase.
 */
export const purchaseReceiptJournal = x => {
  const amount = round(x.lines.reduce((s, l) => s + Number(l.quantity) * Number(l.unitCost), 0));
  if (!positive(amount)) return null;
  return buildJournal({
    sourceType: 'purchase_receipt', sourceId: x.purchaseOrderId,
    description: `إثبات استلام مشتريات ${x.purchaseOrderId}`,
    lines: [
      { accountCode: '1200', debit: amount, memo: 'زيادة المخزون' },
      { accountCode: '2100', credit: amount, memo: 'بضاعة مستلمة غير مفوترة' },
    ],
  });
};

/** Supplier invoice: clears GRNI and creates the payable. */
export const supplierInvoiceJournal = x => {
  if (!positive(x.amount)) throw new Error('PURCHASE_AMOUNT_INVALID');
  return buildJournal({
    sourceType: 'purchase_invoice', sourceId: x.invoiceId,
    description: `فاتورة مشتريات ${x.invoiceId}`,
    lines: [
      { accountCode: '2100', debit: x.amount, memo: 'إقفال بضاعة مستلمة غير مفوترة' },
      { accountCode: '2000', credit: x.amount, memo: 'ذمم المورد' },
    ],
  });
};

/** Purchase return: reduce the payable and the inventory at batch cost. */
export const purchaseReturnJournal = x => {
  const amount = round(x.amount || 0);
  if (!positive(amount)) return null;
  return buildJournal({
    sourceType: 'purchase_return', sourceId: x.returnId,
    description: `مرتجع مشتريات ${x.returnId}`,
    lines: [
      { accountCode: '2000', debit: amount, memo: 'تخفيض ذمم المورد' },
      { accountCode: '1200', credit: amount, memo: 'تخفيض المخزون' },
    ],
  });
};

/** Sales invoice: receivable in, revenue out. */
export const salesInvoiceJournal = x => {
  if (!positive(x.total)) throw new Error('INVOICE_AMOUNT_INVALID');
  return buildJournal({
    sourceType: 'sales_invoice', sourceId: x.invoiceId, date: x.date || new Date().toISOString(),
    description: `فاتورة مبيعات ${x.invoiceId}`,
    lines: [
      { accountCode: '1100', debit: x.total, memo: 'ذمم العملاء' },
      { accountCode: '4000', credit: x.total, memo: 'إيرادات المبيعات' },
    ],
  });
};

/** Sales return: reverse revenue and receivable at the invoiced price. */
export const salesReturnJournal = x => {
  const amount = round(x.amount || 0);
  if (!positive(amount)) return null;
  return buildJournal({
    sourceType: 'sales_return', sourceId: x.returnId,
    description: `مرتجع مبيعات ${x.returnId}`,
    lines: [
      { accountCode: '4100', debit: amount, memo: 'مردودات المبيعات' },
      { accountCode: '1100', credit: amount, memo: 'تخفيض ذمم العملاء' },
    ],
  });
};

/** Sales return cost: put the batch cost back into inventory. */
export const salesReturnCostJournal = x => {
  const cost = round(x.cost || 0);
  if (!positive(cost)) return null;
  return buildJournal({
    sourceType: 'sales_return_cost', sourceId: x.returnId,
    description: `تكلفة مرتجع مبيعات ${x.returnId}`,
    lines: [
      { accountCode: '1200', debit: cost, memo: 'إرجاع تكلفة إلى المخزون' },
      { accountCode: '5000', credit: cost, memo: 'تخفيض تكلفة البضاعة المباعة' },
    ],
  });
};

/** Cost of goods sold at fulfilment, valued from the batches actually issued. */
export const salesCostJournal = x => {
  const cost = round(x.allocations.reduce((s, l) => s + Number(l.quantity) * Number(l.unitCost), 0));
  if (!positive(cost)) return null;
  return buildJournal({
    sourceType: 'sales_fulfillment', sourceId: x.salesOrderId,
    description: `تكلفة بضاعة مباعة ${x.salesOrderId}`,
    lines: [
      { accountCode: '5000', debit: cost, memo: 'تكلفة البضاعة المباعة' },
      { accountCode: '1200', credit: cost, memo: 'تخفيض المخزون' },
    ],
  });
};

/** Customer collection: cash/bank in, receivable out. */
export const customerPaymentJournal = x => {
  if (!positive(x.amount)) throw new Error('PAYMENT_AMOUNT_INVALID');
  return buildJournal({
    sourceType: 'customer_payment', sourceId: x.paymentId,
    description: `تحصيل العميل ${x.paymentId}`,
    lines: [
      { accountCode: cashAccount(x.method), debit: x.amount, memo: 'استلام دفعة' },
      { accountCode: '1100', credit: x.amount, memo: 'تخفيض ذمم العملاء' },
    ],
  });
};

/** Supplier payment: payable in, cash/bank out. */
export const supplierPaymentJournal = x => {
  if (!positive(x.amount)) throw new Error('SUPPLIER_PAYMENT_INVALID');
  return buildJournal({
    sourceType: 'supplier_payment', sourceId: x.paymentId,
    description: `سداد مورد ${x.paymentId}`,
    lines: [
      { accountCode: '2000', debit: x.amount, memo: 'تخفيض ذمم المورد' },
      { accountCode: cashAccount(x.method), credit: x.amount, memo: 'صرف دفعة' },
    ],
  });
};

/** Pick the correct payment journal from the invoice type. */
export const paymentJournalForInvoice = ({ invoiceType, ...payment }) =>
  invoiceType === 'purchase' ? supplierPaymentJournal(payment) : customerPaymentJournal(payment);

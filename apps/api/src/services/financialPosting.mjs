const round = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const positive = n => Number.isFinite(Number(n)) && Number(n) > 0;

/**
 * Build and validate a double-entry journal. Every entry must have at least
 * two lines, exactly one side per line, positive totals and balanced debit/credit.
 * Lines may also carry a foreign amount (`currency`, `foreignDebit`,
 * `foreignCredit`) and a rate; the base amount is derived from the foreign
 * amount when it is not supplied, so both ledgers stay balanced.
 */
export function buildJournal({ sourceType, sourceId, date = new Date().toISOString(), description, lines,
  voucherType, reference, currency, exchangeRate, notes, branchId }) {
  if (!sourceType || !sourceId || !description || !Array.isArray(lines) || lines.length < 2) throw new Error('JOURNAL_SOURCE_INVALID');
  const entryCurrency = currency || 'YER';
  const entryRate = Number(exchangeRate || 1);
  const normalized = lines.map(raw => {
    const lineCurrency = raw.currency || (Number(raw.foreignDebit || 0) || Number(raw.foreignCredit || 0) ? entryCurrency : null);
    const rate = Number(raw.exchangeRate || entryRate);
    let foreignDebit = Number(raw.foreignDebit || 0);
    let foreignCredit = Number(raw.foreignCredit || 0);
    let debit = round(raw.debit || 0);
    let credit = round(raw.credit || 0);
    if (foreignDebit > 0 || foreignCredit > 0) {
      if (!lineCurrency || lineCurrency === 'YER' || !Number.isFinite(rate) || rate <= 0) throw new Error('JOURNAL_FX_INVALID');
      if ((foreignDebit > 0) === (foreignCredit > 0)) throw new Error('JOURNAL_LINE_INVALID');
      const derivedDebit = round(foreignDebit * rate);
      const derivedCredit = round(foreignCredit * rate);
      if (debit > 0 && Math.abs(debit - derivedDebit) > 0.01) throw new Error('JOURNAL_FX_BASE_MISMATCH');
      if (credit > 0 && Math.abs(credit - derivedCredit) > 0.01) throw new Error('JOURNAL_FX_BASE_MISMATCH');
      if (debit === 0) debit = derivedDebit;
      if (credit === 0) credit = derivedCredit;
    } else {
      foreignDebit = 0;
      foreignCredit = 0;
    }
    return {
      accountCode: String(raw.accountCode),
      debit: round(debit),
      credit: round(credit),
      memo: raw.memo || '',
      costCenterId: raw.costCenterId || null,
      branchId: raw.branchId || null,
      profitCenterId: raw.profitCenterId || null,
      currency: lineCurrency || null,
      foreignDebit: foreignDebit || null,
      foreignCredit: foreignCredit || null,
      exchangeRate: (foreignDebit > 0 || foreignCredit > 0) ? rate : null,
    };
  });
  if (normalized.some(l => !l.accountCode || l.debit < 0 || l.credit < 0 || (l.debit > 0) === (l.credit > 0))) throw new Error('JOURNAL_LINE_INVALID');
  const debit = round(normalized.reduce((s, l) => s + l.debit, 0));
  const credit = round(normalized.reduce((s, l) => s + l.credit, 0));
  if (debit <= 0 || debit !== credit) throw new Error('JOURNAL_UNBALANCED');
  return {
    sourceType, sourceId, date, description, lines: normalized, totalDebit: debit, totalCredit: credit,
    voucherType: voucherType || 'auto', reference: reference || null, currency: entryCurrency,
    exchangeRate: entryRate, notes: notes || null, branchId: branchId || null,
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

/**
 * Inventory write-off: remove the remaining units of a quarantined/recalled
 * batch at the batch's recorded unit cost. If the cost is missing or zero the
 * caller must not invent a value, so no journal is produced.
 */
export const inventoryWriteOffJournal = x => {
  const units = Number(x.units || 0);
  const unitCost = Number(x.unitCost || 0);
  const amount = round(units * unitCost);
  if (!positive(units) || !positive(unitCost) || !positive(amount)) return null;
  return buildJournal({
    sourceType: 'batch_write_off', sourceId: x.batchId,
    date: x.date || new Date().toISOString(),
    description: `إتلاف مخزون الدفعة ${x.batchNo || x.batchId}`,
    lines: [
      { accountCode: '5500', debit: amount, memo: 'خسارة إتلاف مخزون' },
      { accountCode: '1200', credit: amount, memo: 'تخفيض المخزون' },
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

const CHEQUE_RULES = {
  received: {
    created: { sourceType: 'cheque_received', debit: '1050', credit: '1100' },
    cleared: { sourceType: 'cheque_cleared', debit: 'BANK', credit: '1050' },
    bounced: { sourceType: 'cheque_bounced', debit: '1100', credit: '1050' },
    cancelled: { sourceType: 'cheque_cancelled', debit: '1100', credit: '1050' },
  },
  issued: {
    created: { sourceType: 'cheque_issued', debit: '2000', credit: '2050' },
    paid: { sourceType: 'cheque_paid', debit: '2050', credit: 'BANK' },
    bounced: { sourceType: 'cheque_issued_bounced', debit: '2050', credit: '2000' },
    cancelled: { sourceType: 'cheque_issued_cancelled', debit: '2050', credit: '2000' },
  },
};

/**
 * Fixed-asset acquisition: capitalize the cost and credit the paying account
 * (cash or bank).
 */
export const assetAcquisitionJournal = x => {
  const cost = round(x.cost || 0);
  if (!positive(cost)) throw new Error('ASSET_COST_INVALID');
  return buildJournal({
    sourceType: 'fixed_asset', sourceId: x.assetId,
    date: x.date,
    description: `شراء أصل ثابت ${x.code || x.assetId}`,
    lines: [
      { accountCode: x.assetAccountCode || '1300', debit: cost, memo: 'تكلفة الأصل' },
      { accountCode: x.paymentAccountCode || '1010', credit: cost, memo: 'سداد ثمن الأصل' },
    ],
  });
};

/** Monthly depreciation: expense the period amount against accumulated depreciation. */
export const depreciationJournal = x => {
  const total = round(x.total || 0);
  if (!positive(total)) return null;
  return buildJournal({
    sourceType: 'depreciation', sourceId: x.runId,
    date: x.date,
    description: `إهلاك ${String(x.month).padStart(2, '0')}/${x.year}`,
    lines: [
      { accountCode: x.expenseAccountCode || '5300', debit: total, memo: 'مصروف إهلاك' },
      { accountCode: x.accumulatedAccountCode || '1250', credit: total, memo: 'مجمع الإهلاك' },
    ],
  });
};

/**
 * Disposal: remove cost and accumulated depreciation, record proceeds and the
 * gain (4300) or loss (5400) on the difference. Zero lines are omitted.
 */
export const assetDisposalJournal = x => {
  const cost = round(x.cost || 0);
  const accumulated = round(x.accumulated || 0);
  const proceeds = round(x.proceeds || 0);
  if (!positive(cost)) throw new Error('ASSET_COST_INVALID');
  const netBookValue = round(cost - accumulated);
  const gain = round(proceeds - netBookValue);
  const lines = [];
  if (positive(accumulated)) lines.push({ accountCode: x.accumulatedAccountCode || '1250', debit: accumulated, memo: 'إلغاء مجمع الإهلاك' });
  if (positive(proceeds)) lines.push({ accountCode: x.paymentAccountCode || '1010', debit: proceeds, memo: 'متحصلات البيع' });
  if (gain > 0) lines.push({ accountCode: x.gainAccountCode || '4300', credit: gain, memo: 'ربح بيع أصل' });
  if (gain < 0) lines.push({ accountCode: x.lossAccountCode || '5400', debit: -gain, memo: 'خسارة بيع أصل' });
  lines.push({ accountCode: x.assetAccountCode || '1300', credit: cost, memo: 'استبعاد الأصل' });
  return buildJournal({
    sourceType: 'asset_disposal', sourceId: x.disposalId,
    date: x.date,
    description: `بيع/استبعاد أصل ${x.code || x.disposalId}`,
    lines,
  });
};

/**
 * Cheque lifecycle journal. Each stage has its own source type so the
 * (source_type, source_id) guard keeps one entry per stage:
 *  - received: in hand debit 1050 / credit 1100; clearing moves 1050 to bank;
 *    bounce or cancellation restores the receivable.
 *  - issued: debit 2000 / credit 2050; payment moves 2050 to bank; bounce or
 *    cancellation restores the payable.
 */
export const chequeJournal = x => {
  const amount = round(x.amount || 0);
  if (!positive(amount)) throw new Error('CHEQUE_AMOUNT_INVALID');
  const rule = CHEQUE_RULES[x.direction]?.[x.stage];
  if (!rule) throw new Error('CHEQUE_STAGE_INVALID');
  const bank = x.bankAccountCode || '1010';
  const debit = rule.debit === 'BANK' ? bank : rule.debit;
  const credit = rule.credit === 'BANK' ? bank : rule.credit;
  return buildJournal({
    sourceType: rule.sourceType,
    sourceId: x.chequeId,
    date: x.date || new Date().toISOString(),
    description: `شيك ${x.direction === 'received' ? 'وارد' : 'صادر'} ${x.chequeNo || x.chequeId} — ${x.stage}`,
    lines: [
      { accountCode: debit, debit: amount, memo: 'شيك' },
      { accountCode: credit, credit: amount, memo: 'شيك' },
    ],
  });
};

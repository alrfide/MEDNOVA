/** Demo permission matrix. Enforce these rules on the server before production. */
export const roles = ['admin','accountant','warehouse','sales','buyer'];
export const actions = {
  dashboard: ['admin','accountant','warehouse','sales','buyer'],
  viewCatalog: ['admin','warehouse','sales','buyer'],
  manageProducts: ['admin'],
  viewStock: ['admin','warehouse','sales'],
  receiveStock: ['admin','warehouse'],
  issueStock: ['admin','warehouse'],
  transferStock: ['admin','warehouse'],
  createPurchase: ['admin'],
  reviewSalesOrders: ['admin','sales','warehouse'],
  approveSalesOrder: ['admin','sales'],
  fulfillSalesOrder: ['admin','warehouse'],
  viewInvoices: ['admin','accountant','sales','buyer'],
  createInvoice: ['admin','accountant'],
  recordCustomerPayment: ['admin','accountant'],
  recordSupplierPayment: ['admin','accountant'],
  viewFinancialReports: ['admin','accountant'],
  manageUsers: ['admin'],
  viewAuditLog: ['admin'],
  submitBuyerOrder: ['buyer'],
  viewOwnOrders: ['buyer']
};
export function can(role, action) {
  return Boolean(roles.includes(role) && actions[action]?.includes(role));
}
export function permissionsFor(role) {
  return Object.entries(actions).filter(([,allowed])=>allowed.includes(role)).map(([action])=>action);
}

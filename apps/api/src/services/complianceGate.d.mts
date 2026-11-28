export function isGtinValid(value: unknown): boolean;
export function assertProductsCompliant(
  client: { query: (sql: string, params?: any[]) => Promise<any> },
  productIds: string[],
  options?: { requireAuthorization?: boolean },
): Promise<any[]>;
export function nonCompliantProductIds(
  client: { query: (sql: string, params?: any[]) => Promise<any> },
): Promise<string[]>;

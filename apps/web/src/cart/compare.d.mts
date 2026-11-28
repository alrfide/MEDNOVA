export type CompareItem = {
  productId: string;
  sku: string;
  name: string;
  nameEn: string;
  category: string;
  price: number;
  image: string;
  available: number;
};
export const COMPARE_KEY: string;
export function loadCompare(): CompareItem[];
export function saveCompare(items: CompareItem[]): CompareItem[];
export function isComparing(items: CompareItem[], productId: string): boolean;
export function toggleCompare(items: CompareItem[], product: unknown): CompareItem[];

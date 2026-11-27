export type RecentlyViewed = {
  productId: string;
  sku: string;
  name: string;
  nameEn: string;
  category: string;
  price: number;
  image: string;
  available: number;
};
export const RECENTLY_VIEWED_KEY: string;
export function loadRecentlyViewed(): RecentlyViewed[];
export function saveRecentlyViewed(items: RecentlyViewed[]): RecentlyViewed[];
export function rememberViewed(items: RecentlyViewed[], product: unknown): RecentlyViewed[];

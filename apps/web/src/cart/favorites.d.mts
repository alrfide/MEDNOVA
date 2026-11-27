export type Favorite = {
  productId: string;
  sku: string;
  name: string;
  price: number;
  image: string;
};
export const FAVORITES_KEY: string;
export function loadFavorites(): Favorite[];
export function saveFavorites(items: Favorite[]): Favorite[];
export function isFavorite(items: Favorite[], productId: string): boolean;
export function toggleFavorite(items: Favorite[], product: unknown): Favorite[];

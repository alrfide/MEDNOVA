export function resolveSalePrice(client: any, input: { productId: string; buyerId?: string | null; quantity: number; priceListId?: string | null }): Promise<{ unitPrice: number; source: string } | null>;
export function bestOfferDiscount(client: any, input: { productId: string; buyerId?: string | null; quantity: number; unitPrice: number }): Promise<{ discount: number; offerName: string }>;
export function defaultChannelPriceListId(client: any): Promise<string | null>;

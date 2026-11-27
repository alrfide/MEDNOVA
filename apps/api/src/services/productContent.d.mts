export const MODULE_TYPES: string[];
export const EVENT_TYPES: string[];
export function embedUrlFor(provider: string, videoId: string): string;
export function validateConfig(moduleType: string, raw: any, documentIds?: string[]): any;
export function mapModules(rows: any[], documents?: Record<string, string>, options?: { preview?: boolean }): any[];
export function publishedModules(query: any, productId: string, channelId?: string | null): Promise<any[]>;
export function draftModules(query: any, productId: string): Promise<any[]>;
export function allProductDocuments(query: any, productId: string): Promise<Record<string, string>>;
export function approvedProductDocuments(query: any, productId: string): Promise<Record<string, string>>;

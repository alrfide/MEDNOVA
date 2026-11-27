export function createRateLimiter(options?: {windowMs?: number; max?: number; now?: () => number}): (key: string) => {allowed: boolean; limit: number; remaining: number; resetAt: number};
export function normalizeAllowedOrigins(raw?: string): string[];
export function isOriginAllowed(origin: string | undefined, allowlist: string[], production?: boolean): boolean;
export function demoAuthEnabled(env?: Record<string, string | undefined>): boolean;
export function validateJwtClaims(payload: unknown, roles: readonly string[]): boolean;

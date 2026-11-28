export function processWebhookJobs(deps: { query: any }): Promise<{ skipped?: boolean; processed?: number; delivered?: number; failed?: number }>;
export function startWebhookWorker(deps: { query: any }): any | null;

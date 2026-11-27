// Minimal reliable webhook worker backed by admin_jobs. It claims queued jobs,
// signs the payload with the webhook secret (HMAC-SHA256) and retries with
// exponential-ish backoff. No external queue is required for this deployment.
import { createHmac } from 'node:crypto';

let running = false;

function assertDeliverableUrl(raw) {
  const url = new URL(String(raw));
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('UNSUPPORTED_WEBHOOK_PROTOCOL');
  if (process.env.WEBHOOK_ALLOW_PRIVATE !== 'true') {
    const host = url.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.startsWith('192.168.') || host.startsWith('10.') || /^172\.(1[6-9]|2\d|3[01])\./.test(host)) {
      throw new Error('PRIVATE_WEBHOOK_TARGET_BLOCKED');
    }
  }
  return url;
}

export async function processWebhookJobs({ query }) {
  if (running) return { skipped: true };
  running = true;
  try {
    const jobs = (await query("SELECT * FROM admin_jobs WHERE status='queued' AND run_at<=now() ORDER BY run_at LIMIT 20")).rows;
    let delivered = 0;
    let failed = 0;
    for (const job of jobs) {
      await query("UPDATE admin_jobs SET status='running',attempts=attempts+1,updated_at=now() WHERE id=$1 AND status='queued'", [job.id]);
      const hooks = (await query('SELECT * FROM webhooks WHERE active=true AND $1=ANY(events)', [String(job.kind)])).rows;
      if (!hooks.length) {
        await query("UPDATE admin_jobs SET status='done',last_error=NULL,updated_at=now() WHERE id=$1", [job.id]);
        continue;
      }
      const attempt = Number(job.attempts || 0) + 1;
      let failures = 0;
      for (const hook of hooks) {
        try {
          assertDeliverableUrl(hook.url);
          const body = JSON.stringify({
            id: job.id, kind: job.kind, payload: job.payload || {}, attempt,
            created_at: job.created_at,
          });
          const signature = hook.secret ? createHmac('sha256', String(hook.secret)).update(body).digest('hex') : '';
          const response = await fetch(hook.url, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-MEDNOVA-Event': String(job.kind).slice(0, 80),
              'X-MEDNOVA-Signature': signature ? `sha256=${signature}` : '',
            },
            body,
            signal: AbortSignal.timeout(8000),
          });
          if (!response.ok) failures += 1;
          else delivered += 1;
        } catch (error) {
          failures += 1;
        }
      }
      if (failures === 0) {
        await query("UPDATE admin_jobs SET status='done',last_error=NULL,updated_at=now() WHERE id=$1", [job.id]);
      } else {
        failed += 1;
        if (attempt >= 5) {
          await query("UPDATE admin_jobs SET status='failed',last_error='WEBHOOK_DELIVERY_FAILED',updated_at=now() WHERE id=$1", [job.id]);
        } else {
          await query("UPDATE admin_jobs SET status='queued',run_at=now()+($2::int * interval '1 minute'),last_error='WEBHOOK_DELIVERY_FAILED',updated_at=now() WHERE id=$1", [job.id, attempt]);
        }
      }
    }
    return { processed: jobs.length, delivered, failed };
  } finally {
    running = false;
  }
}

export function startWebhookWorker({ query }) {
  if (process.env.WEBHOOK_WORKER_ENABLED === 'false') return null;
  const intervalMs = Math.max(15_000, Math.min(Number(process.env.WEBHOOK_POLL_MS) || 60_000, 3_600_000));
  const poll = () => processWebhookJobs({ query }).catch((error) => {
    console.error('MEDNOVA webhook worker failed:', error?.message || 'unknown error');
  });
  void poll();
  const timer = setInterval(poll, intervalMs);
  timer.unref();
  console.log(`MEDNOVA webhook worker enabled (${intervalMs}ms)`);
  return timer;
}

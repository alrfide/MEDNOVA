// Lightweight observability: no external dependency, Prometheus-readable output
// and one structured JSON line per finished request. Business counters are
// process-local and deliberately coarse: no customer, order or payment data is
// exposed through /metrics.
const bootedAt = Date.now();
const state = {
  total: 0,
  errors: 0,
  byMethod: {},
  byStatus: {},
  latencyMs: { count: 0, sum: 0, max: 0 },
};

const business = {
  storeOrdersPlaced: 0,
  storeOrdersCancelled: 0,
  supportCasesOpened: 0,
  supportDecisions: 0,
  promoEventsRecorded: 0,
  webhookEventsClaimed: 0,
  webhookSignatureRejected: 0,
};

const label = (value) => String(value || 'unknown').replace(/[^A-Za-z0-9_]/g, '_').slice(0, 60);

export function observeRequest(req, res, next) {
  const start = performance.now();
  res.on('finish', () => {
    const duration = Math.round((performance.now() - start) * 100) / 100;
    const status = Number(res.statusCode) || 0;
    const method = label(req.method);
    state.total += 1;
    state.byMethod[method] = (state.byMethod[method] || 0) + 1;
    state.byStatus[String(status)] = (state.byStatus[String(status)] || 0) + 1;
    if (status >= 500) state.errors += 1;
    state.latencyMs.count += 1;
    state.latencyMs.sum += duration;
    state.latencyMs.max = Math.max(state.latencyMs.max, duration);
    if (process.env.LOG_REQUESTS !== 'false' && req.path !== '/health') {
      console.log(JSON.stringify({
        ts: new Date().toISOString(),
        level: status >= 500 ? 'error' : 'info',
        type: 'request',
        requestId: res.getHeader('X-Request-Id') || null,
        method: req.method,
        path: String(req.path || '').slice(0, 160),
        status,
        durationMs: duration,
      }));
    }
  });
  next();
}

export function observeBusiness(name, amount = 1) {
  if (!Object.prototype.hasOwnProperty.call(business, name)) return;
  const value = Number(amount);
  business[name] += Number.isFinite(value) && value > 0 ? value : 1;
}

export function metricsData() {
  return {
    uptimeSeconds: Math.round((Date.now() - bootedAt) / 1000),
    ...state,
    averageLatencyMs: state.latencyMs.count ? Math.round(state.latencyMs.sum / state.latencyMs.count * 100) / 100 : 0,
    stripeConfigured: Boolean(process.env.STRIPE_SECRET_KEY && process.env.STRIPE_WEBHOOK_SECRET),
    business: { ...business },
  };
}

export function metricsText() {
  const data = metricsData();
  const lines = [
    '# HELP mednova_uptime_seconds Process uptime in seconds.',
    '# TYPE mednova_uptime_seconds gauge',
    `mednova_uptime_seconds ${data.uptimeSeconds}`,
    '# HELP mednova_requests_total Finished HTTP requests.',
    '# TYPE mednova_requests_total counter',
    `mednova_requests_total ${data.total}`,
    '# HELP mednova_request_errors_total Requests with status >= 500.',
    '# TYPE mednova_request_errors_total counter',
    `mednova_request_errors_total ${data.errors}`,
    '# HELP mednova_request_duration_ms Request duration summary.',
    '# TYPE mednova_request_duration_ms summary',
    `mednova_request_duration_ms_sum ${data.latencyMs.sum}`,
    `mednova_request_duration_ms_count ${data.latencyMs.count}`,
    `mednova_request_duration_ms_max ${data.latencyMs.max}`,
    '# HELP mednova_stripe_configured Whether both Stripe secrets are configured.',
    '# TYPE mednova_stripe_configured gauge',
    `mednova_stripe_configured ${data.stripeConfigured ? 1 : 0}`,
  ];
  for (const [method, count] of Object.entries(data.byMethod)) lines.push(`mednova_requests_by_method{method="${method}"} ${count}`);
  for (const [status, count] of Object.entries(data.byStatus)) lines.push(`mednova_requests_by_status{status="${status}"} ${count}`);
  const help = {
    storeOrdersPlaced: 'Store orders placed through public checkout',
    storeOrdersCancelled: 'Store orders cancelled by a customer',
    supportCasesOpened: 'After-sales support cases opened by customers',
    supportDecisions: 'After-sales support decisions recorded by staff',
    promoEventsRecorded: 'Anonymous published-promo events recorded',
    webhookEventsClaimed: 'Stripe webhook events claimed (first delivery only)',
    webhookSignatureRejected: 'Stripe webhooks rejected for a bad signature',
  };
  for (const [name, count] of Object.entries(data.business)) {
    lines.push(`# HELP mednova_${name}_total ${help[name] || name}.`);
    lines.push(`# TYPE mednova_${name}_total counter`);
    lines.push(`mednova_${name}_total ${count}`);
  }
  return lines.join('\n') + '\n';
}

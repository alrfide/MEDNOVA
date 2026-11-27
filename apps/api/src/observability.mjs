// Lightweight observability: no external dependency, Prometheus-readable output
// and one structured JSON line per finished request.
const bootedAt = Date.now();
const state = {
  total: 0,
  errors: 0,
  byMethod: {},
  byStatus: {},
  latencyMs: { count: 0, sum: 0, max: 0 },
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

export function metricsData() {
  return {
    uptimeSeconds: Math.round((Date.now() - bootedAt) / 1000),
    ...state,
    averageLatencyMs: state.latencyMs.count ? Math.round(state.latencyMs.sum / state.latencyMs.count * 100) / 100 : 0,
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
  ];
  for (const [method, count] of Object.entries(data.byMethod)) lines.push(`mednova_requests_by_method{method="${method}"} ${count}`);
  for (const [status, count] of Object.entries(data.byStatus)) lines.push(`mednova_requests_by_status{status="${status}"} ${count}`);
  return lines.join('\n') + '\n';
}

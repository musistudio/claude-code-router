CREATE TABLE IF NOT EXISTS logs.request_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_usage_id INTEGER,
  agent_analysis INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  completed_at TEXT NOT NULL DEFAULT '',
  request_id TEXT NOT NULL DEFAULT '',
  event_id TEXT NOT NULL DEFAULT '',
  api_key_name TEXT,
  client TEXT NOT NULL DEFAULT 'unknown',
  method TEXT NOT NULL,
  path TEXT NOT NULL,
  url TEXT NOT NULL DEFAULT '',
  provider TEXT NOT NULL DEFAULT 'unknown',
  credential_id TEXT NOT NULL DEFAULT '',
  credential_chain TEXT NOT NULL DEFAULT '',
  credential_saturated INTEGER NOT NULL DEFAULT 0,
  model TEXT NOT NULL DEFAULT 'unknown',
  requested_model TEXT NOT NULL DEFAULT '',
  resolved_model TEXT NOT NULL DEFAULT '',
  response_model TEXT NOT NULL DEFAULT '',
  route_trace_version INTEGER NOT NULL DEFAULT 0,
  route_hop_count INTEGER NOT NULL DEFAULT 0,
  route_attempt_count INTEGER NOT NULL DEFAULT 0,
  route_trace_truncated INTEGER NOT NULL DEFAULT 0,
  is_stream INTEGER NOT NULL DEFAULT 0,
  status_code INTEGER NOT NULL DEFAULT 0,
  ok INTEGER NOT NULL DEFAULT 0,
  gateway_status_code INTEGER NOT NULL DEFAULT 0,
  gateway_ok INTEGER NOT NULL DEFAULT 0,
  gateway_error TEXT NOT NULL DEFAULT '',
  gateway_final_attempt INTEGER NOT NULL DEFAULT 1,
  gateway_body_capture_policy TEXT NOT NULL DEFAULT 'none',
  gateway_body_capture_max_bytes INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  reasoning_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL,
  pricing_json TEXT NOT NULL DEFAULT '',
  request_headers TEXT NOT NULL DEFAULT '{}',
  response_headers TEXT NOT NULL DEFAULT '{}',
  request_body_text TEXT NOT NULL DEFAULT '',
  request_body_encoding TEXT NOT NULL DEFAULT 'utf8',
  request_body_content_type TEXT NOT NULL DEFAULT '',
  request_body_size_bytes INTEGER NOT NULL DEFAULT 0,
  request_body_truncated INTEGER NOT NULL DEFAULT 0,
  request_body_ref TEXT NOT NULL DEFAULT '',
  response_body_text TEXT NOT NULL DEFAULT '',
  response_body_encoding TEXT NOT NULL DEFAULT 'utf8',
  response_body_content_type TEXT NOT NULL DEFAULT '',
  response_body_size_bytes INTEGER NOT NULL DEFAULT 0,
  response_body_truncated INTEGER NOT NULL DEFAULT 0,
  response_body_ref TEXT NOT NULL DEFAULT '',
  stream_metrics_json TEXT NOT NULL DEFAULT '',
  error TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS logs.request_route_traces (
  request_log_id INTEGER PRIMARY KEY,
  request_id TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  complete INTEGER NOT NULL DEFAULT 1,
  ingress_snapshot_json TEXT NOT NULL DEFAULT '{}',
  final_snapshot_json TEXT NOT NULL DEFAULT '{}',
  hop_count INTEGER NOT NULL DEFAULT 0,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  truncated INTEGER NOT NULL DEFAULT 0,
  trace_json TEXT NOT NULL DEFAULT '',
  FOREIGN KEY(request_log_id) REFERENCES request_logs(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS logs.request_route_hops (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_log_id INTEGER NOT NULL,
  request_id TEXT NOT NULL DEFAULT '',
  seq INTEGER NOT NULL,
  phase TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  attempt_no INTEGER,
  started_offset_ms INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ok',
  decision_json TEXT NOT NULL DEFAULT '{}',
  target_json TEXT NOT NULL DEFAULT '{}',
  changes_json TEXT NOT NULL DEFAULT '[]',
  outcome_json TEXT NOT NULL DEFAULT '{}',
  truncated INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY(request_log_id) REFERENCES request_logs(id) ON DELETE CASCADE,
  UNIQUE(request_log_id, seq)
);

CREATE TABLE IF NOT EXISTS logs.request_log_pending_updates (
  request_id TEXT PRIMARY KEY,
  received_at INTEGER NOT NULL,
  update_bytes INTEGER NOT NULL DEFAULT 0,
  update_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS logs.request_log_raw_trace_events (
  bundle_id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL,
  processed_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS logs.request_log_schema_migrations (
  migration TEXT PRIMARY KEY,
  last_id INTEGER NOT NULL DEFAULT 0,
  completed INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

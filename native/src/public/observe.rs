//! The public request owns its completion permit until the last response frame.
//! RestAI's per-attempt observer sees provider bytes before protocol conversion.
use super::signals::Signals;
use super::*;
use hyper::body::{Body as HttpBody, Frame};
use restai_embed::{buffer::BufferChain, plugin::InferenceObserver};
use std::{
    pin::Pin,
    sync::Mutex,
    task::{Context as Task, Poll},
    time::{Instant, SystemTime},
};

pub fn now() -> String {
    chrono::DateTime::<chrono::Utc>::from(SystemTime::now())
        .to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}
#[derive(Clone)]
pub struct Policy {
    pub enabled: bool,
    pub retention_days: i64,
    pub capture: String,
    pub limit: usize,
    pub sample: f64,
}
impl Policy {
    pub fn new(c: &Value) -> Self {
        const MAX: usize = 50 * 1024 * 1024;
        let enabled = c["requestLogs"]
            .as_bool()
            .unwrap_or(c["agentAnalysis"] == true);
        let capture = match c["requestLogBodyCapture"].as_str() {
            Some("errors") => "errors",
            Some("all") => "all",
            _ => "none",
        };
        Self {
            enabled,
            retention_days: c["requestLogRetentionDays"]
                .as_i64()
                .unwrap_or(1)
                .clamp(1, 365),
            capture: capture.into(),
            limit: if enabled && capture != "none" {
                c["requestLogMaxBodyBytes"]
                    .as_u64()
                    .map_or(MAX, |n| (n as usize).min(MAX))
            } else {
                0
            },
            sample: c["requestLogSuccessSampleRate"]
                .as_f64()
                .unwrap_or(1.)
                .clamp(0., 1.),
        }
    }
}

// Redact before taking a snapshot, including when body logging is disabled.
// Keep the field name so an added or removed credential is still visible.
fn sensitive(name: &str, value: &HeaderValue) -> bool {
    static RULES: std::sync::LazyLock<(regex::Regex, regex::Regex)> =
        std::sync::LazyLock::new(|| {
            let rules: HashMap<String, String> =
                serde_json::from_str(include_str!("header-redaction.json")).unwrap();
            let compile = |field| {
                regex::RegexBuilder::new(&rules[field])
                    .case_insensitive(true)
                    .build()
                    .unwrap()
            };
            (compile("name"), compile("value"))
        });
    value.is_sensitive()
        || RULES.0.is_match(name)
        || value.to_str().is_ok_and(|s| RULES.1.is_match(s))
}
pub(crate) fn headers(h: &HeaderMap) -> Value {
    let mut out = json!({});
    for k in h.keys() {
        let name = k.as_str();
        if name.starts_with("x-miwu-") {
            continue;
        }
        let values = h.get_all(k);
        out[name] = if values.iter().any(|v| sensitive(name, v)) {
            json!("[redacted]")
        } else {
            let text = |v: &HeaderValue| json!(v.to_str().unwrap_or("[binary]"));
            if values.iter().nth(1).is_none() {
                text(&h[k])
            } else {
                Value::Array(values.iter().map(text).collect())
            }
        };
    }
    out
}
fn content(h: &HeaderMap) -> String {
    h.get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
        .to_owned()
}
#[derive(Default)]
pub struct Sample {
    pub bytes: Vec<u8>,
    pub size: usize,
    pub mime: String,
    pub file: String,
}
impl Sample {
    fn add(&mut self, bytes: &[u8], limit: usize) {
        self.size = self.size.saturating_add(bytes.len());
        self.bytes
            .extend_from_slice(&bytes[..bytes.len().min(limit.saturating_sub(self.bytes.len()))])
    }
}
#[derive(Default)]
pub struct Wire {
    pub status: u16,
    pub upstream_headers: Value,
    pub request: Sample,
    pub response: Sample,
    pub headers: Value,
    pub signals: Signals,
    billing: Option<[i64; 6]>,
    raw: bool,
    parsed: bool,
    limit: usize,
    enabled: bool,
}
impl Wire {
    fn headers(&mut self, code: u16, h: &HeaderMap, ms: u64) {
        self.status = code;
        if h.keys()
            .any(|k| k.as_str().starts_with("x-gateway-billing-"))
        {
            let count = |key: &str| {
                h.get(key)
                    .and_then(|v| v.to_str().ok())
                    .and_then(|v| v.parse::<i64>().ok())
                    .unwrap_or_default()
                    .max(0)
            };
            let hour = count("x-gateway-billing-cache-write-1h-tokens");
            let writes = count("x-gateway-billing-cache-write-tokens")
                .max(hour.saturating_add(count("x-gateway-billing-cache-write-5m-tokens")));
            self.billing = Some([
                count("x-gateway-billing-input-tokens"),
                count("x-gateway-billing-output-tokens"),
                count("x-gateway-billing-cache-read-tokens"),
                writes,
                count("x-gateway-billing-total-tokens"),
                hour,
            ]);
        }
        self.signals.headers_ms = ms;
        self.response.mime = content(h);
        self.signals.stream = self.response.mime.starts_with("text/event-stream");
        if self.enabled {
            self.headers = headers(h)
        }
    }
    fn push(&mut self, data: &[u8], ms: u64) {
        if self.signals.stream {
            self.signals.push(data, ms)
        }
        if self.enabled {
            self.response.add(data, self.limit)
        }
    }
    fn finish(&mut self, ms: u64, protocol: &str) {
        if !self.signals.stream
            && self.response.size == self.response.bytes.len()
            && !self.response.bytes.is_empty()
            && let Ok(v) = serde_json::from_slice(&self.response.bytes)
        {
            self.signals = Signals::default();
            self.signals.observe(&v, ms);
        }
        if let Some(mut reported) = self.billing {
            if protocol != "anthropic" {
                reported[0] = reported[0]
                    .saturating_sub(reported[2])
                    .saturating_sub(reported[3])
                    .max(0);
            }
            for (count, value) in self.signals.counts.iter_mut().zip(reported) {
                if value > 0 {
                    *count = value
                }
            }
            self.signals.hour = self.signals.hour.max(reported[5]);
        }
        self.signals.finish(ms);
    }
}
type Shared = Arc<Mutex<Wire>>;
#[derive(Default)]
pub(crate) struct Registry {
    pending: Mutex<HashMap<String, Observer>>,
    bridged: Mutex<HashMap<String, std::sync::Weak<Mutex<Live>>>>,
}
pub(crate) struct Ticket<'a>(&'a Registry, String);
impl Drop for Ticket<'_> {
    fn drop(&mut self) {
        self.0.pending.lock().unwrap().remove(&self.1);
    }
}
#[derive(Clone)]
struct Observer {
    wire: Shared,
    start: Instant,
}
impl Registry {
    // The ticket outlives body preparation and the final HTTP / WS dispatch.
    // Hold the registry lock only while looking up this attempt's wire.
    fn observer(&self, h: &HeaderMap) -> Option<Observer> {
        let id = h.get("x-miwu-observe")?.to_str().ok()?;
        self.pending.lock().unwrap().get(id).cloned()
    }
    pub(crate) fn upstream_headers(&self, input: &HeaderMap, outbound: &HeaderMap) {
        if let Some(observer) = self.observer(input) {
            let mut w = observer.wire.lock().unwrap();
            if w.enabled {
                w.upstream_headers = headers(outbound);
            }
        }
    }
    pub(crate) fn host_attempt(&self, h: &HeaderMap) -> Option<Context> {
        use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
        let id = h.get("x-miwu-observation")?.to_str().ok()?;
        let bytes = URL_SAFE_NO_PAD
            .decode(h.get("x-miwu-observation-target")?.as_bytes())
            .ok()?;
        let [provider, model, protocol, credential, client, requested] =
            serde_json::from_slice::<[String; 6]>(&bytes).ok()?;
        let ctx = Context(self.bridged.lock().unwrap().get(id)?.upgrade()?);
        {
            let mut live = ctx.0.lock().unwrap();
            if !client.is_empty() {
                live.current.client = client
            }
            if !requested.is_empty() {
                live.current.logical = requested
            }
        }
        ctx.target(&provider, &model, &credential, &protocol);
        Some(ctx)
    }
    pub(crate) fn start(
        &self,
        h: &HeaderMap,
        body: &BufferChain,
    ) -> Option<Box<dyn InferenceObserver>> {
        let observer = self.observer(h)?;
        {
            let mut w = observer.wire.lock().unwrap();
            w.raw = true;
            let limit = w.limit;
            if w.enabled {
                w.request = Sample {
                    mime: "application/json".into(),
                    ..Default::default()
                };
                for chunk in body.segments() {
                    w.request.add(chunk, limit)
                }
            }
        }
        Some(Box::new(observer))
    }
}
impl InferenceObserver for Observer {
    fn headers(&mut self, status: http::StatusCode, h: &HeaderMap) {
        self.wire.lock().unwrap().headers(
            status.as_u16(),
            h,
            self.start.elapsed().as_millis() as u64,
        )
    }
    fn chunk(&mut self, b: &[u8]) {
        self.wire
            .lock()
            .unwrap()
            .push(b, self.start.elapsed().as_millis() as u64)
    }
}

#[derive(Default)]
pub struct Event {
    pub id: String,
    pub created: String,
    pub completed: String,
    pub client: String,
    pub method: String,
    pub path: String,
    pub logical: String,
    pub provider: String,
    pub credential: String,
    pub model: String,
    pub protocol: String,
    pub status: u16,
    pub ms: u64,
    pub wire: Wire,
    pub log: Option<Detail>,
}
#[derive(Default)]
pub struct Detail {
    pub api_key_name: String,
    pub request_headers: Value,
    pub selection: Value,
    pub gateway_status: u16,
    pub hops: Vec<Value>,
    pub attempts: usize,
    pub ingress: Value,
    pub metrics: String,
    pub retries: Vec<(u16, u64)>,
}
struct Live {
    start: Instant,
    attempt: Instant,
    wire: Shared,
    current: Event,
    prior: Vec<Event>,
    registry: Arc<Registry>,
    host_id: Option<String>,
    skip: bool,
    policy: Policy,
}
impl Drop for Live {
    fn drop(&mut self) {
        if let Some(id) = &self.host_id {
            self.registry.bridged.lock().unwrap().remove(id);
        }
    }
}
impl Live {
    fn elapsed(&self) -> u64 {
        self.start.elapsed().as_millis() as u64
    }
    fn finish_attempt(&mut self, status: u16) {
        let ms = self.elapsed();
        let mut w = std::mem::take(&mut *self.wire.lock().unwrap());
        w.finish(ms, &self.current.protocol);
        let e = &mut self.current;
        e.status = status;
        if (200..400).contains(&status) && (!w.signals.error.is_empty() || w.status >= 400) {
            e.status = if w.status >= 400 { w.status } else { 502 }
        }
        if e.status == 499 || (e.status >= 400 && w.signals.error.is_empty()) {
            w.signals.error = match e.status {
                499 => "Client disconnected".into(),
                502 => "Upstream response interrupted".into(),
                code => format!("HTTP {code}"),
            };
        }
        e.ms = ms;
        e.completed = now();
        if let Some(log) = &mut e.log {
            log.gateway_status = status;
            log.metrics = w.signals.metrics(ms);
            if !log.retries.is_empty() && w.headers.is_object() {
                for (name, value) in dispatch::fallback_headers(&log.retries) {
                    w.headers[name] = json!(value);
                }
            }
            if let Some(hop) = log.hops.last_mut().filter(|h| h["kind"] == "attempt") {
                hop["durationMs"] = json!(self.attempt.elapsed().as_millis() as u64);
                hop["status"] = json!(if e.status >= 400 { "error" } else { "ok" });
                hop["outcome"] = json!({"statusCode":e.status,"error":w.signals.error});
                if log.retries.len() == log.attempts
                    && let Some((status, delay)) = log.retries.last()
                {
                    hop["outcome"]["retryDelayMs"] = json!(delay);
                    hop["outcome"]["fallbackReason"] = json!(format!("HTTP {status}"));
                }
            }
        }
        e.wire = w;
    }
}
#[derive(Clone)]
pub struct Context(Arc<Mutex<Live>>);
impl Context {
    pub(super) fn capture_routes(&self) -> bool {
        self.0.lock().unwrap().current.log.is_some()
    }

    pub(super) fn route_prefix(&self) -> String {
        format!("miwu-route-{}:", self.0.lock().unwrap().current.id)
    }

    // The host decides profile rules, while native owns the actual upstream
    // attempts. Keep the selection independent of body capture and hop limits.
    pub(super) fn host_route(&self, data: &[u8]) {
        let Ok(mut report) = serde_json::from_slice::<Value>(data) else {
            return;
        };
        let mut live = self.0.lock().unwrap();
        let Some(log) = &mut live.current.log else {
            return;
        };
        if let Some(name) = report["apiKeyName"].as_str() {
            log.api_key_name = name.to_owned();
        }
        if report["selection"].is_object() {
            log.selection = report["selection"].take();
        }
        let Some(retries) = report["retries"].as_array() else {
            return;
        };
        // Credential rotations can add native attempts inside one host attempt.
        // Only the last matching failure before a retry owns its backoff.
        let mut attempts = log
            .hops
            .iter_mut()
            .rev()
            .filter(|h| h["kind"] == "attempt")
            .skip(1);
        for retry in retries.iter().rev() {
            let Some(code) = retry[0].as_u64() else {
                continue;
            };
            if let Some(hop) = attempts.find(|h| code == 0 || h["outcome"]["statusCode"] == code) {
                let delay = retry[1].as_u64().unwrap_or(0);
                if let Some(number) = hop["attempt"].as_u64()
                    && let Some(index) = number.checked_sub(1)
                    && let Some(failure) = log.retries.get_mut(index as usize)
                {
                    failure.1 = delay;
                }
                let outcome = &mut hop["outcome"];
                outcome["retryDelayMs"] = json!(delay);
                if code == 0 {
                    outcome["fallbackReason"] = json!("network-error");
                }
            }
        }
    }

    pub fn socket_target(&self, session: &Context) {
        let live = session.0.lock().unwrap();
        let target = &live.current;
        let mut turn = self.0.lock().unwrap();
        if !turn.current.provider.is_empty() || target.provider.is_empty() {
            return;
        }
        turn.current.client = target.client.clone();
        if turn.current.logical.is_empty() {
            turn.current.logical = target.logical.clone()
        }
        drop(turn);
        self.target(
            &target.provider,
            &target.model,
            &target.credential,
            &target.protocol,
        );
        self.set_handshake(live.wire.lock().unwrap().upstream_headers.clone());
    }
    pub(super) fn handshake(&self) -> Value {
        self.0
            .lock()
            .unwrap()
            .wire
            .lock()
            .unwrap()
            .upstream_headers
            .clone()
    }
    pub(super) fn set_handshake(&self, snapshot: Value) {
        self.0.lock().unwrap().wire.lock().unwrap().upstream_headers = snapshot;
    }
    pub fn bridge(&self) -> HeaderValue {
        let mut live = self.0.lock().unwrap();
        let id = live.current.id.clone();
        live.registry
            .bridged
            .lock()
            .unwrap()
            .insert(id.clone(), Arc::downgrade(&self.0));
        let handle = HeaderValue::try_from(&id).unwrap();
        live.host_id = Some(id);
        handle
    }
    pub(crate) fn resource_request(&self, outbound: &HeaderMap, data: &[u8]) {
        let live = self.0.lock().unwrap();
        let mut w = live.wire.lock().unwrap();
        if w.enabled {
            w.upstream_headers = headers(outbound);
            if w.request.size == 0 && !w.request.mime.starts_with("multipart/") {
                w.request.add(data, live.policy.limit)
            }
        }
    }
    pub fn skip(&self) {
        self.0.lock().unwrap().skip = true
    }
    pub(super) fn client(&self, key: &Key, h: &HeaderMap) {
        let tag = h
            .get("x-miwu-client")
            .or_else(|| h.get("x-client-name"))
            .and_then(|s| s.to_str().ok())
            .or(key.name.as_deref())
            .unwrap_or(&key.id);
        let user_agent = h
            .get("user-agent")
            .and_then(|v| v.to_str().ok())
            .unwrap_or_default()
            .to_ascii_lowercase();
        let source = if h.get("x-miwu-proxy-mode").is_some_and(|v| v == "gateway")
            && !h.contains_key("x-miwu-client")
            && !h.contains_key("x-client-name")
        {
            if user_agent.contains("codex") {
                "Codex"
            } else if user_agent.contains("claude-code") || user_agent.contains("claude code") {
                "Claude Code"
            } else {
                tag
            }
        } else {
            tag
        };
        let mut live = self.0.lock().unwrap();
        live.current.client = source.chars().take(256).collect();
        if let Some(log) = &mut live.current.log {
            let name = key
                .name
                .as_deref()
                .map(str::trim)
                .filter(|name| !name.is_empty())
                .unwrap_or(&key.id);
            if name != key.key {
                log.api_key_name = name.chars().take(256).collect();
            }
        }
    }
    pub fn input(&self, selector: &str, data: &[u8]) {
        let mut live = self.0.lock().unwrap();
        live.current.logical = selector.into();
        if live.policy.enabled {
            let mut w = live.wire.lock().unwrap();
            w.request.add(data, live.policy.limit);
            if w.request.mime.is_empty() {
                w.request.mime = "application/json".into()
            }
        }
        if let Some(log) = &mut live.current.log {
            log.ingress["bodySizeBytes"] = json!(data.len());
            log.ingress["routing"] = json!({"model":selector});
            log.ingress["bodyTruncated"] = json!(!data.is_empty());
        }
    }
    pub(super) fn decision(&self, decision: &Value, model: &str) {
        let mut live = self.0.lock().unwrap();
        let offset = live.elapsed();
        let e = &mut live.current;
        if let Some(log) = &mut e.log {
            log.selection = if decision.is_null() {
                json!({"source":"default"})
            } else {
                decision.clone()
            };
            if decision.is_null() && e.logical == model {
                return;
            }
            let mut changes = vec![];
            if e.logical != model {
                changes.push(json!({"operation":"replace","scope":"routing","path":"/model","before":e.logical,"after":model}));
            }
            log.hops.push(json!({"phase":"routing","name":"miwu","kind":"decision","seq":1,"durationMs":offset,
                "startedOffsetMs":0,"status":"ok","changes":changes,"decision":decision,"target":{"model":model}}));
        }
    }
    pub fn target(&self, provider: &str, model: &str, credential: &str, protocol: &str) {
        let mut live = self.0.lock().unwrap();
        if !live.current.provider.is_empty() {
            let code = live.current.status;
            if live.host_id.is_some()
                && code >= 400
                && let Some(log) = &mut live.current.log
            {
                log.retries.push((code, 0));
            }
            live.finish_attempt(code);
            let prev = &mut live.current;
            let last = Event {
                id: format!("native-{}", config::id()),
                created: prev.created.clone(),
                completed: prev.completed.clone(),
                method: prev.method.clone(),
                path: prev.path.clone(),
                client: prev.client.clone(),
                logical: prev.logical.clone(),
                provider: prev.provider.clone(),
                model: prev.model.clone(),
                credential: prev.credential.clone(),
                protocol: prev.protocol.clone(),
                status: prev.status,
                ms: prev.ms,
                wire: Wire {
                    signals: std::mem::take(&mut prev.wire.signals),
                    ..Default::default()
                },
                log: None,
            };
            prev.wire = Wire::default();
            live.prior.push(last);
            live.wire = Arc::new(Mutex::new(Wire {
                enabled: live.policy.enabled,
                limit: live.policy.limit,
                ..Default::default()
            }));
        }
        live.attempt = Instant::now();
        let offset = live.elapsed();
        let e = &mut live.current;
        e.provider = provider.into();
        e.model = model.into();
        e.credential = credential.into();
        e.protocol = protocol.into();
        if let Some(log) = &mut e.log {
            log.attempts += 1;
            if log.hops.len() == 128 {
                log.hops.pop();
            }
            log.hops.push(json!({"phase":"attempt","kind":"attempt","name":"RestAI","attempt":log.attempts,"seq":log.hops.len()+1,"startedOffsetMs":offset,"changes":[],
                "target":{"provider":provider,"model":model,"credentialId":credential,"protocol":extensions::protocol_name(protocol)}}));
        }
    }
    pub(crate) fn attach<'a>(&self, registry: &'a Registry, h: &mut HeaderMap) -> Ticket<'a> {
        let live = self.0.lock().unwrap();
        let id = config::id();
        registry.pending.lock().unwrap().insert(
            id.clone(),
            Observer {
                wire: live.wire.clone(),
                start: live.start,
            },
        );
        h.insert("x-miwu-observe", HeaderValue::try_from(&id).unwrap());
        Ticket(registry, id)
    }
    pub fn retry(&self, code: u16, delay: Duration) {
        if let Some(log) = &mut self.0.lock().unwrap().current.log {
            log.retries.push((code, delay.as_millis() as u64))
        }
    }
    pub fn status(&self, code: u16) {
        self.0.lock().unwrap().current.status = code
    }
    pub fn parsed(&self, v: &Value) {
        let live = self.0.lock().unwrap();
        let mut w = live.wire.lock().unwrap();
        if !w.signals.stream {
            w.signals.observe(v, live.elapsed());
            w.parsed = true;
        }
    }
}

pub struct Capture {
    pub context: Context,
    permit: Option<mpsc::OwnedPermit<usage::Item>>,
    code: u16,
}
impl Capture {
    pub async fn new(gw: &Gateway, method: &Method, path: &str, h: &HeaderMap) -> Option<Self> {
        let permit = gw.usage.as_ref()?.clone().reserve_owned().await.ok()?;
        let policy = &gw.policy;
        let log = policy.enabled.then(|| {
            let request_headers = headers(h);
            let ingress = json!({
                "method":method.as_str(), "url":path, "headers":request_headers,
                "bodySizeBytes":0, "bodyTruncated":false
            });
            Detail {
                request_headers,
                ingress,
                ..Default::default()
            }
        });
        let start = Instant::now();
        let current = Event {
            id: format!("native-{}", config::id()),
            created: now(),
            client: "unknown".into(),
            method: method.to_string(),
            path: path.into(),
            status: 499,
            log,
            ..Default::default()
        };
        let wire = Wire {
            request: Sample {
                mime: content(h),
                ..Default::default()
            },
            enabled: policy.enabled,
            limit: policy.limit,
            ..Default::default()
        };
        Some(Self {
            context: Context(Arc::new(Mutex::new(Live {
                start,
                attempt: start,
                wire: Arc::new(Mutex::new(wire)),
                current,
                prior: vec![],
                registry: gw.config.observers.clone(),
                host_id: None,
                skip: false,
                policy: policy.clone(),
            }))),
            permit: Some(permit),
            code: 499,
        })
    }
    pub async fn ingress(gw: &Gateway, req: &mut Request<Incoming>) -> Option<Self> {
        let path = req.uri().path();
        // The app authenticates and strips local endpoint credentials
        // before recording the normalized inference request.
        if req.method() == Method::OPTIONS
            || path.starts_with("/miwu-client/")
            || matches!(path, "/health" | "/ready" | "/metrics" | "/v1/models")
        {
            return None;
        }
        let capture = Self::new(gw, req.method(), path, req.headers()).await?;
        req.extensions_mut().insert(capture.context.clone());
        Some(capture)
    }
    pub fn response(mut self, res: Response<Body>) -> Response<Body> {
        let status = res.status().as_u16();
        let wire = {
            let live = self.context.0.lock().unwrap();
            if live.skip
                || status == 101
                || (!live.policy.enabled && live.current.provider.is_empty())
            {
                self.permit = None;
                return res;
            }
            let mut w = live.wire.lock().unwrap();
            if !w.raw || w.status == 0 {
                w.raw = false;
                w.headers(status, res.headers(), live.elapsed());
            }
            live.wire.clone()
        };
        if res.body().is_end_stream() {
            self.code = status;
            return res;
        }
        res.map(|body| {
            Observed {
                body,
                capture: Some(self),
                wire,
                status,
                json: vec![],
            }
            .boxed_unsync()
        })
    }
    pub fn websocket(&mut self, text: &str, v: &Value, done: bool) {
        let live = self.context.0.lock().unwrap();
        let mut w = live.wire.lock().unwrap();
        w.signals.stream = true;
        w.response.mime = "application/x-ndjson".into();
        w.response.add(text.as_bytes(), live.policy.limit);
        w.response.add(b"\n", live.policy.limit);
        w.signals.observe_websocket(v, live.elapsed());
        if done {
            self.code = if v["type"] == "response.completed" {
                200
            } else {
                v["status"]
                    .as_u64()
                    .filter(|n| (400..600).contains(n))
                    .unwrap_or(502) as u16
            };
        }
    }
    pub fn fail(&mut self, status: u16) {
        self.code = status;
    }
}
impl Drop for Capture {
    fn drop(&mut self) {
        let Some(permit) = self.permit.take() else {
            return;
        };
        let mut live = self.context.0.lock().unwrap();
        if live.skip || (!live.policy.enabled && live.current.provider.is_empty()) {
            return;
        }
        live.finish_attempt(self.code);
        let mut e = std::mem::take(&mut live.current);
        if e.provider.is_empty() {
            e.provider = "unknown".into()
        }
        if e.model.is_empty() {
            e.model = if e.logical.is_empty() {
                "unknown".into()
            } else {
                e.logical.clone()
            }
        }
        let success = (200..400).contains(&e.status);
        if success && rand::random::<f64>() >= live.policy.sample {
            e.log = None
        }
        if e.log.is_none()
            || live.policy.capture == "none"
            || (live.policy.capture == "errors" && success)
        {
            e.wire.request.bytes = vec![];
            e.wire.response.bytes = vec![];
        }
        let mut events = std::mem::take(&mut live.prior);
        events.push(e);
        permit.send(usage::Item::Batch(events));
    }
}
struct Observed {
    body: Body,
    capture: Option<Capture>,
    status: u16,
    wire: Shared,
    json: Vec<u8>,
}
impl HttpBody for Observed {
    type Data = Bytes;
    type Error = restai_embed::Error;
    fn poll_frame(
        self: Pin<&mut Self>,
        cx: &mut Task<'_>,
    ) -> Poll<Option<Result<Frame<Bytes>, Self::Error>>> {
        let this = self.get_mut();
        let frame = std::task::ready!(Pin::new(&mut this.body).poll_frame(cx));
        let failed = matches!(frame, Some(Err(_)));
        let end = failed || frame.is_none() || this.body.is_end_stream();
        if let Some(c) = &this.capture {
            let live = c.context.0.lock().unwrap();
            let mut w = this.wire.lock().unwrap();
            if !w.raw || !w.parsed && !w.signals.stream {
                if let Some(bytes) = frame
                    .as_ref()
                    .and_then(|r| r.as_ref().ok())
                    .and_then(Frame::data_ref)
                {
                    if !w.raw {
                        w.push(bytes, live.elapsed());
                    }
                    if !w.parsed
                        && !w.signals.stream
                        && w.response.mime.contains("json")
                        && this.json.len() + bytes.len() <= MAX_JSON
                    {
                        this.json.extend_from_slice(bytes)
                    }
                }
                if end
                    && !this.json.is_empty()
                    && let Ok(v) = serde_json::from_slice(&this.json)
                {
                    w.signals.observe(&v, live.elapsed());
                }
            }
        }
        if end && let Some(mut capture) = this.capture.take() {
            capture.code = if failed { 502 } else { this.status };
        }
        Poll::Ready(frame)
    }
    fn is_end_stream(&self) -> bool {
        self.body.is_end_stream()
    }
    fn size_hint(&self) -> hyper::body::SizeHint {
        self.body.size_hint()
    }
}

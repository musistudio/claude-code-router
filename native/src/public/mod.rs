//! Public MIWU ingress. The public URL is never interpreted as a private RestAI
//! path. The trusted table selects both the upstream and its credentials.
mod access;
mod bridge;
pub mod config;
mod dispatch;
pub(crate) mod extensions;
mod fusion;
mod history;
mod logs;
mod mcp;
pub(crate) mod observe;
mod output;
mod overrides;
mod pipe;
mod pricing;
mod resources;
mod routing;
mod script;
mod signals;
mod socket;
#[cfg(test)]
mod tests;
mod tokens;
mod usage;
use crate::{Body, Startup, plugins};
use access::Key;
use bytes::Bytes;
use http::{HeaderMap, HeaderValue, Method, Request, Response};
use http_body_util::{BodyExt, Full, Limited};
use hyper::{body::Incoming, server::conn::http1, service::service_fn};
use hyper_util::rt::{TokioIo, TokioTimer};
use restai_embed::{EmbeddedGateway, Route};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    collections::{BTreeSet, HashMap},
    convert::Infallible,
    net::SocketAddr,
    path::PathBuf,
    sync::Arc,
    time::Duration,
};
use tokio::{
    net::TcpListener,
    sync::{mpsc, oneshot},
    task::JoinSet,
};
const MAX_JSON: usize = 64 * 1024 * 1024;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Plan {
    #[serde(skip)]
    pub(crate) runtime: Arc<extensions::Runtime>,
    gateway_config: Option<Value>,
    #[serde(skip)]
    dynamic: bool,
    #[serde(default)]
    tool_search: bool,
    listen: SocketAddr,
    bridge: Option<SocketAddr>,
    keys: Vec<Key>,
    bindings: Vec<Binding>,
    usage: Option<PathBuf>,
    #[serde(default)]
    observability: Value,
    #[serde(default)]
    billing: Value,
    #[serde(default)]
    pricing: Vec<Value>,
    #[serde(skip)]
    pub(crate) observers: Arc<observe::Registry>,
    #[serde(default)]
    fallback: Vec<String>,
    #[serde(default)]
    retries: usize,
    #[serde(default)]
    media: Vec<resources::Media>,
    #[serde(default)]
    overrides: HashMap<usize, overrides::Overrides>,
}
#[derive(Deserialize)]
struct Binding {
    provider: String,
    model: String,
    route: usize,
    #[serde(default)]
    streaming: bool,
    #[serde(default)]
    qualified_only: bool,
    #[serde(default)]
    forward_thinking: bool,
    #[serde(default)]
    strip_deferred: bool,
    resource: Option<usize>,
    #[serde(default)]
    credential: String,
    secret: Option<String>,
}
impl Binding {
    fn selector(&self) -> String {
        format!("{}/{}", self.provider, self.model)
    }
}

#[derive(Default)]
struct Models {
    exact: HashMap<String, Vec<usize>>,
    folded: HashMap<String, Vec<usize>>,
}
impl Models {
    fn insert(&mut self, selector: String, index: usize, complete: bool) {
        // The static bridge only owns a subset of models. Leave non-exact
        // lookups to the host, which can detect collisions with other providers.
        if complete {
            let matches = self.folded.entry(selector.to_lowercase()).or_default();
            // Provider names and their aliases may differ only in case.
            if matches.last() != Some(&index) {
                matches.push(index);
            }
        }
        self.exact.entry(selector).or_default().push(index);
    }

    fn lookup(&self, selector: &str) -> Option<&[usize]> {
        let selector = selector.trim();
        if let Some(indices) = self.exact.get(selector) {
            return Some(indices);
        }
        if self.folded.is_empty() {
            return None;
        }
        let normalized;
        let key = if let Some((provider, model)) = selector
            .split_once(',')
            .or_else(|| selector.split_once('/'))
        {
            normalized = format!("{}/{}", provider.trim(), model.trim());
            &normalized
        } else {
            selector
        };
        self.exact
            .get(key)
            .or_else(|| self.folded.get(&key.to_lowercase()))
            .map(Vec::as_slice)
    }
}

pub struct Gateway {
    config: Plan,
    table: HashMap<String, Models>,
    pub(super) timeout: Duration,
    routes: Vec<Route>,
    token: String,
    secrets: HashMap<String, String>,
    id: String,
    limits: access::Limits,
    usage: Option<mpsc::Sender<usage::Item>>,
    policy: observe::Policy,
    history: history::History,
}
pub struct Front {
    runtime: Arc<extensions::Runtime>,
    stop: oneshot::Sender<()>,
    task: tokio::task::JoinHandle<std::io::Result<()>>,
    writer: Option<usage::Writer>,
}
impl Front {
    pub async fn wait(&mut self) -> Result<(), config::Failure> {
        (&mut self.task).await??;
        Err("public listener exited".into())
    }
    pub async fn close(self) {
        let _ = self.stop.send(());
        let _ = self.task.await;
        self.runtime.close().await;
        if let Some(w) = self.writer {
            w.close().await
        }
    }
}
struct Server {
    gateway: Gateway,
    engines: Arc<Vec<EmbeddedGateway>>,
    resources: Arc<plugins::Resources>,
    core: SocketAddr,
    shutdown: tokio::sync::watch::Receiver<()>,
}
fn reply(code: u16, v: Value) -> Response<Body> {
    Response::builder()
        .status(code)
        .header("content-type", "application/json; charset=utf-8")
        .body(full(Bytes::from(v.to_string())))
        .unwrap()
}
fn full(bytes: Bytes) -> Body {
    Full::new(bytes)
        .map_err(|never| match never {})
        .boxed_unsync()
}
pub(super) fn error(code: u16, s: &str) -> Response<Body> {
    reply(code, json!({"error":{"message":s}}))
}
fn protocol(path: &str) -> Option<&'static str> {
    match path {
        "/v1/messages" => Some("anthropic"),
        "/v1/chat/completions" => Some("openai"),
        "/v1/responses" => Some("openai-responses"),
        "/v1beta/interactions" | "/v1/interactions" => Some("gemini-interactions"),
        s if (s.starts_with("/v1beta/models/") || s.starts_with("/v1/models/"))
            && (s.ends_with(":generateContent") || s.ends_with(":streamGenerateContent")) =>
        {
            Some("gemini")
        }
        _ => None,
    }
}
impl Gateway {
    pub fn new(config: Plan, startup: &Startup) -> Result<Self, config::Failure> {
        if config.bridge.is_some_and(|x| !x.ip().is_loopback()) {
            return Err("invalid host address".into());
        }
        let mut table: HashMap<String, Models> = HashMap::new();
        let complete = config.dynamic || config.bridge.is_none();
        let mut aliases: HashMap<&str, BTreeSet<String>> = HashMap::new();
        for p in &config.runtime.providers {
            if let Some(name) = p["name"].as_str() {
                if let (Some(id), Some(kind)) = (p["runtimeId"].as_str(), p["type"].as_str()) {
                    aliases
                        .entry(name)
                        .or_default()
                        .insert(format!("{id}::{kind}"));
                }
                for field in ["id", "provider", "runtimeId"] {
                    if let Some(id) = p[field].as_str().filter(|v| !v.is_empty() && *v != name) {
                        aliases.entry(name).or_default().insert(id.into());
                    }
                }
            }
        }
        for (index, b) in config.bindings.iter().enumerate() {
            let route = startup
                .routes
                .get(b.route)
                .ok_or("invalid public route index")?;
            let client = if b.streaming {
                "gemini-stream"
            } else {
                &route.client_protocol
            };
            let models = table.entry(client.into()).or_default();
            models.insert(b.selector(), index, complete);
            if let Some(ids) = aliases.get(b.provider.as_str()) {
                for id in ids {
                    models.insert(format!("{id}/{}", b.model), index, complete);
                }
            }
            if !b.qualified_only {
                models.insert(b.model.clone(), index, complete);
            }
        }
        Ok(Self {
            policy: observe::Policy::new(&config.observability),
            config,
            table,
            timeout: Duration::from_secs(startup.timeout_secs.clamp(2, 31_536_000)),
            limits: Default::default(),
            history: Default::default(),
            routes: startup.routes.clone(),
            token: startup.secrets["MIWU_INTERNAL"].clone(),
            secrets: startup.secrets.clone(),
            id: startup.runtime_id.clone(),
            usage: None,
        })
    }
    fn resolve(&self, client: &str, model: &str) -> Option<&[usize]> {
        let indices = self.table.get(client)?.lookup(model)?;
        let first = &self.config.bindings[indices[0]];
        indices
            .iter()
            .all(|&i| {
                self.config.bindings[i].provider == first.provider
                    && self.config.bindings[i].model == first.model
            })
            .then_some(indices)
    }
    pub async fn listen(
        mut self,
        engines: Arc<Vec<EmbeddedGateway>>,
        resources: Arc<plugins::Resources>,
        core: SocketAddr,
    ) -> Result<Front, config::Failure> {
        let listener = TcpListener::bind(self.config.listen)
            .await
            .map_err(|e| format!("Cannot listen on {}: {e}", self.config.listen))?;
        self.config.listen = listener.local_addr()?;
        let writer = self
            .config
            .usage
            .as_deref()
            .map(|path| {
                usage::Writer::open(
                    path,
                    self.policy.clone(),
                    pricing::Catalog::new(&self.config),
                )
            })
            .transpose()?;
        self.usage = writer.as_ref().map(|w| w.tx.clone());
        if self.config.bridge.is_none() {
            println!("miwu gateway listening on http://{}", self.config.listen)
        }
        let (shutdown, closing) = tokio::sync::watch::channel(());
        let runtime = self.config.runtime.clone();
        let state = Arc::new(Server {
            shutdown: closing,
            gateway: self,
            engines,
            resources,
            core,
        });
        let (stop, mut rx) = oneshot::channel();
        let task = tokio::spawn(async move {
            let mut connections = JoinSet::new();
            loop {
                tokio::select! {
                    _=&mut rx=>break,
                    Some(_)=connections.join_next()=>{},
                    result=listener.accept(),if connections.len()<1024=>{
                        let (stream,peer)=result?;
                        stream.set_nodelay(true)?;
                        let state=state.clone();
                        connections.spawn(async move{
                            let service=service_fn(move|req|{let state=state.clone();async move{Ok::<_,Infallible>(state.serve(req,peer).await)}});
                            let _=http1::Builder::new().timer(TokioTimer::new()).header_read_timeout(Duration::from_secs(15))
                                .serve_connection(TokioIo::new(stream),service).with_upgrades().await;
                        });
                    }
                }
            }
            drop(shutdown);
            connections.shutdown().await;
            Ok(())
        });
        Ok(Front {
            stop,
            task,
            writer,
            runtime,
        })
    }
}

impl Server {
    async fn serve(
        self: Arc<Self>,
        mut req: Request<Incoming>,
        peer: SocketAddr,
    ) -> Response<Body> {
        let capture = observe::Capture::ingress(&self.gateway, &mut req).await;
        let mut response = self.clone().route(req, peer).await;
        let h = response.headers_mut();
        if !h.contains_key("access-control-allow-origin") {
            h.insert(
                "access-control-allow-origin",
                format!("http://{}", self.gateway.config.listen)
                    .parse()
                    .unwrap(),
            );
            h.insert(
                "access-control-allow-methods",
                HeaderValue::from_static("GET,POST,PUT,PATCH,DELETE,OPTIONS"),
            );
            h.insert(
                "access-control-expose-headers",
                HeaderValue::from_static("Mcp-Session-Id"),
            );
            h.insert("access-control-allow-headers",HeaderValue::from_static("Content-Type, Authorization, X-API-Key, Last-Event-ID, Anthropic-Version, Anthropic-Beta, Mcp-Session-Id, MCP-Protocol-Version"));
        }
        match capture {
            Some(c) => c.response(response),
            None => response,
        }
    }
    async fn route(self: Arc<Self>, req: Request<Incoming>, peer: SocketAddr) -> Response<Body> {
        let gw = &self.gateway;
        let plan = &gw.config;
        let path = req.uri().path().trim_end_matches('/').to_string();
        let client = protocol(&path);
        let key = access::authorize(req.headers(), &plan.keys);
        let native_socket = plan.dynamic
            && !plan.tool_search
            && key.is_some()
            && path == "/v1/responses"
            && req.method() == Method::GET
            && req.headers().contains_key("upgrade")
            && gw.table.contains_key("openai-responses-ws")
            && ![
                "x-miwu-profile",
                "x-target-provider",
                "x-gateway-target-provider",
                "x-miwu-proxy-mode",
            ]
            .iter()
            .any(|k| req.headers().contains_key(*k));
        if let Some(addr) = plan.bridge
            && !native_socket
            && (req.method() != Method::POST
                || client.is_none()
                || key.is_none()
                || req.headers().contains_key("content-encoding")
                || req.headers().contains_key("upgrade")
                || req.uri().query().is_some()
                || req.uri().authority().is_some()
                || !gw.table.contains_key(client.unwrap())
                || (plan.dynamic
                    && [
                        "x-miwu-profile",
                        "x-target-provider",
                        "x-gateway-target-provider",
                        "x-miwu-proxy-mode",
                    ]
                    .iter()
                    .any(|h| req.headers().contains_key(*h))))
        {
            return bridge::forward(addr, req, peer, &self).await;
        }
        let runtime = &plan.runtime;
        if runtime.active() && client.is_some() {
            let ctx =
                extensions::context(req.method().as_str(), &path, req.headers(), &Value::Null);
            if let Err((code, msg)) = runtime.check("beforeAuth", &ctx).await {
                return error(code, &msg);
            }
        }
        if req.method() == Method::OPTIONS {
            return Response::builder()
                .status(204)
                .body(full(Bytes::new()))
                .unwrap();
        }
        if req.method() == Method::GET && matches!(path.as_str(), "/health" | "/ready") {
            let ready = self.engines.iter().all(|v| v.control().ready());
            return reply(
                if ready { 200 } else { 503 },
                json!({"status":if !ready{"unavailable"}else if path=="/ready"{"ready"}else{"ok"},"engine":"restai","runtimeId":gw.id,"ready":ready,"extensions":runtime.health().await}),
            );
        }
        let Some((owner, key)) = key else {
            return error(401, "Invalid or missing API key.");
        };
        if let Some(ctx) = req.extensions().get::<observe::Context>() {
            ctx.client(key, req.headers());
        }
        if req.method() == Method::GET && matches!(path.as_str(), "/v1/models" | "/models") {
            if let Some(r) = gw.limits.reject(owner, key, &Value::Null, 0) {
                return r;
            }
            let mut names: BTreeSet<_> = plan
                .bindings
                .iter()
                .filter(|b| key.allows(b))
                .map(Binding::selector)
                .collect();
            fusion::list(&plan.runtime.profiles, gw, key, &mut names);
            for p in &plan.media {
                for m in &p.models {
                    if key.permits(&p.provider, m) {
                        names.insert(format!("{}/{}", p.provider, m));
                    }
                }
            }
            return reply(
                200,
                json!({"object":"list","data":names.into_iter().map(|name|json!({"id":name,"object":"model","owned_by":"miwu"})).collect::<Vec<_>>() }),
            );
        }
        if path == "/v1/responses" && req.headers().contains_key("upgrade") {
            return socket::open(self, req, owner).await;
        }
        if runtime.active() && client.is_none() && runtime.has_route(req.method().as_str(), &path) {
            let (parts, body) = req.into_parts();
            let Ok(data) = Limited::new(body, MAX_JSON).collect().await else {
                return error(413, "Request body too large");
            };
            let input = serde_json::from_slice(&data.to_bytes()).unwrap_or(Value::Null);
            if let Some(r) = gw.limits.reject(owner, key, &input, 0) {
                return r;
            }
            return runtime
                .route(&parts, &path, &input)
                .await
                .unwrap_or_else(|| error(404, "Not found"));
        }
        let adapter = runtime.source(req.method().as_str(), &path);
        let Some(client) = client.or_else(|| adapter.as_ref().map(|_| "openai-responses")) else {
            return resources::serve(&self, req, &path, owner).await;
        };
        if req.method() != Method::POST {
            return error(405, "Expected POST");
        }
        if req
            .headers()
            .get("content-type")
            .is_some_and(|v| v.as_bytes().starts_with(b"multipart/"))
        {
            if let Some(addr) = plan.bridge {
                return bridge::forward(addr, req, peer, &self).await;
            }
            return resources::reject_upload(req).await;
        }
        let (mut parts, body) = req.into_parts();
        let Ok(collected) = Limited::new(body, MAX_JSON).collect().await else {
            return error(413, "Request body too large");
        };
        let bytes = collected.to_bytes();
        let mut payload = serde_json::from_slice::<Value>(&bytes).unwrap_or(Value::Null);
        // ToolHub runs in the host. Keep ordinary text on the native fast path.
        if plan.tool_search
            && match client {
                "anthropic" | "openai-responses" => {
                    payload["tools"].is_array()
                        || payload["previous_response_id"].is_string()
                        || payload["input"].as_array().is_some_and(|items| {
                            items.iter().any(|i| {
                                matches!(
                                    i["type"].as_str(),
                                    Some("tool_search_output" | "web_search_call")
                                )
                            })
                        })
                }
                "openai" => payload.get("web_search_options").is_some(),
                "gemini" => payload["tools"].as_array().is_some_and(|tools| {
                    tools.iter().any(|tool| {
                        tool.get("googleSearch").is_some() || tool.get("google_search").is_some()
                    })
                }),
                _ => false,
            }
            && let Some(addr) = plan.bridge
        {
            return bridge::forward(
                addr,
                Request::from_parts(parts, Full::new(bytes)),
                peer,
                &self,
            )
            .await;
        }
        if let Some(source) = &adapter {
            payload = match source.request(&path, &parts.headers, &payload).await {
                Ok(v) => v,
                Err((code, msg)) => return error(code, &msg),
            };
        }
        if (plan.dynamic || plan.bridge.is_none()) && !payload.is_object() {
            return error(400, "Expected a JSON object");
        }
        let selector = if client == "gemini" {
            let raw = path
                .split_once("/models/")
                .unwrap()
                .1
                .rsplit_once(':')
                .unwrap()
                .0;
            percent_encoding::percent_decode_str(raw)
                .decode_utf8_lossy()
                .into_owned()
        } else {
            payload["model"].as_str().unwrap_or_default().to_owned()
        };
        if let Some(ctx) = parts.extensions.get::<observe::Context>() {
            ctx.input(&selector, &bytes);
        }
        let source = if path.ends_with(":streamGenerateContent") {
            "gemini-stream"
        } else {
            client
        };
        let resolved = if runtime.active() && payload.is_object() {
            let mut ctx = extensions::context("POST", &path, &parts.headers, &payload);
            if let Err((code, msg)) = runtime
                .transform("beforeRouting", &mut ctx, &mut parts.headers, &mut payload)
                .await
            {
                return error(code, &msg);
            }
            if let Err((code, msg)) = runtime.check("beforeRouting", &ctx).await {
                return error(code, &msg);
            }
            match runtime.resolve(&ctx, plan).await {
                Ok(v) => v,
                Err((code, msg)) => return error(code, &msg),
            }
        } else {
            None
        };
        let choice = if let Some(v) = resolved {
            v
        } else {
            let model = payload["model"].as_str().unwrap_or(&selector).to_owned();
            routing::choose(
                gw,
                source,
                &path,
                key,
                &mut payload,
                &mut parts.headers,
                &model,
            )
            .await
        };
        let selected = fusion::select(&runtime.profiles, &choice.model);
        let target = selected
            .as_ref()
            .map_or(choice.model.as_str(), |(_, s)| s.as_str());
        if let Some(ctx) = parts.extensions.get::<observe::Context>() {
            ctx.decision(&choice.decision, target);
        }
        let indices = gw.resolve(source, target);
        if let Some(addr) = plan.bridge
            && !plan.dynamic
            && (indices.is_none() || !output::eligible(&payload, &parts.headers))
        {
            return bridge::forward(
                addr,
                Request::from_parts(parts, Full::new(bytes)),
                peer,
                &self,
            )
            .await;
        }
        let Some(indices) = indices else {
            return error(400, "Unknown or ambiguous provider/model");
        };
        if !payload.is_object() {
            return error(400, "Expected a JSON object");
        }
        if !key.allows(&plan.bindings[indices[0]]) {
            return error(403, "Model is not allowed");
        }
        let mut check = if runtime.active() {
            let mut ctx = extensions::context("POST", &path, &parts.headers, &payload);
            let b = &plan.bindings[indices[0]];
            runtime.target(&mut ctx, b, &gw.routes[b.route].upstream_protocol);
            if let Err((code, msg)) = runtime.check("beforePrecheck", &ctx).await {
                return error(code, &msg);
            }
            Some(ctx)
        } else {
            None
        };
        let rejected = gw.limits.reject(owner, key, &payload, 0);
        if let Some(ctx) = check.as_mut() {
            ctx["result"] = json!({"allow":rejected.is_none()});
            if let Err((code, msg)) = runtime.check("afterPrecheck", ctx).await {
                return error(code, &msg);
            }
        }
        if let Some(r) = rejected {
            return r;
        }
        let mut attempts = vec![indices.to_vec()];
        for s in &choice.fallback {
            if let Some(extra) = gw.resolve(source, s)
                && !attempts.iter().any(|group| group[0] == extra[0])
                && key.allows(&plan.bindings[extra[0]])
            {
                attempts.push(extra.to_vec());
            }
        }
        let turn = if let Some((profile, _)) = selected {
            match fusion::Turn::start(profile, &runtime.hub, &mut payload, client).await {
                Ok(t) => t,
                Err(s) => return error(400, s),
            }
        } else {
            None
        };
        let dispatch = dispatch::Dispatch {
            server: self.clone(),
            client,
            path,
            parts,
            choice,
            attempts,
            owner,
        };
        let Some(mut turn) = turn else {
            let res = dispatch.send(payload).await;
            if let Some(adapter) = adapter {
                return adapter
                    .response(res)
                    .await
                    .unwrap_or_else(|(code, msg)| error(code, &msg));
            }
            return res;
        };
        loop {
            let res = dispatch.send(payload.clone()).await;
            if turn.optimistic(&res) {
                return turn.relay(dispatch, payload, res);
            }
            match turn.advance(&runtime.hub, client, &mut payload, res).await {
                Ok(Some(response)) => return response,
                Ok(None) => continue,
                Err(message) => return error(502, message),
            }
        }
    }
}

// Match the managed retry policy, including Retry-After HTTP dates.
fn retry_delay(headers: &HeaderMap, attempt: usize) -> Duration {
    if let Some(raw) = headers.get("retry-after").and_then(|v| v.to_str().ok()) {
        let seconds = raw.trim().parse::<f64>().ok().or_else(|| {
            let retry = chrono::DateTime::parse_from_rfc2822(raw)
                .ok()?
                .timestamp_millis();
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .ok()?
                .as_millis();
            Some((retry as f64 - now as f64) / 1000.0)
        });
        if let Some(delay) = seconds.filter(|s| s.is_finite() && *s > 0.0) {
            return Duration::from_secs_f64(delay.clamp(0.001, 60.0));
        }
    }
    Duration::from_secs((1u64 << attempt.min(10)).min(30))
}

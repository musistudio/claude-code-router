#![forbid(unsafe_code)]
//! Public and private listeners have disjoint dispatch tables. Only resolved,
//! authenticated attempts may enter the internal RestAI table.
mod account_proxy;
mod cloud_edge;
mod compatibility;
mod inference;
mod plugins;
mod public;
use bytes::Bytes;
use http::{HeaderMap, Request, Response};
use http_body_util::{BodyExt, Full, combinators::UnsyncBoxBody};
use hyper::{body::Incoming, server::conn::http1, service::service_fn};
use hyper_util::rt::{TokioIo, TokioTimer};
use restai_embed::{
    AuthPolicy, EmbeddedGateway, GatewayConfig, MapSecrets, Route,
    plugin::{HttpContext, HttpPolicy, Registry},
};
use serde::Deserialize;
use std::{
    collections::HashMap,
    convert::Infallible,
    io::{BufRead, Read},
    net::SocketAddr,
    sync::Arc,
    time::Duration,
};
use tokio::{net::TcpListener, sync::oneshot, task::JoinSet};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Startup {
    public: Option<public::Plan>,
    listen: SocketAddr,
    runtime_id: String,
    secrets: HashMap<String, String>,
    routes: Vec<Route>,
    #[serde(default)]
    resources: Vec<String>,
    callback: Option<String>,
    timeout_secs: u64,
    upstream_proxy: restai_embed::UpstreamProxy,
}

// Never forward the host bearer, cookies or routing metadata.
struct MiwuHeaders {
    inference_timeout: Duration,
    observers: Option<Arc<public::observe::Registry>>,
    runtime: Option<Arc<public::extensions::Runtime>>,
    callback: Option<String>,
    client: reqwest::Client,
    trace_slots: Arc<tokio::sync::Semaphore>,
    trace_admissions: std::sync::Mutex<HashMap<String, tokio::sync::OwnedSemaphorePermit>>,
}
impl HttpPolicy for MiwuHeaders {
    fn upstream_headers(&self, client: &HeaderMap, outbound: &HeaderMap) {
        plugins::capture_host_headers(outbound);
        if let Some(registry) = &self.observers {
            registry.upstream_headers(client, outbound);
        }
    }

    fn compatible_conversion(&self) -> bool {
        true
    }

    fn websocket_headers(
        &self,
        _: &HttpContext<'_>,
        input: &HeaderMap,
        output: &mut HeaderMap,
    ) -> restai_embed::Result<()> {
        copy_provider_fields(input, output);
        Ok(())
    }

    fn prepare_inference<'a>(
        &'a self,
        context: &'a HttpContext<'_>,
        input: &'a HeaderMap,
        body: &'a restai_embed::buffer::BufferChain,
    ) -> Option<
        futures_util::future::BoxFuture<
            'a,
            restai_embed::Result<restai_embed::plugin::PreparedInference>,
        >,
    > {
        self.prepare(context, input, body)
    }

    fn observe_inference(
        &self,
        _: &HttpContext<'_>,
        input: &HeaderMap,
        body: &restai_embed::buffer::BufferChain,
    ) -> Option<Box<dyn restai_embed::plugin::InferenceObserver>> {
        if let Some(observer) = self.observers.as_ref().and_then(|r| r.start(input, body)) {
            return Some(observer);
        }
        Some(Box::new(plugins::Trace::start(self, input, body)?))
    }

    fn request(
        &self,
        _: &HttpContext<'_>,
        input: &HeaderMap,
        query: &mut Option<String>,
        output: &mut HeaderMap,
    ) -> restai_embed::Result<()> {
        if let Some(extra) = input.get("x-miwu-query").and_then(|v| v.to_str().ok()) {
            let current = query.get_or_insert_with(String::new);
            if !current.is_empty() {
                current.push('&');
            }
            current.push_str(extra);
        }
        if input.contains_key("x-miwu-prepare") {
            return Ok(());
        }
        copy_provider_fields(input, output);
        Ok(())
    }
}

// Only the authenticated gateway may populate this private namespace.
// Never let the internal HTTP client's own headers override agent metadata.
fn copy_provider_fields(input: &HeaderMap, output: &mut HeaderMap) {
    for (name, value) in input {
        if let Some(key) = name.as_str().strip_prefix("x-miwu-field-")
            && let Ok(name) = http::HeaderName::from_bytes(key.as_bytes())
        {
            output.insert(name, value.clone());
        }
    }
}

type Body = UnsyncBoxBody<Bytes, restai_embed::Error>;

async fn build_gateway(
    routes: &[Route],
    plugin: &Arc<MiwuHeaders>,
    secrets: &Arc<MapSecrets>,
    upstream_proxy: restai_embed::UpstreamProxy,
) -> restai_embed::Result<EmbeddedGateway> {
    let mut registry = Registry::builtins();
    for route in routes {
        registry.register_http_policy(&route.path, plugin.clone())?;
    }
    let timeout = plugin.inference_timeout.as_secs();
    let config = GatewayConfig {
        routes: routes.to_vec(),
        upstream_proxy,
        // RestAI charges six event buffers per same-protocol WS session.
        // Budget for eight concurrent sessions plus 128 MiB of HTTP traffic.
        max_buffered_body_bytes: (8 * 6 * 8 + 128) * 1024 * 1024,
        max_request_bytes: 64 * 1024 * 1024,
        max_response_bytes: 32 * 1024 * 1024,
        max_event_bytes: 8 * 1024 * 1024,
        upstream_header_timeout_secs: timeout,
        stream_idle_timeout_secs: timeout,
        heartbeat_secs: 15.min(timeout - 1),
        ..GatewayConfig::default()
    };
    EmbeddedGateway::builder(config)
        .registry(registry)
        .auth(AuthPolicy::ApiKey {
            secret: "MIWU_INTERNAL".into(),
        })
        .secrets(secrets.clone())
        .build()
        .await
}

async fn dispatch(
    exits: Arc<account_proxy::Gateways>,
    gateways: Arc<Vec<EmbeddedGateway>>,
    resources: Arc<plugins::Resources>,
    health: Bytes,
    plugin: Arc<MiwuHeaders>,
    mut request: Request<Incoming>,
) -> Result<Response<Body>, Infallible> {
    if request.method() == http::Method::GET && request.uri().path() == "/health" {
        let body = Full::new(health)
            .map_err(|never| match never {})
            .boxed_unsync();
        let mut response = Response::new(body);
        response.headers_mut().insert(
            "content-type",
            http::HeaderValue::from_static("application/json"),
        );
        return Ok(response);
    }
    let exit = match account_proxy::take(&mut request, &resources) {
        Ok(exit) => exit,
        Err(status) => return Ok(plugins::failure(status)),
    };
    let registry = plugin
        .observers
        .as_deref()
        .filter(|_| resources.authorized(request.headers()));
    let context = registry.and_then(|r| r.host_attempt(request.headers()));
    let header_log = if context.is_none() && resources.authorized(request.headers()) {
        request.headers_mut().remove("x-miwu-log-headers")
    } else {
        None
    };
    // Local providers finish in the plugin host. Associate the attempt with
    // the authenticated ingress without forwarding the request or any login.
    if request.method() == http::Method::POST
        && let Some(code) = request
            .uri()
            .path()
            .strip_prefix("/miwu-resource/local-attempt/")
    {
        let Some(ctx) = context else {
            return Ok(plugins::failure(http::StatusCode::UNAUTHORIZED));
        };
        let Ok(status) = code.parse::<http::StatusCode>() else {
            return Ok(plugins::failure(http::StatusCode::BAD_REQUEST));
        };
        ctx.status(status.as_u16());
        let body = Full::new(Bytes::new())
            .map_err(|never| match never {})
            .boxed_unsync();
        return Ok(Response::new(body));
    }
    if request.uri().path().starts_with("/miwu-resource/") {
        if let Some(ctx) = &context {
            request.extensions_mut().insert(ctx.clone());
        }
        if let Some(proxy) = exit {
            request.extensions_mut().insert(proxy);
        }
        let result = plugins::with_header_log(&plugin, header_log, resources.handle(request)).await;
        if let Some(ctx) = context {
            ctx.status(result.status().as_u16());
        }
        return Ok(result);
    }
    let index = request
        .uri()
        .path()
        .split('/')
        .nth(2)
        .and_then(|s| s.parse::<usize>().ok())
        .unwrap_or(0);
    let routed;
    let gateway = if let Some(proxy) = exit {
        let Ok(selected) = exits.get(index, &plugin, proxy).await else {
            return Ok(plugins::failure(http::StatusCode::BAD_GATEWAY));
        };
        routed = selected;
        &routed
    } else if let Some(gateway) = gateways.get(index / 1024) {
        gateway
    } else {
        return Ok(plugins::failure(http::StatusCode::NOT_FOUND));
    };
    // The desktop bridge may also request raw traces. Wait for capacity before
    // dispatch rather than silently substituting a converted body under load.
    let _ticket = if request.headers().contains_key("x-miwu-trace") {
        let id = public::config::id();
        let permit = plugin.trace_slots.clone().acquire_owned().await.unwrap();
        plugin
            .trace_admissions
            .lock()
            .unwrap()
            .insert(id.clone(), permit);
        request
            .headers_mut()
            .insert("x-miwu-admission", id.parse().unwrap());
        Some(plugins::Admission(&plugin, id))
    } else {
        None
    };
    let _observation = context
        .as_ref()
        .zip(registry)
        .map(|(ctx, r)| ctx.attach(r, request.headers_mut()));
    let result = plugins::with_header_log(
        &plugin,
        header_log,
        inference::handle(gateway, request, plugin.inference_timeout),
    )
    .await;
    if let Some(ctx) = context {
        ctx.status(result.status().as_u16());
    }
    Ok(result)
}

#[tokio::main(worker_threads = 2)]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = std::env::args_os().skip(1);
    let (mut startup, managed) = match args.next().as_deref().and_then(|s| s.to_str()) {
        Some("--cloud-edge") if args.next().is_none() => return cloud_edge::run().await,
        Some("--config") => {
            let path = args.next().ok_or("missing gateway configuration path")?;
            if args.next().is_some() {
                return Err("unexpected gateway argument".into());
            }
            (
                public::config::load(std::path::Path::new(&path)).await?,
                false,
            )
        }
        Some("--help") => {
            println!(
                "miwu-restai --config <gateway.json>
Without arguments the gateway accepts a private miwu startup message on stdin."
            );
            return Ok(());
        }
        Some(_) => return Err("expected --config <gateway.json>".into()),
        None => {
            let mut line = String::new();
            std::io::stdin()
                .lock()
                .take(16 * 1024 * 1024)
                .read_line(&mut line)?;
            (
                serde_json::from_str(&line).map_err(|_| "invalid miwu startup message")?,
                true,
            )
        }
    };
    if !startup.listen.ip().is_loopback() || (managed && startup.listen.port() == 0) {
        return Err("expected a loopback core address".into());
    }
    let (stop, mut stopped) = oneshot::channel();
    if managed {
        std::thread::spawn(move || {
            let _ = std::io::stdin().read(&mut [0]);
            let _ = stop.send(());
        });
    } else {
        tokio::spawn(async move {
            let _ = tokio::signal::ctrl_c().await;
            let _ = stop.send(());
        });
    }
    #[cfg(unix)]
    let mut terminate = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())?;
    let terminating = async {
        #[cfg(unix)]
        terminate.recv().await;
        #[cfg(not(unix))]
        std::future::pending::<()>().await;
    };
    tokio::pin!(terminating);
    public::config::prepare(&mut startup).await?;
    let observers = startup.public.as_ref().map(|p| p.observers.clone());
    let runtime = startup.public.as_ref().map(|p| p.runtime.clone());
    let public = startup
        .public
        .take()
        .map(|plan| public::Gateway::new(plan, &startup))
        .transpose()?;
    let resources = Arc::new(plugins::Resources::new(&startup)?);
    let plugin = Arc::new(MiwuHeaders {
        inference_timeout: Duration::from_secs(startup.timeout_secs.clamp(2, 31_536_000)),
        observers,
        runtime,
        callback: startup.callback,
        trace_slots: Arc::new(tokio::sync::Semaphore::new(16)),
        trace_admissions: Default::default(),
        client: reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(30))
            .build()?,
    });
    let mut gateways = Vec::new();
    let secrets = Arc::new(MapSecrets(startup.secrets));
    // RestAI limits each table to 1024 entries. Share credentials and the
    // host callback across independent tables on the same listener.
    for routes in startup.routes.chunks(1024) {
        let gateway =
            build_gateway(routes, &plugin, &secrets, startup.upstream_proxy.clone()).await?;
        gateways.push(gateway);
    }
    let exits = Arc::new(account_proxy::Gateways::new(startup.routes, secrets));
    let gateways = Arc::new(gateways);
    let health = Bytes::from(serde_json::to_vec(&serde_json::json!({
        "status": "ok", "runtimeId": startup.runtime_id, "core": "restai"
    }))?);
    let listener = TcpListener::bind(startup.listen).await?;
    let mut front = match public {
        Some(gateway) => Some(
            gateway
                .listen(gateways.clone(), resources.clone(), listener.local_addr()?)
                .await?,
        ),
        None => None,
    };
    let mut connections = JoinSet::new();
    loop {
        tokio::select! {
            _ = &mut stopped => break,
            _ = &mut terminating => break,
            result = async {front.as_mut().unwrap().wait().await}, if front.is_some() => return result,

            Some(_) = connections.join_next() => {},
            accepted = listener.accept(), if connections.len() < 1024 => {
                let (socket, _) = accepted?;
                let exits = exits.clone();
                let gateways = gateways.clone();
                let resources = resources.clone();
                let health = health.clone();
                let plugin=plugin.clone();
                connections.spawn(async move {
                    let service = service_fn(move |request| dispatch(exits.clone(), gateways.clone(), resources.clone(), health.clone(), plugin.clone(), request));
                    let _ = http1::Builder::new()
                        .timer(TokioTimer::new())
                        .header_read_timeout(Duration::from_secs(15))
                        .serve_connection(TokioIo::new(socket), service)
                        .with_upgrades()
                        .await;
                });
            }
        }
    }
    drop(listener);
    if let Some(front) = front {
        front.close().await;
    }
    for gateway in gateways.iter() {
        gateway.control().shutdown(Duration::from_secs(2)).await;
    }
    Ok(())
}

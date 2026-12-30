//! A dedicated outbound-only RestAI instance. No local listener, management
//! surface, cloud billing service, or wildcard fallback is installed.
use base64::{Engine, engine::general_purpose::STANDARD};
use restai_embed::{
    AuthPolicy, EmbeddedGateway, FederationChatOpener, FederationConfig, GatewayConfig, MapSecrets,
    OpenedChat,
};
use serde::Deserialize;
use serde_json::json;
use std::{
    collections::HashMap,
    io::{BufRead, Write},
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
    },
    time::Duration,
};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Edge {
    require_sealed_chat: bool,
    center: String,
    node: String,
    tunnel: String,
    peer: String,
    models: Vec<Export>,
    max_concurrency: Option<usize>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Export {
    name: String,
    model: String,
    protocol: String,
    url: String,
    key: Option<String>,
}

// One private pipe pair, no listening socket. Only the launching process can
// approve an exact request. Never use a peer-supplied request ID for correlation.
type Pending = Arc<Mutex<HashMap<u64, tokio::sync::oneshot::Sender<Option<OpenedChat>>>>>;
struct LocalGate {
    next: AtomicU64,
    pending: Pending,
    output: tokio::sync::mpsc::Sender<Vec<u8>>,
}
impl std::fmt::Debug for LocalGate {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("LocalGate")
    }
}
struct Ticket<'a>(&'a LocalGate, u64);
impl Drop for Ticket<'_> {
    fn drop(&mut self) {
        self.0.pending.lock().unwrap().remove(&self.1);
    }
}
impl FederationChatOpener for LocalGate {
    fn open<'a>(
        &'a self,
        proof: &'a str,
        body: &'a [u8],
    ) -> std::pin::Pin<Box<dyn std::future::Future<Output = Option<OpenedChat>> + Send + 'a>> {
        Box::pin(async move {
            if body.len() > 4 * 1024 * 1024 + 314 {
                return None;
            }
            let Ok(slot) = self.output.reserve().await else {
                return None;
            };
            let id = self.next.fetch_add(1, Ordering::Relaxed);
            let (reply, decision) = tokio::sync::oneshot::channel();
            self.pending.lock().unwrap().insert(id, reply);
            let _ticket = Ticket(self, id);
            let Ok(mut line) = serde_json::to_vec(&(id, proof, STANDARD.encode(body))) else {
                return None;
            };
            line.push(b'\n');
            slot.send(line);
            decision.await.ok().flatten()
        })
    }
}

pub async fn run() -> Result<(), Box<dyn std::error::Error>> {
    let mut line = String::new();
    std::io::stdin().lock().read_line(&mut line)?;
    let edge: Edge = serde_json::from_str(&line).map_err(|_| "invalid edge configuration")?;
    drop(line);
    if !edge.require_sealed_chat || edge.models.is_empty() {
        return Err("expected at least one shared model".into());
    }
    let max_inflight = edge
        .max_concurrency
        .unwrap_or(tokio::sync::Semaphore::MAX_PERMITS);
    if max_inflight == 0 {
        return Err("expected positive concurrency".into());
    }
    let path = "/v1/chat/completions";
    let mut secrets = HashMap::from([
        ("TUNNEL".to_owned(), edge.tunnel),
        ("PEER".to_owned(), edge.peer),
    ]);
    let mut deployments = Vec::new();
    let mut rules = Vec::new();
    let mut names = Vec::new();
    for (i, item) in edge.models.iter().enumerate() {
        let id = format!("model-{i}");
        let reference = item.key.as_ref().map(|key| {
            let reference = format!("PROVIDER_{i}");
            secrets.insert(reference.clone(), key.clone());
            reference
        });
        deployments.push(json!({
            "id": id, "model": item.model, "protocol": item.protocol,
            "url": item.url, "api_key_env": reference, "max_inflight": max_inflight
        }));
        rules.push(json!({"path": path, "model": item.name, "deployments": [id]}));
        names.push(&item.name);
    }
    // Fit the explicitly selected catalog, including JSON escaping and the
    // operation tag, without lowering the gateway's normal response budget.
    let mut defaults = GatewayConfig::default();
    defaults.observability.enabled = true;
    defaults.observability.usage = true;
    let catalog_bytes = names.iter().fold(4096, |n, name| n + name.len() * 2 + 96);
    let (output, mut queue) = tokio::sync::mpsc::channel::<Vec<u8>>(2);
    let pending: Pending = Default::default();
    let mut federation: FederationConfig = serde_json::from_value(json!({
        "node_id": edge.node,
        "reverse": { "center_url": edge.center, "token_env": "TUNNEL", "data_connections": 1 },
        "peers": [{ "id": "miwu-cloud", "share": true, "share_models": names,
                    "accept_token_env": "PEER" }]
    }))?;
    federation.chat_opener = Some(Arc::new(LocalGate {
        pending: pending.clone(),
        next: AtomicU64::new(1),
        output,
    }));
    let cfg = GatewayConfig {
        federation: Some(Arc::new(federation)),
        routes: vec![serde_json::from_value(json!({
            "path": path, "client_protocol": "openai", "upstream_protocol": "openai",
            "upstream_url": "http://127.0.0.1:1/unused"
        }))?],
        routing: serde_json::from_value(json!({"deployments": deployments, "models": rules}))?,
        max_inflight,
        max_reading: max_inflight,
        max_request_bytes: 4 * 1024 * 1024 + 314,
        max_response_bytes: defaults.max_response_bytes.max(catalog_bytes),
        max_buffered_body_bytes: defaults.max_buffered_body_bytes.max(catalog_bytes),
        ..defaults
    };
    drop((edge.models, deployments, rules));
    let gateway = EmbeddedGateway::builder(cfg)
        .registry(restai_embed::plugin::Registry::builtins())
        .auth(AuthPolicy::HostManaged)
        .secrets(Arc::new(MapSecrets(secrets)))
        .build()
        .await?;
    std::thread::spawn(move || {
        let mut out = std::io::stdout().lock();
        while let Some(frame) = queue.blocking_recv() {
            if out.write_all(&frame).and_then(|_| out.flush()).is_err() {
                break;
            }
        }
    });
    // The parent owns this sharing grant. Close it even if the CLI crashes.
    let (stop, stopped) = tokio::sync::oneshot::channel();
    std::thread::spawn(move || {
        for line in std::io::stdin().lock().lines() {
            let Ok(line) = line else { break };
            let Ok((id, grant)) = serde_json::from_str::<(u64, Option<(String, String)>)>(&line)
            else {
                break;
            };
            if let Some(reply) = pending.lock().unwrap().remove(&id) {
                let _ = reply.send(grant.and_then(|(body, key)| {
                    let json = STANDARD.decode(body).ok()?;
                    if json.len() > 4 * 1024 * 1024 {
                        return None;
                    }
                    Some(OpenedChat {
                        json,
                        response_key: STANDARD.decode(key).ok()?.try_into().ok()?,
                    })
                }));
            }
        }
        pending.lock().unwrap().clear();
        let _ = stop.send(());
    });
    let _ = stopped.await;
    gateway.control().shutdown(Duration::from_secs(2)).await;
    Ok(())
}

//! A dedicated outbound-only RestAI instance. No local listener, management
//! surface, cloud billing service, or wildcard fallback is installed.
use restai_embed::{AuthPolicy, EmbeddedGateway, GatewayConfig, MapSecrets};
use serde::Deserialize;
use serde_json::json;
use std::{
    collections::HashMap,
    io::{BufRead, Read},
    sync::Arc,
    time::Duration,
};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Edge {
    center: String,
    node: String,
    tunnel: String,
    peer: String,
    models: Vec<Export>,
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

pub async fn run() -> Result<(), Box<dyn std::error::Error>> {
    let mut line = String::new();
    std::io::stdin()
        .lock()
        .take(1024 * 1024)
        .read_line(&mut line)?;
    let edge: Edge = serde_json::from_str(&line).map_err(|_| "invalid edge configuration")?;
    drop(line);
    if !(1..=128).contains(&edge.models.len()) {
        return Err("expected 1 to 128 shared models".into());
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
            "url": item.url, "api_key_env": reference
        }));
        rules.push(json!({"path": path, "model": item.name, "deployments": [id]}));
        names.push(&item.name);
    }
    let cfg = GatewayConfig {
        federation: Some(Arc::new(serde_json::from_value(json!({
            "node_id": edge.node,
            "reverse": { "center_url": edge.center, "token_env": "TUNNEL", "data_connections": 1 },
            "peers": [{ "id": "miwu-cloud", "share": true, "share_models": names,
                        "accept_token_env": "PEER" }]
        }))?)),
        routes: vec![serde_json::from_value(json!({
            "path": path, "client_protocol": "openai", "upstream_protocol": "openai",
            "upstream_url": "http://127.0.0.1:1/unused"
        }))?],
        routing: serde_json::from_value(json!({"deployments": deployments, "models": rules}))?,
        max_inflight: 16,
        ..GatewayConfig::default()
    };
    let gateway = EmbeddedGateway::builder(cfg)
        .registry(restai_embed::plugin::Registry::builtins())
        .auth(AuthPolicy::HostManaged)
        .secrets(Arc::new(MapSecrets(secrets)))
        .build()
        .await?;
    println!("ready");
    // The parent owns this sharing grant. Close it even if the CLI crashes.
    let (stop, stopped) = tokio::sync::oneshot::channel();
    std::thread::spawn(move || {
        let _ = std::io::stdin().read(&mut [0]);
        let _ = stop.send(());
    });
    let _ = stopped.await;
    gateway.control().shutdown(Duration::from_secs(2)).await;
    Ok(())
}

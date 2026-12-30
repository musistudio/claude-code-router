//! Standalone gateway input. Only consumes the gateway subset of MIWU JSON.
//! No agent files are discovered or modified.
use super::{Binding, Key, Plan};
use crate::{Route, Startup};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde_json::{Value, json};
use std::{
    collections::{HashMap, HashSet},
    path::Path,
};

pub type Failure = Box<dyn std::error::Error>;
pub fn id() -> String {
    URL_SAFE_NO_PAD.encode(rand::random::<[u8; 24]>())
}

pub async fn load(path: &Path) -> Result<Startup, Failure> {
    let raw = std::fs::read(path)?;
    let mut c: Value = serde_json::from_slice(&raw)?;
    let gateway = &c["gateway"];
    let host = gateway["host"]
        .as_str()
        .or(c["HOST"].as_str())
        .unwrap_or("127.0.0.1");
    let port = gateway["port"]
        .as_u64()
        .or(c["PORT"].as_u64())
        .unwrap_or(3456);
    let listen = std::net::SocketAddr::new(host.parse()?, port.try_into()?);
    let mut plan = Plan {
        runtime: Default::default(),
        gateway_config: None,
        observability: c["observability"].clone(),
        billing: c["billing"].clone(),
        pricing: vec![],
        observers: Default::default(),
        dynamic: false,
        tool_search: false,
        listen,
        bridge: None,
        keys: vec![],
        bindings: vec![],
        usage: Some(path.with_file_name("usage.sqlite")),
        fallback: vec![],
        retries: 0,
        media: vec![],
        overrides: HashMap::new(),
    };
    if array(&c["Providers"]).iter().filter(|p| enabled(p)).any(|p| {
        array(&p["credentials"])
            .iter()
            .any(|item| enabled(item) && item["authRef"].is_string())
    }) {
        return Err("authRef requires the managed miwu account-scheduler plugin".into());
    }
    if c["profile"]["profiles"]
        .as_array()
        .is_some_and(|p| p.iter().any(enabled))
        || c["contextArchive"]["enabled"] == true
        || c["proxy"]["enabled"] == true
        || c["proxy"]["captureNetwork"] == true
    {
        return Err("this configuration requires the managed miwu plugin host".into());
    }
    for plugin in array(&c["plugins"]).iter().filter(|p| enabled(p)) {
        if plugin["id"] == "account-scheduler" || plugin["key"] == "account-scheduler" {
            return Err("account-scheduler requires the managed miwu plugin host".into());
        }
        let billing = &plugin["coreGateway"]["config"]["billing"];
        if billing.is_object() {
            if !array(&plugin["permissions"])
                .iter()
                .any(|p| p == "core-gateway-config")
            {
                return Err("Missing gateway plugin permission core-gateway-config".into());
            }
            super::extensions::merge(&mut plan.billing, billing);
        }
    }
    for entry in array(&c["APIKEYS"]) {
        if !enabled(entry) {
            continue;
        }
        let mut key: Key = serde_json::from_value(entry.clone())?;
        key.key = key.key.trim().to_owned();
        if !key.key.is_empty() {
            plan.keys.push(key)
        }
    }
    if let Some(key) = c["APIKEY"]
        .as_str()
        .map(str::trim)
        .filter(|v| !v.is_empty())
        && !plan.keys.iter().any(|k| k.key == key)
    {
        plan.keys
            .push(serde_json::from_value(json!({"key":key,"id":"legacy"}))?);
    }
    if plan.keys.is_empty() {
        return Err("a gateway API key is required".into());
    }
    let mut startup = Startup {
        listen: "127.0.0.1:0".parse()?,
        public: None,
        runtime_id: id(),
        secrets: HashMap::from([("MIWU_INTERNAL".to_string(), id())]),
        routes: vec![],
        resources: vec![],
        callback: None,
        timeout_secs: c["API_TIMEOUT_MS"]
            .as_u64()
            .or_else(|| c["API_TIMEOUT_MS"].as_str()?.parse().ok())
            .unwrap_or(600000)
            .div_ceil(1000),
        upstream_proxy: proxy(&c["proxy"]["upstream"])?,
    };
    configure(&mut startup, &mut plan, &mut c).await?;
    startup.public = Some(plan);
    Ok(startup)
}

// Managed mode provides only the gateway subset and already authenticated
// key records. Append public routes after the private table so the original
// resource IDs and all existing bridge URLs remain stable.
pub async fn prepare(startup: &mut Startup) -> Result<(), Failure> {
    if let Some(mut plan) = startup.public.take() {
        if let Some(mut config) = plan.gateway_config.take() {
            configure(startup, &mut plan, &mut config).await?;
            plan.dynamic = true;
        }
        startup.public = Some(plan);
    }
    Ok(())
}
async fn configure(startup: &mut Startup, plan: &mut Plan, c: &mut Value) -> Result<(), Failure> {
    plan.runtime = std::sync::Arc::new(super::extensions::Runtime::load(c).await?);
    if let Err(err) = providers(startup, plan, c) {
        plan.runtime.close().await;
        return Err(err);
    }
    Ok(())
}
fn providers(startup: &mut Startup, plan: &mut Plan, c: &Value) -> Result<(), Failure> {
    let fallback = &c["Router"]["fallback"];
    match fallback["mode"].as_str() {
        None | Some("off") => {}
        Some("model-chain") => plan.fallback = serde_json::from_value(fallback["models"].clone())?,
        Some("retry") => {
            plan.retries = fallback["retryCount"].as_u64().unwrap_or(1).min(9999) as usize
        }
        _ => return Err("invalid fallback mode".into()),
    }
    let mut names = std::collections::HashSet::new();
    for provider in array(&c["Providers"]).iter().filter(|x| enabled(x)) {
        let name = provider["name"].as_str().ok_or("missing provider name")?;
        if name.trim().is_empty() || !names.insert(name) {
            return Err("provider names must be unique".into());
        }
        if ["account", "transformer", "plugin"].iter().any(|k| {
            provider.get(k).is_some_and(|v| {
                !v.is_null()
                    && !v.as_array().is_some_and(Vec::is_empty)
                    && !v.as_object().is_some_and(serde_json::Map::is_empty)
            })
        }) {
            return Err("provider extensions require the managed miwu plugin host".into());
        }
        let capabilities = array(&provider["capabilities"]);
        let provider_models: Vec<String> = serde_json::from_value(provider["models"].clone())?;
        // A scoped address replaces only its own protocol on the named models.
        let mut overrides = HashSet::new();
        for cap in capabilities.iter().filter(|cap| enabled(cap)) {
            for model in array(&cap["models"]).iter().filter_map(Value::as_str) {
                overrides.insert((cap["type"].as_str(), model));
            }
        }
        let mut protocols = HashSet::new();
        for capability in if capabilities.is_empty() {
            std::slice::from_ref(provider)
        } else {
            capabilities
        } {
            if !enabled(capability) {
                continue;
            }
            let target = match capability["type"]
                .as_str()
                .unwrap_or("openai_chat_completions")
            {
                "anthropic_messages" => "anthropic",
                "openai_chat_completions" => "openai",
                "openai_responses" => "openai-responses",
                "gemini_generate_content" => "gemini",
                "gemini_interactions" => "gemini-interactions",
                "openai_image_generations" => "images",
                "openai_video_generations" | "xai_video_generations" => "videos",
                _ => return Err("unsupported provider type".into()),
            };
            let mut selected = provider_models.clone();
            if let Some(scope) = capability
                .get("models")
                .filter(|_| !capabilities.is_empty())
            {
                let scope: HashSet<String> = serde_json::from_value(scope.clone())?;
                selected.retain(|model| scope.contains(model));
            } else if !overrides.is_empty() {
                let protocol = capability["type"].as_str();
                selected.retain(|model| !overrides.contains(&(protocol, model.as_str())));
            }
            for model in &selected {
                if !protocols.insert((target, model.clone())) {
                    return Err("duplicate provider capability for model".into());
                }
            }
            if selected.is_empty() {
                continue;
            }
            let base = capability["baseUrl"]
                .as_str()
                .or(provider["baseUrl"].as_str())
                .or(provider["api_base_url"].as_str())
                .or(provider["baseurl"].as_str())
                .unwrap_or(match target {
                    "anthropic" => "https://api.anthropic.com",
                    "gemini" | "gemini-interactions" => {
                        "https://generativelanguage.googleapis.com/v1beta"
                    }
                    _ => "https://api.openai.com/v1",
                })
                .trim_end_matches('/');
            let base = if target == "anthropic" {
                base.strip_suffix("/v1").unwrap_or(base)
            } else {
                base
            };
            let verified = capability["endpoint"].as_str();
            let url = reqwest::Url::parse(base)?;
            if !matches!(url.scheme(), "https" | "http")
                || url.query().is_some()
                || url.fragment().is_some()
                || !url.username().is_empty()
                || url.password().is_some()
            {
                return Err("invalid provider base URL".into());
            }
            let mut credentials: Vec<_> = array(&provider["credentials"])
                .iter()
                .filter(|v| enabled(v))
                .collect();
            credentials.sort_by_key(|v| v["priority"].as_i64().unwrap_or(0));
            if credentials.is_empty() && array(&provider["credentials"]).is_empty() {
                credentials.push(provider)
            }
            for credential in credentials {
                if credential
                    .get("limits")
                    .is_some_and(|v| v.is_object() && !v.as_object().unwrap().is_empty())
                    || credential["account"].is_object()
                {
                    return Err(
                        "credential limits or account refresh require the managed gateway".into(),
                    );
                }
                let secret = credential["apiKey"]
                    .as_str()
                    .or(credential["api_key"].as_str())
                    .or(credential["apikey"].as_str())
                    .filter(|s| !s.is_empty())
                    .ok_or("missing provider API key")?;
                if matches!(secret, "miwu-local-agent-login" | "ccr-local-agent-login") {
                    return Err("Local account refresh requires the managed gateway".into());
                }
                let key = format!("MIWU_PUBLIC_PROVIDER_{}", startup.resources.len());
                startup.secrets.insert(key.clone(), secret.to_owned());
                let resource = startup.resources.len();
                startup.resources.push(base.into());
                if provider.get("extraHeaders").is_some() || provider.get("extraBody").is_some() {
                    plan.overrides.insert(
                        resource,
                        super::overrides::Overrides {
                            headers: provider["extraHeaders"].clone(),
                            body: provider["extraBody"].clone(),
                        },
                    );
                }
                let models = selected.clone();
                if matches!(target, "images" | "videos" | "openai" | "openai-responses") {
                    plan.media.push(super::resources::Media {
                        kind: if matches!(target, "images" | "videos") {
                            target.into()
                        } else {
                            "embeddings".into()
                        },
                        resource,
                        key: key.clone(),
                        provider: name.into(),
                        models: models.clone(),
                        credential: credential["id"].as_str().unwrap_or_default().into(),
                    });
                    if matches!(target, "images" | "videos") {
                        continue;
                    }
                }
                let mut shared = HashMap::new();
                for model in models {
                    if model.is_empty() {
                        return Err("empty provider model".into());
                    }
                    let flag = |name: &str| {
                        provider["modelMetadata"][model.as_str()][name]
                            .as_bool()
                            .or_else(|| provider[name].as_bool())
                    };
                    let forward_thinking = flag("forwardThinkingParameters").unwrap_or(false);
                    let strip_deferred = !flag("supportsDeferredTools").unwrap_or(true);
                    // Match encodeURIComponent in the managed endpoint builder.
                    const COMPONENT: &percent_encoding::AsciiSet =
                        &percent_encoding::NON_ALPHANUMERIC
                            .remove(b'-')
                            .remove(b'.')
                            .remove(b'_')
                            .remove(b'~')
                            .remove(b'!')
                            .remove(b'*')
                            .remove(b'\'')
                            .remove(b'(')
                            .remove(b')');
                    let encode =
                        |id: &str| percent_encoding::utf8_percent_encode(id, COMPONENT).to_string();
                    let encoded = encode(&model);
                    let version = if base.ends_with("/v1beta") || base.ends_with("/v1") {
                        base.into()
                    } else {
                        format!("{base}/v1beta")
                    };
                    let endpoint = match target {
                        "anthropic" if verified == Some(format!("{base}/messages").as_str()) => {
                            format!("{base}/messages")
                        }
                        "anthropic" => format!("{base}/v1/messages"),
                        "openai" => format!("{base}/chat/completions"),
                        "openai-responses" if base.ends_with("/responses") => base.into(),
                        "openai-responses" => format!("{base}/responses"),
                        "gemini-interactions"
                            if verified == Some(format!("{base}/v1/interactions").as_str()) =>
                        {
                            format!("{base}/v1/interactions")
                        }
                        "gemini-interactions" => format!("{version}/interactions"),
                        _ => {
                            // A Gemini catalog ID can include its resource prefix.
                            // Keep the original ID for the public model selector.
                            let id = model
                                .split_once('/')
                                .filter(|(prefix, _)| prefix.eq_ignore_ascii_case("models"))
                                .map_or_else(|| encoded.clone(), |(_, id)| encode(id));
                            format!("{version}/models/{id}:generateContent")
                        }
                    };
                    for client in [
                        "anthropic",
                        "openai",
                        "openai-responses",
                        "gemini",
                        "gemini-interactions",
                        "openai-responses-ws",
                    ] {
                        let ws = client == "openai-responses-ws";
                        if target == "openai-responses"
                            && matches!(
                                (
                                    capability["responsesTransport"]
                                        .as_str()
                                        .or(provider["responsesTransport"].as_str()),
                                    ws
                                ),
                                (Some("http"), true) | (Some("websocket"), false)
                            )
                        {
                            continue;
                        }
                        if (client == "gemini-interactions") != (target == "gemini-interactions") {
                            continue;
                        }
                        if ws
                            && (target != "openai-responses"
                                || (url.scheme() == "http"
                                    && !matches!(
                                        url.host_str(),
                                        Some("127.0.0.1" | "[::1]" | "localhost")
                                    )))
                        {
                            continue;
                        }
                        for streaming in [false, true] {
                            if streaming && client != "gemini" {
                                continue;
                            }
                            let route = if let Some(index) = shared.get(client) {
                                *index
                            } else {
                                let index = startup.routes.len();
                                let mut path = format!("/miwu/{index}");
                                if client == "gemini" {
                                    let op = if streaming {
                                        "streamGenerateContent"
                                    } else {
                                        "generateContent"
                                    };
                                    path.push_str(&format!("/models/{encoded}:{op}"));
                                }
                                let mut route = json!({"path":path,"client_protocol":client,"upstream_protocol":target,"upstream_url":endpoint,"api_key_env":key});
                                if plan.runtime.owns_auth() {
                                    route.as_object_mut().unwrap().remove("api_key_env");
                                }
                                if ws {
                                    route["upstream_protocol"] = json!(client);
                                    route["upstream_url"] =
                                        json!(endpoint.replacen("http", "ws", 1));
                                    route["upstream_model"] = json!(model);
                                    route.as_object_mut().unwrap().remove("api_key_env");
                                }
                                startup.routes.push(serde_json::from_value::<Route>(route)?);
                                if !ws && client != "gemini" && target != "gemini" {
                                    shared.insert(client, index);
                                }
                                index
                            };
                            plan.bindings.push(Binding {
                                provider: name.into(),
                                model: model.clone(),
                                route,
                                streaming,
                                qualified_only: false,
                                forward_thinking,
                                strip_deferred,
                                resource: Some(resource),
                                credential: credential["id"].as_str().unwrap_or_default().into(),
                                secret: Some(key.clone()),
                            });
                        }
                    }
                }
            }
        }
    }
    // A native capability wins. Otherwise prefer one target protocol and
    // retain only its credential chain, never retry on an unrelated endpoint.
    let mut chosen = HashMap::new();
    for b in &plan.bindings {
        let r = &startup.routes[b.route];
        let k = (&b.provider, &b.model, &r.client_protocol);
        let slot = chosen
            .entry((k.0.clone(), k.1.clone(), k.2.clone()))
            .or_insert(&r.upstream_protocol);
        if r.upstream_protocol == r.client_protocol {
            *slot = &r.upstream_protocol;
        }
    }
    plan.bindings.retain(|b| {
        let r = &startup.routes[b.route];
        chosen[&(
            b.provider.clone(),
            b.model.clone(),
            r.client_protocol.clone(),
        )] == &r.upstream_protocol
    });
    if plan.bindings.is_empty() && plan.media.is_empty() {
        return Err("no enabled models".into());
    }
    Ok(())
}
pub(super) fn enabled(v: &Value) -> bool {
    v["enabled"] != false && v["disabled"] != true
}
pub(super) fn array(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn proxy(p: &Value) -> Result<restai_embed::UpstreamProxy, Failure> {
    let mut result = restai_embed::UpstreamProxy {
        no_proxy: format!(
            "localhost,127.0.0.0/8,::1,{}",
            std::env::var("NO_PROXY")
                .or_else(|_| std::env::var("no_proxy"))
                .unwrap_or_default()
        ),
        ..Default::default()
    };
    match p["mode"].as_str() {
        None | Some("none") => {}
        Some("system") => {
            result.http = std::env::var("HTTP_PROXY")
                .or_else(|_| std::env::var("http_proxy"))
                .ok();
            result.https = std::env::var("HTTPS_PROXY")
                .or_else(|_| std::env::var("https_proxy"))
                .ok();
        }
        Some("custom") => {
            let x = &p["custom"];
            let mut url = reqwest::Url::parse("http://localhost")?;
            let server = x["server"]
                .as_str()
                .or(x["host"].as_str())
                .ok_or("missing proxy server")?
                .trim();
            let host = if server.contains("://") {
                reqwest::Url::parse(server)?
            } else {
                reqwest::Url::parse(&format!("http://{server}"))?
            };
            url.set_host(Some(host.host_str().ok_or("missing proxy host")?))?;
            url.set_port(Some(
                x["port"].as_u64().ok_or("missing proxy port")?.try_into()?,
            ))
            .map_err(|_| "proxy port")?;
            url.set_username(x["username"].as_str().unwrap_or_default())
                .map_err(|_| "proxy username")?;
            url.set_password(x["password"].as_str())
                .map_err(|_| "proxy password")?;
            result.http = Some(url.to_string());
            result.https = result.http.clone();
        }
        _ => return Err("invalid proxy mode".into()),
    }
    Ok(result)
}

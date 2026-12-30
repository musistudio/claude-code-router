use super::*;
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use futures_util::{StreamExt, stream};
use http_body_util::StreamBody;
use hyper::body::Frame;
use sha2::{Digest, Sha256};

// Managed routes with tool orchestration, agent-specific overrides, or other
// extensions are owned by their host plugin. Decide before a paid dispatch.
pub fn eligible(body: &Value, headers: &HeaderMap) -> bool {
    if headers.keys().any(|k| {
        matches!(
            k.as_str(),
            "x-target-provider"
                | "x-target-model"
                | "x-miwu-proxy-mode"
                | "x-gateway-target-provider"
                | "x-miwu-profile"
                | "x-codex-image-turn-id"
        )
    }) {
        return false;
    }
    body.as_object().is_some_and(|o| {
        o.keys().all(|k| {
            matches!(
                k.as_str(),
                "model"
                    | "messages"
                    | "max_tokens"
                    | "max_completion_tokens"
                    | "stream"
                    | "stream_options"
                    | "temperature"
                    | "top_p"
                    | "top_k"
                    | "system"
                    | "stop_sequences"
                    | "stop"
                    | "safeguards"
                    | "user"
                    | "metadata"
                    | "frequency_penalty"
                    | "presence_penalty"
                    | "seed"
                    | "thinking"
                    | "output_config"
                    | "reasoning_effort"
                    | "cache_control"
            )
        })
    }) && body["messages"].as_array().is_some_and(|a| {
        a.iter().all(|m| {
            matches!(
                m["role"].as_str(),
                Some("system" | "user" | "assistant" | "developer")
            ) && m.get("tool_calls").is_none()
                && (m["content"].is_string()
                    || m["content"]
                        .as_array()
                        .is_some_and(|blocks| blocks.iter().all(|p| p["type"] == "text")))
        })
    })
}
// Shared with the managed gateway. Evaluate client fields before applying
// trusted provider credentials, user overrides or plugin changes.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AgentHeaders {
    reserved: Vec<String>,
    reserved_prefixes: Vec<String>,
    sensitive_parts: Vec<String>,
    converted_prefixes: Vec<String>,
}
static AGENT_HEADERS: std::sync::LazyLock<AgentHeaders> = std::sync::LazyLock::new(|| {
    serde_json::from_str(include_str!("agent-headers.json")).expect("agent header policy")
});

fn allowed(name: &str, same_protocol: bool, target: &str) -> bool {
    let policy = &*AGENT_HEADERS;
    let k = name.replace('_', "-");
    if policy.reserved.contains(&k)
        || policy.reserved_prefixes.iter().any(|p| k.starts_with(p))
        || policy.sensitive_parts.iter().any(|p| k.contains(p))
    {
        return false;
    }
    if same_protocol || matches!(name, "user-agent" | "idempotency-key") {
        return true;
    }
    match name {
        "anthropic-beta" | "anthropic-version" => target == "anthropic",
        "openai-beta" | "openai-organization" | "openai-project" | "session_id" => {
            matches!(target, "openai" | "openai-responses")
        }
        _ => {
            k.starts_with("x-")
                && !k.contains("session")
                && !policy.converted_prefixes.iter().any(|p| k.starts_with(p))
        }
    }
}

fn connection_fields(h: &HeaderMap) -> Vec<http::HeaderName> {
    h.get_all("connection")
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|s| s.split(','))
        .filter_map(|s| http::HeaderName::try_from(s.trim()).ok())
        .collect()
}

pub fn strip_connection_fields(headers: &mut HeaderMap) {
    for name in connection_fields(headers) {
        if allowed(name.as_str(), true, "") {
            headers.remove(name);
        }
    }
}

pub fn forward(from: &HeaderMap, to: &mut HeaderMap, same_protocol: bool, target: &str) {
    let hop = connection_fields(from);
    for (name, v) in from {
        let k = name.as_str();
        if !hop.contains(name)
            && allowed(k, same_protocol, target)
            && let Ok(key) = http::HeaderName::try_from(format!("x-miwu-field-{k}"))
        {
            to.insert(key, v.clone());
        }
    }
}

fn block(v: &mut Value) -> bool {
    let key = match v["type"].as_str() {
        Some("tool_use") => "id",
        Some("tool_result") => "tool_use_id",
        _ => return false,
    };
    let Some(id) = v[key].as_str() else {
        return false;
    };
    if !id.is_empty()
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return false;
    }
    v[key] = Value::String(format!(
        "toolu_miwu_{}",
        URL_SAFE_NO_PAD.encode(Sha256::digest(id.as_bytes()))
    ));
    true
}
pub fn normalize(v: &mut Value) -> bool {
    let mut changed = false;
    if let Some(messages) = v.get_mut("messages").and_then(Value::as_array_mut) {
        for m in messages {
            changed |= normalize(m)
        }
    }
    if let Some(parts) = v.get_mut("content").and_then(Value::as_array_mut) {
        for p in parts {
            changed |= block(p)
        }
    }
    if let Some(p) = v.get_mut("content_block") {
        changed |= block(p)
    }
    changed
}
struct Monitor {
    usage: Option<observe::Context>,
    anthropic: bool,
    history: history::History,
    pending: Option<history::Pending>,
    index: usize,
}
impl Monitor {
    fn observe(&mut self, v: &mut Value) -> bool {
        if let Some(capture) = &mut self.usage {
            capture.parsed(v)
        }
        let mut changed = false;
        if let Some(p) = self.pending.as_ref() {
            let completed = v.get("type").is_none()
                || matches!(
                    v["type"].as_str(),
                    Some("response.completed" | "response.incomplete")
                );
            let result = if v.get("response").is_some() {
                &mut v["response"]
            } else {
                &mut *v
            };
            if result.get("id").is_some() && result["object"] == "response" {
                if let Some(store) = p.local_store {
                    result["store"] = json!(store);
                    changed = true;
                }
                if completed {
                    if result["store"] != false {
                        self.history.save(p, result, self.index);
                    }
                    self.pending = None;
                }
            }
        }
        changed || (self.anthropic && normalize(v))
    }
    fn line(&mut self, input: &[u8], out: &mut Vec<u8>) {
        if let Some(data) = input.strip_prefix(b"data:")
            && (data
                .windows(7)
                .any(|s| s == b"\"usage\"" || s == b"tool_us" || s == b"usageMe")
                || self.pending.is_some())
            && let Ok(mut parsed) = serde_json::from_slice::<Value>(data)
            && self.observe(&mut parsed)
        {
            out.extend_from_slice(b"data: ");
            serde_json::to_writer(&mut *out, &parsed).unwrap();
            out.push(b'\n');
        } else {
            out.extend_from_slice(input)
        }
    }
}
pub async fn adapt(
    result: Response<Body>,
    capture: Option<observe::Context>,
    client: &str,
    history: history::History,
    pending: Option<history::Pending>,
    index: usize,
) -> Response<Body> {
    let (mut parts, body) = result.into_parts();
    let mut monitor = Monitor {
        usage: capture,
        anthropic: client == "anthropic",
        history,
        pending,
        index,
    };
    parts.headers.remove("transfer-encoding");
    parts.headers.remove("connection");
    let streaming = parts
        .headers
        .get("content-type")
        .is_some_and(|v| v.as_bytes().starts_with(b"text/event-stream"));
    if !streaming {
        let Ok(data) = Limited::new(body, 32 * 1024 * 1024).collect().await else {
            return error(502, "Upstream response interrupted");
        };
        let mut bytes = data.to_bytes();
        if let Ok(mut v) = serde_json::from_slice::<Value>(&bytes)
            && monitor.observe(&mut v)
        {
            parts.headers.remove("content-length");
            bytes = Bytes::from(v.to_string());
        }
        return Response::from_parts(parts, full(bytes));
    }
    parts.headers.remove("content-length");
    // Assemble only incomplete lines. Never buffer the complete event stream.
    let frames = stream::unfold(
        (body.into_data_stream(), monitor, Vec::<u8>::new()),
        |(mut stream, mut monitor, mut pending)| async move {
            loop {
                let mut output = vec![];
                match stream.next().await {
                    Some(Ok(chunk)) => {
                        pending.extend_from_slice(&chunk);
                        let Some(last) = pending.iter().rposition(|c| *c == b'\n') else {
                            if pending.len() > 8 * 1024 * 1024 {
                                return Some((
                                    Err(restai_embed::Error::Limit("event size")),
                                    (stream, monitor, pending),
                                ));
                            }
                            continue;
                        };
                        for line in pending[..=last].split_inclusive(|c| *c == b'\n') {
                            monitor.line(line, &mut output)
                        }
                        pending.drain(..=last);
                    }
                    Some(Err(e)) => {
                        if let Some(capture) = &mut monitor.usage {
                            capture.status(502)
                        }
                        return Some((Err(e), (stream, monitor, pending)));
                    }
                    None if !pending.is_empty() => {
                        monitor.line(&pending, &mut output);
                        pending.clear();
                    }
                    None => return None,
                }
                return Some((
                    Ok(Frame::data(Bytes::from(output))),
                    (stream, monitor, pending),
                ));
            }
        },
    );
    Response::from_parts(parts, StreamBody::new(frames).boxed_unsync())
}

// Only declaration flags are optional. A schema property with the same name
// or a historical tool argument must remain untouched.
pub fn without_deferred(body: &mut Value) {
    fn declaration(tool: &mut Value) {
        if let Some(object) = tool.as_object_mut() {
            object.remove("defer_loading");
            if let Some(function) = object.get_mut("function") {
                declaration(function);
            }
            without_deferred(tool);
        }
    }
    if let Some(tools) = body.get_mut("tools").and_then(Value::as_array_mut) {
        for tool in tools {
            declaration(tool);
        }
    }
}

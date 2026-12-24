use super::*;
use std::sync::Mutex;
use subtle::ConstantTimeEq;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Key {
    pub key: String,
    pub id: String,
    pub name: Option<String>,
    pub expires_at: Option<String>,
    #[serde(default)]
    pub limits: Value,
    #[serde(default)]
    pub available_models: Vec<String>,
}
impl Key {
    pub fn active(&self) -> bool {
        self.expires_at.as_ref().is_none_or(|ts| {
            chrono::DateTime::parse_from_rfc3339(ts)
                .is_ok_and(|dt| dt.timestamp_millis() > now() as i64)
        })
    }
    pub fn allows(&self, b: &Binding) -> bool {
        self.permits(&b.provider, &b.model)
    }
    pub fn permits(&self, provider: &str, model: &str) -> bool {
        self.available_models.is_empty()
            || self
                .available_models
                .iter()
                .any(|name| name == model || name == &format!("{provider}/{model}"))
    }
}
pub fn authorize<'a>(headers: &HeaderMap, keys: &'a [Key]) -> Option<(usize, &'a Key)> {
    let raw = [
        "authorization",
        "x-api-key",
        "api-key",
        "x-goog-api-key",
        "x-mcp-key",
        "x-codex-access-token",
    ]
    .into_iter()
    .find_map(|k| headers.get(k)?.to_str().ok().filter(|s| !s.is_empty()))?;
    let token = if raw
        .get(..7)
        .is_some_and(|s| s.eq_ignore_ascii_case("bearer "))
    {
        &raw[7..]
    } else {
        raw
    }
    .trim();
    keys.iter().enumerate().find(|(_, k)| {
        !k.key.is_empty() && bool::from(k.key.as_bytes().ct_eq(token.as_bytes())) && k.active()
    })
}
fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
type WindowCounters = HashMap<(usize, &'static str), (u64, u64)>;
#[derive(Default)]
pub struct Limits(Mutex<WindowCounters>);
impl Limits {
    pub fn reject(&self, i: usize, key: &Key, body: &Value, files: u64) -> Option<Response<Body>> {
        let limits = &key.limits;
        if !limits.is_object() {
            return None;
        }
        let time = now();
        let input = [
            "messages",
            "system",
            "tools",
            "input",
            "instructions",
            "contents",
            "systemInstruction",
            "system_instruction",
        ]
        .iter()
        .filter_map(|k| body.get(*k))
        .filter(|v| !v.is_null())
        .map(|v| match v {
            Value::String(s) => s.encode_utf16().count(),
            _ => v.to_string().encode_utf16().count(),
        })
        .sum::<usize>();
        let output = ["max_completion_tokens", "max_tokens", "max_output_tokens"]
            .iter()
            .find_map(|k| body[*k].as_u64().filter(|v| *v > 0))
            .or_else(|| body["generationConfig"]["maxOutputTokens"].as_u64())
            .unwrap_or(1024);
        let tokens = if body.is_null() {
            0
        } else {
            output.saturating_add(input.div_ceil(4) as u64)
        };
        let images = files + image_count(body);
        let mut counters = self.0.lock().unwrap();
        let mut reservations = vec![];
        for (name, field, ms, metric, count) in [
            (
                "requests",
                "maxRequests",
                limits["windowMs"].as_u64().unwrap_or(60000),
                "requests",
                1,
            ),
            ("rpm", "rpm", 60000, "requests", 1),
            ("rph", "rph", 3600000, "requests", 1),
            ("rpd", "rpd", 86400000, "requests", 1),
            ("tpm", "tpm", 60000, "tokens", tokens),
            ("tph", "tph", 3600000, "tokens", tokens),
            ("tpd", "tpd", 86400000, "tokens", tokens),
            (
                "quota",
                "maxTokens",
                limits["quotaWindowMs"].as_u64().unwrap_or(86400000),
                "tokens",
                tokens,
            ),
            ("ipm", "ipm", 60000, "images", images),
            ("iph", "iph", 3600000, "images", images),
            ("ipd", "ipd", 86400000, "images", images),
        ] {
            let Some(limit) = limits[field].as_u64().filter(|v| *v > 0 && ms > 0) else {
                continue;
            };
            let window = time / ms;
            let used = counters
                .get(&(i, name))
                .filter(|(w, _)| *w == window)
                .map_or(0, |(_, n)| *n);
            if count > limit.saturating_sub(used) {
                return Some(reply(
                    429,
                    json!({"error":{"code":"rate_limit_exceeded","message":format!("API key {name} limit exceeded."),"details":{"limit":limit,"limit_name":name,"metric":metric,"requested":count,"used":used,"window_ms":ms}}}),
                ));
            }
            reservations.push(((i, name), (window, used + count)));
        }
        counters.extend(reservations);
        None
    }
}
fn image_count(v: &Value) -> u64 {
    match v {
        Value::Array(a) => a.iter().map(image_count).sum(),
        Value::Object(o) => {
            u64::from(
                matches!(
                    v["type"].as_str(),
                    Some("input_image" | "image" | "image_url")
                ) || o.contains_key("image_url")
                    || o.contains_key("input_image"),
            ) + o.values().map(image_count).sum::<u64>()
        }
        _ => 0,
    }
}

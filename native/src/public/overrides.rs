//! Declarative provider hooks. They only see trusted gateway configuration.
//! For cross-protocol requests apply body fields to the encoded vendor JSON.
use super::*;
use serde_json::Map;

#[derive(Deserialize)]
pub struct Overrides {
    pub headers: Value,
    pub body: Value,
}
fn fields(config: &Value, model: &str) -> Map<String, Value> {
    let mut fields = Map::new();
    if let Some(items) = config.as_array() {
        for item in items {
            if item["model"]
                .as_str()
                .is_some_and(|v| !v.is_empty() && v != model)
            {
                continue;
            }
            if let Some(data) = item
                .get("value")
                .or(item.get("headers"))
                .or(item.get("body"))
                .and_then(Value::as_object)
            {
                fields.extend(data.clone());
            }
        }
    } else if let Some(models) = config["models"].as_object() {
        if let Some(default) = config["default"].as_object() {
            fields.extend(default.clone());
        }
        if let Some(extra) = models.get(model).and_then(Value::as_object) {
            fields.extend(extra.clone());
        }
    } else if let Some(values) = config.as_object() {
        fields.extend(values.clone());
    }
    fields
}
impl Gateway {
    pub(super) fn overrides(&self, b: &Binding) -> Option<&Overrides> {
        self.config.overrides.get(&b.resource?)
    }
}
impl Overrides {
    pub fn headers(&self, out: &mut HeaderMap, model: &str) -> Result<(), &'static str> {
        for (name, v) in fields(&self.headers, model) {
            let k = name.to_ascii_lowercase();
            if matches!(
                k.as_str(),
                "host"
                    | "connection"
                    | "upgrade"
                    | "transfer-encoding"
                    | "content-length"
                    | "content-type"
                    | "cookie"
                    | "proxy-authorization"
                    | "authorization"
                    | "x-api-key"
                    | "x-goog-api-key"
            ) || k.starts_with("sec-websocket-")
                || k.starts_with("x-miwu-")
            {
                continue;
            }
            let value = match v {
                Value::String(s) => s,
                Value::Number(n) => n.to_string(),
                Value::Array(a) => a
                    .iter()
                    .filter_map(Value::as_str)
                    .collect::<Vec<_>>()
                    .join(", "),
                _ => continue,
            };
            // A forwarded client header and its provider override must not
            // compete when the transport unwraps x-miwu-field-*.
            out.remove(k.as_str());
            out.insert(
                http::HeaderName::try_from(format!("x-miwu-field-{k}"))
                    .map_err(|_| "Invalid provider header")?,
                HeaderValue::try_from(value).map_err(|_| "Invalid provider header")?,
            );
        }
        Ok(())
    }
    pub fn values(&self, model: &str) -> Map<String, Value> {
        let mut result = fields(&self.body, model);
        result.remove("model");
        result
    }
    pub fn merge(&self, v: &mut Value, model: &str) {
        if let Some(obj) = v.as_object_mut() {
            obj.extend(self.values(model));
        }
    }
}

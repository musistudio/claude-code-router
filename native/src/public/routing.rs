//! MIWU routing is evaluated on the public request, before a RestAI route
//! (and therefore a credential) is selected. A rule commits atomically.
use super::config::{array, enabled};
use super::*;
pub struct Choice {
    pub decision: Value,
    pub model: String,
    pub fallback: Vec<String>,
    pub retries: usize,
}
impl Choice {
    pub fn new(plan: &Plan, model: &str) -> Self {
        Self {
            decision: Value::Null,
            model: model.into(),
            fallback: plan.fallback.clone(),
            retries: plan.retries,
        }
    }
    fn fallback(&mut self, v: &Value) -> Option<()> {
        if v.is_null() {
            return Some(());
        }
        self.fallback.clear();
        self.retries = 0;
        match v["mode"].as_str()? {
            "model-chain" => self.fallback = serde_json::from_value(v["models"].clone()).ok()?,
            "retry" => {
                let n = v.get("retryCount").unwrap_or(&json!(1)).as_u64()?;
                if n > 9999 {
                    return None;
                }
                self.retries = n as usize;
            }
            "off" => (),
            _ => return None,
        }
        Some(())
    }
}
pub fn protected(k: &str) -> bool {
    matches!(
        k,
        "host"
            | "connection"
            | "upgrade"
            | "transfer-encoding"
            | "content-length"
            | "cookie"
            | "set-cookie"
            | "authorization"
            | "proxy-authorization"
            | "api-key"
            | "x-api-key"
            | "x-codex-access-token"
            | "x-mcp-key"
            | "x-goog-api-key"
    ) || k.starts_with("x-miwu-")
        || k.starts_with("x-auth-")
        || k.starts_with("sec-websocket-")
        || k.starts_with("x-forwarded-")
        || k.ends_with("-api-key")
        || k.ends_with("-token")
}
pub fn headers(h: &HeaderMap) -> Value {
    Value::Object(
        h.iter()
            .filter_map(|(k, v)| {
                if protected(k.as_str()) {
                    return None;
                }
                Some((k.to_string(), json!(v.to_str().ok()?)))
            })
            .collect(),
    )
}
fn literal(v: &Value) -> Value {
    v.as_str()
        .and_then(|s| serde_json::from_str(s).ok())
        .unwrap_or_else(|| v.clone())
}
fn string(v: &Value) -> String {
    v.as_str()
        .map(str::to_owned)
        .unwrap_or_else(|| v.to_string())
}
// A pattern can select a subset of an object's fields. Nested arrays still
// have to match in order and length, just as in the host's arrayElementMatches.
fn element_matches(actual: &Value, pattern: &Value) -> bool {
    match (actual, pattern) {
        (Value::Object(obj), Value::Object(fields)) => fields
            .iter()
            .all(|(key, expected)| obj.get(key).is_some_and(|v| element_matches(v, expected))),
        (Value::Array(items), Value::Array(expected)) => {
            items.len() == expected.len()
                && items
                    .iter()
                    .zip(expected)
                    .all(|(v, p)| element_matches(v, p))
        }
        _ => actual == pattern || comparable(actual, pattern).is_eq(),
    }
}
fn comparable(a: &Value, b: &Value) -> std::cmp::Ordering {
    let (x, y) = (string(a), string(b));
    match (x.trim().parse::<f64>(), y.trim().parse::<f64>()) {
        (Ok(m), Ok(n)) if m.is_finite() && n.is_finite() => m.partial_cmp(&n).unwrap(),
        _ => x.cmp(&y),
    }
}
fn contains(a: &Value, b: &Value, deep: bool) -> bool {
    if deep && a == b {
        return true;
    }
    match a {
        Value::String(s) => s.contains(&string(b)),
        Value::Array(list) => list
            .iter()
            .any(|v| element_matches(v, b) || (deep && contains(v, b, true))),
        Value::Object(obj) => deep && obj.values().any(|v| contains(v, b, true)),
        _ => deep && string(a).contains(&string(b)),
    }
}
fn get<'a>(mut a: &'a Value, path: &str) -> Option<&'a Value> {
    for k in path.split('.') {
        a = if a.is_array() {
            a.get(k.parse::<usize>().ok()?)?
        } else {
            a.get(k)?
        };
    }
    Some(a)
}
fn condition(c: &Value, input: &Value) -> bool {
    let Some(field) = c["left"]
        .as_str()
        .and_then(|s| s.trim().strip_prefix("request."))
    else {
        return false;
    };
    let actual = if let Some(name) = field
        .strip_prefix("header.")
        .or(field.strip_prefix("headers."))
    {
        input["headers"].get(name.to_ascii_lowercase())
    } else {
        match field {
            "auth.apiKeyId" | "auth.api_key_id" | "auth.sub" | "auth.keyId" | "auth.key_id" => {
                input.get("apiKeyId")
            }
            "token_count" => input.get("tokenCount"),
            _ => get(input, field).or_else(|| get(&input["body"], field)),
        }
    };
    let op = c["operator"].as_str().unwrap_or_default();
    let Some(a) = actual else {
        return matches!(op, "!=" | "not-contains");
    };
    let b = literal(&c["right"]);
    match op {
        "==" => a == &b || comparable(a, &b).is_eq(),
        "!=" => a != &b && !comparable(a, &b).is_eq(),
        ">" => comparable(a, &b).is_gt(),
        ">=" => comparable(a, &b).is_ge(),
        "<" => comparable(a, &b).is_lt(),
        "<=" => comparable(a, &b).is_le(),
        "starts-with" => string(a).starts_with(&string(&b)),
        "contains" | "contains-deep" => contains(a, &b, op == "contains-deep"),
        "not-contains" => !contains(a, &b, false),
        _ => false,
    }
}
pub fn change(body: &mut Value, path: &str, op: &str, value: Value, matched: Value) -> Option<()> {
    let mut target = body;
    let mut keys = path.split('.').peekable();
    if path.split('.').count() > 32 {
        return None;
    }
    while let Some(k) = keys.next() {
        if matches!(k, "" | "__proto__" | "constructor" | "prototype") {
            return None;
        }
        if target.is_null() {
            *target = json!({})
        }
        if let Value::Array(a) = target {
            let i = k.parse::<usize>().ok()?;
            if keys.peek().is_none() && op == "delete" {
                if i < a.len() {
                    a.remove(i);
                }
                return Some(());
            }
            target = a.get_mut(i)?;
        } else {
            let map = target.as_object_mut()?;
            if keys.peek().is_none() && op == "delete" {
                map.remove(k);
                return Some(());
            }
            target = map.entry(k).or_insert(Value::Null);
        }
    }
    if op == "set" {
        *target = value;
        return Some(());
    }
    if target.is_null() {
        *target = json!([])
    }
    let a = target.as_array_mut()?;
    match op {
        "array-append" => a.push(value),
        "array-prepend" => a.insert(0, value),
        "array-remove" => a.retain(|v| v != if matched.is_null() { &value } else { &matched }),
        "array-replace" => {
            for v in a.iter_mut().filter(|v| **v == matched) {
                *v = value.clone()
            }
        }
        _ => return None,
    }
    Some(())
}
fn text(v: &Value, n: usize) -> String {
    v.as_str()
        .map(str::to_owned)
        .unwrap_or_else(|| {
            array(v)
                .iter()
                .filter_map(|x| x["text"].as_str())
                .collect::<Vec<_>>()
                .join("\n")
        })
        .chars()
        .take(n)
        .collect()
}
fn input(body: &Value, h: &HeaderMap, path: &str, model: &str, key: &Key) -> Value {
    let msgs = array(&body["messages"]);
    let last = msgs
        .iter()
        .rev()
        .find(|m| m["role"] == "user")
        .unwrap_or(&Value::Null);
    let session = [
        "x-claude-code-session-id",
        "x-claude-session-id",
        "session_id",
        "x-session-id",
    ]
    .iter()
    .find_map(|name| h.get(*name)?.to_str().ok());
    json!({"model":model,"headers":headers(h),"body":body,"method":"POST","url":path,"sessionId":session,"apiKeyId":key.id,
        "tokenCount":tokens::estimate(body),"summary":{"messageCount":msgs.len(),"systemText":text(&body["system"],8192),
        "lastUserText":text(&last["content"],16384),"hasImage":msgs.iter().any(|m|array(&m["content"]).iter().any(|v|matches!(v["type"].as_str(),Some("image"|"image_url"|"input_image")))),
        "toolNames":array(&body["tools"]).iter().filter_map(|t|t["name"].as_str().or(t["function"]["name"].as_str())).take(128).collect::<Vec<_>>()}})
}
async fn evaluate(rule: &Value, input: &Value) -> Option<Value> {
    if let Some(c) = rule.get("condition")
        && !condition(c, input)
    {
        return None;
    }
    match rule["type"].as_str()? {
        "condition" if rule["condition"].is_object() => Some(json!(true)),
        "model-prefix"
            if input["model"]
                .as_str()?
                .starts_with(rule["pattern"].as_str()?.trim()) =>
        {
            Some(json!(true))
        }
        "script" => {
            let spec = &rule["script"];
            let source = if let Some(path) = spec["file"].as_str() {
                script::source(path).ok()?
            } else {
                spec["source"].as_str()?.into()
            };
            if source.len() > 5 * 1024 * 1024 {
                return None;
            }
            let mut input = input.clone();
            if input["body"].to_string().len() > 2 * 1024 * 1024 {
                input["body"] = json!({"__miwuBodyTruncated":true,"model":input["model"]});
            }
            let v = script::Worker::default()
                .ask(
                    json!({"op":"script","source":source,"input":input}),
                    spec["timeoutMs"].as_u64().unwrap_or(2000),
                )
                .await
                .ok()?;
            if v != true && (!v.is_object() || v["match"] == false)
                || v.to_string().len() > 65536
                || v.get("rewrites")
                    .is_some_and(|x| x.as_array().is_none_or(|a| a.len() > 32))
            {
                return None;
            }
            Some(v)
        }
        _ => None,
    }
}
fn apply(
    rule: &Value,
    result: &Value,
    body: &mut Value,
    h: &mut HeaderMap,
    plan: &Plan,
    model: &str,
) -> Option<Choice> {
    let mut selected = Choice::new(plan, model);
    let mut provider = None;
    let mut rewritten = false;
    let configured = rule
        .get("rewrite")
        .into_iter()
        .chain(array(&rule["rewrites"]))
        .map(|r| (r, false));
    for (r, dynamic) in configured.chain(array(&result["rewrites"]).iter().map(|r| (r, true))) {
        let k = r["key"].as_str()?.strip_prefix("request.")?;
        let op = r["operation"].as_str().unwrap_or("set");
        let parse = |v: &Value| if dynamic { v.clone() } else { literal(v) };
        if let Some(name) = k
            .strip_prefix("header.")
            .or_else(|| k.strip_prefix("headers."))
        {
            let name = name.to_ascii_lowercase();
            if protected(&name) {
                return None;
            }
            let key = http::HeaderName::try_from(&name).ok()?;
            match op {
                "delete" => {
                    h.remove(key);
                }
                "set" => {
                    let raw = string(r.get("value")?);
                    if name == "x-target-provider" {
                        provider = Some(raw.clone());
                    }
                    h.insert(key, HeaderValue::try_from(raw).ok()?);
                }
                _ => return None,
            }
        } else {
            let field = k.strip_prefix("body.")?;
            rewritten |= field == "model";
            change(body, field, op, parse(&r["value"]), parse(&r["match"]))?;
        }
    }
    let target = result.get("model").or_else(|| {
        if rewritten {
            body.get("model")
        } else {
            rule.get("target")
        }
    });
    let target = match target {
        Some(v) => v.as_str()?.trim(),
        None => model,
    };
    if target.is_empty() {
        return None;
    }
    selected.model = match provider {
        Some(name) if !target.starts_with(&format!("{name}/")) => format!("{name}/{target}"),
        _ => target.into(),
    };
    selected.fallback(result.get("fallback").unwrap_or(&rule["fallback"]))?;
    Some(selected)
}
pub async fn choose(
    gw: &Gateway,
    source: &str,
    path: &str,
    key: &Key,
    body: &mut Value,
    h: &mut HeaderMap,
    model: &str,
) -> Choice {
    let plan = &gw.config;
    let rt = &plan.runtime;
    let rules = array(&rt.router["rules"]);
    let mut choice = Choice::new(plan, model);
    if rules.is_empty() && rt.custom.is_none() {
        return choice;
    }
    let input = input(body, h, path, model, key);
    let known =
        |s: &str| gw.resolve(source, s).is_some() || fusion::select(&rt.profiles, s).is_some();
    if let Some(file) = &rt.custom
        && let Ok(code) = script::source(file)
    {
        let request = json!({"op":"custom","source":code,"input":input,
            "config":{"Router":rt.router,"Providers":rt.providers}});
        if let Ok(v) = script::Worker::default().ask(request, 2000).await
            && let Some(s) = v["model"].as_str().map(str::trim).filter(|x| known(x))
            && v["body"].is_object()
        {
            *body = v["body"].clone();
            choice.model = s.into();
            choice.decision = json!({"source":"custom-router"});
            return choice;
        }
    }
    for rule in rules.iter().filter(|r| enabled(r)) {
        let Some(result) = evaluate(rule, &input).await else {
            continue;
        };
        let (mut next, mut headers) = (body.clone(), h.clone());
        if let Some(mut pick) = apply(rule, &result, &mut next, &mut headers, plan, model)
            && known(&pick.model)
            && pick.fallback.iter().all(|v| known(v))
        {
            *body = next;
            *h = headers;
            pick.decision = json!({"source":"rule","ruleId":rule["id"],"ruleName":rule["name"]});
            return pick;
        }
    }
    choice
}

//! MIWU extension registry shared by public ingress and RestAI HttpPolicy.
mod adapters;
use super::config::{array, enabled};
use super::*;
use std::collections::HashSet;
use tokio::sync::Mutex;
type HookResult<T> = Result<T, (u16, String)>;
fn failed() -> (u16, String) {
    (500, "Gateway plugin failed".into())
}
fn status(v: &Value, default: u16) -> u16 {
    v.as_u64()
        .filter(|n| (100..=599).contains(n))
        .map_or(default, |v| v as u16)
}
struct Hook {
    meta: Value,
    worker: Arc<script::Worker>,
}
impl Hook {
    fn has(&self, name: &str) -> bool {
        array(&self.meta["methods"]).iter().any(|v| v == name)
    }
    async fn call(&self, method: &str, args: Value) -> HookResult<Value> {
        let key = if matches!(method, "publish" | "append") {
            "delivery"
        } else {
            "execution"
        };
        let ms = self.meta[key]["timeoutMs"].as_u64().unwrap_or(5000);
        let mut v = self
            .worker
            .ask(
                json!({"op":"invoke","id":self.meta["id"],"method":method,"args":args}),
                ms,
            )
            .await
            .map_err(|_| failed())?;
        if v["ok"] == false {
            return Err((
                status(&v["status"], 500),
                v["error"]
                    .as_str()
                    .unwrap_or("Gateway plugin rejected request")
                    .into(),
            ));
        }
        if v["ok"] == true {
            Ok(v["value"].take())
        } else {
            Ok(v)
        }
    }
}
#[derive(Default)]
pub struct Runtime {
    pub profiles: Vec<Value>,
    pub hub: mcp::Hub,
    pub router: Value,
    pub providers: Vec<Value>,
    pub custom: Option<String>,
    hooks: Vec<Hook>,
    initialized: Vec<usize>,
    rules: Vec<Value>,
    pending: std::sync::Mutex<HashMap<String, Value>>,
    stopped: Mutex<bool>,
}
pub(super) fn protocol_name(p: &str) -> &str {
    match p {
        "openai" => "openai_chat_completions",
        "openai-responses" => "openai_responses",
        "anthropic" => "anthropic_messages",
        "gemini" => "gemini_generate_content",
        "gemini-interactions" => "gemini_interactions",
        s => s,
    }
}
fn pattern(v: &Value, options: &[&Value]) -> bool {
    let pats = array(v);
    pats.is_empty()
        || pats.iter().filter_map(Value::as_str).any(|p| {
            let Ok(re) =
                regex::Regex::new(&format!("(?i)^{}$", regex::escape(p).replace("\\*", ".*")))
            else {
                return false;
            };
            options
                .iter()
                .any(|x| x.as_str().is_some_and(|s| re.is_match(s)))
        })
}
fn matches(m: &Value, ctx: &Value) -> bool {
    let core = &ctx["targetProviderConfig"];
    m["providerName"].as_str().is_none_or(|p| {
        core["name"]
            .as_str()
            .is_some_and(|name| p.eq_ignore_ascii_case(name))
    }) && (m["provider"].is_null()
        || m["provider"] == core["type"]
        || m["provider"] == ctx["targetProvider"])
        && pattern(&m["models"], &[&ctx["model"]])
        && pattern(
            &m["sourceAdapters"],
            &[&ctx["sourceAdapterKey"], &ctx["source"]["protocol"]],
        )
        && pattern(
            &m["sourceRoutes"],
            &[
                &ctx["source"]["metadata"]["sourceRoute"],
                &ctx["route"]["route"],
                &ctx["route"]["url"],
            ],
        )
}
pub fn context(method: &str, path: &str, h: &HeaderMap, body: &Value) -> Value {
    let source = protocol_name(protocol(path).unwrap_or(""));
    let adapter = match source {
        "openai_chat_completions" => "openai_chat",
        "gemini_generate_content" if path.contains(":stream") => "gemini_stream",
        "gemini_generate_content" => "gemini_generate",
        _ => source,
    };
    let route = format!("{method} {path}");
    json!({"request":{"method":method,"url":path,"body":body,"headers":routing::headers(h)},
        "model":body["model"],"sourceAdapterKey":adapter,"source":{"protocol":source,"adapterKey":adapter,"metadata":{"sourceRoute":route}},
        "route":{"method":method,"url":path,"route":route,"sourceRoute":route,"sourceAdapterKey":adapter},
        "requestBody":body,"standardRequest":body,"streaming":body["stream"]==true||path.contains(":stream")})
}
fn mutate(h: &mut HeaderMap, changes: &Value) {
    for k in array(&changes["remove"]).iter().filter_map(Value::as_str) {
        if !routing::protected(&k.to_lowercase()) {
            h.remove(k);
        }
    }
    for (k, v) in changes
        .get("set")
        .unwrap_or(changes)
        .as_object()
        .into_iter()
        .flatten()
    {
        let k = k.to_ascii_lowercase();
        if routing::protected(&k) || k == "remove" {
            continue;
        }
        if v.is_null() {
            h.remove(&k);
            continue;
        }
        if let (Ok(name), Ok(value)) = (
            http::HeaderName::try_from(k),
            HeaderValue::try_from(
                v.as_str()
                    .map(str::to_owned)
                    .unwrap_or_else(|| v.to_string()),
            ),
        ) {
            h.insert(name, value);
        }
    }
}
impl Runtime {
    pub async fn load(c: &mut Value) -> Result<Self, config::Failure> {
        let servers = c["gateway"]
            .get("mcpServers")
            .or(c.get("mcpServers"))
            .unwrap_or(&c["agent"]["mcpServers"]);
        let mut servers = array(servers).to_vec();
        servers.extend_from_slice(array(&c["toolHub"]["mcpServers"]));
        let mut rt = Self {
            profiles: array(&c["virtualModelProfiles"]).to_vec(),
            providers: array(&c["Providers"]).to_vec(),
            rules: array(&c["providerPlugins"]).to_vec(),
            router: c["Router"].clone(),
            custom: c["CUSTOM_ROUTER_PATH"]
                .as_str()
                .filter(|v| !v.is_empty())
                .map(str::to_string),
            hub: mcp::Hub::new(&Value::Array(servers)),
            ..Self::default()
        };
        if let Err(e) = rt.register(c).await {
            rt.close().await;
            return Err(e);
        }
        c["Providers"] = json!(rt.providers);
        rt.rules.retain(enabled);
        Ok(rt)
    }
    async fn register(&mut self, c: &Value) -> Result<(), config::Failure> {
        for ext in array(&c["plugins"]).iter().filter(|p| enabled(p)) {
            let core = &ext["coreGateway"];
            let permissions = array(&ext["permissions"]);
            let check = |s: &str| -> Result<(), config::Failure> {
                if permissions.iter().any(|p| p == s) {
                    Ok(())
                } else {
                    Err(format!("Missing gateway plugin permission {s}").into())
                }
            };
            if !array(&core["virtualModelProfiles"]).is_empty() {
                check("virtual-model-profiles")?;
                self.profiles
                    .extend_from_slice(array(&core["virtualModelProfiles"]));
            }
            if !array(&core["providerPlugins"]).is_empty() {
                check("core-provider-plugins")?;
                self.rules
                    .extend_from_slice(array(&core["providerPlugins"]));
            }
            for plugin in array(&core["plugins"]).iter().filter(|p| enabled(p)) {
                check("core-gateway-plugins")?;
                for rule in array(&plugin["providerHooks"]) {
                    let mut merged = plugin["match"].as_object().cloned().unwrap_or_default();
                    if let Some(o) = rule.as_object() {
                        merged.extend(o.clone());
                        self.rules.push(Value::Object(merged));
                    }
                }
                let Some(file) = plugin["modulePath"].as_str() else {
                    continue;
                };
                check("trusted-code")?;
                let worker = Arc::new(script::Worker::default());
                let ctx = json!({"config":{"providers":self.providers,"virtualModelProfiles":self.profiles,"providerPlugins":self.rules},"plugin":plugin});
                let code = script::source(file).map_err(|_| "Cannot read gateway plugin")?;
                let module = worker
                    .ask(json!({"op":"load","ctx":ctx,"source":code}), 5000)
                    .await
                    .map_err(|_| "Cannot load QuickJS gateway plugin")?;
                let mut ids = HashSet::new();
                for spec in array(&module["meta"]) {
                    let mut meta = spec.clone();
                    for field in [
                        "provider",
                        "providerName",
                        "models",
                        "sourceAdapters",
                        "sourceRoutes",
                    ] {
                        if meta[field].is_null() {
                            meta[field] = plugin["match"][field].clone();
                        }
                    }
                    if !meta["key"].is_null() {
                        for h in &mut self.hooks {
                            if h.meta["kind"] == meta["kind"] && h.meta["key"] == meta["key"] {
                                h.meta["disabled"] = json!(true);
                            }
                        }
                    }
                    self.hooks.push(Hook {
                        worker: worker.clone(),
                        meta,
                    });
                    if ids.insert(spec["id"].as_u64().ok_or("Invalid plugin component")?) {
                        self.initialized.push(self.hooks.len() - 1);
                        let h = self.hooks.last().unwrap();
                        for method in ["init", "ready"] {
                            if h.has(method)
                                && h.call(method, json!([ctx]))
                                    .await
                                    .map_err(|_| "Gateway plugin initialization failed")?
                                    == false
                                && method == "ready"
                            {
                                return Err("Gateway extension is not ready".into());
                            }
                        }
                    }
                }
                self.providers
                    .extend_from_slice(array(&module["providers"]));
                self.profiles.extend_from_slice(array(&module["profiles"]));
            }
        }
        Ok(())
    }
    pub async fn close(&self) {
        let mut closed = self.stopped.lock().await;
        if *closed {
            return;
        }
        *closed = true;
        for &i in self.initialized.iter().rev() {
            let h = &self.hooks[i];
            for method in ["drain", "flush", "close"] {
                if h.has(method) {
                    let _ = h.call(method, json!([])).await;
                }
            }
        }
        self.hub.close().await;
    }
    pub async fn health(&self) -> Value {
        let mut list = vec![];
        for &i in &self.initialized {
            let h = &self.hooks[i];
            if h.has("health") {
                let mut v = h.call("health", json!([])).await.unwrap_or(Value::Null);
                if !v.is_object() {
                    v = json!({"status":"unhealthy"})
                }
                v["key"] = h.meta["key"].clone();
                list.push(v);
            }
        }
        Value::Array(list)
    }
    fn hooks<'a>(&'a self, kind: &'a str, method: &'a str) -> impl Iterator<Item = &'a Hook> {
        self.hooks.iter().filter(move |h| {
            enabled(&h.meta)
                && (h.meta["kind"] == kind
                    || (kind == "providerPlugins" && h.meta["kind"] == "providerHooks"))
                && h.has(method)
        })
    }
    pub fn active(&self) -> bool {
        !self.hooks.is_empty()
    }
    pub async fn check(&self, method: &str, ctx: &Value) -> HookResult<()> {
        for h in self.hooks("requestHooks", method) {
            if !matches(&h.meta, ctx) {
                continue;
            }
            let v = h.call(method, json!([ctx])).await?;
            if v["allow"] == false {
                return Err((
                    status(&v["statusCode"], 403),
                    v["message"].as_str().unwrap_or("Denied").into(),
                ));
            }
        }
        Ok(())
    }
    pub async fn transform(
        &self,
        stage: &str,
        ctx: &mut Value,
        hdr: &mut HeaderMap,
        body: &mut Value,
    ) -> HookResult<()> {
        for h in self.hooks("requestTransforms", "transform") {
            if h.meta["stage"].as_str().unwrap_or("beforeRouting") != stage
                || !matches(&h.meta, ctx)
            {
                continue;
            }
            let v = h.call("transform", json!([ctx])).await?;
            if let Some(next) = v
                .get("requestBody")
                .or(v.get("standardRequest"))
                .filter(|b| b.is_object())
            {
                *body = next.clone();
                ctx["requestBody"] = next.clone();
                ctx["request"]["body"] = next.clone();
                ctx["standardRequest"] = next.clone();
            }
            mutate(hdr, &v["headers"]);
            ctx["request"]["headers"] = routing::headers(hdr);
        }
        Ok(())
    }
    pub async fn resolve(&self, ctx: &Value, plan: &Plan) -> HookResult<Option<routing::Choice>> {
        for h in self.hooks("routeResolvers", "resolve") {
            if !matches(&h.meta, ctx) {
                continue;
            }
            let v = h.call("resolve", json!([ctx])).await?;
            if !v.is_object() {
                continue;
            }
            let model = v["model"]
                .as_str()
                .or(ctx["model"].as_str())
                .ok_or_else(failed)?;
            let mut chain = array(&v["targetProviders"]).iter().filter_map(|p| {
                let name = p["providerName"].as_str().or(p.as_str())?;
                Some(format!("{name}/{}", p["model"].as_str().unwrap_or(model)))
            });
            let mut choice = routing::Choice::new(plan, model);
            choice.decision = json!({"source":"plugin"});
            if let Some(first) = chain.next() {
                choice.model = first;
                choice.fallback = chain.collect();
            } else if let Some(name) = v["targetProviderName"].as_str() {
                choice.model = format!("{name}/{model}");
            }
            return Ok(Some(choice));
        }
        Ok(None)
    }
    pub(super) fn target(&self, ctx: &mut Value, b: &Binding, protocol: &str) {
        let kind = protocol_name(protocol);
        ctx["model"] = json!(b.model);
        ctx["targetProviderConfig"] =
            json!({"name":b.provider,"publicName":b.provider,"type":kind});
        ctx["targetProvider"] = json!(kind.split('_').next());
    }
}

// A single-use handle ties a RestAI encoded request to this exact attempt.
// Cancellation, rejection and retries all release the original context.
pub struct Attempt<'a>(&'a Runtime, String);
impl Drop for Attempt<'_> {
    fn drop(&mut self) {
        self.0.pending.lock().unwrap().remove(&self.1);
    }
}
fn render(v: &mut Value, model: &str) {
    match v {
        Value::String(s) => {
            *s = s.replace("{{ model }}", model).replace("{{model}}", model);
        }
        Value::Array(a) => {
            for v in a {
                render(v, model)
            }
        }
        Value::Object(o) => {
            for v in o.values_mut() {
                render(v, model)
            }
        }
        _ => (),
    }
}
pub(super) fn merge(target: &mut Value, source: &Value) {
    if let Some(fields) = source.as_object().filter(|_| target.is_object()) {
        for (k, v) in fields {
            merge(&mut target[k], v)
        }
    } else {
        *target = source.clone()
    }
}
fn strict(v: &mut Value) {
    if let Some(tools) = v.as_array_mut() {
        for tool in tools {
            if tool["type"] == "namespace" {
                strict(&mut tool["tools"])
            }
            if tool["type"] == "function" && !tool["strict"].is_boolean() {
                tool["strict"] = json!(false)
            }
        }
    }
}
impl Runtime {
    // RestAI normally injects the credential. When a rule must be able to
    // remove it, make this policy the sole owner of upstream authorization.
    pub fn owns_auth(&self) -> bool {
        self.rules.iter().any(|r| r["auth"].is_object())
            || self
                .hooks("providerPlugins", "authenticate")
                .next()
                .is_some()
    }
    pub fn needs_provider(&self, client: &str, upstream: &str) -> bool {
        self.active()
            || !self.rules.is_empty()
            || (client == "anthropic" && upstream == "openai-responses")
    }
    pub fn attach(
        &self,
        mut ctx: Value,
        url: &str,
        headers: &mut HeaderMap,
        secret: Option<&str>,
    ) -> Option<Attempt<'_>> {
        if self.owns_auth() {
            ctx["targetProviderConfig"]["apikey"] = json!(secret?);
        }
        let mut query = vec![];
        let model = ctx["model"].as_str().unwrap_or_default();
        for rule in self.rules.iter().filter(|r| matches(r, &ctx)) {
            for field in ["auth", "request"] {
                for name in array(&rule[field]["removeHeaders"])
                    .iter()
                    .filter_map(Value::as_str)
                {
                    let key = name.to_ascii_lowercase();
                    headers.remove(format!("x-miwu-field-{key}"));
                    if !routing::protected(&key) {
                        headers.remove(key);
                    }
                }
                let mut q = rule[field]["query"].clone();
                render(&mut q, model);
                for (k, v) in q.as_object().into_iter().flatten() {
                    if let Some(s) = v.as_str() {
                        let encode = |s: &str| {
                            percent_encoding::utf8_percent_encode(
                                s,
                                percent_encoding::NON_ALPHANUMERIC,
                            )
                            .to_string()
                        };
                        query.push(format!("{}={}", encode(k), encode(s)));
                    }
                }
            }
        }
        if !query.is_empty() {
            headers.insert("x-miwu-query", HeaderValue::try_from(query.join("&")).ok()?);
        }
        ctx["url"] = json!(url);
        let id = config::id();
        headers.insert("x-miwu-native", HeaderValue::try_from(&id).ok()?);
        self.pending.lock().unwrap().insert(id.clone(), ctx);
        Some(Attempt(self, id))
    }
    pub async fn prepare(
        &self,
        id: &str,
        mut body: Value,
    ) -> restai_embed::Result<restai_embed::plugin::PreparedInference> {
        let fail = || restai_embed::Error::Plugin("Gateway provider preparation failed".into());
        let mut ctx = self.pending.lock().unwrap().remove(id).ok_or_else(fail)?;
        let model = ctx["model"].as_str().unwrap_or_default().to_owned();
        let mut headers = json!({});
        if let Some(key) = ctx["targetProviderConfig"]["apikey"].as_str() {
            match ctx["targetProviderConfig"]["type"].as_str() {
                Some("anthropic_messages") => headers["x-api-key"] = json!(key),
                Some("gemini_generate_content" | "gemini_interactions") => {
                    headers["x-goog-api-key"] = json!(key)
                }
                _ => headers["authorization"] = json!(format!("Bearer {key}")),
            }
        }
        if ctx["targetProviderConfig"]["type"] == "openai_responses"
            && ctx["source"]["protocol"] == "anthropic_messages"
        {
            if let Some(t) = body.get_mut("tools") {
                strict(t)
            }
            let hdr = &ctx["request"]["headers"];
            if let Some(session) = hdr["x-claude-code-session-id"]
                .as_str()
                .or(hdr["x-claude-session-id"].as_str())
            {
                if body["prompt_cache_key"].is_null() {
                    body["prompt_cache_key"] = json!(session);
                }
                headers["session_id"] = json!(session);
            }
        }
        for r in self.rules.iter().filter(|r| matches(r, &ctx)) {
            for field in ["auth", "request"] {
                let mut patch = r[field].clone();
                render(&mut patch, &model);
                for k in array(&patch["removeHeaders"])
                    .iter()
                    .filter_map(Value::as_str)
                {
                    headers
                        .as_object_mut()
                        .unwrap()
                        .remove(&k.to_ascii_lowercase());
                }
                for (name, value) in patch["headers"].as_object().into_iter().flatten() {
                    headers[name.to_ascii_lowercase()] = value.clone();
                }
                for path in array(&patch["bodyRemove"]).iter().filter_map(Value::as_str) {
                    routing::change(&mut body, path, "delete", Value::Null, Value::Null);
                }
                if patch["bodyMerge"].is_object() {
                    merge(&mut body, &patch["bodyMerge"]);
                }
                for (path, value) in patch["bodySet"].as_object().into_iter().flatten() {
                    routing::change(&mut body, path, "set", value.clone(), Value::Null)
                        .ok_or_else(fail)?;
                }
            }
        }
        ctx["upstreamRequest"] =
            json!({"body":body,"headers":headers,"url":ctx["url"],"method":"POST"});
        for h in &self.hooks {
            if !enabled(&h.meta)
                || !matches!(
                    h.meta["kind"].as_str(),
                    Some("providerHooks" | "providerPlugins")
                )
                || !matches(&h.meta, &ctx)
            {
                continue;
            }
            for method in ["authenticate", "transformRequest"] {
                if h.has(method) {
                    let v = h.call(method, json!([ctx])).await.map_err(|_| fail())?;
                    if v.is_object() {
                        ctx["upstreamRequest"] = v
                    }
                }
            }
        }
        let out = &ctx["upstreamRequest"];
        if out["url"] != ctx["url"] || !out["body"].is_object() {
            return Err(fail());
        }
        let mut fields = HeaderMap::new();
        for (k, v) in out["headers"].as_object().into_iter().flatten() {
            let k = k.to_ascii_lowercase();
            if routing::protected(&k)
                && !matches!(k.as_str(), "authorization" | "x-api-key" | "x-goog-api-key")
            {
                continue;
            }
            if let Some(s) = v.as_str() {
                fields.insert(
                    http::HeaderName::try_from(k).map_err(|_| fail())?,
                    HeaderValue::try_from(s).map_err(|_| fail())?,
                );
            }
        }
        Ok(restai_embed::plugin::PreparedInference {
            headers: fields,
            body: serde_json::to_vec(&out["body"])?.into(),
        })
    }
    async fn publish(&self, ctx: &Value, code: u16, usage: &Value) {
        let mut event = json!({"eventId":config::id(),"model":ctx["model"],"provider":ctx["targetProviderConfig"]["name"],"statusCode":code,"usage":usage});
        for h in self.hooks("billingEventHooks", "transform") {
            if matches(&h.meta, ctx)
                && let Ok(value) = h.call("transform", json!([{"event":event}])).await
                && value.is_object()
            {
                event = value
            }
        }
        let mut seen = HashSet::new();
        for h in &self.hooks {
            let method = match h.meta["kind"].as_str() {
                Some("billingPublishers" | "eventPublishers") => "publish",
                Some("billingOutboxes" | "eventOutboxes") => "append",
                _ => continue,
            };
            if !h.has(method)
                || !enabled(&h.meta)
                || !matches(&h.meta, ctx)
                || !seen.insert((Arc::as_ptr(&h.worker) as usize, h.meta["id"].as_u64()))
            {
                continue;
            }
            let max = h.meta["delivery"]["maxAttempts"]
                .as_u64()
                .unwrap_or(1)
                .clamp(1, 10);
            for n in 1..=max {
                if let Ok(r) = h
                    .call(method, json!([event,{"attempt":n,"maxAttempts":max}]))
                    .await
                    && r != false
                {
                    break;
                }
                if n == max {
                    eprintln!("Gateway event delivery exhausted");
                }
            }
        }
    }
    pub async fn response(
        &self,
        mut ctx: Value,
        res: Response<Body>,
    ) -> HookResult<Response<Body>> {
        let (mut parts, mut body) = res.into_parts();
        let stream = parts
            .headers
            .get("content-type")
            .is_some_and(|v| v.as_bytes().starts_with(b"text/event-stream"));
        let mut usage = Value::Null;
        if stream {
            for h in self.hooks("streamHooks", "transformResponse") {
                if !matches(&h.meta, &ctx) {
                    continue;
                }
                ctx["upstreamResponse"] = json!({"status":parts.status.as_u16(),"headers":routing::headers(&parts.headers),"body":null});
                let v = h.call("transformResponse", json!([ctx])).await?;
                mutate(&mut parts.headers, &v["headers"]);
                if let Some(s) = v["body"].as_str() {
                    body = full(Bytes::copy_from_slice(s.as_bytes()));
                    parts.headers.remove("content-length");
                }
                parts.status =
                    http::StatusCode::from_u16(status(&v["status"], parts.status.as_u16()))
                        .map_err(|_| failed())?;
            }
        } else if self
            .hooks
            .iter()
            .any(|h| h.has("transformResponse") || h.has("publish") || h.has("append"))
        {
            let bytes = Limited::new(body, MAX_JSON)
                .collect()
                .await
                .map_err(|_| failed())?
                .to_bytes();
            if let Ok(mut data) = serde_json::from_slice::<Value>(&bytes) {
                usage = data["usage"].clone();
                for (kind, field) in [
                    ("providerPlugins", "upstreamPayload"),
                    ("responseHooks", "responsePayload"),
                ] {
                    for h in self.hooks(kind, "transformResponse") {
                        if !matches(&h.meta, &ctx) {
                            continue;
                        }
                        ctx[field] = data.clone();
                        let v = h.call("transformResponse", json!([ctx])).await?;
                        if kind == "providerPlugins" {
                            if !v.is_null() {
                                data = v;
                            }
                        } else {
                            if let Some(d) = v.get("responsePayload") {
                                data = d.clone();
                            }
                            mutate(&mut parts.headers, &v["headers"]);
                            parts.status = http::StatusCode::from_u16(status(
                                &v["statusCode"],
                                parts.status.as_u16(),
                            ))
                            .map_err(|_| failed())?;
                        }
                    }
                }
                parts.headers.remove("content-length");
                body = full(Bytes::from(data.to_string()));
            } else {
                body = full(bytes)
            }
        }
        self.publish(&ctx, parts.status.as_u16(), &usage).await;
        Ok(Response::from_parts(parts, body))
    }
}

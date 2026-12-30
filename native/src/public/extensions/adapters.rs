//! Legacy routes and adapters share the authenticated dispatch table. The
//! transport only accepts suffixes relative to the selected provider base.
use super::*;
fn params(spec: &Value, default: &str, method: &str, path: &str) -> Option<Value> {
    let m = spec["method"].as_str().unwrap_or(default);
    if !m.eq_ignore_ascii_case(method) && m != "ALL" {
        return None;
    }
    let mut input = path.split('/');
    let mut out = json!({});
    for part in spec["path"].as_str()?.trim_end_matches('/').split('/') {
        let value = input.next()?;
        if let Some(key) = part.strip_prefix(':') {
            out[key] = json!(
                percent_encoding::percent_decode_str(value)
                    .decode_utf8()
                    .ok()?
            );
        } else if part != value {
            return None;
        }
    }
    input.next().is_none().then_some(out)
}
impl Runtime {
    pub fn has_route(&self, method: &str, path: &str) -> bool {
        self.hooks("httpRoutes", "handler")
            .any(|h| params(&h.meta, "GET", method, path).is_some())
    }
    pub async fn route(
        &self,
        parts: &http::request::Parts,
        path: &str,
        body: &Value,
    ) -> Option<Response<Body>> {
        let method = parts.method.as_str();
        let (h, p) = self
            .hooks("httpRoutes", "handler")
            .find_map(|h| Some((h, params(&h.meta, "GET", method, path)?)))?;
        let mut ctx = context(method, path, &parts.headers, body);
        ctx["request"]["params"] = p;
        let mut query = json!({});
        if let Ok(url) = reqwest::Url::parse(&format!("http://localhost{}", parts.uri)) {
            for (k, v) in url.query_pairs() {
                query[k.as_ref()] = json!(v);
            }
        }
        ctx["request"]["query"] = query;
        let v = match h.call("handler", json!([ctx])).await {
            Ok(v) => v,
            Err((code, msg)) => return Some(error(code, &msg)),
        };
        let mut res = reply(status(&v["status"], 200), v["data"].clone());
        mutate(res.headers_mut(), &v["headers"]);
        Some(res)
    }
    pub(in crate::public) fn source(&self, method: &str, path: &str) -> Option<Source<'_>> {
        self.hooks("sourceAdapters", "toStandardRequest")
            .find_map(|h| {
                let params = array(&h.meta["routes"])
                    .iter()
                    .find_map(|r| params(r, "POST", method, path))?;
                Some(Source { hook: h, params })
            })
    }
    pub(in crate::public) async fn adapt(
        &self,
        server: &Server,
        b: &Binding,
        client: &str,
        ctx: &Value,
        body: &Value,
        source: &HeaderMap,
        capture: Option<&observe::Context>,
    ) -> Option<Response<Body>> {
        let kind = &ctx["targetProviderConfig"]["type"];
        let h = self
            .hooks("targetAdapters", "buildRequestFromStandard")
            .find(|h| {
                let types = array(&h.meta["providerTypes"]);
                matches(&h.meta, ctx) && (types.is_empty() || types.contains(kind))
            })?;
        Some(
            target(h, server, b, client, ctx, body, source, capture)
                .await
                .unwrap_or_else(|(code, msg)| error(code, &msg)),
        )
    }
    pub(in crate::public) async fn websocket(
        &self,
        b: &Binding,
        url: &str,
        event: &Value,
        out: &mut HeaderMap,
    ) -> HookResult<()> {
        let mut ctx = context("WS", "/v1/responses", &HeaderMap::new(), event);
        ctx["source"]["metadata"]["sourceRoute"] = json!("websocket");
        self.target(&mut ctx, b, "openai-responses");
        ctx["upstreamRequest"] = json!({"url":url,"method":"GET","headers":{}});
        for h in self.hooks("providerPlugins", "authenticate") {
            if !matches(&h.meta, &ctx) {
                continue;
            }
            let v = h.call("authenticate", json!([ctx])).await?;
            if v["url"] != url {
                return Err(failed());
            }
            ctx["upstreamRequest"] = v;
        }
        fields(out, &ctx["upstreamRequest"]["headers"])?;
        Ok(())
    }
}
pub(in crate::public) struct Source<'a> {
    hook: &'a Hook,
    params: Value,
}
impl Source<'_> {
    pub async fn request(
        &self,
        path: &str,
        headers: &HeaderMap,
        body: &Value,
    ) -> HookResult<Value> {
        let mut ctx = context("POST", path, headers, body);
        ctx["request"]["params"] = self.params.clone();
        ctx["body"] = body.clone();
        self.hook.call("toStandardRequest", json!([ctx])).await
    }
    pub async fn response(&self, res: Response<Body>) -> HookResult<Response<Body>> {
        if !res.status().is_success() || !self.hook.has("fromStandardResponse") {
            return Ok(res);
        }
        let data = json_body(res).await?;
        let out = self
            .hook
            .call("fromStandardResponse", json!([{"response":data}]))
            .await?;
        Ok(reply(200, out))
    }
}
async fn json_body(res: Response<Body>) -> HookResult<Value> {
    let bytes = Limited::new(res.into_body(), MAX_JSON)
        .collect()
        .await
        .map_err(|_| failed())?
        .to_bytes();
    serde_json::from_slice(&bytes).map_err(|_| failed())
}
fn fields(headers: &mut HeaderMap, v: &Value) -> HookResult<()> {
    for (k, v) in v.as_object().into_iter().flatten() {
        let k = k.to_ascii_lowercase();
        if routing::protected(&k)
            && !matches!(k.as_str(), "authorization" | "x-api-key" | "x-goog-api-key")
        {
            continue;
        }
        if let Some(s) = v.as_str() {
            headers.insert(
                http::HeaderName::try_from(format!("x-miwu-field-{k}")).map_err(|_| failed())?,
                HeaderValue::try_from(s).map_err(|_| failed())?,
            );
        }
    }
    Ok(())
}
async fn target(
    h: &Hook,
    server: &Server,
    b: &Binding,
    client: &str,
    context: &Value,
    body: &Value,
    source: &HeaderMap,
    capture: Option<&observe::Context>,
) -> HookResult<Response<Body>> {
    let gw = &server.gateway;
    let idx = b.resource.ok_or_else(failed)?;
    let base = server.resources.base(idx).ok_or_else(failed)?;
    let mut ctx = context.clone();
    ctx["targetProviderConfig"]["baseurl"] = json!(base);
    ctx["standardRequest"] = if client == "openai-responses" {
        body.clone()
    } else {
        let bytes =
            plugins::convert(client, body.to_string().as_bytes(), false).map_err(|_| failed())?;
        serde_json::from_slice(&bytes).map_err(|_| failed())?
    };
    let req = h.call("buildRequestFromStandard", json!([ctx])).await?;
    let suffix = req["url"]
        .as_str()
        .and_then(|url| url.strip_prefix(base))
        .and_then(|s| s.strip_prefix('/'))
        .ok_or_else(|| {
            (
                400,
                "Adapter URL must remain under its provider base".into(),
            )
        })?;
    let secret = &gw.secrets[b.secret.as_ref().ok_or_else(failed)?];
    let mut request = Request::post(format!("/miwu-resource/{idx}/adapter/{suffix}"))
        .header("authorization", format!("Bearer {}", gw.token))
        .header("x-miwu-field-content-type", "application/json")
        .header("x-miwu-field-authorization", format!("Bearer {secret}"))
        .body(Full::new(Bytes::from(req["body"].to_string())))
        .map_err(|_| failed())?;
    // A target adapter converts to its own wire format even if it handles
    // the same nominal protocol as the incoming request.
    output::forward(
        source,
        request.headers_mut(),
        false,
        &gw.routes[b.route].upstream_protocol,
    );
    fields(request.headers_mut(), &req["headers"])?;
    if let Some(extra) = gw.overrides(b) {
        extra
            .headers(request.headers_mut(), &b.model)
            .map_err(|_| failed())?;
    }
    if let Some(ctx) = capture {
        request.extensions_mut().insert(ctx.clone());
    }
    let res = server.resources.handle(request).await;
    if !res.status().is_success() {
        return Ok(res);
    }
    let payload = json_body(res).await?;
    let standard = h.call("toStandardResponse", json!([payload, ctx])).await?;
    if client == "openai-responses" {
        return Ok(reply(200, standard));
    }
    let data =
        plugins::convert(client, standard.to_string().as_bytes(), true).map_err(|_| failed())?;
    Ok(reply(
        200,
        serde_json::from_slice(&data).map_err(|_| failed())?,
    ))
}

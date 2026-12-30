//! Reusable per-request dispatch. A Fusion continuation keeps the original
//! authentication, route choices, usage attribution and retry constraints.
use super::*;

pub(super) struct Dispatch {
    pub server: Arc<Server>,
    pub client: &'static str,
    pub path: String,
    pub owner: usize,
    pub parts: http::request::Parts,
    pub choice: routing::Choice,
    // One ordered credential list per distinct model.
    pub attempts: Vec<Vec<usize>>,
}

pub(super) fn fallback_headers(failures: &[(u16, u64)]) -> [(&'static str, String); 3] {
    [
        ("x-miwu-fallback-attempts", (failures.len() + 1).to_string()),
        (
            "x-miwu-fallback-failures",
            failures
                .iter()
                .map(|(code, _)| code.to_string())
                .collect::<Vec<_>>()
                .join(","),
        ),
        (
            "x-miwu-fallback-delays-ms",
            failures
                .iter()
                .map(|(_, delay)| delay.to_string())
                .collect::<Vec<_>>()
                .join(","),
        ),
    ]
}

// Match the host's sanitizeHeaderValue for selectors with non-ASCII names.
fn model_header(selector: &str) -> HeaderValue {
    let value = selector
        .split(|c: char| c == '-' || !(' '..='~').contains(&c))
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join("-");
    HeaderValue::try_from(value).unwrap_or_else(|_| HeaderValue::from_static("unknown"))
}

impl Dispatch {
    pub async fn send(&self, mut payload: Value) -> Response<Body> {
        let Self {
            server,
            client,
            path,
            parts,
            choice,
            attempts,
            ..
        } = self;
        let client = *client;
        let owner = self.owner;
        let gw = &server.gateway;
        let plan = &gw.config;
        let runtime = &plan.runtime;
        let count = attempts.len() * (choice.retries + 1);
        let mut failures = Vec::new();
        let mut credential = 0;
        while failures.len() < count {
            let n = failures.len();
            let credentials = &attempts[n % attempts.len()];
            let index = credentials[credential];
            let b = &plan.bindings[index];
            let route = &gw.routes[b.route];
            let mut body = if count == 1 && credentials.len() == 1 {
                payload.take()
            } else {
                payload.clone()
            };
            if client != "gemini" {
                body["model"] = Value::String(b.model.clone());
            }
            if client == "anthropic" {
                output::normalize(&mut body);
            }
            if b.strip_deferred {
                output::without_deferred(&mut body);
            }
            // MIWU's per-provider thinking opt-in and Chat usage policy run
            // before RestAI performs protocol conversion.
            if matches!(
                route.upstream_protocol.as_str(),
                "openai" | "openai-responses"
            ) && (client == "anthropic" || (client == "openai" && !b.forward_thinking))
            {
                body.as_object_mut().unwrap().remove("thinking");
                body.as_object_mut().unwrap().remove("reasoning_split");
            }
            if route.upstream_protocol == "openai" {
                if client != "openai" {
                    body.as_object_mut().unwrap().remove("stream_options");
                } else if body["stream"] == true {
                    if !body["stream_options"].is_object() {
                        body["stream_options"] = json!({});
                    }
                    body["stream_options"]["include_usage"] = json!(true);
                }
            }
            let mut context = None;
            let mut changed = None;
            if runtime.needs_provider(client, &route.upstream_protocol) {
                let mut ctx = extensions::context("POST", path, &parts.headers, &body);
                runtime.target(&mut ctx, b, &route.upstream_protocol);
                if runtime.active() {
                    let mut headers = parts.headers.clone();
                    if let Err((code, msg)) = runtime
                        .transform("beforeUpstream", &mut ctx, &mut headers, &mut body)
                        .await
                    {
                        return error(code, &msg);
                    }
                    if client != "gemini" {
                        body["model"] = json!(b.model);
                    }
                    changed = Some(headers);
                }
                context = Some(ctx);
            }
            let mut history = None;
            if client == "openai-responses" {
                if let Some(max) = body.as_object_mut().unwrap().remove("max_tokens")
                    && body["max_output_tokens"].is_null()
                {
                    body["max_output_tokens"] = max;
                }
                let local = route.upstream_protocol != client;
                match gw.history.prepare(owner, &mut body, local) {
                    Ok(v) => history = v,
                    Err((code, message)) => return error(code, message),
                }
            }
            let mut input = Request::post(&route.path)
                .header("authorization", format!("Bearer {}", gw.token))
                .header("content-type", "application/json")
                .body(())
                .unwrap();
            let source = changed.as_ref().unwrap_or(&parts.headers);
            output::forward(
                source,
                input.headers_mut(),
                route.upstream_protocol == client,
                &route.upstream_protocol,
            );
            if let Some(extra) = gw.overrides(b) {
                if let Err(e) = extra.headers(input.headers_mut(), &b.model) {
                    return error(500, e);
                }
                let values = extra.values(&b.model);
                if !values.is_empty() {
                    let Ok(header) = HeaderValue::try_from(Value::Object(values).to_string())
                    else {
                        return error(500, "Invalid provider body");
                    };
                    input.headers_mut().insert("x-miwu-body-defaults", header);
                }
            }
            let _attempt = if let Some(ctx) = &context {
                let Some(ticket) = runtime.attach(
                    ctx.clone(),
                    &route.upstream_url,
                    input.headers_mut(),
                    b.secret
                        .as_ref()
                        .and_then(|key| gw.secrets.get(key))
                        .map(String::as_str),
                ) else {
                    return error(500, "Invalid provider query");
                };
                Some(ticket)
            } else {
                None
            };
            let capture = parts.extensions.get::<observe::Context>();
            let _ticket = capture.map(|ctx| {
                ctx.target(
                    &b.provider,
                    &b.model,
                    &b.credential,
                    &route.upstream_protocol,
                );
                ctx.attach(&plan.observers, input.headers_mut())
            });
            let result = if let Some(ctx) = context.as_ref()
                && let Some(res) = runtime
                    .adapt(server, b, client, ctx, &body, source, capture)
                    .await
            {
                res
            } else {
                // Only the selected built-in attempt receives the compatibility
                // projection. Native fallbacks and custom adapters keep the input.
                if let Some(limit) =
                    crate::compatibility::project(client, &route.upstream_protocol, &mut body)
                {
                    input
                        .headers_mut()
                        .insert(crate::compatibility::SEARCH_LIMIT, limit.into());
                }
                let input =
                    input.map(|_| Full::new(Bytes::from(serde_json::to_vec(&body).unwrap())));
                crate::inference::handle(&server.engines[b.route / 1024], input, gw.timeout).await
            };
            let code = result.status().as_u16();
            if let Some(m) = capture {
                m.status(code)
            }
            // Rotations are immediate within a model. They never consume a
            // model attempt or increase the exponential retry delay.
            if credential + 1 < credentials.len()
                && (matches!(code, 401 | 403 | 429) || code >= 500)
            {
                if let Some(ctx) = capture {
                    ctx.retry(code, Duration::ZERO);
                }
                credential += 1;
                continue;
            }
            let retry = matches!(code, 408 | 409 | 429) || code >= 500;
            if n + 1 < count && (retry || (!choice.fallback.is_empty() && code >= 400)) {
                let delay = retry_delay(result.headers(), n);
                if let Some(ctx) = capture {
                    ctx.retry(code, delay);
                }
                failures.push((code, delay.as_millis() as u64));
                credential = 0;
                drop(result);
                tokio::time::sleep(delay).await;
                continue;
            }
            let mut result = result;
            let headers = result.headers_mut();
            if !failures.is_empty() {
                for (name, value) in fallback_headers(&failures) {
                    headers.insert(name, HeaderValue::try_from(value).unwrap());
                }
                headers.insert("x-miwu-fallback-model", model_header(&b.selector()));
            }
            if let Ok(name) = HeaderValue::try_from(&b.provider) {
                headers.insert("x-gateway-target-provider-name", name);
            }
            headers.insert("x-miwu-engine", HeaderValue::from_static("restai"));
            let result = output::adapt(
                result,
                capture.cloned(),
                client,
                gw.history.clone(),
                history,
                index,
            )
            .await;
            if let Some(ctx) = context
                && runtime.active()
            {
                return runtime
                    .response(ctx, result)
                    .await
                    .unwrap_or_else(|(code, msg)| error(code, &msg));
            }
            return result;
        }
        error(502, "No available provider")
    }
}

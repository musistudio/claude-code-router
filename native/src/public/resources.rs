use super::*;
use http_body_util::BodyExt;
use multer::{Constraints, Multipart, SizeLimit};
use reqwest::multipart::{Form, Part};

#[derive(Deserialize)]
pub struct Media {
    pub provider: String,
    pub models: Vec<String>,
    #[serde(default)]
    pub credential: String,
    pub resource: usize,
    pub key: String,
    pub kind: String,
}

// Closing the connection while the client is writing can mask a 415
// with ECONNRESET. Drain ordinary rejected uploads with bounded time and
// bytes, without buffering them, especially on HTTP/1 keep-alive sockets.
pub(super) async fn reject_upload(req: Request<Incoming>) -> Response<Body> {
    let mut body = Limited::new(req.into_body(), 1024 * 1024);
    let _ = tokio::time::timeout(Duration::from_secs(2), async {
        while let Some(Ok(_)) = body.frame().await {}
    })
    .await;
    error(
        415,
        "Multipart is only supported for image and video requests",
    )
}

async fn upload(req: Request<Incoming>) -> Result<(Form, Value, u64), Response<Body>> {
    let bad = || error(400, "Invalid multipart form or boundary");
    let ct = req
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .ok_or_else(bad)?;
    let boundary = multer::parse_boundary(ct).map_err(|_| bad())?;
    let mut parts = Multipart::with_constraints(
        req.into_body().into_data_stream(),
        boundary,
        Constraints::new().size_limit(SizeLimit::new().whole_stream(256 * 1024 * 1024)),
    );
    let mut form = Form::new();
    let mut text = json!({});
    let mut images = 0;
    let mut n = 0;
    let invalid = |e| match e {
        multer::Error::StreamSizeExceeded { .. } => error(413, "Media request exceeds 256 MiB"),
        _ => bad(),
    };
    while let Some(part) = parts.next_field().await.map_err(invalid)? {
        n += 1;
        let name = part.name().unwrap_or("").to_string();
        if n > 1024 || name.is_empty() || name.contains(['\n', '\r', '\0']) {
            return Err(bad());
        }
        let field = name.trim().to_lowercase();
        let file = part.file_name().map(str::to_owned);
        if matches!(field.as_str(), "model" | "prompt" | "seconds" | "size")
            && (name != field || text.get(&name).is_some() || file.is_some())
        {
            return Err(error(400, "Invalid or duplicate multipart field"));
        }
        let mime = part.content_type().map(ToString::to_string);
        let bytes = part.bytes().await.map_err(invalid)?;
        if let Some(filename) = file {
            if filename.contains(['\n', '\r', '\0']) {
                return Err(bad());
            }
            if mime.as_ref().is_some_and(|s| s.starts_with("image/"))
                || matches!(
                    field.split('[').next(),
                    Some("mask" | "image" | "images" | "input_reference")
                )
            {
                images += 1;
            }
            let file = Part::stream_with_length(bytes.clone(), bytes.len() as u64)
                .file_name(filename)
                .mime_str(mime.as_deref().unwrap_or("application/octet-stream"))
                .map_err(|_| bad())?;
            form = form.part(name, file);
        } else {
            if bytes.len() > 256 * 1024 {
                return Err(error(413, "Multipart text field too large"));
            }
            let value = std::str::from_utf8(&bytes).map_err(|_| bad())?;
            match text.get_mut(&name) {
                Some(Value::Array(list)) => list.push(json!(value)),
                Some(old) => *old = json!([old, value]),
                None => text[&name] = json!(value),
            }
        }
    }
    if text["model"].as_str().is_none_or(|s| s.trim().is_empty()) {
        return Err(error(400, "Missing multipart model"));
    }
    Ok((form, text, images))
}
pub(super) async fn serve(
    s: &Server,
    req: Request<Incoming>,
    path: &str,
    owner: usize,
) -> Response<Body> {
    let gw = &s.gateway;
    let key = &gw.config.keys[owner];
    let method = req.method().clone();
    let capture = req.extensions().get::<observe::Context>().cloned();
    let Some(path) = path.strip_prefix("/v1/") else {
        return error(404, "Unknown route");
    };
    let mut request = Request::builder()
        .method(method.clone())
        .header("authorization", format!("Bearer {}", gw.token));
    if let Some(ctx) = &capture {
        request = request.extension(ctx.clone());
    }
    output::forward(req.headers(), request.headers_mut().unwrap(), true, "");
    let (index, secret, body) = if matches!(
        path,
        "messages/count_tokens" | "responses/compact" | "responses/input_tokens"
    ) {
        if method != Method::POST {
            return error(405, "Expected POST");
        }
        let Ok(buf) = Limited::new(req.into_body(), MAX_JSON).collect().await else {
            return error(413, "Request too large");
        };
        let Ok(mut data) = serde_json::from_slice::<Value>(&buf.to_bytes()) else {
            return error(400, "Invalid JSON");
        };
        let selector = data["model"].as_str().unwrap_or_default();
        if let Some(ctx) = &capture {
            ctx.input(selector, data.to_string().as_bytes());
        }
        let counting = path == "messages/count_tokens";
        let client = if counting {
            "anthropic"
        } else {
            "openai-responses"
        };
        let binding = gw
            .resolve(client, selector)
            .map(|ids| &gw.config.bindings[ids[0]]);
        if !key.available_models.is_empty() && binding.is_none_or(|b| !key.allows(b)) {
            return error(403, "Model is not allowed");
        }
        if let Some(response) = gw.limits.reject(owner, key, &data, 0) {
            return response;
        }
        if counting {
            return reply(200, json!({"input_tokens":super::tokens::estimate(&data)}));
        }
        let Some(b) = binding.filter(|b| gw.routes[b.route].upstream_protocol == client) else {
            return error(400, "Expected a Responses provider");
        };
        if let Some(ctx) = &capture {
            ctx.target(&b.provider, &b.model, &b.credential, client);
        }
        data["model"] = json!(b.model);
        if let Some(extra) = gw.overrides(b)
            && let Err(e) = extra.headers(request.headers_mut().unwrap(), &b.model)
        {
            return error(500, e);
        }
        request = request.header("x-miwu-field-content-type", "application/json");
        (
            b.resource.unwrap(),
            b.secret.as_ref().unwrap(),
            reqwest::Body::from(data.to_string()),
        )
    } else if let Some(id) = path.strip_prefix("responses/") {
        let index = match gw.history.resource(owner, &method, id) {
            history::Resource::Remote(i) => i,
            history::Resource::Local(resp) => return resp,
        };
        let b = &gw.config.bindings[index];
        if !key.allows(b) {
            return error(403, "Model is not allowed");
        }
        let (Some(idx), Some(secret)) = (b.resource, b.secret.as_ref()) else {
            return error(404, "Unknown response");
        };
        if let Some(extra) = gw.overrides(b)
            && let Err(e) = extra.headers(request.headers_mut().unwrap(), &b.model)
        {
            return error(500, e);
        }
        (idx, secret, reqwest::Body::from(Bytes::new()))
    } else {
        if method != Method::POST
            || !matches!(
                path,
                "embeddings"
                    | "images/generations"
                    | "images/edits"
                    | "videos"
                    | "videos/generations"
            )
        {
            return error(404, "Unknown route");
        }
        let (form, mut data, files) = if req
            .headers()
            .get("content-type")
            .is_some_and(|h| h.as_bytes().starts_with(b"multipart/"))
        {
            if path == "embeddings" {
                return reject_upload(req).await;
            }
            match upload(req).await {
                Ok((form, data, n)) => (Some(form), data, n),
                Err(r) => return r,
            }
        } else {
            let Ok(buf) = Limited::new(req.into_body(), MAX_JSON).collect().await else {
                return error(413, "Request too large");
            };
            let Ok(data) = serde_json::from_slice::<Value>(&buf.to_bytes()) else {
                return error(400, "Invalid JSON");
            };
            (None, data, 0)
        };
        if path == "embeddings" && data["input"].is_null() {
            return error(400, "Embeddings require input");
        }
        let selector = data["model"].as_str().unwrap_or_default();
        if let Some(ctx) = &capture {
            ctx.input(selector, data.to_string().as_bytes());
        }
        let mut candidates = gw
            .config
            .media
            .iter()
            .filter(|v| path.split('/').next() == Some(&v.kind))
            .flat_map(|v| v.models.iter().map(move |m| (v, m)))
            .filter(|(p, m)| selector == m.as_str() || selector == format!("{}/{m}", p.provider));
        let Some((p, model)) = candidates.next() else {
            return error(400, "Unknown resource model");
        };
        if candidates.any(|(other, m)| p.provider != other.provider || model != m) {
            return error(400, "Ambiguous resource model");
        }
        if !key.permits(&p.provider, model) {
            return error(403, "Model is not allowed");
        }
        if let Some(resp) = gw.limits.reject(owner, key, &data, files) {
            return resp;
        }
        if let Some(ctx) = &capture {
            ctx.target(&p.provider, model, &p.credential, "openai");
        }
        data["model"] = json!(model);
        if let Some(extra) = gw.config.overrides.get(&p.resource) {
            extra.merge(&mut data, model);
            if let Err(e) = extra.headers(request.headers_mut().unwrap(), model) {
                return error(500, e);
            }
        }
        let body = if let Some(mut form) = form {
            for (k, v) in data.as_object().unwrap() {
                for item in v
                    .as_array()
                    .map(Vec::as_slice)
                    .unwrap_or(std::slice::from_ref(v))
                {
                    if !item.is_null() {
                        form = form.text(
                            k.clone(),
                            item.as_str()
                                .map(str::to_owned)
                                .unwrap_or_else(|| item.to_string()),
                        );
                    }
                }
            }
            request = request.header(
                "content-type",
                format!("multipart/form-data; boundary={}", form.boundary()),
            );
            reqwest::Body::wrap_stream(form.into_stream())
        } else {
            request = request.header("x-miwu-field-content-type", "application/json");
            reqwest::Body::from(data.to_string())
        };
        (p.resource, &p.key, body)
    };
    let Ok(request) = request
        .uri(format!("/miwu-resource/{index}/{path}"))
        .header(
            "x-miwu-field-authorization",
            format!("Bearer {}", gw.secrets[secret]),
        )
        .body(body)
    else {
        return error(400, "Invalid resource request");
    };
    s.resources.handle(request).await
}

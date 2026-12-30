//! Per-attempt host hooks and bounded resource requests for non-chat endpoints.
use super::{Body, MiwuHeaders, compatibility};
use bytes::Bytes;
use futures_util::{StreamExt, future::BoxFuture};
use http::{HeaderMap, Request, Response, StatusCode};
use http_body_util::{BodyExt, Full, Limited, StreamBody};
use hyper::body::Frame;
use restai_embed::{Error, Result, buffer::BufferChain, plugin::PreparedInference};
use std::{collections::HashMap, time::Duration};

const MEDIA_LIMIT: usize = 256 * 1024 * 1024;
const REQUEST_LIMIT: usize = 64 * 1024 * 1024;

// When the desktop host owns the log (e.g. a local client address), report
// only the sanitized snapshot on the private callback. Never add diagnostics
// to the upstream response, which might be streamed back to the agent.
tokio::task_local! {
    static HOST_HEADERS: std::cell::Cell<Option<serde_json::Value>>;
}
pub(super) fn capture_host_headers(outbound: &HeaderMap) {
    let _ = HOST_HEADERS.try_with(|slot| slot.set(Some(crate::public::observe::headers(outbound))));
}

pub(super) async fn with_header_log<T>(
    plugin: &MiwuHeaders,
    ticket: Option<http::HeaderValue>,
    dispatch: impl Future<Output = T>,
) -> T {
    let (Some(ticket), Some(callback)) = (ticket, &plugin.callback) else {
        return dispatch.await;
    };
    let (result, headers) = HOST_HEADERS
        .scope(Default::default(), async {
            let result = dispatch.await;
            (result, HOST_HEADERS.with(std::cell::Cell::take))
        })
        .await;
    if let Some(headers) = headers {
        let _ = plugin
            .client
            .post(callback.replace("/prepare", "/headers"))
            .header("x-miwu-log-headers", ticket)
            .timeout(Duration::from_secs(1))
            .json(&headers)
            .send()
            .await;
    }
    result
}

#[derive(serde::Deserialize)]
struct Prepared {
    body: serde_json::Value,
    headers: HashMap<String, String>,
}

fn collect_body(body: &BufferChain) -> Vec<u8> {
    let mut data = Vec::with_capacity(body.byte_len());
    for segment in body.segments() {
        data.extend_from_slice(segment);
    }
    data
}

impl MiwuHeaders {
    pub(super) fn prepare<'a>(
        &'a self,
        context: &restai_embed::plugin::HttpContext<'_>,
        input: &'a HeaderMap,
        body: &'a BufferChain,
    ) -> Option<BoxFuture<'a, Result<PreparedInference>>> {
        let prepared = self.prepare_provider(input, body);
        if context.client_protocol != "anthropic" || context.upstream_protocol != "openai-responses"
        {
            return prepared;
        }
        let Some(limit) = input.get(compatibility::SEARCH_LIMIT) else {
            return prepared;
        };
        Some(Box::pin(async move {
            let limit = limit
                .to_str()
                .ok()
                .and_then(|s| s.parse::<u64>().ok())
                .filter(|n| *n > 0)
                .ok_or_else(|| Error::Plugin("Invalid search limit".into()))?;
            // Apply the cap after provider defaults and hooks so neither can widen it.
            let (mut value, headers) = match prepared {
                Some(future) => {
                    let result = future.await?;
                    (serde_json::from_slice(&result.body)?, result.headers)
                }
                None => (
                    serde_json::from_slice(&collect_body(body))?,
                    HeaderMap::new(),
                ),
            };
            compatibility::cap_search(&mut value, limit);
            Ok(PreparedInference {
                body: serde_json::to_vec(&value)?.into(),
                headers,
            })
        }))
    }

    fn prepare_provider<'a>(
        &'a self,
        input: &'a HeaderMap,
        body: &'a BufferChain,
    ) -> Option<BoxFuture<'a, Result<PreparedInference>>> {
        let values = input.get("x-miwu-body-defaults");
        let native = input
            .get("x-miwu-native")
            .and_then(|v| v.to_str().ok())
            .zip(self.runtime.as_ref());
        if values.is_some() || native.is_some() {
            return Some(Box::pin(async move {
                let mut json: serde_json::Value = serde_json::from_slice(&collect_body(body))?;
                if let Some(values) = values {
                    let fields: serde_json::Map<String, serde_json::Value> =
                        serde_json::from_slice(values.as_bytes())?;
                    json.as_object_mut()
                        .ok_or_else(|| Error::Plugin("Expected a JSON object".into()))?
                        .extend(fields);
                }
                if let Some((id, runtime)) = native {
                    return runtime.prepare(id, json).await;
                }
                Ok(PreparedInference {
                    body: serde_json::to_vec(&json)?.into(),
                    headers: HeaderMap::new(),
                })
            }));
        }
        let id = input.get("x-miwu-prepare")?;
        Some(Box::pin(async move {
            let fail = || Error::Plugin("miwu provider preparation failed".into());
            let mut response = self
                .client
                .post(self.callback.as_ref().ok_or_else(fail)?)
                .header("x-miwu-prepare", id)
                .body(collect_body(body))
                .send()
                .await
                .map_err(|_| fail())?;
            if !response.status().is_success() {
                return Err(fail());
            }
            let mut data = Vec::new();
            while let Some(chunk) = response.chunk().await.map_err(|_| fail())? {
                if data.len() + chunk.len() > REQUEST_LIMIT + 65536 {
                    return Err(Error::Limit("plugin request bytes"));
                }
                data.extend_from_slice(&chunk);
            }
            let prepared: Prepared = serde_json::from_slice(&data).map_err(|_| fail())?;
            let mut headers = HeaderMap::new();
            for (name, value) in prepared.headers {
                headers.insert(
                    http::HeaderName::try_from(name).map_err(|_| fail())?,
                    http::HeaderValue::try_from(value).map_err(|_| fail())?,
                );
            }
            Ok(PreparedInference {
                body: serde_json::to_vec(&prepared.body)?.into(),
                headers,
            })
        }))
    }
}

pub(super) struct Resources {
    bases: Vec<String>,
    token: String,
    client: reqwest::Client,
    timeout: Duration,
}

pub(super) fn failure(status: StatusCode) -> Response<Body> {
    let body = Full::new(Bytes::from_static(
        br#"{"error":{"message":"RestAI resource request failed"}}"#,
    ))
    .map_err(|never| match never {})
    .boxed_unsync();
    let mut response = Response::new(body);
    *response.status_mut() = status;
    response
}

impl Resources {
    pub(super) fn base(&self, i: usize) -> Option<&str> {
        self.bases.get(i).map(String::as_str)
    }
    fn client(
        proxy_config: &restai_embed::UpstreamProxy,
        timeout: Duration,
    ) -> Result<reqwest::Client> {
        let mut builder = reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .read_timeout(timeout);
        for proxy in proxy_config.proxies()? {
            builder = builder.proxy(proxy);
        }
        builder
            .build()
            .map_err(|_| Error::Config("resource client".into()))
    }

    pub(super) fn new(startup: &super::Startup) -> Result<Self> {
        let timeout = Duration::from_secs(startup.timeout_secs.max(2));
        Ok(Self {
            timeout,
            client: Self::client(&startup.upstream_proxy, timeout)?,
            bases: startup.resources.clone(),
            token: format!("Bearer {}", startup.secrets["MIWU_INTERNAL"]),
        })
    }

    pub(super) fn authorized(&self, h: &HeaderMap) -> bool {
        h.get("authorization").map(|v| v.as_bytes()) == Some(self.token.as_bytes())
    }
    pub(super) async fn handle<B>(&self, request: Request<B>) -> Response<Body>
    where
        B: hyper::body::Body<Data = Bytes> + Send + 'static,
        B::Error: Into<Box<dyn std::error::Error + Send + Sync>>,
    {
        if !self.authorized(request.headers()) {
            return failure(StatusCode::UNAUTHORIZED);
        }
        let path = request.uri().path().trim_start_matches("/miwu-resource/");
        let Some((index, suffix)) = path.split_once('/') else {
            return failure(StatusCode::NOT_FOUND);
        };
        if matches!(index, "convert" | "encode-response") && request.method() == http::Method::POST
        {
            // The private plugin bridge uses Responses as the standard JSON
            // representation. All built-in codecs remain in the Rust kernel.
            let source = match suffix {
                "openai" => "openai",
                "anthropic" => "anthropic",
                "gemini" => "gemini",
                _ => return failure(StatusCode::BAD_REQUEST),
            };
            let encode_response = index == "encode-response";
            let Ok(data) = Limited::new(request.into_body(), REQUEST_LIMIT)
                .collect()
                .await
            else {
                return failure(StatusCode::PAYLOAD_TOO_LARGE);
            };
            return match convert(source, &data.to_bytes(), encode_response) {
                Ok(data) => Response::builder()
                    .header("content-type", "application/json")
                    .body(
                        Full::new(data)
                            .map_err(|never| match never {})
                            .boxed_unsync(),
                    )
                    .expect("static conversion response"),
                Err(_) => failure(StatusCode::UNPROCESSABLE_ENTITY),
            };
        }
        let Some(base) = index.parse::<usize>().ok().and_then(|n| self.bases.get(n)) else {
            return failure(StatusCode::NOT_FOUND);
        };
        let adapter_path = suffix.strip_prefix("adapter/");
        if adapter_path.is_none()
            && !matches!(
                suffix.split('/').next(),
                Some(
                    "images"
                        | "videos"
                        | "interactions"
                        | "audio"
                        | "embeddings"
                        | "responses"
                        | "batches"
                        | "files"
                )
            )
            || suffix.split('/').any(|v| {
                v.is_empty()
                    || matches!(v, "." | "..")
                    || !v
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"-_:.".contains(&b))
            })
        {
            return failure(StatusCode::BAD_REQUEST);
        }
        let suffix = adapter_path.unwrap_or(suffix);
        let mut url = format!("{base}/{suffix}");
        if let Some(query) = request.uri().query() {
            url.push('?');
            url.push_str(query);
        }
        let client = match request.extensions().get::<restai_embed::UpstreamProxy>() {
            Some(proxy) => match Self::client(proxy, self.timeout) {
                Ok(client) => client,
                Err(_) => return failure(StatusCode::BAD_GATEWAY),
            },
            None => self.client.clone(),
        };
        let mut call = client.request(request.method().clone(), url);
        for (name, value) in request.headers() {
            if let Some(key) = name.as_str().strip_prefix("x-miwu-field-")
                && !matches!(
                    key,
                    "host"
                        | "connection"
                        | "content-length"
                        | "transfer-encoding"
                        | "upgrade"
                        | "proxy-authorization"
                        | "cookie"
                )
            {
                call = call.header(key, value);
            }
        }
        // The host serializes FormData on each attempt and owns its random
        // MIME boundary. Never copy an arbitrary public Content-Type here.
        if let Some(content_type) = request.headers().get("content-type")
            && content_type
                .as_bytes()
                .starts_with(b"multipart/form-data; boundary=")
        {
            call = call.header("content-type", content_type);
        }
        let context = request
            .extensions()
            .get::<crate::public::observe::Context>()
            .cloned();
        let Ok(payload) = Limited::new(request.into_body(), MEDIA_LIMIT)
            .collect()
            .await
        else {
            return failure(StatusCode::PAYLOAD_TOO_LARGE);
        };
        let payload = payload.to_bytes();
        let Ok(outbound) = call.body(payload.clone()).build() else {
            return failure(StatusCode::BAD_GATEWAY);
        };
        if let Some(ctx) = context {
            ctx.resource_request(outbound.headers(), &payload);
        } else {
            capture_host_headers(outbound.headers());
        }
        drop(payload);
        let Ok(upstream) = client.execute(outbound).await else {
            return failure(StatusCode::BAD_GATEWAY);
        };
        let mut response = Response::builder().status(upstream.status());
        for name in [
            "content-type",
            "retry-after",
            "content-disposition",
            "x-request-id",
        ] {
            if let Some(value) = upstream.headers().get(name) {
                response = response.header(name, value);
            }
        }
        let stream = upstream.bytes_stream().map(|item| {
            item.map(Frame::data)
                .map_err(|_| Error::Protocol("resource stream interrupted".into()))
        });
        response
            .body(StreamBody::new(stream).boxed_unsync())
            .unwrap()
    }
}

// Native traces contain the encoded body and raw upstream bytes only. Never
// capture upstream credentials. Sampling/retention is owned by MIWU.
pub(super) struct Admission<'a>(pub &'a MiwuHeaders, pub String);
impl Drop for Admission<'_> {
    fn drop(&mut self) {
        self.0.trace_admissions.lock().unwrap().remove(&self.1);
    }
}
pub(super) struct Trace {
    client: reqwest::Client,
    endpoint: String,
    id: http::HeaderValue,
    status: u16,
    content_type: Option<http::HeaderValue>,
    request_length: usize,
    response_length: usize,
    limit: usize,
    data: Vec<u8>,
    _permit: tokio::sync::OwnedSemaphorePermit,
}

impl Trace {
    pub(super) fn start(
        plugin: &MiwuHeaders,
        headers: &HeaderMap,
        request: &BufferChain,
    ) -> Option<Self> {
        let id = headers.get("x-miwu-trace")?.clone();
        let limit = headers
            .get("x-miwu-trace-limit")?
            .to_str()
            .ok()?
            .parse::<usize>()
            .ok()?
            .min(50 * 1024 * 1024);
        let admission = headers.get("x-miwu-admission")?.to_str().ok()?;
        let permit = plugin.trace_admissions.lock().unwrap().remove(admission)?;
        let mut data = Vec::with_capacity(request.byte_len().min(limit));
        for segment in request.segments() {
            data.extend_from_slice(&segment[..segment.len().min(limit - data.len())]);
        }
        Some(Self {
            client: plugin.client.clone(),
            endpoint: plugin.callback.as_ref()?.replace("/prepare", "/trace"),
            id,
            status: 0,
            content_type: None,
            request_length: request.byte_len(),
            response_length: 0,
            limit: data.len() + limit,
            data,
            _permit: permit,
        })
    }
}

impl restai_embed::plugin::InferenceObserver for Trace {
    fn headers(&mut self, status: StatusCode, headers: &HeaderMap) {
        self.status = status.as_u16();
        self.content_type = headers.get("content-type").cloned();
    }

    fn chunk(&mut self, data: &[u8]) {
        self.response_length += data.len();
        self.data
            .extend_from_slice(&data[..data.len().min(self.limit - self.data.len())]);
    }
}

impl Drop for Trace {
    fn drop(&mut self) {
        if self.status == 0 {
            return;
        }
        let Ok(runtime) = tokio::runtime::Handle::try_current() else {
            return;
        };
        let mut request = self
            .client
            .post(&self.endpoint)
            .header("x-miwu-trace", self.id.clone())
            .header("x-miwu-status", self.status)
            .header("x-miwu-request-bytes", self.request_length)
            .header("x-miwu-response-bytes", self.response_length);
        if let Some(value) = self.content_type.take() {
            request = request.header("content-type", value);
        }
        let data = std::mem::take(&mut self.data);
        let permit = self._permit.split(1);
        runtime.spawn(async move {
            let _permit = permit;
            let _ = request.body(data).send().await;
        });
    }
}

pub(super) fn convert(source: &str, data: &[u8], encode_response: bool) -> Result<Bytes> {
    use restai_embed::protocol::{builtin_adapter, compatibility::Conversion};
    let mut input = restai_embed::json::from_slice(data)?;
    if encode_response {
        let completion = builtin_adapter("openai-responses")?.decode_response(input)?;
        let result = builtin_adapter(source)?.encode_response(&completion)?;
        return Ok(Bytes::from(result.to_string()));
    }
    let limit = crate::compatibility::project(source, "openai-responses", &mut input);
    let conversion = Conversion::prepare(source, Some("openai-responses"), &mut input)?;
    let request = builtin_adapter(source)?.decode_request(input)?;
    let result = builtin_adapter("openai-responses")?.encode_request(&request)?;
    let mut result = conversion.finish(result)?;
    if let Some(limit) = limit {
        crate::compatibility::cap_search(&mut result, limit);
    }
    Ok(Bytes::from(result.to_string()))
}

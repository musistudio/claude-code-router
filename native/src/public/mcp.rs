//! Gateway-owned MCP clients. Serialize exchanges per server. A cancelled
//! exchange invalidates the transport, and a tool call is never replayed.
use super::config::{array, enabled};
use super::pipe::{Pipe, Result};
use super::*;
use reqwest::{Client, Response as HttpResponse, Url};
use tokio::sync::Mutex;

const MAX: usize = 8 * 1024 * 1024;
struct Events {
    response: HttpResponse,
    buf: Vec<u8>,
}
impl Events {
    async fn next(&mut self) -> Result<(String, String)> {
        loop {
            while let Some((end, sep)) = self
                .buf
                .windows(2)
                .position(|x| x == b"\n\n")
                .map(|i| (i, 2))
                .into_iter()
                .chain(
                    self.buf
                        .windows(4)
                        .position(|x| x == b"\r\n\r\n")
                        .map(|i| (i, 4)),
                )
                .min()
            {
                let raw = String::from_utf8(self.buf.drain(..end + sep).collect())?;
                let data = raw
                    .lines()
                    .filter_map(|s| s.strip_prefix("data:").map(str::trim_start))
                    .collect::<Vec<_>>()
                    .join("\n");
                if data.is_empty() {
                    continue;
                }
                let event = raw
                    .lines()
                    .find_map(|s| s.strip_prefix("event:"))
                    .unwrap_or("message")
                    .trim();
                return Ok((event.into(), data));
            }
            let bytes = self.response.chunk().await?.ok_or("MCP stream closed")?;
            if self.buf.len() + bytes.len() > MAX {
                return Err("MCP event too large".into());
            }
            self.buf.extend_from_slice(&bytes);
        }
    }
    async fn reply(&mut self, id: &Value) -> Result<Value> {
        loop {
            let (_, data) = self.next().await?;
            let v: Value = serde_json::from_str(&data)?;
            if &v["id"] == id {
                return Ok(v);
            }
        }
    }
}
struct Http {
    client: Client,
    url: Url,
    session: Option<HeaderValue>,
    events: Option<Events>,
    version: String,
}
impl Http {
    async fn open(c: &Value) -> Result<Self> {
        let mut url = Url::parse(c["url"].as_str().ok_or("missing MCP url")?)?;
        let mut headers = HeaderMap::new();
        for (name, value) in c["headers"].as_object().into_iter().flatten() {
            headers.insert(
                http::HeaderName::try_from(name)?,
                HeaderValue::try_from(value.as_str().ok_or("invalid MCP header")?)?,
            );
        }
        if let Some(token) = c["apiKey"]
            .as_str()
            .map(str::to_owned)
            .or_else(|| std::env::var(c["apiKeyEnv"].as_str()?).ok())
        {
            headers.insert("authorization", format!("Bearer {token}").parse()?);
        }
        let client = Client::builder()
            .default_headers(headers)
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .build()?;
        let mut events = None;
        if c["transport"] == "sse" {
            let response = client
                .get(url.clone())
                .header("accept", "text/event-stream")
                .send()
                .await?
                .error_for_status()?;
            let mut stream = Events {
                response,
                buf: vec![],
            };
            loop {
                let (e, d) = stream.next().await?;
                if e == "endpoint" {
                    let target = url.join(d.trim())?;
                    if target.origin() != url.origin() {
                        return Err("invalid MCP endpoint".into());
                    }
                    url = target;
                    break;
                }
            }
            events = Some(stream);
        }
        Ok(Self {
            client,
            url,
            events,
            session: None,
            version: String::new(),
        })
    }
    async fn send(&mut self, msg: &Value) -> Result<Value> {
        let mut req = self
            .client
            .post(self.url.clone())
            .header("accept", "application/json, text/event-stream")
            .json(msg);
        if let Some(session) = &self.session {
            req = req.header("mcp-session-id", session);
        }
        if !self.version.is_empty() {
            req = req.header("mcp-protocol-version", &self.version);
        }
        let mut response = req.send().await?.error_for_status()?;
        if let Some(s) = response.headers().get("mcp-session-id") {
            self.session = Some(s.clone())
        }
        if msg["id"].is_null() {
            return Ok(Value::Null);
        }
        if let Some(events) = self.events.as_mut() {
            return events.reply(&msg["id"]).await;
        }
        if response
            .headers()
            .get("content-type")
            .is_some_and(|v| v.as_bytes().starts_with(b"text/event-stream"))
        {
            return Events {
                response,
                buf: vec![],
            }
            .reply(&msg["id"])
            .await;
        }
        let mut data = vec![];
        while let Some(chunk) = response.chunk().await? {
            if data.len() + chunk.len() > MAX {
                return Err("MCP response too large".into());
            }
            data.extend_from_slice(&chunk);
        }
        Ok(serde_json::from_slice(&data)?)
    }
}
enum Transport {
    Stdio(Box<Pipe>),
    Http(Box<Http>),
}
struct Connection {
    io: Transport,
    seq: u64,
    tools: Vec<Value>,
}
impl Connection {
    async fn rpc(&mut self, method: &str, params: Value) -> Result<Value> {
        let mut msg = json!({"jsonrpc":"2.0","method":method,"params":params});
        let notify = method.starts_with("notifications/");
        if !notify {
            self.seq += 1;
            msg["id"] = json!(self.seq);
        }
        let mut reply = match &mut self.io {
            Transport::Stdio(p) => {
                p.send(&msg).await?;
                if notify {
                    return Ok(Value::Null);
                }
                loop {
                    let v = p.recv().await?;
                    if v["id"] == msg["id"] {
                        break v;
                    }
                }
            }
            Transport::Http(h) => h.send(&msg).await?,
        };
        if notify {
            return Ok(Value::Null);
        }
        if reply["id"] != msg["id"] || reply["result"].is_null() || !reply["error"].is_null() {
            return Err("MCP request failed".into());
        }
        Ok(reply["result"].take())
    }
    async fn open(c: &Value) -> Result<Self> {
        let io = if c["transport"] == "stdio" || c["command"].is_string() {
            let mut cmd =
                tokio::process::Command::new(c["command"].as_str().ok_or("missing MCP command")?);
            for a in array(&c["args"]) {
                cmd.arg(a.as_str().ok_or("bad MCP argument")?);
            }
            for (k, v) in c["env"].as_object().into_iter().flatten() {
                cmd.env(k, v.as_str().ok_or("bad MCP environment")?);
            }
            if let Some(dir) = c["cwd"].as_str() {
                cmd.current_dir(dir);
            }
            Transport::Stdio(Box::new(Pipe::start(
                &mut cmd,
                c["stdioMessageMode"] == "content-length",
                MAX,
            )?))
        } else {
            Transport::Http(Box::new(Http::open(c).await?))
        };
        let mut conn = Self {
            io,
            seq: 0,
            tools: vec![],
        };
        let init = conn
            .rpc(
                "initialize",
                json!({"protocolVersion":c["protocolVersion"].as_str().unwrap_or("2025-06-18"),
            "capabilities":{},"clientInfo":{"name":"miwu","version":env!("CARGO_PKG_VERSION")}}),
            )
            .await?;
        if let Transport::Http(h) = &mut conn.io {
            h.version = init["protocolVersion"].as_str().unwrap_or_default().into();
        }
        conn.rpc("notifications/initialized", json!({})).await?;
        let mut params = json!({});
        for _ in 0..32 {
            let page = conn.rpc("tools/list", params).await?;
            conn.tools.extend(
                array(&page["tools"])
                    .iter()
                    .filter(|v| v["name"].is_string())
                    .cloned(),
            );
            let Some(cursor) = page["nextCursor"].as_str().filter(|s| !s.is_empty()) else {
                break;
            };
            params = json!({"cursor":cursor});
        }
        Ok(conn)
    }
}
struct Backend {
    config: Value,
    conn: Mutex<Option<Connection>>,
}
impl Backend {
    async fn exchange(&self, call: Option<(&str, Value)>) -> Result<Value> {
        let config = &self.config;
        let mut slot = self.conn.lock().await;
        let mut conn = if let Some(c) = slot.take() {
            c
        } else {
            tokio::time::timeout(
                timeout(config, "startupTimeoutMs"),
                Connection::open(config),
            )
            .await??
        };
        let result = if let Some((name, args)) = call {
            if !conn.tools.iter().any(|t| t["name"] == name) {
                return Err("unknown MCP tool".into());
            }
            tokio::time::timeout(
                timeout(config, "requestTimeoutMs"),
                conn.rpc("tools/call", json!({"name":name,"arguments":args})),
            )
            .await??
        } else {
            Value::Array(conn.tools.clone())
        };
        *slot = Some(conn);
        Ok(result)
    }
}
fn timeout(c: &Value, k: &str) -> Duration {
    Duration::from_millis(c[k].as_u64().unwrap_or(30000).clamp(1, 300000))
}
#[derive(Default)]
pub struct Hub(Vec<Backend>);
pub type Catalog = HashMap<String, (usize, Value)>;
impl Hub {
    pub fn new(config: &Value) -> Self {
        Self(
            array(config)
                .iter()
                .filter(|x| enabled(x))
                .map(|v| Backend {
                    config: v.clone(),
                    conn: Mutex::new(None),
                })
                .collect(),
        )
    }
    pub async fn discover(&self) -> Catalog {
        let mut result = Catalog::new();
        for (i, server) in self.0.iter().enumerate() {
            if let Ok(tools) = server.exchange(None).await {
                for tool in array(&tools) {
                    if let Some(name) = tool["name"].as_str() {
                        result
                            .entry(name.into())
                            .or_insert_with(|| (i, tool.clone()));
                    }
                }
            }
        }
        result
    }
    pub async fn call(&self, index: usize, name: &str, args: Value) -> Result<Value> {
        self.0[index].exchange(Some((name, args))).await
    }
    pub async fn close(&self) {
        for b in &self.0 {
            if let Some(conn) = b.conn.lock().await.take() {
                match conn.io {
                    Transport::Stdio(p) => p.stop().await,
                    Transport::Http(h) => {
                        if let Some(id) = h.session {
                            let _ = h
                                .client
                                .delete(h.url)
                                .header("mcp-session-id", id)
                                .timeout(Duration::from_secs(1))
                                .send()
                                .await;
                        }
                    }
                }
            }
        }
    }
}

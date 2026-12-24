//! Optimistic Messages and Chat streaming. Forward visible events immediately,
//! then hold only the tail beginning with the first tool call. A client
//! disconnect cancels the in-flight transport or MCP exchange.
use super::*;
use crate::public::dispatch::Dispatch;
use bytes::BytesMut;
use futures_util::{StreamExt, stream::unfold};
use http_body_util::StreamBody;
use hyper::body::Frame;

struct Relay {
    tx: mpsc::Sender<Bytes>,
    started: bool,
    offset: u64,
    next: u64,
}
fn sse(res: &Response<Body>) -> bool {
    res.status().is_success()
        && res
            .headers()
            .get("content-type")
            .is_some_and(|v| v.as_bytes().starts_with(b"text/event-stream"))
}
impl Turn {
    pub fn optimistic(&self, res: &Response<Body>) -> bool {
        self.optimistic && sse(res)
    }
    pub(in crate::public) fn relay(
        mut self,
        dispatch: Dispatch,
        mut body: Value,
        mut res: Response<Body>,
    ) -> Response<Body> {
        let (tx, rx) = mpsc::channel::<Bytes>(16);
        let mut output = Response::new(
            StreamBody::new(unfold(rx, |mut rx| async move {
                rx.recv()
                    .await
                    .map(|data| (Ok::<_, restai_embed::Error>(Frame::data(data)), rx))
            }))
            .boxed_unsync(),
        );
        *output.status_mut() = res.status();
        *output.headers_mut() = res.headers().clone();
        output.headers_mut().remove("content-length");
        tokio::spawn(async move {
            let mut relay = Relay {
                tx: tx.clone(),
                started: false,
                offset: 0,
                next: 0,
            };
            let hub = &dispatch.server.gateway.config.runtime.hub;
            let run = async {
                loop {
                    if !sse(&res) {
                        return Err("Invalid Fusion continuation");
                    }
                    let (parts, upstream) = res.into_parts();
                    let held = relay.forward(upstream, true).await?;
                    if held.is_empty() {
                        return Ok(());
                    }
                    let tail = Response::from_parts(parts, full(held));
                    if let Some(final_turn) =
                        self.advance(hub, dispatch.client, &mut body, tail).await?
                    {
                        relay.forward(final_turn.into_body(), false).await?;
                        return Ok(());
                    }
                    relay.offset = relay.next;
                    res = dispatch.send(body.clone()).await;
                }
            };
            tokio::select! {
                _=tx.closed()=>(),
                result=run=>if result.is_err(){
                    let data=if dispatch.client=="anthropic"{
                        "event: error\ndata: {\"type\":\"error\",\"error\":{\"type\":\"api_error\",\"message\":\"Fusion tool turn failed\"}}\n\n"
                    }else{
                        "data: {\"error\":{\"type\":\"upstream_stream_error\",\"message\":\"Fusion tool turn failed\"}}\n\ndata: [DONE]\n\n"
                    };
                    let _=tx.send(Bytes::from_static(data.as_bytes())).await;
                }
            }
        });
        output
    }
}
impl Relay {
    async fn forward(&mut self, body: Body, hold_tools: bool) -> Result<Bytes> {
        let mut pending = BytesMut::new();
        let mut held = BytesMut::new();
        let mut upstream = body.into_data_stream();
        let mut scan = 0;
        while let Some(chunk) = upstream.next().await {
            pending.extend_from_slice(&chunk.map_err(|_| "Invalid upstream event")?);
            while let Some(size) = boundary(&pending, scan) {
                scan = 0;
                let mut packet = pending.split_to(size).freeze();
                let raw = std::str::from_utf8(&packet).map_err(|_| "Invalid SSE data")?;
                let data = raw
                    .lines()
                    .filter_map(|s| s.strip_prefix("data:").map(str::trim_start))
                    .collect::<Vec<_>>()
                    .join("\n");
                let mut event = if data.is_empty() || data.trim() == "[DONE]" {
                    Value::Null
                } else {
                    serde_json::from_str(&data).map_err(|_| "Invalid SSE JSON")?
                };
                if event["type"] == "error" || event["error"].is_object() {
                    self.tx.send(packet).await.map_err(|_| "Client closed")?;
                    return Ok(Bytes::new());
                }
                if event["type"] == "message_start" {
                    if self.started {
                        continue;
                    }
                    self.started = true;
                }
                let tool = event["content_block"]["type"] == "tool_use"
                    || !array(&event["choices"][0]["delta"]["tool_calls"]).is_empty();
                if hold_tools && (!held.is_empty() || tool) {
                    if held.len() + size > 32 * 1024 * 1024 {
                        return Err("Tool turn too large");
                    }
                    held.extend_from_slice(&packet);
                    continue;
                }
                if let Some(index) = event["index"].as_u64() {
                    let shifted = index.checked_add(self.offset).ok_or("Invalid SSE index")?;
                    self.next = self
                        .next
                        .max(shifted.checked_add(1).ok_or("Invalid SSE index")?);
                    if self.offset != 0 {
                        event["index"] = json!(shifted);
                        let kind = event["type"].as_str().unwrap_or("message");
                        packet = Bytes::from(format!("event: {kind}\ndata: {event}\n\n"));
                    }
                }
                self.tx.send(packet).await.map_err(|_| "Client closed")?;
            }
            if pending.len() > 8 * 1024 * 1024 {
                return Err("SSE event too large");
            }
            scan = pending.len().saturating_sub(3);
        }
        if !pending.is_empty() && !pending.iter().all(u8::is_ascii_whitespace) {
            return Err("Incomplete SSE event");
        }
        Ok(held.freeze())
    }
}
fn boundary(bytes: &[u8], start: usize) -> Option<usize> {
    for i in start..bytes.len() {
        if bytes[i..].starts_with(b"\n\n") {
            return Some(i + 2);
        }
        if bytes[i..].starts_with(b"\r\n\r\n") {
            return Some(i + 4);
        }
    }
    None
}

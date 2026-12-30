//! Resolve the first response.create before opening the authenticated native
//! WS route. Subsequent frames must stay on the same model and credential.
use super::*;
use futures_util::{SinkExt, StreamExt};
use tokio_tungstenite::{
    WebSocketStream,
    tungstenite::{
        Message,
        client::IntoClientRequest,
        handshake::derive_accept_key,
        protocol::{Role, WebSocketConfig},
    },
};
pub async fn open(state: Arc<Server>, mut req: Request<Incoming>, owner: usize) -> Response<Body> {
    let h = req.headers();
    if req.method() != Method::GET
        || !h
            .get("upgrade")
            .is_some_and(|x| x.as_bytes().eq_ignore_ascii_case(b"websocket"))
        || !h
            .get("connection")
            .and_then(|x| x.to_str().ok())
            .is_some_and(|s| {
                s.split(',')
                    .any(|s| s.trim().eq_ignore_ascii_case("upgrade"))
            })
        || h.get("sec-websocket-version").is_none_or(|x| x != "13")
        || h.contains_key("sec-websocket-protocol")
        || h.contains_key("transfer-encoding")
        || h.get("content-length").is_some_and(|v| v != "0")
    {
        return error(400, "Invalid WebSocket request");
    }
    let Some(key) = h.get("sec-websocket-key") else {
        return error(400, "Missing WebSocket key");
    };
    use base64::Engine;
    if !base64::engine::general_purpose::STANDARD
        .decode(key.as_bytes())
        .is_ok_and(|v| v.len() == 16)
    {
        return error(400, "Invalid WebSocket key");
    }
    let accept = derive_accept_key(key.as_bytes());
    let args: HashMap<String, String> =
        reqwest::Url::parse(&format!("http://localhost{}", req.uri()))
            .map(|u| u.query_pairs().into_owned().collect())
            .unwrap_or_default();

    if let Some(origin) = h.get("origin") {
        let host = h
            .get("host")
            .and_then(|v| v.to_str().ok())
            .unwrap_or_default();
        if origin != format!("http://{host}").as_str()
            && origin != format!("https://{host}").as_str()
        {
            return error(403, "Invalid origin");
        }
    }
    let headers = req.headers().clone();
    let upgrade = hyper::upgrade::on(&mut req);
    tokio::spawn(async move {
        let mut closing = state.shutdown.clone();
        if let Ok(io) = upgrade.await {
            let config = WebSocketConfig::default()
                .max_message_size(Some(8 * 1024 * 1024))
                .max_frame_size(Some(8 * 1024 * 1024));
            let mut client =
                WebSocketStream::from_raw_socket(TokioIo::new(io), Role::Server, Some(config))
                    .await;
            let result = tokio::select! { _ = closing.changed() => return, r = relay(&state,&mut client,owner,&args,&headers) => r };
            if result.is_err() {
                let _=client.send(Message::Text(json!({"type":"error","error":{"message":"Invalid or unavailable Responses session"}}).to_string().into())).await;
            }
            let _ = client.close(None).await;
        }
    });
    Response::builder()
        .status(101)
        .header("connection", "Upgrade")
        .header("upgrade", "websocket")
        .header("sec-websocket-accept", accept)
        .body(full(Bytes::new()))
        .unwrap()
}
type Client = WebSocketStream<TokioIo<hyper::upgrade::Upgraded>>;
type Failure = Box<dyn std::error::Error + Send + Sync>;
type Args = HashMap<String, String>;
type Upstream = WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

fn frame(
    gw: &Gateway,
    owner: usize,
    active: Option<usize>,
    args: &Args,
    event: Value,
) -> Result<(usize, Value, bool), u16> {
    let key = &gw.config.keys[owner];
    if !key.active() {
        return Err(401);
    }
    let kind = event["type"].as_str();
    let mut body = event
        .get("body")
        .or(event.get("request"))
        .unwrap_or(&event)
        .clone();
    if !body.is_object() {
        return Err(400);
    }
    let selector = body["model"]
        .as_str()
        .map(str::to_owned)
        .or_else(|| active.map(|i| gw.config.bindings[i].selector()))
        .or_else(|| args.get("model").cloned())
        .ok_or(400u16)?;
    let index = match active {
        Some(i) => i,
        None => gw.resolve("openai-responses-ws", &selector).ok_or(400u16)?[0],
    };
    let changes_model = active.is_some()
        && selector != gw.config.bindings[index].model
        && selector != gw.config.bindings[index].selector()
        && !gw
            .resolve("openai-responses-ws", &selector)
            .is_some_and(|indices| indices.contains(&index));
    let binding = &gw.config.bindings[index];
    if !key.allows(binding) {
        return Err(403);
    }
    if matches!(kind, Some("response.append" | "response.cancel")) {
        if active.is_none() || changes_model {
            return Err(400);
        }
        if body.get("model").is_some() {
            body["model"] = json!(binding.model);
        }
        if kind == Some("response.append") && gw.limits.reject(owner, key, &body, 0).is_some() {
            return Err(429);
        }
        return Ok((index, body, true));
    }
    if kind.is_some_and(|s| s != "response.create")
        && event.get("body").is_none()
        && event.get("request").is_none()
    {
        return Err(400);
    }
    let mut hint = args.get("source_adapter").or(args.get("source")).cloned();
    for k in [
        "source_adapter",
        "sourceAdapter",
        "gateway_source_adapter",
        "gatewaySourceAdapter",
    ] {
        hint = hint.or_else(|| {
            event
                .get(k)
                .or(body.get(k))
                .and_then(Value::as_str)
                .map(str::to_owned)
        });
        body.as_object_mut().unwrap().remove(k);
    }
    body.as_object_mut().unwrap().remove("type");
    body["model"] = json!(binding.model);
    if kind.is_none() && body.get("stream").is_none() {
        body["stream"] = json!(true);
    }
    let hint = hint.unwrap_or_default().to_lowercase().replace('-', "_");
    let adapter = if matches!(hint.as_str(), "responses" | "openai_responses") {
        None
    } else if body.get("contents").is_some() || hint.starts_with("gemini") {
        if body["contents"].as_array().is_none_or(Vec::is_empty) {
            return Err(400);
        }
        Some("gemini")
    } else if body.get("messages").is_some()
        || hint.contains("chat")
        || matches!(
            hint.as_str(),
            "messages" | "anthropic" | "anthropic_messages"
        )
    {
        let messages = body["messages"]
            .as_array()
            .filter(|v| !v.is_empty())
            .ok_or(400u16)?;
        let tools = messages.iter().any(|m| {
            m["content"].as_array().is_some_and(|blocks| {
                blocks
                    .iter()
                    .any(|b| matches!(b["type"].as_str(), Some("tool_use" | "tool_result")))
            })
        });
        Some(
            if matches!(
                hint.as_str(),
                "messages" | "anthropic" | "anthropic_messages"
            ) || (hint.is_empty()
                && (tools
                    || body.get("system").is_some()
                    || body.get("anthropic_version").is_some()))
            {
                "anthropic"
            } else {
                "openai"
            },
        )
    } else {
        None
    };
    if gw.history.foreign(owner, &body) {
        return Err(404);
    }
    if gw.limits.reject(owner, key, &body, 0).is_some() {
        return Err(429);
    }
    // Creation consumes a turn before routing. Append validates the pinned model first.
    if changes_model {
        return Err(400);
    }
    if let Some(source) = adapter {
        let bytes =
            plugins::convert(source, body.to_string().as_bytes(), false).map_err(|_| 400u16)?;
        body = serde_json::from_slice(&bytes).map_err(|_| 400u16)?;
    }
    body["type"] = json!("response.create");
    body["model"] = json!(binding.model);
    let endpoint = &gw.routes[binding.route].upstream_url;
    if endpoint.starts_with("wss://chatgpt.com/") || endpoint.contains("/backend-api/codex") {
        body["store"] = json!(false);
        body["stream"] = json!(true);
        if body["instructions"].as_str().is_none_or(str::is_empty) {
            body["instructions"] = json!("You are a helpful assistant.");
        }
    }
    Ok((index, body, adapter.is_none()))
}
async fn connect(
    s: &Server,
    b: &Binding,
    event: &Value,
    headers: &HeaderMap,
    same_protocol: bool,
    context: Option<&observe::Context>,
) -> Result<Upstream, Failure> {
    let gw = &s.gateway;
    let mut req = format!("ws://{}{}", s.core, gw.routes[b.route].path).into_client_request()?;
    req.headers_mut()
        .insert("authorization", format!("Bearer {}", gw.token).parse()?);
    req.headers_mut().insert(
        "x-miwu-field-authorization",
        format!(
            "Bearer {}",
            gw.secrets[b.secret.as_ref().ok_or("missing credential")?]
        )
        .parse()?,
    );
    output::forward(
        headers,
        req.headers_mut(),
        same_protocol,
        "openai-responses",
    );
    if let Some(extra) = gw.overrides(b) {
        extra.headers(req.headers_mut(), &b.model)?;
    }
    gw.config
        .runtime
        .websocket(
            b,
            &gw.routes[b.route].upstream_url,
            event,
            req.headers_mut(),
        )
        .await
        .map_err(|_| "WebSocket authentication hook failed")?;
    let _ticket = context.map(|ctx| ctx.attach(&gw.config.observers, req.headers_mut()));
    Ok(tokio::time::timeout(
        Duration::from_secs(30),
        tokio_tungstenite::connect_async(req),
    )
    .await??
    .0)
}
// Waiting for a slot must not stop reads from upstream. Those frames finish
// earlier turns and return slots. Keep a partially admitted frame across
// select! cancellations so no client message is lost under backpressure.
async fn next_turn(
    client: &mut Client,
    pending: &mut Option<Message>,
    gw: &Gateway,
    headers: &HeaderMap,
) -> Result<(Option<Message>, Option<observe::Capture>), Failure> {
    if pending.is_none() {
        *pending = client.next().await.transpose()?;
    }
    let capture = if matches!(pending, Some(Message::Text(_) | Message::Binary(_))) {
        observe::Capture::new(gw, &Method::POST, "/v1/responses", headers).await
    } else {
        None
    };
    Ok((pending.take(), capture))
}

async fn relay(
    s: &Server,
    client: &mut Client,
    owner: usize,
    args: &Args,
    headers: &HeaderMap,
) -> Result<(), Failure> {
    let gw = &s.gateway;
    let key = &gw.config.keys[owner];
    let mut upstream: Option<Upstream> = None;
    let mut handshake = Value::Null;
    let mut active = None;
    let mut waiting = None;
    let mut turns = std::collections::VecDeque::new();
    let idle = tokio::time::sleep(Duration::from_secs(30));
    tokio::pin!(idle);
    loop {
        tokio::select! {
            _=&mut idle, if active.is_none()=>break,
            next=next_turn(client,&mut waiting,gw,headers)=> {
                let (incoming,mut capture)=next?;
                let text=match incoming{
                    Some(Message::Text(t))=>t,
                    None|Some(Message::Close(_))=>break,
                    Some(Message::Binary(_))=>return Err("expected text".into()),
                    _=>{client.flush().await?;continue}
                };
                if let Some(c)=&capture {c.context.client(key,headers);}
                let result=if turns.len()>=16{Err(429)}else{
                    serde_json::from_str(&text).map_err(|_|400u16).and_then(|event|frame(gw,owner,active,args,event))
                };
                let (index,mut event,same_protocol)=match result {
                    Ok(tuple)=>tuple,
                    Err(status)=>{
                        if let Some(c)=&mut capture{c.fail(status);}
                        client.send(Message::Text(json!({"type":"error","status":status,"error":{"message":"Invalid or unavailable Responses turn"}}).to_string().into())).await?;
                        if status==401 {break;}
                        continue
                    }
                };
                let b=&gw.config.bindings[index];
                if event["type"]=="response.create"{
                    if let Some(c)=&mut capture{c.fail(502);}
                    if let Some(extra)=gw.overrides(b){extra.merge(&mut event,&b.model);}
                    let pending=gw.history.prepare(owner,&mut event,false).map_err(|_|"invalid history")?;
                    if let Some(c)=&capture{
                        c.context.input(&b.selector(),text.as_bytes());
                        c.context.target(&b.provider,&b.model,&b.credential,"openai-responses");
                        c.context.set_handshake(handshake.clone());
                    }
                    turns.push_back((pending,capture));
                }else if let Some(c)=capture{c.context.skip();}
                if upstream.is_none(){
                    let context=turns.back().and_then(|(_, c)| c.as_ref()).map(|c| &c.context);
                    upstream=Some(connect(s,b,&event,headers,same_protocol,context).await?);
                    if let Some(ctx)=context{handshake=ctx.handshake();}
                    active=Some(index);
                }
                upstream.as_mut().unwrap().send(Message::Text(event.to_string().into())).await?;
                if let Some((_,Some(c)))=turns.back_mut(){c.fail(499);}
            },
            next=async{upstream.as_mut().unwrap().next().await},if upstream.is_some()=>match next{
                None|Some(Ok(Message::Close(_)))|Some(Err(_))=>{
                    for (_,turn) in &mut turns{if let Some(c)=turn{c.fail(502)}}
                    break
                },
                Some(Ok(Message::Text(t)))=>{
                    let event:Value=serde_json::from_str(&t)?;
                    let done=terminal(&event);
                    if let Some((_,Some(c)))=turns.front_mut(){c.websocket(&t,&event,done);}
                    if done && let Some((pending,_))=turns.pop_front(){
                        let ok=event["type"]=="response.completed";
                        if ok && let Some(p)=pending {gw.history.save(&p,&event["response"],active.unwrap());}
                    }
                    client.send(Message::Text(t)).await?
                },
                _=>upstream.as_mut().unwrap().flush().await?
            }
        }
    }
    Ok(())
}

// The application may need to resolve a profile or run an OAuth hook on the
// first frame. Keep the public turn accounting in Rust in this case too.
// The private host explicitly disables per-message compression.
pub(super) async fn observe_bridge(
    server: &Server,
    session: observe::Context,
    headers: HeaderMap,
    peer: hyper::upgrade::Upgraded,
    host: hyper::upgrade::Upgraded,
) -> Result<(), Failure> {
    let config = WebSocketConfig::default().max_message_size(Some(8 * 1024 * 1024));
    let mut client =
        WebSocketStream::from_raw_socket(TokioIo::new(peer), Role::Server, Some(config)).await;
    let mut upstream =
        WebSocketStream::from_raw_socket(TokioIo::new(host), Role::Client, Some(config)).await;
    let mut waiting = None;
    let mut turns = std::collections::VecDeque::<observe::Capture>::new();
    let route_prefix = session.route_prefix();
    loop {
        tokio::select! {
            next=next_turn(&mut client,&mut waiting,&server.gateway,&headers)=>{
                let (Some(frame),capture)=next? else{break};
                match &frame{
                    Message::Close(reason)=>{let _=upstream.close(reason.clone()).await;let _=client.flush().await; break}
                    Message::Ping(_)|Message::Pong(_)=>{client.flush().await?;continue}
                    _=>{
                        let v:Value=serde_json::from_slice(frame.to_text().unwrap_or_default().as_bytes()).unwrap_or(Value::Null);
                        if matches!(v["type"].as_str(),Some("response.append"|"response.cancel")){
                            if let Some(c)=capture{c.context.skip();}
                        }else if let Some(c)=capture{
                            let selector=v["model"].as_str().or(v["body"]["model"].as_str()).or(v["request"]["model"].as_str()).unwrap_or_default();
                            c.context.input(selector,frame.to_text().unwrap_or_default().as_bytes());
                            turns.push_back(c);
                        }
                    }
                }
                upstream.send(frame).await?;
            }
            next=upstream.next()=>{
                let Some(frame)=next.transpose()? else{break};
                // Private metadata precedes the first response event of each
                // turn, including turns reusing the same upstream connection.
                if let Message::Binary(data) = &frame
                    && let Some(payload) = data.strip_prefix(route_prefix.as_bytes()) {
                    if let Some(c) = turns.front() {
                        c.context.host_route(payload);
                    }
                    continue;
                }
                match &frame{
                    Message::Close(reason)=>{let _=client.close(reason.clone()).await;let _=upstream.flush().await;break}
                    Message::Ping(_)|Message::Pong(_)=>{upstream.flush().await?;continue}
                    _=>{
                        if let Ok(data)=frame.to_text() && let Ok(v)=serde_json::from_str::<Value>(data)
                            && let Some(c)=turns.front_mut(){
                            let done=terminal(&v);
                            c.context.socket_target(&session);
                            c.websocket(data,&v,done);
                            if done{turns.pop_front();}
                        }
                    }
                }
                client.send(frame).await?;
            }
        }
    }
    Ok(())
}

fn terminal(event: &Value) -> bool {
    matches!(
        event["type"].as_str(),
        Some(
            "response.completed"
                | "response.failed"
                | "response.incomplete"
                | "response.cancelled"
                | "error"
        )
    )
}

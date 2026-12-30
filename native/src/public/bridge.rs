//! Exceptional requests needing host plugins keep the original method, body,
//! client host and WebSocket upgrade. Never use a client-supplied destination.
use super::*;
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use hyper::client::conn::http1;
use tokio::net::TcpStream;

const ROUTE_CAPTURE: &str = "x-miwu-route-capture";

pub async fn forward<B>(
    addr: SocketAddr,
    mut req: Request<B>,
    peer: SocketAddr,
    server: &Arc<Server>,
) -> Response<Body>
where
    B: hyper::body::Body<Data = Bytes> + Send + 'static,
    B::Error: Into<Box<dyn std::error::Error + Send + Sync>>,
{
    let secret = &server.gateway.token;
    let socket = req.uri().path().trim_end_matches('/') == "/v1/responses"
        && req.headers().contains_key("upgrade");
    let session = if socket {
        req.extensions()
            .get::<observe::Context>()
            .map(|ctx| (server.clone(), ctx.clone(), req.headers().clone()))
    } else {
        None
    };
    req.headers_mut().remove("x-miwu-observation");
    req.headers_mut().remove(ROUTE_CAPTURE);
    let capture = req.extensions().get::<observe::Context>().cloned();
    if let Some(ctx) = &capture {
        let path = req.uri().path().trim_end_matches('/');
        if socket
            || req.method() == Method::POST
                && (protocol(path).is_some()
                    || matches!(
                        path,
                        "/v1/embeddings"
                            | "/v1/images/generations"
                            | "/v1/images/edits"
                            | "/v1/videos"
                            | "/v1/videos/generations"
                    ))
        {
            let handle = ctx.bridge();
            if ctx.capture_routes() {
                req.headers_mut().insert(ROUTE_CAPTURE, handle.clone());
            }
            req.headers_mut().insert("x-miwu-observation", handle);
        } else {
            ctx.skip()
        }
    }
    let fail = || error(502, "Gateway plugin host unavailable");
    if req.uri().authority().is_some() || req.method() == http::Method::CONNECT {
        return error(400, "Expected a relative path");
    }
    let ws = req
        .headers()
        .get("upgrade")
        .is_some_and(|v| v.as_bytes().eq_ignore_ascii_case(b"websocket"));
    let upgrade = ws.then(|| hyper::upgrade::on(&mut req));
    let headers = req.headers_mut();
    // The private hop replaces Connection, so remove nominated public fields
    // now. Keep the auth, framing and handshake fields needed by the host.
    output::strip_connection_fields(headers);
    headers.remove("transfer-encoding");
    headers.remove("connection");
    headers.remove("expect");
    if ws {
        headers.insert("connection", HeaderValue::from_static("upgrade"));
    } else {
        headers.remove("upgrade");
        headers.insert("connection", HeaderValue::from_static("close"));
    }
    headers.insert("x-miwu-host-token", secret.parse().expect("generated token"));
    headers.insert("x-miwu-peer", peer.ip().to_string().parse().unwrap());
    let Ok(socket) = TcpStream::connect(addr).await else {
        return fail();
    };
    let _ = socket.set_nodelay(true);
    let Ok((mut tx, conn)) = http1::handshake(TokioIo::new(socket)).await else {
        return fail();
    };
    tokio::spawn(async move {
        let _ = conn.with_upgrades().await;
    });
    let Ok(mut resp) = tx.send_request(req).await else {
        return fail();
    };
    // Always consume private diagnostics before the public response is sent.
    if let Some(value) = resp.headers_mut().remove(ROUTE_CAPTURE)
        && let Some(ctx) = capture
        && value.as_bytes().len() <= 8192
        && let Ok(data) = URL_SAFE_NO_PAD.decode(value.as_bytes())
    {
        ctx.host_route(&data);
    }
    if resp.status() == 101 {
        let Some(client) = upgrade else { return fail() };
        let host = hyper::upgrade::on(&mut resp);
        tokio::spawn(async move {
            if let Ok((client, host)) = tokio::try_join!(client, host) {
                if let Some((server, ctx, headers)) = session {
                    let mut closing = server.shutdown.clone();
                    tokio::select! {
                        _=closing.changed()=>{},
                        _=socket::observe_bridge(&server,ctx,headers,client,host)=>{}
                    }
                    return;
                }
                let _ = tokio::io::copy_bidirectional(
                    &mut TokioIo::new(client),
                    &mut TokioIo::new(host),
                )
                .await;
            }
        });
    } else {
        resp.headers_mut().remove("connection");
        resp.headers_mut().remove("transfer-encoding");
    }
    resp.map(|b| {
        b.map_err(|_| restai_embed::Error::Protocol("plugin response interrupted".into()))
            .boxed_unsync()
    })
}

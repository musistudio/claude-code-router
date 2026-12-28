//! RestAI delegates inference deadlines to the host. Both listeners use the
//! same deadline before headers and an idle timeout while reading the body.
use crate::{Body, public};
use bytes::Bytes;
use http::{Request, Response};
use http_body_util::BodyExt;
use hyper::body::{Body as HttpBody, Frame, SizeHint};
use restai_embed::{BytesBody, EmbeddedGateway, Error};
use std::{
    pin::Pin,
    task::{Context, Poll},
    time::Duration,
};
use tokio::time::{Instant, Sleep};

pub(crate) async fn handle<B>(
    gateway: &EmbeddedGateway,
    request: Request<B>,
    timeout: Duration,
) -> Response<Body>
where
    B: HttpBody<Data = Bytes> + Send + 'static,
    B::Error: Send,
{
    let Ok(response) = tokio::time::timeout(timeout, gateway.handle(request)).await else {
        return public::error(504, "Upstream request timed out");
    };
    response.map(|body| {
        IdleBody {
            body: Some(body.into_bytes_body()),
            timeout,
            remaining: timeout,
            timer: None,
        }
        .boxed_unsync()
    })
}

struct IdleBody {
    body: Option<BytesBody>,
    timeout: Duration,
    remaining: Duration,
    timer: Option<Pin<Box<Sleep>>>,
}

impl HttpBody for IdleBody {
    type Data = Bytes;
    type Error = Error;

    fn poll_frame(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
    ) -> Poll<Option<Result<Frame<Bytes>, Error>>> {
        let this = self.get_mut();
        let Some(body) = &mut this.body else {
            return Poll::Ready(None);
        };
        // Start timing only while waiting on RestAI. A slow downstream reader
        // must not consume the upstream idle budget.
        match Pin::new(body).poll_frame(cx) {
            Poll::Pending => {
                let timer = this
                    .timer
                    .get_or_insert_with(|| Box::pin(tokio::time::sleep(this.remaining)));
                std::task::ready!(timer.as_mut().poll(cx));
                this.body = None;
                Poll::Ready(Some(Err(Error::Timeout("upstream response idle"))))
            }
            Poll::Ready(frame) => {
                let data = frame
                    .as_ref()
                    .and_then(|r| r.as_ref().ok())
                    .and_then(Frame::data_ref);
                // A synthetic heartbeat is not upstream progress.
                if data.is_some_and(|d| d.is_empty() || d.as_ref() == b": restai heartbeat\n\n") {
                    if let Some(timer) = this.timer.take() {
                        this.remaining = timer.deadline().saturating_duration_since(Instant::now());
                    }
                } else {
                    this.timer = None;
                    this.remaining = this.timeout;
                }
                Poll::Ready(frame)
            }
        }
    }

    fn is_end_stream(&self) -> bool {
        self.body.as_ref().is_none_or(HttpBody::is_end_stream)
    }

    // Hyper needs the original size hint for Content-Length. The host uses
    // that bound when deciding whether to enrich a JSON error response.
    fn size_hint(&self) -> SizeHint {
        self.body
            .as_ref()
            .map_or_else(|| SizeHint::with_exact(0), HttpBody::size_hint)
    }
}

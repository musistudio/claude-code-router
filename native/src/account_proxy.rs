//! Private, authenticated transport selection. The proxy credential is consumed
//! before observation, provider hooks, or protocol conversion see the request.
use crate::{MiwuHeaders, build_gateway, plugins::Resources};
use http::{Request, StatusCode};
use restai_embed::{EmbeddedGateway, MapSecrets, Route, UpstreamProxy};
use std::{collections::VecDeque, sync::Arc};
use tokio::sync::Mutex;

pub(super) fn take<B>(
    request: &mut Request<B>,
    resources: &Resources,
) -> Result<Option<UpstreamProxy>, StatusCode> {
    const HEADER: &str = "x-miwu-proxy-credential";
    let Some(path) = request.uri().path().strip_prefix("/miwu-account/") else {
        return if request.headers().contains_key(HEADER) {
            Err(StatusCode::BAD_REQUEST)
        } else {
            Ok(None)
        };
    };
    if !resources.authorized(request.headers()) {
        return Err(StatusCode::UNAUTHORIZED);
    }
    if !path.starts_with("miwu/") && !path.starts_with("miwu-resource/") {
        return Err(StatusCode::BAD_REQUEST);
    }
    let uri = &request.uri().path_and_query().unwrap().as_str()["/miwu-account".len()..];
    *request.uri_mut() = uri.parse().map_err(|_| StatusCode::BAD_REQUEST)?;
    let auth = request
        .headers_mut()
        .remove(HEADER)
        .ok_or(StatusCode::BAD_REQUEST)?;
    let url = auth
        .to_str()
        .map_err(|_| StatusCode::BAD_REQUEST)?
        .to_owned();
    let proxy = UpstreamProxy {
        http: Some(url.clone()),
        https: Some(url),
        no_proxy: String::new(),
    };
    proxy.proxies().map_err(|_| StatusCode::BAD_REQUEST)?;
    Ok(Some(proxy))
}

// Each RestAI transport owns a fixed connection pool. Cache only the selected
// route, keeping live sessions independent of edits and concurrent accounts.
pub(super) struct Gateways {
    routes: Vec<Route>,
    secrets: Arc<MapSecrets>,
    cache: Mutex<VecDeque<(usize, UpstreamProxy, EmbeddedGateway)>>,
}

impl Gateways {
    pub(super) fn new(routes: Vec<Route>, secrets: Arc<MapSecrets>) -> Self {
        Self {
            routes,
            secrets,
            cache: Mutex::default(),
        }
    }

    pub(super) async fn get(
        &self,
        index: usize,
        plugin: &Arc<MiwuHeaders>,
        proxy: UpstreamProxy,
    ) -> restai_embed::Result<EmbeddedGateway> {
        let mut cache = self.cache.lock().await;
        if let Some(i) = cache
            .iter()
            .position(|(id, p, _)| index == *id && *p == proxy)
        {
            let entry = cache.remove(i).unwrap();
            let gateway = entry.2.clone();
            cache.push_back(entry);
            return Ok(gateway);
        }
        let route = self
            .routes
            .get(index)
            .ok_or_else(|| restai_embed::Error::Config("invalid route".into()))?;
        let gateway = build_gateway(
            std::slice::from_ref(route),
            plugin,
            &self.secrets,
            proxy.clone(),
        )
        .await?;
        if cache.len() >= 64 {
            cache.pop_front();
        }
        cache.push_back((index, proxy, gateway.clone()));
        Ok(gateway)
    }
}

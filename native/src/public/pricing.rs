//! Gateway prices in USD per million tokens. Public catalogs are fetched in
//! the background, without sending provider names, prompts or credentials.
use super::*;
use observe::Event;
use std::time::Instant;

const DIMENSIONS: [&str; 4] = ["input", "output", "cacheRead", "cacheWrite"];
fn number(v: &Value) -> Option<f64> {
    v.as_f64()
        .or_else(|| v.as_str()?.trim().parse().ok())
        .filter(|v| v.is_finite() && *v >= 0.)
}
fn named<'a>(o: &'a Value, name: &str) -> &'a Value {
    o.as_object()
        .into_iter()
        .flatten()
        .find(|(k, _)| k.trim().eq_ignore_ascii_case(name))
        .map_or(&Value::Null, |(_, v)| v)
}
fn custom(provider: &Value, model: &str, global: &Value, family: &str) -> Option<Value> {
    let metadata = &named(&provider["modelMetadata"], model)["pricing"];
    if metadata.is_object() {
        return Some(metadata.clone());
    }
    let billing = &provider["billing"];
    if billing["enabled"] == false {
        return None;
    }
    let mut env = json!({});
    for (d, key) in DIMENSIONS
        .iter()
        .zip(["INPUT", "OUTPUT", "CACHE_READ", "CACHE_WRITE"])
    {
        if let Ok(x) = std::env::var(format!(
            "{}_{}_PRICE_PER_1M",
            family.to_ascii_uppercase(),
            key
        )) {
            env[format!("{d}PerMillionUsd")] = json!(x)
        }
    }
    for x in [
        named(&billing["byModel"], model),
        named(billing, model),
        &billing["default"],
        billing,
        &global["rates"][family],
        &env,
    ] {
        if !x.is_object() {
            continue;
        }
        let mut valid = false;
        let mut value = json!({});
        for d in DIMENSIONS {
            let rate = number(&x[format!("{d}PerMillionUsd")]);
            valid |= rate.is_some();
            value[format!("{d}UsdPerMillionTokens")] = json!(rate.unwrap_or(0.));
            if x["tiers"][d].is_array() {
                valid = true;
                value["tiers"][d] = x["tiers"][d].clone()
            }
        }
        if valid {
            return Some(value);
        }
    }
    None
}
#[derive(Clone)]
pub struct Price {
    pub source: &'static str,
    rates: [f64; 5],
    pub metadata: Value,
}
impl Price {
    fn from_custom(v: Value) -> Option<Self> {
        let input = number(&v["inputUsdPerMillionTokens"])?;
        let output = number(&v["outputUsdPerMillionTokens"])?;
        let read = number(&v["cacheReadUsdPerMillionTokens"]).unwrap_or(input);
        let write = number(&v["cacheWrite5mUsdPerMillionTokens"])
            .or(number(&v["cacheWriteUsdPerMillionTokens"]))
            .unwrap_or(input);
        let hour = number(&v["cacheWrite1hUsdPerMillionTokens"]).unwrap_or(write);
        Some(Self {
            source: "custom",
            rates: [input, output, read, write, hour],
            metadata: v,
        })
    }
    pub fn amount(&self, counts: [i64; 5], hour: i64) -> Option<f64> {
        let mut cost = 0.;
        for (i, d) in DIMENSIONS.iter().enumerate() {
            let mut tiers: Vec<_> = config::array(&self.metadata["tiers"][d])
                .iter()
                .filter_map(|t| {
                    let limit = if t.get("upToTokens").is_none() {
                        i64::MAX
                    } else {
                        number(&t["upToTokens"])? as i64
                    };
                    Some((limit, number(&t["perMillionUsd"])?))
                })
                .collect();
            if i == 3 && tiers.is_empty() {
                cost += hour.min(counts[i]) as f64 * (self.rates[4] - self.rates[3]);
            }
            tiers.sort_by_key(|t| t.0);
            let mut charged = 0;
            for (limit, rate) in tiers {
                let upper = limit.min(counts[i]);
                if upper > charged {
                    cost += (upper - charged) as f64 * rate;
                    charged = upper;
                }
            }
            cost += (counts[i] - charged) as f64 * self.rates[i];
        }
        (cost.is_finite() && (cost > 0. || self.source == "custom")).then_some(cost / 1e6)
    }
}
type Models = HashMap<String, Arc<Price>>;
#[derive(Default)]
pub struct Index(HashMap<&'static str, Models>);
impl Index {
    fn add(&mut self, source: &'static str, provider: &str, model: &str, values: [Option<f64>; 5]) {
        let [Some(input), Some(output), read, write, hour] = values else {
            return;
        };
        let write = write.unwrap_or(input);
        let price = Arc::new(Price {
            source,
            rates: [
                input,
                output,
                read.unwrap_or(input),
                write,
                hour.unwrap_or(write),
            ],
            metadata: Value::Null,
        });
        for key in [model, model.rsplit('/').next().unwrap_or_default()] {
            if key.is_empty() {
                continue;
            }
            let map = self.0.entry(source).or_default();
            map.entry(key.to_ascii_lowercase())
                .or_insert_with(|| price.clone());
            map.entry(format!("{provider}/{key}").to_ascii_lowercase())
                .or_insert_with(|| price.clone());
        }
    }
    fn parse(&mut self, source: &'static str, doc: &Value) {
        match source {
            "models.dev" => {
                for (p, provider) in doc.as_object().into_iter().flatten() {
                    for (id, model) in provider["models"].as_object().into_iter().flatten() {
                        let c = &model["cost"];
                        self.add(
                            source,
                            p,
                            model["id"].as_str().unwrap_or(id),
                            [
                                number(&c["input"]),
                                number(&c["output"]),
                                number(&c["cache_read"]),
                                number(&c["cache_write_5m"]).or(number(&c["cache_write"])),
                                number(&c["cache_write_1h"]),
                            ],
                        );
                    }
                }
            }
            "openrouter" => {
                for model in config::array(&doc["data"]) {
                    let Some(id) = model["id"].as_str().or(model["canonical_slug"].as_str()) else {
                        continue;
                    };
                    self.add(
                        source,
                        source,
                        id,
                        [
                            "prompt",
                            "completion",
                            "input_cache_read",
                            "input_cache_write",
                            "input_cache_write_1h",
                        ]
                        .map(|key| number(&model["pricing"][key]).map(|v| v * 1e6)),
                    );
                }
            }
            _ => {
                for (id, p) in doc.as_object().into_iter().flatten() {
                    if id == "sample_spec" {
                        continue;
                    }
                    let get =
                        |keys: &[&str]| keys.iter().find_map(|k| number(&p[*k])).map(|v| v * 1e6);
                    self.add(
                        source,
                        p["litellm_provider"].as_str().unwrap_or(""),
                        id,
                        [
                            get(&["input_cost_per_token", "prompt_cost_per_token"]),
                            get(&[
                                "output_cost_per_token",
                                "completion_cost_per_token",
                                "output_cost_per_reasoning_token",
                            ]),
                            get(&[
                                "cache_read_input_token_cost",
                                "input_cache_read_cost_per_token",
                                "cache_read_cost_per_token",
                            ]),
                            get(&[
                                "cache_creation_input_token_cost",
                                "input_cache_write_cost_per_token",
                                "cache_write_cost_per_token",
                            ]),
                            get(&[
                                "cache_creation_input_token_cost_above_1hr",
                                "input_cache_write_1h",
                            ]),
                        ],
                    );
                }
            }
        }
    }
    fn get(&self, provider: &str, model: &str) -> Option<&Price> {
        let sources = if provider.to_ascii_lowercase().contains("openrouter") {
            ["openrouter", "models.dev", "litellm"]
        } else {
            ["models.dev", "litellm", "openrouter"]
        };
        let key = model.to_ascii_lowercase();
        let short = key.rsplit('/').next().unwrap_or(&key);
        for source in sources {
            if let Some(map) = self.0.get(source)
                && let Some(p) = map.get(&key).or_else(|| map.get(short))
            {
                return Some(p);
            }
        }
        None
    }
    async fn fetch() -> Self {
        let mut index = Self::default();
        let Ok(client) = reqwest::Client::builder()
            .timeout(Duration::from_secs(5))
            .build()
        else {
            return index;
        };
        let mut jobs = JoinSet::new();
        for (source, url) in [
            ("models.dev", "https://models.dev/api.json"),
            (
                "litellm",
                "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json",
            ),
            ("openrouter", "https://openrouter.ai/api/v1/models"),
        ] {
            let request = client.get(url);
            jobs.spawn(async move {
                let mut res = request.send().await.ok()?.error_for_status().ok()?;
                let mut data = vec![];
                while let Some(chunk) = res.chunk().await.ok()? {
                    if data.len() + chunk.len() > 32 * 1024 * 1024 {
                        return None;
                    }
                    data.extend_from_slice(&chunk);
                }
                Some((source, serde_json::from_slice::<Value>(&data).ok()?))
            });
        }
        while let Some(res) = jobs.join_next().await {
            if let Ok(Some((source, doc))) = res {
                index.parse(source, &doc)
            }
        }
        index
    }
}
pub struct Catalog {
    local: HashMap<(String, String, String), Price>,
    index: Index,
    runtime: tokio::runtime::Handle,
    started: Option<Instant>,
    pending: bool,
}
impl Catalog {
    pub fn new(plan: &Plan) -> Self {
        let mut local = HashMap::new();
        for p in plan.pricing.iter().chain(&plan.runtime.providers) {
            let Some(provider) = p["name"].as_str() else {
                continue;
            };
            let models = config::array(&p["models"])
                .iter()
                .filter_map(Value::as_str)
                .chain(
                    plan.bindings
                        .iter()
                        .filter(|b| b.provider == provider)
                        .map(|b| b.model.as_str()),
                )
                .collect::<BTreeSet<_>>();
            for model in models {
                for family in ["openai", "anthropic", "gemini"] {
                    if let Some(price) =
                        custom(p, model, &plan.billing, family).and_then(Price::from_custom)
                    {
                        local.insert((provider.into(), model.into(), family.into()), price);
                    }
                }
            }
        }
        Self {
            local,
            index: Index::default(),
            runtime: tokio::runtime::Handle::current(),
            started: None,
            pending: false,
        }
    }
    pub fn lookup(&self, e: &Event) -> Option<&Price> {
        if e.wire.signals.counts[..4].iter().all(|v| *v == 0) {
            return None;
        }
        let family = e.protocol.split('-').next().unwrap_or_default();
        self.local
            .get(&(e.provider.clone(), e.model.clone(), family.into()))
            .or_else(|| self.index.get(&e.provider, &e.model))
    }
    pub fn request(&mut self, reply: &mpsc::WeakSender<usage::Item>) {
        if self.pending
            || self
                .started
                .is_some_and(|t| t.elapsed() < Duration::from_secs(86400))
        {
            return;
        }
        self.pending = true;
        self.started = Some(Instant::now());
        let reply = reply.clone();
        self.runtime.spawn(async move {
            let index = Index::fetch().await;
            if let Some(tx) = reply.upgrade() {
                let _ = tx.send(usage::Item::Prices(index)).await;
            }
        });
    }
    pub fn expired(&self) -> bool {
        self.started
            .is_some_and(|t| t.elapsed() >= Duration::from_secs(86400))
    }
    pub fn waiting(&self) -> bool {
        self.pending
    }
    pub fn update(&mut self, index: Index) {
        self.pending = false;
        self.index = index
    }
    pub fn remote(&self, p: &str, m: &str) -> Option<&Price> {
        self.index.get(p, m)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn custom_tiers_hourly_cache_and_zero_rates() {
        let provider = json!({"billing":{"enabled":false},"modelMetadata":{"Model":{
            "pricing":{"inputUsdPerMillionTokens":1,"outputUsdPerMillionTokens":5,"cacheReadUsdPerMillionTokens":0.5,
            "cacheWrite5mUsdPerMillionTokens":2,"cacheWrite1hUsdPerMillionTokens":4,
            "tiers":{"input":[{"upToTokens":10,"perMillionUsd":3},{"upToTokens":5,"perMillionUsd":2}]}}}}});
        let p = Price::from_custom(custom(&provider, "model", &Value::Null, "openai").unwrap())
            .unwrap();
        assert_eq!(
            p.amount([12, 2, 4, 10, 28], 3),
            Some((10. + 15. + 2. + 10. + 2. + 14. + 12.) / 1e6)
        );
        let free = json!({"billing":{"byModel":{"demo":{"inputPerMillionUsd":0,"outputPerMillionUsd":0}}}});
        let p =
            Price::from_custom(custom(&free, "demo", &Value::Null, "anthropic").unwrap()).unwrap();
        assert_eq!(p.amount([10, 10, 0, 0, 20], 0), Some(0.));
    }
    #[test]
    fn catalogs_share_desktop_priorities_and_units() {
        let mut index = Index::default();
        index.parse(
            "litellm",
            &json!({"x/m":{"input_cost_per_token":0.000001,"output_cost_per_token":0.000002}}),
        );
        assert_eq!(
            index.get("x", "m").unwrap().amount([10, 3, 0, 0, 13], 0),
            Some(0.000016)
        );
        index.parse(
            "models.dev",
            &json!({"x":{"models":{"m":{"cost":{"input":2,"output":3,"cache_read":1}}}}}),
        );
        index.parse(
            "openrouter",
            &json!({"data":[{"id":"x/m","pricing":{"prompt":"0.000005","completion":"0.000003"}}]}),
        );
        assert_eq!(
            index.get("x", "m").unwrap().amount([10, 3, 1, 0, 14], 0),
            Some(0.000030)
        );
        assert_eq!(index.get("OpenRouter", "m").unwrap().source, "openrouter");
        assert!(index.get("x", "unpriced").is_none());
    }
}

//! Incremental usage and stream outcome detection. Inspect complete SSE events,
//! independent of network chunk boundaries or how much of a body is logged.
use super::*;
// Millisecond timestamps need at least ten ticks for <=10% timing uncertainty.
const MIN_OUTPUT_WINDOW_MS: u64 = 10;
const EVENT_LIMIT: usize = 8 * 1024 * 1024;
#[derive(Default)]
pub struct Signals {
    pub counts: [i64; 5],
    pub reasoning: i64,
    pub hour: i64,
    pub response_model: String,
    pub error: String,
    pub stream: bool,
    pub terminal: bool,
    pub headers_ms: u64,
    line: Vec<u8>,
    data: Vec<u8>,
    event: String,
    first: Option<u64>,
    text: Option<u64>,
    last: Option<u64>,
    tools: bool,
    thoughts: bool,
    gaps: Vec<u64>,
    max_gap: u64,
    estimated: usize,
    ws_timing: Option<(String, i64, f64)>,
    sampling_ms: Option<f64>,
}
impl Signals {
    pub fn observe_websocket(&mut self, v: &Value, ms: u64) {
        // Deltas can be buffered and delivered together. Keep the engine window
        // separate from arrival times, and pair it with this turn's final usage.
        match v["type"].as_str() {
            Some("responsesapi.websocket_timing") => {
                let t = &v["timing_metrics"];
                self.ws_timing = None;
                if t["num_engine_calls"] == 1
                    && let Some(id) = t["response_id"]
                        .as_str()
                        .filter(|id| !id.is_empty() && id.len() <= 512)
                    && let Some(tokens) = t["num_sampled_tokens_total"].as_i64()
                    && let Some(duration) = t["engine_iapi_sampling_total_ms"]
                        .as_f64()
                        .or_else(|| t["critical_path"]["sampling_and_stream_total_ms"].as_f64())
                    && duration.is_finite()
                    && duration > 0.0
                {
                    self.ws_timing = Some((id.to_owned(), tokens, duration));
                }
            }
            Some("response.completed") => {
                if let Some((id, tokens, duration)) = self.ws_timing.take()
                    && v["response"]["id"] == id
                    && v["response"]["usage"]["output_tokens"] == tokens
                {
                    self.sampling_ms = Some(duration);
                }
            }
            _ => {}
        }
        self.observe(v, ms);
    }

    pub fn observe(&mut self, v: &Value, ms: u64) {
        let kind = v["type"].as_str().unwrap_or(&self.event);
        let response = &v["response"];
        let message = &v["message"];
        if let Some(model) = v["model"]
            .as_str()
            .or(response["model"].as_str())
            .or(message["model"].as_str())
            .or(v["modelVersion"].as_str())
        {
            self.response_model = model.to_owned();
        }
        let choices = &v["choices"][0];
        let candidate = &v["candidates"][0];
        self.terminal |= matches!(
            kind,
            "message_stop"
                | "response.completed"
                | "response.done"
                | "interaction.complete"
                | "interaction.completed"
                | "done"
        ) || choices["finish_reason"].is_string()
            || candidate["finishReason"].is_string();
        let error = if !v["error"].is_null() {
            &v["error"]
        } else {
            &response["error"]
        };
        if self.error.is_empty()
            && (!error.is_null()
                || matches!(
                    kind,
                    "error"
                        | "response.failed"
                        | "response.cancelled"
                        | "response.incomplete"
                        | "interaction.failed"
                )
                || matches!(
                    v["status"].as_str(),
                    Some("failed" | "cancelled" | "incomplete")
                ))
        {
            self.error = error["message"]
                .as_str()
                .or(error.as_str())
                .or(v["message"].as_str())
                .filter(|s| !s.is_empty())
                .unwrap_or(if kind.is_empty() {
                    "Upstream response failed"
                } else {
                    kind
                })
                .chars()
                .take(1024)
                .collect();
        }
        if self.stream {
            let delta = &v["delta"];
            let chat = &choices["delta"];
            let text = chat["content"]
                .as_str()
                .or(delta["text"].as_str())
                .or(candidate["content"]["parts"][0]["text"].as_str())
                .or_else(|| {
                    kind.contains("output_text")
                        .then(|| delta.as_str())
                        .flatten()
                })
                .filter(|s| !s.is_empty());
            let tool = chat["tool_calls"].is_array()
                || v["content_block"]["type"] == "tool_use"
                || delta["type"] == "input_json_delta"
                || kind.contains("function_call")
                || v["item"]["type"] == "function_call";
            let thought = chat["reasoning_content"].is_string()
                || chat["reasoning"].is_string()
                || delta["thinking"].is_string()
                || kind.contains("reasoning");
            self.tools |= tool;
            self.thoughts |= thought;
            if let Some(value) = text {
                self.text.get_or_insert(ms);
                self.estimated += value.chars().count();
            }
            if tool || thought || text.is_some() {
                self.first.get_or_insert(ms);
                if let Some(prev) = self.last.replace(ms) {
                    let gap = ms.saturating_sub(prev);
                    self.max_gap = self.max_gap.max(gap);
                    if self.gaps.len() < 4096 {
                        self.gaps.push(gap);
                    }
                }
            }
        }
        let Some(u) = [
            &v["usage"],
            &message["usage"],
            &response["usage"],
            &v["usageMetadata"],
            &v["usage_metadata"],
        ]
        .into_iter()
        .find(|v| v.is_object()) else {
            return;
        };
        let get = |names: &[&str]| {
            names
                .iter()
                .find_map(|k| u[*k].as_i64())
                .unwrap_or(0)
                .max(0)
        };
        let read = get(&[
            "cache_read_input_tokens",
            "cachedContentTokenCount",
            "prompt_cache_hit_tokens",
            "cached_content_token_count",
        ])
        .max(
            u["prompt_tokens_details"]["cached_tokens"]
                .as_i64()
                .unwrap_or(0),
        )
        .max(
            u["input_tokens_details"]["cached_tokens"]
                .as_i64()
                .unwrap_or(0),
        );
        let hour = u["cache_creation"]["ephemeral_1h_input_tokens"]
            .as_i64()
            .unwrap_or(0)
            .max(0);
        self.hour = self.hour.max(hour);
        let write = get(&["cache_creation_input_tokens"]).max(
            hour.saturating_add(
                u["cache_creation"]["ephemeral_5m_input_tokens"]
                    .as_i64()
                    .unwrap_or(0),
            ),
        );
        let input = get(&[
            "input_tokens",
            "prompt_tokens",
            "promptTokenCount",
            "prompt_token_count",
        ]);
        // Anthropic reports fresh input separately. OpenAI and Gemini include cache hits.
        let fresh = if u.get("cache_read_input_tokens").is_some()
            || u.get("cache_creation_input_tokens").is_some()
            || u.get("cache_creation").is_some()
        {
            input
        } else {
            input.saturating_sub(read).max(0)
        };
        let thoughts = get(&["thoughtsTokenCount", "thoughts_token_count"]);
        self.reasoning = self
            .reasoning
            .max(thoughts)
            .max(
                u["output_tokens_details"]["reasoning_tokens"]
                    .as_i64()
                    .unwrap_or(0),
            )
            .max(
                u["completion_tokens_details"]["reasoning_tokens"]
                    .as_i64()
                    .unwrap_or(0),
            );
        for (n, x) in self.counts.iter_mut().zip([
            fresh,
            get(&[
                "output_tokens",
                "completion_tokens",
                "candidatesTokenCount",
                "candidates_token_count",
            ])
            .saturating_add(thoughts),
            read,
            write,
            get(&["total_tokens", "totalTokenCount", "total_token_count"]),
        ]) {
            *n = (*n).max(x)
        }
    }
    pub fn push(&mut self, bytes: &[u8], ms: u64) {
        for part in bytes.split_inclusive(|b| *b == b'\n') {
            if self.line.len() + part.len() > EVENT_LIMIT {
                self.line.clear();
                self.error = "SSE line exceeds observation limit".into();
                continue;
            }
            self.line.extend_from_slice(part);
            if !part.ends_with(b"\n") {
                continue;
            }
            let line = self.line.trim_ascii();
            if line.is_empty() {
                self.flush(ms);
            } else if let Some(name) = line.strip_prefix(b"event:") {
                self.event = String::from_utf8_lossy(name.trim_ascii()).into_owned();
            } else if let Some(data) = line.strip_prefix(b"data:") {
                if self.data.len() + data.len() > EVENT_LIMIT {
                    self.data.clear();
                    self.error = "SSE event exceeds observation limit".into();
                } else {
                    if !self.data.is_empty() {
                        self.data.push(b'\n')
                    }
                    self.data.extend_from_slice(data.trim_ascii());
                }
            }
            self.line.clear();
        }
    }
    fn flush(&mut self, ms: u64) {
        if matches!(
            self.event.as_str(),
            "message_stop"
                | "response.completed"
                | "interaction.completed"
                | "interaction.complete"
        ) {
            self.terminal = true;
        }
        if self.data == b"[DONE]" {
            self.terminal = true
        } else if let Ok(v) = serde_json::from_slice::<Value>(&self.data) {
            self.observe(&v, ms)
        } else if self.event == "error" && self.error.is_empty() {
            self.error = "Upstream stream error".into()
        }
        self.event.clear();
        self.data.clear();
    }
    pub fn finish(&mut self, ms: u64) {
        if self.stream {
            self.push(b"\n\n", ms);
            if !self.terminal && self.error.is_empty() {
                self.error = "Upstream stream ended before a terminal event".into()
            }
        }
        if self.counts[4] == 0 {
            self.counts[4] = self.counts[..4]
                .iter()
                .copied()
                .fold(0, i64::saturating_add);
        }
    }
    pub fn metrics(&mut self, ms: u64) -> String {
        if !self.stream {
            return String::new();
        }
        self.gaps.sort_unstable();
        let active = self.first.zip(self.last).map(|(a, b)| b.saturating_sub(a));
        let status = if !self.error.is_empty() {
            "partial"
        } else if self.counts[1] == 0 {
            "usage_missing"
        } else if self.counts[1] < 2 {
            "insufficient_tokens"
        } else if self.thoughts && self.text.is_none() {
            "hidden_reasoning"
        } else if self.sampling_ms.is_none() && active.unwrap_or_default() < MIN_OUTPUT_WINDOW_MS {
            "batched_output"
        } else {
            "complete"
        };
        let mut v = json!({"sampleStatus":status,"responseHeadersMs":self.headers_ms,"reasoningObserved":self.thoughts,"textObserved":self.text.is_some(),"toolObserved":self.tools,
            "estimatedOutputTokens":self.estimated.div_ceil(4),"timeToFirstSignalMs":self.first,"timeToFirstTextMs":self.text,"upstreamTimeToFirstSignalMs":self.first,
            "tailMs":self.last.map(|x|ms.saturating_sub(x)),"activeOutputMs":active,"maxInterEventGapMs":self.max_gap,"p95InterEventGapMs":self.gaps.get((self.gaps.len()*95).div_ceil(100).saturating_sub(1))});
        if let Some(duration) = self.sampling_ms {
            v["upstreamSamplingMs"] = json!(duration);
        }
        v.as_object_mut().unwrap().retain(|_, v| !v.is_null());
        v.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn stream(data: &str) -> Signals {
        let mut s = Signals {
            stream: true,
            ..Default::default()
        };
        for (i, b) in data.as_bytes().chunks(1).enumerate() {
            s.push(b, i as u64);
        }
        s.finish(data.len() as u64);
        s
    }
    #[test]
    fn websocket_timing_matches_the_completed_turn() {
        for (id, count, expected) in [("a", 17, true), ("b", 17, false), ("a", 16, false)] {
            let mut s = Signals {
                stream: true,
                ..Default::default()
            };
            for ms in [3285, 3286] {
                s.observe_websocket(
                    &json!({"type":"response.output_text.delta","delta":"ok"}),
                    ms,
                );
            }
            s.observe_websocket(
                &json!({"type":"responsesapi.websocket_timing","timing_metrics":{
                    "response_id":id,"num_sampled_tokens_total":count,"num_engine_calls":1,
                    "critical_path":{"sampling_and_stream_total_ms":217.0}
                }}),
                3580,
            );
            s.observe_websocket(
                &json!({"type":"response.completed","response":{
                    "id":"a","usage":{"output_tokens":17}
                }}),
                3581,
            );
            let metrics: Value = serde_json::from_str(&s.metrics(3581)).unwrap();
            assert_eq!(metrics["activeOutputMs"], 1);
            assert_eq!(
                metrics["upstreamSamplingMs"].as_f64(),
                expected.then_some(217.0)
            );
            assert_eq!(
                metrics["sampleStatus"],
                if expected {
                    "complete"
                } else {
                    "batched_output"
                }
            );
        }
    }
    #[test]
    fn split_multiline_sse_keeps_errors_even_after_done() {
        let s = stream(
            "event: error\r\ndata: {\"error\":\r\ndata: {\"message\":\"中断\"}}\r\n\r\ndata: [DONE]\r\n\r\n",
        );
        assert!(s.terminal);
        assert_eq!(s.error, "中断");
        assert!(
            !stream("data: {\"type\":\"response.failed\"}\n\n")
                .error
                .is_empty()
        );
        assert!(
            !stream("data: {\"type\":\"response.output_text.delta\",\"delta\":\"partial\"}")
                .error
                .is_empty()
        );
        assert!(stream("event: message_stop\ndata: {}").error.is_empty());
    }
    #[test]
    fn provider_usage_conventions_and_terminal_events() {
        let s = stream(
            "data: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":3,\"cache_read_input_tokens\":9,\"cache_creation\":{\"ephemeral_1h_input_tokens\":2}}}}\n\ndata: {\"type\":\"message_delta\",\"usage\":{\"output_tokens\":5}}\n\ndata: {\"type\":\"message_stop\"}\n\n",
        );
        assert_eq!(s.counts, [3, 5, 9, 2, 19]);
        assert_eq!(s.hour, 2);
        let g = stream(
            "data: {\"candidates\":[{\"finishReason\":\"STOP\"}],\"usageMetadata\":{\"promptTokenCount\":8,\"cachedContentTokenCount\":3,\"candidatesTokenCount\":3,\"thoughtsTokenCount\":1}}\n\n",
        );
        assert_eq!(g.counts, [5, 4, 3, 0, 12]);
        assert!(g.error.is_empty());
        assert_eq!(g.reasoning, 1);
        let r = stream(
            "data: {\"type\":\"response.completed\",\"response\":{\"model\":\"r\",\"usage\":{\"input_tokens\":12,\"input_tokens_details\":{\"cached_tokens\":7},\"output_tokens\":4}}}\n\n",
        );
        assert_eq!(r.counts, [5, 4, 7, 0, 16]);
        assert_eq!(r.response_model, "r");
        assert!(r.error.is_empty());
    }
}

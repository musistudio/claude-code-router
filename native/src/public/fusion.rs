//! Fusion runs above protocol conversion. Only declared internal calls can
//! reach MCP. Tool turns are bounded and validated before side effects.
mod stream;
use super::config::{array, enabled};
use super::*;
use std::collections::{BTreeMap, HashSet};
type Result<T> = std::result::Result<T, &'static str>;

pub fn select<'a>(profiles: &'a [Value], model: &str) -> Option<(&'a Value, String)> {
    for p in profiles.iter().filter(|v| enabled(v)) {
        let key = p["key"].as_str()?;
        let m = &p["match"];
        let prefix = array(&m["prefixes"])
            .iter()
            .filter_map(Value::as_str)
            .find_map(|s| model.strip_prefix(s));
        let suffix = array(&m["suffixes"])
            .iter()
            .filter_map(Value::as_str)
            .find_map(|s| model.strip_suffix(s));
        if prefix.is_none()
            && suffix.is_none()
            && model != key
            && model != format!("Fusion/{key}")
            && !array(&m["exactAliases"]).iter().any(|x| x == model)
        {
            continue;
        }
        let b = &p["baseModel"];
        let base = match b["mode"].as_str() {
            Some("fixed") => b["fixedModel"].as_str()?,
            Some("strip_prefix") => prefix?,
            Some("strip_suffix") => suffix?,
            _ => model,
        };
        return Some((p, base.into()));
    }
    None
}
pub fn list(profiles: &[Value], gw: &Gateway, key: &Key, names: &mut BTreeSet<String>) {
    for p in profiles.iter().filter(|v| enabled(v)) {
        let m = &p["materialization"];
        if m["enabled"] != true || m["includeInGatewayModels"] != true {
            continue;
        }
        if let Some(k) = p["key"].as_str() {
            let id = format!("Fusion/{k}");
            if let Some((_, base)) = select(std::slice::from_ref(p), &id)
                && gw.table.keys().any(|client| {
                    gw.resolve(client, &base)
                        .is_some_and(|ids| key.allows(&gw.config.bindings[ids[0]]))
                })
            {
                names.insert(id);
            }
        }
    }
}
fn decorate(body: &mut Value, client: &str, ins: &Value) {
    if !ins.is_object() {
        return;
    }
    let text = |old: &Value| {
        json!(
            [
                &ins["prepend"],
                ins.get("replace").unwrap_or(old),
                &ins["append"]
            ]
            .iter()
            .filter_map(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join("\n\n")
        )
    };
    match client {
        "anthropic" => {
            if let Some(blocks) = body["system"]
                .as_array_mut()
                .filter(|_| ins["replace"].is_null())
            {
                if let Some(t) = ins["prepend"].as_str() {
                    blocks.insert(0, json!({"type":"text","text":t}))
                }
                if let Some(t) = ins["append"].as_str() {
                    blocks.push(json!({"type":"text","text":t}))
                }
            } else {
                body["system"] = text(&body["system"]);
            }
        }
        "openai" => {
            if let Some(messages) = body["messages"].as_array_mut() {
                if let Some(msg) = messages.iter_mut().find(|m| m["role"] == "system") {
                    msg["content"] = text(&msg["content"]);
                } else {
                    messages.insert(0, json!({"role":"system","content":text(&Value::Null)}));
                }
            }
        }
        "gemini" => {
            let old = array(&body["systemInstruction"]["parts"])
                .iter()
                .filter_map(|p| p["text"].as_str())
                .collect::<Vec<_>>()
                .join("\n");
            body["systemInstruction"] = json!({"parts":[{"text":text(&json!(old))}]});
        }
        _ => body["instructions"] = text(&body["instructions"]),
    }
}
fn media(v: &mut Value, refs: &mut HashMap<String, String>, restore: bool) {
    if restore {
        if let Some(data) = v.as_str().and_then(|id| refs.get(id)) {
            *v = json!(data);
            return;
        }
    } else {
        let raw = match v["type"].as_str() {
            Some("image") => v["source"].get("data").or(v["source"].get("url")),
            Some("image_url" | "input_image") => v["image_url"].get("url").or(v.get("image_url")),
            _ => v["inlineData"].get("data"),
        };
        if let Some(data) = raw.and_then(Value::as_str) {
            let id = format!("[media_ref:{}]", config::id());
            let b64 = v["source"]["data"].is_string() || v["inlineData"].is_object();
            let mime = v["source"]["media_type"]
                .as_str()
                .or(v["inlineData"]["mimeType"].as_str())
                .unwrap_or("image/png");
            refs.insert(
                id.clone(),
                if b64 {
                    format!("data:{mime};base64,{data}")
                } else {
                    data.to_string()
                },
            );
            let mut block = json!({"text":format!("{id} ({})",if b64{"base64"}else{"url"})});
            if !v["inlineData"].is_object() {
                block["type"] = json!(if v["type"] == "input_image" {
                    "input_text"
                } else {
                    "text"
                });
            }
            *v = block;
            return;
        }
    }
    match v {
        Value::Array(a) => {
            for x in a {
                media(x, refs, restore)
            }
        }
        Value::Object(o) => {
            for x in o.values_mut() {
                media(x, refs, restore)
            }
        }
        _ => (),
    }
}
pub struct Turn {
    internal: HashSet<String>,
    catalog: mcp::Catalog,
    refs: HashMap<String, String>,
    optimistic: bool,
    turns: u64,
    calls: u64,
}
impl Turn {
    pub async fn start(
        p: &Value,
        hub: &mcp::Hub,
        body: &mut Value,
        client: &str,
    ) -> Result<Option<Self>> {
        let tools = array(&p["tools"]);
        let internal: HashSet<_> = tools
            .iter()
            .filter(|t| t["visibility"] == "internal")
            .filter_map(|t| t["name"].as_str().map(str::to_owned))
            .collect();
        let exec = &p["execution"];
        if !internal.is_empty() {
            if client == "anthropic" && body.get("safeguards").is_some() {
                return Err(
                    "Server safeguards require client-owned tool execution. Select a model without internal tools.",
                );
            }
            if exec["mode"] == "decorate_only" {
                return Err("Internal tools require tool loop execution.");
            }
        }
        if exec["clientToolsPolicy"] == "deny" {
            if !array(&body["tools"]).is_empty() {
                return Err("This virtual model does not allow client supplied tools.");
            }
            body.as_object_mut().unwrap().remove("tool_choice");
        }
        let catalog = if internal.is_empty() {
            mcp::Catalog::new()
        } else {
            hub.discover().await
        };
        decorate(body, client, &p["instructions"]);
        let mut refs = HashMap::new();
        if exec["matchMultimodal"] == true {
            for k in ["messages", "input", "contents"] {
                if let Some(v) = body.get_mut(k) {
                    media(v, &mut refs, false)
                }
            }
        }
        let mut declared = array(&body["tools"]).to_vec();
        for t in tools {
            let name = t["name"].as_str().ok_or("Invalid tool name")?;
            declared.retain(|v| v["name"] != name && v["function"]["name"] != name);
            let def = catalog.get(name).map(|(_, v)| v).unwrap_or(&Value::Null);
            let description = t
                .get("description")
                .or(def.get("description"))
                .unwrap_or(&t["name"]);
            let parameters = t
                .get("inputSchema")
                .or(def.get("inputSchema"))
                .cloned()
                .unwrap_or_else(|| json!({"type":"object","properties":{}}));
            let f = json!({"name":name,"description":description,"parameters":parameters});
            declared.push(match client{
                "anthropic"=>json!({"name":name,"description":description,"input_schema":parameters}),
                "openai"=>json!({"type":"function","function":f}),
                "gemini"=>json!({"functionDeclarations":[f]}),
                _=>json!({"type":"function","name":name,"description":description,"parameters":parameters}),
            });
        }
        if !declared.is_empty() {
            body["tools"] = Value::Array(declared);
        }
        if let Some(choice) = p.get("toolChoice") {
            body["tool_choice"] = choice.clone();
        }
        if internal.is_empty() {
            return Ok(None);
        }
        Ok(Some(Self {
            catalog,
            internal,
            refs,
            optimistic: exec["streamMode"] == "optimistic"
                && matches!(client, "openai" | "anthropic"),
            turns: exec["maxTurns"].as_u64().unwrap_or(8).min(64),
            calls: exec["maxToolCalls"].as_u64().unwrap_or(32).min(256),
        }))
    }

    pub async fn advance(
        &mut self,
        hub: &mcp::Hub,
        client: &str,
        body: &mut Value,
        res: Response<Body>,
    ) -> Result<Option<Response<Body>>> {
        if !res.status().is_success() {
            return Ok(Some(res));
        }
        let (mut parts, output) = res.into_parts();
        let raw = Limited::new(output, 32 * 1024 * 1024)
            .collect()
            .await
            .map_err(|_| "Invalid or incomplete tool turn")?
            .to_bytes();
        let stream = parts
            .headers
            .get("content-type")
            .is_some_and(|v| v.as_bytes().starts_with(b"text/event-stream"));
        let mut reply = if stream {
            decode(
                std::str::from_utf8(&raw).map_err(|_| "Invalid SSE")?,
                client,
            )?
        } else {
            serde_json::from_slice(&raw).map_err(|_| "Invalid tool turn")?
        };
        let mut calls = vec![];
        let mut mixed = false;
        for item in items(&reply, client) {
            let Some((name, id, args)) = call(item) else {
                continue;
            };
            if !self.internal.contains(name) {
                if !array(&body["tools"]).iter().any(|t| {
                    t["name"] == name
                        || t["function"]["name"] == name
                        || array(&t["functionDeclarations"])
                            .iter()
                            .any(|f| f["name"] == name)
                }) {
                    return Err("Unknown tool in mixed turn");
                }
                mixed = true;
                continue;
            }
            let args = match args {
                Value::String(s) => {
                    serde_json::from_str(s).map_err(|_| "Invalid tool arguments")?
                }
                v => v.clone(),
            };
            if !args.is_object() || !self.catalog.contains_key(name) {
                return Err("Unavailable internal MCP tool or invalid arguments");
            }
            calls.push((item.clone(), id.to_owned(), name.to_owned(), args));
        }
        if calls.is_empty() {
            return Ok(Some(Response::from_parts(parts, full(raw))));
        }
        if self.turns <= 1 || self.calls < calls.len() as u64 {
            return Err("Fusion tool execution limit reached");
        }
        self.turns -= 1;
        self.calls -= calls.len() as u64;
        let mut results = vec![];
        let mut originals = vec![];
        let mut outputs = HashMap::new();
        for (item, id, name, mut args) in calls {
            media(&mut args, &mut self.refs, true);
            let result = hub
                .call(self.catalog[&name].0, &name, args)
                .await
                .map_err(|_| "MCP tool call failed")?;
            let blocks = array(&result["content"]);
            let output = if !blocks.is_empty() && blocks.iter().all(|v| v["type"] == "text") {
                blocks
                    .iter()
                    .filter_map(|v| v["text"].as_str())
                    .collect::<Vec<_>>()
                    .join("\n")
            } else {
                result.to_string()
            };
            originals.push(item);
            results.push(match client {
                "anthropic" => json!({"type":"tool_result","tool_use_id":id,"content":output}),
                "openai" => json!({"role":"tool","tool_call_id":id,"content":output}),
                "gemini" => json!({"functionResponse":{"name":name,"response":{"output":output}}}),
                _ => json!({"type":"function_call_output","call_id":id,"output":output}),
            });
            outputs.insert(id, output);
        }
        if mixed {
            let data = render(&mut reply, client, outputs, stream)?;
            parts.headers.remove("content-length");
            return Ok(Some(Response::from_parts(parts, full(data))));
        }
        body.as_object_mut().unwrap().remove("tool_choice");
        match client {
            "anthropic" | "openai" => {
                let messages = body["messages"].as_array_mut().ok_or("Missing messages")?;
                if client == "anthropic" {
                    messages.push(json!({"role":"assistant","content":originals}));
                    messages.push(json!({"role":"user","content":results}));
                } else {
                    messages
                        .push(json!({"role":"assistant","content":null,"tool_calls":originals}));
                    messages.extend(results);
                }
            }
            "gemini" => {
                let contents = body["contents"].as_array_mut().ok_or("Missing contents")?;
                contents.push(json!({"role":"model","parts":originals}));
                contents.push(json!({"role":"user","parts":results}));
            }
            _ => {
                if body["input"].is_string() {
                    body["input"] = json!([{"role":"user","content":body["input"]}]);
                }
                let input = body["input"].as_array_mut().ok_or("Missing input")?;
                input.extend(originals);
                input.extend(results);
            }
        }
        Ok(None)
    }
}
fn field(client: &str) -> &'static str {
    match client {
        "anthropic" => "/content",
        "openai" => "/choices/0/message/tool_calls",
        "gemini" => "/candidates/0/content/parts",
        _ => "/output",
    }
}
fn items<'a>(v: &'a Value, client: &str) -> &'a [Value] {
    v.pointer(field(client)).map(array).unwrap_or_default()
}
fn call(t: &Value) -> Option<(&str, &str, &Value)> {
    let f = t.get("function").or(t.get("functionCall")).unwrap_or(t);
    if f == t && t["type"] != "tool_use" && t["type"] != "function_call" {
        return None;
    }
    let name = f["name"].as_str()?;
    Some((
        name,
        t["call_id"].as_str().or(t["id"].as_str()).unwrap_or(name),
        f.get("arguments").or(f.get("args")).unwrap_or(&f["input"]),
    ))
}

// Reassemble fragmented calls only after a terminal event. The original wire
// bytes are returned verbatim for a final turn without internal calls.
fn decode(text: &str, client: &str) -> Result<Value> {
    let mut done = false;
    let mut blocks = BTreeMap::<u64, Value>::new();
    let mut fragments = BTreeMap::<u64, String>::new();
    let mut envelope = json!({});
    let mut content = String::new();
    for data in text
        .lines()
        .filter_map(|s| s.strip_prefix("data:").map(str::trim))
    {
        if data == "[DONE]" {
            if client == "openai" {
                done = true;
            }
            continue;
        }
        let ev: Value = serde_json::from_str(data).map_err(|_| "Invalid tool event")?;
        if ev["error"].is_object() {
            return Err("Upstream stream error");
        }
        let idx = ev["index"].as_u64().unwrap_or(0);
        match client {
            "anthropic" => match ev["type"].as_str() {
                Some("message_start") => envelope = ev["message"].clone(),
                Some("content_block_start") => {
                    blocks.insert(idx, ev["content_block"].clone());
                }
                Some("content_block_delta") => {
                    let d = &ev["delta"];
                    if let Some(t) = d["partial_json"].as_str() {
                        fragments.entry(idx).or_default().push_str(t);
                    }
                    if let Some(t) = d["text"].as_str() {
                        let b = blocks.get_mut(&idx).ok_or("Invalid SSE index")?;
                        b["text"] = json!(format!("{}{t}", b["text"].as_str().unwrap_or_default()));
                    }
                }
                Some("message_stop") => done = true,
                _ => {}
            },
            "openai" => {
                let delta = &ev["choices"][0]["delta"];
                if let Some(s) = delta["content"].as_str() {
                    content.push_str(s);
                }
                for t in array(&delta["tool_calls"]) {
                    let i = t["index"].as_u64().unwrap_or(0);
                    let b = blocks
                        .entry(i)
                        .or_insert_with(|| json!({"type":"function","function":{}}));
                    for k in ["id", "type"] {
                        if let Some(v) = t.get(k) {
                            b[k] = v.clone();
                        }
                    }
                    if let Some(name) = t["function"]["name"].as_str() {
                        b["function"]["name"] = json!(name);
                    }
                    if let Some(args) = t["function"]["arguments"].as_str() {
                        fragments.entry(i).or_default().push_str(args);
                    }
                }
            }
            "gemini" => {
                for t in items(&ev, client) {
                    blocks.insert(blocks.len() as u64, t.clone());
                }
                if ev["candidates"][0]["finishReason"].is_string() {
                    done = true;
                }
            }
            _ => {
                if ev["type"] == "response.completed" {
                    return Ok(ev["response"].clone());
                }
            }
        }
    }
    if !done {
        return Err("Invalid or incomplete tool turn");
    }
    for (i, s) in fragments {
        let b = blocks.get_mut(&i).ok_or("Invalid tool index")?;
        if client == "anthropic" {
            b["input"] = serde_json::from_str(&s).map_err(|_| "Invalid tool arguments")?;
        } else {
            b["function"]["arguments"] = json!(s);
        }
    }
    let items = blocks.into_values().collect::<Vec<_>>();
    Ok(match client {
        "anthropic" => {
            envelope["content"] = json!(items);
            envelope
        }
        "openai" => {
            json!({"choices":[{"index":0,"message":{"role":"assistant","tool_calls":items,"content":content},"finish_reason":"tool_calls"}]})
        }
        _ => {
            json!({"candidates":[{"content":{"role":"model","parts":items},"finishReason":"STOP"}]})
        }
    })
}
fn render(
    v: &mut Value,
    client: &str,
    results: HashMap<String, String>,
    stream: bool,
) -> Result<Bytes> {
    let mut extra = vec![];
    let items = v
        .pointer_mut(field(client))
        .and_then(Value::as_array_mut)
        .ok_or("Invalid mixed turn")?;
    items.retain_mut(|t|{
        if let Some((_,id,_))=call(t) && let Some(text)=results.get(id){
            *t=match client{
                "anthropic"=>json!({"type":"text","text":text}),
                "openai"=>{extra.push(text.clone());return false},
                "gemini"=>json!({"text":text}),
                _=>json!({"type":"message","role":"assistant","status":"completed","content":[{"type":"output_text","text":text}]})
            }
        }
        true
    });
    if client == "openai" {
        let msg = &mut v["choices"][0]["message"];
        if let Some(t) = msg["content"].as_str() {
            extra.insert(0, t.to_owned())
        }
        msg["content"] = json!(extra.join("\n"));
    }
    if !stream {
        return Ok(Bytes::from(v.to_string()));
    }
    let mut data = String::new();
    let mut event = |v: Value| {
        if let Some(kind) = v["type"].as_str() {
            data.push_str(&format!("event: {kind}\n"));
        }
        data.push_str(&format!("data: {v}\n\n"));
    };
    match client {
        "anthropic" => {
            let blocks = v["content"].take();
            v["content"] = json!([]);
            event(json!({"type":"message_start","message":v}));
            for (i, b) in array(&blocks).iter().enumerate() {
                event(json!({"type":"content_block_start","index":i,"content_block":b}));
                event(json!({"type":"content_block_stop","index":i}));
            }
            event(json!({"type":"message_delta","delta":{"stop_reason":"tool_use"}}));
            event(json!({"type":"message_stop"}));
        }
        "openai" => {
            let choice = &mut v["choices"][0];
            let mut msg = choice.as_object_mut().unwrap().remove("message").unwrap();
            for (i, t) in msg["tool_calls"]
                .as_array_mut()
                .unwrap()
                .iter_mut()
                .enumerate()
            {
                t["index"] = json!(i);
            }
            choice["delta"] = msg;
            event(v.take());
            data.push_str("data: [DONE]\n\n");
        }
        "gemini" => event(v.take()),
        _ => event(json!({"type":"response.completed","response":v})),
    }
    Ok(Bytes::from(data))
}

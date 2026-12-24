use super::*;
use std::{collections::VecDeque, sync::Mutex, time::Instant};
#[derive(Clone, Default)]
pub struct History(Arc<Mutex<VecDeque<Entry>>>);
pub enum Resource {
    Remote(usize),
    Local(Response<Body>),
}
pub struct Pending {
    pub local_store: Option<bool>,
    owner: usize,
    local: bool,
    conversation: Option<String>,
    input: Vec<Value>,
}
struct Entry {
    owner: usize,
    local: bool,
    id: String,
    conversation: Option<String>,
    data: Vec<u8>,
    created: Instant,
    index: usize,
}
const LIMIT: usize = 32 * 1024 * 1024;
fn items(input: &Value) -> Vec<Value> {
    match input {
        Value::String(_) => vec![json!({"role":"user","content":input})],
        Value::Array(x) => x.clone(),
        _ => vec![],
    }
}
impl History {
    fn entries(&self) -> std::sync::MutexGuard<'_, VecDeque<Entry>> {
        let mut q = self.0.lock().unwrap();
        while q
            .front()
            .is_some_and(|x| x.created.elapsed() >= Duration::from_secs(900))
        {
            q.pop_front();
        }
        q
    }
    pub fn foreign(&self, owner: usize, body: &Value) -> bool {
        body["previous_response_id"].as_str().is_some_and(|id| {
            let q = self.entries();
            q.iter().any(|e| e.owner != owner && e.id == id)
                && !q.iter().any(|e| e.owner == owner && e.id == id)
        })
    }
    pub fn prepare(
        &self,
        owner: usize,
        v: &mut Value,
        local: bool,
    ) -> Result<Option<Pending>, (u16, &'static str)> {
        let conversation = v["conversation"]
            .as_str()
            .or(v["conversation"]["id"].as_str())
            .map(String::from);
        let previous = v["previous_response_id"].as_str();
        let mut input = vec![];
        let q = self.entries();
        if previous.is_some_and(|id| {
            q.iter().any(|e| e.owner != owner && e.id == id)
                && !q.iter().any(|e| e.owner == owner && e.id == id)
        }) {
            return Err((404, "Response not found"));
        }
        if local {
            if !v["input"].is_string() && !v["input"].is_array() {
                return Err((400, "Expected Responses input as text or an item array."));
            }
            if previous.is_some() && conversation.is_some() {
                return Err((400, "Specify conversation or previous_response_id"));
            }
            if v["background"] == true && v["store"] == false {
                return Err((400, "Background responses require storage"));
            }
            if previous.is_some() || conversation.is_some() {
                let found = q.iter().rev().find(|e| {
                    e.owner == owner
                        && previous.map_or(e.conversation == conversation, |id| e.id == id)
                });
                if let Some(entry) = found {
                    let (mut past, result): (Vec<Value>, Value) =
                        serde_json::from_slice(&entry.data).unwrap();
                    input.append(&mut past);
                    input.extend(items(&result["output"]));
                } else if previous.is_some() {
                    return Err((400, "Responses history unavailable"));
                }
            }
            let mut size = 0;
            for item in items(&v["input"]) {
                if item["type"] != "item_reference" {
                    input.push(item);
                    continue;
                }
                let mut found = None;
                for entry in q.iter().rev().filter(|e| e.owner == owner) {
                    let (past, result): (Vec<Value>, Value) =
                        serde_json::from_slice(&entry.data).unwrap();
                    found = past.into_iter().chain(items(&result["output"])).find(|x| {
                        x["type"] != "item_reference"
                            && x["id"].is_string()
                            && x["id"] == item["id"]
                    });
                    if found.is_some() {
                        size += entry.data.len();
                        break;
                    }
                }
                if size > LIMIT {
                    return Err((413, "Responses history too large"));
                }
                input.push(found.ok_or((400, "Responses item unavailable"))?);
            }
            if previous.is_some() || conversation.is_some() || v["input"].is_array() {
                v["input"] = Value::Array(input.clone());
            }
            let o = v.as_object_mut().unwrap();
            for k in ["previous_response_id", "conversation", "background"] {
                o.remove(k);
            }
            if v["store"] == true {
                v.as_object_mut().unwrap().remove("store");
            }
        } else {
            input = items(&v["input"]);
        }
        Ok(Some(Pending {
            local_store: local.then_some(v["store"] != false),
            input: if v["store"] == false { vec![] } else { input },
            local,
            owner,
            conversation,
        })
        .filter(|_| local || v["store"] != false))
    }
    pub fn save(&self, p: &Pending, v: &Value, index: usize) {
        let Some(id) = v["id"].as_str().filter(|s| s.len() <= 512) else {
            return;
        };
        let data = serde_json::to_vec(&(&p.input, v)).unwrap();
        if data.len() > 2 * 1024 * 1024 {
            return;
        }
        let mut q = self.entries();
        q.retain(|e| e.owner != p.owner || e.id != id);
        let mut total = q.iter().map(|e| e.data.len()).sum::<usize>() + data.len();
        while q.len() >= 512 || total > LIMIT {
            total -= q.pop_front().unwrap().data.len();
        }
        q.push_back(Entry {
            owner: p.owner,
            local: p.local,
            id: id.into(),
            conversation: p.conversation.clone(),
            data,
            created: Instant::now(),
            index,
        });
    }
    pub fn resource(&self, owner: usize, method: &Method, path: &str) -> Resource {
        let (id, action) = path.split_once('/').unwrap_or((path, ""));
        let mut q = self.entries();
        let Some(i) = q.iter().rposition(|e| e.owner == owner && e.id == id) else {
            return Resource::Local(error(404, "Response not found"));
        };
        let e = &q[i];
        if !e.local {
            return Resource::Remote(e.index);
        }
        if method == Method::DELETE && action.is_empty() {
            q.remove(i);
            return Resource::Local(reply(
                200,
                json!({"id":id,"object":"response.deleted","deleted":true}),
            ));
        }
        if method == Method::POST && action == "cancel" {
            return Resource::Local(error(409, "This response has already completed."));
        }
        if method != Method::GET {
            return Resource::Local(error(405, "Method not allowed"));
        }
        let (data, result): (Vec<Value>, Value) = serde_json::from_slice(&e.data).unwrap();
        Resource::Local(match action {
            "" => reply(200, result),
            "input_items" => reply(200, json!({"object":"list","data":data,"has_more":false})),
            _ => error(404, "Response not found"),
        })
    }
}

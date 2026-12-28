//! MIWU's cross-protocol defaults, applied before RestAI's strict field checks.
//! Keep the managed bridge in core-runtime/restai.ts in sync.
use serde_json::{Value, json};

pub const SEARCH_LIMIT: &str = "x-miwu-web-search-limit";

/// Returns a hosted search cap to apply on the encoded Responses request.
pub fn project(source: &str, target: &str, body: &mut Value) -> Option<u64> {
    let fields = body.as_object_mut()?;
    match source {
        "anthropic" if target != "anthropic" => {
            fields.remove("safeguards");
            fields.remove("container");
        }
        "gemini" | "gemini-interactions" if !matches!(target, "gemini" | "gemini-interactions") => {
            for key in [
                "safetySettings",
                "safety_settings",
                "cachedContent",
                "cached_content",
            ] {
                fields.remove(key);
            }
        }
        "openai-responses" if target == "anthropic" && !fields.contains_key("max_tokens") => {
            fields.entry("max_output_tokens").or_insert(json!(1024));
        }
        _ => return None,
    }
    // Responses limits all built-in tools together. Only a single search
    // can carry this per-tool limit without changing the caller's intent.
    if source != "anthropic" || target != "openai-responses" || !body["max_tool_calls"].is_null() {
        return None;
    }
    let choice = &body["tool_choice"];
    if !choice.is_null() && choice != "auto" && choice["type"] != "auto" {
        return None;
    }
    let [tool] = body.get_mut("tools")?.as_array_mut()?.as_mut_slice() else {
        return None;
    };
    if !tool["type"].as_str()?.starts_with("web_search_")
        || ["blocked_domains", "filters", "external_web_access"]
            .iter()
            .any(|k| !tool[*k].is_null())
    {
        return None;
    }
    let limit = tool["max_uses"]
        .as_u64()
        .filter(|n| (1..=9_007_199_254_740_991).contains(n))?;
    tool.as_object_mut()?.remove("max_uses");
    Some(limit)
}

pub fn cap_search(body: &mut Value, limit: u64) {
    if body["tools"].as_array().is_some_and(|tools| {
        tools.iter().any(|t| {
            t["type"]
                .as_str()
                .is_some_and(|kind| kind.starts_with("web_search"))
        })
    }) {
        let cap = body["max_tool_calls"].as_u64().unwrap_or(limit).min(limit);
        body["max_tool_calls"] = json!(cap);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compatibility_only_changes_the_selected_cross_protocol_attempt() {
        let original = json!({"safeguards":{"enabled":true},"container":"c","messages":[]});
        let mut attempt = original.clone();
        project("anthropic", "openai", &mut attempt);
        assert_eq!(attempt, json!({"messages":[]}));
        let mut fallback = original.clone();
        project("anthropic", "anthropic", &mut fallback);
        assert_eq!(fallback, original);

        let mut gemini = json!({"safety_settings":[],"cached_content":"cache","contents":[]});
        project("gemini", "openai", &mut gemini);
        assert_eq!(gemini, json!({"contents":[]}));
        let mut explicit = json!({"max_output_tokens":42});
        project("openai-responses", "anthropic", &mut explicit);
        assert_eq!(explicit["max_output_tokens"], 42);
    }

    #[test]
    fn hosted_search_preserves_the_callers_restrictions() {
        let tool = json!({"type":"web_search_20250305","name":"web_search","max_uses":3});
        for mut input in [
            json!({"tools":[tool,{"name":"echo"}]}),
            json!({"tools":[tool],"tool_choice":{"type":"none"}}),
            json!({"tools":[tool],"max_tool_calls":1}),
            json!({"tools":[{"type":"web_search_20250305","max_uses":3,"blocked_domains":["example.com"]}]}),
            json!({"tools":[{"type":"web_search_20250305","max_uses":3,"external_web_access":false}]}),
        ] {
            let original = input.clone();
            assert_eq!(project("anthropic", "openai-responses", &mut input), None);
            assert_eq!(input, original);
        }
        let mut request = json!({"tools":[tool], "model":"demo", "max_tokens":30,
            "messages":[{"role":"user","content":"hello"}]});
        request["tools"][0]["allowed_domains"] = json!(["example.com"]);
        let encoded =
            crate::plugins::convert("anthropic", &serde_json::to_vec(&request).unwrap(), false)
                .unwrap();
        let mut body: Value = serde_json::from_slice(&encoded).unwrap();
        assert_eq!(
            body["tools"][0]["filters"]["allowed_domains"],
            json!(["example.com"])
        );
        assert_eq!(body["max_tool_calls"], 3);
        cap_search(&mut body, 5);
        assert_eq!(body["max_tool_calls"], 3);
        cap_search(&mut body, 1);
        assert_eq!(body["max_tool_calls"], 1);
    }
}

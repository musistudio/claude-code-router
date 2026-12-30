use super::*;

#[test]
fn header_snapshots_mask_credentials_and_repeated_secrets_before_storage() {
    let mut h = HeaderMap::new();
    for key in [
        "authorization",
        "cookie",
        "x-pass",
        "x-api-key",
        "x-other-token",
        "x-mcp-key",
        "sec-websocket-key",
        "x-company-credential",
        "x-codex-turn-state",
        "x-miwu-host-token",
    ] {
        h.insert(key, HeaderValue::from_static("private"));
    }
    h.append("x-client-info", HeaderValue::from_static("ok"));
    h.append("x-client-info", HeaderValue::from_static("Bearer private"));
    h.append("x-version", HeaderValue::from_static("one"));
    h.append("x-version", HeaderValue::from_static("two"));
    let snapshot = observe::headers(&h);
    assert!(!snapshot.to_string().contains("private"));
    assert!(snapshot.get("x-miwu-host-token").is_none());
    assert_eq!(snapshot["authorization"], "[redacted]");
    assert_eq!(snapshot["x-client-info"], "[redacted]");
    assert_eq!(snapshot["x-version"], json!(["one", "two"]));
}

#[test]
fn agent_headers_preserve_business_fields_and_drop_connection_options() {
    let mut source = HeaderMap::new();
    source.insert(
        "connection",
        HeaderValue::from_static("keep-alive, Agent-Hop"),
    );
    source.insert("agent-hop", HeaderValue::from_static("local"));
    source.insert("agent-mode", HeaderValue::from_static("fast"));
    source.insert("x-agent-session-id", HeaderValue::from_static("session"));
    source.insert("x-agent-session-token", HeaderValue::from_static("private"));
    let mut vendor = HeaderMap::new();
    output::forward(&source, &mut vendor, true, "anthropic");
    assert_eq!(vendor.len(), 2);
    assert_eq!(vendor["x-miwu-field-x-agent-session-id"], "session");
    assert_eq!(vendor["x-miwu-field-agent-mode"], "fast");
    output::strip_connection_fields(&mut source);
    assert!(!source.contains_key("agent-hop"));
    vendor.clear();
    output::forward(&source, &mut vendor, false, "openai-responses");
    assert!(vendor.is_empty());
}

#[test]
fn sdk_keys_never_become_vendor_headers() {
    let keys: Vec<Key> = serde_json::from_value(json!([{"id":"owner","key":"secret"}])).unwrap();
    for name in [
        "authorization",
        "x-api-key",
        "api-key",
        "x-goog-api-key",
        "x-mcp-key",
        "x-codex-access-token",
    ] {
        let mut headers = HeaderMap::new();
        headers.insert(name, HeaderValue::from_static("secret"));
        headers.insert(
            "x-miwu-field-authorization",
            HeaderValue::from_static("secret"),
        );
        headers.insert("x-miwu-host-token", HeaderValue::from_static("secret"));
        headers.insert("x-probe", HeaderValue::from_static("ok"));
        assert_eq!(access::authorize(&headers, &keys).unwrap().1.id, "owner");
        let mut vendor = HeaderMap::new();
        output::forward(&headers, &mut vendor, true, "openai");
        assert_eq!(vendor.len(), 1);
        assert_eq!(vendor["x-miwu-field-x-probe"], "ok");
    }
}

#[test]
fn quota_is_atomic_across_dimensions() {
    let key: Key = serde_json::from_value(
        json!({"id":"one","key":"one","limits":{"maxRequests":1,"ipm":1,"windowMs":86400000}}),
    )
    .unwrap();
    let limits = access::Limits::default();
    assert_eq!(limits.reject(0, &key, &json!({}), 2).unwrap().status(), 429);
    assert!(limits.reject(0, &key, &json!({}), 1).is_none());
    assert_eq!(limits.reject(0, &key, &json!({}), 0).unwrap().status(), 429);
    assert!(limits.reject(1, &key, &json!({}), 1).is_none());
}

#[test]
fn messages_estimator_counts_text_and_image_blocks() {
    assert_eq!(
        tokens::estimate(&json!({"messages":[{"role":"user","content":"hello"}]})),
        8
    );
    assert_eq!(tokens::estimate(&json!({"system":"你好"})), 5);
    assert_eq!(
        tokens::estimate(
            &json!({"messages":[{"type":"image","source":{"url":"https://example.invalid"}}]})
        ),
        1000
    );
}

#[test]
fn retry_delay_caps_headers_and_uses_exponential_backoff() {
    let mut headers = HeaderMap::new();
    assert_eq!(retry_delay(&headers, 1), Duration::from_secs(2));
    assert_eq!(retry_delay(&headers, 10), Duration::from_secs(30));
    headers.insert("retry-after", HeaderValue::from_static("0.025"));
    assert_eq!(retry_delay(&headers, 0), Duration::from_millis(25));
    headers.insert("retry-after", HeaderValue::from_static("120"));
    assert_eq!(retry_delay(&headers, 0), Duration::from_secs(60));
}

#[test]
fn history_rejects_foreign_keys_and_drops_deleted_turns() {
    let history = history::History::default();
    let turn = history
        .prepare(1, &mut json!({"input":"private"}), true)
        .unwrap()
        .unwrap();
    history.save(&turn, &json!({"id":"resp_a","output":[]}), 0);
    let follow = || json!({"previous_response_id":"resp_a","input":"next"});
    assert_eq!(
        history.prepare(2, &mut follow(), true).err().unwrap().0,
        404
    );
    let mut request = follow();
    history.prepare(1, &mut request, true).unwrap();
    assert_eq!(request["input"][0]["content"], "private");
    assert!(
        matches!(history.resource(1,&Method::DELETE,"resp_a"),history::Resource::Local(r) if r.status()==200)
    );
    assert_eq!(
        history.prepare(1, &mut follow(), true).err().unwrap().0,
        400
    );
}

#[test]
fn model_override_preserves_tool_schema_and_arguments() {
    let mut value = json!({"tools":[{"defer_loading":true,"function":{"defer_loading":true,
        "parameters":{"properties":{"defer_loading":{"type":"boolean"}}}}}],"input":{"defer_loading":true}});
    output::without_deferred(&mut value);
    let tool = &value["tools"][0];
    assert!(tool.get("defer_loading").is_none());
    assert!(tool["function"].get("defer_loading").is_none());
    assert_eq!(
        tool["function"]["parameters"]["properties"]["defer_loading"]["type"],
        "boolean"
    );
    assert_eq!(value["input"]["defer_loading"], true);
}

#[tokio::test]
async fn quickjs_rule_context_is_frozen_and_interruptible() {
    let run = |source: &'static str, timeout| async move {
        script::Worker::default()
            .ask(
                json!({"op":"script","source":source,"input":{"body":{"a":2}}}),
                timeout,
            )
            .await
    };
    assert!(run("input.body.a=3;return true", 1000).await.is_err());
    assert!(run("while(true){}", 40).await.is_err());
    assert_eq!(
        run(
            "return {v:input.body.a,host:typeof process,hash:api.hash('a')}",
            1000
        )
        .await
        .unwrap(),
        json!({"v":2,"host":"undefined","hash":3826002220u32})
    );
}

#[tokio::test]
async fn trusted_plugins_are_required_and_failed_startup_unwinds_in_reverse() {
    let dir = std::env::temp_dir().join(config::id());
    std::fs::create_dir(&dir).unwrap();
    let log = dir.join("events");
    let file = dir.join("gateway.cjs");
    std::fs::write(&file,format!(r#"const log=v=>require("fs").appendFileSync({},v);
        module.exports={{eventOutboxes:[
          {{key:'first',init(){{log("init ")}},drain(){{log("drain ");throw Error()}},flush(){{log("flush ")}},close(){{log("close")}}}},
          {{key:'second',ready(){{return false}},close(){{log("failed ")}}}}
        ]}}"#,json!(log))).unwrap();
    let mut c = json!({"plugins":[{"permissions":["core-gateway-plugins"],"coreGateway":{"plugins":[{"modulePath":file}]}}]});
    assert!(extensions::Runtime::load(&mut c).await.is_err());
    assert!(!log.exists());
    c["plugins"][0]["permissions"] = json!(["core-gateway-plugins", "trusted-code"]);
    assert!(extensions::Runtime::load(&mut c).await.is_err());
    assert_eq!(
        std::fs::read_to_string(&log).unwrap(),
        "init failed drain flush close"
    );
    std::fs::remove_dir_all(dir).unwrap();
}
#[tokio::test]
async fn unfinished_fusion_stream_must_not_execute_a_tool() {
    let hub = mcp::Hub::default();
    let profile =
        json!({"tools":[{"name":"echo","visibility":"internal"}],"execution":{"mode":"tool_loop"}});
    let mut body = json!({"messages":[]});
    let mut turn = fusion::Turn::start(&profile, &hub, &mut body, "anthropic")
        .await
        .unwrap()
        .unwrap();
    let res=Response::builder().header("content-type","text/event-stream").body(full(Bytes::from_static(
        b"data: {\"type\":\"content_block_start\",\"content_block\":{\"type\":\"tool_use\",\"name\":\"echo\",\"input\":{}}}\n\n"
    ))).unwrap();
    assert!(matches!(
        turn.advance(&hub, "anthropic", &mut body, res).await,
        Err("Invalid or incomplete tool turn")
    ));
}

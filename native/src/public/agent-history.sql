-- Shared by the native and desktop writers. Archive only opted-in metadata
-- at daily cleanup, after any deferred usage and outcome updates have landed.
CREATE TABLE IF NOT EXISTS logs.agent_history (
  id INTEGER PRIMARY KEY,
  created_at TEXT NOT NULL, completed_at TEXT, request_id TEXT,
  client TEXT, method TEXT, path TEXT, provider TEXT, model TEXT, is_stream INTEGER,
  status_code INTEGER, ok INTEGER, duration_ms INTEGER,
  input_tokens INTEGER, output_tokens INTEGER, reasoning_tokens INTEGER,
  cache_read_tokens INTEGER, cache_write_tokens INTEGER, total_tokens INTEGER,
  cost_usd REAL, request_headers TEXT
);
CREATE INDEX IF NOT EXISTS logs.agent_history_created_idx ON agent_history(created_at, id);
CREATE TRIGGER IF NOT EXISTS logs.archive_agent_metadata
BEFORE DELETE ON request_logs
WHEN OLD.agent_analysis = 1 AND OLD.source_usage_id IS NULL
  AND OLD.path NOT LIKE '%/count_tokens%'
  AND OLD.created_at < strftime('%Y-%m-%dT%H:%M:%fZ','now','localtime','start of day','utc')
  AND OLD.created_at >= strftime('%Y-%m-%dT%H:%M:%fZ','now','-30 days')
BEGIN
  -- Exclude URLs, error strings, bodies, traces and arbitrary headers.
  INSERT OR IGNORE INTO agent_history VALUES (
    OLD.id, OLD.created_at, OLD.completed_at, OLD.request_id, OLD.client, OLD.method,
    substr(OLD.path, 1, instr(OLD.path || '?', '?') - 1), OLD.provider, OLD.model, OLD.is_stream,
    OLD.status_code, OLD.ok, OLD.duration_ms, OLD.input_tokens, OLD.output_tokens,
    OLD.reasoning_tokens, OLD.cache_read_tokens, OLD.cache_write_tokens, OLD.total_tokens, OLD.cost_usd,
    -- Some clients identify a conversation only in structured metadata.
    -- Keep the identifier, never the surrounding payload or full user ID.
    json_patch(coalesce((
      SELECT CASE WHEN key = 'user_id'
        THEN json_object('x-claude-code-session-id', substr(value, instr(value, '_session_') + 9, 512))
        ELSE json_object('x-miwu-payload-session-id', substr(value, 1, 512))
      END
      FROM json_tree(CASE WHEN json_valid(OLD.request_body_text) THEN OLD.request_body_text ELSE '{}' END)
      WHERE type = 'text' AND path IN ('$', '$.metadata') AND (
        key IN ('session_id','sessionId','conversation_id','conversationId','thread_id','threadId','chat_id','chatId')
        OR (path = '$.metadata' AND key = 'user_id' AND instr(value, '_session_') > 0)
      ) LIMIT 1
    ), '{}'), (SELECT json_group_object(lower(key), substr(value, 1, 512))
       FROM json_each(CASE WHEN json_valid(OLD.request_headers) THEN OLD.request_headers ELSE '{}' END)
       WHERE type = 'text' AND lower(key) IN (
         'user-agent', 'x-user-agent', 'x-client-user-agent', 'x-client-name', 'x-miwu-client',
         'x-agent-session-id', 'x-session-id', 'session-id', 'session_id',
         'x-conversation-id', 'conversation-id', 'x-thread-id', 'thread-id', 'x-chat-id', 'chat-id',
         'x-claude-code-session-id', 'x-claude-session-id', 'claude-code-session-id', 'claude-session-id',
         'x-codex-session-id', 'codex-session-id', 'x-codex-conversation-id', 'codex-conversation-id',
         'x-openai-session-id', 'openai-session-id', 'x-openai-conversation-id', 'openai-conversation-id',
         'x-openai-thread-id', 'openai-thread-id', 'x-opencode-session',
         'x-zcode-session-id', 'zcode-session-id', 'x-zcode-conversation-id', 'zcode-conversation-id',
         'x-zcode-thread-id', 'zcode-thread-id', 'x-z-code-session-id', 'z-code-session-id',
         'x-workbuddy-session-id', 'workbuddy-session-id', 'x-workbuddy-conversation-id', 'workbuddy-conversation-id',
         'x-workbuddy-thread-id', 'workbuddy-thread-id', 'x-work-buddy-session-id', 'work-buddy-session-id',
         'x-pi-session-id', 'pi-session-id', 'x-pi-conversation-id', 'pi-conversation-id', 'x-pi-thread-id', 'pi-thread-id'
       )))
  );
END;

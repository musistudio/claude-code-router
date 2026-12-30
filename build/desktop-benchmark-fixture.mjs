import { createServer } from "node:net";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { RequestLogStore } from "../packages/core/src/observability/request-log-store";

async function prepare() {
  const count = Number(process.argv[2]);
  if (count) {
    const file = join(process.env.MIWU_INTERNAL_USER_DATA_DIR, "request-logs.sqlite");
    const store = new RequestLogStore(file);
    await store.initialize();
    await store.close();
    const db = new DatabaseSync(file);
    try {
      db.prepare(`
        WITH RECURSIVE rows(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM rows WHERE i < ?)
        INSERT INTO request_logs(created_at, completed_at, request_id, client, method, path,
          provider, model, status_code, ok, gateway_status_code, gateway_ok, duration_ms,
          input_tokens, output_tokens, total_tokens)
        SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-' || ((?-i)%82800) || ' seconds'),
          strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-' || ((?-i)%82800) || ' seconds'),
          'bench-' || i, 'codex', 'POST', '/v1/chat/completions', 'bench-' || (i%8),
          'model-' || (i%32), 200, 1, 200, 1, 100+i%900, 120, 80, 200 FROM rows
      `).run(count, count, count);
    } finally {
      db.close();
    }
  }
  const ports = await Promise.all([0, 1].map(() => new Promise((resolve, reject) => {
    const server = createServer().once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server));
  })));
  console.log(JSON.stringify(ports.map(server => server.address().port)));
  for (const server of ports) server.close();
}

prepare().catch(error => { console.error(error); process.exitCode = 1; });

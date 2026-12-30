// Record aggregate counts only. Request content and session IDs stay out of storage.
module.exports = {
  async setup(ctx) {
    const store = await ctx.openSqliteStore({
      filename: "meter.sqlite",
      migrate(db) {
        db.run("CREATE TABLE IF NOT EXISTS counts (bucket TEXT PRIMARY KEY, total INTEGER NOT NULL)");
      }
    });
    const threshold = ctx.pluginConfig?.threshold ?? 4096;
    if (!Number.isSafeInteger(threshold) || threshold < 1) throw Error("Expected a positive token threshold.");

    ctx.registerGatewayRequestTransform({
      id: "label-context",
      transform(input) {
        if (input.path !== "/v1/messages" || input.tokenCount === undefined) return;
        const bucket = input.tokenCount >= threshold ? "long" : "short";
        store.exec("INSERT INTO counts VALUES (?, 1) ON CONFLICT(bucket) DO UPDATE SET total = total + 1", [bucket]);
        store.persist();
        return { headers: { "x-context-size": bucket } };
      }
    });

    ctx.registerGatewayRoute({
      id: "totals", method: "GET", path: "/plugins/route-meter/totals", auth: "gateway",
      handler(req, res, { sendJson }) {
        const bucket = new URL(req.url, "http://localhost").searchParams.get("bucket");
        if (!["long", "short"].includes(bucket)) return sendJson(res, 400, { error: "Unknown bucket" });
        const row = store.exec("SELECT total FROM counts WHERE bucket = ?", [bucket])[0];
        sendJson(res, 200, { bucket, total: Number(row?.values[0]?.[0] ?? 0) });
      }
    });
  }
};

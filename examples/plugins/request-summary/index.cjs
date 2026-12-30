// Keep only protocol counters for the lifetime of the gateway.
module.exports = {
  setup(ctx) {
    const counts = new Map([["/v1/chat/completions", 0], ["/v1/responses", 0], ["/v1/messages", 0]]);
    const text = (zh, en) => ({ zh, en });
    function snapshot() {
      const total = [...counts.values()].reduce((a, b) => a + b, 0);
      const rows = [...counts].map(([path, count]) => ({
        path, count, share: total ? Math.round(count * 1000 / total) / 10 : 0
      }));
      return {
        id: "main", name: text("请求统计", "Request summary"), icon: "chart", layout: "dashboard",
        description: text("按接口统计本次网关启动后的请求。", "Requests since startup by endpoint."),
        actions: [
          { id: "copy", type: "copy", icon: "copy", label: text("复制统计", "Copy summary"),
            disabled: !total, value: rows.map(({path, count}) => path + " × " + count).join(" · ") },
          { id: "reset", label: text("重置统计", "Reset counters"), variant: "ghost", disabled: !total,
            confirm: text("清空本次启动的接口计数？", "Clear the counters for this session?") }
        ],
        blocks: [
          { type: "metrics", items: [
            { label: text("请求总数", "Requests"), value: total },
            { label: text("活跃接口", "Active endpoints"), value: rows.filter(row => row.count).length }
          ] },
          { type: "table", title: text("接口明细", "Endpoints"), sort: {key: "count", direction: "desc"},
            columns: [
              { key: "path", label: text("接口路径", "Path"), type: "code", copyable: true },
              { key: "count", label: text("请求次数", "Requests"), type: "number" },
              { key: "share", label: text("请求占比", "Share"), type: "progress" }
            ],
            rows: total ? rows : [],
            empty: text("等待第一条请求", "Waiting for the first request")
          }
        ]
      };
    }
    const update = ctx.registerPage(snapshot(), ({ actionId }) => {
      if (actionId !== "reset") return;
      for (const path of counts.keys()) counts.set(path, 0);
      update(snapshot());
    });
    ctx.registerGatewayRequestTransform({
      id: "count-requests",
      transform({ path }) {
        if (!counts.has(path)) return;
        counts.set(path, counts.get(path) + 1);
        update(snapshot());
      }
    });
  }
};

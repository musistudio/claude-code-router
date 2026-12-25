// This example needs no model grant or external network.
export default async function handle(request, { storage }) {
  let count = Number(await storage.get("count") ?? "0");
  if (request.method === "POST" && request.path === "/") {
    count++;
    await storage.set("count", String(count));
  }
  return {
    type: "html",
    body: `<!doctype html><html lang="en"><meta charset="utf-8">
      <title>Local counter</title><main><h1>Local counter</h1>
      <p>Saved count: ${count}</p>
      <form action="./" method="post"><button>Increment</button></form></main></html>`
  };
}

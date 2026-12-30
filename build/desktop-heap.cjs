// Run only in a disposable benchmark profile. Keep heap contents in memory
// and return aggregate counts, never strings or objects from the application.
async function countRendererUpdates(debuggerClient) {
  const chunks = [];
  const onMessage = (_, method, params) => {
    if (method === "HeapProfiler.addHeapSnapshotChunk") chunks.push(params.chunk);
  };
  debuggerClient.on("message", onMessage);
  try {
    await debuggerClient.sendCommand("HeapProfiler.takeHeapSnapshot", { reportProgress: false });
  } finally {
    debuggerClient.off("message", onMessage);
  }
  const { snapshot, nodes, edges, strings } = JSON.parse(chunks.join(""));
  const { node_fields: nf, edge_fields: ef, node_types: nt, edge_types: et } = snapshot.meta;
  const nodeType = nf.indexOf("type");
  const nodeName = nf.indexOf("name");
  const edgeCount = nf.indexOf("edge_count");
  const edgeType = ef.indexOf("type");
  const edgeName = ef.indexOf("name_or_index");
  const target = ef.indexOf("to_node");
  if ([nodeType, nodeName, edgeCount, edgeType, edgeName, target].includes(-1)) throw Error("Unknown V8 heap format");

  // React 18 hook updates have action, next and eagerState properties.
  // This shape is a diagnostic hint, not a stable React API.
  const type = index => nt[nodeType][nodes[index + nodeType]];
  let updates = 0, updaterClosures = 0, closures = 0;
  for (let i = 0, edge = 0; i < nodes.length; i += nf.length) {
    const end = edge + nodes[i + edgeCount] * ef.length;
    if (type(i) === "closure") closures++;
    if (type(i) === "object" && strings[nodes[i + nodeName]] === "Object") {
      let action, hasNext = false, hasEagerState = false;
      for (; edge < end; edge += ef.length) {
        if (et[edgeType][edges[edge + edgeType]] !== "property") continue;
        const name = strings[edges[edge + edgeName]];
        if (name === "action") action = edges[edge + target];
        if (name === "next") hasNext = true;
        if (name === "eagerState") hasEagerState = true;
      }
      if (hasNext && hasEagerState && action !== undefined) {
        updates++;
        if (type(action) === "closure") updaterClosures++;
      }
    }
    edge = end;
  }
  return { closures, updates, updaterClosures };
}

module.exports = { countRendererUpdates };

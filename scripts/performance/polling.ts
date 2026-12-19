import { Cluster as After } from "../../src/cluster.ts";
import { BrowserNode, type NodeEndpoint } from "../../src/node.ts";
import { Command } from "../../src/protocol.ts";
import { writeFile } from "node:fs/promises";
const rounds: {
  variant: string;
  mode: string;
  requests: number;
  ms: number;
}[] = [];
for (let round = 0; round < 5; round++)
  for (const variant of ["before", "after"])
    for (const mode of ["inventory", "readiness"]) {
      // Baseline policy fetched the entire seven-request graph for either use.
      const cluster = new After();
      cluster.graphVisible = variant === "before";
      let requests = 0;
      const endpoint: NodeEndpoint = {
        onmessage: null,
        onerror: null,
        terminate() {},
        postMessage(data) {
          const command = Command.parse(data);
          if (command.kind !== "fetch") return;
          requests++;
          const items =
            command.url === "/api/v1/nodes"
              ? [
                  {
                    metadata: { name: "control-1" },
                    status: { conditions: [{ type: "Ready", status: "True" }] },
                  },
                ]
              : [];
          queueMicrotask(() =>
            endpoint.onmessage?.(
              new MessageEvent("message", {
                data: {
                  kind: "http",
                  id: command.id,
                  status: 200,
                  headers: {},
                  body: new TextEncoder().encode(JSON.stringify({ items })),
                },
              }),
            ),
          );
        },
      };
      cluster.nodes.push(new BrowserNode(0, endpoint));
      cluster.views.push({
        name: "control-1",
        role: "control plane",
        phase: "joining",
        detail: "Starting",
      });
      const start = performance.now();
      try {
        if (mode === "readiness" && variant === "after")
          await cluster.readiness();
        else await cluster.resources();
        if (cluster.views[0]?.phase !== "ready")
          throw new Error("Readiness did not update");
        rounds.push({ variant, mode, requests, ms: performance.now() - start });
      } finally {
        cluster.stop();
      }
    }
await writeFile(
  ".cache/performance/polling.json",
  JSON.stringify(
    {
      rounds,
      scope:
        "Controlled API responses through real BrowserNode protocol; request counts, not VM startup timing.",
    },
    null,
    2,
  ),
);
console.log(JSON.stringify(rounds, null, 2));

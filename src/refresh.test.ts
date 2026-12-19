import { expect, test } from "bun:test";
import { Cluster } from "./cluster.ts";
import { BrowserNode, type NodeEndpoint } from "./node.ts";
import { Command } from "./protocol.ts";
function fixture() {
  const paths: string[] = [];
  const pod = {
    metadata: { uid: "pod-id", name: "web", namespace: "demo" },
    spec: { nodeName: "control-1", containers: [{ image: "example:web" }] },
    status: {
      phase: "Running",
      conditions: [{ type: "Ready", status: "True" }],
    },
  };
  let fail = false;
  const endpoint: NodeEndpoint = {
    onmessage: null,
    onerror: null,
    terminate() {},
    postMessage(data) {
      const command = Command.parse(data);
      if (command.kind !== "fetch") return;
      paths.push(command.url);
      const items =
        command.url === "/api/v1/nodes"
          ? [
              {
                metadata: { name: "control-1" },
                status: { conditions: [{ type: "Ready", status: "True" }] },
              },
            ]
          : command.url === "/api/v1/pods"
            ? [pod]
            : [];
      queueMicrotask(() =>
        endpoint.onmessage?.(
          new MessageEvent("message", {
            data: {
              kind: "http",
              id: command.id,
              status: fail ? 503 : 200,
              headers: {},
              body: new TextEncoder().encode(JSON.stringify({ items })),
            },
          }),
        ),
      );
    },
  };
  const cluster = new Cluster();
  cluster.graphVisible = true;
  cluster.nodes.push(new BrowserNode(0, endpoint));
  cluster.views.push({
    name: "control-1",
    role: "control plane",
    phase: "joining",
    detail: "Starting",
  });
  return {
    cluster,
    paths,
    setFailure(value: boolean) {
      fail = value;
    },
  };
}
test("concurrent refresh callers share one API round and graph reuses the pod and service responses", async () => {
  const { cluster, paths } = fixture();
  let changes = 0;
  cluster.onChange = () => {
    changes++;
  };
  try {
    await Promise.all([
      cluster.resources(),
      cluster.resources(),
      cluster.resources(),
    ]);
    expect(paths).toHaveLength(7);
    expect(new Set(paths).size).toBe(7);
    expect(cluster.pods[0]).toMatchObject({ name: "web", ready: true });
    expect(cluster.graphResources[0]).toMatchObject({
      kind: "Pod",
      metadata: { uid: "pod-id" },
    });
    expect(cluster.views[0]?.phase).toBe("ready");
    changes = 0;
    await cluster.resources();
    expect(paths).toHaveLength(14);
    expect(changes).toBe(1);
  } finally {
    cluster.stop();
  }
});
test("a failed shared refresh releases the pending request so retry can recover", async () => {
  const { cluster, paths, setFailure } = fixture();
  try {
    setFailure(true);
    const results = await Promise.allSettled([
      cluster.resources(),
      cluster.resources(),
    ]);
    expect(results.every((r) => r.status === "rejected")).toBe(true);
    expect(paths).toHaveLength(1);
    setFailure(false);
    await cluster.resources();
    expect(cluster.pods[0]?.ready).toBe(true);
    expect(paths).toHaveLength(8);
  } finally {
    cluster.stop();
  }
});

test("readiness checks only fetch nodes and hidden graphs skip controller lists", async () => {
  const { cluster, paths } = fixture();
  cluster.graphVisible = false;
  try {
    await Promise.all([cluster.readiness(), cluster.readiness()]);
    expect(paths).toEqual(["/api/v1/nodes"]);
    expect(cluster.views[0]?.phase).toBe("ready");
    await cluster.resources();
    expect(paths).toHaveLength(4);
    expect(cluster.pods[0]?.ready).toBe(true);
    expect(cluster.graphResources).toEqual([]);
    cluster.graphVisible = true;
    await cluster.resources();
    expect(paths).toHaveLength(11);
    expect(cluster.graphResources[0]?.kind).toBe("Pod");
  } finally {
    cluster.stop();
  }
});

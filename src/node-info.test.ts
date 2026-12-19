import { expect, test } from "bun:test";
import { NodeSnapshot, nodeSnapshot } from "./node-info.ts";
import type { PodView } from "./cluster.ts";
const pod = (node: string): PodView => ({
  node,
  name: `app-${node}`,
  namespace: "demo",
  labels: {},
  phase: "Running",
  ready: true,
  restarts: 2,
  detail: "",
  message: "",
  images: ["example/app:1"],
});
test("worker snapshots contain only that node's workloads and relevant activity", () => {
  const snapshot = nodeSnapshot({
    index: 1,
    view: {
      name: "worker-1",
      role: "worker",
      phase: "ready",
      detail: "",
      kubernetesReady: true,
    },
    memoryMiB: 2048,
    cpus: 2,
    info: { kernelVersion: "7.3.4", osImage: "Alpine" },
    sampledAt: 123,
    pods: [pod("control-1"), pod("worker-1"), pod("worker-2")],
    activity: [
      { at: 1, text: "worker-1: ready" },
      { at: 2, text: "demo/app ready on worker-1" },
      { at: 3, text: "worker-2: ready" },
    ],
  });
  expect(snapshot.address).toBe("10.77.0.2");
  expect(snapshot.pods.map((p) => p.name)).toEqual(["app-worker-1"]);
  expect(snapshot.pods[0]?.images).toEqual(["example/app:1"]);
  expect(snapshot.pods[0]?.restarts).toBe(2);
  expect(snapshot.activity).toHaveLength(2);
  expect(snapshot.info.kernelVersion).toBe("7.3.4");
  expect(
    NodeSnapshot.safeParse({ ...snapshot, name: "control-1" }).success,
  ).toBe(false);
  expect(NodeSnapshot.safeParse({ ...snapshot, cpus: -1 }).success).toBe(false);
});

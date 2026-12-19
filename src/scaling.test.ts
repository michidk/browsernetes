import { test, expect } from "bun:test";
import { rendererManifest, rendererTargets, routeTile } from "./scaling.ts";
import type { NodeView, PodView } from "./cluster.ts";
import type { HttpResult } from "./node.ts";
const views: NodeView[] = [
  { name: "control-1", role: "control plane", phase: "ready", detail: "" },
  { name: "worker-1", role: "worker", phase: "ready", detail: "" },
  { name: "worker-2", role: "worker", phase: "ready", detail: "" },
];
function pod(node: string, ready = true): PodView {
  return {
    name: `renderer-${node}`,
    namespace: "browser-scale",
    node,
    labels: { app: "tile-renderer" },
    phase: "Running",
    ready,
    restarts: 0,
    detail: "",
    message: "",
  };
}
test("rendering replicas use scheduler placement and cannot collide on a worker", () => {
  const deployment = JSON.parse(rendererManifest(3)).items[1];
  expect(deployment.spec.replicas).toBe(3);
  const template = deployment.spec.template;
  expect(template.spec.nodeName).toBeUndefined();
  expect(template.spec.nodeSelector).toEqual({ "browser-kube-role": "worker" });
  expect(
    template.spec.affinity.podAntiAffinity
      .requiredDuringSchedulingIgnoredDuringExecution[0],
  ).toEqual({
    labelSelector: { matchLabels: deployment.spec.selector.matchLabels },
    topologyKey: "kubernetes.io/hostname",
  });
  expect(template.spec.containers[0].ports[0].hostPort).toBe(8081);
  expect(
    template.spec.tolerations.every(
      (t: { tolerationSeconds: number }) => t.tolerationSeconds === 15,
    ),
  ).toBe(true);
  expect(() => rendererManifest(6)).toThrow();
  expect(JSON.parse(rendererManifest(0)).items[1].spec.replicas).toBe(0);
});
test("traffic excludes unready pods and closed worker tabs despite stale Kubernetes status", () => {
  expect(
    rendererTargets({
      pods: [
        pod("worker-1"),
        pod("worker-2"),
        pod("worker-1"),
        pod("missing"),
        { ...pod("control-1"), namespace: "browser-demo" },
      ],
      views: views.map((v) =>
        v.name === "worker-2" ? { ...v, phase: "error" } : v,
      ),
    }),
  ).toEqual([1]);
  expect(rendererTargets({ pods: [pod("worker-1", false)], views })).toEqual(
    [],
  );
});
test("independent tile reads retry a failed worker and rotate replicas", async () => {
  const seen: number[] = [];
  const response: HttpResult = {
    status: 200,
    headers: { "content-type": "image/png" },
    body: new Uint8Array([137, 80, 78, 71]),
  };
  const nodes = [0, 1, 2].map((index) => ({
    fetch: async (options: { method: string; url: string }) => {
      seen.push(index);
      expect(options.method).toBe("GET");
      expect(options.url).toBe("/api/tile?seed=2");
      if (index === 1) throw new Error("Worker tab closed");
      return response;
    },
  }));
  const cluster = { pods: [pod("worker-1"), pod("worker-2")], views, nodes };
  expect(
    (await routeTile(cluster, "/api/tile?seed=2", 0)).headers[
      "x-render-retries"
    ],
  ).toBe("1");
  expect(seen).toEqual([1, 2]);
  seen.length = 0;
  await routeTile(cluster, "/api/tile?seed=2", 1);
  expect(seen).toEqual([2]);
  await expect(
    routeTile({ ...cluster, pods: [] }, "/api/tile?seed=2", 0),
  ).rejects.toThrow("No Ready");
});

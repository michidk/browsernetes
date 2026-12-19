import { test, expect } from "bun:test";
import { Application, applicationManifest } from "./application.ts";
test("user image configuration becomes a pod on the selected worker", () => {
  const app = Application.parse({
    image: "registry.example.org/team/web:v2",
    node: 2,
    port: 8081,
    command: ["/web", "--serve"],
    env: { MESSAGE: "hello\nworld" },
  });
  const list = JSON.parse(
    applicationManifest(app, "app-test", "worker-2", true),
  );
  const pod = list.items[1];
  expect(pod.spec.nodeName).toBe("worker-2");
  expect(pod.spec.containers[0]).toMatchObject({
    image: app.image,
    imagePullPolicy: "Never",
    command: ["/web", "--serve"],
    env: [{ name: "MESSAGE", value: "hello\nworld" }],
    readinessProbe: { tcpSocket: { port: 8081 } },
  });
});
test("invalid deployment input is rejected before touching the cluster", () => {
  for (const value of [
    { image: "nginx latest", node: 0 },
    { image: "nginx", node: -1 },
    { image: "nginx", node: 0, port: 65536 },
    { image: "nginx", node: 0, env: { "bad-name": "x" } },
  ])
    expect(Application.safeParse(value).success).toBe(false);
});

test("adding a worker does not redirect an existing application's traffic to it", async () => {
  const { applicationNodeIndex } = await import("./application.ts");
  const cluster = {
    pods: [
      {
        name: "guestbook",
        namespace: "browser-demo",
        labels: {},
        node: "control-1",
        ready: true,
      },
    ],
    views: [{ name: "control-1", phase: "ready" as const }],
  };
  expect(applicationNodeIndex(cluster, { pod: "guestbook" })).toBe(0);
  cluster.views.push({ name: "worker-1", phase: "ready" });
  expect(applicationNodeIndex(cluster, { pod: "guestbook" })).toBe(0);
  cluster.pods[0]!.node = "worker-1";
  expect(applicationNodeIndex(cluster, { pod: "guestbook" })).toBe(1);
  cluster.pods[0]!.ready = false;
  expect(applicationNodeIndex(cluster, { pod: "guestbook" })).toBe(-1);
});

test("replica routes skip a closed browser even while Kubernetes still marks its pod Ready", async () => {
  const { applicationNodeIndex } = await import("./application.ts");
  const cluster = {
    pods: ["worker-1", "worker-2"].map((node, index) => ({
      name: `podinfo-${index}`,
      namespace: "podinfo-demo",
      labels: { release: "podinfo" },
      node,
      ready: true,
    })),
    views: [
      { name: "worker-1", phase: "error" as const },
      { name: "worker-2", phase: "ready" as const },
    ],
  };
  expect(
    applicationNodeIndex(cluster, {
      pod: "",
      namespace: "podinfo-demo",
      labels: { release: "podinfo" },
    }),
  ).toBe(1);
});

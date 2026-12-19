import { test, expect } from "bun:test";
import { Heartbeat, ActivityLog } from "./health.ts";
import { removeWorker } from "./lifecycle.ts";
import { guestbookManifest, routeGuestbook } from "./guestbook.ts";
import { serviceBackends } from "./experience.ts";
import { z } from "zod";

test("missed browser heartbeats recover without destroying a suspended worker", () => {
  const monitor = new Heartbeat(0);
  expect(monitor.check(30000)).toBeUndefined();
  expect(monitor.check(30001)).toBe("unresponsive");
  expect(monitor.check(35000)).toBeUndefined();
  monitor.receive(40000);
  expect(monitor.check(40000)).toBe("responsive");
  expect(monitor.check(45000)).toBeUndefined();
});
test("activity is bounded and keeps newest events", () => {
  const log = new ActivityLog();
  for (let i = 0; i < 120; i++) log.add(String(i));
  expect(log.entries.length).toBe(100);
  expect(log.entries[0]?.text).toBe("119");
});
test("a failed drain never deletes the node or stops its VM", async () => {
  const commands: string[] = [];
  let stopped = false;
  await expect(
    removeWorker({
      name: "worker-1",
      drain: true,
      run: async (s) => {
        commands.push(s);
        throw new Error("PDB blocks eviction");
      },
      stop: () => {
        stopped = true;
      },
    }),
  ).rejects.toThrow("PDB");
  expect(commands.length).toBe(1);
  expect(stopped).toBe(false);
  commands.length = 0;
  await removeWorker({
    name: "worker-2",
    drain: true,
    run: async (s) => {
      commands.push(s);
    },
    stop: () => {
      stopped = true;
    },
  });
  expect(commands[0]).toContain("drain");
  expect(commands[1]).toContain("delete node");
  expect(stopped).toBe(true);
});
const views = [
  {
    name: "control-1",
    phase: "ready" as const,
    role: "worker" as const,
    detail: "",
  },
  {
    name: "worker-1",
    phase: "ready" as const,
    role: "worker" as const,
    detail: "",
  },
  {
    name: "worker-2",
    phase: "ready" as const,
    role: "worker" as const,
    detail: "",
  },
];
const pods = [1, 2].map((i) => ({
  name: `guestbook-${i}`,
  namespace: "browser-guestbook",
  labels: { app: "distributed-guestbook" },
  node: `worker-${i}`,
  phase: "Running",
  ready: true,
  restarts: 0,
  detail: "",
  message: "",
}));
test("guestbook GET retries a lost node; POST is never replayed", async () => {
  const calls: number[] = [];
  const cluster = {
    pods,
    views,
    nodes: [
      {
        fetch: async () => {
          throw new Error("control unused");
        },
      },
      {
        fetch: async () => {
          calls.push(1);
          throw new Error("tab disappeared");
        },
      },
      {
        fetch: async () => {
          calls.push(2);
          return { status: 200, headers: {}, body: new Uint8Array() };
        },
      },
    ],
  };
  const request = { url: "/api/messages", method: "GET", headers: {} };
  const result = await routeGuestbook(cluster, request, 0, () => {});
  expect(calls).toEqual([1, 2]);
  expect(result.headers["x-browser-node"]).toBe("worker-2");
  calls.length = 0;
  await expect(
    routeGuestbook(cluster, { ...request, method: "POST" }, 0, () => {}),
  ).rejects.toThrow();
  expect(calls).toEqual([1]);
  views[1]!.phase = "ready";
  const unavailable = {
    ...cluster,
    views: views.map((v) =>
      v.name === "worker-1" ? { ...v, phase: "unresponsive" as const } : v,
    ),
  };
  calls.length = 0;
  await routeGuestbook(unavailable, request, 0, () => {});
  expect(calls).toEqual([2]);
});
test("service routes match namespaces and selectors and exclude unresponsive nodes", () => {
  const cluster = {
    pods: [...pods, { ...pods[0]!, namespace: "other" }],
    views: views.map((v) =>
      v.name === "worker-1" ? { ...v, phase: "unresponsive" as const } : v,
    ),
  };
  const backends = serviceBackends(cluster, {
    name: "guestbook",
    namespace: "browser-guestbook",
    selector: { app: "distributed-guestbook" },
    ports: [],
  });
  expect(backends.length).toBe(2);
  expect(backends.map((p) => p.ready)).toEqual([false, true]);
});
test("guestbook replicas share the existing database address and avoid host port conflicts", () => {
  const manifest = z
    .object({ items: z.array(z.unknown()) })
    .parse(
      JSON.parse(
        guestbookManifest(
          "00000000-0000-4000-8000-000000000000",
          "10.77.0.3",
          2,
        ),
      ),
    );
  const deployment = z
    .object({
      spec: z.object({
        replicas: z.number(),
        template: z.object({
          spec: z.object({
            nodeSelector: z.record(z.string(), z.string()),
            containers: z.array(
              z.object({
                env: z.array(
                  z.object({ name: z.string(), value: z.string().optional() }),
                ),
              }),
            ),
          }),
        }),
      }),
    })
    .parse(manifest.items[2]);
  expect(deployment.spec.replicas).toBe(2);
  expect(deployment.spec.template.spec.nodeSelector).toEqual({
    "browser-kube-role": "worker",
  });
  const env = deployment.spec.template.spec.containers[0]?.env;
  expect(env).toContainEqual({ name: "HTTP_PORT", value: "8082" });
  expect(env).toContainEqual({
    name: "DATABASE_URL",
    value:
      "postgres://demo:browser-kube@10.77.0.3:5432/guestbook?sslmode=disable",
  });
  expect(() => guestbookManifest("invalid", "10.77.0.3", 2)).toThrow();
});

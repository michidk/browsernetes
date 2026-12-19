import { expect, test } from "bun:test";
import { votingDatabase, votingManifest, votingBatchScript } from "./voting.ts";
import { z } from "zod";

const podSpec = z.object({
  nodeName: z.string().optional(),
  hostNetwork: z.boolean(),
  dnsPolicy: z.string(),
  hostAliases: z.array(
    z.object({ ip: z.string(), hostnames: z.array(z.string()) }),
  ),
  containers: z.array(
    z.object({ image: z.string(), imagePullPolicy: z.string() }),
  ),
});
test("voting workers spread across browser workers and resolve the actual database node without cluster DNS", () => {
  const manifest = z
    .object({ items: z.array(z.unknown()) })
    .parse(JSON.parse(votingManifest("10.77.0.3", 2)));
  const deployment = z
    .object({
      kind: z.literal("Deployment"),
      spec: z.object({
        replicas: z.number(),
        template: z.object({
          spec: podSpec.extend({
            nodeSelector: z.record(z.string(), z.string()),
            affinity: z.object({
              podAntiAffinity: z.object({
                requiredDuringSchedulingIgnoredDuringExecution: z.array(
                  z.object({ topologyKey: z.string() }),
                ),
              }),
            }),
          }),
        }),
      }),
    })
    .parse(manifest.items.at(-1));
  expect(deployment.spec.replicas).toBe(2);
  expect(deployment.spec.template.spec.nodeSelector).toEqual({
    "browser-kube-role": "worker",
  });
  expect(
    deployment.spec.template.spec.affinity.podAntiAffinity
      .requiredDuringSchedulingIgnoredDuringExecution[0]?.topologyKey,
  ).toBe("kubernetes.io/hostname");
  expect(deployment.spec.template.spec.hostAliases).toContainEqual({
    ip: "10.77.0.3",
    hostnames: ["db"],
  });
  expect(deployment.spec.template.spec.containers[0]?.imagePullPolicy).toBe(
    "Never",
  );
  const frontend = z.object({ spec: podSpec }).parse(manifest.items[2]);
  expect(frontend.spec.nodeName).toBe("control-1");
  expect(frontend.spec.hostNetwork).toBe(true);
  const results = z
    .object({
      spec: z.object({
        containers: z.array(
          z.object({
            env: z.array(z.object({ name: z.string(), value: z.string() })),
            readinessProbe: z.object({
              httpGet: z.object({ port: z.number() }),
            }),
          }),
        ),
      }),
    })
    .parse(manifest.items[3]).spec.containers[0];
  expect(results?.env).toContainEqual({ name: "PORT", value: "4000" });
  expect(results?.readinessProbe.httpGet.port).toBe(4000);
  expect(() => votingManifest("db.example", 2)).toThrow();
  expect(() => votingManifest("10.77.0.1", 6)).toThrow();
});

test("the voting example reuses the existing PostgreSQL location and requires a ready database node", () => {
  const pod = {
    name: "postgres",
    namespace: "browser-demo",
    node: "worker-1",
    ready: true,
    phase: "Running",
    detail: "",
    labels: {},
    message: "",
    restarts: 0,
  };
  const views = [
    {
      name: "control-1",
      phase: "ready" as const,
      role: "control plane" as const,
      detail: "",
    },
    {
      name: "worker-1",
      phase: "ready" as const,
      role: "worker" as const,
      detail: "",
    },
  ];
  expect(votingDatabase({ pods: [pod], views })).toEqual({
    index: 1,
    address: "10.77.0.2",
  });
  expect(
    votingDatabase({
      pods: [pod],
      views: views.map((v) => ({ ...v, phase: "error" })),
    }),
  ).toBeUndefined();
});

test("a load batch queues unique voters and balances both voting options", () => {
  const script = votingBatchScript("00000000-0000-4000-8000-000000000000");
  const encoded = /printf '%s' '([^']+)'/.exec(script)?.[1];
  expect(encoded).toBeDefined();
  const payload = atob(encoded!);
  const votes = [
    ...payload.matchAll(/\{"voter_id":"([^"]+)","vote":"([ab])"\}/g),
  ];
  expect(votes.length).toBe(100);
  expect(new Set(votes.map((v) => v[1])).size).toBe(100);
  expect(votes.filter((v) => v[2] === "a").length).toBe(50);
  expect(() => votingBatchScript("bad'input")).toThrow();
});

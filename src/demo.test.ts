import { expect, test } from "bun:test";
import { installDemo } from "./demo.ts";
import { manifests } from "./workloads.ts";

test("Headlamp is deployed before a slow PostgreSQL import can block the installer", async () => {
  const postgres = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const applied: string[] = [];
  const success = { stdout: "", stderr: "", exitCode: 0, signal: null };
  const nodes = [0, 1].map(() => ({
    async image(name: string) {
      if (name === "postgres") {
        started.resolve();
        await postgres.promise;
      }
      return success;
    },
  }));
  const installing = installDemo({
    session: "test",
    pods: [],
    nodes,
    async deploy(manifest: string) {
      applied.push(manifest);
      return "applied";
    },
    async resources() {},
  });
  await started.promise;
  try {
    expect(
      applied.some((manifest) => manifest.includes("name: headlamp")),
    ).toBe(true);
    expect(applied.some((manifest) => manifest.includes("name: grafana"))).toBe(
      true,
    );
    expect(
      applied.some((manifest) => manifest.includes("name: postgres")),
    ).toBe(false);
  } finally {
    postgres.resolve();
    await installing;
  }
});

test("an individual app manifest includes its shared access resources and only its own workloads", () => {
  const manifest = manifests("test", 2, "headlamp");
  expect(manifest).toContain("kind: ServiceAccount");
  expect(manifest).toContain("kind: ClusterRoleBinding");
  expect(manifest).toContain("name: headlamp");
  expect(manifest).not.toContain("name: postgres");
  expect(manifest).not.toContain("name: grafana");
});

test("a failed dashboard does not prevent the remaining applications from deploying", async () => {
  const applied: string[] = [];
  await expect(
    installDemo({
      session: "test",
      pods: [],
      nodes: [
        {
          async image(name) {
            return {
              stdout: "",
              stderr: name === "prometheus" ? "broken archive" : "",
              exitCode: name === "prometheus" ? 1 : 0,
              signal: null,
            };
          },
        },
      ],
      async deploy(manifest) {
        applied.push(manifest);
        return "applied";
      },
      async resources() {},
    }),
  ).rejects.toThrow("Prometheus");
  expect(applied.some((value) => value.includes("name: headlamp"))).toBe(true);
  expect(applied.some((value) => value.includes("name: grafana"))).toBe(true);
  expect(applied.some((value) => value.includes("name: postgres"))).toBe(true);
  expect(applied.some((value) => value.includes("name: prometheus"))).toBe(
    false,
  );
});

test("stopping the cluster during an image import prevents later deployments", async () => {
  let active = true;
  const applied: string[] = [];
  await installDemo(
    {
      session: "test",
      pods: [],
      nodes: [
        {
          async image() {
            active = false;
            return { stdout: "", stderr: "", exitCode: 0, signal: null };
          },
        },
      ],
      async deploy(manifest) {
        applied.push(manifest);
        return "applied";
      },
      async resources() {},
    },
    () => {},
    () => active,
  );
  expect(applied).toEqual([]);
});

test("reapplying after adding a worker preserves the original database placement", async () => {
  const applied: string[] = [],
    imported: string[] = [];
  const pod = {
    name: "postgres",
    namespace: "browser-demo",
    labels: {},
    node: "control-1",
    phase: "Running",
    ready: true,
    restarts: 0,
    detail: "",
    message: "",
  };
  await installDemo({
    session: "test",
    pods: [pod],
    nodes: [0, 1].map((index) => ({
      async image(name) {
        imported.push(index + ":" + name);
        return { stdout: "", stderr: "", exitCode: 0, signal: null };
      },
    })),
    async deploy(manifest) {
      applied.push(manifest);
      return "applied";
    },
    async resources() {},
  });
  expect(imported).toContain("0:postgres");
  expect(imported.some((value) => value.startsWith("1:"))).toBe(false);
  expect(
    applied.find((value) => value.includes("name: postgres")),
  ).not.toContain("nodeName: worker-1");
  expect(applied.find((value) => value.includes("name: prometheus"))).toContain(
    "127.0.0.1:8080",
  );
});

import { expect, test } from "bun:test";
import { readScenario, scenarios } from "./scenarios.ts";
import { installScenario } from "./scenario-install.ts";

test("example links select bounded scenarios without booting ordinary or invalid visits", () => {
  expect(readScenario("https://example.test/")).toBeUndefined();
  expect(readScenario("https://example.test/?example=guestbook")).toBe(
    "guestbook",
  );
  expect(() => readScenario("https://example.test/?example=unknown")).toThrow();
  expect(Object.values(scenarios).map((value) => value.nodes)).toEqual([
    1, 3, 5, 1,
  ]);
});
function fixture(count: number) {
  const imports: string[] = [],
    applied: string[] = [],
    commands: string[] = [];
  const cluster: Parameters<typeof installScenario>[0] = {
    session: crypto.randomUUID(),
    pods: [],
    views: Array.from({ length: count }, (_, index) => ({
      name: index ? `worker-${index}` : "control-1",
      role: index ? "worker" : "control plane",
      phase: "ready",
      detail: "",
    })),
    nodes: Array.from({ length: count }, (_, index) => ({
      async image(name) {
        imports.push(`${index}:${name}`);
        return { stdout: "", stderr: "", exitCode: 0, signal: null };
      },
    })),
    async run(_index, script) {
      commands.push(script);
      return "";
    },
    async deploy(manifest) {
      applied.push(manifest);
      return "applied";
    },
    async resources() {},
  };
  return { cluster, imports, applied, commands };
}
test("scratch installs nothing, while single-node installs only the observability stack", async () => {
  const empty = fixture(1);
  await installScenario(
    empty.cluster,
    "scratch",
    () => true,
    () => {},
    () => {},
  );
  expect(empty.imports).toEqual([]);
  expect(empty.applied).toEqual([]);
  const single = fixture(1);
  await installScenario(
    single.cluster,
    "single",
    () => true,
    () => {},
    () => {},
  );
  expect(single.imports).toContain("0:grafana");
  expect(single.imports).toContain("0:kubeStateMetrics");
  expect(single.imports).not.toContain("0:postgres");
  expect(single.applied.join("\n")).not.toContain("job_name: guestbook");
});
test("guestbook installs two distributed replicas after the database becomes ready", async () => {
  const state = fixture(3);
  await installScenario(
    state.cluster,
    "guestbook",
    () => true,
    () => {},
    () => {},
  );
  expect(state.commands[0]).toContain("--for=condition=Ready pod/postgres");
  const manifest = JSON.parse(state.applied.at(-1) ?? "{}");
  expect(
    manifest.items.find((item: { kind: string }) => item.kind === "Deployment")
      .spec.replicas,
  ).toBe(2);
  expect(state.imports).toContain("1:guestbook");
  expect(state.imports).toContain("2:guestbook");
});
test("voting installs four processing workers and registers its application routes", async () => {
  const state = fixture(5);
  let registrations = 0;
  await installScenario(
    state.cluster,
    "voting",
    () => true,
    () => {},
    () => {
      registrations++;
    },
  );
  expect(registrations).toBe(1);
  expect(state.imports).toContain("0:votingVote");
  expect(state.imports).toContain("4:votingWorker");
  const manifest = JSON.parse(state.applied.at(-1) ?? "{}");
  expect(
    manifest.items.find((item: { kind: string }) => item.kind === "Deployment")
      .spec.replicas,
  ).toBe(4);
});
test("reset during preparation prevents installing the scenario", async () => {
  const state = fixture(3);
  let active = true;
  await installScenario(
    state.cluster,
    "guestbook",
    () => active,
    () => {
      active = false;
    },
    () => {},
  );
  expect(state.applied).toEqual([]);
});

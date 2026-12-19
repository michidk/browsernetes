import type { Cluster } from "./cluster.ts";
import { installDemo } from "./demo.ts";
import { guestbookManifest } from "./guestbook.ts";
import { initializeVotingDatabase, votingManifest } from "./voting.ts";
import type { ScenarioId } from "./scenarios.ts";

export async function installScenario(
  cluster: Pick<
    Cluster,
    "session" | "views" | "pods" | "run" | "deploy" | "resources"
  > & { nodes: Parameters<typeof installDemo>[0]["nodes"] },
  scenario: ScenarioId,
  active: () => boolean,
  progress: (message: string) => void,
  registerVoting: () => void,
  prepared = false,
) {
  if (scenario === "scratch") return;
  if (!prepared)
    await installDemo(
      cluster,
      (value) => progress(value.message),
      active,
      scenario === "single"
        ? ["headlamp", "prometheus", "grafana"]
        : ["headlamp", "prometheus", "grafana", "demo"],
    );
  if (!active() || scenario === "single") return;
  progress("Waiting for PostgreSQL…");
  // Pod creation completes before PostgreSQL is ready to accept connections.
  await cluster.run(
    0,
    "k3s kubectl wait -n browser-demo --for=condition=Ready pod/postgres --timeout=300s",
  );
  if (!active()) return;
  const address = cluster.views.length > 1 ? "10.77.0.2" : "10.77.0.1";
  for (const [index, node] of cluster.nodes.entries()) {
    const names =
      scenario === "voting"
        ? index === 0
          ? (["pause", "votingRedis", "votingVote", "votingResult"] as const)
          : (["pause", "votingWorker"] as const)
        : index === 0
          ? []
          : (["pause", "guestbook"] as const);
    for (const name of names) {
      if (!active()) return;
      progress(`Preparing ${name} on ${cluster.views[index]?.name}…`);
      const result = await node.image(name);
      if (!active()) return;
      if (result.exitCode !== 0)
        throw new Error(
          result.stderr || result.stdout || "Image import failed",
        );
    }
  }
  if (!active()) return;
  if (scenario === "voting") {
    await cluster.run(0, initializeVotingDatabase());
    if (!active()) return;
    await cluster.deploy(votingManifest(address, 4));
    if (!active()) return;
    registerVoting();
  } else await cluster.deploy(guestbookManifest(cluster.session, address, 2));
  if (active()) await cluster.resources();
}

import type { Cluster } from "./cluster.ts";
import type { BrowserNode } from "./node.ts";
import type { ImageName } from "./images.ts";
import { apps, manifests, type DemoApp } from "./workloads.ts";

type DemoCluster = Pick<Cluster, "deploy" | "resources" | "pods"> & {
  session: string;
  nodes: Pick<BrowserNode, "image">[];
};
export type DemoProgress = { app: DemoApp; message: string };
const appImages: Record<DemoApp, ImageName[]> = {
  headlamp: ["pause", "headlamp"],
  prometheus: ["pause", "prometheus", "kubeStateMetrics"],
  grafana: ["pause", "grafana"],
  demo: ["pause", "postgres", "guestbook"],
};

export async function installDemo(
  cluster: DemoCluster,
  progress: (value: DemoProgress) => void = () => {},
  active: () => boolean = () => true,
  selected: readonly DemoApp[] = apps.map((app) => app.id),
  includeGuestbook = selected.includes("demo"),
) {
  const failures: string[] = [];
  const placementCount = cluster.pods.some(
    (p) =>
      p.namespace === "browser-demo" &&
      p.name === "postgres" &&
      p.node === "control-1",
  )
    ? 1
    : cluster.nodes.length;
  for (const app of apps.filter((app) => selected.includes(app.id))) {
    if (!active()) return;
    const id = app.id;
    const index = Math.min(app.node, placementCount - 1);
    const node = cluster.nodes[index];
    if (!node) throw new Error("No node available");
    try {
      for (const name of appImages[id]) {
        if (!active()) return;
        const status = (phase: "download" | "import") => {
          if (active())
            progress({
              app: id,
              message: `${phase === "download" ? "Downloading" : "Preparing"} ${name} on ${index === 0 ? "control-1" : `worker-${index}`}…`,
            });
        };
        status("import");
        const result = await node.image(name, status);
        if (!active()) return;
        if (result.exitCode !== 0)
          throw new Error(
            result.stderr || result.stdout || "Image import failed",
          );
      }
      progress({ app: id, message: `Starting ${app.name}…` });
      await cluster.deploy(
        manifests(cluster.session, placementCount, id, includeGuestbook),
      );
      if (!active()) return;
      await cluster.resources();
    } catch (error) {
      if (!active()) return;
      failures.push(`${app.name}: ${String(error)}`);
      progress({ app: id, message: `${app.name} failed; retry installation.` });
    }
  }
  if (failures.length) throw new Error(failures.join("\n"));
}

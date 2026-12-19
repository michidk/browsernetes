import type { Cluster } from "./cluster.ts";
const views = ["cluster", "experiments", "deploy", "inspect", "activity"];
export function workspaceNavigation() {
  const navigate = () => {
    const requested = location.hash.replace(/^#\/?/, "");
    if (requested === "workspace-main") return;
    const current = views.includes(requested) ? requested : "cluster";
    for (const panel of document.querySelectorAll<HTMLElement>("[data-panel]"))
      panel.hidden = panel.dataset.panel !== current;
    for (const link of document.querySelectorAll<HTMLAnchorElement>(
      "[data-view]",
    )) {
      if (link.dataset.view === current)
        link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
  };
  window.addEventListener("hashchange", () => {
    navigate();
    if (location.hash !== "#workspace-main") window.scrollTo(0, 0);
  });
  navigate();
}
export function renderWorkspace(cluster: Cluster | undefined) {
  const active = cluster?.views.filter((v) => v.phase !== "removed") ?? [];
  const workers = active.filter(
    (v) => v.role === "worker" && v.phase === "ready",
  );
  const ready = active.filter((v) => v.phase === "ready").length;
  const text = (id: string, value: string) => {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
  };
  text(
    "nav-nodes",
    active.length
      ? `${active.length} node${active.length === 1 ? "" : "s"} · ${ready} ready`
      : "One tab per node",
  );
  text(
    "cluster-summary",
    active.length
      ? `${ready} / ${active.length} nodes ready`
      : "Start with a control plane",
  );
  text(
    "pod-summary",
    cluster?.pods.length
      ? `${cluster.pods.filter((p) => p.ready).length} / ${cluster.pods.length} ready`
      : "No workloads yet",
  );
  text(
    "next-step",
    !cluster
      ? "Start a cluster to deploy workloads."
      : !ready
        ? "Starting Kubernetes. See Activity for logs."
        : !workers.length
          ? "Add worker opens another node in a new tab."
          : workers.length < 2
            ? "One worker connected. Add another to test replica failover."
            : "To test failover, deploy replicas and close a worker tab.",
  );
  const empty = document.getElementById("activity-empty");
  if (empty) empty.hidden = !!cluster?.activity.entries.length;
}

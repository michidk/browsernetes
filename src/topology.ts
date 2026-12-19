import type { NodeView, PodView } from "./cluster.ts";

function podList(pods: readonly PodView[], unavailable = false) {
  const list = document.createElement("ul");
  list.className = "node-pods";
  list.setAttribute("aria-label", "Pods");
  for (const pod of [...pods].sort((a, b) =>
    `${a.namespace}/${a.name}`.localeCompare(`${b.namespace}/${b.name}`),
  )) {
    const item = document.createElement("li");
    const name = document.createElement("span");
    name.className = "pod-name";
    name.textContent = pod.name;
    const namespace = document.createElement("span");
    namespace.className = "pod-namespace";
    namespace.textContent = pod.namespace;
    const status = document.createElement("span");
    status.className = "pod-status";
    const label = unavailable
      ? "Node unavailable"
      : pod.ready
        ? "Ready"
        : pod.detail || pod.phase;
    const state =
      unavailable ||
      pod.phase === "Failed" ||
      /Error|BackOff|Failed/.test(pod.detail)
        ? "error"
        : pod.ready || pod.phase === "Succeeded"
          ? "ready"
          : "busy";
    const dot = document.createElement("span");
    dot.className = `status-dot ${state}`;
    dot.setAttribute("aria-hidden", "true");
    status.append(dot, label);
    item.append(name, namespace, status);
    list.append(item);
  }
  if (pods.length) list.tabIndex = 0;
  return list;
}

export function renderTopology(
  host: HTMLElement,
  nodes: { view: NodeView; button: HTMLButtonElement; actions?: HTMLElement }[],
  pods: readonly PodView[],
) {
  const previousCount = host.dataset.nodeCount;
  const previousScroll = host.scrollLeft;
  const tree = document.createElement("div");
  tree.className = `topology-tree${nodes.length > 1 ? " has-workers" : ""}`;
  const workers = document.createElement("div");
  workers.className = "topology-workers";
  workers.setAttribute("aria-label", "Worker nodes");
  for (const [index, { view, button, actions }] of nodes.entries()) {
    const branch = document.createElement("div");
    branch.className = index === 0 ? "topology-control" : "topology-branch";
    const card = document.createElement("article");
    card.className = "node-card";
    card.setAttribute("aria-label", view.name);
    const placed = pods.filter((p) => p.node === view.name);
    const inventory = document.createElement("div");
    inventory.className = "node-inventory";
    const heading = document.createElement("div");
    heading.className = "node-pod-count";
    heading.textContent = placed.length
      ? `${placed.length} pod${placed.length === 1 ? "" : "s"}`
      : "No pods";
    inventory.append(heading);
    if (placed.length)
      inventory.append(
        podList(
          placed,
          ["error", "removed", "unresponsive"].includes(view.phase),
        ),
      );
    card.append(button, inventory);
    if (actions) card.append(actions);
    branch.append(card);
    if (index === 0) tree.append(branch);
    else workers.append(branch);
  }
  if (nodes.length > 1) tree.append(workers);
  const names = new Set(nodes.map((n) => n.view.name));
  const unplaced = pods.filter((p) => !names.has(p.node));
  host.replaceChildren(tree);
  if (unplaced.length) {
    const waiting = document.createElement("section");
    waiting.className = "topology-unplaced";
    const title = document.createElement("h3");
    title.textContent = "Awaiting node placement";
    waiting.append(title, podList(unplaced));
    host.append(waiting);
  }
  host.dataset.nodeCount = String(nodes.length);
  host.scrollLeft =
    previousCount !== String(nodes.length)
      ? (host.scrollWidth - host.clientWidth) / 2
      : previousScroll;
  host.tabIndex = host.scrollWidth > host.clientWidth ? 0 : -1;
}

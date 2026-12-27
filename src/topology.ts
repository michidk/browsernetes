import type { NodeView, PodView } from "./cluster.ts";

function podList(pods: readonly PodView[], unavailable = false) {
  const list = document.createElement("ul");
  list.className = "node-pods";
  list.setAttribute("aria-label", "Pods");
  for (const pod of [...pods].sort((a, b) =>
    `${a.namespace}/${a.name}`.localeCompare(`${b.namespace}/${b.name}`),
  )) {
    const item = document.createElement("li");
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
    item.dataset.state = state;
    item.title = `${pod.namespace}/${pod.name} · ${label}`;
    const dot = document.createElement("span");
    dot.className = `status-dot ${state}`;
    dot.setAttribute("aria-hidden", "true");
    const name = document.createElement("span");
    name.className = "pod-name";
    name.textContent = pod.name;
    const status = document.createElement("span");
    // Ready pods show only a green dot; the text stays for screen readers.
    status.className = state === "ready" ? "visually-hidden" : "pod-status";
    status.textContent = label;
    item.append(dot, name, status);
    list.append(item);
  }
  return list;
}

export function renderTopology(
  host: HTMLElement,
  nodes: { view: NodeView; button: HTMLButtonElement; actions?: HTMLElement }[],
  pods: readonly PodView[],
) {
  const cards = nodes.map(({ view, button, actions }) => {
    const card = document.createElement("article");
    card.className = "node-card";
    card.dataset.phase = view.phase;
    card.setAttribute("aria-label", view.name);
    const usage = document.createElement("div");
    usage.className = "node-usage";
    usage.dataset.usage = view.name;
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
    card.append(button, usage, inventory);
    if (actions) card.append(actions);
    return card;
  });
  host.replaceChildren(...cards);
  const names = new Set(nodes.map((n) => n.view.name));
  const unplaced = pods.filter((p) => !names.has(p.node));
  if (unplaced.length) {
    const waiting = document.createElement("section");
    waiting.className = "topology-unplaced";
    const title = document.createElement("h3");
    title.textContent = "Awaiting node placement";
    waiting.append(title, podList(unplaced));
    host.append(waiting);
  }
}

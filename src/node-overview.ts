import type { NodeSnapshot } from "./node-info.ts";
import { usageMeters } from "./usage.ts";

function element(tag: string, text: string): HTMLElement {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}
function set(id: string, text: string) {
  const host = document.getElementById(id);
  if (host) host.textContent = text;
}

export function nodeOverview(name: string) {
  let snapshot: NodeSnapshot | undefined;
  const freshness = document.getElementById("node-freshness");
  const refreshAge = () => {
    const disconnected = !window.opener || window.opener.closed;
    const age = snapshot?.sampledAt
      ? Math.max(0, Math.floor((Date.now() - snapshot.sampledAt) / 1000))
      : undefined;
    if (freshness) {
      freshness.textContent = disconnected
        ? "Control tab disconnected. Displaying the last known state."
        : age === undefined
          ? "Waiting for the first Kubernetes update…"
          : `Kubernetes updated ${age < 2 ? "just now" : `${age}s ago`}${age > 30 ? " · data may be stale" : ""}`;
      freshness.classList.toggle(
        "stale",
        disconnected || (age !== undefined && age > 30),
      );
    }
    if (disconnected)
      set("node-status", "Control tab disconnected · network unavailable");
  };
  const timer = window.setInterval(refreshAge, 1000);
  window.addEventListener("pagehide", () => window.clearInterval(timer), {
    once: true,
  });
  return (data: NodeSnapshot) => {
    if (data.name !== name) return;
    snapshot = data;
    const phaseLabel = {
      off: "Stopped",
      booting: "Starting Linux",
      joining: "Joining Kubernetes",
      ready: "Connected",
      error: "Needs attention",
      unresponsive: "Browser unresponsive",
      draining: "Draining node",
      removed: "Removed",
    }[data.phase];
    set("node-status", `${phaseLabel} · ${data.detail}`);
    set("node-memory", `${data.memoryMiB.toLocaleString()} MiB`);
    set("node-cpus", String(data.cpus));
    set(
      "node-ready",
      data.kubernetesReady === undefined
        ? "Not reported yet"
        : data.kubernetesReady
          ? "Ready"
          : "Not ready",
    );
    set("node-address", data.address);
    const meters = document.getElementById("node-usage");
    if (meters) usageMeters(meters, data.usage);
    set(
      "node-pod-count",
      `${data.pods.length} assigned · ${data.pods.filter((p) => p.ready).length} ready`,
    );
    set("node-os", data.info.osImage || "Waiting for Kubernetes…");
    set("node-kernel", data.info.kernelVersion || "—");
    set("node-kubelet", data.info.kubeletVersion || "—");
    set("node-runtime", data.info.containerRuntimeVersion || "—");
    const table = document.getElementById("node-pods");
    if (table) {
      table.replaceChildren();
      for (const pod of data.pods) {
        const row = document.createElement("tr");
        const identity = element("td", pod.name);
        identity.append(element("small", pod.namespace));
        const state = element(
          "td",
          pod.ready ? "Ready" : pod.detail || pod.phase,
        );
        if (pod.message) state.append(element("small", pod.message));
        const images = element("td", pod.images.join("\n") || "—");
        images.className = "image-list";
        row.append(
          identity,
          state,
          element("td", String(pod.restarts)),
          images,
        );
        table.append(row);
      }
      if (!data.pods.length) {
        const row = document.createElement("tr");
        const cell = document.createElement("td");
        cell.colSpan = 4;
        cell.className = "node-empty";
        cell.textContent = data.sampledAt
          ? "No pods assigned here. Deploy an application from the control panel, then watch the scheduler place its pods."
          : "Assigned pods will appear after this worker joins Kubernetes.";
        row.append(cell);
        table.append(row);
      }
    }
    const events = document.getElementById("node-events");
    if (events) {
      events.replaceChildren();
      for (const event of data.activity) {
        const item = element("li", event.text);
        item.prepend(element("time", new Date(event.at).toLocaleTimeString()));
        events.append(item);
      }
      if (!data.activity.length)
        events.append(element("li", "No node events yet."));
    }
    refreshAge();
  };
}

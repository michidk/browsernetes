import type { Cluster, ServiceView } from "./cluster.ts";
export function serviceBackends(
  cluster: Pick<Cluster, "pods" | "views">,
  service: ServiceView,
) {
  const entries = Object.entries(service.selector);
  if (!entries.length) return [];
  return cluster.pods
    .filter(
      (p) =>
        p.namespace === service.namespace &&
        entries.every(([k, v]) => p.labels[k] === v),
    )
    .map((p) => ({
      pod: p.name,
      node: p.node,
      ready:
        p.ready &&
        cluster.views.some((v) => v.name === p.node && v.phase === "ready"),
    }));
}
export function renderExperience(cluster: Cluster | undefined) {
  const history = document.querySelector("#activity"),
    services = document.querySelector("#services"),
    requests = document.querySelector("#request-routing");
  if (!history || !services || !requests) return;
  history.replaceChildren(
    ...(cluster?.activity.entries ?? []).slice(0, 40).map((e) => {
      const item = document.createElement("li");
      const time = document.createElement("time");
      time.dateTime = new Date(e.at).toISOString();
      time.textContent = `+${Math.round((e.at - (cluster?.activity.started ?? e.at)) / 1000)}s`;
      item.append(time, document.createTextNode(e.text));
      return item;
    }),
  );
  const cards = (cluster?.services ?? [])
    .filter((s) => Object.keys(s.selector).length)
    .map((service) => {
      const card = document.createElement("article");
      card.className = "service-route";
      const title = document.createElement("strong");
      title.textContent = `${service.namespace}/${service.name}`;
      const ports = document.createElement("small");
      ports.textContent = service.ports
        .map((p) => `${p.protocol} ${p.port} → ${p.targetPort ?? p.port}`)
        .join(", ");
      const list = document.createElement("ul");
      const backends = cluster ? serviceBackends(cluster, service) : [];
      for (const backend of backends) {
        const item = document.createElement("li");
        item.textContent = `→ ${backend.pod} · ${backend.node} · ${backend.ready ? "Ready" : "Unavailable"}`;
        list.append(item);
      }
      if (!backends.length) {
        const item = document.createElement("li");
        item.textContent = "No matching pods";
        list.append(item);
      }
      card.append(title, ports, list);
      return card;
    });
  services.replaceChildren(...cards);
  if (!cards.length)
    services.textContent = "Services appear here after deployment.";
  requests.replaceChildren(
    ...[...(cluster?.requests ?? [])].map(([key, value]) => {
      const row = document.createElement("li");
      row.textContent = `${key}: ${value.count} requests · ${value.failed} failed · last ${value.lastMs} ms`;
      return row;
    }),
  );
}

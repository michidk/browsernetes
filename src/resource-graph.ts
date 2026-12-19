import { z } from "zod";
export const GraphResource = z.object({
  kind: z.string(),
  metadata: z.object({
    uid: z.string(),
    name: z.string(),
    namespace: z.string(),
    labels: z.record(z.string(), z.string()).default({}),
    ownerReferences: z.array(z.object({ uid: z.string() })).default([]),
  }),
  spec: z
    .object({
      nodeName: z.string().optional(),
      selector: z.record(z.string(), z.unknown()).optional(),
    })
    .optional(),
});
export const GraphList = z.object({
  items: z.array(GraphResource.extend({ kind: z.string().default("") })),
});
export type GraphResource = z.infer<typeof GraphResource>;
export function resourceEdges(resources: GraphResource[]) {
  const edges: {
    from: string;
    to: string;
    relation: "owns" | "selects" | "runs on";
  }[] = [];
  const ids = new Set(resources.map((r) => r.metadata.uid));
  for (const r of resources) {
    for (const owner of r.metadata.ownerReferences)
      if (ids.has(owner.uid))
        edges.push({ from: owner.uid, to: r.metadata.uid, relation: "owns" });
    if (r.kind === "Pod" && r.spec?.nodeName)
      edges.push({
        from: r.metadata.uid,
        to: `node:${r.spec.nodeName}`,
        relation: "runs on",
      });
    const selector = r.spec?.selector;
    if (r.kind === "Service" && selector && Object.keys(selector).length)
      for (const pod of resources)
        if (
          pod.kind === "Pod" &&
          pod.metadata.namespace === r.metadata.namespace &&
          Object.entries(selector).every(
            ([k, v]) => pod.metadata.labels[k] === v,
          )
        )
          edges.push({
            from: r.metadata.uid,
            to: pod.metadata.uid,
            relation: "selects",
          });
  }
  return edges;
}
export function renderResourceGraph(
  resources: GraphResource[],
  error: string,
  pods: { name: string; namespace: string; ready: boolean }[],
) {
  const root = document.getElementById("resource-graph");
  if (!root) return;
  const filter = document.getElementById("resource-namespace");
  if (!(filter instanceof HTMLSelectElement)) return;
  const previous =
    filter.value ||
    (filter.dataset.initialized
      ? ""
      : resources.some((r) => r.metadata.namespace === "podinfo-demo")
        ? "podinfo-demo"
        : "");
  if (resources.length) filter.dataset.initialized = "true";
  const namespaces = [
    ...new Set(resources.map((r) => r.metadata.namespace)),
  ].sort();
  filter.replaceChildren(
    ...["", ...namespaces].map((ns) => {
      const o = document.createElement("option");
      o.value = ns;
      o.textContent = ns || "All namespaces";
      return o;
    }),
  );
  if (namespaces.includes(previous)) filter.value = previous;
  const visible = resources.filter(
    (r) => !filter.value || r.metadata.namespace === filter.value,
  );
  const names = new Map(
    resources.map((r) => [
      r.metadata.uid,
      `${r.kind} ${r.metadata.namespace}/${r.metadata.name}`,
    ]),
  );
  const list = document.createElement("ul");
  const relationships = resourceEdges(resources);
  for (const r of visible) {
    const item = document.createElement("li");
    const pod = pods.find(
      (p) => p.name === r.metadata.name && p.namespace === r.metadata.namespace,
    );
    item.textContent = `${names.get(r.metadata.uid)}${r.kind === "Pod" ? ` · ${pod?.ready ? "Ready" : "Not ready"}` : ""}`;
    const edges = relationships.filter((e) => e.from === r.metadata.uid);
    if (edges.length) {
      const children = document.createElement("ul");
      for (const edge of edges) {
        const child = document.createElement("li");
        child.textContent = `${edge.relation} → ${names.get(edge.to) ?? edge.to.replace(/^node:/, "Node ")}`;
        children.append(child);
      }
      item.append(children);
    }
    list.append(item);
  }
  root.replaceChildren();
  if (error) {
    const warning = document.createElement("p");
    warning.textContent = `Resource view is stale: ${error}`;
    root.append(warning);
  }
  if (visible.length) root.append(list);
  else
    root.append(
      document.createTextNode(
        "Deploy a chart or manifest to inspect its resources.",
      ),
    );
  filter.onchange = () => renderResourceGraph(resources, error, pods);
}

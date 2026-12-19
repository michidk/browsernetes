import { expect, test } from "bun:test";
import { GraphList, GraphResource, resourceEdges } from "./resource-graph.ts";
const resource = (kind: string, uid: string, namespace = "demo", extra = {}) =>
  GraphResource.parse({
    kind,
    metadata: { uid, name: uid, namespace, ...extra },
  });
test("graph follows Kubernetes owner UIDs, namespace-safe service selectors and node placement", () => {
  const deployment = resource("Deployment", "deployment");
  const rs = resource("ReplicaSet", "replicaset", "demo", {
    ownerReferences: [{ uid: "deployment" }],
  });
  const pod = GraphResource.parse({
    ...resource("Pod", "pod", "demo", {
      labels: { app: "test" },
      ownerReferences: [{ uid: "replicaset" }],
    }),
    spec: { nodeName: "worker-1" },
  });
  const other = resource("Pod", "other", "elsewhere", {
    labels: { app: "test" },
  });
  const svc = GraphResource.parse({
    ...resource("Service", "service"),
    spec: { selector: { app: "test" } },
  });
  const empty = GraphResource.parse({
    ...resource("Service", "empty"),
    spec: { selector: {} },
  });
  expect(resourceEdges([deployment, rs, pod, other, svc, empty])).toEqual([
    { from: "deployment", to: "replicaset", relation: "owns" },
    { from: "replicaset", to: "pod", relation: "owns" },
    { from: "pod", to: "node:worker-1", relation: "runs on" },
    { from: "service", to: "pod", relation: "selects" },
  ]);
});
test("typed Kubernetes lists can omit kind on their items and omit owners and labels", () => {
  expect(
    GraphList.parse({
      items: [
        {
          metadata: { uid: "x", name: "x", namespace: "demo" },
          data: { private: "discarded" },
        },
      ],
    }).items[0],
  ).toEqual({
    kind: "",
    metadata: {
      uid: "x",
      name: "x",
      namespace: "demo",
      labels: {},
      ownerReferences: [],
    },
  });
});

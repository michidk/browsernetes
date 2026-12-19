import { z } from "zod";
import type { Cluster } from "./cluster.ts";
import type { HttpResult, BrowserNode } from "./node.ts";
import { images } from "./images.ts";
import { MAX_NODES } from "./config.ts";

export function rendererManifest(replicas: number): string {
  z.number()
    .int()
    .min(0)
    .max(MAX_NODES - 1)
    .parse(replicas);
  const labels = { app: "tile-renderer" };
  return JSON.stringify({
    apiVersion: "v1",
    kind: "List",
    items: [
      {
        apiVersion: "v1",
        kind: "Namespace",
        metadata: { name: "browser-scale" },
      },
      {
        apiVersion: "apps/v1",
        kind: "Deployment",
        metadata: { name: "renderer", namespace: "browser-scale" },
        spec: {
          replicas,
          selector: { matchLabels: labels },
          strategy: { type: "Recreate" },
          template: {
            metadata: { labels },
            spec: {
              nodeSelector: { "browser-kube-role": "worker" },
              hostNetwork: true,
              dnsPolicy: "Default",
              terminationGracePeriodSeconds: 5,
              affinity: {
                podAntiAffinity: {
                  requiredDuringSchedulingIgnoredDuringExecution: [
                    {
                      labelSelector: { matchLabels: labels },
                      topologyKey: "kubernetes.io/hostname",
                    },
                  ],
                },
              },
              tolerations: [
                "node.kubernetes.io/not-ready",
                "node.kubernetes.io/unreachable",
              ].map((key) => ({
                key,
                operator: "Exists",
                effect: "NoExecute",
                tolerationSeconds: 15,
              })),
              containers: [
                {
                  name: "renderer",
                  image: images.guestbook.tag,
                  imagePullPolicy: "Never",
                  env: [
                    { name: "APP_MODE", value: "renderer" },
                    {
                      name: "NODE_NAME",
                      valueFrom: { fieldRef: { fieldPath: "spec.nodeName" } },
                    },
                    {
                      name: "POD_NAME",
                      valueFrom: { fieldRef: { fieldPath: "metadata.name" } },
                    },
                  ],
                  ports: [{ containerPort: 8081, hostPort: 8081 }],
                  resources: {
                    requests: { cpu: "100m", memory: "24Mi" },
                    limits: { memory: "128Mi" },
                  },
                  readinessProbe: {
                    httpGet: { path: "/healthz", port: 8081 },
                    timeoutSeconds: 5,
                  },
                },
              ],
            },
          },
        },
      },
    ],
  });
}

export function rendererTargets(
  cluster: Pick<Cluster, "pods" | "views">,
): number[] {
  return [
    ...new Set(
      cluster.pods
        .filter(
          (p) =>
            p.namespace === "browser-scale" &&
            p.labels.app === "tile-renderer" &&
            p.ready,
        )
        .flatMap((p) => {
          const index = cluster.views.findIndex(
            (v) => v.name === p.node && v.phase === "ready",
          );
          return index >= 0 ? [index] : [];
        }),
    ),
  ];
}

export async function routeTile(
  cluster: Pick<Cluster, "pods" | "views"> & {
    nodes: readonly Pick<BrowserNode, "fetch">[];
  },
  path: string,
  cursor: number,
): Promise<HttpResult> {
  const candidates = rendererTargets(cluster);
  let last =
    "No Ready rendering replicas. Deploy the example and wait for its pods.";
  for (let attempt = 0; attempt < candidates.length; attempt++) {
    const index = candidates[(cursor + attempt) % candidates.length];
    if (index === undefined) continue;
    const node = cluster.nodes[index];
    if (!node) continue;
    try {
      const response = await node.fetch(
        { port: 8081, url: path, method: "GET", headers: {} },
        15000,
      );
      if (response.status < 500)
        return {
          ...response,
          headers: { ...response.headers, "x-render-retries": String(attempt) },
        };
      last = `Replica returned HTTP ${response.status}`;
    } catch (error) {
      last = String(error);
    }
  }
  throw new Error(last);
}

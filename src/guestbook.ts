import { sitePath } from "./site-path.ts";
import { z } from "zod";
import type { Cluster } from "./cluster.ts";
import type { BrowserNode, HttpResult } from "./node.ts";
import { images } from "./images.ts";
import { votingDatabase } from "./voting.ts";
export const guestbookLabels = { app: "distributed-guestbook" };
export function guestbookManifest(
  session: string,
  address: string,
  replicas: number,
) {
  z.uuid().parse(session);
  z.string()
    .regex(/^10\.77\.0\.[1-6]$/)
    .parse(address);
  z.number().int().min(0).max(5).parse(replicas);
  return JSON.stringify({
    apiVersion: "v1",
    kind: "List",
    items: [
      {
        apiVersion: "v1",
        kind: "Namespace",
        metadata: { name: "browser-guestbook" },
      },
      {
        apiVersion: "v1",
        kind: "Service",
        metadata: { name: "guestbook", namespace: "browser-guestbook" },
        spec: {
          selector: guestbookLabels,
          ports: [{ port: 8082, targetPort: 8082, protocol: "TCP" }],
        },
      },
      {
        apiVersion: "apps/v1",
        kind: "Deployment",
        metadata: { name: "guestbook", namespace: "browser-guestbook" },
        spec: {
          replicas,
          strategy: { type: "Recreate" },
          selector: { matchLabels: guestbookLabels },
          template: {
            metadata: { labels: guestbookLabels },
            spec: {
              hostNetwork: true,
              dnsPolicy: "Default",
              nodeSelector: { "browser-kube-role": "worker" },
              terminationGracePeriodSeconds: 5,
              affinity: {
                podAntiAffinity: {
                  requiredDuringSchedulingIgnoredDuringExecution: [
                    {
                      labelSelector: { matchLabels: guestbookLabels },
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
                  name: "guestbook",
                  image: images.guestbook.tag,
                  imagePullPolicy: "Never",
                  env: [
                    {
                      name: "DATABASE_URL",
                      value: `postgres://demo:browser-kube@${address}:5432/guestbook?sslmode=disable`,
                    },
                    { name: "HTTP_PORT", value: "8082" },
                    {
                      name: "BASE_PATH",
                      value: sitePath(`/apps/${session}/demo`),
                    },
                    {
                      name: "NODE_NAME",
                      valueFrom: { fieldRef: { fieldPath: "spec.nodeName" } },
                    },
                    {
                      name: "POD_NAME",
                      valueFrom: { fieldRef: { fieldPath: "metadata.name" } },
                    },
                  ],
                  readinessProbe: {
                    httpGet: {
                      path: sitePath(`/apps/${session}/demo/healthz`),
                      port: 8082,
                    },
                    timeoutSeconds: 10,
                  },
                  resources: {
                    requests: { memory: "24Mi", cpu: "50m" },
                    limits: { memory: "128Mi" },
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
export function guestbookTargets(cluster: Pick<Cluster, "views" | "pods">) {
  return cluster.pods
    .filter(
      (p) =>
        p.namespace === "browser-guestbook" &&
        p.labels.app === guestbookLabels.app &&
        p.ready,
    )
    .flatMap((p) => {
      const index = cluster.views.findIndex(
        (v) => v.name === p.node && v.phase === "ready",
      );
      return index < 0 ? [] : [{ index, pod: p.name, node: p.node }];
    });
}
export async function routeGuestbook(
  cluster: Pick<Cluster, "views" | "pods"> & {
    nodes: readonly Pick<BrowserNode, "fetch">[];
  },
  request: {
    url: string;
    method: string;
    headers: Record<string, string>;
    body?: Uint8Array;
  },
  cursor: number,
  report: (node: string, status: number, ms: number) => void,
): Promise<HttpResult> {
  const targets = guestbookTargets(cluster);
  const limit = ["GET", "HEAD"].includes(request.method)
    ? targets.length
    : Math.min(1, targets.length);
  let last = "No Ready guestbook replicas. Keep the PostgreSQL node open.";
  for (let attempt = 0; attempt < limit; attempt++) {
    const target = targets[(cursor + attempt) % targets.length];
    if (!target) continue;
    const node = cluster.nodes[target.index];
    if (!node) continue;
    const start = performance.now();
    try {
      const result = await node.fetch({ ...request, port: 8082 }, 15000);
      report(target.node, result.status, performance.now() - start);
      if (result.status >= 500 && limit > 1) {
        last = `${target.node}: HTTP ${result.status}`;
        continue;
      }
      return {
        ...result,
        headers: {
          ...result.headers,
          "x-browser-node": target.node,
          "x-browser-pod": target.pod,
        },
      };
    } catch (error) {
      report(target.node, 502, performance.now() - start);
      last = String(error);
    }
  }
  throw new Error(last);
}
export function guestbookPanel(current: () => Cluster | undefined) {
  const form = document.querySelector("#guestbook-form"),
    replicas = document.querySelector("#guestbook-replicas"),
    button = document.querySelector("#guestbook-deploy"),
    status = document.querySelector("#guestbook-status");
  if (
    !(form instanceof HTMLFormElement) ||
    !(replicas instanceof HTMLInputElement) ||
    !(button instanceof HTMLButtonElement) ||
    !(status instanceof HTMLElement)
  )
    throw new Error("Missing guestbook controls");
  let busy = false,
    message = "",
    generation = 0;
  const render = () => {
    const cluster = current();
    const workers =
      cluster?.views.filter((v) => v.role === "worker" && v.phase === "ready")
        .length ?? 0;
    button.disabled =
      busy || !cluster || !votingDatabase(cluster) || workers === 0;
    button.textContent = busy ? "Deploying…" : "Deploy guestbook replicas";
    const count = cluster ? guestbookTargets(cluster).length : 0;
    status.textContent =
      message ||
      (count
        ? `${count} replicas ready. All share the existing PostgreSQL database.`
        : "Install demo apps and add worker tabs. Keep the PostgreSQL node open.");
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const cluster = current(),
      database = cluster && votingDatabase(cluster);
    if (!cluster || !database || busy) return;
    const run = ++generation;
    busy = true;
    render();
    try {
      const manifest = guestbookManifest(
        cluster.session,
        database.address,
        Number(replicas.value),
      );
      for (const [index, node] of cluster.nodes.entries()) {
        if (
          cluster.views[index]?.role !== "worker" ||
          cluster.views[index]?.phase !== "ready"
        )
          continue;
        for (const name of ["pause", "guestbook"] as const) {
          message = `Preparing ${name} on ${cluster.views[index]?.name}…`;
          render();
          const result = await node.image(name);
          if (current() !== cluster) return;
          if (result.exitCode !== 0)
            throw new Error(result.stderr || result.stdout);
        }
      }
      await cluster.deploy(manifest);
      if (current() !== cluster) return;
      cluster.record(
        `Guestbook requested ${replicas.value} replicas sharing PostgreSQL on ${cluster.views[database.index]?.name}`,
      );
      await cluster.resources();
      message = "";
    } catch (error) {
      if (current() === cluster) message = String(error);
    } finally {
      if (generation === run) {
        busy = false;
        render();
      }
    }
  };
  return {
    render,
    reset() {
      generation++;
      busy = false;
      message = "";
    },
  };
}

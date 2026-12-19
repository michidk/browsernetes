import type { PodView, NodeView } from "./cluster.ts";
import { z } from "zod";
export const Application = z.object({
  image: z
    .string()
    .trim()
    .min(1)
    .max(512)
    .refine(
      (value) => !/\s|[\x00-\x1f]/.test(value),
      "Enter a Docker image reference",
    ),
  node: z.coerce.number().int().min(0),
  port: z.coerce.number().int().min(1).max(65535).optional(),
  command: z.array(z.string()).optional(),
  env: z
    .record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/), z.string())
    .default({}),
});
export type Application = z.infer<typeof Application>;
export function applicationManifest(
  app: Application,
  name: string,
  nodeName: string,
  cached: boolean,
) {
  return JSON.stringify({
    apiVersion: "v1",
    kind: "List",
    items: [
      {
        apiVersion: "v1",
        kind: "Namespace",
        metadata: { name: "browser-apps" },
      },
      {
        apiVersion: "v1",
        kind: "Pod",
        metadata: { name, namespace: "browser-apps" },
        spec: {
          nodeName,
          hostNetwork: true,
          dnsPolicy: "Default",
          restartPolicy: "Always",
          containers: [
            {
              name: "app",
              image: app.image,
              imagePullPolicy: cached ? "Never" : "IfNotPresent",
              ...(app.command?.length ? { command: app.command } : {}),
              env: Object.entries(app.env).map(([name, value]) => ({
                name,
                value,
              })),
              ...(app.port
                ? {
                    readinessProbe: {
                      tcpSocket: { port: app.port },
                      timeoutSeconds: 5,
                    },
                  }
                : {}),
            },
          ],
        },
      },
    ],
  });
}

export function applicationNodeIndex(
  cluster: {
    pods: Pick<PodView, "name" | "namespace" | "labels" | "node" | "ready">[];
    views: Pick<NodeView, "name" | "phase">[];
  },
  app: { pod: string; namespace?: string; labels?: Record<string, string> },
): number {
  const pod = cluster.pods.find(
    (p) =>
      p.ready &&
      cluster.views.some(
        (view) => view.name === p.node && view.phase === "ready",
      ) &&
      p.namespace === (app.namespace ?? "browser-demo") &&
      (app.labels
        ? Object.entries(app.labels).every(
            ([key, value]) => p.labels[key] === value,
          )
        : p.name === app.pod),
  );
  return pod
    ? cluster.views.findIndex(
        (view) => view.name === pod.node && view.phase === "ready",
      )
    : -1;
}

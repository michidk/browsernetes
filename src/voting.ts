import { z } from "zod";
import type { Cluster } from "./cluster.ts";
import { images } from "./images.ts";
import { MAX_NODES } from "./config.ts";

export const votingNamespace = "voting-demo";
export function votingDatabase(cluster: Pick<Cluster, "pods" | "views">) {
  const pod = cluster.pods.find(
    (p) => p.namespace === "browser-demo" && p.name === "postgres" && p.ready,
  );
  const index = cluster.views.findIndex(
    (n) => n.name === pod?.node && n.phase === "ready",
  );
  return index < 0 ? undefined : { index, address: `10.77.0.${index + 1}` };
}
export function votingManifest(databaseAddress: string, replicas: number) {
  z.string()
    .regex(/^10\.77\.0\.[1-6]$/)
    .parse(databaseAddress);
  z.number()
    .int()
    .min(0)
    .max(MAX_NODES - 1)
    .parse(replicas);
  const hostAliases = [
    { ip: "10.77.0.1", hostnames: ["redis"] },
    { ip: databaseAddress, hostnames: ["db"] },
  ];
  const network = { hostNetwork: true, dnsPolicy: "Default", hostAliases };
  const pod = (name: string, image: string, options: object) => ({
    apiVersion: "v1",
    kind: "Pod",
    metadata: {
      name,
      namespace: votingNamespace,
      labels: { app: `voting-${name}` },
    },
    spec: {
      ...network,
      nodeName: "control-1",
      containers: [{ name, image, imagePullPolicy: "Never", ...options }],
    },
  });
  const labels = { app: "voting-worker" };
  return JSON.stringify({
    apiVersion: "v1",
    kind: "List",
    items: [
      {
        apiVersion: "v1",
        kind: "Namespace",
        metadata: { name: votingNamespace },
      },
      pod("redis", images.votingRedis.tag, {
        args: [
          "redis-server",
          "--save",
          "",
          "--appendonly",
          "no",
          "--protected-mode",
          "no",
        ],
        readinessProbe: {
          exec: { command: ["redis-cli", "ping"] },
          timeoutSeconds: 5,
        },
        resources: { requests: { memory: "24Mi" }, limits: { memory: "96Mi" } },
      }),
      pod("vote", images.votingVote.tag, {
        readinessProbe: { httpGet: { path: "/", port: 80 }, timeoutSeconds: 5 },
        resources: {
          requests: { memory: "64Mi" },
          limits: { memory: "192Mi" },
        },
      }),
      pod("result", images.votingResult.tag, {
        env: [{ name: "PORT", value: "4000" }],
        readinessProbe: {
          httpGet: { path: "/", port: 4000 },
          timeoutSeconds: 5,
        },
        resources: {
          requests: { memory: "64Mi" },
          limits: { memory: "192Mi" },
        },
      }),
      {
        apiVersion: "apps/v1",
        kind: "Deployment",
        metadata: { name: "worker", namespace: votingNamespace },
        spec: {
          replicas,
          selector: { matchLabels: labels },
          template: {
            metadata: { labels },
            spec: {
              ...network,
              nodeSelector: { "browser-kube-role": "worker" },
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
                  name: "worker",
                  image: images.votingWorker.tag,
                  imagePullPolicy: "Never",
                  env: [
                    { name: "DOTNET_GCHeapHardLimit", value: "8000000" },
                    { name: "DOTNET_PROCESSOR_COUNT", value: "1" },
                  ],
                  resources: {
                    requests: { memory: "64Mi", cpu: "100m" },
                    limits: { memory: "256Mi" },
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
export function initializeVotingDatabase() {
  const sql =
    "DO $$BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres LOGIN PASSWORD 'postgres'; END IF; END$$; GRANT ALL ON SCHEMA public TO postgres;";
  return `printf '%s' '${btoa(sql)}' | base64 -d | k3s kubectl exec -i -n browser-demo postgres -- psql -U demo -d postgres -v ON_ERROR_STOP=1`;
}
export function votingBatchScript(batch: string, count = 100) {
  z.uuid().parse(batch);
  z.number().int().min(1).max(100).parse(count);
  const commands = Array.from({ length: count }, (_, i) => {
    const value = JSON.stringify({
      voter_id: `${batch}-${i}`,
      vote: i % 2 ? "b" : "a",
    });
    return `*3\r\n$5\r\nRPUSH\r\n$5\r\nvotes\r\n$${value.length}\r\n${value}\r\n`;
  }).join("");
  return `printf '%s' '${btoa(commands)}' | base64 -d | k3s kubectl exec -i -n ${votingNamespace} redis -- redis-cli --pipe`;
}

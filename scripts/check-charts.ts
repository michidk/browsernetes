import { z } from "zod";
import { mkdir } from "node:fs/promises";
import { ensureHelm } from "./helm-artifact.ts";
import { deploymentCommand, headlampValues } from "../src/deployment.ts";
if (process.platform !== "linux" || !["x64", "arm64"].includes(process.arch))
  throw new Error("Chart verification requires Linux x64 or arm64");
const helm = await ensureHelm(process.arch === "arm64" ? "arm64" : "amd64");
async function run(args: string[], input?: string) {
  const process = Bun.spawn([helm, ...args], {
    stdin: input !== undefined ? new Blob([input]) : "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(process.stdout).text(),
    new Response(process.stderr).text(),
    process.exited,
  ]);
  if (code !== 0) throw new Error(`${args.join(" ")}: ${stderr}\n${stdout}`);
  return stdout;
}
await run(["lint", "charts/browser-headlamp"]);
await mkdir(".cache/charts", { recursive: true });
await run([
  "package",
  "charts/browser-headlamp",
  "--destination",
  ".cache/charts",
]);
const operation = {
  kind: "helm",
  action: "template",
  config: {
    release: "cluster-ui",
    namespace: "browser-system",
    source: { kind: "headlamp" },
    values: headlampValues("00000000-0000-0000-0000-000000000001"),
  },
} as const;
const command = deploymentCommand(
  operation,
  ".cache/charts/browser-headlamp-0.1.0.tgz",
);
const rendered = await run(command.args, command.input);
const Resource = z.object({
  kind: z.string(),
  metadata: z.object({ name: z.string(), namespace: z.string().optional() }),
  spec: z.unknown().optional(),
  roleRef: z.object({ name: z.string() }).optional(),
});
const resources = rendered
  .split(/^---\s*$/m)
  .filter((part) => part.trim())
  .map((part) => Resource.parse(Bun.YAML.parse(part)));
if (resources.length !== 4)
  throw new Error("Unexpected Headlamp chart resource count");
if (
  !resources.some(
    (r) =>
      r.kind === "ServiceAccount" &&
      r.metadata.namespace === "browser-system" &&
      r.metadata.name === "cluster-ui",
  )
)
  throw new Error("Missing demo service account");
if (
  !resources.some(
    (r) =>
      r.kind === "ClusterRoleBinding" && r.roleRef?.name === "cluster-admin",
  )
)
  throw new Error("Missing demo administrator role");
const deployment = resources.find((r) => r.kind === "Deployment");
const spec = z
  .object({
    template: z.object({
      spec: z.object({
        nodeName: z.literal("control-1"),
        hostNetwork: z.literal(true),
        dnsPolicy: z.literal("Default"),
        serviceAccountName: z.literal("cluster-ui"),
        containers: z.array(
          z.object({
            image: z.literal("ghcr.io/headlamp-k8s/headlamp:v0.39.0"),
            imagePullPolicy: z.literal("Never"),
            args: z.array(z.string()),
            ports: z.array(z.object({ hostPort: z.literal(4467) })),
          }),
        ),
      }),
    }),
  })
  .parse(deployment?.spec);
const args = spec.template.spec.containers[0]?.args ?? [];
for (const expected of [
  "-enable-helm",
  "-kubeconfig=/etc/headlamp/kubeconfig",
  "-base-url=/apps/00000000-0000-0000-0000-000000000001/manager",
])
  if (!args.includes(expected)) throw new Error(`Missing ${expected}`);
console.log(
  "PASS real Helm lint, archive packaging, stdin values and Headlamp resource configuration",
);

await run(["lint", "charts/browser-podinfo"]);
await run([
  "package",
  "charts/browser-podinfo",
  "--destination",
  ".cache/charts",
]);
for (const replicas of [1, 3]) {
  const yaml = await run([
    "template",
    "podinfo",
    ".cache/charts/browser-podinfo-0.1.0.tgz",
    "--namespace",
    "podinfo-demo",
    "--set",
    `replicaCount=${replicas}`,
  ]);
  const docs = yaml
    .split(/^---\s*$/m)
    .filter((p) => p.trim())
    .map((p) => Bun.YAML.parse(p));
  const deployment = z
    .object({
      kind: z.literal("Deployment"),
      spec: z.object({
        replicas: z.literal(replicas),
        template: z.object({
          spec: z.object({
            hostNetwork: z.literal(true),
            dnsPolicy: z.literal("Default"),
            affinity: z.object({
              podAntiAffinity: z.object({
                requiredDuringSchedulingIgnoredDuringExecution: z
                  .array(
                    z.object({
                      topologyKey: z.literal("kubernetes.io/hostname"),
                    }),
                  )
                  .length(1),
              }),
            }),
            containers: z
              .array(
                z.object({
                  image: z.literal("ghcr.io/stefanprodan/podinfo:6.17.0"),
                  imagePullPolicy: z.literal("Never"),
                  ports: z.array(z.object({ hostPort: z.literal(9898) })),
                }),
              )
              .length(1),
          }),
        }),
      }),
    })
    .safeParse(docs.find((doc) => Resource.parse(doc).kind === "Deployment"));
  if (!deployment.success)
    throw new Error(`Invalid Podinfo deployment: ${deployment.error}`);
  if (docs.length !== 2)
    throw new Error("Expected Podinfo Deployment and Service");
}
console.log("PASS Podinfo chart lint, package and one/three-replica placement");

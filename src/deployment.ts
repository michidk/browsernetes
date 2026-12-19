import { sitePath, basePath } from "./site-path.ts";
import { z } from "zod";
import { images } from "./images.ts";
export const Namespace = z
  .string()
  .min(1)
  .max(63)
  .regex(
    /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/,
    "Use a Kubernetes namespace name",
  );
export const ReleaseName = z
  .string()
  .min(1)
  .max(53)
  .regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/, "Use a Helm release name");
const text = z.string().max(2 * 1024 * 1024);
const remote = z
  .url()
  .refine(
    (value) => /^https?:\/\//.test(value),
    "Use an HTTP or HTTPS chart repository",
  );
export const ChartSource = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("repository"),
    repository: remote,
    chart: z
      .string()
      .min(1)
      .max(200)
      .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/),
    version: z.string().trim().max(100),
  }),
  z.object({
    kind: z.literal("oci"),
    chart: z
      .string()
      .max(512)
      .regex(/^oci:\/\/[a-zA-Z0-9][a-zA-Z0-9.:/_-]*$/),
    version: z.string().trim().max(100),
  }),
  z.object({
    kind: z.literal("archive"),
    bytes: z
      .instanceof(Uint8Array)
      .refine(
        (bytes) => bytes.byteLength > 0 && bytes.byteLength <= 20 * 1024 * 1024,
        "Upload a chart archive up to 20 MiB",
      ),
  }),
  z.object({ kind: z.literal("headlamp") }),
]);
export const HelmInstall = z.object({
  release: ReleaseName,
  namespace: Namespace,
  source: ChartSource,
  values: text,
});
export const DeploymentOperation = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("manifest"),
    namespace: Namespace.optional(),
    manifest: text.refine((value) => !!value.trim(), "Paste a manifest first"),
    dryRun: z.boolean(),
  }),
  z.object({
    kind: z.literal("helm"),
    action: z.enum(["template", "upgrade"]),
    config: HelmInstall,
  }),
  z.object({ kind: z.literal("helm-list") }),
]);
export type DeploymentOperation = z.infer<typeof DeploymentOperation>;
export function deploymentCommand(
  operation: DeploymentOperation,
  chartPath = "/opt/chart/chart.tgz",
): { command: string; args: string[]; input?: string } {
  switch (operation.kind) {
    case "manifest":
      return {
        command: "k3s",
        args: [
          "kubectl",
          "apply",
          ...(operation.namespace ? ["--namespace", operation.namespace] : []),
          ...(operation.dryRun ? ["--dry-run=server"] : []),
          "-f",
          "-",
        ],
        input: operation.manifest,
      };
    case "helm-list":
      return {
        command: "helm",
        args: [
          "list",
          "--all-namespaces",
          "--all",
          "--output",
          "json",
          "--kubeconfig",
          "/etc/rancher/k3s/k3s.yaml",
        ],
      };
    case "helm": {
      const { release, namespace, source, values } = operation.config;
      const chart =
        source.kind === "archive" || source.kind === "headlamp"
          ? chartPath
          : source.chart;
      return {
        command: "helm",
        args: [
          operation.action === "template" ? "template" : "upgrade",
          ...(operation.action === "upgrade" ? ["--install"] : []),
          release,
          chart,
          "--namespace",
          namespace,
          ...(source.kind === "repository"
            ? ["--repo", source.repository]
            : []),
          ...((source.kind === "repository" || source.kind === "oci") &&
          source.version
            ? ["--version", source.version]
            : []),
          ...(operation.action === "upgrade"
            ? [
                "--create-namespace",
                "--history-max",
                "5",
                "--timeout",
                "120s",
                "--kubeconfig",
                "/etc/rancher/k3s/k3s.yaml",
              ]
            : []),
          "--values",
          "-",
        ],
        input: values,
      };
    }
  }
}
export function headlampValues(session: string): string {
  if (!/^[0-9a-f-]{36}$/.test(session)) throw new Error("Invalid session");
  return JSON.stringify(
    {
      basePath: sitePath(`/apps/${session}/manager`),
      image: images.headlamp.tag,
    },
    null,
    2,
  );
}

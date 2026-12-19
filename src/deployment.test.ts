import { expect, test } from "bun:test";
import {
  DeploymentOperation,
  HelmInstall,
  deploymentCommand,
} from "./deployment.ts";
test("manifest stdin preserves literal content and does not override declared namespaces", () => {
  const manifest =
    "apiVersion: v1\nkind: ConfigMap\nmetadata:\n  namespace: browser-scale\n  name: example\ndata:\n  message: '$(touch /tmp/not-executed)'\n";
  const command = deploymentCommand(
    DeploymentOperation.parse({ kind: "manifest", manifest, dryRun: false }),
  );
  expect(command.command).toBe("k3s");
  expect(command.args).toEqual(["kubectl", "apply", "-f", "-"]);
  expect(command.input).toBe(manifest);
  const check = deploymentCommand({
    kind: "manifest",
    manifest,
    namespace: "sandbox",
    dryRun: true,
  });
  expect(check.args).toContain("--dry-run=server");
  expect(check.args).toContain("sandbox");
});
test("chart previews and installs use distinct Helm operations and literal stdin values", () => {
  const config = HelmInstall.parse({
    release: "my-app",
    namespace: "sandbox",
    source: {
      kind: "repository",
      chart: "web",
      repository: "https://example.org/charts",
      version: "1.2.3",
    },
    values: "message: '$(echo literal)'\n",
  });
  const preview = deploymentCommand({
    kind: "helm",
    action: "template",
    config,
  });
  expect(preview.args.slice(0, 3)).toEqual(["template", "my-app", "web"]);
  expect(preview.args).not.toContain("--install");
  expect(preview.args).not.toContain("--kubeconfig");
  expect(preview.input).toBe(config.values);
  const install = deploymentCommand({
    kind: "helm",
    action: "upgrade",
    config,
  });
  expect(install.args.slice(0, 4)).toEqual([
    "upgrade",
    "--install",
    "my-app",
    "web",
  ]);
  expect(install.args).toContain("--create-namespace");
  expect(install.args).toContain("1.2.3");
  expect(install.args).toContain("https://example.org/charts");
  expect(deploymentCommand({ kind: "helm-list" }).args).toContain(
    "--all-namespaces",
  );
});
test("chart inputs reject malformed release names, namespaces and sources", () => {
  const base = {
    release: "example",
    namespace: "default",
    source: { kind: "headlamp" },
    values: "",
  };
  for (const invalid of [
    { ...base, release: "--post-renderer=bad" },
    { ...base, namespace: "space here" },
    {
      ...base,
      source: {
        kind: "repository",
        repository: "file:///etc",
        chart: "chart",
        version: "",
      },
    },
    { ...base, source: { kind: "archive", bytes: new Uint8Array() } },
    {
      ...base,
      source: {
        kind: "repository",
        repository: "https://example.org",
        chart: "--bad",
        version: "",
      },
    },
  ])
    expect(HelmInstall.safeParse(invalid).success).toBe(false);
  const oci = HelmInstall.parse({
    ...base,
    source: {
      kind: "oci",
      chart: "oci://registry.example.org/charts/web",
      version: "1.0.0",
    },
  });
  expect(
    deploymentCommand({ kind: "helm", action: "template", config: oci }).args,
  ).toContain("oci://registry.example.org/charts/web");
  expect(
    DeploymentOperation.safeParse({
      kind: "manifest",
      manifest: " ",
      dryRun: false,
    }).success,
  ).toBe(false);
});

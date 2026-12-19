import { sitePath } from "./site-path.ts";
import { demoLink, type SharedDemo } from "./recipes.ts";
import { z } from "zod";
import type { Cluster } from "./cluster.ts";
import {
  DeploymentOperation,
  HelmInstall,
  headlampValues,
  type DeploymentOperation as Operation,
} from "./deployment.ts";
function element<T extends HTMLElement>(id: string, Type: new () => T): T {
  const result = document.getElementById(id);
  if (!(result instanceof Type)) throw new Error(`Missing ${id}`);
  return result;
}
export function deploymentPanel(
  current: () => Cluster | undefined,
  managerInstalled: () => void,
) {
  const manifest = element("manifest-input", HTMLTextAreaElement),
    manifestFile = element("manifest-file", HTMLInputElement),
    namespace = element("deploy-namespace", HTMLInputElement);
  const source = element("helm-source", HTMLSelectElement),
    repository = element("helm-repository", HTMLInputElement),
    chart = element("helm-chart", HTMLInputElement),
    version = element("helm-version", HTMLInputElement),
    archive = element("helm-archive", HTMLInputElement),
    release = element("helm-release", HTMLInputElement),
    values = element("helm-values", HTMLTextAreaElement);
  const output = element("deploy-output", HTMLPreElement),
    status = element("deploy-status", HTMLParagraphElement),
    managerLink = element("manager-open", HTMLAnchorElement);
  const validate = element("manifest-validate", HTMLButtonElement),
    apply = element("manifest-apply", HTMLButtonElement),
    template = element("helm-template", HTMLButtonElement),
    install = element("helm-install", HTMLButtonElement),
    list = element("helm-list", HTMLButtonElement),
    manager = element("manager-install", HTMLButtonElement);
  let busy = false,
    generation = 0;
  const render = () => {
    const cluster = current(),
      ready = cluster?.views[0]?.phase === "ready";
    for (const button of [validate, apply, template, install, list, manager])
      button.disabled = busy || !ready;
    const up = !!cluster?.pods.some(
      (p) =>
        p.namespace === "browser-system" &&
        p.labels["app.kubernetes.io/instance"] === "cluster-ui" &&
        p.labels["app.kubernetes.io/name"] === "browser-headlamp" &&
        p.ready,
    );
    managerLink.href = sitePath(
      `/apps/${cluster?.session ?? "stopped"}/manager/`,
    );
    managerLink.setAttribute("aria-disabled", String(!up));
    managerLink.tabIndex = up ? 0 : -1;
    managerLink.onclick = (event) => {
      if (!up) event.preventDefault();
    };
  };
  source.onchange = () => {
    element("helm-repo-field", HTMLLabelElement).hidden =
      source.value !== "repository";
    element("helm-chart-field", HTMLLabelElement).hidden =
      source.value === "archive";
    element("helm-archive-field", HTMLLabelElement).hidden =
      source.value !== "archive";
    element("helm-version-field", HTMLLabelElement).hidden =
      source.value === "archive";
    chart.placeholder =
      source.value === "oci"
        ? "oci://registry.example.org/charts/app"
        : "chart-name";
  };
  manifestFile.onchange = async () => {
    const file = manifestFile.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      status.textContent = "Use a manifest up to 2 MiB.";
      return;
    }
    manifest.value = await file.text();
  };
  const report = (error: unknown) => {
    status.textContent =
      error instanceof z.ZodError
        ? error.issues.map((issue) => issue.message).join("; ")
        : String(error);
    status.classList.add("error");
  };
  async function run(
    operation: Operation,
    prepare?: (cluster: Cluster) => Promise<void>,
    installedManager = false,
  ) {
    const active = current();
    if (!active || busy) return;
    const operationId = ++generation;
    busy = true;
    status.classList.remove("error");
    status.textContent = "Running on the control plane…";
    output.textContent = "";
    render();
    try {
      if (prepare) await prepare(active);
      if (current() !== active) return;
      const node = active.nodes[0];
      if (!node) throw new Error("Control plane unavailable");
      const result = await node.deploy(DeploymentOperation.parse(operation));
      if (current() !== active) return;
      output.textContent = [result.stdout, result.stderr]
        .filter(Boolean)
        .join("\n");
      if (result.exitCode !== 0)
        throw new Error(
          `Command failed with exit code ${result.exitCode}. See output below.`,
        );
      status.textContent =
        operation.kind === "manifest"
          ? operation.dryRun
            ? "Validation passed. No resources changed."
            : "Manifest applied. Check Workloads for readiness."
          : operation.kind === "helm-list"
            ? "Helm releases refreshed."
            : operation.action === "template"
              ? "Chart rendered. No resources changed."
              : "Helm release installed or upgraded. Check Workloads for readiness.";
      if (installedManager) managerInstalled();
      if (
        operation.kind !== "helm-list" &&
        !(operation.kind === "helm" && operation.action === "template") &&
        !(operation.kind === "manifest" && operation.dryRun)
      )
        await active.resources().catch(() => {});
      return true;
    } catch (error) {
      if (current() === active) report(error);
      return false;
    } finally {
      if (operationId === generation) {
        busy = false;
        render();
      }
    }
  }
  const applyManifest = (dryRun: boolean) => {
    try {
      void run(
        DeploymentOperation.parse({
          kind: "manifest",
          namespace: namespace.value.trim() || undefined,
          manifest: manifest.value,
          dryRun,
        }),
      );
    } catch (error) {
      report(error);
    }
  };
  validate.onclick = () => applyManifest(true);
  apply.onclick = () => applyManifest(false);
  async function runHelm(action: "template" | "upgrade") {
    if (busy) return;
    try {
      const file = archive.files?.[0];
      if (source.value === "archive" && (!file || file.size > 20 * 1024 * 1024))
        throw new Error("Upload a chart archive up to 20 MiB");
      const chartSource =
        source.value === "archive" && file
          ? { kind: "archive", bytes: new Uint8Array(await file.arrayBuffer()) }
          : source.value === "oci"
            ? {
                kind: "oci",
                chart: chart.value.trim(),
                version: version.value.trim(),
              }
            : {
                kind: "repository",
                chart: chart.value.trim(),
                repository: repository.value.trim(),
                version: version.value.trim(),
              };
      const config = HelmInstall.parse({
        release: release.value.trim(),
        namespace: namespace.value.trim() || "default",
        source: chartSource,
        values: values.value,
      });
      await run({ kind: "helm", action, config });
    } catch (error) {
      report(error);
    }
  }
  template.onclick = () => void runHelm("template");
  install.onclick = () => void runHelm("upgrade");
  list.onclick = () => void run({ kind: "helm-list" });
  const installManager = () => {
    const active = current();
    if (!active || busy) return;
    return run(
      {
        kind: "helm",
        action: "upgrade",
        config: {
          release: "cluster-ui",
          namespace: "browser-system",
          source: { kind: "headlamp" },
          values: headlampValues(active.session),
        },
      },
      async (cluster) => {
        const control = cluster.nodes[0];
        if (!control) throw new Error("Control plane unavailable");
        for (const name of ["pause", "headlamp"] as const) {
          const result = await control.image(name);
          if (result.exitCode !== 0)
            throw new Error(result.stderr || result.stdout);
        }
      },
      true,
    );
  };
  manager.onclick = () => {
    void installManager();
  };
  const share = element("helm-share", HTMLButtonElement);
  const shared = element("helm-shared-link", HTMLInputElement);
  share.onclick = () => {
    try {
      if (source.value === "archive")
        throw new Error(
          "Share a repository or OCI chart. Uploaded archives cannot be included in a link.",
        );
      if (!version.value.trim())
        throw new Error("Pin a chart version before sharing.");
      shared.value = demoLink(location.href, {
        kind: "chart",
        release: release.value.trim(),
        namespace: namespace.value.trim() || "default",
        source:
          source.value === "oci"
            ? {
                kind: "oci",
                chart: chart.value.trim(),
                version: version.value.trim(),
              }
            : {
                kind: "repository",
                repository: repository.value.trim(),
                chart: chart.value.trim(),
                version: version.value.trim(),
              },
        values: values.value,
      });
      shared.hidden = false;
      shared.select();
      status.textContent =
        "Copy this link. Values are visible in the URL; exclude secrets. Recipients get a fresh cluster with this chart.";
    } catch (error) {
      report(error);
    }
  };
  render();
  return {
    installManager,
    async installSharedChart(demo: Extract<SharedDemo, { kind: "chart" }>) {
      const success = await run({
        kind: "helm",
        action: "upgrade",
        config: demo,
      });
      if (!success)
        throw new Error("Chart installation failed. See deployment output.");
    },
    loadChart(demo: Extract<SharedDemo, { kind: "chart" }>) {
      source.value = demo.source.kind;
      repository.value =
        demo.source.kind === "repository" ? demo.source.repository : "";
      chart.value = demo.source.chart;
      version.value = demo.source.version;
      release.value = demo.release;
      namespace.value = demo.namespace;
      values.value = demo.values;
      source.dispatchEvent(new Event("change"));
    },
    render,
    reset() {
      generation++;
      busy = false;
      status.textContent = "";
      status.classList.remove("error");
      output.textContent = "";
      render();
    },
  };
}

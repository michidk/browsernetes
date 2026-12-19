import { sitePath } from "./site-path.ts";
import { forEachConcurrent } from "./concurrency.ts";
import type { Cluster } from "./cluster.ts";
import type { DeploymentOperation } from "./deployment.ts";
import {
  demoLink,
  readDemo,
  presetRecipe,
  recipeRequirements,
  SharedDemo,
  type SharedDemo as Demo,
} from "./recipes.ts";

export function recipePanel(
  current: () => Cluster | undefined,
  manager: () => Promise<boolean | undefined>,
  podinfo: () => void,
  loadChart: (demo: Extract<Demo, { kind: "chart" }>) => void,
  manualDeployment: () => void,
) {
  const root = document.getElementById("recipes");
  if (!root) throw new Error("Missing recipes panel");
  const launch = document.createElement("a");
  launch.href = "#/cluster";
  launch.textContent = "Start cluster or add worker tabs";
  const select = document.createElement("select");
  select.setAttribute("aria-label", "Demo recipe");
  for (const [value, title] of [
    ["podinfo", "Podinfo · single node"],
    ["podinfo-failover", "Podinfo failover · 3 nodes"],
    ["headlamp", "Headlamp · manage this cluster"],
  ]) {
    const option = document.createElement("option");
    option.value = value ?? "";
    option.textContent = title ?? "";
    select.append(option);
  }
  const replicas = document.createElement("input");
  replicas.type = "number";
  replicas.min = "1";
  replicas.max = "6";
  replicas.value = "1";
  const label = document.createElement("label");
  label.textContent = "Podinfo replicas · one per node";
  label.append(replicas);
  const install = document.createElement("button");
  install.className = "primary";
  install.textContent = "Deploy recipe";
  const share = document.createElement("button");
  share.className = "secondary";
  share.textContent = "Create demo link";
  const link = document.createElement("input");
  link.readOnly = true;
  link.setAttribute("aria-label", "Shareable demo URL");
  link.hidden = true;
  const requirements = document.createElement("p");
  requirements.className = "hint";
  requirements.setAttribute("role", "status");
  const status = document.createElement("p");
  status.className = "hint";
  status.setAttribute("role", "status");
  const open = document.createElement("a");
  open.textContent = "Open Podinfo response";
  open.target = "_blank";
  open.rel = "noopener";
  open.hidden = true;
  const selected = (): Demo =>
    select.value === "headlamp"
      ? { kind: "headlamp" }
      : { kind: "podinfo", replicas: Number(replicas.value) };
  let busy = false,
    generation = 0;
  const render = () => {
    const active = current();
    const parsed = SharedDemo.safeParse(selected());
    const availability = parsed.success
      ? recipeRequirements(parsed.data, active?.views)
      : {
          allowed: false,
          label: "Check replica count",
          hint: "Choose between 1 and 6 replicas.",
        };
    install.disabled = busy || !availability.allowed;
    install.textContent = busy ? "Deploying…" : availability.label;
    requirements.textContent = availability.hint;
    launch.hidden = !active;
    launch.textContent = "View cluster";
    label.hidden = select.value === "headlamp";
    const cluster = current();
    open.hidden = !cluster?.pods.some(
      (p) =>
        p.namespace === "podinfo-demo" &&
        p.labels["app.kubernetes.io/instance"] === "podinfo" &&
        p.ready &&
        cluster.views.some((v) => v.name === p.node && v.phase === "ready"),
    );
    open.href = sitePath(`/apps/${cluster?.session ?? "stopped"}/podinfo/`);
  };
  select.onchange = () => {
    const preset = presetRecipe(select.value);
    replicas.value = String(preset.kind === "podinfo" ? preset.replicas : 1);
    status.textContent = "";
    render();
  };
  replicas.oninput = () => {
    status.textContent = "";
    render();
  };
  share.onclick = () => {
    try {
      link.value = demoLink(location.href, selected());
      link.hidden = false;
      link.select();
      status.textContent =
        "Copy this link. It shares the setup, not a live cluster. Opening it starts a fresh cluster and deploys the example.";
    } catch (error) {
      status.textContent = String(error);
    }
  };
  async function deployRecipe(demo: Exclude<Demo, { kind: "chart" }>) {
    const cluster = current();
    if (!cluster) throw new Error("Demo cluster stopped");
    if (busy) throw new Error("A recipe is already being deployed");
    const task = ++generation;
    busy = true;
    render();
    try {
      if (demo.kind === "headlamp") {
        const result = await manager();
        if (!result)
          throw new Error(
            "Headlamp installation failed. See deployment output.",
          );
        return;
      }
      if (demo.kind !== "podinfo") return;
      const ready = cluster.views.filter((v) => v.phase === "ready");
      if (ready.length < demo.replicas)
        throw new Error(
          `Add worker tabs first. ${demo.replicas} ready nodes are needed for ${demo.replicas} replicas.`,
        );
      await forEachConcurrent(ready, 2, async (view) => {
        if (current() !== cluster || task !== generation) return;
        const node = cluster.nodes[cluster.views.indexOf(view)];
        if (!node) throw new Error("Node unavailable");
        for (const name of ["pause", "podinfo"] as const) {
          status.textContent = `Preparing ${name} on ${view.name}…`;
          const result = await node.image(name);
          if (current() !== cluster || task !== generation) return;
          if (result.exitCode !== 0)
            throw new Error(result.stderr || result.stdout);
        }
      });
      if (current() !== cluster || task !== generation) return;
      status.textContent = "Installing browser-podinfo 0.1.0 with Helm…";
      const response = await fetch(
        sitePath("/charts/browser-podinfo-0.1.0.tgz"),
      );
      if (!response.ok)
        throw new Error(`Chart download: HTTP ${response.status}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (current() !== cluster || task !== generation) return;
      const operation: DeploymentOperation = {
        kind: "helm",
        action: "upgrade",
        config: {
          release: "podinfo",
          namespace: "podinfo-demo",
          source: { kind: "archive", bytes },
          values: `replicaCount: ${demo.replicas}\n`,
        },
      };
      const result = await cluster.nodes[0]?.deploy(operation);
      if (current() !== cluster || task !== generation) return;
      if (!result || result.exitCode !== 0)
        throw new Error(
          result?.stderr || result?.stdout || "Control plane unavailable",
        );
      podinfo();
      await cluster.resources();
      if (current() !== cluster || task !== generation) return;
      status.textContent =
        "Helm release installed. Inspect its Deployment, ReplicaSet, Service and pods. Close a worker tab to observe failure; add a replacement tab for capacity.";
    } catch (error) {
      if (current() === cluster && task === generation)
        status.textContent = String(error);
      throw error;
    } finally {
      if (task === generation) {
        busy = false;
        render();
      }
    }
  }
  install.onclick = () => {
    try {
      const demo = readDemo(demoLink(location.href, selected()));
      if (!current() && demo) {
        location.assign(demoLink(location.href, demo));
        return;
      }
      if (demo && demo.kind !== "chart") {
        if (!recipeRequirements(demo, current()?.views).allowed) return;
        manualDeployment();
        void deployRecipe(demo).catch(() => {});
      }
    } catch (error) {
      status.textContent = String(error);
    }
  };
  root.append(
    launch,
    select,
    label,
    install,
    share,
    requirements,
    link,
    open,
    status,
  );
  try {
    const demo = readDemo(location.href);
    if (demo?.kind === "chart") {
      loadChart(demo);
      status.textContent =
        "Shared chart loaded. Starting a fresh cluster and installing it automatically…";
    } else if (demo) {
      // The running link configures automatic setup; the template picker keeps its own defaults.
      status.textContent =
        "Shared demo loaded. Starting its cluster automatically…";
    }
  } catch (error) {
    status.textContent = `Invalid demo link: ${String(error)}`;
  }
  render();
  return {
    deploy: deployRecipe,
    render,
    reset() {
      generation++;
      busy = false;
      status.textContent = "";
      render();
    },
  };
}

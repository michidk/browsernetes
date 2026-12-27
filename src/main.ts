import { sitePath, basePath } from "./site-path.ts";
import { prefetchAssets, scenarioAssets } from "./prefetch.ts";
import { ScenarioId, scenarios, readScenario } from "./scenarios.ts";
import { installScenario } from "./scenario-install.ts";
import { coalesceRenders } from "./render-scheduler.ts";
import { DemoLaunch } from "./demo-launch.ts";
import { launchPresentation } from "./demo-launch-view.ts";
import { readDemo, type SharedDemo } from "./recipes.ts";
import { recipePanel } from "./recipe-panel.ts";
import { renderResourceGraph } from "./resource-graph.ts";
import { localBridgePanel } from "./local-bridge-panel.ts";
import { workspaceNavigation, renderWorkspace } from "./workspace.ts";
import {
  guestbookPanel,
  guestbookTargets,
  routeGuestbook,
} from "./guestbook.ts";
import { keepAwake } from "./wake-lock.ts";
import { renderExperience } from "./experience.ts";
import { createTerminal } from "./terminal.ts";
import { z } from "zod";
import {
  Application,
  applicationManifest,
  applicationNodeIndex,
} from "./application.ts";
import { installDemo, type DemoProgress } from "./demo.ts";
import { Cluster, type NodeView } from "./cluster.ts";
import { renderTopology } from "./topology.ts";
import { usageMeters } from "./usage.ts";
import { cleanAbandonedDisks, holdSession } from "./storage.ts";
import { apps } from "./workloads.ts";
import { routeTile } from "./scaling.ts";
import { votingPanel } from "./voting-panel.ts";
import { scalingPanel } from "./scaling-panel.ts";
import { deploymentPanel } from "./deployment-panel.ts";
function element<T extends HTMLElement>(id: string, Type: new () => T): T {
  const el = document.getElementById(id);
  if (!(el instanceof Type)) throw new Error(`Missing element ${id}`);
  return el;
}
const start = element("start", HTMLButtonElement),
  stop = element("stop", HTMLButtonElement),
  deploy = element("deploy", HTMLButtonElement),
  refresh = element("refresh", HTMLButtonElement);
const addWorker = element("add-worker", HTMLButtonElement);
const applicationForm = element("application-form", HTMLFormElement);
const applicationNode = element("application-node", HTMLSelectElement);
const applicationSubmit = element("application-submit", HTMLButtonElement);
const applicationStatus = element("application-status", HTMLParagraphElement);
type WebApp = Omit<(typeof apps)[number], "id"> & {
  id: string;
  namespace?: string;
  stripPrefix?: boolean;
  labels?: Record<string, string>;
};
let customApps: WebApp[] = [],
  deployingApplication = false;
const allApps = (): WebApp[] => [...apps, ...customApps];
const memory = element("memory", HTMLSelectElement),
  cpus = element("cpus", HTMLSelectElement),
  relay = element("relay", HTMLInputElement);
const topology = element("topology", HTMLDivElement),
  tabs = element("terminal-tabs", HTMLDivElement),
  logOutput = element("log-output", HTMLPreElement),
  appStatus = element("app-status", HTMLParagraphElement);
workspaceNavigation();
window.addEventListener("hashchange", () => {
  if (!cluster) return;
  cluster.graphVisible = /^#\/?inspect$/.test(location.hash);
  if (cluster.graphVisible)
    void cluster.resources().catch((e) => log("cluster", String(e)));
});

const term = createTerminal(element("terminal", HTMLDivElement));
term.writeln(
  "\x1b[38;5;110mBrowsernetes\x1b[0m\r\nStart your cluster to connect to a Linux shell.",
);
let releaseSession: (() => Promise<void>) | undefined;
let cluster: Cluster | undefined,
  selected = 0,
  running = false,
  deploying = false,
  installed = false,
  startedAt: number | null = null,
  logs: string[] = [],
  nodeBuffers = new Map<number, string>(),
  terminalReady = new Set<number>();
let demoProgress: (DemoProgress & { since: number }) | undefined;
let demoError = false;
const demoStates = new Map<string, string>();
const decoders = new Map<number, TextDecoder>();
const localBridge = localBridgePanel(() => cluster);
const scaling = scalingPanel(() => cluster);
const guestbook = guestbookPanel(() => cluster);
keepAwake();
function registerVoting() {
  for (const [id, pod, name, port] of [
    ["custom-voting-vote", "vote", "Vote", 80],
    ["custom-voting-result", "result", "Voting results", 4000],
  ] as const) {
    if (!customApps.some((app) => app.id === id))
      customApps.push({
        id,
        pod,
        name,
        port,
        node: 0,
        namespace: "voting-demo",
        stripPrefix: true,
        description: "Docker Example Voting App",
        symbol: pod === "vote" ? "V" : "R",
      });
  }
  render();
}
const voting = votingPanel(() => cluster, registerVoting);
const deployment = deploymentPanel(
  () => cluster,
  () => {
    if (!customApps.some((app) => app.id === "manager"))
      customApps.push({
        id: "manager",
        name: "Cluster manager",
        description: "Headlamp · Helm release",
        symbol: "H",
        port: 4467,
        node: 0,
        pod: "",
        namespace: "browser-system",
        labels: {
          "app.kubernetes.io/name": "browser-headlamp",
          "app.kubernetes.io/instance": "cluster-ui",
        },
      });
    render();
  },
);
const recipes = recipePanel(
  () => cluster,
  async () => deployment.installManager(),
  () => {
    if (!customApps.some((app) => app.id === "podinfo"))
      customApps.push({
        id: "podinfo",
        name: "Podinfo",
        description: "Helm demo · JSON response",
        symbol: "P",
        port: 9898,
        node: 0,
        pod: "",
        namespace: "podinfo-demo",
        stripPrefix: true,
        labels: { "app.kubernetes.io/instance": "podinfo" },
      });
    render();
  },
  deployment.loadChart,
  () => {
    linkedLaunch?.cancel();
    linkedLaunch = undefined;
    linkedRecipe = undefined;
    scenario = undefined;
    render();
  },
);
let linkedLaunch: DemoLaunch | undefined;
let linkedRecipe: SharedDemo | undefined;
let scenario: ScenarioId | undefined;
let setupMessage = "";
function showWorkspace() {
  element("welcome", HTMLElement).hidden = true;
  const shell = document.querySelector(".app-shell");
  if (shell instanceof HTMLElement) shell.hidden = false;
  element("skip-workspace", HTMLAnchorElement).href = "#workspace-main";
  location.hash = "/cluster";
}

function failLinkedLaunch(error: unknown) {
  linkedLaunch?.fail(error);
}
const launchStatus = element("demo-launch-status", HTMLParagraphElement);
const launchPanel = element("demo-launch", HTMLElement);
element("demo-launch-reset", HTMLButtonElement).onclick = () => stop.click();
const launchWorker = element("demo-launch-worker", HTMLButtonElement);
launchWorker.onclick = () => {
  if (!cluster || !linkedLaunch) return;
  cluster.reserveWorkerTabs(linkedLaunch.nodes - 1, 1);
  linkedLaunch.resume();
  render();
};
let rendererCursor = 0;
let logSize = 0;
let logRender: ReturnType<typeof setTimeout> | undefined;
function log(node: string, text: string) {
  const line = `[${new Date().toLocaleTimeString()}] ${node}: ${text.slice(-4000).replace(/\n$/, "")}`;
  logs.push(line);
  logSize += line.length;
  while (logs.length > 1500 || logSize > 200000)
    logSize -= logs.shift()?.length ?? 0;
  if (!logRender)
    logRender = setTimeout(() => {
      logRender = undefined;
      logOutput.textContent = logs.join("\n");
      element("log-count", HTMLSpanElement).textContent =
        `${logs.length} entries`;
    }, 250);
}
for (const input of [memory, cpus]) input.addEventListener("change", render);
function nodeButton(
  name: string,
  role: string,
  phase: string,
  detail: string,
  index: number,
) {
  const button = document.createElement("button");
  button.className = `node${index === selected ? " selected" : ""}`;
  // The card is drawn as a browser window: a tab is a node.
  button.innerHTML =
    '<span class="window-dots" aria-hidden="true"><i></i><i></i><i></i></span>';
  const title = document.createElement("strong");
  title.textContent = name;
  const r = document.createElement("span");
  r.className = "role";
  r.textContent = role;
  const state = document.createElement("span");
  state.className = "state";
  const dot = document.createElement("span");
  dot.className = `status-dot ${phase === "ready" ? "ready" : phase === "error" ? "error" : phase === "off" ? "" : "busy"}`;
  const status = document.createElement("span");
  status.textContent =
    {
      off: "Stopped",
      booting: "Booting Linux",
      joining: "Starting Kubernetes",
      ready: "Ready",
      error: detail.includes("closed") ? "Closed" : "Needs attention",
      unresponsive: "Unresponsive",
      draining: "Removing node",
      removed: "Removed",
    }[phase] ?? phase;
  state.append(dot, status);
  const d = document.createElement("small");
  d.className = "detail";
  d.textContent = detail;
  button.append(title, r, state, d);
  button.onclick = () => selectNode(index);
  return button;
}
function nodeActions(index: number, view: NodeView) {
  const host = document.createElement("div");
  host.className = "node-actions";
  if (index === 0 || view.phase === "off" || view.phase === "removed")
    return host;
  const remove = document.createElement("button");
  remove.className = "quiet";
  remove.textContent =
    view.phase === "ready" ? "Drain & remove" : "Remove node";
  remove.disabled = !["ready", "error", "unresponsive"].includes(view.phase);
  remove.title =
    "Drain evicts workloads and deletes ephemeral pod data. The database node is protected.";
  remove.onclick = async () => {
    const active = cluster;
    if (!active) return;
    try {
      await active.remove(index);
      if (cluster !== active) return;
      terminalReady.delete(index);
      nodeBuffers.delete(index);
      decoders.delete(index);
    } catch (error) {
      if (cluster === active)
        element("support", HTMLDivElement).textContent = String(error);
    }
    render();
  };
  const kube = document.createElement("small");
  kube.textContent = `Kubernetes: ${view.kubernetesReady === undefined ? "pending" : view.kubernetesReady ? "Ready" : "Not Ready"}`;
  host.append(kube, remove);
  return host;
}
function renderUsage() {
  for (const host of topology.querySelectorAll<HTMLElement>("[data-usage]"))
    usageMeters(host, cluster?.usage.get(host.dataset.usage ?? ""));
  const all = [...(cluster?.usage.values() ?? [])];
  const cpu = all.flatMap((u) => (u.cpu === undefined ? [] : [u.cpu]));
  const used = all.reduce((sum, u) => sum + u.memoryUsedMiB, 0);
  const total = all.reduce((sum, u) => sum + u.memoryTotalMiB, 0);
  usageMeters(
    element("cluster-usage", HTMLDivElement),
    total
      ? {
          ...(cpu.length
            ? { cpu: Math.round(cpu.reduce((a, b) => a + b, 0) / cpu.length) }
            : {}),
          memoryUsedMiB: used,
          memoryTotalMiB: total,
        }
      : undefined,
  );
}
let renderedNodes = "";
const requestRender = coalesceRenders(render, (callback) =>
  setTimeout(callback, 16),
);
function render() {
  if (cluster?.hasReservedWorkerTabs) linkedLaunch?.resume();
  linkedLaunch?.advance(cluster?.views ?? []);
  launchPanel.hidden = !linkedLaunch;
  if (linkedLaunch && scenario) {
    const info = scenarios[scenario];
    const expected =
      scenario === "single"
        ? ["headlamp", "prometheus", "grafana", "state-metrics"]
        : [];
    const nodesReady =
      cluster?.views.filter((v) => v.phase === "ready").length === info.nodes;
    const pods = cluster?.pods ?? [];
    const appReady =
      scenario === "scratch"
        ? !!nodesReady
        : scenario === "single"
          ? expected.every((name) =>
              pods.some(
                (p) =>
                  p.namespace === "browser-demo" && p.name === name && p.ready,
              ),
            )
          : scenario === "guestbook"
            ? !!cluster && guestbookTargets(cluster).length >= 2
            : ["redis", "vote", "result"].every((name) =>
                pods.some(
                  (p) =>
                    p.namespace === "voting-demo" && p.name === name && p.ready,
                ),
              ) &&
              pods.filter(
                (p) =>
                  p.namespace === "voting-demo" &&
                  p.labels.app === "voting-worker" &&
                  p.ready,
              ).length >= 4;
    const dashboardsReady =
      scenario === "scratch" ||
      ["headlamp", "prometheus", "grafana", "state-metrics"].every((name) =>
        pods.some(
          (p) => p.namespace === "browser-demo" && p.name === name && p.ready,
        ),
      );
    const presentation = launchPresentation(
      linkedLaunch,
      cluster?.views ?? [],
      appReady && dashboardsReady,
      cluster?.workerTabCount,
    );
    element("cluster-heading", HTMLHeadingElement).textContent = info.title;
    element("demo-launch-title", HTMLHeadingElement).textContent =
      linkedLaunch.state === "complete" && appReady && dashboardsReady
        ? "Cluster ready"
        : linkedLaunch.state === "failed" || linkedLaunch.state === "blocked"
          ? presentation.title
          : "Starting cluster";
    launchStatus.textContent =
      linkedLaunch.state === "deploying"
        ? setupMessage
        : linkedLaunch.state === "complete" && appReady && dashboardsReady
          ? scenario === "scratch"
            ? "One node ready. Deploy your first workload."
            : "Applications and dashboards are ready below."
          : presentation.status;
    element("demo-launch-guidance", HTMLParagraphElement).textContent =
      linkedLaunch.state === "complete" && appReady && dashboardsReady
        ? "Add nodes or deploy more workloads using the controls below."
        : presentation.guidance;
    const steps = element("demo-launch-steps", HTMLOListElement);
    steps.replaceChildren(
      ...presentation.steps.map((step, index) => {
        const row = document.createElement("li");
        row.dataset.state = step.state;
        const label = document.createElement("strong");
        label.textContent =
          index === presentation.steps.length - 1
            ? scenario === "scratch"
              ? "Empty cluster"
              : "Install apps & dashboards"
            : step.label;
        const detail = document.createElement("span");
        detail.textContent = step.text;
        row.append(label, detail);
        return row;
      }),
    );
    launchWorker.hidden = !presentation.needsWorkerTabs;
    launchWorker.textContent = presentation.workerButtonText;
    const open = element("demo-launch-open", HTMLAnchorElement);
    open.hidden = true;
  } else if (linkedLaunch && linkedRecipe) {
    const app =
      linkedRecipe.kind === "podinfo"
        ? allApps().find((a) => a.id === "podinfo")
        : linkedRecipe.kind === "headlamp"
          ? allApps().find((a) => a.id === "manager")
          : undefined;
    const available =
      !!cluster &&
      (app
        ? applicationNodeIndex(cluster, app) >= 0
        : linkedLaunch.state === "complete");
    const presentation = launchPresentation(
      linkedLaunch,
      cluster?.views ?? [],
      linkedRecipe.kind === "podinfo"
        ? (cluster?.pods.filter(
            (p) =>
              p.namespace === "podinfo-demo" &&
              p.labels["app.kubernetes.io/instance"] === "podinfo" &&
              p.ready &&
              cluster?.views.some(
                (v) => v.name === p.node && v.phase === "ready",
              ),
          ).length ?? 0) >= linkedRecipe.replicas
        : available,
      cluster?.workerTabCount,
    );
    if (linkedRecipe.kind === "chart" && linkedLaunch.state === "complete") {
      presentation.title = "Your chart is installed";
      presentation.status =
        "Helm created the resources. Inspect them to check pod readiness.";
      presentation.guidance =
        "Open Inspect to explore the chart's resources and node placement.";
      const appStep = presentation.steps.at(-1);
      if (appStep) appStep.text = "Installed";
    }
    element("deploy-heading", HTMLHeadingElement).textContent =
      linkedRecipe.kind === "podinfo"
        ? "Your Podinfo demo"
        : linkedRecipe.kind === "headlamp"
          ? "Your Headlamp demo"
          : "Your Helm chart demo";
    element("demo-launch-title", HTMLHeadingElement).textContent =
      presentation.title;
    launchStatus.textContent = presentation.status;
    element("demo-launch-guidance", HTMLParagraphElement).textContent =
      presentation.guidance;
    launchWorker.hidden = !presentation.needsWorkerTabs;
    launchWorker.textContent = presentation.workerButtonText;
    const list = element("demo-launch-steps", HTMLOListElement);
    list.replaceChildren(
      ...presentation.steps.map((step) => {
        const row = document.createElement("li");
        row.dataset.state = step.state;
        const name = document.createElement("strong");
        name.textContent = step.label;
        const state = document.createElement("span");
        state.textContent = step.text;
        if (step.state === "active") row.setAttribute("aria-current", "step");
        row.append(name, state);
        return row;
      }),
    );
    const open = element("demo-launch-open", HTMLAnchorElement);
    open.hidden = !available || linkedLaunch.state !== "complete";
    open.textContent =
      linkedRecipe.kind === "chart"
        ? "Inspect chart resources"
        : linkedRecipe.kind === "podinfo"
          ? "Open Podinfo"
          : "Open Headlamp";
    open.href = app
      ? sitePath(`/apps/${cluster?.session}/${app.id}/`)
      : "#/inspect";
    if (app) {
      open.target = "_blank";
      open.rel = "noopener";
    } else open.removeAttribute("target");
  } else {
    launchWorker.hidden = true;
    element("deploy-heading", HTMLHeadingElement).textContent = "Deploy";
    element("deploy-intro", HTMLParagraphElement).textContent =
      "Use a container image, a Kubernetes manifest or a Helm chart.";
  }

  renderWorkspace(cluster);
  recipes.render();
  renderResourceGraph(
    cluster?.graphResources ?? [],
    cluster?.graphError ?? "",
    cluster?.pods ?? [],
  );
  localBridge.render();
  guestbook.render();
  renderExperience(cluster);
  voting.render();
  scaling.render();
  deployment.render();
  element("budget", HTMLParagraphElement).textContent =
    `${((cluster?.views.filter((v) => v.phase !== "removed").length || 1) * Number(memory.value)) / 1024} GiB of configured guest RAM, plus browser memory. If a tab cannot allocate memory, remove a node or restart with less RAM.`;
  const views: NodeView[] = cluster?.views.length
    ? cluster.views
    : Array.from({ length: 1 }, (_, i) => ({
        name: i === 0 ? "control-1" : `worker-${i}`,
        role: i === 0 ? "control plane" : "worker",
        phase: "off",
        detail: `${Number(memory.value) / 1024} GiB RAM · ${cpus.value} CPU thread${cpus.value === "1" ? "" : "s"}`,
      }));
  const nodeKey = JSON.stringify([views, selected, cluster?.pods]);
  if (nodeKey !== renderedNodes) {
    renderedNodes = nodeKey;
    renderTopology(
      topology,
      views.map((view, index) => ({
        view,
        actions: nodeActions(index, view),
        button: nodeButton(
          view.name,
          `${view.role} · ${index === 0 ? "this tab" : "separate tab"}`,
          view.phase,
          view.detail,
          index,
        ),
      })),
      cluster?.pods ?? [],
    );
    renderUsage();
    tabs.replaceChildren(
      ...views.map((n, i) => {
        const b = document.createElement("button");
        b.setAttribute("role", "tab");
        b.setAttribute("aria-selected", String(selected === i));
        b.textContent = i === 0 ? "kubectl · control-1" : n.name;
        b.onclick = () => selectNode(i);
        return b;
      }),
    );
  }
  const activeViews = views.filter((v) => v.phase !== "removed");
  const ready = activeViews.filter((n) => n.phase === "ready").length;
  const failed = views.some(
    (n) => n.phase === "error" || n.phase === "unresponsive",
  );
  element("global-status", HTMLSpanElement).textContent = !running
    ? "Cluster stopped"
    : failed
      ? "Cluster needs attention"
      : ready === activeViews.length
        ? "Cluster running"
        : `${ready} of ${views.length} nodes ready`;
  element("global-dot", HTMLSpanElement).className =
    `status-dot ${running ? (failed ? "error" : ready === activeViews.length ? "ready" : "busy") : ""}`;
  applicationSubmit.disabled =
    !running || deployingApplication || !views.some((v) => v.phase === "ready");
  applicationSubmit.textContent = deployingApplication
    ? "Deploying…"
    : "Deploy image";
  const nodeOptionsKey = JSON.stringify(views.map((v) => [v.name, v.phase]));
  if (applicationNode.dataset.nodes !== nodeOptionsKey) {
    const previous = applicationNode.value;
    applicationNode.replaceChildren(
      ...views.flatMap((view, index) => {
        if (view.phase !== "ready") return [];
        return [new Option(view.name, String(index))];
      }),
    );
    if ([...applicationNode.options].some((o) => o.value === previous))
      applicationNode.value = previous;
    else if (applicationNode.options.length > 1) applicationNode.value = "1";
    applicationNode.dataset.nodes = nodeOptionsKey;
  }
  start.disabled = running || !supported;
  stop.disabled = !running;
  deploy.disabled = !running || deploying || ready !== activeViews.length;
  deploy.textContent = deploying
    ? "Installing apps…"
    : installed
      ? "Reapply starter apps"
      : "Install starter apps";
  if (!installed && !deploying && !demoError) {
    appStatus.textContent = !running
      ? "Start your cluster first. The starter apps are optional."
      : ready !== activeViews.length
        ? "Waiting for your nodes to become ready…"
        : "Ready to install. You can also deploy your own workloads.";
  }
  refresh.disabled = !running || ready === 0;
  for (const el of [memory, cpus, relay]) el.disabled = running;
  const grid = element("apps", HTMLDivElement);
  grid.replaceChildren(
    ...allApps()
      .filter(
        (app) =>
          (scenario !== "scratch" &&
            (scenario !== "single" || app.id !== "demo")) ||
          customApps.includes(app) ||
          !!cluster?.pods.some((pod) => pod.name === app.pod),
      )
      .map((app) => {
        const a = document.createElement("a");
        const distributed =
          app.id === "demo" &&
          cluster?.services.some(
            (s) =>
              s.namespace === "browser-guestbook" && s.name === "guestbook",
          );
        const available =
          !!cluster &&
          (distributed
            ? guestbookTargets(cluster).length > 0
            : applicationNodeIndex(cluster, app) >= 0);
        a.className = `app${available ? " available" : ""}`;
        a.href = sitePath(`/apps/${cluster?.session ?? "stopped"}/${app.id}/`);
        a.target = "_blank";
        a.rel = "noopener";
        a.setAttribute("aria-disabled", String(!available));
        if (!available) a.tabIndex = -1;
        const symbol = document.createElement("span");
        symbol.className = "app-symbol";
        symbol.textContent = app.symbol;
        const name = document.createElement("strong");
        name.textContent = app.name;
        const description = document.createElement("small");
        description.textContent = available
          ? app.description
          : (demoStates.get(app.id) ??
            (installed ? "Starting pod…" : app.description));
        a.append(symbol, name, description);
        return a;
      }),
  );
  const workloads = element("workloads", HTMLDivElement);
  if (cluster?.pods.length) {
    const table = document.createElement("table");
    const head = document.createElement("thead");
    head.innerHTML = "<tr><th>Pod</th><th>Node</th><th>Status</th></tr>";
    const body = document.createElement("tbody");
    for (const pod of cluster.pods) {
      const row = document.createElement("tr");
      for (const text of [
        pod.name,
        pod.node,
        pod.ready
          ? "Ready"
          : pod.detail ||
            (pod.phase === "Running" ? "Waiting for readiness" : pod.phase),
      ]) {
        const td = document.createElement("td");
        td.textContent = text;
        td.title = pod.message;
        if (text === "Ready") td.className = "ready-text";
        row.append(td);
      }
      body.append(row);
    }
    table.append(head, body);
    workloads.replaceChildren(table);
  } else {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent =
      "Deploy an experiment or your own workload to see its pods here.";
    workloads.replaceChildren(empty);
  }
  if (installed && cluster && !deploying && !demoError) {
    const up = cluster.pods.filter(
      (p) => p.namespace === "browser-demo" && p.ready,
    ).length;
    appStatus.textContent = `${up} demo pods ready.`;
  }
}
async function selectNode(index: number) {
  const dock = document.getElementById("terminal-dock");
  if (dock instanceof HTMLDetailsElement) dock.open = true;
  selected = index;
  render();
  term.reset();
  term.write(nodeBuffers.get(index) ?? "Waiting for the Linux shell…\r\n");
  const node = cluster?.nodes[index];
  if (!node || !running) return;
  if (!terminalReady.has(index)) {
    try {
      await node.terminal(term.cols, term.rows);
      terminalReady.add(index);
      element("terminal-note", HTMLSpanElement).textContent =
        index === 0 ? "kubectl + root shell" : "Node root shell";
    } catch (e) {
      log("terminal", String(e));
    }
  }
  node.resize(term.cols, term.rows);
  term.focus();
}
term.onData((text) => cluster?.nodes[selected]?.input(text));
term.onResize(({ cols, rows }) => cluster?.nodes[selected]?.resize(cols, rows));
const supported =
  crossOriginIsolated &&
  typeof Reflect.get(WebAssembly, "Suspending") === "function" &&
  typeof SharedArrayBuffer === "function" &&
  "serviceWorker" in navigator;
if (!supported)
  element("support", HTMLDivElement).textContent =
    "This demo needs a secure, cross-origin isolated page and a browser with WebAssembly JSPI. Open it in a current desktop Chrome, Edge or Firefox.";
async function register() {
  const registration = await navigator.serviceWorker.register(
    sitePath("/sw.js"),
    {
      scope: basePath,
      type: "module",
      updateViaCache: "none",
    },
  );
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller)
    await new Promise<void>((resolve) =>
      navigator.serviceWorker.addEventListener(
        "controllerchange",
        () => resolve(),
        { once: true },
      ),
    );
  if (cluster)
    navigator.serviceWorker.controller?.postMessage({
      kind: "claim",
      session: cluster.session,
    });
  return registration;
}
const HttpRequest = z.object({
  kind: z.literal("http"),
  service: z.string(),
  url: z.string(),
  method: z.string(),
  headers: z.record(z.string(), z.string()),
  body: z.instanceof(Uint8Array).optional(),
});
navigator.serviceWorker?.addEventListener("message", async (event) => {
  if (event.data?.kind === "identify" && cluster) {
    navigator.serviceWorker.controller?.postMessage({
      kind: "claim",
      session: cluster.session,
    });
    return;
  }
  const socketRequest = z
    .object({
      kind: z.literal("socket"),
      service: z.literal("headlamp"),
      url: z.string(),
      protocols: z.array(z.string()),
    })
    .safeParse(event.data);
  if (socketRequest.success && event.ports[0]) {
    const port = event.ports[0];
    const app = apps.find((a) => a.id === socketRequest.data.service);
    const prefix = sitePath(`/apps/${cluster?.session}/headlamp/`);
    const node =
      cluster && app
        ? cluster.nodes[applicationNodeIndex(cluster, app)]
        : undefined;
    if (!node || !app || !socketRequest.data.url.startsWith(prefix)) {
      port.postMessage({ kind: "error", error: "Headlamp node unavailable" });
      port.postMessage({
        kind: "close",
        code: 1006,
        reason: "Headlamp node unavailable",
        clean: false,
      });
      port.close();
    } else
      node.socket(
        port,
        app.port,
        socketRequest.data.url,
        socketRequest.data.protocols,
      );
    return;
  }
  const req = HttpRequest.safeParse(event.data);
  const port = event.ports[0];
  if (!req.success || !port) return;
  try {
    if (req.data.service === "renderer") {
      if (!cluster || req.data.method !== "GET")
        throw new Error(
          "Rendering requires a running cluster and a GET request",
        );
      const url = new URL(req.data.url, location.origin);
      if (
        url.pathname !== sitePath(`/apps/${cluster.session}/renderer/api/tile`)
      )
        throw new Error("Unknown rendering endpoint");
      port.postMessage(
        await routeTile(cluster, `/api/tile${url.search}`, rendererCursor++),
      );
      return;
    }
    const app = allApps().find((a) => a.id === req.data.service);
    if (!app || !cluster) throw new Error("Cluster unavailable");
    if (
      app.id === "demo" &&
      cluster.services.some(
        (s) => s.namespace === "browser-guestbook" && s.name === "guestbook",
      )
    ) {
      const active = cluster;
      port.postMessage(
        await routeGuestbook(
          active,
          req.data,
          rendererCursor++,
          (node, status, ms) =>
            active.recordRequest("guestbook", node, status, ms),
        ),
      );
      return;
    }
    const index = applicationNodeIndex(cluster, app);
    const node = cluster.nodes[index];
    if (!node) throw new Error("Node unavailable");
    const prefix = sitePath(`/apps/${cluster.session}/${app.id}`);
    const url =
      app.stripPrefix && req.data.url.startsWith(prefix)
        ? req.data.url.slice(prefix.length) || "/"
        : req.data.url;
    const started = performance.now();
    const headers = { ...req.data.headers };
    if (app.id === "podinfo") {
      for (const key of Object.keys(headers))
        if (key.toLowerCase() === "accept") delete headers[key];
      headers.accept = "application/json";
    }
    const response = await node.fetch({
      ...req.data,
      headers,
      url,
      port: app.port,
    });
    if (app.id === "demo")
      cluster.recordRequest(
        "guestbook",
        cluster.views[index]?.name ?? "unknown",
        response.status,
        performance.now() - started,
      );
    if (
      app.id === "headlamp" &&
      response.headers["content-type"]?.includes("text/html")
    ) {
      response.body = new TextEncoder().encode(
        new TextDecoder()
          .decode(response.body)
          .replace(
            /<head>/i,
            `<head><script src="${sitePath("/assets/app-socket.js")}"></script>`,
          ),
      );
    }
    port.postMessage(response);
  } catch (e) {
    port.postMessage({
      status: 502,
      headers: { "content-type": "text/plain" },
      body: new TextEncoder().encode(String(e)),
    });
  } finally {
    port.close();
  }
});
async function startCluster() {
  if (running || !supported) return;
  linkedLaunch?.cancel();
  linkedLaunch = undefined;
  const parsed = z
    .object({
      count: z.literal(1),
      memory: z.coerce.number().int().min(1536).max(3072),
      cpus: z.coerce.number().int().min(1).max(2),
      relay: z
        .url()
        .refine(
          (s) => /^wss?:/.test(s),
          "Use a ws:// or wss:// Wisp relay URL",
        ),
    })
    .safeParse({
      count: 1,
      memory: memory.value,
      cpus: cpus.value,
      relay: relay.value,
    });
  if (!parsed.success) {
    element("support", HTMLDivElement).textContent = parsed.error.issues
      .map((i) => i.message)
      .join("; ");
    return;
  }
  element("support", HTMLDivElement).textContent = "";
  const active = new Cluster();
  active.graphVisible = /^#\/?inspect$/.test(location.hash);
  cluster = active;
  running = true;
  startedAt = Date.now();
  installed = false;
  customApps = [];
  guestbook.reset();
  scaling.reset();
  voting.reset();
  deployment.reset();
  recipes.reset();
  applicationStatus.textContent = "";
  nodeBuffers.clear();
  decoders.clear();
  selected = 0;
  terminalReady.clear();
  cluster.onLog = log;
  cluster.onChange = requestRender;
  cluster.onUsage = renderUsage;
  cluster.onOutput = (index, bytes) => {
    let decoder = decoders.get(index);
    if (!decoder) {
      decoder = new TextDecoder();
      decoders.set(index, decoder);
    }
    const text = decoder.decode(bytes, { stream: true });
    nodeBuffers.set(
      index,
      ((nodeBuffers.get(index) ?? "") + text).slice(-200000),
    );
    if (index === selected) term.write(bytes);
  };
  render();
  try {
    await cleanAbandonedDisks();
    if (cluster !== active) return;
    const release = await holdSession(active.session);
    if (cluster !== active) {
      await release();
      return;
    }
    releaseSession = release;
    await register();
    if (cluster !== active) return;
    if (scenario)
      void prefetchAssets(scenarioAssets(scenario), {
        active: () => cluster === active,
        fetch: (path) =>
          fetch(sitePath(path), {
            priority: "low",
            headers:
              path === "/node.erofs" ? { Range: "bytes=0-262143" } : undefined,
            signal: AbortSignal.timeout(180000),
          }),
      });
    await active.start(parsed.data);
    if (cluster !== active) return;
    await selectNode(selected);
  } catch (e) {
    if (cluster !== active) return;
    log("cluster", String(e));
    element("support", HTMLDivElement).textContent = String(e);
    failLinkedLaunch(e);
  }
  render();
}
start.onclick = () => {
  showWorkspace();
  void startCluster();
};
stop.onclick = async () => {
  linkedRecipe = undefined;
  scenario = undefined;
  setupMessage = "";
  element("skip-workspace", HTMLAnchorElement).href = "#welcome";
  element("welcome", HTMLElement).hidden = false;
  const shell = document.querySelector(".app-shell");
  if (shell instanceof HTMLElement) shell.hidden = true;
  const cleanUrl = new URL(location.href);
  cleanUrl.searchParams.delete("example");
  cleanUrl.searchParams.delete("demo");
  cleanUrl.hash = "";
  history.replaceState(null, "", cleanUrl);
  element("demo-options", HTMLDetailsElement).open = true;
  linkedLaunch?.cancel();
  linkedLaunch = undefined;
  const old = cluster;
  cluster = undefined;
  old?.stop();
  await releaseSession?.();
  releaseSession = undefined;
  running = false;
  customApps = [];
  guestbook.reset();
  scaling.reset();
  voting.reset();
  deployment.reset();
  recipes.reset();
  deployingApplication = false;
  applicationStatus.textContent = "";
  installed = false;
  demoProgress = undefined;
  demoStates.clear();
  demoError = false;
  deploying = false;
  terminalReady.clear();
  appStatus.textContent = "Start the cluster, then install the demo.";
  term.writeln("\r\nCluster stopped. Its ephemeral disks are being removed.");
  render();
  if (old)
    for (let i = 0; i < old.nodes.length; i++)
      indexedDB.deleteDatabase(`kwdisk:browser-kube-${old.session}-${i}-v1`);
  cluster = undefined;
  render();
};
deploy.onclick = async () => {
  const active = cluster;
  if (!active) return;
  deploying = true;
  demoError = false;
  appStatus.classList.remove("error");
  render();
  try {
    await installDemo(
      active,
      (progress) => {
        demoProgress = { ...progress, since: Date.now() };
        demoStates.set(progress.app, progress.message);
        appStatus.textContent = progress.message;
        render();
      },
      () => cluster === active,
    );
    if (cluster !== active) return;
    installed = true;
  } catch (e) {
    if (cluster !== active) return;
    demoError = true;
    appStatus.textContent = String(e);
    appStatus.classList.add("error");
    log("apps", String(e));
  } finally {
    if (cluster !== active) return;
    deploying = false;
    demoProgress = undefined;
    render();
  }
};
async function addWorkerTab(blank?: Window) {
  const active = cluster;
  if (!active) {
    blank?.close();
    return;
  }
  if (!blank && linkedLaunch && active.workerTabCount < linkedLaunch.nodes) {
    launchWorker.click();
    return;
  }
  try {
    const index = await active.addWorker(blank);
    if (cluster !== active) return;
    terminalReady.delete(index);
    await selectNode(index);
  } catch (error) {
    if (cluster === active) {
      log("worker", String(error));
      element("support", HTMLDivElement).textContent = String(error);
    }
  }
}
addWorker.onclick = () => void addWorkerTab();
window.addWorkerTab = (blank) => void addWorkerTab(blank);
applicationForm.onsubmit = async (event) => {
  event.preventDefault();
  const active = cluster;
  if (!active || deployingApplication) return;
  try {
    const command = element(
      "application-command",
      HTMLInputElement,
    ).value.trim();
    const envText = element("application-env", HTMLTextAreaElement).value;
    const env: Record<string, string> = {};
    for (const line of envText.split("\n").filter((line) => line.trim())) {
      const equals = line.indexOf("=");
      if (equals < 1)
        throw new Error("Use KEY=value for each environment variable");
      env[line.slice(0, equals).trim()] = line.slice(equals + 1);
    }
    const port = element("application-port", HTMLInputElement).value;
    const app = Application.parse({
      image: element("application-image", HTMLInputElement).value,
      node: applicationNode.value,
      ...(port ? { port } : {}),
      ...(command ? { command: JSON.parse(command) } : {}),
      env,
    });
    const node = active.nodes[app.node];
    const view = active.views[app.node];
    if (!node || !view || view.phase !== "ready")
      throw new Error("Choose a Ready node");
    if (
      app.port &&
      allApps().some(
        (other) =>
          (applicationNodeIndex(active, other) === app.node ||
            (!!other.namespace && other.node === app.node)) &&
          other.port === app.port,
      )
    )
      throw new Error(
        "That port is assigned to another application on this node",
      );
    deployingApplication = true;
    applicationStatus.classList.remove("error");
    applicationStatus.textContent = "Deploying image…";
    render();
    const pause = await node.image("pause");
    if (pause.exitCode !== 0) throw new Error(pause.stderr || pause.stdout);
    if (cluster !== active) return;
    const archive = element("application-archive", HTMLInputElement).files?.[0];
    if (archive) {
      applicationStatus.textContent = "Importing archive…";
      const result = await node.importArchive(
        new Uint8Array(await archive.arrayBuffer()),
      );
      if (result.exitCode !== 0)
        throw new Error(result.stderr || result.stdout);
    }
    if (cluster !== active) return;
    const name = `app-${crypto.randomUUID().slice(0, 8)}`;
    await active.deploy(applicationManifest(app, name, view.name, !!archive));
    if (cluster !== active) return;
    if (app.port)
      customApps.push({
        id: `custom-${name}`,
        name: app.image,
        description: `${view.name} · port ${app.port}`,
        symbol: "↗",
        port: app.port,
        node: app.node,
        pod: name,
        namespace: "browser-apps",
        stripPrefix: true,
      });
    applicationStatus.textContent = `${name} created on ${view.name}. Check its status below.`;
    await active.resources();
  } catch (error) {
    if (cluster === active) {
      applicationStatus.textContent =
        error instanceof z.ZodError
          ? error.issues.map((i) => i.message).join("; ")
          : String(error);
      applicationStatus.classList.add("error");
      log("application", String(error));
    }
  } finally {
    if (cluster === active) {
      deployingApplication = false;
      render();
    }
  }
};
refresh.onclick = () =>
  cluster?.resources().catch((e) => log("cluster", String(e)));
const dialog = element("about-dialog", HTMLDialogElement);
element("about", HTMLButtonElement).onclick = () => dialog.showModal();
element("download-log", HTMLButtonElement).onclick = () => {
  const url = URL.createObjectURL(
    new Blob([logs.join("\n")], { type: "text/plain" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = "browser-kube.log";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
setInterval(() => {
  if (deploying && demoProgress) {
    const seconds = Math.floor((Date.now() - demoProgress.since) / 1000);
    appStatus.textContent = `${demoProgress.message} ${seconds}s`;
  }
  element("elapsed", HTMLSpanElement).textContent =
    startedAt && running
      ? `${Math.floor((Date.now() - startedAt) / 60000)}m ${Math.floor((Date.now() - startedAt) / 1000) % 60}s in this tab`
      : "Not running";
}, 1000);
window.addEventListener("pagehide", () => cluster?.stop());
render();

try {
  const initialScenario = readScenario(location.href);
  const demo = readDemo(location.href);
  if (initialScenario && supported) {
    launchScenario(initialScenario);
  } else if (demo && supported) {
    showWorkspace();
    void startCluster();
    const active = cluster;
    linkedRecipe = demo;
    element("demo-options", HTMLDetailsElement).open = false;
    element("deploy-heading", HTMLHeadingElement).textContent =
      demo.kind === "podinfo"
        ? "Your Podinfo demo"
        : demo.kind === "headlamp"
          ? "Your Headlamp demo"
          : "Your Helm chart demo";
    element("deploy-intro", HTMLParagraphElement).textContent =
      demo.kind === "podinfo"
        ? `${demo.replicas} node${demo.replicas === 1 ? "" : "s"}, one per browser tab. Setup runs automatically.`
        : "Your cluster starts and installs the application automatically.";
    linkedLaunch = new DemoLaunch(demo.kind === "podinfo" ? demo.replicas : 1, {
      addWorker: async () => {
        if (!active || cluster !== active)
          throw new Error("Demo cluster stopped");
        return active.addWorker();
      },
      deploy: async () => {
        if (!active || cluster !== active)
          throw new Error("Demo cluster stopped");
        if (demo.kind === "chart") await deployment.installSharedChart(demo);
        else await recipes.deploy(demo);
      },
      changed: render,
    });
    render();
  }
} catch (error) {
  launchStatus.hidden = false;
  launchStatus.textContent = `Unable to start demo: ${String(error)}`;
  element("welcome-support", HTMLParagraphElement).textContent =
    launchStatus.textContent;
}

function launchScenario(id: ScenarioId) {
  if (running || !supported) return;
  showWorkspace();
  void startCluster();
  const active = cluster;
  if (!active) return;
  scenario = id;
  linkedRecipe = undefined;
  const info = scenarios[id];
  active.reserveWorkerTabs(info.nodes - 1);
  window.focus();
  const url = new URL(location.href);
  url.searchParams.delete("demo");
  url.searchParams.set("example", id);
  history.replaceState(null, "", url);
  setupMessage = "Preparing applications…";
  const isActive = (): boolean =>
    cluster === active &&
    linkedLaunch === launch &&
    !["failed", "cancelled"].includes(launch.state);
  const progress = (value: { message: string }) => {
    if (!isActive()) return;
    setupMessage = value.message;
    render();
  };
  const launch = new DemoLaunch(info.nodes, {
    prepare: async () => {
      if (!info.observability) return;
      await installDemo(
        active,
        progress,
        isActive,
        ["headlamp", "prometheus", "grafana"],
        id !== "single",
      );
    },
    workerReady: async (index) => {
      if (index !== 1 || !["guestbook", "voting"].includes(id)) return;
      await installDemo(active, progress, isActive, ["demo"]);
    },
    addWorker: async () => {
      if (!isActive()) throw new Error("Cluster stopped");
      return active.addWorker();
    },
    deploy: async () => {
      if (!isActive()) throw new Error("Cluster stopped");
      deploying = info.observability;
      render();
      try {
        await installScenario(
          active,
          id,
          isActive,
          (message) => {
            if (!isActive()) return;
            setupMessage = message;
            render();
          },
          registerVoting,
          true,
        );
        if (isActive()) installed = info.observability;
      } finally {
        if (cluster === active) {
          deploying = false;
          render();
        }
      }
    },
    changed: render,
  });
  linkedLaunch = launch;
  render();
}
for (const choice of document.querySelectorAll<HTMLButtonElement>(
  "[data-scenario]",
)) {
  choice.disabled = !supported;
  choice.onclick = () => {
    const id = ScenarioId.parse(choice.dataset.scenario);
    launchScenario(id);
  };
}
if (!supported)
  element("welcome-support", HTMLParagraphElement).textContent = element(
    "support",
    HTMLDivElement,
  ).textContent;

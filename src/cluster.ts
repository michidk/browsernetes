import { WorkerPopupBlockedError } from "./demo-launch.ts";
import { GraphList, type GraphResource } from "./resource-graph.ts";
import { NodeInfo, nodeSnapshot } from "./node-info.ts";
import { ActivityLog } from "./health.ts";
import { removeWorker } from "./lifecycle.ts";
import { workerKubeconfigScript } from "./guest.ts";
import { MAX_NODES } from "./config.ts";
import { serverScript, agentScript } from "./guest.ts";
import { z } from "zod";
import { BrowserNode } from "./node.ts";
import { NodeTab } from "./node-tab.ts";
import {
  parseSample,
  usage,
  usageScript,
  type Sample,
  type Usage,
} from "./usage.ts";
export type Phase =
  | "off"
  | "booting"
  | "joining"
  | "ready"
  | "error"
  | "unresponsive"
  | "draining"
  | "removed";
export type NodeView = {
  name: string;
  role: "control plane" | "worker";
  phase: Phase;
  detail: string;
  kubernetesReady?: boolean;
};
const Condition = z.object({ type: z.string(), status: z.string() });
const NodeList = z.object({
  items: z.array(
    z.object({
      metadata: z.object({ name: z.string() }),
      status: z.object({
        conditions: z.array(Condition).default([]),
        nodeInfo: NodeInfo.optional(),
      }),
    }),
  ),
});
const PodList = z.object({
  items: z.array(
    z.object({
      metadata: z.object({
        name: z.string(),
        namespace: z.string(),
        labels: z.record(z.string(), z.string()).default({}),
      }),
      spec: z.object({
        nodeName: z.string().optional(),
        containers: z.array(z.object({ image: z.string() })).default([]),
      }),
      status: z.object({
        phase: z.string(),
        conditions: z.array(Condition).default([]),
        containerStatuses: z
          .array(
            z.object({
              restartCount: z.number(),
              state: z
                .object({
                  waiting: z
                    .object({
                      reason: z.string().optional(),
                      message: z.string().optional(),
                    })
                    .optional(),
                })
                .optional(),
            }),
          )
          .default([]),
      }),
    }),
  ),
});
export type PodView = {
  images?: string[];
  labels: Record<string, string>;
  name: string;
  namespace: string;
  node: string;
  phase: string;
  ready: boolean;
  restarts: number;
  detail: string;
  message: string;
};
const ServiceList = z.object({
  items: z.array(
    z.object({
      metadata: z.object({ name: z.string(), namespace: z.string() }),
      spec: z.object({
        selector: z.record(z.string(), z.string()).default({}),
        ports: z
          .array(
            z.object({
              port: z.number(),
              targetPort: z.union([z.string(), z.number()]).optional(),
              protocol: z.string().default("TCP"),
            }),
          )
          .default([]),
      }),
    }),
  ),
});
export type ServiceView = {
  name: string;
  namespace: string;
  selector: Record<string, string>;
  ports: { port: number; targetPort?: string | number; protocol: string }[];
};
export class Cluster {
  readonly activity = new ActivityLog();
  services: ServiceView[] = [];
  graphResources: GraphResource[] = [];
  graphError = "";
  readonly requests = new Map<
    string,
    { count: number; failed: number; lastMs: number }
  >();
  record(text: string) {
    this.activity.add(text);
    this.onChange();
  }
  recordRequest(service: string, node: string, status: number, ms: number) {
    const key = `${service} → ${node}`;
    const previous = this.requests.get(key);
    this.requests.set(key, {
      count: (previous?.count ?? 0) + 1,
      failed: (previous?.failed ?? 0) + (status >= 500 ? 1 : 0),
      lastMs: Math.round(ms),
    });
    this.onChange();
  }

  readonly session = crypto.randomUUID();
  readonly nodes: BrowserNode[] = [];
  readonly views: NodeView[] = [];
  pods: PodView[] = [];
  private nodeInfo = new Map<string, z.infer<typeof NodeInfo>>();
  private sampledAt = 0;
  private resourceRefresh: Promise<void> | undefined;
  private aborter = new AbortController();
  private options?: { memory: number; cpus: number; relay: string };
  private adding = 0;
  graphVisible = false;
  private readinessRefresh: Promise<void> | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  onChange = () => {};
  /** Measured guest CPU/RAM by node name; absent while a node is not running. */
  readonly usage = new Map<string, Usage>();
  private samples = new Map<number, Sample>();
  private sampling = new Set<number>();
  private usageTimer: ReturnType<typeof setTimeout> | undefined;
  onUsage = () => {};
  private sampleUsage() {
    if (this.aborter.signal.aborted) return;
    for (const node of this.nodes) {
      const view = node && this.views[node.index];
      if (!node || !view) continue;
      const i = node.index;
      if (!["joining", "ready", "draining"].includes(view.phase)) {
        this.samples.delete(i);
        if (this.usage.delete(view.name)) this.onUsage();
        continue;
      }
      // A suspended tab may never answer; do not queue behind it.
      if (this.sampling.has(i)) continue;
      this.sampling.add(i);
      node
        .exec(usageScript)
        .then((r) => {
          const next = parseSample(r.stdout);
          if (!next || this.nodes[i] !== node) return;
          this.usage.set(view.name, usage(this.samples.get(i), next));
          this.samples.set(i, next);
          this.publishNode(i);
          this.onUsage();
        })
        .catch(() => {})
        .finally(() => this.sampling.delete(i));
    }
    this.usageTimer = setTimeout(() => this.sampleUsage(), 5000);
  }
  onLog = (node: string, text: string) => {};
  onOutput = (index: number, bytes: Uint8Array) => {};
  private update(index: number, phase: Phase, detail: string) {
    const v = this.views[index];
    if (v) {
      if (v.phase === phase && v.detail === detail) return;
      if (v.phase !== phase)
        this.activity.add(
          `${v.name}: ${phase}${phase === "error" ? ` (${detail})` : ""}`,
        );
      v.phase = phase;
      v.detail = detail;
      const endpoint = this.nodes[index]?.worker;
      if (endpoint instanceof NodeTab)
        endpoint.status(
          phase === "ready" ? "Ready. Connected to the cluster." : detail,
        );
      this.publishNode(index);
      this.onChange();
    }
  }
  private publishNode(index: number) {
    const endpoint = this.nodes[index]?.worker;
    const view = this.views[index];
    if (
      !(endpoint instanceof NodeTab) ||
      !view ||
      !this.options ||
      ["removed", "off", "error"].includes(view.phase)
    )
      return;
    endpoint.postMessage(
      nodeSnapshot({
        index,
        view,
        memoryMiB: this.options.memory,
        cpus: this.options.cpus,
        info: this.nodeInfo.get(view.name) ?? {},
        sampledAt: this.sampledAt,
        usage: this.usage.get(view.name),
        pods: this.pods,
        activity: this.activity.entries,
      }),
    );
  }
  async start(options: {
    count: number;
    memory: number;
    cpus: number;
    relay: string;
  }) {
    this.aborter = new AbortController();
    const signal = this.aborter.signal;
    try {
      this.options = options;
      for (let i = 0; i < options.count; i++) this.createNode(i);
      this.onChange();
      this.sampleUsage();
      // Sequential boots keep initial compilation/download memory bounded.
      for (const node of this.nodes) {
        signal.throwIfAborted();
        this.update(node.index, "booting", "Booting Linux");
        await node.boot({
          ...options,
          diskName: `browser-kube-${this.session}-${node.index}`,
        });
        this.update(node.index, "joining", "Starting Kubernetes");
      }
      const control = this.nodes[0];
      if (!control) throw new Error("No control plane");
      await this.run(0, serverScript);
      control.follow();
      await this.waitFor(
        async () => {
          const r = await control.exec(
            "test -f /var/lib/rancher/k3s/server/node-token && k3s kubectl get --raw=/readyz",
          );
          return r.exitCode === 0 && r.stdout.includes("ok");
        },
        "Kubernetes API did not become ready",
        600000,
      );
      const token = (
        await control.exec("cat /var/lib/rancher/k3s/server/node-token")
      ).stdout.trim();
      if (!/^[A-Za-z0-9:._-]+$/.test(token))
        throw new Error("Invalid cluster join token");
      for (const node of this.nodes.slice(1)) {
        await this.configureWorker(node.index);
        await this.run(node.index, agentScript(node.index, token));
        node.follow();
      }
      await this.run(
        0,
        `k3s kubectl proxy --address=127.0.0.1 --accept-hosts='.*' --port=8001 >/tmp/api-proxy.log 2>&1 &`,
      );
      this.poll();
    } catch (e) {
      if (!signal.aborted) {
        for (let i = 0; i < this.views.length; i++)
          if (this.views[i]?.phase !== "ready")
            this.update(i, "error", String(e));
        throw e;
      }
    }
  }
  private createNode(i: number, endpoint?: NodeTab) {
    const node = new BrowserNode(i, endpoint);
    this.nodes[i] = node;
    const name = i === 0 ? "control-1" : `worker-${i}`;
    this.views[i] = {
      name,
      role: i === 0 ? "control plane" : "worker",
      phase: "off",
      detail: "Waiting to boot",
    };
    node.onLog = (text) => this.onLog(name, text);
    node.onOutput = (bytes) => this.onOutput(i, bytes);
    node.onExit = (reason) => {
      if (this.views[i]?.phase !== "removed") this.update(i, "error", reason);
    };
    if (endpoint)
      endpoint.onHealth = (state) => {
        const view = this.views[i];
        if (
          !view ||
          ["error", "removed", "draining", "off"].includes(view.phase)
        )
          return;
        if (state === "unresponsive")
          this.update(
            i,
            "unresponsive",
            "Browser heartbeat missed. The tab may be suspended.",
          );
        else if (view.phase === "unresponsive")
          this.update(
            i,
            "joining",
            "Browser connection restored. Checking kubelet…",
          );
      };
    node.onRoute = (target, port, guestPort) => {
      const peer = this.nodes[target];
      if (
        peer &&
        !["error", "removed", "unresponsive", "off"].includes(
          this.views[target]?.phase ?? "off",
        )
      )
        peer.accept(port, guestPort);
      else {
        port.postMessage({ kind: "close", error: "Node not available" });
        port.close();
      }
    };
    return node;
  }
  private reservedTabs = new Map<number, NodeTab>();
  get hasReservedWorkerTabs() {
    return this.reservedTabs.size > 0;
  }
  get workerTabCount() {
    return (
      this.views.filter((view) => view.phase !== "removed").length +
      this.reservedTabs.size
    );
  }
  reserveWorkerTabs(count: number, maxToOpen = count) {
    z.number()
      .int()
      .min(0)
      .max(MAX_NODES - 1)
      .parse(count);
    let opened = 0;
    for (let index = 1; index <= count && opened < maxToOpen; index++) {
      if (
        this.reservedTabs.has(index) ||
        (this.views[index] && this.views[index]?.phase !== "removed")
      )
        continue;
      let endpoint: NodeTab;
      try {
        endpoint = new NodeTab(index);
      } catch (error) {
        if (error instanceof WorkerPopupBlockedError) break;
        throw error;
      }
      endpoint.status(
        "Waiting for the control plane. This tab will join automatically.",
      );
      endpoint.onerror = () => {
        this.reservedTabs.delete(index);
        endpoint.terminate();
      };
      this.reservedTabs.set(index, endpoint);
      opened++;
    }
  }
  async addWorker(blank?: Window) {
    let node: BrowserNode;
    try {
      if (!this.options || this.aborter.signal.aborted)
        throw new Error("Start the cluster first");
      if (this.adding >= 2) throw new Error("Two workers are already joining");
      const vacant = this.views.findIndex((v) => v.phase === "removed");
      const nextIndex = vacant >= 0 ? vacant : this.nodes.length;
      if (nextIndex >= MAX_NODES)
        throw new Error(`Maximum ${MAX_NODES} nodes per cluster`);
      const reserved = this.reservedTabs.get(nextIndex);
      if (reserved) blank?.close();
      const endpoint = reserved ?? new NodeTab(nextIndex, blank);
      this.reservedTabs.delete(nextIndex);
      node = this.createNode(nextIndex, endpoint);
    } catch (error) {
      blank?.close();
      throw error;
    }
    this.adding++;
    try {
      this.update(node.index, "booting", "Booting Linux");
      await node.boot({
        ...this.options,
        diskName: `browser-kube-${this.session}-${node.index}`,
      });
      this.aborter.signal.throwIfAborted();
      this.update(node.index, "joining", "Waiting for the control plane");
      await this.waitFor(
        async () => this.views[0]?.phase === "ready",
        "Control plane did not become ready",
        600000,
      );
      this.update(node.index, "joining", "Joining cluster");
      const token = (
        await this.run(0, "cat /var/lib/rancher/k3s/server/node-token")
      ).trim();
      if (!/^[A-Za-z0-9:._-]+$/.test(token))
        throw new Error("Invalid join token");
      await this.configureWorker(node.index);
      await this.run(node.index, agentScript(node.index, token));
      node.follow();
      await this.waitFor(
        async () => {
          await this.readiness();
          return this.views[node.index]?.phase === "ready";
        },
        "Worker did not become ready",
        600000,
      );
      return node.index;
    } catch (error) {
      if (!this.aborter.signal.aborted)
        this.update(node.index, "error", String(error));
      throw error;
    } finally {
      this.adding--;
    }
  }
  async remove(index: number) {
    const view = this.views[index],
      node = this.nodes[index];
    if (
      !view ||
      !node ||
      index === 0 ||
      !["ready", "error", "unresponsive"].includes(view.phase)
    )
      throw new Error("Choose a worker that is Ready or disconnected");
    if (
      this.pods.some(
        (p) =>
          p.namespace === "browser-demo" &&
          p.name === "postgres" &&
          p.node === view.name,
      )
    )
      throw new Error(
        "This worker hosts PostgreSQL. Keep it open to preserve the demo database.",
      );
    const signal = this.aborter.signal;
    signal.throwIfAborted();
    const previous = view.phase;
    let stopped = false;
    this.update(
      index,
      "draining",
      previous === "ready"
        ? "Evicting workloads before removal…"
        : "Removing disconnected node…",
    );
    try {
      await removeWorker({
        name: view.name,
        drain: previous === "ready",
        run: async (s) => {
          signal.throwIfAborted();
          await this.run(0, s);
          signal.throwIfAborted();
        },
        stop: () => {
          signal.throwIfAborted();
          node.stop();
        },
      });
      stopped = true;
      this.update(index, "draining", "Worker stopped. Removing its disk…");
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.deleteDatabase(
          `kwdisk:browser-kube-${this.session}-${index}-v1`,
        );
        request.onsuccess = () => resolve();
        request.onerror = () =>
          reject(new Error("Unable to remove the worker disk"));
        request.onblocked = () =>
          reject(
            new Error(
              "Worker disk is still open. Reset before reusing this slot.",
            ),
          );
      });
      signal.throwIfAborted();
      this.update(index, "removed", "Removed from Kubernetes");
      await this.resources();
    } catch (error) {
      if (signal.aborted) throw error;
      if (this.views[index]?.phase === "draining")
        this.update(
          index,
          stopped ? "error" : previous,
          `Removal stopped: ${String(error)}`,
        );
      this.record(`${view.name}: removal failed: ${String(error)}`);
      throw error;
    }
  }
  private async configureWorker(index: number) {
    const config = await this.run(0, "cat /etc/rancher/k3s/k3s.yaml");
    await this.run(index, workerKubeconfigScript(config));
  }
  async run(index: number, script: string) {
    const node = this.nodes[index];
    if (!node) throw new Error("Node is unavailable");
    const r = await node.exec(script);
    if (r.exitCode !== 0)
      throw new Error(r.stderr || r.stdout || `Command exited ${r.exitCode}`);
    return r.stdout;
  }
  private async waitFor(
    check: () => Promise<boolean>,
    failure: string,
    timeout: number,
  ) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      this.aborter.signal.throwIfAborted();
      try {
        if (await check()) return;
      } catch (e) {
        this.onLog("cluster", String(e));
      }
      await new Promise<void>((resolve) => {
        const signal = this.aborter.signal;
        const done = () => {
          clearTimeout(t);
          signal.removeEventListener("abort", done);
          resolve();
        };
        const t = setTimeout(done, 3000);
        signal.addEventListener("abort", done, { once: true });
      });
    }
    throw new Error(failure);
  }
  readiness(): Promise<void> {
    this.readinessRefresh ??= this.readReadiness().finally(() => {
      this.readinessRefresh = undefined;
    });
    return this.readinessRefresh;
  }
  private async readReadiness() {
    const signal = this.aborter.signal;
    signal.throwIfAborted();
    const c = this.nodes[0];
    if (!c) return;
    const response = await c.fetch({
      port: 8001,
      url: "/api/v1/nodes",
      method: "GET",
      headers: {},
    });
    signal.throwIfAborted();
    if (response.status !== 200)
      throw new Error(`Kubernetes nodes: HTTP ${response.status}`);
    const nodes = NodeList.parse(
      JSON.parse(new TextDecoder().decode(response.body)),
    );
    for (let i = 0; i < this.views.length; i++) {
      const found = nodes.items.find(
        (n) => n.metadata.name === this.views[i]?.name,
      );
      if (found?.status.nodeInfo)
        this.nodeInfo.set(found.metadata.name, found.status.nodeInfo);
      const ready =
        found?.status.conditions.some(
          (c) => c.type === "Ready" && c.status === "True",
        ) ?? false;
      const view = this.views[i];
      if (view) view.kubernetesReady = ready;
      if (
        !["error", "unresponsive", "draining", "removed"].includes(
          this.views[i]?.phase ?? "off",
        ) &&
        this.views[i]?.phase !== "booting" &&
        this.views[i]?.phase !== "off"
      )
        this.update(
          i,
          ready ? "ready" : "joining",
          ready
            ? (found?.status.nodeInfo?.kubeletVersion ?? "Node Ready")
            : "Waiting for kubelet readiness",
        );
    }
  }
  resources(): Promise<void> {
    this.resourceRefresh ??= this.readResources().finally(() => {
      this.resourceRefresh = undefined;
    });
    return this.resourceRefresh;
  }
  private async readResources() {
    await this.readiness();
    const signal = this.aborter.signal;
    signal.throwIfAborted();
    const c = this.nodes[0];
    if (!c) return;
    const pods = await c.fetch({
      port: 8001,
      url: "/api/v1/pods",
      method: "GET",
      headers: {},
    });
    signal.throwIfAborted();
    if (pods.status !== 200)
      throw new Error(`Kubernetes pods: HTTP ${pods.status}`);
    const previousPods = this.pods;
    const podData: unknown = JSON.parse(new TextDecoder().decode(pods.body));
    this.pods = PodList.parse(podData).items.map((p) => ({
      images: p.spec.containers.map((c) => c.image),
      labels: p.metadata.labels,
      name: p.metadata.name,
      namespace: p.metadata.namespace,
      node: p.spec.nodeName ?? "Unscheduled",
      phase: p.status.phase,
      ready: p.status.conditions.some(
        (c) => c.type === "Ready" && c.status === "True",
      ),
      detail:
        p.status.containerStatuses.find((c) => c.state?.waiting)?.state?.waiting
          ?.reason ?? "",
      message:
        p.status.containerStatuses.find((c) => c.state?.waiting)?.state?.waiting
          ?.message ?? "",
      restarts: p.status.containerStatuses.reduce(
        (n, c) => n + c.restartCount,
        0,
      ),
    }));
    for (const pod of this.pods) {
      const previous = previousPods.find(
        (p) => p.namespace === pod.namespace && p.name === pod.name,
      );
      if (pod.ready && !previous?.ready)
        this.activity.add(`${pod.namespace}/${pod.name} ready on ${pod.node}`);
      else if (!previous)
        this.activity.add(
          `${pod.namespace}/${pod.name} ${pod.phase} on ${pod.node}`,
        );
    }
    const serviceResponse = await c.fetch({
      port: 8001,
      url: "/api/v1/services",
      method: "GET",
      headers: {},
    });
    signal.throwIfAborted();
    const serviceData: unknown =
      serviceResponse.status === 200
        ? JSON.parse(new TextDecoder().decode(serviceResponse.body))
        : undefined;
    if (serviceResponse.status === 200)
      this.services = ServiceList.parse(serviceData).items.map((s) => ({
        name: s.metadata.name,
        namespace: s.metadata.namespace,
        selector: s.spec.selector,
        ports: s.spec.ports,
      }));
    if (this.graphVisible)
      try {
        const resources: GraphResource[] = [];
        for (const [path, kind] of Object.entries({
          "/api/v1/pods": "Pod",
          "/api/v1/services": "Service",
          "/api/v1/configmaps": "ConfigMap",
          "/apis/apps/v1/deployments": "Deployment",
          "/apis/apps/v1/replicasets": "ReplicaSet",
          "/apis/apps/v1/statefulsets": "StatefulSet",
        })) {
          let data: unknown;
          if (path === "/api/v1/pods") data = podData;
          else if (path === "/api/v1/services") {
            if (serviceResponse.status !== 200)
              throw new Error(`${path}: HTTP ${serviceResponse.status}`);
            data = serviceData;
          } else {
            const result = await c.fetch({
              port: 8001,
              url: path,
              method: "GET",
              headers: {},
            });
            signal.throwIfAborted();
            if (result.status !== 200)
              throw new Error(`${path}: HTTP ${result.status}`);
            data = JSON.parse(new TextDecoder().decode(result.body));
          }
          resources.push(
            ...GraphList.parse(data).items.map((r) => ({ ...r, kind })),
          );
        }
        this.graphResources = resources;
        this.graphError = "";
      } catch (error) {
        signal.throwIfAborted();
        this.graphError = String(error);
      }
    this.sampledAt = Date.now();
    for (let i = 1; i < this.nodes.length; i++) this.publishNode(i);
    this.onChange();
  }
  private poll() {
    if (this.aborter.signal.aborted) return;
    this.resources()
      .catch((e) => {
        this.onLog("cluster", String(e));
        for (let i = 0; i < this.views.length; i++)
          if (this.views[i]?.phase === "ready")
            this.update(i, "joining", "Kubernetes API unavailable");
      })
      .finally(() => {
        if (!this.aborter.signal.aborted)
          this.timer = setTimeout(() => this.poll(), 10000);
      });
  }
  async deploy(manifest: string) {
    const c = this.nodes[0];
    if (!c) throw new Error("Start the cluster first");
    const result = await c.deploy({
      kind: "manifest",
      manifest,
      dryRun: false,
    });
    if (result.exitCode !== 0)
      throw new Error(result.stderr || result.stdout || "kubectl apply failed");
    return result.stdout;
  }
  stop() {
    this.aborter.abort();
    for (const endpoint of this.reservedTabs.values()) endpoint.terminate();
    this.reservedTabs.clear();
    if (this.timer) clearTimeout(this.timer);
    if (this.usageTimer) clearTimeout(this.usageTimer);
    this.usage.clear();
    for (const node of this.nodes) node.stop();
    for (const v of this.views) {
      v.phase = "off";
      v.detail = "Stopped";
    }
    this.onChange();
  }
}

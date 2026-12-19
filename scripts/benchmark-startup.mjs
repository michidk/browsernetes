import {
  createKernel,
  loadKernelModule,
  fetchDistro,
  MemoryFs,
  bundledBoot,
  createImageFromKwsparse,
  openDisk,
  directBackend,
} from "unkernel/node";
import { readFile, mkdir, mkdtemp, rm, appendFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { loadavg, cpus } from "node:os";
import { containerdImageName, preparedImageAvailable } from "../src/images.ts";
import { nodeForAddress, portConnection, servePort } from "../src/transport.ts";
import { manifests } from "../src/workloads.ts";
const variant = process.argv[2] ?? "before";
const workload = process.argv[3] ?? "single";
if (!["single", "podinfo"].includes(workload))
  throw new Error("Expected single or podinfo workload");
if (!["before", "after"].includes(variant))
  throw new Error("Expected before or after");
const { serverScript } = await import(
  variant === "before" ? "./performance/baseline-guest.ts" : "../src/guest.ts"
);
await mkdir(".cache/performance", { recursive: true });
const dir = await mkdtemp(".cache/performance/run-");
const loadStart = loadavg();
const cpuStart = process.cpuUsage();
const times = {},
  start = performance.now();
const mark = (name) => {
  times[name] = Math.round(performance.now() - start);
  console.log(name, times[name]);
};
let vm, error;
try {
  const module = await loadKernelModule("public/kubernetes.wasm", {
    smp: true,
  });
  const distro =
    variant === "after"
      ? "public/node.erofs"
      : await fetchDistro("alpine", { cacheDir: ".cache" });
  if (variant === "before")
    await createImageFromKwsparse(
      `${dir}/data.img`,
      bundledBoot(module).datadisk,
    );
  const direct = directBackend();
  const net = {
    lookup: (name) => direct.lookup(name),
    close: () => direct.close?.(),
    connect(addr, events) {
      const target = nodeForAddress(addr.host);
      if (target === null) return direct.connect(addr, events);
      const channel = new MessageChannel();
      const port =
        addr.host === "10.43.0.1" && addr.port === 443 ? 6443 : addr.port;
      queueMicrotask(() => {
        if (target !== 0 || !vm) {
          channel.port2.postMessage({
            kind: "close",
            error: "Node unavailable",
          });
          channel.port2.close();
        } else
          vm.connect(port)
            .then((socket) => servePort(channel.port2, socket))
            .catch((error) => {
              channel.port2.postMessage({
                kind: "close",
                error: String(error),
              });
              channel.port2.close();
            });
      });
      return portConnection(channel.port1, events);
    },
  };
  vm = await createKernel({
    kernel: module,
    distro,
    memoryMiB: 2048,
    cpus: 2,
    net,
    disks: [
      await openDisk(
        variant === "after" ? "public/node-data.img" : `${dir}/data.img`,
        { snapshot: variant === "after" },
      ),
    ],
  });
  const run = async (script) => {
    const r = await vm.exec("/bin/sh", ["-c", script], { user: "root" });
    if (r.exitCode !== 0) throw new Error(r.stderr || r.stdout);
    return r.stdout;
  };
  vm.output.pipeTo(new WritableStream({ write() {} })).catch(() => {});
  await run(
    "hostname control-1; ip addr add 10.77.0.1/32 dev lo; mkdir -p /opt/browser-kube",
  );
  if (variant === "before") {
    const mount = await vm.mount(
      "/opt/browser-kube",
      new MemoryFs({ k3s: await readFile("public/k3s-arm64") }),
      { readOnly: true },
    );
    await run(
      "cp /opt/browser-kube/k3s /usr/local/bin/k3s && chmod +x /usr/local/bin/k3s",
    );
    await mount.unmount();
  }
  mark("linuxReady");
  await run(serverScript);
  const wait = async (script, timeout = 600000) => {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const r = await vm.exec("/bin/sh", ["-c", script], { user: "root" });
      if (r.exitCode === 0) return r.stdout;
      await new Promise((r) => setTimeout(r, 3000));
    }
    throw new Error(
      `Timeout ${script}\n${await run("tail -c 4000 /tmp/k3s.log")}`,
    );
  };
  await wait(
    "test -f /var/lib/rancher/k3s/server/node-token && k3s kubectl get --raw=/readyz",
  );
  mark("apiReady");
  await wait("k3s ctr version");
  await run(
    "k3s kubectl proxy --address=127.0.0.1 --accept-hosts='.*' --port=8001 >/tmp/proxy.log 2>&1 &",
  );
  const waitPods = async (namespace, names) => {
    const end = Date.now() + 600000;
    let previous = "";
    while (Date.now() < end) {
      try {
        const response = await vm.fetch(
          `http://localhost:8001/api/v1/namespaces/${namespace}/pods`,
        );
        if (response.status !== 200)
          throw new Error(`Pods HTTP ${response.status}`);
        const data = await response.json();
        const summary = JSON.stringify(
          data.items.map((p) => ({
            name: p.metadata.name,
            phase: p.status.phase,
            ready:
              p.status.conditions?.some(
                (c) => c.type === "Ready" && c.status === "True",
              ) ?? false,
            reason: p.status.containerStatuses?.find((c) => c.state?.waiting)
              ?.state.waiting.reason,
          })),
        );
        if (summary !== previous) {
          console.log("Pods", summary);
          previous = summary;
        }
        if (
          names.every((name) =>
            data.items.some(
              (p) =>
                p.metadata.name === name &&
                p.status.conditions?.some(
                  (c) => c.type === "Ready" && c.status === "True",
                ),
            ),
          )
        )
          return;
      } catch (error) {
        console.log("Waiting for pods", String(error));
      }
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
    throw new Error(`Pods not ready: ${previous}`);
  };
  const loaded = new Set();
  const prepareImage = async (name) => {
    if (loaded.has(name)) return;
    loaded.add(name);
    console.log("Preparing image", name);
    if (variant === "after") {
      const check = await run(
        `k3s ctr images check name==${containerdImageName(name)}`,
      );
      console.log(check);
      if (!preparedImageAvailable(name, check))
        throw new Error(`Missing unpacked image ${name}`);
      return;
    }
    await run("mkdir -p /opt/images");
    const mount = await vm.mount(
      "/opt/images",
      new MemoryFs({
        "image.tar": await readFile(`public/images/${name}.tar`),
      }),
      { readOnly: true },
    );
    try {
      await run("k3s ctr images import /opt/images/image.tar");
    } finally {
      await mount.unmount();
    }
  };
  if (workload === "single") {
    for (const [app, names] of [
      ["headlamp", ["pause", "headlamp"]],
      ["prometheus", ["prometheus", "kubeStateMetrics"]],
      ["grafana", ["grafana"]],
    ]) {
      for (const name of names) await prepareImage(name);
      const result = await vm.exec("k3s", ["kubectl", "apply", "-f", "-"], {
        user: "root",
        input: manifests("benchmark", 1, app, false),
      });
      if (result.exitCode !== 0) throw new Error(result.stderr);
      mark(app + "Applied");
    }
    mark("imagesReady");
    await waitPods("browser-demo", [
      "headlamp",
      "prometheus",
      "grafana",
      "state-metrics",
    ]);
    for (const [port, path] of [
      [4466, "/apps/benchmark/headlamp/"],
      [9090, "/apps/benchmark/prometheus/-/ready"],
      [3000, "/apps/benchmark/grafana/api/health"],
    ]) {
      const response = await vm.fetch(`http://localhost:${port}${path}`);
      if (response.status !== 200)
        throw new Error(`${path}: HTTP ${response.status}`);
      const body = await response.text();
      if (port === 3000 && JSON.parse(body).database !== "ok")
        throw new Error("Grafana database unhealthy");
    }
    const metrics = await vm
      .fetch("http://localhost:8081/metrics")
      .then((response) => {
        if (response.status !== 200)
          throw new Error(`kube-state-metrics HTTP ${response.status}`);
        return response.text();
      });
    if (!metrics.includes("kube_node_info{") || !metrics.includes("control-1"))
      throw new Error("Observability has no real node metrics");
  } else {
    for (const name of ["pause", "podinfo"]) await prepareImage(name);
    mark("imagesReady");
    await run("k3s kubectl create serviceaccount benchmark");
    const manifest = `apiVersion: v1\nkind: Pod\nmetadata:\n  name: benchmark\nspec:\n  hostNetwork: true\n  serviceAccountName: benchmark\n  containers:\n    - name: podinfo\n      image: ghcr.io/stefanprodan/podinfo:6.17.0\n      imagePullPolicy: Never\n      readinessProbe:\n        httpGet:\n          path: /readyz\n          port: 9898\n        periodSeconds: 1\n        timeoutSeconds: 3\n`;
    const result = await vm.exec("k3s", ["kubectl", "apply", "-f", "-"], {
      user: "root",
      input: manifest,
    });
    if (result.exitCode !== 0) throw new Error(result.stderr);
    await waitPods("default", ["benchmark"]);
    const response = await vm.fetch("http://localhost:9898/healthz");
    if (response.status !== 200)
      throw new Error(`podinfo health ${response.status}`);
    const health = await response.json();
    if (health.status !== "OK")
      throw new Error(`Unexpected health ${JSON.stringify(health)}`);
  }
  mark("applicationReady");
} catch (e) {
  error = String(e);
  console.error(e);
} finally {
  await vm?.stop();
  await rm(dir, { recursive: true, force: true });
}
await appendFile(
  ".cache/performance/startup.jsonl",
  JSON.stringify({
    variant,
    workload,
    batch: process.env.PERF_BATCH ?? "probe",
    round: process.env.PERF_ROUND ?? null,
    times,
    error: error ?? null,
    load: loadavg(),
    loadStart,
    cpu: process.cpuUsage(cpuStart),
    peakRssKiB: process.resourceUsage().maxRSS,
    cpus: cpus().length,
    date: new Date().toISOString(),
  }) + "\n",
);
process.exit(error ? 1 : 0);

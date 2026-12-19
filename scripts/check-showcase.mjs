// One VM verifies the bundled chart and metrics without importing the full demo.
import {
  createKernel,
  loadKernelModule,
  directBackend,
  MemoryFs,
  bundledBoot,
  createImageFromKwsparse,
  openDisk,
} from "unkernel/node";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { portConnection, servePort, nodeForAddress } from "../src/transport.ts";
import { serverScript } from "../src/guest.ts";
import { stateMetricsManifest } from "../src/metrics.ts";
import { GraphList, resourceEdges } from "../src/resource-graph.ts";
const directory = await mkdtemp(".cache/showcase-");
let vm;
async function run(script, input) {
  const result = await vm.exec("/bin/sh", ["-c", script], {
    user: "root",
    input,
  });
  if (result.exitCode !== 0)
    throw new Error(`${script}: ${result.stderr}\n${result.stdout}`);
  return result.stdout;
}
async function wait(check, label, ms = 180000) {
  const deadline = Date.now() + ms;
  let last;
  while (Date.now() < deadline) {
    try {
      const value = await check();
      if (value) {
        console.log("PASS", label);
        return value;
      }
    } catch (error) {
      last = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
  throw new Error(`Timeout: ${label}: ${last}`);
}
process.once("SIGTERM", () => {
  void vm
    ?.stop()
    .finally(() => rm(directory, { recursive: true, force: true }))
    .finally(() => process.exit(143));
});
try {
  const module = await loadKernelModule("public/kubernetes.wasm", {
    smp: true,
  });
  const disk = `${directory}/node.img`;
  await createImageFromKwsparse(disk, bundledBoot(module).datadisk);
  const direct = directBackend();
  const net = {
    lookup: (name) => direct.lookup(name),
    close: () => direct.close?.(),
    connect(addr, events) {
      if (nodeForAddress(addr.host) === null)
        return direct.connect(addr, events);
      const channel = new MessageChannel();
      const port =
        addr.host === "10.43.0.1" && addr.port === 443 ? 6443 : addr.port;
      vm.connect(port)
        .then((sock) => servePort(channel.port2, sock))
        .catch((error) => {
          channel.port2.postMessage({ kind: "close", error: String(error) });
          channel.port2.close();
        });
      return portConnection(channel.port1, events);
    },
  };
  vm = await createKernel({
    kernel: module,
    distro: "public/alpine.erofs",
    memoryMiB: 2048,
    cpus: 2,
    net,
    disks: [await openDisk(disk)],
  });
  vm.output.pipeTo(new WritableStream({ write() {} })).catch(() => {});
  await run(
    "hostname control-1; ip addr add 10.77.0.1/32 dev lo; mkdir -p /opt/browser-kube /opt/images",
  );
  await vm.mount(
    "/opt/browser-kube",
    new MemoryFs({
      k3s: await readFile("public/k3s-arm64"),
      helm: await readFile("public/helm-arm64"),
      "chart.tgz": await readFile("public/charts/browser-podinfo-0.1.0.tgz"),
    }),
    { readOnly: true },
  );
  await run(
    "cp /opt/browser-kube/k3s /usr/local/bin/k3s; cp /opt/browser-kube/helm /usr/local/bin/helm; chmod +x /usr/local/bin/k3s /usr/local/bin/helm",
  );
  await run(serverScript);
  await wait(
    async () => (await run("k3s kubectl get --raw=/readyz")).includes("ok"),
    "Kubernetes API ready",
    480000,
  );
  await wait(
    async () => (await run("k3s ctr version")).includes("Server:"),
    "containerd ready",
  );
  for (const name of ["pause", "podinfo", "kubeStateMetrics"]) {
    const mount = await vm.mount(
      "/opt/images",
      new MemoryFs({
        "image.tar": await readFile(`public/images/${name}.tar`),
      }),
      { readOnly: true },
    );
    try {
      await run("k3s ctr images import /opt/images/image.tar");
      console.log("PASS image", name);
    } finally {
      await mount.unmount();
    }
  }
  await run(
    "KUBECONFIG=/etc/rancher/k3s/k3s.yaml helm upgrade --install podinfo /opt/browser-kube/chart.tgz --namespace podinfo-demo --create-namespace",
  );
  await run("k3s kubectl create namespace browser-demo");
  await run("k3s kubectl apply -f -", stateMetricsManifest());
  await wait(
    async () => {
      const data = JSON.parse(await run("k3s kubectl get pods -A -o json"));
      if (
        !data.items.every((p) =>
          p.status.conditions?.some(
            (c) => c.type === "Ready" && c.status === "True",
          ),
        )
      ) {
        console.log(
          "PODS",
          data.items.map((p) => [
            p.metadata.name,
            p.status.containerStatuses?.map((c) => c.state),
          ]),
        );
        return false;
      }
      return data.items.length === 2;
    },
    "Podinfo and kube-state-metrics ready",
    240000,
  );
  const response = await vm.fetch("http://localhost:9898/", {
    headers: { Accept: "application/json" },
  });
  const body = await response.text();
  if (response.status !== 200 || !body.includes("hostname"))
    throw new Error(`Podinfo response ${response.status}: ${body}`);
  console.log("PASS Podinfo HTTP response", body.slice(0, 160));
  await wait(async () => {
    const response = await vm.fetch("http://localhost:8081/metrics");
    const body = await response.text();
    return (
      response.status === 200 &&
      body.includes("kube_node_status_condition{") &&
      body.includes("kube_pod_status_ready{") &&
      body.includes("kube_deployment_status_replicas_available{")
    );
  }, "real node, pod and deployment metric series");
  const graph = [];
  for (const [resource, kind] of [
    ["deployments", "Deployment"],
    ["replicasets", "ReplicaSet"],
    ["pods", "Pod"],
    ["services", "Service"],
  ]) {
    const data = JSON.parse(
      await run(`k3s kubectl -n podinfo-demo get ${resource} -o json`),
    );
    graph.push(
      ...GraphList.parse(data).items.map((item) => ({ ...item, kind })),
    );
  }
  const edges = resourceEdges(graph);
  if (
    edges.filter((e) => e.relation === "owns").length !== 2 ||
    !edges.some((e) => e.relation === "selects") ||
    !edges.some((e) => e.to === "node:control-1")
  )
    throw new Error(`Invalid resource relationships: ${JSON.stringify(edges)}`);
  console.log("PASS live Kubernetes ownership, selectors and placement");
} catch (error) {
  if (vm) {
    try {
      console.error(
        await run(
          "k3s kubectl get pods -A -o wide; k3s kubectl logs -n browser-demo state-metrics --tail=30; tail -25 /tmp/k3s.log",
        ),
      );
    } catch {}
  }
  throw error;
} finally {
  await vm?.stop();
  await rm(directory, { recursive: true, force: true });
}

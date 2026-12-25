import {
  createKernel,
  loadKernelModule,
  fetchDistro,
  directBackend,
  MemoryFs,
  bundledBoot,
  createImageFromKwsparse,
  openDisk,
} from "unkernel/node";
import { readFile, copyFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { portConnection, servePort, nodeForAddress } from "../src/transport.ts";
import {
  nodeImages,
  imageImportScript,
  preparedImageAvailable,
} from "../src/images.ts";
import { manifests } from "../src/workloads.ts";
import { serverScript, agentScript } from "../src/guest.ts";
const nodes = [];
const preparedBase = process.env.PREPARED_BASE_URL
  ? new URL(process.env.PREPARED_BASE_URL.replace(/\/?$/, "/"))
  : undefined;
if (preparedBase && !["http:", "https:"].includes(preparedBase.protocol))
  throw new Error("Prepared base must use HTTP or HTTPS");
const prepared =
  process.env.PREPARED_NODES === "1" || preparedBase !== undefined;
const kernelPath = "public/kubernetes.wasm";
const module = await loadKernelModule(kernelPath, { smp: true });
const distro = preparedBase
  ? {
      kind: "http",
      url: new URL("node.erofs", preparedBase).href,
      readOnly: true,
    }
  : prepared
    ? "public/node.erofs"
    : await fetchDistro("alpine", { cacheDir: ".cache" });
// Keep prepared browser artifacts unchanged.
await mkdir(".cache/integration", { recursive: true });
const testDir = await mkdtemp(".cache/integration/run-");
const files = prepared
  ? undefined
  : new MemoryFs({ k3s: await readFile("public/k3s-arm64") });
let failed = false;
async function run(index, script) {
  const r = await nodes[index].exec("/bin/sh", ["-c", script], {
    user: "root",
  });
  if (r.exitCode !== 0)
    throw new Error(`node ${index}: ${script}\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
}
async function wait(check, label, ms = 300000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const value = await check();
      if (value) {
        console.log("PASS", label, value);
        return value;
      }
    } catch (e) {
      console.log("WAIT", label, String(e).slice(0, 400));
    }
    await new Promise((r) => setTimeout(r, 5000));
  }
  throw new Error(`Timeout: ${label}`);
}
try {
  for (let i = 0; i < 2; i++) {
    const disk = `${testDir}/node-${i}.img`;
    if (!prepared)
      await createImageFromKwsparse(disk, bundledBoot(module).datadisk);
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
        const peer = nodes[target];
        if (peer)
          peer
            .connect(port)
            .then((sock) => servePort(channel.port2, sock))
            .catch((e) => {
              channel.port2.postMessage({ kind: "close", error: String(e) });
              channel.port2.close();
            });
        else
          queueMicrotask(() => {
            channel.port2.postMessage({
              kind: "close",
              error: "Node unavailable",
            });
            channel.port2.close();
          });
        return portConnection(channel.port1, events);
      },
    };
    const vm = await createKernel({
      kernel: module,
      distro,
      memoryMiB: 2048,
      cpus: 2,
      net,
      disks: [
        preparedBase
          ? { kind: "http", url: new URL("node-data.img", preparedBase).href }
          : await openDisk(prepared ? "public/node-data.img" : disk, {
              snapshot: prepared,
            }),
      ],
      log: (s) => console.log(`NODE${i}`, s),
    });
    nodes.push(vm);
    vm.output.pipeTo(
      new WritableStream({
        write: (b) =>
          process.stdout.write(`NODE${i} ${new TextDecoder().decode(b)}`),
      }),
    );
    vm.exited.then((e) => console.log("EXIT", i, e));
    console.log(
      await run(
        i,
        `hostname ${i ? "worker-1" : "control-1"}; ip addr add 10.77.0.${i + 1}/32 dev lo; cat /sys/fs/cgroup/cgroup.controllers; mkdir -p /opt/browser-kube`,
      ),
    );
    if (!prepared) {
      await vm.mount("/opt/browser-kube", files, { readOnly: true });
      await run(
        i,
        "cp /opt/browser-kube/k3s /usr/local/bin/k3s; chmod +x /usr/local/bin/k3s",
      );
    }
  }
  if (prepared) {
    for (const i of [0, 1])
      await run(
        i,
        "test ! -e /data/k3s/server && test ! -e /data/k3s/agent/client-kubelet.crt",
      );
    await run(0, "printf control > /data/browser-kube-isolation");
    await run(
      1,
      "test ! -e /data/browser-kube-isolation && printf worker > /data/browser-kube-isolation",
    );
    if ((await run(0, "cat /data/browser-kube-isolation")) !== "control")
      throw new Error("Nodes share writable disk state");
    console.log("PASS clean identities and independent writable node overlays");
  }
  console.log("PASS Linux nodes booted with Kubernetes cgroups");
  await run(0, serverScript);
  const tail = await nodes[0].spawn("tail", ["-F", "/tmp/k3s.log"], {
    user: "root",
  });
  tail.output.pipeTo(
    new WritableStream({
      write: (b) => process.stdout.write(new TextDecoder().decode(b)),
    }),
  );
  await wait(
    async () => {
      const r = await nodes[0].exec(
        "k3s",
        ["kubectl", "get", "--raw=/readyz"],
        { user: "root" },
      );
      if (r.exitCode !== 0) console.log("API WAIT", r.stderr.slice(-300));
      return r.exitCode === 0 && r.stdout.includes("ok");
    },
    "API ready",
    600000,
  );
  const token = (
    await run(0, "cat /var/lib/rancher/k3s/server/node-token")
  ).trim();
  await run(1, agentScript(1, token));
  const workerTail = await nodes[1].spawn("tail", ["-F", "/tmp/k3s.log"], {
    user: "root",
  });
  workerTail.output
    .pipeTo(
      new WritableStream({
        write: (b) =>
          process.stdout.write(`WORKER ${new TextDecoder().decode(b)}`),
      }),
    )
    .catch(console.error);
  await wait(
    async () => {
      const output = await run(0, "k3s kubectl get nodes -o json");
      const data = JSON.parse(output);
      console.log(
        "NODE STATUS",
        JSON.stringify(
          data.items.map((n) => [n.metadata.name, n.status.conditions]),
        ),
      );
      return (
        data.items.length === 2 &&
        data.items.every((n) =>
          n.status.conditions.some(
            (c) => c.type === "Ready" && c.status === "True",
          ),
        ) &&
        data.items.map((n) => n.metadata.name).join(",")
      );
    },
    "two Ready nodes",
    600000,
  );
  for (let i = 0; i < nodes.length; i++) {
    await wait(
      async () => {
        const r = await nodes[i].exec("k3s", ["ctr", "version"], {
          user: "root",
        });
        return r.exitCode === 0 && r.stdout.includes("Server:");
      },
      `node ${i} containerd ready`,
      600000,
    );
    const checked = prepared ? await run(i, "k3s ctr images check") : undefined;
    for (const name of nodeImages(i, nodes.length)) {
      if (checked !== undefined) {
        if (!preparedImageAvailable(name, checked))
          throw new Error(`Missing prepared image ${name} on node ${i}`);
        console.log("PREPARED", i, name);
        continue;
      }
      console.log("IMPORT", i, name);
      const archive =
        name === "guestbook"
          ? "public/guestbook.tar"
          : `public/images/${name}.tar`;
      const fs = new MemoryFs({ "image.tar": await readFile(archive) });
      await run(i, "mkdir -p /opt/images");
      const mount = await nodes[i].mount("/opt/images", fs, { readOnly: true });
      try {
        console.log(await run(i, imageImportScript("/opt/images/image.tar")));
      } finally {
        await mount.unmount();
      }
    }
  }
  await nodes[0]
    .exec("k3s", ["kubectl", "apply", "-f", "-"], {
      user: "root",
      input: manifests("integration", 2),
    })
    .then((r) => {
      if (r.exitCode !== 0) throw new Error(r.stderr);
      console.log(r.stdout);
    });
  await wait(
    async () => {
      const data = JSON.parse(
        await run(0, "k3s kubectl -n browser-demo get pods -o json"),
      );
      console.log(
        JSON.stringify(
          data.items.map((p) => [
            p.metadata.name,
            p.status.phase,
            p.status.containerStatuses?.map((c) => ({
              state: c.state,
              ready: c.ready,
              restarts: c.restartCount,
            })),
            p.status.conditions?.filter((c) => c.type === "Ready"),
          ]),
        ),
      );
      return (
        data.items.length === 6 &&
        data.items.every((p) =>
          p.status.conditions?.some(
            (c) => c.type === "Ready" && c.status === "True",
          ),
        )
      );
    },
    "all six demo pods Ready",
    900000,
  );
  const base = "http://localhost:8080/apps/integration/demo";
  const posted = await nodes[1].fetch(`${base}/api/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ body: "Verified in real browser Linux" }),
  });
  if (posted.status !== 200) throw new Error(await posted.text());
  const messages = await nodes[1]
    .fetch(`${base}/api/messages`)
    .then((r) => r.json());
  if (!messages.some((m) => m.body === "Verified in real browser Linux"))
    throw new Error("PostgreSQL did not retain message");
  console.log("PASS guestbook PostgreSQL write/read");
  for (const [port, path] of [
    [4466, "/apps/integration/headlamp/"],
    [9090, "/apps/integration/prometheus/-/ready"],
    [3000, "/apps/integration/grafana/api/health"],
  ]) {
    const r = await nodes[0].fetch(`http://localhost:${port}${path}`);
    if (r.status !== 200)
      throw new Error(`${path}: ${r.status} ${await r.text()}`);
    console.log("PASS HTTP", port, path, r.status);
  }
  console.log("PASS integration complete");
} catch (e) {
  failed = true;
  console.error(e);
  for (let i = 0; i < nodes.length; i++)
    try {
      console.error(
        "DIAGNOSTICS",
        i,
        await run(
          i,
          "tail -70 /tmp/k3s.log; k3s kubectl get pods -A -o wide 2>/dev/null; k3s kubectl -n browser-demo get events --sort-by=.lastTimestamp 2>/dev/null | tail -25",
        ),
      );
    } catch (e) {
      console.error(e);
    }
} finally {
  for (const vm of nodes) await vm.stop();
  await rm(testDir, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
}

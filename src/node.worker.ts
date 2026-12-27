import { sitePath, basePath } from "./site-path.ts";
import { kernelPath, unkernelPath } from "./runtime-paths.ts";
import { serveWebSocket } from "./websocket.ts";
import type { KernelHandle, Pty, NetBackend } from "unkernel/web";
import {
  containerdImageName,
  imageImportScript,
  preparedImageAvailable,
} from "./images.ts";
import { Command, type Result } from "./protocol.ts";
import { nodeForAddress, portConnection, servePort } from "./transport.ts";
import { deploymentCommand, type DeploymentOperation } from "./deployment.ts";
import { GuestHttp } from "./guest-http.ts";
const sdkReady: Promise<typeof import("unkernel/web")> = import(
  new URL(`${unkernelPath}/web.mjs`, self.location.origin).href
);
let vm: KernelHandle | undefined, terminal: Pty | undefined;
let http: GuestHttp | undefined;
let helmReady: Promise<void> | undefined;
let deploymentQueue: Promise<void> = Promise.resolve();
const send = (r: Result, transfer: Transferable[] = []) =>
  self.postMessage(r, { transfer });
const log = (text: string) => send({ kind: "log", text: `${text}\n` });
const stream = (text: string) => send({ kind: "log", text });
async function download(path: string): Promise<Uint8Array> {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(sitePath(path), {
        cache: "default",
        signal: AbortSignal.timeout(180000),
      });
      if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
      return await response.bytes();
    } catch (error) {
      if (attempt === 2) throw error;
      log(`Retrying ${path}: ${String(error)}`);
      await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
    }
  }
}
async function installHelm() {
  if (!vm) throw new Error("Node has not booted");
  const sdk = await sdkReady;
  log("Installing Helm on the control plane");
  await vm.exec("mkdir", ["-p", "/opt/helm"], { user: "root" });
  const mount = await vm.mount(
    "/opt/helm",
    new sdk.MemoryFs({ helm: await download("/helm-arm64") }),
    { readOnly: true },
  );
  try {
    const result = await vm.exec(
      "/bin/sh",
      [
        "-c",
        "cp /opt/helm/helm /usr/local/bin/helm && chmod +x /usr/local/bin/helm",
      ],
      { user: "root" },
    );
    if (result.exitCode !== 0) throw new Error(result.stderr || result.stdout);
  } finally {
    await mount.unmount();
  }
}
async function runDeployment(operation: DeploymentOperation) {
  if (!vm) throw new Error("Node has not booted");
  if (operation.kind !== "manifest") {
    helmReady ??= installHelm().catch((error) => {
      helmReady = undefined;
      throw error;
    });
    await helmReady;
  }
  const sdk = await sdkReady;
  const source =
    operation.kind === "helm" ? operation.config.source : undefined;
  const archive =
    source?.kind === "archive"
      ? source.bytes
      : source?.kind === "headlamp"
        ? await download("/charts/browser-headlamp-0.1.0.tgz")
        : undefined;
  const invoke = () => {
    if (!vm) throw new Error("Node has not booted");
    const { command, args, input } = deploymentCommand(operation);
    return vm.exec(command, args, {
      user: "root",
      ...(input !== undefined ? { input } : {}),
    });
  };
  if (!archive) return invoke();
  await vm.exec("mkdir", ["-p", "/opt/chart"], { user: "root" });
  const mount = await vm.mount(
    "/opt/chart",
    new sdk.MemoryFs({ "chart.tgz": archive }),
    { readOnly: true },
  );
  try {
    return await invoke();
  } finally {
    await mount.unmount();
  }
}
self.onmessage = async ({ data }: MessageEvent<unknown>) => {
  const parsed = Command.safeParse(data);
  if (!parsed.success) {
    log(`Invalid worker command: ${parsed.error.message}`);
    return;
  }
  const cmd = parsed.data;
  if (cmd.kind === "ping") {
    send({ kind: "pong", sequence: cmd.sequence });
    return;
  }
  try {
    const sdk = await sdkReady;
    switch (cmd.kind) {
      case "deploy": {
        const pending = deploymentQueue.then(() =>
          runDeployment(cmd.operation),
        );
        deploymentQueue = pending.then(
          () => {},
          () => {},
        );
        const result = await pending;
        send({ kind: "result", id: cmd.id, ...result });
        break;
      }
      case "boot": {
        log("Preparing Linux and the node data disk");
        const internet = sdk.wispBackend([cmd.relay]);
        const backend: NetBackend = {
          lookup: (name) => internet.lookup(name),
          close: () => internet.close?.(),
          connect(addr, events) {
            const target = nodeForAddress(addr.host);
            if (target === null) return internet.connect(addr, events);
            const ch = new MessageChannel();
            const guestPort =
              addr.host === "10.43.0.1" && addr.port === 443 ? 6443 : addr.port;
            send({ kind: "route", target, guestPort, port: ch.port2 }, [
              ch.port2,
            ]);
            return portConnection(ch.port1, events);
          },
        };
        // Kubernetes needs the SMP cgroup controllers even with one guest CPU.
        const module = await sdk.loadKernelModule(kernelPath, {
          smp: true,
          fetch: { cache: "default" },
        });
        vm = await sdk.createKernel({
          kernel: module,
          distro: sitePath("/node.erofs"),
          memoryMiB: cmd.memory,
          cpus: cmd.cpus,
          net: backend,
          disks: [
            basePath === "/"
              ? {
                  kind: "http",
                  url: new URL(sitePath("/node-data.img"), self.location.origin)
                    .href,
                  persist: `${cmd.diskName}-v1`,
                  prefetch: false,
                }
              : {
                  kind: "data",
                  template: "bundled",
                  name: cmd.diskName,
                  version: "v1",
                  size: 8 * 1024 ** 3,
                },
          ],
          log,
        });
        const kernel = vm;
        http = new GuestHttp({
          connect: (port, options) => kernel.connect(port, options),
          fetch: sdk.fetchOver,
        });
        vm.output
          .pipeTo(
            new WritableStream({
              write: (bytes) => stream(new TextDecoder().decode(bytes)),
            }),
          )
          .catch((e) => log(String(e)));
        vm.exited.then((e) =>
          send({ kind: "exit", reason: `${e.kind}: ${e.reason ?? e.code}` }),
        );
        const r = await vm.exec(
          "/bin/sh",
          [
            "-c",
            `hostname ${cmd.node === 0 ? "control-1" : `worker-${cmd.node}`}; ip addr add 10.77.0.${cmd.node + 1}/32 dev lo; mkdir -p /opt/browser-kube; cat /sys/fs/cgroup/cgroup.controllers`,
          ],
          { user: "root" },
        );
        if (r.exitCode !== 0) throw new Error(r.stderr);
        if (!r.stdout.includes("cpu") || !r.stdout.includes("memory"))
          throw new Error(
            "The kernel must provide cpu and memory cgroups. Rebuild the Kubernetes kernel.",
          );
        log(`cgroup controllers: ${r.stdout}`);
        send({ kind: "booted", id: cmd.id });
        break;
      }
      case "follow": {
        if (!vm) throw new Error("Node has not booted");
        const tail = await vm.spawn("tail", ["-F", "/tmp/k3s.log"], {
          user: "root",
        });
        const decoder = new TextDecoder();
        tail.output
          .pipeTo(
            new WritableStream({
              write: (bytes) => stream(decoder.decode(bytes, { stream: true })),
            }),
          )
          .catch((e) => log(String(e)));
        break;
      }
      case "stop":
        await vm?.stop();
        self.close();
        break;
      case "image": {
        send({ kind: "image-progress", id: cmd.id, phase: "import" });
        if (!vm) throw new Error("Node has not booted");
        // The base contains already-unpacked snapshots. Verify the tag in the
        // running containerd before skipping import, so custom/deleted images retry normally.
        const existing = await vm.exec(
          "k3s",
          ["ctr", "images", "check", "name==" + containerdImageName(cmd.name)],
          { user: "root" },
        );
        if (
          existing.exitCode === 0 &&
          preparedImageAvailable(cmd.name, existing.stdout)
        ) {
          send({
            kind: "result",
            id: cmd.id,
            exitCode: 0,
            stdout: "Image ready in node base",
            signal: null,
            stderr: "",
          });
          break;
        }
        send({ kind: "image-progress", id: cmd.id, phase: "download" });
        const fs = new sdk.MemoryFs({
          "guestbook.tar": await download(
            cmd.name === "guestbook"
              ? "/guestbook.tar"
              : `/images/${cmd.name}.tar`,
          ),
        });
        await vm.exec("mkdir", ["-p", "/opt/images"], { user: "root" });
        const mount = await vm.mount("/opt/images", fs, { readOnly: true });
        let result;
        try {
          send({ kind: "image-progress", id: cmd.id, phase: "import" });
          log(`Importing ${cmd.name} into containerd`);
          result = await vm.exec(
            "/bin/sh",
            ["-c", imageImportScript("/opt/images/guestbook.tar")],
            { user: "root" },
          );
        } finally {
          await mount.unmount();
        }
        send({ kind: "result", id: cmd.id, ...result });
        break;
      }
      case "archive": {
        if (!vm) throw new Error("Node has not booted");
        await vm.exec("mkdir", ["-p", "/opt/images"], { user: "root" });
        const mount = await vm.mount(
          "/opt/images",
          new sdk.MemoryFs({ "image.tar": cmd.bytes }),
          { readOnly: true },
        );
        let result;
        try {
          result = await vm.exec(
            "k3s",
            ["ctr", "images", "import", "/opt/images/image.tar"],
            { user: "root" },
          );
        } finally {
          await mount.unmount();
        }
        send({ kind: "result", id: cmd.id, ...result });
        break;
      }
      case "exec": {
        if (!vm) throw new Error("Node has not booted");
        const r = await vm.exec("/bin/sh", ["-c", cmd.script], {
          user: "root",
        });
        send({ kind: "result", id: cmd.id, ...r });
        break;
      }
      case "terminal": {
        if (!vm) throw new Error("Node has not booted");
        await terminal?.close();
        terminal = await vm.spawn("/bin/sh", ["-l"], {
          user: "root",
          env: { TERM: "xterm-256color", COLORTERM: "truecolor" },
          cols: cmd.cols,
          rows: cmd.rows,
        });
        terminal.output
          .pipeTo(
            new WritableStream({
              write: (bytes) =>
                send({ kind: "output", bytes: new Uint8Array(bytes) }),
            }),
          )
          .catch((e) => log(String(e)));
        send({ kind: "terminal-open", id: cmd.id });
        break;
      }
      case "input":
        await terminal?.write(cmd.text);
        break;
      case "resize":
        terminal?.resize(cmd.cols, cmd.rows);
        break;
      case "accept": {
        if (!vm) {
          cmd.port.postMessage({
            kind: "close",
            error: "Target node is not running",
          });
          cmd.port.close();
          break;
        }
        try {
          await servePort(cmd.port, await vm.connect(cmd.guestPort));
        } catch (e) {
          cmd.port.postMessage({ kind: "close", error: String(e) });
          cmd.port.close();
        }
        break;
      }
      case "socket": {
        if (!vm) throw new Error("Node has not booted");
        try {
          const socket = await vm.connect(cmd.guestPort);
          void serveWebSocket(
            cmd.port,
            socket,
            `http://localhost:${cmd.guestPort}${cmd.url}`,
            cmd.protocols,
          );
        } catch (error) {
          cmd.port.postMessage({ kind: "error", error: String(error) });
          cmd.port.postMessage({
            kind: "close",
            code: 1006,
            reason: "Node connection failed",
            clean: false,
          });
          cmd.port.close();
        }
        break;
      }
      case "fetch": {
        if (!http) throw new Error("Node has not booted");
        const r = await http.fetch(`http://localhost:${cmd.port}${cmd.url}`, {
          method: cmd.method,
          headers: cmd.headers,
          ...(cmd.body ? { body: cmd.body } : {}),
          signal: AbortSignal.timeout(120000),
        });
        send({
          kind: "http",
          id: cmd.id,
          status: r.status,
          headers: Object.fromEntries(r.headers),
          body: await r.bytes(),
        });
        break;
      }
    }
  } catch (e) {
    if ("id" in cmd) send({ kind: "error", id: cmd.id, error: String(e) });
    else log(String(e));
  }
};

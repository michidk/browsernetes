// Build only immutable binaries and containerd images. Node identities and workloads
// never enter the published filesystem: a fresh ext4 is populated from two allowlisted directories.
import {
  createKernel,
  loadKernelModule,
  fetchDistro,
  MemoryFs,
  bundledBoot,
  createImageFromKwsparse,
  openDisk,
} from "unkernel/node";
import { readFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { relative } from "node:path";
import { spawnSync } from "node:child_process";
import { images } from "../src/images.ts";
import { serverScript } from "../src/guest.ts";
const root = process.cwd();
const docker = (script) => {
  const r = spawnSync(
    "docker",
    [
      "run",
      "--rm",
      "-v",
      `${root}:/work`,
      "browser-kube-node-image:trixie",
      "sh",
      "-ec",
      script,
    ],
    { stdio: "inherit" },
  );
  if (r.status !== 0)
    throw new Error(`Node image tooling failed (${r.status})`);
};
await mkdir(".cache/performance", { recursive: true });
const dir = await mkdtemp(".cache/performance/prepare-");
let vm;
try {
  const distro = relative(
    root,
    await fetchDistro("alpine", { cacheDir: ".cache" }),
  );
  docker(
    `mkdir -p ${dir}/root; fsck.erofs --extract=${dir}/root ${distro}; mkdir -p ${dir}/root/usr/bin; cp public/k3s-arm64 ${dir}/root/usr/bin/k3s; chmod +x ${dir}/root/usr/bin/k3s; ln -sf k3s ${dir}/root/usr/bin/kubectl; mkfs.erofs -L kwroot -T 0 public/node.erofs ${dir}/root`,
  );
  const module = await loadKernelModule("public/kubernetes.wasm", {
    smp: true,
  });
  await createImageFromKwsparse(
    `${dir}/data.img`,
    bundledBoot(module).datadisk,
  );
  vm = await createKernel({
    kernel: module,
    distro: "public/node.erofs",
    memoryMiB: 2048,
    cpus: 2,
    disks: [await openDisk(`${dir}/data.img`)],
  });
  vm.output.pipeTo(new WritableStream({ write() {} })).catch(() => {});
  const run = async (script) => {
    const r = await vm.exec("/bin/sh", ["-c", script], { user: "root" });
    if (r.exitCode) throw new Error(r.stderr || r.stdout);
    return r.stdout;
  };
  await run("hostname control-1; ip addr add 10.77.0.1/32 dev lo");
  await run(serverScript);
  const end = Date.now() + 600000;
  while (true) {
    const r = await vm.exec("/bin/sh", ["-c", "k3s ctr version"], {
      user: "root",
    });
    if (!r.exitCode && r.stdout.includes("Server:")) break;
    if (Date.now() > end) throw new Error("containerd not ready");
    await new Promise((r) => setTimeout(r, 1000));
  }

  for (const name of process.env.NODE_IMAGE_NAMES?.split(",") ??
    Object.keys(images)) {
    console.log("Preparing", name);
    await run("mkdir -p /opt/images");
    const mount = await vm.mount(
      "/opt/images",
      new MemoryFs({
        "image.tar": await readFile(
          name === "guestbook"
            ? "public/guestbook.tar"
            : `public/images/${name}.tar`,
        ),
      }),
      { readOnly: true },
    );
    try {
      await run("k3s ctr images import /opt/images/image.tar");
    } finally {
      await mount.unmount();
    }
  }
  // No pods have been deployed. Shutdown containerd before copying its metadata.
  await run("killall k3s containerd || true; sleep 2; sync");
  await vm.stop();
  vm = undefined;
  docker(
    `mkdir -p ${dir}/clean/k3s/agent; debugfs -R 'rdump /k3s/data ${dir}/clean/k3s' ${dir}/data.img; debugfs -R 'rdump /k3s/agent/containerd ${dir}/clean/k3s/agent' ${dir}/data.img; test -d ${dir}/clean/k3s/data; test -f ${dir}/clean/k3s/agent/containerd/io.containerd.metadata.v1.bolt/meta.db; truncate -s 8G public/node-data.img; mkfs.ext4 -L kwdata -q -F -d ${dir}/clean public/node-data.img; e2fsck -fn public/node-data.img`,
  );
  docker(
    `chown ${process.getuid()}:${process.getgid()} public/node.erofs public/node-data.img`,
  );
  console.log("Prepared public/node.erofs and public/node-data.img");
} finally {
  await vm?.stop();
  docker(`rm -rf ${dir}`);
}

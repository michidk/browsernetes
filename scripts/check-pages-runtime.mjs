import assert from "node:assert/strict";
import { createKernel, loadKernelModule } from "unkernel/node";
const module = await loadKernelModule("public/kubernetes.wasm", { smp: true });
const vm = await createKernel({
  kernel: module,
  distro: new URL("node.erofs", process.env.PAGES_TEST_URL).href,
  memoryMiB: 1024,
  cpus: 2,
});
vm.output.pipeTo(new WritableStream({ write() {} })).catch(() => {});
try {
  const result = await vm.exec(
    "/bin/sh",
    ["-ec", "cat /sys/fs/cgroup/cgroup.controllers; k3s --version"],
    { user: "root" },
  );
  assert.equal(result.exitCode, 0, result.stderr);
  for (const controller of ["cpu", "cpuset", "memory"])
    assert.match(result.stdout, new RegExp(`\\b${controller}\\b`));
  assert.match(result.stdout, /k3s version/);
  assert.equal(vm.stats().cpus, 2);
  console.log(
    "PASS real Linux boot through packed Pages HTTP root, k3s and SMP cgroups",
  );
} finally {
  await vm.stop();
}

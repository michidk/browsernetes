import assert from "node:assert/strict";
import { createKernel, loadKernelModule, MemoryFs } from "unkernel/node";

const module = await loadKernelModule("public/kubernetes.wasm", { smp: true });
for (const cpus of [1, 2]) {
  const controller = new AbortController();
  const vm = await createKernel({
    kernel: module,
    distro: "public/node.erofs",
    memoryMiB: 1024,
    cpus,
    signal: controller.signal,
  });
  const consoleReader = new AbortController();
  vm.output
    .pipeTo(new WritableStream({ write() {} }), {
      signal: consoleReader.signal,
    })
    .catch(() => {});
  try {
    controller.abort(); // The SDK signal must cancel boot, not the running VM.
    const result = await vm.exec(
      "/bin/sh",
      [
        "-ec",
        "cat /sys/fs/cgroup/cgroup.controllers; cat /sys/devices/system/cpu/online; k3s --version",
      ],
      { user: "root" },
    );
    assert.equal(result.exitCode, 0, result.stderr);
    for (const name of ["cpu", "cpuset", "memory"])
      assert.match(result.stdout, new RegExp(`\\b${name}\\b`));
    assert.match(result.stdout, new RegExp(`\n${cpus === 1 ? "0" : "0-1"}\n`));
    assert.equal(vm.stats().cpus, cpus);
    consoleReader.abort(); // A departed vm.output reader must not stop the machine.
    const after = await vm.exec(
      "/bin/sh",
      ["-c", "echo console still writes > /dev/console"],
      { user: "root" },
    );
    assert.equal(after.exitCode, 0, after.stderr);
    const mount = await vm.mount(
      "/mnt/runtime-check",
      new MemoryFs({
        "hello.txt": new TextEncoder().encode("mounted files work"),
      }),
      { readOnly: true },
    );
    try {
      const read = await vm.exec("cat", ["/mnt/runtime-check/hello.txt"], {
        user: "root",
      });
      assert.equal(read.exitCode, 0, read.stderr);
      assert.equal(read.stdout, "mounted files work");
    } finally {
      await mount.unmount();
    }
    const pty = await vm.spawn("/bin/sh", ["-c", "printf 'terminal works'"], {
      user: "root",
    });
    assert.equal(await new Response(pty.output).text(), "terminal works");
    assert.equal((await pty.ended).code, 0);
    console.log(
      `PASS ${cpus} CPU: cgroups, real CPU count, k3s, post-boot abort, console reader leaving, mounted files and PTY`,
    );
  } finally {
    await vm.stop();
  }
}

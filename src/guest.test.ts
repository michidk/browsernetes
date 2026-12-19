import { expect, test } from "bun:test";
import { workerKubeconfigScript } from "./guest.ts";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("worker kubectl config targets the control plane and stays private", async () => {
  const directory = await mkdtemp(join(tmpdir(), "browser-kube-config-"));
  try {
    const config =
      "clusters:\n- cluster:\n    server: https://127.0.0.1:6443\nusers:\n- name: test\n";
    const script = workerKubeconfigScript(config)
      .replaceAll("/etc/rancher/k3s", `${directory}/k3s`)
      .replaceAll("/root/.kube", `${directory}/.kube`);
    const process = Bun.spawn(["sh", "-c", script]);
    expect(await process.exited).toBe(0);
    const file = Bun.file(`${directory}/.kube/config`);
    expect(await file.text()).toBe(config.replace("127.0.0.1", "10.77.0.1"));
    expect((await file.stat()).mode & 0o777).toBe(0o600);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

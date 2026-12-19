import { expect, test } from "bun:test";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { copyRuntimeModules } from "./runtime-assets.ts";

test("runtime copying follows re-exports, dynamic imports and cycles", async () => {
  const dir = await mkdtemp(join(tmpdir(), "kube-runtime-"));
  try {
    const source = join(dir, "source"),
      output = join(dir, "output");
    await mkdir(source);
    await Bun.write(
      join(source, "web.mjs"),
      'export * from "./core.mjs"; import("./extra.mjs");',
    );
    await Bun.write(
      join(source, "core.mjs"),
      'import "./web.mjs"; export const core = 1;',
    );
    await Bun.write(join(source, "extra.mjs"), "export const extra = 2;");
    expect(
      (await copyRuntimeModules(source, output, "web.mjs")).sort(),
    ).toEqual(["core.mjs", "extra.mjs", "web.mjs"]);
    expect(await Bun.file(join(output, "extra.mjs")).text()).toContain(
      "extra = 2",
    );
    await Bun.write(join(source, "extra.mjs"), 'import "./missing.mjs";');
    await expect(
      copyRuntimeModules(source, output, "web.mjs"),
    ).rejects.toThrow();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

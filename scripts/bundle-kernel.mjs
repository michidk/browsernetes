import { copyFile, mkdir } from "node:fs/promises";
import { bundledBoot, loadKernelModule } from "unkernel/node";

const source = "node_modules/unkernel/dist/unkernel.wasm";
const module = await loadKernelModule(source, { smp: true });
if (
  !WebAssembly.Module.imports(module).some(
    (entry) => entry.module === "unkernel" && entry.name === "wasm_cpu_start",
  )
)
  throw new Error("The installed unkernel bundle has no SMP kernel");
for (const [name, value] of Object.entries(bundledBoot(module))) {
  if (!value?.length)
    throw new Error(`The installed kernel is missing ${name}`);
}
await mkdir("public", { recursive: true });
await copyFile(source, "public/kubernetes.wasm");
console.log("Prepared upstream Kubernetes-capable kernel bundle");

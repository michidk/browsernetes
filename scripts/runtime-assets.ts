import { cp, mkdir } from "node:fs/promises";
import { dirname, resolve, relative, sep } from "node:path";

export async function copyRuntimeModules(
  source: string,
  destination: string,
  entry: string,
) {
  const root = resolve(source);
  const visited = new Set<string>();
  const scanner = new Bun.Transpiler({ loader: "js" });
  async function visit(file: string) {
    const path = resolve(root, file);
    if (!path.startsWith(root + sep))
      throw new Error(`Runtime import escapes package: ${file}`);
    const name = relative(root, path);
    if (visited.has(name)) return;
    visited.add(name);
    const text = await Bun.file(path).text();
    await mkdir(dirname(resolve(destination, name)), { recursive: true });
    await cp(path, resolve(destination, name));
    for (const dependency of scanner.scanImports(text)) {
      if (!dependency.path.startsWith("."))
        throw new Error(`Unsupported runtime import: ${dependency.path}`);
      await visit(relative(root, resolve(dirname(path), dependency.path)));
    }
  }
  await visit(entry);
  return [...visited];
}

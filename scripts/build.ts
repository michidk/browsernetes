import { copyRuntimeModules } from "./runtime-assets.ts";
import { runtimeVersion } from "../src/runtime-version.ts";
const basePath = process.env.BROWSER_BASE_PATH ?? "/";
if (!/^\/(?:[a-zA-Z0-9_-]+\/)*$/.test(basePath))
  throw new Error("Invalid base path");
const unkernelPath = `/vendor/unkernel/${runtimeVersion}`;
const kernelPath = `${unkernelPath}/unkernel.wasm`;
import { cp, link, mkdir, rm } from "node:fs/promises";
import { images } from "../src/images.ts";
for (const path of [
  "public/k3s-arm64",
  "public/helm-arm64",
  "public/alpine.erofs",
  "public/node.erofs",
  ...(basePath === "/" ? ["public/node-data.img"] : []),
  ...Object.keys(images).map((name) =>
    name === "guestbook" ? "public/guestbook.tar" : `public/images/${name}.tar`,
  ),
]) {
  if (!(await Bun.file(path).exists()))
    throw new Error(
      `Missing ${path}. Run artifacts, image, images and prepare:nodes before building.`,
    );
}
await mkdir("public/charts", { recursive: true });
for (const name of ["browser-headlamp", "browser-podinfo"]) {
  const chart = Bun.spawn(
    ["tar", "-czf", `public/charts/${name}-0.1.0.tgz`, "-C", "charts", name],
    { stdout: "inherit", stderr: "inherit" },
  );
  if ((await chart.exited) !== 0)
    throw new Error(`${name} chart packaging failed`);
}
const runtimeDir = `public${unkernelPath}`;
await rm("public/vendor/unkernel", { recursive: true, force: true });
const runtimeModules = await copyRuntimeModules(
  "node_modules/unkernel/dist",
  runtimeDir,
  "web.mjs",
);
for (const name of ["LICENSE", "LICENSE-MIT"])
  await cp(`node_modules/unkernel/${name}`, `${runtimeDir}/${name}`);
if (!(await Bun.file("public/kubernetes.wasm").exists()))
  throw new Error("Build the Kubernetes kernel first: bun run kernel");
await cp("public/kubernetes.wasm", `public${kernelPath}`);
await rm("dist", { recursive: true, force: true });
await cp("public", "dist", {
  recursive: true,
  filter: (path) =>
    !path.endsWith(".tar") &&
    !path.endsWith(".img") &&
    !path.endsWith("/kubernetes.wasm"),
});
for await (const path of new Bun.Glob("**/*.{tar,img}").scan("public")) {
  if (basePath !== "/" && path.endsWith(".img")) continue;
  await mkdir(`dist/${path.slice(0, path.lastIndexOf("/") + 1)}`, {
    recursive: true,
  });
  await link(`public/${path}`, `dist/${path}`);
}
const r = await Bun.build({
  entrypoints: [
    "src/main.ts",
    "src/asset-cache.ts",
    "src/packed-assets.ts",
    "src/node.worker.ts",
    "src/node-page.ts",
    "src/scale-page.ts",
  ],
  outdir: "dist/assets",
  target: "browser",
  minify: true,
  sourcemap: "linked",
  naming: "[name].[ext]",
  external: ["/vendor/*"],
  define: { "process.env.BROWSER_BASE_PATH": JSON.stringify(basePath) },
});
const socketBuild = await Bun.build({
  entrypoints: ["src/app-socket.ts"],
  outdir: "dist/assets",
  target: "browser",
  format: "iife",
  define: { "process.env.BROWSER_BASE_PATH": JSON.stringify(basePath) },
  minify: true,
  naming: "[name].[ext]",
});
if (!socketBuild.success)
  throw new AggregateError(socketBuild.logs, "Socket bridge build failed");
if (!r.success) throw new AggregateError(r.logs, "Build failed");
await cp("src/index.html", "dist/index.html");
await cp("src/style.css", "dist/style.css");
await cp("node_modules/@xterm/xterm/css/xterm.css", "dist/xterm.css");
console.log("Built browser-kube in dist/");

const assetManifest: Record<string, string> = {};
for (const path of [
  kernelPath.slice(1),
  "alpine.erofs",
  "node.erofs",
  ...(basePath === "/" ? ["node-data.img"] : []),
  "k3s-arm64",
  "helm-arm64",
  "guestbook.tar",
  ...Object.keys(images)
    .filter((n) => n !== "guestbook")
    .map((n) => `images/${n}.tar`),
  ...runtimeModules.map((path) => `${unkernelPath.slice(1)}/${path}`),
]) {
  const hash = new Bun.CryptoHasher("sha256");
  const reader = Bun.file(`dist/${path}`).stream().getReader();
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      hash.update(next.value);
    }
  } finally {
    reader.releaseLock();
  }
  assetManifest[`/${path}`] = hash.digest("hex");
}
await Bun.write("dist/asset-manifest.json", JSON.stringify(assetManifest));

for (const path of ["index.html", "node.html", "scale.html"]) {
  const html = await Bun.file(`dist/${path}`).text();
  await Bun.write(
    `dist/${path}`,
    html
      .replace(/(href|src)="\/(?!\/)/g, `$1="${basePath}`)
      .replace(
        "</head>",
        `<script src="${basePath}isolation.js"></script></head>`,
      ),
  );
}

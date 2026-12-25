import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { packedAssets } from "../src/packed-assets.ts";
import { runtimeVersion } from "../src/runtime-version.ts";
const root = new URL("../dist/", import.meta.url);
const basePath = "/browsernetes/";
const network = async (input: RequestInfo | URL): Promise<Response> => {
  const request = input instanceof Request ? input : new Request(input);
  const path = new URL(request.url).pathname;
  if (!path.startsWith(basePath)) return new Response(null, { status: 404 });
  const file = Bun.file(
    new URL(path.slice(basePath.length) || "index.html", root),
  );
  return (await file.exists())
    ? new Response(file)
    : new Response(null, { status: 404 });
};
// A test-only loopback server exercises the packed site; it is not a preview.
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request) {
    return handler(request);
  },
});
const handler = packedAssets({
  base: new URL(basePath, server.url),
  fetch: network,
});
try {
  const html = await (await fetch(new URL(basePath, server.url))).text();
  if (
    !html.includes("/browsernetes/isolation.js") ||
    !html.includes("/browsernetes/assets/main.js")
  )
    throw new Error("Missing Pages base paths");
  const manifest = JSON.parse(
    await readFile(new URL("asset-manifest.json", root), "utf8"),
  );
  const kernel = `/vendor/unkernel/${runtimeVersion}/unkernel.wasm`;
  if (
    createHash("sha256")
      .update(await readFile(new URL(kernel.slice(1), root)))
      .digest("hex") !== manifest[kernel]
  )
    throw new Error("Kernel manifest mismatch");
  for (const name of [
    "node.erofs",
    "guestbook.tar",
    "helm-arm64",
    "images/pause.tar",
  ]) {
    const response = await fetch(
      new URL(basePath + name + "?kwb=0", server.url),
      { headers: { Range: "bytes=0-31" } },
    );
    const expected = new Uint8Array(
      await Bun.file(`public/${name}`).slice(0, 32).arrayBuffer(),
    );
    const actual = new Uint8Array(await response.arrayBuffer());
    if (
      response.status !== 206 ||
      actual.length !== 32 ||
      !actual.every((value, i) => value === expected[i])
    )
      throw new Error(`Packed HTTP mismatch: ${name}`);
  }
  console.log("PASS Pages base paths, kernel hash and packed HTTP ranges");
  const runtime = Bun.spawn(
    ["timeout", "180", "node", "scripts/check-pages-runtime.mjs"],
    {
      env: {
        ...process.env,
        PAGES_TEST_URL: new URL(basePath, server.url).href,
      },
      stdout: "inherit",
      stderr: "inherit",
    },
  );
  if ((await runtime.exited) !== 0)
    throw new Error("Packed Pages Linux boot failed");
} finally {
  server.stop(true);
}

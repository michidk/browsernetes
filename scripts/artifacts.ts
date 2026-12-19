import { createHash } from "node:crypto";
import { copyFile, mkdir } from "node:fs/promises";
import { ensureHelm } from "./helm-artifact.ts";
const K3S = {
  url: "https://github.com/k3s-io/k3s/releases/download/v1.37.2%2Bk3s1/k3s-arm64",
  sha256: "a779ccf1e5e2e33a62f5a29c2f1c0bbf99431e100579d4c10f0aa0742a6aa84b",
};
await mkdir("public", { recursive: true });
async function ensure(path: string, url: string, sum: string) {
  const file = Bun.file(path);
  if (
    (await file.exists()) &&
    createHash("sha256")
      .update(await file.bytes())
      .digest("hex") === sum
  )
    return;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  const bytes = await r.bytes();
  if (createHash("sha256").update(bytes).digest("hex") !== sum)
    throw new Error(`${path}: checksum mismatch`);
  await Bun.write(path, bytes);
  console.log(`Verified ${path}`);
}
await ensure("public/k3s-arm64", K3S.url, K3S.sha256);
await ensureHelm("arm64");
const { fetchDistro } = await import("unkernel/node");
await copyFile(
  await fetchDistro("alpine", { cacheDir: ".cache" }),
  "public/alpine.erofs",
);

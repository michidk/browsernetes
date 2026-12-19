import { createHash } from "node:crypto";
import { open, mkdir, unlink, readdir, stat } from "node:fs/promises";
import { gzipSync } from "node:zlib";
const root = "dist";
await mkdir(`${root}/packed`, { recursive: true });
const chunkSize = 4 * 1024 ** 2;
const manifest: Record<
  string,
  { size: number; chunkSize: number; chunks: (string | null)[] }
> = {};
const paths = [
  "node.erofs",
  "helm-arm64",
  "guestbook.tar",
  ...(await Array.fromAsync(new Bun.Glob("images/*.tar").scan(root))),
];
let packedBytes = 0;
const written = new Set<string>();
for (const path of paths) {
  const file = await open(`${root}/${path}`, "r");
  try {
    const { size } = await file.stat();
    const chunks: (string | null)[] = [];
    for (let offset = 0; offset < size; offset += chunkSize) {
      const bytes = Buffer.alloc(Math.min(chunkSize, size - offset));
      let read = 0;
      while (read < bytes.length) {
        const result = await file.read(
          bytes,
          read,
          bytes.length - read,
          offset + read,
        );
        if (!result.bytesRead) throw new Error(`Short read of ${path}`);
        read += result.bytesRead;
      }
      if (bytes.every((value) => value === 0)) {
        chunks.push(null);
        continue;
      }
      const compressed = gzipSync(bytes, { level: 6 });
      const hash = createHash("sha256").update(compressed).digest("hex");
      chunks.push(hash);
      if (!written.has(hash)) {
        await Bun.write(`${root}/packed/${hash}.gz`, compressed);
        written.add(hash);
        packedBytes += compressed.length;
      }
    }
    manifest[path] = { size, chunkSize, chunks };
    console.log(
      `Packed ${path}; total ${Math.round(packedBytes / 1024 ** 2)} MiB`,
    );
  } finally {
    await file.close();
  }
  await unlink(`${root}/${path}`);
}
for (const path of ["alpine.erofs", "k3s-arm64"])
  await unlink(`${root}/${path}`);
await Bun.write(`${root}/packed-assets.json`, JSON.stringify(manifest));
await Bun.write(`${root}/.nojekyll`, "");
await Bun.write(
  `${root}/404.html`,
  await Bun.file(`${root}/index.html`).text(),
);
async function bytes(path: string): Promise<number> {
  let total = 0;
  for (const entry of await readdir(path, { withFileTypes: true })) {
    const name = `${path}/${entry.name}`;
    total += entry.isDirectory() ? await bytes(name) : (await stat(name)).size;
  }
  return total;
}
const total = await bytes(root);
if (total >= 998_000_000)
  throw new Error(`Pages package exceeds 998 MB: ${total} bytes`);
console.log(`Pages package: ${total} bytes`);

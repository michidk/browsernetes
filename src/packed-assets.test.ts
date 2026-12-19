import { expect, test } from "bun:test";
import { gzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { packedAssets } from "./packed-assets.ts";

test("packed assets serve a subpath byte range across a data block and sparse zeros", async () => {
  const size = 4 * 1024 ** 2;
  const bytes = Buffer.alloc(size, 42);
  const compressed = gzipSync(bytes);
  const digest = createHash("sha256").update(compressed).digest("hex");
  let downloads = 0;
  const read = packedAssets({
    base: new URL("https://example.test/browsernetes/"),
    fetch: async (input) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.endsWith("packed-assets.json"))
        return Response.json({
          "node.erofs": {
            size: size + 8,
            chunkSize: size,
            chunks: [digest, null],
          },
        });
      if (url.endsWith(`${digest}.gz`)) {
        downloads++;
        return new Response(compressed);
      }
      return new Response("ordinary file");
    },
  });
  const response = await read(
    new Request("https://example.test/browsernetes/node.erofs?kwb=0", {
      headers: { Range: `bytes=${size - 2}-${size + 3}` },
    }),
  );
  expect(response.status).toBe(206);
  expect(response.headers.get("Content-Range")).toBe(
    `bytes ${size - 2}-${size + 3}/${size + 8}`,
  );
  expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([
    42, 42, 0, 0, 0, 0,
  ]);
  expect(downloads).toBe(1);
  expect(
    (
      await read(
        new Request("https://example.test/browsernetes/node.erofs", {
          headers: { Range: "bytes=999999999-" },
        }),
      )
    ).status,
  ).toBe(416);
  expect(
    await (await read(new Request("https://example.test/other.txt"))).text(),
  ).toBe("ordinary file");
});

test("corrupt compressed assets fail instead of entering the VM", async () => {
  const read = packedAssets({
    base: new URL("https://example.test/"),
    fetch: async (input) => {
      if (String(input).endsWith("packed-assets.json"))
        return Response.json({
          "node.erofs": {
            size: 4,
            chunkSize: 4 * 1024 ** 2,
            chunks: ["a".repeat(64)],
          },
        });
      return new Response("corrupt");
    },
  });
  const response = await read(new Request("https://example.test/node.erofs"));
  await expect(response.arrayBuffer()).rejects.toThrow("checksum mismatch");
});

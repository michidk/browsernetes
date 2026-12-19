import { z } from "zod";
const Entry = z
  .object({
    size: z
      .number()
      .int()
      .positive()
      .max(16 * 1024 ** 3),
    chunkSize: z.literal(4 * 1024 ** 2),
    chunks: z
      .array(
        z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .nullable(),
      )
      .max(4096),
  })
  .refine(
    (value) => value.chunks.length === Math.ceil(value.size / value.chunkSize),
  );
const Manifest = z.record(z.string(), Entry);
export function packedAssets(options: {
  base: URL;
  fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
}) {
  let manifest: Promise<z.infer<typeof Manifest>> | undefined;
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    if (
      url.origin !== options.base.origin ||
      !url.pathname.startsWith(options.base.pathname)
    )
      return options.fetch(request);
    const path = url.pathname.slice(options.base.pathname.length);
    if (
      !/\.(?:img|erofs|tar)$/.test(path) &&
      !["k3s-arm64", "helm-arm64"].includes(path)
    )
      return options.fetch(request);
    manifest ??= options
      .fetch(new URL("packed-assets.json", options.base))
      .then(async (response) => {
        if (response.status === 404) return {};
        if (!response.ok) throw new Error("Could not load packed assets");
        return Manifest.parse(await response.json());
      })
      .catch((error) => {
        manifest = undefined;
        throw error;
      });
    const entry = (await manifest)[path];
    if (!entry || !["GET", "HEAD"].includes(request.method))
      return options.fetch(request);
    let start = 0,
      end = entry.size - 1;
    const range = request.headers.get("range");
    if (range) {
      const match = /^bytes=(\d+)-(\d*)$/.exec(range);
      if (!match)
        return new Response(null, {
          status: 416,
          headers: { "Content-Range": `bytes */${entry.size}` },
        });
      start = Number(match[1]);
      end = match[2] ? Math.min(Number(match[2]), end) : end;
      if (!Number.isSafeInteger(start) || start > end)
        return new Response(null, {
          status: 416,
          headers: { "Content-Range": `bytes */${entry.size}` },
        });
    }
    const headers = new Headers({
      "Content-Length": String(end - start + 1),
      "Accept-Ranges": "bytes",
      "Content-Type": "application/octet-stream",
    });
    // Keep validators bounded even for sparse disks with thousands of blocks.
    headers.set(
      "ETag",
      '"' +
        Array.from(
          new Uint8Array(
            await crypto.subtle.digest(
              "SHA-256",
              new TextEncoder().encode(JSON.stringify(entry)),
            ),
          ),
        )
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("") +
        '"',
    );
    if (range)
      headers.set("Content-Range", `bytes ${start}-${end}/${entry.size}`);
    let index = Math.floor(start / entry.chunkSize);
    if (request.method === "HEAD")
      return new Response(null, { status: range ? 206 : 200, headers });
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const offset = index * entry.chunkSize;
        if (offset > end) {
          controller.close();
          return;
        }
        const length = Math.min(entry.chunkSize, entry.size - offset);
        const digest = entry.chunks[index];
        let bytes: Uint8Array;
        if (digest === null) bytes = new Uint8Array(length);
        else {
          const response = await options.fetch(
            new URL(`packed/${digest}.gz`, options.base),
          );
          if (!response.ok)
            throw new Error(`Packed asset block: HTTP ${response.status}`);
          const compressed = await response.arrayBuffer();
          const actual = Array.from(
            new Uint8Array(await crypto.subtle.digest("SHA-256", compressed)),
          )
            .map((b) => b.toString(16).padStart(2, "0"))
            .join("");
          if (actual !== digest)
            throw new Error("Packed asset block checksum mismatch");
          bytes = new Uint8Array(
            await new Response(
              new Blob([compressed])
                .stream()
                .pipeThrough(new DecompressionStream("gzip")),
            ).arrayBuffer(),
          );
          if (bytes.length !== length)
            throw new Error("Packed asset block length mismatch");
        }
        controller.enqueue(
          bytes.subarray(
            Math.max(0, start - offset),
            Math.min(length, end - offset + 1),
          ),
        );
        index++;
      },
    });
    return new Response(stream, {
      status: range ? 206 : 200,
      headers,
    });
  };
}

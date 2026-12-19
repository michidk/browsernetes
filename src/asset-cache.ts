import { z } from "zod";
const Manifest = z.record(z.string(), z.string().regex(/^[0-9a-f]{64}$/));
/** Cache only build-hashed, public assets. Writable disks never enter this cache. */
export function assetCache(options: {
  origin: string;
  basePath?: string;
  storage: {
    open(name: string): Promise<{
      match(key: string): Promise<Response | undefined>;
      put(key: string, response: Response): Promise<void>;
      keys?(): Promise<readonly Request[]>;
      delete?(key: RequestInfo): Promise<boolean>;
    }>;
  };
  fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
}) {
  let manifest: Promise<z.infer<typeof Manifest>> | undefined;
  const pending = new Map<
    string,
    {
      response: Promise<Response>;
      finished: Promise<void>;
    }
  >();
  const cleaned = new Set<string>();
  return async (
    request: Request,
    keepAlive: (task: Promise<void>) => void = () => {},
  ): Promise<Response | undefined> => {
    const url = new URL(request.url);
    const diskAsset =
      url.pathname.endsWith(".img") || url.pathname.endsWith("/node.erofs");
    if (
      url.origin !== options.origin ||
      !url.pathname.startsWith(options.basePath ?? "/") ||
      request.method !== "GET" ||
      (url.search && !(diskAsset && /^\?kwb=(?:0|[1-9]\d*)$/.test(url.search)))
    )
      return;
    manifest ??= options
      .fetch(`${options.origin}${options.basePath ?? "/"}asset-manifest.json`, {
        cache: "no-store",
      })
      .then(async (r) => {
        if (!r.ok) throw new Error("No asset manifest");
        return Manifest.parse(await r.json());
      })
      .catch(() => {
        manifest = undefined;
        return {};
      });
    const digest = (await manifest)[
      "/" + url.pathname.slice((options.basePath ?? "/").length)
    ];
    if (!digest) return;
    // Prepared filesystems use lazy block reads. Cache requested ranges so
    // each root-image read does not materialize the whole k3s binary again.
    const diskRange = diskAsset ? request.headers.get("range") : null;
    // kwb selects an HTTP cache entry, not different bytes of the asset.
    const key = `${url.origin}${url.pathname}?revision=${digest}${diskRange ? `&range=${encodeURIComponent(diskRange)}` : ""}`;
    const reload = request.cache === "reload";
    const pendingKey = reload ? `${key}&reload=1` : key;
    let entry = pending.get(pendingKey);
    if (!entry) {
      let persistence = Promise.resolve();
      const previousWrite = reload ? pending.get(key)?.finished : undefined;
      const work = (async () => {
        // A refresh must replace, not race with, the older cache write.
        await previousWrite;
        let cache: Awaited<ReturnType<typeof options.storage.open>> | undefined;
        try {
          cache = await options.storage.open("browser-kube-assets-v1");
          const hit = reload ? undefined : await cache.match(key);
          if (hit) return hit;
        } catch {
          /* Private browsing and storage quotas must not prevent boot. */
        }
        const headers = new Headers(request.headers);
        if (!diskRange) headers.delete("range");
        const result = await options.fetch(
          new Request(request, {
            headers,
            cache: diskRange ? request.cache : "no-cache",
          }),
        );
        if (
          (result.status === 200 || (diskRange && result.status === 206)) &&
          cache
        ) {
          const target = cache;
          // Cache Storage rejects 206 responses. Persist the range as a 200
          // envelope, retaining Content-Range to restore the response on read.
          const copy =
            diskRange && result.status === 206
              ? new Response(result.clone().body, {
                  status: 200,
                  headers: result.headers,
                })
              : result.clone();
          persistence = (async () => {
            try {
              await target.put(key, copy);
              // Retain one cached revision per asset, even after repeated builds.
              if (
                target.keys &&
                target.delete &&
                !cleaned.has(url.pathname + digest)
              ) {
                cleaned.add(url.pathname + digest);
                for (const entry of await target.keys()) {
                  const previous = new URL(entry.url);
                  if (
                    previous.origin === url.origin &&
                    previous.pathname === url.pathname &&
                    previous.searchParams.get("revision") !== digest
                  )
                    await target.delete(entry);
                }
              }
            } catch {
              /* Continue without persistence. */
            }
          })();
        }
        return result;
      })();
      const finished = work
        .then(
          () => persistence,
          () => {},
        )
        .finally(() => pending.delete(pendingKey));
      entry = { response: work, finished };
      pending.set(pendingKey, entry);
      keepAlive(finished);
    }
    const result = (await entry.response).clone();
    if (diskRange && result.headers.has("content-range"))
      return new Response(result.body, {
        status: 206,
        headers: result.headers,
      });
    const range = request.headers.get("range");
    if (!range || result.status !== 200) return result;
    const bytes = await result.arrayBuffer();
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    const length = bytes.byteLength;
    let start = match?.[1] ? Number(match[1]) : 0;
    let end = match?.[2] ? Number(match[2]) : length - 1;
    if (match && !match[1] && match[2]) {
      start = Math.max(0, length - Number(match[2]));
      end = length - 1;
    }
    if (!match || (!match[1] && !match[2]) || start > end || start >= length)
      return new Response(null, {
        status: 416,
        headers: { "Content-Range": `bytes */${length}` },
      });
    end = Math.min(end, length - 1);
    const headers = new Headers(result.headers);
    headers.set("Content-Range", `bytes ${start}-${end}/${length}`);
    headers.set("Content-Length", String(end - start + 1));
    headers.set("Accept-Ranges", "bytes");
    headers.delete("Content-Encoding");
    return new Response(bytes.slice(start, end + 1), { status: 206, headers });
  };
}

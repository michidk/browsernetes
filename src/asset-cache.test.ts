import { test, expect, spyOn } from "bun:test";
import { HttpBase } from "unkernel/node";
import { assetCache } from "./asset-cache.ts";
test("tabs share immutable assets, concurrent downloads, byte ranges and build invalidation", async () => {
  const background: Promise<void>[] = [];
  const cache = new Map<string, Response>();
  let downloads = 0;
  let revision = "a".repeat(64);
  const storage = {
    open: async () => ({
      match: async (key: string) => cache.get(key)?.clone(),
      keys: async () => [...cache.keys()].map((key) => new Request(key)),
      delete: async (key: RequestInfo) =>
        cache.delete(key instanceof Request ? key.url : key),
      put: async (key: string, value: Response) => {
        cache.set(
          key,
          new Response(await value.arrayBuffer(), { headers: value.headers }),
        );
      },
    }),
  };
  const fetcher = async (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.endsWith("asset-manifest.json"))
      return Response.json({ "/kubernetes.wasm": revision });
    downloads++;
    await new Promise((r) => setTimeout(r, 5));
    return new Response("kernel", {
      headers: { "Content-Type": "application/wasm" },
    });
  };
  const make = () =>
    assetCache({ origin: "https://demo.test", storage, fetch: fetcher });
  const load = make(),
    request = new Request("https://demo.test/kubernetes.wasm");
  const results = await Promise.all([load(request), load(request)]);
  expect(await results[0]?.text()).toBe("kernel");
  expect(await results[1]?.text()).toBe("kernel");
  expect(downloads).toBe(1);
  expect(await (await make()(request))?.text()).toBe("kernel");
  expect(downloads).toBe(1);
  const range = await load(
    new Request(request, { headers: { Range: "bytes=1-3" } }),
  );
  expect(range?.status).toBe(206);
  expect(await range?.text()).toBe("ern");
  expect(range?.headers.get("Content-Range")).toBe("bytes 1-3/6");
  const invalid = await load(
    new Request(request, { headers: { Range: "bytes=99-" } }),
  );
  expect(invalid?.status).toBe(416);
  revision = "b".repeat(64);
  await make()(request, (task) => background.push(task));
  await Promise.all(background);
  expect(downloads).toBe(2);
  expect(cache.size).toBe(1);
  expect([...cache.keys()][0]).toContain(revision);
  expect(
    await load(new Request("https://demo.test/apps/session/demo/")),
  ).toBeUndefined();
});
test("storage denial does not prevent downloading boot assets", async () => {
  const load = assetCache({
    origin: "https://demo.test",
    storage: {
      open: async () => {
        throw new Error("quota");
      },
    },
    fetch: async (input) =>
      new Response(
        String(input).includes("asset-manifest")
          ? JSON.stringify({ "/kubernetes.wasm": "a".repeat(64) })
          : "kernel",
      ),
  });

  expect(
    await (
      await load(new Request("https://demo.test/kubernetes.wasm"))
    )?.text(),
  ).toBe("kernel");
});

test("downloads stream before cache writes finish and concurrent readers share the download", async () => {
  const writing = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const tasks: Promise<void>[] = [];
  let downloads = 0;
  const load = assetCache({
    origin: "https://demo.test",
    storage: {
      open: async () => ({
        match: async () => undefined,
        put: async (_key, value) => {
          await value.text();
          writing.resolve();
          await release.promise;
        },
      }),
    },
    fetch: async (input) => {
      if (String(input).includes("asset-manifest"))
        return Response.json({ "/kubernetes.wasm": "a".repeat(64) });
      downloads++;
      return new Response("kernel");
    },
  });
  const request = new Request("https://demo.test/kubernetes.wasm");
  try {
    const first = await load(request, (task) => tasks.push(task));
    expect(await first?.text()).toBe("kernel");
    await writing.promise;
    expect(await (await load(request))?.text()).toBe("kernel");
    expect(downloads).toBe(1);
    let complete = false;
    void Promise.all(tasks).then(() => {
      complete = true;
    });
    await Promise.resolve();
    expect(complete).toBe(false);
  } finally {
    release.resolve();
    await Promise.all(tasks);
  }
});

test("a failed cache write releases shared work and permits a later download", async () => {
  const tasks: Promise<void>[] = [];
  let downloads = 0;
  const load = assetCache({
    origin: "https://demo.test",
    storage: {
      open: async () => ({
        match: async () => undefined,
        put: async () => {
          throw new Error("quota");
        },
      }),
    },
    fetch: async (input) => {
      if (String(input).includes("asset-manifest"))
        return Response.json({ "/kubernetes.wasm": "a".repeat(64) });
      downloads++;
      return new Response("kernel");
    },
  });
  const request = new Request("https://demo.test/kubernetes.wasm");
  expect(await (await load(request, (task) => tasks.push(task)))?.text()).toBe(
    "kernel",
  );
  await Promise.all(tasks);
  expect(await (await load(request, (task) => tasks.push(task)))?.text()).toBe(
    "kernel",
  );
  await Promise.all(tasks);
  expect(downloads).toBe(2);
});

for (const asset of ["/node-data.img", "/node.erofs"])
  test(`${asset} caches independent ranges without fetching the complete image`, async () => {
    const cache = new Map<string, Response>();
    const ranges: (string | null)[] = [];
    const pending: Promise<void>[] = [];
    const storage = {
      open: async () => ({
        match: async (key: string) => cache.get(key)?.clone(),
        put: async (key: string, response: Response) => {
          if (response.status === 206)
            throw new Error("Cache Storage rejects partial responses");
          cache.set(
            key,
            new Response(await response.arrayBuffer(), {
              headers: response.headers,
            }),
          );
        },
        keys: async () => [...cache.keys()].map((key) => new Request(key)),
        delete: async (key: RequestInfo) =>
          cache.delete(key instanceof Request ? key.url : key),
      }),
    };
    const make = () =>
      assetCache({
        origin: "https://demo.test",
        storage,
        fetch: async (input) => {
          const req = input instanceof Request ? input : new Request(input);
          if (req.url.endsWith("asset-manifest.json"))
            return Response.json({ [asset]: "a".repeat(64) });
          ranges.push(req.headers.get("range"));
          return new Response(
            req.headers.get("range") === "bytes=0-3" ? "data" : "disk",
            {
              status: 206,
              headers: {
                "Content-Range":
                  req.headers.get("range") === "bytes=0-3"
                    ? "bytes 0-3/4294967296"
                    : "bytes 4-7/4294967296",
              },
            },
          );
        },
      });
    const request = (range: string) =>
      new Request(`https://demo.test${asset}`, {
        headers: { Range: range },
      });
    const first = await make()(request("bytes=0-3"), (task) =>
      pending.push(task),
    );
    expect(first?.status).toBe(206);
    expect(await first?.text()).toBe("data");
    await Promise.all(pending);
    const second = await make()(request("bytes=4-7"), (task) =>
      pending.push(task),
    );
    expect(await second?.text()).toBe("disk");
    await Promise.all(pending);
    const cached = await make()(request("bytes=0-3"));
    expect(cached?.status).toBe(206);
    expect(cached?.headers.get("Content-Range")).toBe("bytes 0-3/4294967296");
    expect(await cached?.text()).toBe("data");
    expect(ranges).toEqual(["bytes=0-3", "bytes=4-7"]);
    expect(cache.size).toBe(2);
  });

function memoryCache() {
  const saved = new Map<string, Response>();
  return {
    open: async () => ({
      match: async (key: string) => saved.get(key)?.clone(),
      put: async (key: string, value: Response) => {
        saved.set(
          key,
          new Response(await value.arrayBuffer(), {
            status: value.status,
            headers: value.headers,
          }),
        );
      },
    }),
  };
}

for (const path of ["/node-data.img", "/node.erofs"])
  test(`${path} shares real SDK block reads between cache instances`, async () => {
    const bytes = Uint8Array.from({ length: 64 * 1024 }, (_, i) => i % 251);
    const requests: Request[] = [];
    const tasks: Promise<void>[] = [];
    const storage = memoryCache();
    const network = async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      if (new URL(request.url).pathname === "/asset-manifest.json")
        return Response.json({ [path]: "a".repeat(64) });
      requests.push(request);
      const range = /^bytes=(\d+)-(\d+)$/.exec(
        request.headers.get("range") ?? "",
      );
      if (!range) throw new Error("SDK disk reads must use explicit ranges");
      const start = Number(range[1]),
        end = Number(range[2]);
      return new Response(bytes.slice(start, end + 1), {
        status: 206,
        headers: {
          "Content-Range": `bytes ${start}-${end}/${bytes.length}`,
          ETag: '"disk-v1"',
        },
      });
    };
    const make = () =>
      assetCache({ origin: "https://demo.test", storage, fetch: network });
    let load = make();
    const intercept = Object.assign(
      async (...args: Parameters<typeof fetch>) => {
        const [input, init] = args;
        const request = new Request(input, init);
        return (
          (await load(request, (task) => tasks.push(task))) ?? network(request)
        );
      },
      { preconnect: globalThis.fetch.preconnect },
    );
    const fetcher = spyOn(globalThis, "fetch").mockImplementation(intercept);
    try {
      for (let tab = 0; tab < 2; tab++) {
        load = make();
        const disk = await HttpBase.open(`https://demo.test${path}`, {
          chunkSize: 4096,
          maxRequest: 16384,
          cacheTurns: true,
          readAhead: false,
          prefetch: false,
          background: false,
        });
        expect(await disk.read(16384 + 24, 11)).toEqual(
          bytes.slice(16384 + 24, 16384 + 35),
        );
        await Promise.all(tasks);
      }
      expect(requests.map((request) => new URL(request.url).search)).toEqual([
        "",
        "?kwb=1",
      ]);
      expect(requests[1]?.cache).toBe("force-cache");
    } finally {
      fetcher.mockRestore();
    }
  });

test("block URLs preserve cache modes and reload replaces a cached response", async () => {
  const tasks: Promise<void>[] = [];
  const modes: RequestCache[] = [];
  const storage = memoryCache();
  const load = assetCache({
    origin: "https://demo.test",
    storage,
    fetch: async (input, init) => {
      const request = new Request(input, init);
      if (new URL(request.url).pathname === "/asset-manifest.json")
        return Response.json({ "/node-data.img": "a".repeat(64) });
      modes.push(request.cache);
      return new Response(
        request.headers.get("range") === "bytes=0-3" ? "data" : "disk",
        {
          status: 206,
          headers: {
            "Content-Range":
              request.headers.get("range") === "bytes=0-3"
                ? "bytes 0-3/8"
                : "bytes 4-7/8",
            ETag: request.cache === "reload" ? '"new"' : '"old"',
          },
        },
      );
    },
  });
  const read = async (range: string, cache: RequestCache, query = "?kwb=0") => {
    const response = await load(
      new Request(`https://demo.test/node-data.img${query}`, {
        headers: { Range: range },
        cache,
      }),
      (task) => tasks.push(task),
    );
    const body = await response?.text();
    await Promise.all(tasks);
    return { body, etag: response?.headers.get("etag") };
  };
  expect(await read("bytes=0-3", "force-cache")).toEqual({
    body: "data",
    etag: '"old"',
  });
  expect(await read("bytes=4-7", "no-store")).toEqual({
    body: "disk",
    etag: '"old"',
  });
  expect(await read("bytes=0-3", "reload")).toEqual({
    body: "data",
    etag: '"new"',
  });
  expect(await read("bytes=0-3", "default", "")).toEqual({
    body: "data",
    etag: '"new"',
  });
  expect(modes).toEqual(["force-cache", "no-store", "reload"]);
});

test("only canonical SDK block queries on disk assets enter the cache", async () => {
  let fetches = 0;
  const load = assetCache({
    origin: "https://demo.test",
    storage: memoryCache(),
    fetch: async () => {
      fetches++;
      return Response.json({});
    },
  });
  for (const path of [
    "/node-data.img?kwb=-1",
    "/node-data.img?kwb=1.5",
    "/node-data.img?kwb=01",
    "/node-data.img?kwb=1&kwb=2",
    "/node-data.img?kwb=1&token=secret",
    "/node.erofs?token=secret",
    "/kubernetes.wasm?kwb=0",
    "/apps/live/demo/?kwb=0",
  ])
    expect(await load(new Request(`https://demo.test${path}`))).toBeUndefined();
  expect(fetches).toBe(0);
});

test("reload waits for an older cache write before replacing it", async () => {
  const writing = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const tasks: Promise<void>[] = [];
  let saved: Response | undefined;
  let downloads = 0;
  const load = assetCache({
    origin: "https://demo.test",
    storage: {
      open: async () => ({
        match: async () => saved?.clone(),
        put: async (_key, value) => {
          if (value.headers.get("etag") === '"old"') {
            writing.resolve();
            await release.promise;
          }
          saved = new Response(await value.arrayBuffer(), {
            headers: value.headers,
          });
        },
      }),
    },
    fetch: async (input, init) => {
      const request = new Request(input, init);
      if (new URL(request.url).pathname === "/asset-manifest.json")
        return Response.json({ "/node-data.img": "a".repeat(64) });
      downloads++;
      return new Response("data", {
        status: 206,
        headers: {
          "Content-Range": "bytes 0-3/8",
          ETag: request.cache === "reload" ? '"new"' : '"old"',
        },
      });
    },
  });
  const request = (cache: RequestCache) =>
    new Request("https://demo.test/node-data.img?kwb=0", {
      cache,
      headers: { Range: "bytes=0-3" },
    });
  try {
    expect(
      await (
        await load(request("force-cache"), (task) => tasks.push(task))
      )?.text(),
    ).toBe("data");
    await writing.promise;
    const refresh = load(request("reload"), (task) => tasks.push(task));
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(downloads).toBe(1);
    release.resolve();
    expect((await refresh)?.headers.get("etag")).toBe('"new"');
    await Promise.all(tasks);
    expect((await load(request("default")))?.headers.get("etag")).toBe('"new"');
    expect(downloads).toBe(2);
  } finally {
    release.resolve();
    await Promise.all(tasks);
  }
});

test("Pages subpaths use the scoped manifest and share disk block ranges", async () => {
  const urls: string[] = [];
  const tasks: Promise<void>[] = [];
  const load = assetCache({
    origin: "https://demo.test",
    basePath: "/browsernetes/",
    storage: memoryCache(),
    fetch: async (input) => {
      const request = input instanceof Request ? input : new Request(input);
      urls.push(request.url);
      if (request.url.endsWith("asset-manifest.json"))
        return Response.json({ "/node.erofs": "a".repeat(64) });
      return new Response("data", {
        status: 206,
        headers: { "Content-Range": "bytes 0-3/8" },
      });
    },
  });
  for (const query of ["?kwb=0", ""]) {
    const response = await load(
      new Request(`https://demo.test/browsernetes/node.erofs${query}`, {
        headers: { Range: "bytes=0-3" },
      }),
      (task) => tasks.push(task),
    );
    expect(await response?.text()).toBe("data");
    await Promise.all(tasks);
  }
  expect(urls).toEqual([
    "https://demo.test/browsernetes/asset-manifest.json",
    "https://demo.test/browsernetes/node.erofs?kwb=0",
  ]);
});

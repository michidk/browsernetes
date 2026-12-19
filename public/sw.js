import { packedAssets } from "./assets/packed-assets.js";
import { assetCache } from "./assets/asset-cache.js";
const base = new URL(self.registration.scope);
const packedFetch = packedAssets({ base, fetch: self.fetch.bind(self) });
const localPath = (path) => path.startsWith(base.pathname) ? "/" + path.slice(base.pathname.length) : path;
const sitePath = (path) => base.pathname + path.replace(/^\//, "");
const isolated = (response) => {
 const headers = new Headers(response.headers);
 headers.set("Cross-Origin-Opener-Policy", "same-origin");
 headers.set("Cross-Origin-Embedder-Policy", "require-corp");
 headers.set("Cross-Origin-Resource-Policy", "same-origin");
 return new Response(response.body, {status: response.status, statusText: response.statusText, headers});
};
const cachedAsset = assetCache({
  origin: self.location.origin,
  basePath: base.pathname,
  storage: caches,
  fetch: packedFetch,
});
const owners = new Map();
const appClients = new Map();
self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("message", (e) => {
  if (
    e.data?.kind === "claim" &&
    typeof e.data.session === "string" &&
    e.source?.id
  )
    owners.set(e.data.session, e.source.id);
});
self.addEventListener("message", (event) => {
  if (event.data?.kind !== "socket" || !event.ports[0]) return;
  event.waitUntil(
    (async () => {
      const port = event.ports[0];
      try {
        const source = new URL(event.source.url);
        const target = new URL(event.data.url);
        const match = /^\/apps\/([^/]+)\/(headlamp)\//.exec(localPath(source.pathname));
        if (
          !match ||
          target.host !== source.host ||
          !["ws:", "wss:"].includes(target.protocol) ||
          !target.pathname.startsWith(sitePath(`/apps/${match[1]}/headlamp/`)) ||
          !Array.isArray(event.data.protocols) ||
          !event.data.protocols.every((p) => typeof p === "string")
        )
          throw new Error("Invalid guest WebSocket target");
        const ownerId = owners.get(match[1]);
        const owner = ownerId ? await self.clients.get(ownerId) : null;
        if (!owner) throw new Error("The browser cluster is not running");
        owner.postMessage(
          {
            kind: "socket",
            service: "headlamp",
            url: target.pathname + target.search,
            protocols: event.data.protocols,
          },
          [port],
        );
      } catch (error) {
        port.postMessage({ kind: "error", error: String(error) });
        port.postMessage({
          kind: "close",
          code: 1006,
          reason: "Cluster connection unavailable",
          clean: false,
        });
        port.close();
      }
    })(),
  );
});
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  const path = localPath(url.pathname);
  const ownPath = path.startsWith("/apps/");
  const existing = appClients.get(event.clientId);
  if (!ownPath && !existing) {
    if (
      event.request.method === "GET" &&
      (/^\/(images\/|vendor\/unkernel\/)/.test(path) ||
        [
          "/kubernetes.wasm",
          "/alpine.erofs",
          "/node.erofs",
          "/node-data.img",
          "/k3s-arm64",
          "/helm-arm64",
          "/guestbook.tar",
        ].includes(path))
    )
    {
      const background = [];
      const response = cachedAsset(event.request, (task) => background.push(task))
        .then((r) => r ?? packedFetch(event.request));
      event.respondWith(response.then(isolated));
      event.waitUntil(response.then(() => Promise.all(background)).catch(() => {}));
    }
    else event.respondWith(fetch(event.request).then(isolated));
    return;
  }
  event.respondWith(
    (async () => {
      const [, , pathSession, pathService] = path.split("/");
      const { session, service } = ownPath
        ? { session: pathSession, service: pathService }
        : existing;
      if (service?.startsWith("custom-") && event.resultingClientId)
        appClients.set(event.resultingClientId, { session, service });
      let ownerId = owners.get(session);
      if (!ownerId) {
        const pages = await self.clients.matchAll({ type: "window" });
        for (const page of pages) page.postMessage({ kind: "identify" });
        await new Promise((resolve) => setTimeout(resolve, 100));
        ownerId = owners.get(session);
      }
      const owner = ownerId ? await self.clients.get(ownerId) : null;
      if (!owner)
        return new Response(
          "The browser cluster is not running. Open its control panel and start it again.",
          { status: 503, headers: { "Content-Type": "text/plain" } },
        );
      const channel = new MessageChannel();
      const response = new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          channel.port1.close();
          reject(
            new Error(
              "The guest did not answer within 120 seconds. Check the node terminal.",
            ),
          );
        }, 120000);
        channel.port1.onmessage = (e) => {
          clearTimeout(timer);
          channel.port1.close();
          resolve(e.data);
        };
      });
      const req = event.request;
      const body = ["GET", "HEAD"].includes(req.method)
        ? undefined
        : new Uint8Array(await req.arrayBuffer());
      owner.postMessage(
        {
          kind: "http",
          service,
          url: url.pathname + url.search,
          method: req.method,
          headers: Object.fromEntries(req.headers),
          body,
        },
        [channel.port2],
      );
      try {
        const result = await response;
        const headers = new Headers(result.headers);
        for (const name of [
          "content-length",
          "transfer-encoding",
          "content-encoding",
          "connection",
        ])
          headers.delete(name);
        const location = headers.get("location");
        if (
          service?.startsWith("custom-") &&
          location?.startsWith("/") &&
          !location.startsWith("/apps/")
        )
          headers.set("location", sitePath(`/apps/${session}/${service}${location}`));
        headers.set("Cross-Origin-Resource-Policy", "same-origin");
        headers.set("Cross-Origin-Embedder-Policy", "require-corp");
        headers.set("Cache-Control", "no-store");
        return new Response(
          ["HEAD"].includes(req.method) || [204, 304].includes(result.status)
            ? null
            : result.body,
          { status: result.status, headers },
        );
      } catch (e) {
        return new Response(String(e), { status: 502 });
      }
    })(),
  );
});

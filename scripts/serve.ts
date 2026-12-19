import { resolve, sep } from "node:path";
const root = resolve("dist");
const baseHeaders = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Cache-Control": "no-cache",
};
const server = Bun.serve({
  port: Number(process.env.PORT ?? 3000),
  hostname: "0.0.0.0",
  idleTimeout: 120,
  async fetch(req) {
    const url = new URL(req.url);
    const headers = {
      ...baseHeaders,
      "Cache-Control": url.pathname.endsWith(".tar") ? "no-store" : "no-cache",
    };
    let path: string;
    try {
      path = resolve(
        root,
        decodeURIComponent(url.pathname).replace(/^\/+/, "") || "index.html",
      );
    } catch {
      return new Response("Bad URL", { status: 400, headers });
    }
    if (path !== root && !path.startsWith(root + sep))
      return new Response("Forbidden", { status: 403, headers });
    const file = Bun.file(path);
    if (!(await file.exists()))
      return new Response("Not found", { status: 404, headers });
    const range = req.headers.get("range");
    if (range) {
      const m = /^bytes=(\d+)-(\d*)$/.exec(range);
      if (!m) return new Response(null, { status: 416, headers });
      const start = Number(m[1]);
      const end = m[2] ? Math.min(Number(m[2]), file.size - 1) : file.size - 1;
      if (start > end || start >= file.size)
        return new Response(null, {
          status: 416,
          headers: { ...headers, "Content-Range": `bytes */${file.size}` },
        });
      return new Response(
        req.method === "HEAD" ? null : file.slice(start, end + 1),
        {
          status: 206,
          headers: {
            ...headers,
            "Content-Range": `bytes ${start}-${end}/${file.size}`,
            "Content-Length": String(end - start + 1),
            "Accept-Ranges": "bytes",
            "Content-Type": file.type,
          },
        },
      );
    }
    return new Response(req.method === "HEAD" ? null : file, {
      headers: {
        ...headers,
        "Accept-Ranges": "bytes",
        "Content-Length": String(file.size),
        "Content-Type": file.type,
      },
    });
  },
});
console.log(`browser-kube listening on ${server.port}`);

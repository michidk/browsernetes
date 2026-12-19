import { z } from "zod";
import type { Cluster } from "./cluster.ts";

const Event = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("open"), id: z.number().int().positive() }),
  z.object({
    kind: z.literal("data"),
    id: z.number().int().positive(),
    bytes: z.string(),
  }),
  z.object({ kind: z.literal("end"), id: z.number().int().positive() }),
  z.object({ kind: z.literal("close"), id: z.number().int().positive() }),
]);
const Packet = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("open") }),
  z.object({ kind: z.literal("data"), bytes: z.instanceof(Uint8Array) }),
  z.object({ kind: z.literal("ack"), bytes: z.number() }),
  z.object({ kind: z.literal("end") }),
  z.object({ kind: z.literal("close"), error: z.string().nullable() }),
]);

export function bridgeAddress(input: string) {
  const url = new URL(input);
  if (
    url.protocol !== "http:" ||
    url.hostname !== "127.0.0.1" ||
    !url.port ||
    url.pathname !== "/" ||
    url.search ||
    url.username ||
    url.password ||
    !/^#[A-Za-z0-9_-]{43}$/.test(url.hash)
  )
    throw new Error(
      "Paste the localhost connection address printed by the Python command.",
    );
  return `${url.origin}/${url.hash.slice(1)}`;
}

export function localKubeconfig(source: string, apiPort: number) {
  z.number().int().min(1).max(65535).parse(apiPort);
  const server = /^(\s*)server: https:\/\/127\.0\.0\.1:6443\s*$/m;
  if (!server.test(source))
    throw new Error("Unexpected control-plane kubeconfig server.");
  return source.replace(
    server,
    `$1server: https://127.0.0.1:${apiPort}\n$1tls-server-name: 10.77.0.1`,
  );
}

export function connectLocalBridge(
  cluster: Pick<Cluster, "nodes">,
  base: string,
  onStatus: (message: string) => void,
) {
  const aborter = new AbortController();
  type Stream = {
    port: MessagePort;
    ack: (() => void) | undefined;
    pending: Promise<void>;
  };
  const streams = new Map<number, Stream>();
  const request = async (path: string, body?: Uint8Array) => {
    const response = await fetch(`${base}/${path}`, {
      signal: aborter.signal,
      cache: "no-store",
      ...(body === undefined
        ? {}
        : { method: "POST", body: new Uint8Array(body) }),
    });
    if (!response.ok) throw new Error(`Local bridge: HTTP ${response.status}`);
    return response;
  };
  const close = () => {
    aborter.abort();
    for (const stream of streams.values()) {
      stream.port.postMessage({ kind: "close", error: null });
      stream.port.close();
      stream.ack?.();
    }
    streams.clear();
  };
  const run = async () => {
    onStatus("Connected. Click Open temporary shell to finish pairing.");
    while (!aborter.signal.aborted) {
      const event = Event.nullable().parse(
        await (await request("next")).json(),
      );
      if (!event) continue;
      if (event.kind === "open") {
        if (streams.has(event.id) || streams.size >= 32)
          throw new Error("Too many bridge connections.");
        const channel = new MessageChannel();
        const stream: Stream = {
          port: channel.port1,
          ack: undefined,
          pending: Promise.resolve(),
        };
        streams.set(event.id, stream);
        channel.port1.onmessage = ({ data }: MessageEvent<unknown>) => {
          const packet = Packet.safeParse(data);
          if (!packet.success) return;
          if (packet.data.kind === "ack") {
            stream.ack?.();
            stream.ack = undefined;
            return;
          }
          const message = packet.data;
          stream.pending = stream.pending
            .then(async () => {
              switch (message.kind) {
                case "open":
                  channel.port1.postMessage({ kind: "read" });
                  break;
                case "data":
                  await request(`${event.id}-data`, message.bytes);
                  channel.port1.postMessage({ kind: "read" });
                  break;
                case "end":
                  await request(`${event.id}-end`, new Uint8Array());
                  break;
                case "close":
                  await request(`${event.id}-close`, new Uint8Array());
                  stream.ack?.();
                  streams.delete(event.id);
                  channel.port1.close();
                  break;
              }
            })
            .catch((e: unknown) => {
              const active = !aborter.signal.aborted;
              close();
              if (active) onStatus(String(e));
            });
        };
        const node = cluster.nodes[0];
        if (!node) throw new Error("Control plane unavailable.");
        node.worker.postMessage(
          { kind: "accept", guestPort: 6443, port: channel.port2 },
          [channel.port2],
        );
      } else {
        const stream = streams.get(event.id);
        if (!stream) continue;
        if (event.kind === "data") {
          const bytes = Uint8Array.from(atob(event.bytes), (c) =>
            c.charCodeAt(0),
          );
          await new Promise<void>((resolve) => {
            stream.ack = resolve;
            stream.port.postMessage({ kind: "data", bytes });
          });
        } else if (event.kind === "end")
          stream.port.postMessage({ kind: "end" });
        else {
          stream.port.postMessage({ kind: "close", error: null });
          stream.port.close();
          stream.ack?.();
          streams.delete(event.id);
        }
      }
    }
  };
  // Fetch metadata before starting the long-lived polling loop.
  const ready = request("hello").then(async (r) =>
    z
      .object({ apiPort: z.number().int().min(1).max(65535) })
      .parse(await r.json()),
  );
  void ready.then(run).catch((e: unknown) => {
    const active = !aborter.signal.aborted;
    close();
    if (active)
      onStatus(
        `Could not connect: ${String(e)}. Allow local network access in this site's browser permissions, then retry.`,
      );
  });
  return {
    ready,
    configure: (config: string) =>
      request("config", new TextEncoder().encode(config)),
    close,
    get connected() {
      return !aborter.signal.aborted;
    },
  };
}

export function terminalCommand(origin: string, basePath = "/") {
  const url = new URL(origin);
  if (url.origin !== origin || !["https:", "http:"].includes(url.protocol))
    throw new Error("Expected a website origin.");
  if (!/^\/(?:[a-zA-Z0-9_-]+\/)*$/.test(basePath))
    throw new Error("Invalid website base path.");
  const quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";
  const protocol = url.protocol === "https:" ? " --proto '=https'" : "";
  return `curl -fsS${protocol} ${quote(`${origin}${basePath}terminal-bridge.py`)} | python3 -B - ${quote(origin)}`;
}

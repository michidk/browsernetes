import type {
  NetConnection,
  NetConnectionEvents,
  GuestSocket,
} from "unkernel/web";
import { MAX_NODES } from "./config.ts";
import { z } from "zod";
const Packet = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("open") }),
  z.object({ kind: z.literal("data"), bytes: z.instanceof(Uint8Array) }),
  z.object({ kind: z.literal("ack"), bytes: z.number().nonnegative() }),
  z.object({ kind: z.literal("read") }),
  z.object({ kind: z.literal("end") }),
  z.object({ kind: z.literal("close"), error: z.string().nullable() }),
]);
/** Socket flow control stays bounded even when the other VM stops reading. */
export function portConnection(
  port: MessagePort,
  events: NetConnectionEvents,
): NetConnection {
  let stopped = false,
    paused = false,
    buffered = 0;
  const queued: Uint8Array[] = [];
  const send = (p: z.infer<typeof Packet>) => {
    if (!stopped) port.postMessage(p);
  };
  port.onmessage = ({ data }: MessageEvent<unknown>) => {
    const p = Packet.safeParse(data);
    if (!p.success) return;
    switch (p.data.kind) {
      case "open":
        events.onConnect();
        send({ kind: "read" });
        break;
      case "data":
        if (paused) queued.push(p.data.bytes);
        else {
          events.onData(p.data.bytes);
          send({ kind: "read" });
        }
        break;
      case "ack":
        buffered = Math.max(0, buffered - p.data.bytes);
        events.onDrain();
        break;
      case "end":
        events.onEnd();
        break;
      case "close":
        stopped = true;
        port.close();
        events.onClose(p.data.error ? new Error(p.data.error) : null);
        break;
      case "read":
        break;
    }
  };
  return {
    get buffered() {
      return buffered;
    },
    write(bytes) {
      buffered += bytes.length;
      send({ kind: "data", bytes: new Uint8Array(bytes) });
    },
    end() {
      send({ kind: "end" });
    },
    destroy() {
      send({ kind: "close", error: null });
      stopped = true;
      port.close();
    },
    pause() {
      paused = true;
    },
    resume() {
      paused = false;
      for (const b of queued.splice(0)) events.onData(b);
      send({ kind: "read" });
    },
  };
}
export async function servePort(
  port: MessagePort,
  socket: Pick<GuestSocket, "readable" | "writable" | "closed" | "close">,
) {
  const reader = socket.readable.getReader(),
    writer = socket.writable.getWriter();
  let writes = Promise.resolve(),
    reading = false,
    closed = false;
  const close = (error: string | null) => {
    if (closed) return;
    closed = true;
    port.postMessage({ kind: "close", error });
    port.close();
    socket.close();
  };
  port.onmessage = ({ data }: MessageEvent<unknown>) => {
    const p = Packet.safeParse(data);
    if (!p.success) return;
    switch (p.data.kind) {
      case "data": {
        const bytes = p.data.bytes;
        writes = writes
          .then(() => writer.write(bytes))
          .then(() => port.postMessage({ kind: "ack", bytes: bytes.length }))
          .catch((e) => close(String(e)));
        break;
      }
      case "end":
        writes = writes
          .then(() => writer.close())
          .catch((e) => close(String(e)));
        break;
      case "read":
        if (!reading && !closed) {
          reading = true;
          reader
            .read()
            .then((r) => {
              reading = false;
              if (r.done) port.postMessage({ kind: "end" });
              else port.postMessage({ kind: "data", bytes: r.value });
            })
            .catch((e) => close(String(e)));
        }
        break;
      case "close":
        close(null);
        break;
      case "open":
      case "ack":
        break;
    }
  };
  port.postMessage({ kind: "open" });
  socket.closed.then(() => close(null)).catch((e) => close(String(e)));
}
export function nodeForAddress(host: string): number | null {
  if (host === "10.43.0.1") return 0;
  const m = /^10\.77\.0\.(\d+)$/.exec(host);
  const address = m ? Number(m[1]) : 0;
  return address >= 1 && address <= MAX_NODES && String(address) === m?.[1]
    ? address - 1
    : null;
}

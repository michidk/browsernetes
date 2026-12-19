import type { GuestSocket } from "unkernel/web";
import { z } from "zod";

export const SocketRequest = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("send"),
    data: z.union([z.string(), z.instanceof(Uint8Array)]),
  }),
  z.object({
    kind: z.literal("close"),
    code: z.number().int(),
    reason: z.string(),
  }),
]);
export const SocketEvent = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("open"), protocol: z.string() }),
  z.object({
    kind: z.literal("message"),
    data: z.union([z.string(), z.instanceof(Uint8Array)]),
  }),
  z.object({ kind: z.literal("sent"), bytes: z.number() }),
  z.object({
    kind: z.literal("close"),
    code: z.number(),
    reason: z.string(),
    clean: z.boolean(),
  }),
  z.object({ kind: z.literal("error"), error: z.string() }),
]);
const encoder = new TextEncoder();
const limit = 16 * 1024 * 1024;
function concatenate(parts: Uint8Array[]) {
  const result = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}
function frame(opcode: number, payload: Uint8Array) {
  if (payload.length > limit)
    throw new Error("WebSocket message exceeds 16 MiB");
  const extra = payload.length < 126 ? 0 : payload.length <= 65535 ? 2 : 8;
  const output = new Uint8Array(6 + extra + payload.length);
  const view = new DataView(output.buffer);
  output[0] = 0x80 | opcode;
  output[1] = 0x80 | (extra === 0 ? payload.length : extra === 2 ? 126 : 127);
  if (extra === 2) view.setUint16(2, payload.length);
  if (extra === 8) view.setBigUint64(2, BigInt(payload.length));
  const mask = crypto.getRandomValues(new Uint8Array(4));
  output.set(mask, 2 + extra);
  for (let i = 0; i < payload.length; i++)
    output[6 + extra + i] = payload[i]! ^ mask[i % 4]!;
  return output;
}

/** RFC 6455 client over an unkernel guest TCP socket, without a server relay. */
export async function serveWebSocket(
  port: MessagePort,
  socket: Pick<GuestSocket, "readable" | "writable" | "close">,
  url: string,
  protocols: string[],
) {
  const reader = socket.readable.getReader();
  const writer = socket.writable.getWriter();
  let pending = new Uint8Array(0),
    writes = Promise.resolve(),
    stopped = false,
    closing = false;
  let closeTimer: ReturnType<typeof setTimeout> | undefined;
  const emit = (event: z.infer<typeof SocketEvent>) => port.postMessage(event);
  const finish = (code: number, reason: string, clean: boolean) => {
    if (stopped) return;
    stopped = true;
    clearTimeout(closeTimer);
    clearTimeout(handshakeTimer);
    emit({ kind: "close", code, reason, clean });
    port.close();
    socket.close();
  };
  const fail = (error: unknown) => {
    if (stopped) return;
    emit({ kind: "error", error: String(error) });
    finish(1006, "Guest WebSocket connection failed", false);
  };
  const write = (opcode: number, bytes: Uint8Array) => {
    writes = writes.then(() => writer.write(frame(opcode, bytes)));
    void writes.catch(fail);
    return writes;
  };
  const handshakeTimer = setTimeout(
    () => fail(new Error("Guest WebSocket handshake timed out")),
    30000,
  );
  const read = async (length: number) => {
    while (pending.length < length) {
      const next = await reader.read();
      if (next.done) throw new Error("Guest WebSocket ended unexpectedly");
      pending = concatenate([pending, next.value]);
    }
    const result = pending.slice(0, length);
    pending = pending.slice(length);
    return result;
  };
  try {
    const target = new URL(url);
    const key = btoa(
      String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))),
    );
    if (protocols.some((p) => !/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(p)))
      throw new Error("Invalid WebSocket subprotocol");
    await writer.write(
      encoder.encode(
        `GET ${target.pathname}${target.search} HTTP/1.1\r\nHost: ${target.host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n` +
          (protocols.length
            ? `Sec-WebSocket-Protocol: ${protocols.join(", ")}\r\n`
            : "") +
          "\r\n",
      ),
    );
    let header = "";
    while (!header.endsWith("\r\n\r\n")) {
      if (header.length >= 65536)
        throw new Error("WebSocket handshake headers too large");
      header += String.fromCharCode((await read(1))[0]!);
    }
    const lines = header.split("\r\n");
    if (!/^HTTP\/1\.[01] 101\b/.test(lines.shift() ?? ""))
      throw new Error(
        `Guest refused WebSocket upgrade: ${header.split("\r\n")[0]}`,
      );
    const headers = new Headers();
    for (const line of lines) {
      const colon = line.indexOf(":");
      if (colon > 0)
        headers.append(line.slice(0, colon), line.slice(colon + 1).trim());
    }
    const digest = await crypto.subtle.digest(
      "SHA-1",
      encoder.encode(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"),
    );
    const accept = btoa(String.fromCharCode(...new Uint8Array(digest)));
    if (
      headers.get("sec-websocket-accept") !== accept ||
      headers.get("upgrade")?.toLowerCase() !== "websocket"
    )
      throw new Error("Invalid guest WebSocket handshake");
    const protocol = headers.get("sec-websocket-protocol") ?? "";
    if (protocol && !protocols.includes(protocol))
      throw new Error("Unexpected WebSocket subprotocol");
    if (headers.has("sec-websocket-extensions"))
      throw new Error("Unexpected WebSocket extension");
    clearTimeout(handshakeTimer);
    port.onmessage = ({ data }: MessageEvent<unknown>) => {
      const parsed = SocketRequest.safeParse(data);
      if (!parsed.success || stopped || closing) return;
      if (parsed.data.kind === "send") {
        const data = parsed.data.data;
        const bytes = typeof data === "string" ? encoder.encode(data) : data;
        void write(typeof data === "string" ? 1 : 2, bytes)
          .then(() => {
            if (!stopped) emit({ kind: "sent", bytes: bytes.length });
          })
          .catch(fail);
      } else {
        closing = true;
        const reason = encoder.encode(parsed.data.reason).slice(0, 123);
        const payload = new Uint8Array(2 + reason.length);
        new DataView(payload.buffer).setUint16(0, parsed.data.code);
        payload.set(reason, 2);
        void write(8, payload).catch(fail);
        closeTimer = setTimeout(
          () => finish(1006, "Close handshake timed out", false),
          3000,
        );
      }
    };
    port.start();
    emit({ kind: "open", protocol });
    let opcode = 0,
      fragments: Uint8Array[] = [],
      size = 0;
    while (!stopped) {
      const start = await read(2);
      const first = start[0]!,
        second = start[1]!;
      if (first & 0x70 || second & 0x80)
        throw new Error("Invalid server WebSocket frame");
      let length = second & 127;
      if (length === 126)
        length = new DataView((await read(2)).buffer).getUint16(0);
      else if (length === 127) {
        const value = new DataView((await read(8)).buffer).getBigUint64(0);
        if (value > BigInt(limit))
          throw new Error("WebSocket frame exceeds 16 MiB");
        length = Number(value);
      }
      if (length > limit) throw new Error("WebSocket frame exceeds 16 MiB");
      const type = first & 15,
        final = Boolean(first & 0x80);
      if (type >= 8 && (!final || length > 125))
        throw new Error("Invalid WebSocket control frame");
      const payload = await read(length);
      if (type === 8) {
        if (length === 1) throw new Error("Invalid WebSocket close frame");
        const code =
          length >= 2 ? new DataView(payload.buffer).getUint16(0) : 1005;
        const reason = new TextDecoder("utf-8", { fatal: true }).decode(
          payload.subarray(2),
        );
        if (!closing) await write(8, payload);
        finish(code, reason, true);
      } else if (type === 9) await write(10, payload);
      else if (type === 10) continue;
      else {
        if (type === 1 || type === 2) {
          if (opcode) throw new Error("Interrupted WebSocket message");
          opcode = type;
        } else if (type !== 0 || !opcode)
          throw new Error("Unexpected WebSocket opcode");
        size += length;
        if (size > limit) throw new Error("WebSocket message exceeds 16 MiB");
        fragments.push(payload);
        if (final) {
          const bytes = concatenate(fragments);
          emit({
            kind: "message",
            data:
              opcode === 1
                ? new TextDecoder("utf-8", { fatal: true }).decode(bytes)
                : bytes,
          });
          fragments = [];
          size = 0;
          opcode = 0;
        }
      }
    }
  } catch (error) {
    fail(error);
  }
}

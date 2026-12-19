import { SocketEvent, type SocketRequest } from "./websocket.ts";
import { z } from "zod";

/** Browser WebSocket interface whose connection stays inside the guest network. */
export class GuestWebSocket extends EventTarget {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;
  readonly extensions = "";
  readonly url: string;
  protocol = "";
  readyState: number = 0;
  bufferedAmount = 0;
  binaryType: BinaryType = "blob";
  onopen: ((event: Event) => unknown) | null = null;
  onmessage: ((event: MessageEvent) => unknown) | null = null;
  onerror: ((event: Event) => unknown) | null = null;
  onclose: ((event: CloseEvent) => unknown) | null = null;
  private readonly port: MessagePort;
  private sends = Promise.resolve();
  constructor(
    url: string | URL,
    protocols: string | string[] = [],
    connect: (url: string, protocols: string[], port: MessagePort) => void,
  ) {
    super();
    this.url = String(url);
    const channel = new MessageChannel();
    this.port = channel.port1;
    this.port.onmessage = ({ data }: MessageEvent<unknown>) => {
      const event = SocketEvent.safeParse(data);
      if (!event.success || this.readyState === 3) return;
      switch (event.data.kind) {
        case "open":
          this.protocol = event.data.protocol;
          if (this.readyState === 0) {
            this.readyState = 1;
            const opened = new Event("open");
            this.dispatchEvent(opened);
            this.onopen?.(opened);
          }
          break;
        case "message": {
          if (this.readyState !== 1) return;
          const value = event.data.data;
          const received = new MessageEvent("message", {
            data:
              typeof value === "string"
                ? value
                : this.binaryType === "arraybuffer"
                  ? new Uint8Array(value).buffer
                  : new Blob([new Uint8Array(value)]),
          });
          this.dispatchEvent(received);
          this.onmessage?.(received);
          break;
        }
        case "sent":
          this.bufferedAmount = Math.max(
            0,
            this.bufferedAmount - event.data.bytes,
          );
          break;
        case "error": {
          const error = new Event("error");
          this.dispatchEvent(error);
          this.onerror?.(error);
          break;
        }
        case "close": {
          this.readyState = 3;
          this.port.close();
          const closed = new CloseEvent("close", {
            code: event.data.code,
            reason: event.data.reason,
            wasClean: event.data.clean,
          });
          this.dispatchEvent(closed);
          this.onclose?.(closed);
          break;
        }
      }
    };
    connect(
      this.url,
      typeof protocols === "string" ? [protocols] : protocols,
      channel.port2,
    );
  }
  send(data: string | ArrayBufferLike | Blob | ArrayBufferView) {
    if (this.readyState === 0)
      throw new DOMException("WebSocket is connecting", "InvalidStateError");
    if (this.readyState !== 1) return;
    const value =
      typeof data === "string" || data instanceof Blob
        ? data
        : ArrayBuffer.isView(data)
          ? new Uint8Array(
              data.buffer,
              data.byteOffset,
              data.byteLength,
            ).slice()
          : new Uint8Array(data).slice();
    this.bufferedAmount +=
      typeof value === "string"
        ? new TextEncoder().encode(value).length
        : value instanceof Blob
          ? value.size
          : value.byteLength;
    this.sends = this.sends.then(async () => {
      const message: z.infer<typeof SocketRequest> = {
        kind: "send",
        data:
          value instanceof Blob
            ? new Uint8Array(await value.arrayBuffer())
            : value,
      };
      this.port.postMessage(message);
    });
  }
  close(code = 1000, reason = "") {
    if (code !== 1000 && (code < 3000 || code > 4999))
      throw new DOMException("Invalid close code", "InvalidAccessError");
    if (new TextEncoder().encode(reason).length > 123)
      throw new DOMException("Close reason exceeds 123 bytes", "SyntaxError");
    if (this.readyState >= 2) return;
    this.readyState = 2;
    this.sends = this.sends.then(() =>
      this.port.postMessage({ kind: "close", code, reason } satisfies z.infer<
        typeof SocketRequest
      >),
    );
  }
}

if (typeof window !== "undefined" && "serviceWorker" in navigator) {
  const prefix = /^(?:\/[^/]+)*\/apps\/[^/]+\/headlamp(?:\/|$)/.exec(
    location.pathname,
  )?.[0];
  if (prefix) {
    const native = window.WebSocket;
    const sockets = new Set<GuestWebSocket>();
    window.WebSocket = new Proxy(native, {
      construct(target, args: ConstructorParameters<typeof WebSocket>) {
        const [input, protocols] = args;
        const url = new URL(input, location.href);
        if (url.host !== location.host || !url.pathname.startsWith(prefix))
          return Reflect.construct(target, args);
        const socket = new GuestWebSocket(
          url,
          protocols,
          (url, protocols, port) => {
            const controller = navigator.serviceWorker.controller;
            if (!controller) {
              port.postMessage({
                kind: "error",
                error: "Cluster proxy is unavailable",
              });
              port.postMessage({
                kind: "close",
                code: 1006,
                reason: "Cluster proxy is unavailable",
                clean: false,
              });
              port.close();
            } else
              controller.postMessage({ kind: "socket", url, protocols }, [
                port,
              ]);
          },
        );
        sockets.add(socket);
        socket.addEventListener("close", () => sockets.delete(socket));
        return socket;
      },
    });
    window.addEventListener("pagehide", () => {
      for (const socket of sockets) socket.close();
    });
  }
}

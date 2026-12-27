import { sitePath } from "./site-path.ts";
import { WorkerPopupBlockedError } from "./demo-launch.ts";
/** A Worker endpoint whose VM is owned by another same-origin browser tab. */
import { Heartbeat } from "./health.ts";
import { Result } from "./protocol.ts";
import type { NodeEndpoint } from "./node.ts";
declare global {
  interface Window {
    /** Set by the control tab so a worker tab can hand over a blank tab it opened. */
    addWorkerTab?: (page: Window) => void;
  }
}
export class NodeTab implements NodeEndpoint {
  onmessage: NodeEndpoint["onmessage"] = null;
  onerror: NodeEndpoint["onerror"] = null;
  onHealth = (state: "responsive" | "unresponsive") => {};
  private heartbeat = new Heartbeat(Date.now());
  private sequence = 0;
  private port: MessagePort | undefined;
  private queued: { message: unknown; transfer: Transferable[] }[] = [];
  private stopped = false;
  private timer: ReturnType<typeof setInterval>;
  private listener: (event: MessageEvent<unknown>) => void;
  private page: Window;
  constructor(index: number, blank?: Window) {
    const nonce = crypto.randomUUID();
    const url = sitePath(`/node.html#${nonce}:${index}`);
    blank?.location.replace(url);
    const page = blank ?? window.open(url, "_blank");
    if (!page) throw new WorkerPopupBlockedError();
    this.page = page;
    const deadline = Date.now() + 30000;
    this.listener = (event) => {
      if (
        event.origin !== location.origin ||
        event.source !== page ||
        event.data !== nonce ||
        this.port ||
        this.stopped
      )
        return;
      const channel = new MessageChannel();
      this.port = channel.port1;
      this.heartbeat.receive(Date.now());
      this.port.onmessage = (event) => {
        const result = Result.safeParse(event.data);
        if (result.success && result.data.kind === "pong") {
          if (result.data.sequence <= this.sequence)
            this.heartbeat.receive(Date.now());
          const state = this.heartbeat.check(Date.now());
          if (state) this.onHealth(state);
          return;
        }
        this.onmessage?.(event);
      };
      page.postMessage({ kind: "node-port", nonce }, location.origin, [
        channel.port2,
      ]);
      for (const { message, transfer } of this.queued.splice(0))
        this.port.postMessage(message, transfer);
      window.removeEventListener("message", this.listener);
    };
    window.addEventListener("message", this.listener);
    this.timer = setInterval(() => {
      if (this.port && !this.stopped) {
        const state = this.heartbeat.check(Date.now());
        if (state) this.onHealth(state);
        this.port.postMessage({ kind: "ping", sequence: ++this.sequence });
      }
      if (page.closed || (!this.port && Date.now() > deadline)) {
        this.onerror?.(
          new ErrorEvent("error", {
            message: page.closed
              ? "Worker tab closed"
              : "Worker tab did not connect",
          }),
        );
        this.terminate();
      }
    }, 5000);
  }
  postMessage(
    message: unknown,
    options?: Transferable[] | StructuredSerializeOptions,
  ) {
    if (this.stopped) throw new Error("Worker tab closed");
    const transfer = Array.isArray(options)
      ? options
      : (options?.transfer ?? []);
    if (this.port) this.port.postMessage(message, transfer);
    else this.queued.push({ message, transfer });
  }
  status(text: string) {
    if (!this.stopped) this.postMessage({ kind: "node-status", text });
  }
  terminate() {
    if (this.stopped) return;
    this.stopped = true;
    clearInterval(this.timer);
    window.removeEventListener("message", this.listener);
    for (const { transfer } of this.queued.splice(0))
      for (const item of transfer)
        if (item instanceof MessagePort) item.close();
    this.port?.postMessage({ kind: "terminate" });
    this.port?.close();
    this.page.close();
  }
}

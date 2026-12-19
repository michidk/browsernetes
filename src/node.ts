import type { ImageName } from "./images.ts";
import { Result, type Command } from "./protocol.ts";
import { DeploymentOperation } from "./deployment.ts";
export type ExecResult = {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  signal: number | null;
};
export type HttpResult = {
  status: number;
  headers: Record<string, string>;
  body: Uint8Array;
};
type Pending<T> = {
  resolve: (v: T) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};
export type NodeEndpoint = {
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(
    message: unknown,
    options?: Transferable[] | StructuredSerializeOptions,
  ): void;
  terminate(): void;
};
export class BrowserNode {
  private serial = 0;
  private stopped = false;
  private imageProgress = new Map<
    number,
    (phase: "download" | "import") => void
  >();
  private loadedImages = new Set<ImageName>();
  private imports: Promise<unknown> = Promise.resolve();
  private deployments: Promise<unknown> = Promise.resolve();
  private execs = new Map<number, Pending<ExecResult>>();
  private simple = new Map<number, Pending<void>>();
  private http = new Map<number, Pending<HttpResult>>();
  onLog = (text: string) => {};
  onOutput = (bytes: Uint8Array) => {};
  onExit = (reason: string) => {};
  onRoute = (target: number, port: MessagePort, guestPort: number) => {};
  constructor(
    readonly index: number,
    readonly worker: NodeEndpoint = new Worker(
      new URL("./node.worker.js", import.meta.url),
      {
        type: "module",
      },
    ),
  ) {
    this.worker.onmessage = ({ data }: MessageEvent<unknown>) => {
      const parsed = Result.safeParse(data);
      if (!parsed.success) return;
      const m = parsed.data;
      switch (m.kind) {
        case "pong":
          break;
        case "image-progress":
          this.imageProgress.get(m.id)?.(m.phase);
          break;
        case "log":
          this.onLog(m.text);
          break;
        case "output":
          this.onOutput(m.bytes);
          break;
        case "route":
          this.onRoute(m.target, m.port, m.guestPort);
          break;
        case "exit":
          if (this.stopped) return;
          this.stopped = true;
          this.rejectAll(new Error(m.reason));
          this.onExit(m.reason);
          break;
        case "error":
          for (const map of [this.execs, this.simple, this.http]) {
            const p = map.get(m.id);
            if (p) {
              clearTimeout(p.timer);
              map.delete(m.id);
              p.reject(new Error(m.error));
            }
          }
          break;
        case "booted":
        case "terminal-open": {
          const p = this.simple.get(m.id);
          if (p) {
            clearTimeout(p.timer);
            this.simple.delete(m.id);
            p.resolve();
          }
          break;
        }
        case "result": {
          const p = this.execs.get(m.id);
          if (p) {
            clearTimeout(p.timer);
            this.execs.delete(m.id);
            p.resolve(m);
          }
          break;
        }
        case "http": {
          const p = this.http.get(m.id);
          if (p) {
            clearTimeout(p.timer);
            this.http.delete(m.id);
            p.resolve(m);
          }
          break;
        }
      }
    };
    this.worker.onerror = (e) => {
      if (this.stopped) return;
      this.stopped = true;
      this.rejectAll(new Error(e.message));
      this.onExit(e.message);
    };
  }
  private request<T>(
    map: Map<number, Pending<T>>,
    command: (id: number) => Command,
    timeout = 180000,
  ): Promise<T> {
    if (this.stopped) return Promise.reject(new Error("Cluster stopped"));
    const id = ++this.serial;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        map.delete(id);
        reject(new Error(`Node ${this.index + 1}: operation timed out`));
      }, timeout);
      map.set(id, { resolve, reject, timer });
      try {
        this.worker.postMessage(command(id));
      } catch (error) {
        clearTimeout(timer);
        map.delete(id);
        reject(error);
      }
    });
  }
  boot(options: {
    memory: number;
    cpus: number;
    relay: string;
    diskName: string;
  }) {
    return this.request(
      this.simple,
      (id) => ({ kind: "boot", id, node: this.index, ...options }),
      300000,
    );
  }
  async image(
    name: ImageName,
    progress?: (phase: "download" | "import") => void,
  ): Promise<ExecResult> {
    return this.queueImport(() => this.loadImage(name, progress));
  }
  private async loadImage(
    name: ImageName,
    progress?: (phase: "download" | "import") => void,
  ): Promise<ExecResult> {
    if (this.loadedImages.has(name))
      return {
        stdout: "Image already loaded",
        stderr: "",
        exitCode: 0,
        signal: null,
      };
    let requestId: number | undefined;
    try {
      const result = await this.request(
        this.execs,
        (id) => {
          requestId = id;
          if (progress) this.imageProgress.set(id, progress);
          return { kind: "image", id, name };
        },
        600000,
      );
      if (result.exitCode === 0) this.loadedImages.add(name);
      return result;
    } finally {
      if (requestId !== undefined) this.imageProgress.delete(requestId);
    }
  }
  importArchive(bytes: Uint8Array) {
    return this.queueImport(() =>
      this.request(
        this.execs,
        (id) => ({ kind: "archive", id, bytes: new Uint8Array(bytes) }),
        600000,
      ),
    );
  }
  private queueImport<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.imports.then(operation);
    this.imports = result.catch(() => {});
    return result;
  }
  exec(script: string) {
    return this.request(this.execs, (id) => ({ kind: "exec", id, script }));
  }
  deploy(operation: DeploymentOperation) {
    const parsed = DeploymentOperation.parse(operation);
    const result = this.deployments.then(() =>
      this.request(
        this.execs,
        (id) => ({ kind: "deploy", id, operation: parsed }),
        600000,
      ),
    );
    this.deployments = result.catch(() => {});
    return result;
  }
  terminal(cols: number, rows: number) {
    return this.request(this.simple, (id) => ({
      kind: "terminal",
      id,
      cols,
      rows,
    }));
  }
  follow() {
    this.worker.postMessage({ kind: "follow" } satisfies Command);
  }
  input(text: string) {
    this.worker.postMessage({ kind: "input", text } satisfies Command);
  }
  resize(cols: number, rows: number) {
    this.worker.postMessage({ kind: "resize", cols, rows } satisfies Command);
  }
  accept(port: MessagePort, guestPort: number) {
    this.worker.postMessage(
      { kind: "accept", port, guestPort } satisfies Command,
      [port],
    );
  }
  socket(
    port: MessagePort,
    guestPort: number,
    url: string,
    protocols: string[],
  ) {
    this.worker.postMessage(
      { kind: "socket", port, guestPort, url, protocols } satisfies Command,
      [port],
    );
  }
  fetch(
    options: {
      port: number;
      url: string;
      method: string;
      headers: Record<string, string>;
      body?: Uint8Array;
    },
    timeout = 120000,
  ) {
    const { port, url, method, headers, body } = options;
    return this.request(
      this.http,
      (id) => ({
        kind: "fetch",
        id,
        port,
        url,
        method,
        headers,
        body: body ? new Uint8Array(body) : undefined,
      }),
      timeout,
    );
  }
  stop() {
    this.stopped = true;
    this.worker.terminate();
    this.rejectAll(new Error("Cluster stopped"));
  }
  private rejectAll(error: Error) {
    for (const map of [this.execs, this.simple, this.http]) {
      for (const p of map.values()) {
        clearTimeout(p.timer);
        p.reject(error);
      }
      map.clear();
    }
  }
}

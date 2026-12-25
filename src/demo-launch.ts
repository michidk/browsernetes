import { forEachConcurrent } from "./concurrency.ts";
export class WorkerPopupBlockedError extends Error {
  constructor() {
    super("Allow pop-ups for this site, or click Open worker tab to continue.");
  }
}
type LaunchState =
  | "waiting"
  | "adding"
  | "blocked"
  | "deploying"
  | "complete"
  | "failed"
  | "cancelled";
export class DemoLaunch {
  state: LaunchState = "waiting";
  message = "Starting the demo control plane…";
  constructor(
    readonly nodes: number,
    private actions: {
      addWorker: () => Promise<unknown>;
      deploy: () => Promise<void>;
      changed: () => void;
      prepare?: () => Promise<void>;
      workerReady?: (index: number) => Promise<void>;
    },
  ) {}
  private get stopped() {
    return this.cancelled || this.state === "failed";
  }
  private preparation = new Map<number, Promise<void>>();
  private prepare(index: number, action: () => Promise<void>) {
    if (this.preparation.has(index)) return;
    const pending = Promise.resolve().then(async () => {
      if (!this.stopped) await action();
    });
    this.preparation.set(index, pending);
    void pending.catch((error) => {
      this.fail(error);
    });
  }
  advance(views: { phase: string; detail: string }[]) {
    if (
      !["cancelled", "failed", "complete"].includes(this.state) &&
      views[0]?.phase === "ready"
    ) {
      if (this.actions.prepare) this.prepare(0, this.actions.prepare);
      const workerReady = this.actions.workerReady;
      if (workerReady)
        views.forEach((view, index) => {
          if (index > 0 && view.phase === "ready")
            this.prepare(index, () => workerReady(index));
        });
    }
    if (
      this.state === "blocked" &&
      views.filter((v) => v.phase === "ready").length >= this.nodes
    )
      this.state = "waiting";
    if (this.state !== "waiting") return;
    const failure = views.find((v) => v.phase === "error");
    if (failure) {
      this.state = "failed";
      this.message = `Demo setup stopped: ${failure.detail}`;
      return;
    }
    if (views[0]?.phase !== "ready") return;
    const ready = views.filter((v) => v.phase === "ready").length;
    if (ready >= this.nodes)
      void this.perform("deploying", async () => {
        await Promise.all(this.preparation.values());
        if (!this.cancelled) await this.actions.deploy();
      });
    else if (views.every((v) => ["ready", "removed"].includes(v.phase)))
      void this.addWorkers(Math.min(2, this.nodes - ready));
    else this.message = `Waiting for nodes… ${ready} / ${this.nodes} ready.`;
  }
  resume() {
    if (this.state === "blocked") this.state = "waiting";
  }
  addWorker() {
    if (!["waiting", "blocked"].includes(this.state)) return Promise.resolve();
    return this.addWorkers(1);
  }
  private addWorkers(count: number) {
    return this.perform("adding", () =>
      forEachConcurrent(Array.from({ length: count }), 2, async () => {
        await this.actions.addWorker();
      }),
    );
  }
  private cancelled = false;
  private async perform(
    state: "adding" | "deploying",
    action: () => Promise<unknown>,
  ) {
    this.state = state;
    this.message =
      state === "adding"
        ? "Opening and joining a worker tab…"
        : "Nodes ready. Deploying the linked example…";
    this.actions.changed();
    try {
      await action();
      if (this.stopped) return;
      this.state = state === "adding" ? "waiting" : "complete";
      this.message =
        state === "adding"
          ? "Worker joined. Preparing the demo…"
          : "Example installed. Waiting pods appear in Inspect.";
    } catch (error) {
      if (this.stopped) return;
      this.state =
        error instanceof WorkerPopupBlockedError ? "blocked" : "failed";
      this.message = String(error);
    }
    this.actions.changed();
  }
  fail(error: unknown) {
    if (this.cancelled) return;
    this.state = "failed";
    this.message = `Demo setup stopped: ${String(error)}`;
    this.actions.changed();
  }
  cancel() {
    this.cancelled = true;
    this.state = "cancelled";
  }
}

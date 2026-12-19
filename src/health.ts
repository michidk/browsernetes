/** A delayed heartbeat never destroys a VM: suspended tabs may recover. */
export class Heartbeat {
  private last: number;
  private missed = false;
  constructor(
    now: number,
    readonly timeout = 30000,
  ) {
    this.last = now;
  }
  receive(now: number) {
    this.last = now;
  }
  check(now: number): "unresponsive" | "responsive" | undefined {
    const missed = now - this.last > this.timeout;
    if (missed === this.missed) return;
    this.missed = missed;
    return missed ? "unresponsive" : "responsive";
  }
}
export type Activity = { at: number; text: string };
export class ActivityLog {
  readonly entries: Activity[] = [];
  readonly started = Date.now();
  add(text: string) {
    this.entries.unshift({ at: Date.now(), text });
    this.entries.splice(100);
  }
}

import { expect, test } from "bun:test";
import { DemoLaunch, WorkerPopupBlockedError } from "./demo-launch.ts";
const ready = { phase: "ready", detail: "" };
const settling = () => new Promise((resolve) => setTimeout(resolve, 0));
test("linked demo waits for readiness, joins two workers together and installs exactly once", async () => {
  const views = [ready];
  const steps: string[] = [];
  const join = Promise.withResolvers<void>();
  const launch = new DemoLaunch(3, {
    async addWorker() {
      steps.push("worker");
      await join.promise;
      views.push(ready);
    },
    async deploy() {
      steps.push("deploy");
    },
    changed() {},
  });
  launch.advance([{ phase: "booting", detail: "Linux" }]);
  expect(steps).toEqual([]);
  launch.advance(views);
  launch.advance(views);
  expect(steps).toEqual(["worker", "worker"]);
  join.resolve();
  await settling();
  launch.advance(views);
  await settling();
  launch.advance(views);
  await settling();
  launch.advance(views);
  expect(steps).toEqual(["worker", "worker", "deploy"]);
  expect(launch.state).toBe("complete");
});
test("popup denial pauses without retrying, a user gesture resumes and remaining setup proceeds", async () => {
  let calls = 0,
    deployed = 0;
  const views = [ready];
  const launch = new DemoLaunch(2, {
    async addWorker() {
      if (++calls === 1) throw new WorkerPopupBlockedError();
      views.push(ready);
    },
    async deploy() {
      deployed++;
    },
    changed() {},
  });
  launch.advance(views);
  await settling();
  launch.advance(views);
  expect(launch.state).toBe("blocked");
  expect(calls).toBe(1);
  await launch.addWorker();
  launch.advance(views);
  await settling();
  expect(calls).toBe(2);
  expect(deployed).toBe(1);
});
test("manually adding the last required node also resumes a blocked demo", async () => {
  let deployed = 0;
  const launch = new DemoLaunch(2, {
    async addWorker() {
      throw new WorkerPopupBlockedError();
    },
    async deploy() {
      deployed++;
    },
    changed() {},
  });
  launch.advance([ready]);
  await settling();
  launch.advance([ready, ready]);
  await settling();
  expect(deployed).toBe(1);
});
test("reset cancels in-flight setup and prevents deployment or another worker", async () => {
  let deployed = 0;
  const joining = Promise.withResolvers<void>();
  const launch = new DemoLaunch(2, {
    addWorker: () => joining.promise,
    async deploy() {
      deployed++;
    },
    changed() {},
  });
  launch.advance([ready]);
  launch.cancel();
  joining.resolve();
  await settling();
  launch.advance([ready, ready]);
  await launch.addWorker();
  expect(launch.state).toBe("cancelled");
  expect(deployed).toBe(0);
});
test("boot and deployment failures stop automatic setup rather than repeating mutations", async () => {
  let deployed = 0;
  const launch = new DemoLaunch(1, {
    async addWorker() {},
    async deploy() {
      deployed++;
      throw new Error("Helm failed");
    },
    changed() {},
  });
  launch.advance([ready]);
  await settling();
  launch.advance([ready]);
  expect(launch.state).toBe("failed");
  expect(deployed).toBe(1);
  const boot = new DemoLaunch(1, {
    async addWorker() {},
    async deploy() {
      deployed++;
    },
    changed() {},
  });
  boot.advance([{ phase: "error", detail: "VM failed" }]);
  boot.advance([ready]);
  expect(boot.message).toContain("VM failed");
  expect(deployed).toBe(1);
});

test("observability overlaps joins and database preparation starts before the last worker", async () => {
  const views = [ready];
  const joined = Promise.withResolvers<void>();
  const prepared = Promise.withResolvers<void>();
  const steps: string[] = [];
  let joins = 0,
    inFlight = 0,
    peak = 0;
  const launch = new DemoLaunch(5, {
    async prepare() {
      steps.push("observability");
      await prepared.promise;
    },
    async workerReady(index) {
      if (index === 1) steps.push("database");
    },
    async addWorker() {
      joins++;
      inFlight++;
      peak = Math.max(peak, inFlight);
      views.push({ phase: "joining", detail: "" });
      await joined.promise;
      inFlight--;
    },
    async deploy() {
      steps.push("deploy");
    },
    changed() {},
  });
  launch.advance(views);
  await settling();
  expect(joins).toBe(2);
  expect(peak).toBe(2);
  expect(steps).toEqual(["observability"]);
  views[1] = ready;
  launch.advance(views);
  await settling();
  expect(steps).toEqual(["observability", "database"]);
  launch.cancel();
  joined.resolve();
  prepared.resolve();
  await settling();
  launch.advance([ready, ready, ready, ready, ready]);
  expect(joins).toBe(2);
  expect(steps).not.toContain("deploy");
});

test("one click per missing tab resumes setup without duplicating joining workers", async () => {
  const views = [ready];
  let reserved = 0,
    opened = 0,
    deployed = 0;
  const launch = new DemoLaunch(5, {
    async addWorker() {
      if (!reserved) throw new WorkerPopupBlockedError();
      reserved--;
      views.push(ready);
    },
    async deploy() {
      deployed++;
    },
    changed() {},
  });
  launch.advance(views);
  await settling();
  expect(launch.state).toBe("blocked");
  for (let worker = 1; worker <= 4; worker++) {
    // The click reserves exactly one popup before automatic joins resume.
    reserved++;
    opened++;
    launch.resume();
    launch.advance(views);
    await settling();
    launch.advance(views);
    await settling();
    expect(views.length).toBe(worker + 1);
    expect(reserved).toBe(0);
  }
  expect(opened).toBe(4);
  expect(deployed).toBe(1);
  expect(launch.state).toBe("complete");
});
test("resuming never interrupts an active join or restarts cancelled setup", async () => {
  const joined = Promise.withResolvers<void>();
  const launch = new DemoLaunch(2, {
    addWorker: () => joined.promise,
    async deploy() {},
    changed() {},
  });
  launch.advance([ready]);
  launch.resume();
  expect(launch.state).toBe("adding");
  launch.cancel();
  launch.resume();
  joined.resolve();
  await settling();
  expect(launch.state).toBe("cancelled");
});

test("a tab opened during another join resumes after the pending popup failure settles", async () => {
  const views = [ready];
  const joined = Promise.withResolvers<void>();
  let calls = 0,
    reserved = 0,
    deployed = 0;
  const launch = new DemoLaunch(3, {
    async addWorker() {
      calls++;
      if (calls === 1) {
        views.push({ phase: "joining", detail: "" });
        await joined.promise;
        views[1] = ready;
      } else {
        if (!reserved) throw new WorkerPopupBlockedError();
        reserved--;
        views.push(ready);
      }
    },
    async deploy() {
      deployed++;
    },
    changed() {
      // Match rendering: queued tabs unblock automatic setup after a failure.
      if (reserved) launch.resume();
      launch.advance(views);
    },
  });
  launch.advance(views);
  expect(launch.state).toBe("adding");
  reserved++;
  launch.resume();
  joined.resolve();
  await settling();
  await settling();
  expect(reserved).toBe(0);
  expect(views.length).toBe(3);
  expect(launch.state).toBe("complete");
  expect(deployed).toBe(1);
});

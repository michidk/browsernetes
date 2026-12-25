import { expect, test } from "bun:test";
import { launchPresentation } from "./demo-launch-view.ts";
const launch = { state: "waiting" as const, message: "", nodes: 3 };
const ready = { phase: "ready", detail: "Node Ready" };
test("booting with all tabs open shows automatic control-plane progress", () => {
  const view = launchPresentation(
    launch,
    [{ phase: "booting", detail: "Booting Linux and installing k3s" }],
    false,
    3,
  );
  expect(view.title).toBe("Your demo is starting");
  expect(view.guidance).toContain("No action needed");
  expect(view.status).toBe("Booting Linux and installing k3s");
  expect(view.steps.map((s) => s.text)).toEqual([
    "Booting Linux",
    "0 / 2 ready",
    "Queued automatically",
  ]);
});
test("blocked tabs explain the action and do not tell the user to wait", () => {
  const view = launchPresentation(
    { ...launch, state: "blocked" },
    [ready],
    false,
  );
  expect(view.title).toBe("Open a worker tab to continue");
  expect(view.guidance).toContain("Click Add worker tab");
  expect(view.guidance).not.toContain("No action needed");
  expect(view.steps[1]?.text).toBe("Your click is needed");
});
test("installed does not claim the application is ready until an available pod exists", () => {
  const waiting = launchPresentation(
    { ...launch, state: "complete" },
    [ready, ready, ready],
    false,
  );
  expect(waiting.title).toBe("Your demo is starting");
  expect(waiting.steps[2]?.text).toBe("Waiting for pods");
  const complete = launchPresentation(
    { ...launch, state: "complete" },
    [ready, ready, ready],
    true,
  );
  expect(complete.title).toBe("Your demo is ready");
  expect(complete.steps.every((s) => s.state === "done")).toBe(true);
});
test("errors provide recovery instead of a loading message", () => {
  const view = launchPresentation(
    { ...launch, state: "failed", message: "VM could not start" },
    [],
    false,
  );
  expect(view.title).toBe("Demo setup stopped");
  expect(view.status).toBe("VM could not start");
  expect(view.guidance).toContain("reset the cluster");
});

for (const state of ["waiting", "adding", "blocked"] as const) {
  test(`${state} keeps the worker action visible for each missing tab`, () => {
    for (let opened = 1; opened < 5; opened++) {
      const view = launchPresentation(
        { ...launch, nodes: 5, state },
        [ready, { phase: "joining", detail: "Joining cluster" }],
        false,
        opened,
      );
      expect(view.needsWorkerTabs).toBe(true);
      expect(view.workerButtonText).toBe(
        `Add worker tab (${5 - opened} remaining)`,
      );
      expect(view.guidance).toContain("once for each remaining worker");
      expect(view.guidance).not.toContain("No action needed");
    }
  });
}
test("reserved tabs count as open while their nodes wait to boot", () => {
  const view = launchPresentation(launch, [ready], false, 3);
  expect(view.needsWorkerTabs).toBe(false);
  expect(view.guidance).toContain("No action needed");
});
test("single-node and stopped launches do not offer more required worker tabs", () => {
  expect(
    launchPresentation({ ...launch, nodes: 1 }, [ready], false).needsWorkerTabs,
  ).toBe(false);
  for (const state of ["failed", "cancelled", "deploying", "complete"] as const)
    expect(
      launchPresentation({ ...launch, state }, [ready], false).needsWorkerTabs,
    ).toBe(false);
});

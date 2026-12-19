import { expect, test } from "bun:test";
import { launchPresentation } from "./demo-launch-view.ts";
const launch = { state: "waiting" as const, message: "", nodes: 3 };
const ready = { phase: "ready", detail: "Node Ready" };
test("booting explains that waiting is automatic and shows real control-plane progress", () => {
  const view = launchPresentation(
    launch,
    [{ phase: "booting", detail: "Booting Linux and installing k3s" }],
    false,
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
  expect(view.guidance).toContain("Click the button");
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

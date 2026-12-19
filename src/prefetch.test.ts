import { expect, test } from "bun:test";
import { prefetchAssets, scenarioAssets } from "./prefetch.ts";

test("prepared scenarios warm the node root without duplicating container archives", () => {
  expect(scenarioAssets("scratch")).toEqual([]);
  for (const scenario of ["single", "guestbook", "voting"] as const)
    expect(scenarioAssets(scenario)).toEqual(["/node.erofs"]);
});
test("prefetch overlaps two streams, drains bodies and stops queued work after reset", async () => {
  const release = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  let active = true,
    calls = 0,
    drained = 0;
  const work = prefetchAssets(["a", "b", "c"], {
    active: () => active,
    async fetch() {
      if (++calls === 2) started.resolve();
      return new Response(
        new ReadableStream({
          async start(controller) {
            await release.promise;
            controller.enqueue(new Uint8Array([1]));
            controller.close();
            drained++;
          },
        }),
      );
    },
  });
  await started.promise;
  expect(calls).toBe(2);
  active = false;
  release.resolve();
  await work;
  expect(calls).toBe(2);
  expect(drained).toBe(2);
});
test("a speculative download failure does not prevent later assets from warming", async () => {
  const calls: string[] = [];
  await prefetchAssets(["a", "b", "c"], {
    active: () => true,
    async fetch(path) {
      calls.push(path);
      if (path === "a") throw new Error("offline");
      return new Response("archive");
    },
  });
  expect(calls).toEqual(["a", "b", "c"]);
});

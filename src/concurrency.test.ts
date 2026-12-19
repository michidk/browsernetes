import { expect, test } from "bun:test";
import { forEachConcurrent } from "./concurrency.ts";
test("node preparation overlaps two nodes but never exceeds the limit", async () => {
  const releases = Array.from({ length: 4 }, () =>
    Promise.withResolvers<void>(),
  );
  const started: number[] = [];
  let active = 0,
    peak = 0;
  const pending = forEachConcurrent([0, 1, 2, 3], 2, async (index) => {
    started.push(index);
    active++;
    peak = Math.max(peak, active);
    await releases[index]?.promise;
    active--;
  });
  expect(started).toEqual([0, 1]);
  releases[0]?.resolve();
  await Promise.resolve();
  await Promise.resolve();
  expect(started).toEqual([0, 1, 2]);
  for (const release of releases) release.resolve();
  await pending;
  expect(started).toEqual([0, 1, 2, 3]);
  expect(peak).toBe(2);
  expect(active).toBe(0);
});
test("failure stops queued imports and waits for already active work to settle", async () => {
  const second = Promise.withResolvers<void>();
  const started: number[] = [];
  let settled = false;
  const pending = forEachConcurrent([0, 1, 2, 3], 2, async (index) => {
    started.push(index);
    if (index === 0) throw new Error("Image import failed");
    await second.promise;
  });
  const result = pending.catch((error) => {
    settled = true;
    return error;
  });
  await Promise.resolve();
  await Promise.resolve();
  expect(started).toEqual([0, 1]);
  expect(settled).toBe(false);
  second.resolve();
  expect(await result).toBeInstanceOf(Error);
  expect(started).toEqual([0, 1]);
});

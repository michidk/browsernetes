import { expect, test } from "bun:test";
import { coalesceRenders } from "./render-scheduler.ts";
test("a burst of cluster updates renders once with current state and allows later updates", () => {
  const callbacks: (() => void)[] = [];
  const rendered: number[] = [];
  let state = 0;
  const update = coalesceRenders(
    () => rendered.push(state),
    (callback) => callbacks.push(callback),
  );
  for (let index = 0; index < 50; index++) {
    state = index;
    update();
  }
  expect(callbacks).toHaveLength(1);
  expect(rendered).toEqual([]);
  callbacks.shift()?.();
  expect(rendered).toEqual([49]);
  state = 100;
  update();
  callbacks.shift()?.();
  expect(rendered).toEqual([49, 100]);
});

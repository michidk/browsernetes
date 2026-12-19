import { expect, test } from "bun:test";
import { rankSumP } from "./statistics.ts";
test("exact rank sums count both extreme assignments for separated samples", () => {
  expect(rankSumP([1, 2, 3, 4, 5], [6, 7, 8, 9, 10])).toBeCloseTo(2 / 252, 12);
  expect(rankSumP([6, 7, 8, 9, 10], [1, 2, 3, 4, 5])).toBeCloseTo(2 / 252, 12);
});
test("ties and equal samples do not create evidence of a difference", () => {
  expect(rankSumP([1, 2, 3, 4, 5], [1, 2, 3, 4, 5])).toBe(1);
  expect(rankSumP([1, 1, 1, 1, 1], [1, 1, 1, 1, 1])).toBe(1);
  expect(() => rankSumP([], [1])).toThrow();
  expect(() => rankSumP([NaN], [1])).toThrow();
});

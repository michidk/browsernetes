import { expect, test } from "bun:test";
import { parseSample, usage } from "./usage.ts";

const sample = (cpu: string, available: number) =>
  parseSample(
    `cpu  ${cpu}\nMemTotal:        2097152 kB\nMemFree:          100 kB\nMemAvailable:     ${available} kB\n`,
  );

test("CPU is the busy share between two samples; memory excludes reclaimable cache", () => {
  const first = sample("29 0 16 623 0 0 0 0 0 0", 1572864);
  const second = sample("330 0 18 926 0 0 0 0 0 0", 1048576);
  if (!first || !second) throw new Error("samples should parse");
  expect(usage(undefined, first)).toEqual({
    memoryUsedMiB: 512,
    memoryTotalMiB: 2048,
  });
  expect(usage(first, second)).toEqual({
    cpu: 50,
    memoryUsedMiB: 1024,
    memoryTotalMiB: 2048,
  });
});

test("unreadable output yields no sample", () => {
  expect(parseSample("")).toBeUndefined();
  expect(parseSample("cpu  1 2 3 4 5\n")).toBeUndefined();
});

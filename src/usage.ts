import { z } from "zod";

/** Measured inside the guest. CPU is absent until two samples exist. */
export const Usage = z.object({
  cpu: z.number().min(0).max(100).optional(),
  memoryUsedMiB: z.number().nonnegative(),
  memoryTotalMiB: z.number().positive(),
});
export type Usage = z.infer<typeof Usage>;
export type Sample = {
  busy: number;
  total: number;
  memoryUsedMiB: number;
  memoryTotalMiB: number;
};

export const usageScript = "head -n1 /proc/stat; head -n3 /proc/meminfo";

export function parseSample(stdout: string): Sample | undefined {
  const cpu = /^cpu\s+(.+)$/m
    .exec(stdout)?.[1]
    ?.trim()
    .split(/\s+/)
    .map(Number);
  const kib = (key: string) =>
    Number(new RegExp(`^${key}:\\s+(\\d+) kB`, "m").exec(stdout)?.[1]);
  const total = kib("MemTotal"),
    available = kib("MemAvailable");
  if (!cpu || cpu.length < 5 || cpu.some(Number.isNaN) || !total) return;
  if (Number.isNaN(available)) return;
  const all = cpu.reduce((sum, n) => sum + n, 0);
  // Fields 4 and 5 are idle and iowait.
  const idle = (cpu[3] ?? 0) + (cpu[4] ?? 0);
  return {
    busy: all - idle,
    total: all,
    memoryUsedMiB: Math.round((total - available) / 1024),
    memoryTotalMiB: Math.round(total / 1024),
  };
}

export function usage(previous: Sample | undefined, next: Sample): Usage {
  const elapsed = previous ? next.total - previous.total : 0;
  return {
    ...(previous && elapsed > 0
      ? {
          cpu: Math.min(
            100,
            Math.max(
              0,
              Math.round(((next.busy - previous.busy) / elapsed) * 100),
            ),
          ),
        }
      : {}),
    memoryUsedMiB: next.memoryUsedMiB,
    memoryTotalMiB: next.memoryTotalMiB,
  };
}

/** A labelled bar. "hot" marks sustained pressure, not an error. */
export function meter(
  label: string,
  percent: number | undefined,
  text: string,
) {
  const row = document.createElement("div");
  row.className = "meter";
  const name = document.createElement("span");
  name.textContent = label;
  const bar = document.createElement("progress");
  bar.max = 100;
  bar.value = percent ?? 0;
  bar.setAttribute("aria-label", `${label} usage`);
  if ((percent ?? 0) >= 85) bar.className = "hot";
  const value = document.createElement("span");
  value.className = "meter-value";
  value.textContent = text;
  row.append(name, bar, value);
  return row;
}

export function usageMeters(host: Element, value: Usage | undefined) {
  const gib = (mib: number) => (mib / 1024).toFixed(1);
  host.replaceChildren(
    meter("CPU", value?.cpu, value?.cpu === undefined ? "—" : `${value.cpu}%`),
    meter(
      "RAM",
      value && (value.memoryUsedMiB / value.memoryTotalMiB) * 100,
      value
        ? `${gib(value.memoryUsedMiB)} / ${gib(value.memoryTotalMiB)} GiB`
        : "—",
    ),
  );
}

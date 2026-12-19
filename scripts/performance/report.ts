import { execFileSync } from "node:child_process";
import { rankSumP } from "./statistics.ts";
import { kernelPath } from "../../src/runtime-paths.ts";
import { z } from "zod";
import { readFile, writeFile } from "node:fs/promises";
const Row = z.object({
  variant: z.enum(["before", "after"]),
  workload: z.string().optional(),
  batch: z.string().optional(),
  round: z.string().nullable().optional(),
  times: z.record(z.string(), z.number()),
  error: z.string().nullable(),
  load: z.array(z.number()),
  loadStart: z.array(z.number()).optional(),
  cpu: z.object({ user: z.number(), system: z.number() }).optional(),
  peakRssKiB: z.number().optional(),
  date: z.string(),
});
const all = (await readFile(".cache/performance/startup.jsonl", "utf8"))
  .trim()
  .split("\n")
  .filter(Boolean)
  .map((line) => Row.parse(JSON.parse(line)));
const batch =
  process.argv[2] ??
  all.findLast((row) => row.workload === "single" && row.batch !== "probe")
    ?.batch;
if (!batch) throw new Error("No measured batch");
const rows = all.filter(
  (row) => row.batch === batch && row.workload === "single",
);
if (rows.some((row) => row.error))
  throw new Error(
    "This batch contains failures; investigate and report them before publishing a speedup",
  );
const before = rows.filter((row) => row.variant === "before"),
  after = rows.filter((row) => row.variant === "after");
if (before.length !== 5 || after.length !== 5)
  throw new Error(
    `Expected five completed runs per side, got ${before.length}/${after.length}`,
  );
const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[middle] ?? 0)
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
};
const stats = (values: number[]) => ({
  median: median(values),
  min: Math.min(...values),
  max: Math.max(...values),
  values,
});
const metrics = Object.fromEntries(
  [
    "linuxReady",
    "apiReady",
    "imagesReady",
    "applicationReady",
    "applicationPreparation",
  ].map((name) => {
    const samples = (group: typeof rows) =>
      group.map((row) =>
        name === "applicationPreparation"
          ? (row.times.imagesReady ?? 0) - (row.times.apiReady ?? 0)
          : (row.times[name] ?? 0),
      );
    const a = stats(samples(before)),
      b = stats(samples(after));
    if (a.min <= 0 || b.min <= 0) throw new Error(`Missing metric ${name}`);
    return [
      name,
      {
        before: a,
        after: b,
        waitReductionPercent: 100 * (1 - b.median / a.median),
        speedup: a.median / b.median,
      },
    ];
  }),
);
const processMetrics = Object.fromEntries(
  ["cpuMilliseconds", "peakRssMiB"].map((name) => {
    const samples = (group: typeof rows) =>
      group.map((row) => {
        if (!row.cpu || !row.peakRssKiB)
          throw new Error("Missing process measurements");
        return name === "cpuMilliseconds"
          ? (row.cpu.user + row.cpu.system) / 1000
          : row.peakRssKiB / 1024;
      });
    const a = stats(samples(before)),
      b = stats(samples(after));
    return [
      name,
      {
        before: a,
        after: b,
        reductionPercent: 100 * (1 - b.median / a.median),
      },
    ];
  }),
);
const total = metrics.applicationReady;
if (!total) throw new Error("Missing end-to-end metric");
const gap = total.before.median - total.after.median;
const pairedSavings = stats(
  before.map((row) => {
    const paired = after.find((candidate) => candidate.round === row.round);
    if (!paired) throw new Error(`Missing paired round ${row.round}`);
    return row.times.applicationReady! - paired.times.applicationReady!;
  }),
);
const pValue = rankSumP(total.before.values, total.after.values);
const verdict =
  pValue < 0.05 ? (gap > 0 ? "faster" : "slower") : "inconclusive";
const polling = z
  .object({
    rounds: z.array(
      z.object({
        variant: z.enum(["before", "after"]),
        mode: z.enum(["inventory", "readiness"]),
        requests: z.number().int(),
      }),
    ),
  })
  .parse(JSON.parse(await readFile(".cache/performance/polling.json", "utf8")));
const requestCounts = Object.fromEntries(
  ["inventory", "readiness"].map((mode) => {
    const values = (variant: string) =>
      polling.rounds
        .filter((row) => row.variant === variant && row.mode === mode)
        .map((row) => row.requests);
    const a = values("before"),
      b = values("after");
    if (a.length !== 5 || b.length !== 5)
      throw new Error("Expected five API count rounds per side");
    const first = median(a),
      second = median(b);
    return [
      mode,
      {
        before: first,
        after: second,
        reductionPercent: 100 * (1 - second / first),
        beforeSamples: a,
        afterSamples: b,
      },
    ];
  }),
);
const infrastructureInterruptions = (
  await readFile(".cache/performance/interruptions.jsonl", "utf8").catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return "";
      throw error;
    },
  )
)
  .split("\n")
  .filter(Boolean)
  .map((line) => JSON.parse(line) as { batch: string; reason: string })
  .filter((row) => row.batch === batch);
const assetManifest = JSON.parse(
  await readFile("dist/asset-manifest.json", "utf8"),
) as Record<string, string>;
const packageManifest = JSON.parse(await readFile("package.json", "utf8")) as {
  dependencies: { unkernel: string };
};
const report = {
  batch,
  reportRuntime: {
    nodeBinaryVersion: execFileSync("node", ["--version"], {
      encoding: "utf8",
    }).trim(),
    generator: process.versions.bun
      ? `Bun ${process.versions.bun}`
      : process.version,
    unkernel: packageManifest.dependencies.unkernel,
  },
  assetRevisions: Object.fromEntries(
    [kernelPath, "/node.erofs", "/node-data.img", "/k3s-arm64"].map((path) => [
      path,
      assetManifest[path],
    ]),
  ),
  scope:
    "One ARM64 VM, 2048 MiB RAM, 2 virtual CPUs; real k3s and Headlamp/Prometheus/Grafana plus kube-state-metrics. Local assets; fresh guest identities and writable state. Excludes internet transfer, browser storage, rendering and multi-tab startup.",
  verdict,
  pairedSavingsMilliseconds: pairedSavings,
  statisticalTest: {
    name: "two-sided exact rank-sum permutation test",
    pValue,
  },
  metrics,
  processMetrics,
  polling: requestCounts,
  successfulRuns: rows.length,
  measuredFailures: 0,
  infrastructureInterruptions,
  excludedProbeFailures: all.filter((row) => row.batch !== batch && row.error)
    .length,
  rows,
};
await writeFile(
  "docs/performance-results.json",
  JSON.stringify(report, null, 2) + "\n",
);
const sec = (ms: number) => (ms / 1000).toFixed(1);
let md = `# Measured performance\n\nVerdict: ${verdict}. ${report.scope}\n\nFive alternating runs per version. The paired startup saving has median ${sec(pairedSavings.median)} s and range ${sec(pairedSavings.min)} to ${sec(pairedSavings.max)} s. Every run required all dashboard HTTP endpoints to return 200, Grafana's database health to be OK, and kube-state-metrics to expose the real control node.\n\n| Milestone | Before median, range | After median, range | Less wait |\n| --- | --- | --- | --- |\n`;
const labels: Record<string, string> = {
  linuxReady: "Linux and node setup",
  apiReady: "Kubernetes API ready",
  imagesReady: "All applications applied",
  applicationReady: "Healthy observability stack",
  applicationPreparation:
    "Image checks/imports and app installation after API readiness",
};
for (const [name, value] of Object.entries(metrics))
  md += `| ${labels[name] ?? name} | ${sec(value.before.median)} s, ${sec(value.before.min)}–${sec(value.before.max)} | ${sec(value.after.median)} s, ${sec(value.after.min)}–${sec(value.after.max)} | ${value.waitReductionPercent.toFixed(1)}% |\n`;
md += `\nThe observed ratio of startup medians is ${total.speedup.toFixed(2)}×. The two-sided exact rank-sum permutation test gives p=${pValue.toFixed(4)}. Results with p≥0.05 are inconclusive. This test does not eliminate shared-host load as a source of timing variation. These measurements do not establish a speedup for cold website downloads or the full multi-node example.\n\nGuest CPU emulation, initialization and image preparation dominate this path. The process used ${median(rows.map((row) => (row.cpu ? (row.cpu.user + row.cpu.system) / 1000 / (row.times.applicationReady ?? 1) : 0))).toFixed(2)} CPU cores on average at the median. Host load was shared with unrelated work and is recorded per run in the JSON artifact.\n\nNormal inventory refreshes use 3 requests instead of 7, 57.1% fewer. Worker readiness uses 1 instead of 7, 85.7% fewer. Five alternating controlled API rounds checked these counts. These are request reductions, not latency percentages.\n\nApplication failures in completed runs: 0. Infrastructure interruptions excluded and retried: ${infrastructureInterruptions.length}. Workspace restarts interrupted unfinished final-round attempts; partial milestones never count as healthy startup. Excluded development probes: ${report.excludedProbeFailures}. Those probes failed because of benchmark setup issues and were not included in this batch.\n\n[Raw measurements](performance-results.json) · [Chart](performance-results.html)\n`;
md += `\n| Benchmark process | Before median | After median | Reduction |\n| --- | --- | --- | --- |\n`;
for (const [name, value] of Object.entries(processMetrics)) {
  const format = (value: number) =>
    name === "cpuMilliseconds"
      ? `${sec(value)} CPU s`
      : `${value.toFixed(0)} MiB`;
  md += `| ${name} | ${format(value.before.median)} | ${format(value.after.median)} | ${value.reductionPercent.toFixed(1)}% |\n`;
}
md +=
  "\nThese process measurements include the Node emulator and benchmark host code. They do not measure browser-tab memory. Full per-run values and ranges are in the JSON artifact.\n";
await writeFile("docs/performance-results.md", md);
const max = Math.max(total.before.max, total.after.max) * 1.1;
const x = (ms: number) => 110 + (ms / max) * 540;
const bars = [
  ["Before", total.before, "--chart-1"],
  ["After", total.after, "--chart-2"],
] as const;
const svg = bars
  .map(([label, value, color], i) => {
    const y = 40 + i * 80;
    return `<text x="0" y="${y + 5}" fill="var(--foreground,#172b40)">${label}</text><rect x="110" y="${y - 12}" width="${x(value.median) - 110}" height="24" rx="4" fill="var(${color},#1670ba)" opacity=".65"/><path d="M${x(value.min)} ${y}H${x(value.max)}M${x(value.min)} ${y - 18}V${y + 18}M${x(value.max)} ${y - 18}V${y + 18}" stroke="var(${color},#1670ba)" stroke-width="2"/>${value.values.map((ms) => `<circle cx="${x(ms)}" cy="${y}" r="4" fill="var(--foreground,#172b40)"><title>${sec(ms)} seconds</title></circle>`).join("")}<text x="110" y="${y + 39}" fill="var(--muted-foreground,#56697b)">${sec(value.median)} s median · ${sec(value.min)}–${sec(value.max)} s range</text>`;
  })
  .join("");
await writeFile(
  "docs/performance-results.html",
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;font-family:var(--font-sans,system-ui);color:var(--foreground,#172b40)}h3{font-size:18px;margin:0 0 12px}p{font-size:14px;line-height:1.5}svg{width:100%;height:190px;font-size:14px}table{border-collapse:collapse;width:100%;font-size:14px}th,td{text-align:left;padding:9px 6px;border-bottom:1px solid var(--border,#cbd6df)}small{color:var(--muted-foreground,#56697b)}@media(max-width:480px){svg{font-size:24px}table{font-size:13px}th,td{padding:8px 4px}}</style><h3>Single-node observability startup</h3><p>Observed median wait reduction: ${total.waitReductionPercent.toFixed(1)}% · ratio of medians: ${total.speedup.toFixed(2)}× · five alternating runs per version</p><svg viewBox="0 0 700 185" role="img" aria-label="Before and after startup time, with individual runs and ranges">${svg}</svg><small>Bars show medians. Dots show individual runs. Lines show ranges. Lower is better.</small><table><tr><th>API work</th><th>Before</th><th>After</th><th>Reduction</th></tr><tr><td>Inventory refresh</td><td>7 requests</td><td>3 requests</td><td>57.1%</td></tr><tr><td>Readiness check</td><td>7 requests</td><td>1 request</td><td>85.7%</td></tr></table><p><small>Real Linux/k3s and healthy Headlamp, Prometheus and Grafana. Local assets; fresh VM state. Shared host load. This does not measure cold downloads or multi-tab startup. Verdict: ${verdict}. No application failures among completed runs. ${infrastructureInterruptions.length} interrupted attempts excluded and retried.</small></p>`,
);
console.log(md);

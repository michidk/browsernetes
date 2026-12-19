# Measured performance

Verdict: faster. One ARM64 VM, 2048 MiB RAM, 2 virtual CPUs; real k3s and Headlamp/Prometheus/Grafana plus kube-state-metrics. Local assets; fresh guest identities and writable state. Excludes internet transfer, browser storage, rendering and multi-tab startup.

Five alternating runs per version. The paired startup saving has median 402.3 s and range 366.6 to 468.0 s. Every run required all dashboard HTTP endpoints to return 200, Grafana's database health to be OK, and kube-state-metrics to expose the real control node.

| Milestone | Before median, range | After median, range | Less wait |
| --- | --- | --- | --- |
| Linux and node setup | 5.2 s, 3.1–5.4 | 1.6 s, 1.4–1.9 | 69.6% |
| Kubernetes API ready | 161.4 s, 144.8–220.8 | 128.9 s, 126.9–244.6 | 20.1% |
| All applications applied | 778.6 s, 675.5–985.5 | 315.7 s, 288.4–465.4 | 59.5% |
| Healthy observability stack | 1050.6 s, 930.7–1447.1 | 632.9 s, 513.6–1044.9 | 39.8% |
| Image checks/imports and app installation after API readiness | 623.2 s, 508.9–764.7 | 185.3 s, 161.5–220.8 | 70.3% |

The observed ratio of startup medians is 1.66×. The two-sided exact rank-sum permutation test gives p=0.0317. Results with p≥0.05 are inconclusive. This test does not eliminate shared-host load as a source of timing variation. These measurements do not establish a speedup for cold website downloads or the full multi-node example.

Guest CPU emulation, initialization and image preparation dominate this path. The process used 1.91 CPU cores on average at the median. Host load was shared with unrelated work and is recorded per run in the JSON artifact.

Normal inventory refreshes use 3 requests instead of 7, 57.1% fewer. Worker readiness uses 1 instead of 7, 85.7% fewer. Five alternating controlled API rounds checked these counts. These are request reductions, not latency percentages.

Application failures in completed runs: 0. Infrastructure interruptions excluded and retried: 2. Workspace restarts interrupted unfinished final-round attempts; partial milestones never count as healthy startup. Excluded development probes: 5. Those probes failed because of benchmark setup issues and were not included in this batch.

[Raw measurements](performance-results.json) · [Chart](performance-results.html)

| Benchmark process | Before median | After median | Reduction |
| --- | --- | --- | --- |
| cpuMilliseconds | 1953.3 CPU s | 1229.0 CPU s | 37.1% |
| peakRssMiB | 2598 MiB | 1687 MiB | 35.1% |

These process measurements include the Node emulator and benchmark host code. They do not measure browser-tab memory. Full per-run values and ranges are in the JSON artifact.

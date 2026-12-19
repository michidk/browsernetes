# Performance

Five alternating completed runs per version measured 39.8% less time to a
healthy single-node observability stack, from 1050.6 s to 632.9 s at the median.
See [the results and limits](performance-results.md),
[per-run data](performance-results.json) and [chart](performance-results.html).

The node root now contains k3s. A prepared data image contains its extracted
runtime and containerd's imported content, metadata and unpacked snapshots.
The build copies only `k3s/data` and `k3s/agent/containerd` into a fresh ext4
filesystem. Node certificates, tokens, server databases and workload data stay
out of that image. Each node has an independent writable IndexedDB overlay.
Closing or resetting one node cannot change the immutable base or another node.

Build the assets after downloading the kernel and image archives:

```sh
bun run prepare:nodes
bun run build
```

Preparation needs Docker with the repository's EROFS/ext4 tooling image. The
website remains static. Serve `node-data.img` with HTTP Range support. It has a
8 GiB logical size and sparse unused space; the browser requests only the blocks
it reads. The service worker caches individual ranges without downloading the
whole file. Node boot also needs the prepared `node.erofs` root image.

The normal installer checks containerd for a complete, unpacked image before
fetching an archive. Missing or removed images use the existing import path.
Application archive prefetching has been replaced with warming the first
256 KiB of the node root. The service worker caches root and data-disk ranges
independently, so a small root read does not copy the entire embedded k3s binary
through JavaScript again. Prepared images do not also download their tar archives.

The SDK's `?kwb=<block>` disk URLs share our cached ranges with the plain asset
URL. Cache keys still include the build's asset digest. HTTP cache modes pass
through for range downloads, and reload retries refresh saved range responses.

Automatic demos join up to two workers together. Observability installation
starts when the control plane is ready, while workers join. PostgreSQL starts
on worker-1 as soon as that worker is ready. Final scenario deployment waits
for these preparations and the required nodes. Reset and preparation errors
prevent further deployment.

A worker readiness check fetches only Nodes. Normal inventory refreshes fetch
Nodes, Pods and Services. Inspect additionally loads ConfigMaps, Deployments,
ReplicaSets and StatefulSets for the resource graph. Concurrent callers share
pending readiness and inventory requests. The graph refreshes when Inspect
opens and during subsequent polling while it is visible.

## Measurement

`bash scripts/performance/run.sh` runs five alternating before/after pairs.
Each VM starts with 2 GiB RAM and two virtual CPUs. The baseline uses the stock
Alpine root, copies k3s, extracts its runtime, and imports Pause, Headlamp,
Prometheus, kube-state-metrics and Grafana. The prepared variant boots the new
root with a fresh copy-on-write data disk and verifies its unpacked images.
Both start a real k3s server and deploy the same single-node observability
example. Completion requires all pods Ready, HTTP 200 responses from each
dashboard, Grafana database health, and real node metrics from kube-state-metrics.
Failures and infrastructure interruptions are recorded, never counted as
speedups. Workspace restarts interrupted two unfinished final-round attempts.
Both were excluded and their unfinished variants were rerun. The optional `podinfo` third
argument runs a smaller application health test instead of the default stack.

The benchmark measures guest startup with local assets, not a cold internet
transfer or the complete multi-tab website. Host filesystem caches are warm;
guest identities and writable state are fresh every run. Asset versions,
kernel, CPU count and memory are fixed. Shared host load is recorded because
other sessions can affect timing. Results are JSON lines in
`.cache/performance/startup.jsonl`; per-run logs are beside them.

`bun scripts/performance/polling.ts` checks five alternating rounds through the
real BrowserNode command/result protocol with controlled API responses. Its
request counts measure removed API work. Its JavaScript timings do not measure
Kubernetes or browser startup latency.

The prior streaming cache and coalesced-render improvements remain in place.
The recorded five-optimization benchmark used unkernel
`0.2.0-261127-3b71fa5` on both sides. No emulator execution-speed improvement is
claimed by those results. The later [runtime upgrade](upstream-review.md) needs
a separate before/after benchmark; it does not change those historical results.

## Functional verification

The prepared assets also passed a real two-node integration run over HTTP:

```sh
PREPARED_BASE_URL=http://127.0.0.1:42685/ bun run integration
```

Both nodes started with clean identities and independent writable overlays,
joined as Ready, and found their prepared containerd images. All six demo pods
became Ready. The guestbook wrote to and read from PostgreSQL on the worker;
Headlamp, Prometheus and Grafana returned HTTP 200. The run exited successfully
and stopped both VMs. This checks multi-node correctness, not multi-tab browser
startup speed.

# Browsernetes

A local Kubernetes playground for learning and experimentation. Each browser tab
runs one real Linux node through unkernel and WebAssembly, with k3s and containerd.
Start a control plane, add worker tabs, deploy workloads and inspect where pods
run. Close a worker tab to observe a node failure.

[Try it in your browser](https://michidk.github.io/browsernetes/).

![Cluster view of a three-node guestbook cluster: startup steps, a node card per tab with measured CPU and RAM, and pods placed on each node](docs/assets/cluster.webp)

The workspace has five views: Cluster, Experiments, Deploy, Inspect and Activity.
A terminal drawer provides kubectl and node shells from any view. Each worker tab
also shows its configured resources, measured CPU and RAM, Kubernetes readiness,
assigned pods, images, restarts, system versions and node activity. Updates come from the control plane;
stale or disconnected information is marked explicitly.

This project is separate from Side by Side. It does not include its browser
comparison interface, Nix store loader, desktop compositor or browser packages.

## Run locally

Requirements: Bun, Node 24.20+, Docker, Git and Go 1.24+. The kernel comes from
the pinned unkernel package; no local LLVM/Linux build is required. Preparing
container images still needs several GiB of RAM and disk space. The browser needs JSPI,
SharedArrayBuffer, a secure context, and cross-origin isolation.

```sh
bun install --frozen-lockfile
bun run artifacts    # verified k3s binary and Alpine image
bun run kernel       # prepares the matching upstream Kubernetes-capable kernel
bun run image        # arm64 guestbook OCI archive
bun run images       # pinned arm64 dashboard, database and pause archives
bun run prepare:nodes # prepares k3s and unpacked image storage, requires Docker
bun run build
bun run dev
```

Open the URL printed by the server and choose an example. The control plane
starts in the current tab; worker tabs join automatically. Observability starts
while workers join, and PostgreSQL starts when its worker is ready. Scratch
starts one node without applications.

The website reads a shared image containing k3s and unpacked application images.
Each node writes to its own temporary disk overlay. Emulation can still take
several minutes. Ready dashboard links work while the other apps start. Missing
images use the archive import path. Retry failed starter apps with **Install
starter apps** or **Reapply starter apps**. Click a node to open its shell.

- Headlamp opens directly with the demo service account and inspects the live
  Kubernetes API. No token needs to be copied.
- Prometheus scrapes itself, the Kubernetes API, kube-state-metrics and the sample application.
- Grafana opens its provisioned dashboard with anonymous administrator access
  and a Prometheus data source. No login is required.
- The guestbook and a separate PostgreSQL pod run on the first worker, or on
  the control plane if no worker exists when installed. Reloading the guestbook
  reads the same database.

**Reset cluster** destroys the VMs and deletes their ephemeral data disks. Keep the
control panel tab open while using guest applications.

## Share a demo

Deploy includes a small Podinfo Helm recipe with one replica per node and a
Headlamp manager recipe. Create demo link shares that configuration on this
static site. Opening a demo link boots the cluster and installs the example
automatically. If worker tabs are blocked, click Open worker tab to continue.
Reset cancels setup. Manifests & Helm also shares pinned repository/OCI charts
and values. Ordinary visits stay idle until you start a cluster.

Inspect shows resource ownership, Service selectors and pod placement. Starter
apps now include kube-state-metrics and Grafana panels for node readiness,
pods by node and container restarts. See [demo recipes and limits](docs/shareable-demos.md)
for the failover experiment and chart compatibility requirements.

## Connect a PC terminal

Inspect → Connect your terminal provides a short curl command that streams the
Python 3 bridge directly into memory. Pair the printed address, then open a
temporary shell for existing kubectl/Helm tools. Its private kubeconfig and local
ports are removed when the shell exits; existing user configuration is untouched.
This is experimental and requires browser local-network permission. See
[terminal bridge](docs/terminal-bridge.md) for prerequisites and verified limits.

## Terminal

Each worker receives a private kubeconfig that points to the control plane, so
`kubectl get pods -A` works from worker shells too. Containers use k3s's bundled
containerd runtime; inspect a node with `k3s crictl ps`.

The **kubectl · control-1** tab opens a root shell with kubectl connected to this
cluster. Worker tabs have their own Linux shells. The terminal uses xterm.js and
unkernel's real PTY, with ANSI colors, cursor control, scrollback, resizing,
shell history, tab completion, Ctrl+C and Ctrl+D. Its toolbar adds search,
copy, paste and clear controls, and detected web links are clickable.
Select text to copy it. Ctrl+Shift+C copies a selection; Ctrl+Shift+V pastes
through the browser. Clipboard buttons depend on the browser's clipboard access.

## Add workers and applications

Start with one control-plane node in the main tab. **Add worker tab** opens a new tab,
boots one Alpine Linux worker, and joins it to the cluster automatically. No
token needs to be copied. There are up to six node slots per run. The worker uses
the cluster's CPU and memory settings and has its own terminal and data disk.

**Deploy image** is a separate action. Enter a Docker image, select a
Ready node, and optionally enter its HTTP port to get an application link.
Configuration accepts a command as a JSON array and environment variables as
`KEY=value` lines. Images must support `linux/arm64`.

The worker pulls application images through the internet relay. If registry
access fails, upload a Docker-save `.tar` archive and enter the exact image tag
stored in that archive. Applications share the selected node's network, so use
a different port for each application on that node.

## Deploy manifests and Helm charts

In **Deploy**, open **Manifests & Helm** to paste or upload YAML/JSON, validate it against the
API with server-side dry-run, and apply it. Leave Namespace blank to honor the
manifest's namespaces and the kubeconfig default. A supplied namespace uses
kubectl's normal namespace checks.

The Helm form accepts chart repositories, OCI references, and uploaded `.tgz`
archives. Enter a release, an optional version, and values YAML. Preview renders
without applying; Install / upgrade runs `helm upgrade --install`. List releases
shows all namespaces. An empty namespace uses `default` for Helm.

**Install Headlamp** deploys a standalone in-cluster management UI through the
bundled compatibility chart. Open it after its pod is Ready; its service account
supplies demo administrator access without a login. Its resource editor and Helm
feature are enabled. This
example does not install the database or observability stack.

The first Helm operation downloads the verified Helm CLI into the control VM.
The artifact build pins Helm v3.19.0 and verifies both archive and binary hashes.
Charts keep their original configuration; they must fit this cluster's arm64,
network and storage limits. See [deployment details](docs/deployments.md).

## Scaling example

The distributed tile renderer uses Kubernetes Deployment replicas to render
independent PNG tiles across workers. Set the desired replica count, open live
traffic, and see completed tiles, latency, failures and the serving worker.
Close an added worker tab to stop that node; the proxy retries stateless tile
reads on surviving Ready replicas. Add a spare worker for Kubernetes to restore
capacity. The initial nodes remain in the control-panel tab.

This example has no database and needs only the small application archive.
It demonstrates horizontal scaling mechanics. Browser emulation timings do
not predict production throughput. Full multi-VM failover verification remains
pending due to shared machine resource limits. See the [walkthrough](docs/scaling-demo.md).

## Architecture

Each node has a dedicated Web Worker, a Linux kernel, an Alpine userspace, and
its own ext4 data disk in IndexedDB. CPU, memory and container isolation are
provided by Linux. The pinned unkernel 0.3.0 release includes the SMP kernel's
CPU/memory/cpuset cgroups and BPF device filters required by k3s. Every build
copies the kernel from the same package as the SDK. Nodes explicitly load the
SMP variant even when configured with one CPU, so those controllers remain
available. See the [upstream review](docs/upstream-review.md).

The guest node addresses are `10.77.0.1` through `10.77.0.6`. A TCP transport
connects node sockets through MessagePorts within the tab, with stream
backpressure. Only internet traffic goes through the configured Wisp relay.
The included workloads preload pinned OCI archives from the website, so initial
installation does not depend on registry access through the relay. Additional
internet access depends on relay availability.

k3s stores container data on the ext4 disk at `/data/k3s`. Its SQLite control
database uses `/tmp` to avoid slow database commits to IndexedDB. A control
plane process restart can therefore lose cluster state. This demo does not
restore clusters across page reloads. Grafana also keeps its temporary SQLite
database on a memory volume so its first-run migrations avoid IndexedDB writes.

The service worker routes `/apps/<session>/<application>/` to the owning tab,
which forwards HTTP through the guest's vsock connection. It does not proxy
requests to a hosted Kubernetes cluster. Guest applications stop responding
when the owning control panel closes.

The guest HTTP adapter keeps session cookies inside each VM, isolated by guest
origin and cookie path. This supports guest applications that require logins
without a server proxy. Browser-host cookies are not forwarded to guest applications. Guest
cookies disappear when the node stops.
They are not exposed through the application's `document.cookie` API.

The server only serves static files. It provides COOP/COEP headers, WASM MIME
types and byte-range responses for the guest filesystem. Any production static
host needs the same headers and Range support. Service workers require HTTPS
or localhost. This version uses the origin root and does not support subpath
hosting.

The topology shows the control plane above its workers, with each node's pods,
namespaces and readiness beneath it. Unscheduled pods appear separately until
Kubernetes assigns them to a node.

## Worker health and removal

Worker tabs send a heartbeat every five seconds. After 30 seconds without a
reply, the control panel marks the browser unresponsive and stops routing new
application requests to it. It keeps the VM alive so a suspended tab can recover.
Kubernetes readiness appears separately because kubelet status can lag behind a
closed or suspended browser tab.

Use **Drain & remove** to evict workloads, delete the Kubernetes node, close its
tab and delete its local disk. A failed drain leaves the VM running. Removal
protects the worker hosting the demo PostgreSQL pod. Close a worker tab to test
an abrupt failure. Remove the disconnected node explicitly
to free its slot. The control-plane tab must remain open.

Each tab keeps the screen awake while it is visible. Browsers can still suspend
background tabs.

## Shared guestbook

Install the demo applications, add two worker tabs, then click **Deploy guestbook
replicas**. The scheduler places one replica per worker. All replicas connect to
the existing PostgreSQL database. Open Guestbook, post a message and refresh to
see the answering node and pod change while the messages stay the same.

Close one worker tab, then refresh again. The browser
routes reads to a remaining Ready replica. Failed reads can retry another node;
writes are attempted once to avoid duplicate messages. Two replicas require two
workers. With fewer eligible workers, extra replicas remain Pending. After adding
a worker, deploy the replicas again to import their image into the new node.
PostgreSQL remains a single instance, so this demonstrates application failover,
not database failover.

**Services & request routing** shows actual Kubernetes Service selectors and the
pods they match. Per-node HTTP counts, failures and the latest request duration
show which node handled application requests. **Cluster activity** keeps the
latest 100 lifecycle events and displays the newest 40.

Kernel, runtime and bundled image downloads share a build-versioned browser
cache across tabs. Concurrent downloads are combined, older revisions are
removed when replaced, and byte-range reads work from cached assets. Browsers
that deny cache storage still download normally. Writable VM disks use separate
storage and never enter this asset cache.

## Distributed application example

The **Example Voting App** panel deploys Docker's existing voting application.
Install the demo apps, add two worker tabs, then deploy two voting workers.
Open voting and results, queue a batch of votes, and close a worker tab to
watch the remaining worker consume the shared queue. Redis and both web
frontends stay on the control node; PostgreSQL keeps its existing location.

See [the walkthrough and failover limits](docs/voting-app.md).

## Deliberate limits

- The node transport carries TCP, not arbitrary UDP or Ethernet traffic.
  Example pods use `hostNetwork`, explicit addresses and the guest resolver.
  Cluster DNS, an overlay CNI, ClusterIP load balancing and kube-proxy are
  disabled. A bridge CNI configuration permits kubelet readiness; arbitrary
  pod-network workloads are outside this demo's networking model.
- Memory and CPU settings are per node. One 2 GiB node reserves 2 GiB of guest
  memory, plus WebAssembly/JIT and browser overhead. Bundled container images
  are already unpacked in a shared immutable base; every node has its own
  writable overlay. Importing a missing or custom image buffers one archive
  at a time per node in JavaScript memory, then releases it.
- Everything is ephemeral. This is a demo cluster with administrative access,
  demo passwords, and no claim of production security or performance.
- HTTP app pages work through the service worker. Headlamp also has a client-side
  WebSocket bridge for pod logs and other streaming requests. Grafana Live and
  WebSockets in arbitrary application pages are not bridged. The control panel's
  node terminals connect directly to guest PTYs.
- Modern desktop browsers are the target. Mobile browsers may not have enough
  memory. Running many large applications under CPU emulation can be slow.

## Verify

```sh
bun run check
bun test
bun run check:charts
bun run integration
```

Integration boots the same WebAssembly kernel under Node, routes two nodes
through the same MessagePort transport, waits for Kubernetes readiness,
installs the example workloads, writes and reads a PostgreSQL message, and
checks application HTTP responses. By default it imports the pinned archives.
Use `PREPARED_NODES=1 bun run integration` to test the prepared local assets,
or set `PREPARED_BASE_URL` to the running static site to exercise HTTP disk
ranges. Prepared runs also check clean identities and separate writable overlays.
Browser verification also
exercises the service-worker path. Internet connections use direct host sockets
in the integration runner and a Wisp relay in the browser.

See [performance and measurement](docs/performance.md),
[measured results](docs/performance-results.md),
[the design](docs/design.md) and [third-party licensing](THIRD_PARTY.md).

## GitHub Pages

The Pages workflow builds the static site for
`https://michidk.github.io/browsernetes/`. Pull requests and branch pushes build
and validate the package. A push to `main` deploys it and checks the published
commit and required assets. GitHub Pages must use GitHub Actions as its source.

Pages cannot hold the prepared disk, which exceeds its size limit even after
compression. This variant starts each node with an empty private disk and
imports the bundled application images. Startup is slower than the prepared
local build. Images remain on the static site; boot does not need a container
registry relay. Content-addressed gzip blocks provide lazy root reads and keep
the published package below 998 MB. The service worker verifies each block and
adds the isolation headers needed by WebAssembly workers.

To package locally after generating the root and image archives:

```sh
bun run build:pages
bun scripts/check-pages.ts
```

The check uses a temporary loopback HTTP server, validates byte ranges and the
kernel hash, and boots real Linux through the compressed root. It stops the
server and VM afterward. It does not start the managed development preview.

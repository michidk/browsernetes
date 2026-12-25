# Browsernetes

## Product purpose

Browsernetes is a local Kubernetes playground for learning and experimentation.
Its central idea is one browser tab per real Linux/Kubernetes node. Users should
understand the cluster by adding tabs, deploying workloads, inspecting where
pods run, and closing a worker tab to observe failure and recovery.

The website is static. Linux, k3s, containerd, application routing and inter-tab
communication run on the visitor's device. Keep the control-plane tab open.
Do not introduce a backend or hosted cluster as a shortcut.

## Experience principles

- First visits show a concise example chooser: one-node observability, three-node
  guestbook/PostgreSQL, five-node Docker Example Voting App, then empty scratch.
  Every example includes observability; scratch installs no bundled workloads.
  Choosing a scenario makes the current tab control-1 and opens the Cluster view.
- Keep boot progress, node/pod topology and application links together in Cluster.
  Multi-node choices reserve worker tabs during the click, then join at most two workers at a time.
  Handle popup blocking with an explicit continuation action. Never promise
  background focus, which the browser controls. Reset returns to the chooser
  and closes waiting as well as running worker tabs.
- Lead with the cluster and the relationship between tabs, nodes and pods.
- Keep cluster management separate from application deployment.
- Organize the workspace into Cluster, Experiments, Deploy, Inspect and Activity.
  Do not append every new feature to a single long dashboard.
- Offer short, optional experiments with clear prerequisites and observable
  outcomes. Keep kubectl, raw manifests, Helm and arbitrary compatible images
  available for independent exploration.
- Every worker tab is a node workspace. Show its identity, browser connection,
  Kubernetes readiness, configured resources, assigned pods, images, restarts and
  relevant events, plus a real terminal. Never reduce it to a terminal alone.
- Show actual state. Distinguish configured memory from measured usage, browser
  responsiveness from Kubernetes readiness, and application failover from database
  availability. Mark stale or disconnected information explicitly.
- Closing a worker tab is the crash action. Drain & remove is the graceful action.
- Preserve the light blue palette. Use compact, readable tool layouts, deliberate
  spacing, concise copy, accessible controls and responsive navigation.
- Use plain interface copy. Remove promotional slogans, repeated local-runtime
  claims and decorative health indicators. Headings name the screen or task;
  instructions explain an action, prerequisite or consequence. Keep the requested
  "One tab. One node." line on the entry page only.
- Keep details and technical limitations available where useful without placing
  explanations between every primary action.

## Runtime boundaries

The transport carries TCP over MessagePorts through the control-plane page.
There is no overlay CNI, ClusterIP routing or cluster DNS. Bundled examples use
host networking and explicit addresses. PostgreSQL is a single instance.
Images must support linux/arm64. VM disks are ephemeral IndexedDB data, separate
from the immutable shared asset cache. Do not imply production security or HA.

Optional desktop access uses a visitor-run Python standard-library bridge bound
only to loopback. Keep it free of package installation and external relays.
Serve the Python source as a static file for curl. Use a temporary shell with
session-only KUBECONFIG, private temporary credentials, and cleanup on exit; do not
edit existing kubeconfigs, contexts, shell profiles or install a background service.
Preserve end-to-end Kubernetes TLS and explicit browser local-network permission.
The website must still work without running the optional bridge.

## Development

Use Bun and the existing TypeScript/Zod/xterm stack. Preserve the protocol's
origin and nonce checks. Validate new messages at the boundary and derive types
from their schemas. Use a feature branch. Follow the global managed GitHub
signing and attribution rules if publication is requested.

Run `bun test`, `bun run check` and `bun run build` for implementation changes.
For UI work, inspect the shared preview at desktop and narrow widths. For node
protocol changes, verify a real worker tab receives live data and still runs its
terminal and heartbeat. Avoid repeating expensive full-cluster image imports
when the change only affects layout.

## Shareable demos

Demo URLs contain a bounded, validated recipe or pinned Helm repository/OCI
configuration. Opening a valid demo URL automatically boots its control plane,
adds the required worker tabs and deploys the example once nodes are ready.
If the browser blocks a worker popup, provide an Open worker tab button and
continue automatically after that gesture. Reset cancels pending setup and must
not restart it. Lead linked launches with real setup progress and explicit
waiting/action guidance. Collapse manual deployment forms during automatic
setup so disabled Deploy controls do not appear to be the next required step. Invalid links and ordinary visits must not boot anything.
Never include live session IDs,
kubeconfigs or tokens. Values in URLs are public; do not suggest sharing secrets.
Keep bundled compatibility charts explicit about host networking and ARM64 image
requirements. Podinfo needs one ready node per replica and image imports on each
eligible node. A new replacement node needs the recipe reapplied to import images.

Resource relationships come from API ownerReferences, Service selectors and pod
placement. Do not describe these edges as network traffic. kube-state-metrics
provides Kubernetes object state, not measured CPU/RAM. Its account must stay
read-only. Metrics Server/HPA, service meshes and arbitrary unmodified charts
require networking capabilities this runtime does not currently provide.

The basic Podinfo template defaults to one replica independently of a running
shared link. Keep the optional three-node failover preset explicitly named.
Validate node capacity before enabling manual deployment, update it when inputs
change, and cancel pending automatic setup when a user deploys another recipe.


Prepared node assets are built with `bun run prepare:nodes`. The node root has
k3s installed. A fresh ext4 image contains only extracted k3s runtime binaries
and containerd content, metadata and unpacked snapshots. Never publish a running
node disk, credentials, server databases, certificates or workload data. Each
browser node uses its own writable overlay over the shared immutable base.
The base needs HTTP Range support. Cache disk ranges, never the full sparse disk.

The pinned unkernel package now includes the Kubernetes-capable SMP kernel.
`bun run build` refreshes the kernel from the installed SDK package; do not pair
a new SDK with the old custom kernel. Load it with `loadKernelModule(...,
{ smp: true })` even for a one-CPU node, which still needs SMP cgroup controllers.
Run `bun run check:runtime` for kernel/SDK changes and the prepared two-node
integration for changes affecting Kubernetes. Never clone running Kubernetes
checkpoints into new nodes: node identities, certificates and server state must
remain fresh and private to each node.

GitHub Pages uses `/browsernetes/`; browser asset URLs and guest application base
paths must use `sitePath()`. Preserve root hosting for the ordinary local build.
Pages packages content-addressed gzip blocks and empty private data disks because
the prepared disk exceeds its site limit. Keep the 998 MB package check and run
`bun scripts/check-pages.ts` after a Pages build. The managed preview remains
stopped unless the user asks to start it.

The published unkernel SDK has selective upstream JavaScript backports in
`patches/`, installed through Bun's patchedDependencies. Preserve the matching
kernel. When changing those patches, bump `src/runtime-version.ts` so browser
SDK URLs change too; use that version in builds and Pages checks.

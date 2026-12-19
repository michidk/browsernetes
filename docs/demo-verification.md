# Demo follow-up verification

Verified on 2026-11-28.

- Bun tests passed 46 tests with 225 assertions. New coverage checks shared
  recipe URL parsing and bounds, namespace-safe resource relationships and
  replica routing when a browser tab closes before Kubernetes updates readiness.
- TypeScript diagnostics passed with bun run check.
- Real Helm lint, packaging and template checks passed for Headlamp and Podinfo.
  Podinfo was rendered with one and three replicas.
- The static build produced the site, bundled charts and new image assets.
- The check:showcase script booted a real 2 GiB ARM64 Linux/k3s VM through unkernel.
  It imported pinned pause, Podinfo and kube-state-metrics images, installed
  Podinfo with Helm and applied the read-only metrics workload.
- Both application pods became Ready. Podinfo returned HTTP 200 with version
  6.17.0. kube-state-metrics returned actual node, pod and deployment series.
- The graph parser consumed live API objects and recovered Deployment ownership
  of a ReplicaSet, ReplicaSet ownership of a pod, Service selection and node
  placement. Kubernetes lists can omit per-item kind; endpoint types supply it.
- The check stopped the VM and deleted its temporary disk on completion.
- The public Podinfo chart archive matched the built file byte for byte.
- The existing managed preview passed listener, local HTTP and public HTTP
  checks at https://browser-kube.preview.k8s.lohr.dev/.

This pass verified the new workloads in the Node unkernel runtime, not a new
multi-tab browser session. Earlier multi-tab and responsive layout verification
is recorded in workspace-verification.md. The desktop bridge's browser
local-network permission limitation remains documented in terminal-bridge.md.

## Automatic demo startup

Demo links now boot their control plane and deploy after node readiness. The
startup coordinator has behavioral tests for serial worker creation, deployment
exactly once, popup blocking and gesture recovery, manual worker completion,
reset during an in-flight operation, and boot/deployment failures. The full
suite passes 51 tests with 240 assertions. TypeScript, static build and managed
preview health checks also pass. No new browser VM session was started for this
coordinator change; the prior live workload verification above still applies.

## Startup UX clarification

The linked-demo entry view now leads with startup progress and explicit waiting
or action guidance. Manual recipe/image/Helm controls are collapsed during a
linked launch. The popup action appears only when required, and the app link
appears only when an available application pod exists. A chart install reports
installation rather than claiming unknown pod readiness. Ordinary visits offer
an enabled Start demo action instead of a disabled deployment button.

The shared browser verified the three-node entry flow at 1280px and 390px widths.
It displayed real Starting Kubernetes progress, queued workers/application and
No action needed guidance. The mobile document width was 390px, with no page
horizontal overflow. Collapsed deployment controls were confirmed invisible.
Automated checks passed 55 tests and 255 assertions, TypeScript, the static build
and managed preview health checks.

## Recipe defaults and capacity validation

Basic Podinfo now defaults to one replica independently of the running demo URL.
A separate Podinfo failover preset explicitly requests three nodes. Switching
presets resets the replica input, and editing it recalculates requirements.
Deployment is unavailable when the existing cluster has insufficient ready
capacity, with its required and current node count shown before a click. Sharing
still allows a larger recipe because its link creates a new cluster. A manual
recipe deployment cancels the pending automatic recipe, preserving the existing
nodes and preventing the previous link from continuing to demand extra workers.

The shared browser opened a three-replica URL and verified that the manual basic
preset showed one replica. Selecting failover changed it to three; selecting
basic again restored one. The 390px document had no horizontal overflow.
TypeScript, build, preview checks and 62 tests with 291 assertions passed.

## Scenario chooser and node workspace

The initial page now offers single-node observability, three-node shared
guestbook, five-node Docker Example Voting App and empty scratch. Application
links and launch progress moved into Cluster alongside the actual node/pod map.
Example URLs use a validated `example` parameter and preserve legacy recipes.

The shared T3 browser checked the chooser at 1280px and 390px, with no horizontal
page overflow. Clicking scratch changed the current tab to the node workspace
and booted real Linux through Kubernetes API-server startup. Clicking guestbook
opened two real worker tabs immediately; their authenticated channels delivered
"Waiting for the control plane" status while the control plane booted. Reset
closed both waiting workers, cleared the URL and returned to the chooser.
No browser console errors appeared in these checks. The complete three- and
five-node image installation was not rerun for this UI change.

Scenario installer tests verify scratch performs no installation, single-node
installs observability without PostgreSQL or an absent guestbook scrape target,
guestbook waits for PostgreSQL then deploys two replicas, voting deploys four
processing workers and registers its routes, and reset cancels preparation.
All 67 tests and 310 assertions pass, along with TypeScript, LSP diagnostics,
the static build and the managed preview health check.

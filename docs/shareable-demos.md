# Shareable demos

Deploy offers a small Podinfo application and the existing Headlamp manager.
A valid demo link immediately boots a fresh control plane, adds the required
worker tabs and deploys the recipe after the nodes become Ready. If the browser
blocks a worker popup, click Open worker tab to continue. Setup then resumes
automatically. Reset cancels pending setup. Ordinary visits without a demo
parameter stay idle, and invalid demo links do not boot anything.

For Podinfo, choose one replica per ready node, up to six. The recipe imports the
pinned ARM64 image on every ready node and installs browser-podinfo 0.1.0 with
Helm. It creates a Deployment and Service. Kubernetes creates its ReplicaSet and
pods. Inspect shows their ownership and Service selection, including the node
running each pod. The application link returns Podinfo's response through the
existing local browser proxy.

Open a three-replica demo link. It starts the control plane and two workers,
then deploys three replicas. Allow worker popups or use the provided button.
Close a worker tab, then refresh
the application response. Routes exclude the closed tab immediately, even while
Kubernetes retains its previous Ready condition. The scheduler cannot place two
replicas on one node because they share host port 9898. Add a replacement worker
and deploy the recipe again to import its image. Kubernetes can then restore
capacity after its normal node eviction delay. Podinfo's response link selects
an available replica; use the renderer experiment to see concurrent requests
spread across workers.

The bundled chart adapts Podinfo 6.17.0 for host networking. It is separate from
upstream's standard chart. It uses readiness/liveness probes, resource requests,
a memory limit and required anti-affinity. The archive is built with the static
site; image digests are recorded in src/images.ts. There is no backend service.

In Manifests & Helm, choose a repository or OCI chart, pin its version and click
Create chart demo link. The URL includes release, namespace, source and values.
Opening the link boots an empty cluster and installs that configuration. Uploaded chart archives
cannot be embedded in links. URLs are bounded in size and contain plain text
values; exclude credentials. A link shares a setup, not a running cluster or data.
Standard charts still need compatible ARM64 images, host networking and explicit
service addresses. Sharing a chart does not automatically adapt its networking.

# Observability

Install starter apps includes kube-state-metrics 2.20.0 on the control plane.
Its separate service account can only list/watch the supported resources.
It reaches the API at its explicit address with the projected token and CA.
Prometheus scrapes its host port 8081. Grafana adds Kubernetes node readiness,
ready pods grouped by node, and container restarts by pod. These are API object
states, not measured CPU or memory, and Kubernetes updates may lag a closed tab.
The node inventory separately shows the immediate browser connection state.

Inspect's resource view reads Deployments, ReplicaSets, StatefulSets, Pods,
Services and ConfigMaps. It follows owner UIDs and namespace-scoped selectors.
These edges describe ownership, selection and placement. They do not describe
network connections. Failed refreshes retain the last view with a stale warning.

The research recommended KubeView, Metrics Server/HPA and optional logs/traces.
This implementation uses native resource relationships because KubeView requires
streaming SSE and root-relative API routes that the buffered guest proxy does
not yet support. Metrics Server/HPA need a verified API aggregation path and
service networking. Service meshes need additional networking support and more
resources. Those tools remain future platform work; this demo does not offer a
nonfunctional install button or label manual scaling as autoscaling.

# Verify locally

Run `bun test`, `bun run check`, `bun run check:charts` and `bun run build`.
Then `bun run check:showcase` boots one real Linux VM, imports only the small
application and metrics images, deploys them and checks live API relationships
and metrics. It uses temporary disk storage and removes it when finished.
See [the recorded checks](demo-verification.md) for results and limits.

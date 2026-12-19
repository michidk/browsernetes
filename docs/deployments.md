# Manifests and Helm

The deployment panel sends operations to the browser's control-plane VM.
Manifests use kubectl over stdin, including server-side dry-run validation.
Helm runs there as a pinned Linux arm64 binary. It supports chart repositories,
OCI references and uploaded .tgz charts, custom values, template previews,
upgrade/install and a list of releases. Output reports command success;
Kubernetes readiness remains visible separately in Workloads.

The standalone Headlamp example is a small bundled Helm chart using the same
pinned Headlamp image as the existing demo. It runs on control-1 with host
networking, an explicit API address, port 4467 and a session-specific URL.
Its Helm feature is enabled. The chart creates a demo admin service account;
Headlamp uses it directly through a mounted kubeconfig, so no login is needed.
This tool runs inside the guest
cluster. Installing it does not require PostgreSQL, Grafana or Prometheus.

Arbitrary manifests and charts are accepted without rewriting their network or
storage configuration. They must use arm64-compatible images and settings that
fit this cluster. It has no cluster DNS, overlay network, general ClusterIP
routing, ingress controller or dynamic storage provisioner. The node terminals
remain available for commands and troubleshooting. Registry and chart downloads
depend on the Wisp relay; uploaded archives avoid chart repository downloads.
Image archives are separate from chart archives.

All cluster data, including Helm release records, is ephemeral. The host's real
Kubernetes cluster and credentials are not used by these controls.

## Verification

`bun test` checks input validation, literal stdin handling, namespace behavior,
and the distinction between preview and install operations. `bun run check:charts`
uses the real pinned native Helm CLI to lint, package and render the Headlamp
chart, then validates its Kubernetes objects, network configuration and feature
flags. Browser checks cover the deployment controls and source selection.

An actual guest-cluster Helm install and the Headlamp resource/Helm workflows
have not been exercised. The full multi-VM run remains blocked by the shared
machine resource budgets. Generic chart compatibility is not established by
successful chart rendering.

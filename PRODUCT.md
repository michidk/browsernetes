# Browsernetes

A static, local Kubernetes playground. One browser tab runs one real Linux node.
People use it to learn how nodes, pods, deployments and Services relate, and to
experiment through examples, kubectl, manifests and Helm without a server.

The entry page offers single-node observability, a three-node shared guestbook,
and a five-node Docker Example Voting App, followed by an empty scratch option.
Choosing one starts the current tab as the control plane. Every example installs
Headlamp, Prometheus and Grafana; scratch installs no bundled workloads. Startup,
node/pod topology and application links share the Cluster view. All scenarios
support adding nodes and deploying images, manifests or Helm charts afterward.

The core loop is choose a cluster, add worker tabs, deploy an application,
observe placement, close a worker and inspect what changes. Experiments are
optional. Independent exploration must remain available.

The main page manages the cluster. Worker tabs show the node's live identity,
resources, pods, images, events and terminal. The control page must stay open.
The product is ephemeral, targets modern desktop browsers and uses arm64 images.
It has TCP transport through the control page, no ClusterIP or cluster DNS, and
single-instance demo databases. Preserve these constraints visibly and honestly.

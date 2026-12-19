# Kubernetes in a browser

Browsernetes is an independent project. Real Linux kernels and Kubernetes run
on the visitor's machine; the web server supplies static files. The default
cluster starts with one control-plane node in the main tab. **Add node** opens
one worker in a new same-origin tab, up to six nodes total. The tabs establish
a MessageChannel using an origin-checked handshake and a random nonce. The
control plane supplies the Kubernetes join token over that channel automatically.
No manual token exchange or signaling server is needed. Closing a worker tab
stops that node; the main tab must remain open for routing. Adding a node does
not import or deploy application images. Application links follow the pods'
actual placement, so adding workers does not move existing applications.

## Runtime

Each node runs the pinned unkernel aarch64 Linux WebAssembly runtime in its own
Web Worker. Alpine supplies userspace, and k3s supplies Kubernetes, containerd,
and runc. k3s avoids MicroK8s' snapd and service-manager requirements. The pinned
upstream SMP kernel enables CPU and memory cgroups, BPF device filters, keys and
netfilter support needed by the runtime. The SDK and kernel come from the same
package release. The loader selects SMP even for one guest CPU.

Every node has an ephemeral writable overlay over the prepared 8 GiB ext4 data
disk in IndexedDB. The default
configuration gives each node 2 GiB of guest RAM and two CPU threads. These are
reservations, not measurements of host memory use; WebAssembly compilation,
container image imports and the browser add overhead.

```mermaid
flowchart TB
  Page[Website: topology, node terminals, lifecycle]
  SW[Service worker: application HTTP proxy]
  Control[Control-plane worker: Linux, k3s, Headlamp, Prometheus, Grafana]
  Worker[Worker: Linux, k3s agent, guestbook, PostgreSQL]
  Assets[Static host: website, kernel, userspace, OCI archives]
  Relay[Wisp relay: optional internet traffic]
  Assets --> Page
  Page --> Control
  Page --> Worker
  Control <-->|TCP over MessagePorts| Worker
  SW --> Page
  Control --> Relay
  Worker --> Relay
```

## Network and applications

Node addresses are 10.77.0.1 through 10.77.0.6. The transport forwards TCP
connections directly between VM sockets through MessagePorts with stream
backpressure. Internet connections use the selected Wisp relay. The runtime
does not forward arbitrary UDP or Ethernet, so the included pods use host
networking, explicit addresses, and the guest resolver. An overlay network,
cluster DNS and kube-proxy are disabled. A bridge CNI configuration allows
kubelet readiness. This limits arbitrary pod-network workloads.

Pinned arm64 OCI archives are downloaded from the static host and imported into
containerd sequentially. The preparation script pulls images by digest; archives
retain their image tags. Demo pods use those tags with imagePullPolicy Never. Initial
installation therefore does not depend on public container registries through
the guest relay. Headlamp, Prometheus and Grafana run on the control plane;
PostgreSQL and the guestbook run on the first worker available at installation,
or on the control plane for a single-node cluster. Their placement stays fixed
when more workers join.

Adding workers does not deploy applications. The application form creates a pod
in browser-apps on a selected Ready node. It accepts arm64 Docker images from a
registry or a Docker-save archive, command and environment overrides, and an
optional HTTP port. Image imports are serialized per node, including imports
started by separate deployment controls.

Containerd uses overlayfs on `/data/k3s`, backed directly by the ext4 data disk.
k3s uses a temporary SQLite database under `/tmp` because database commits to
IndexedDB are slow. The cluster is not recoverable across page reloads.

The service worker routes /apps/<session>/<application>/ to its owning control
panel, which forwards HTTP to the VM. Application links open separate tabs;
the control panel must stay open. Headlamp pages load a WebSocket adapter before
their frontend starts. The adapter transfers a private MessagePort through the
service worker and control panel to the node worker, which performs the HTTP
upgrade and carries WebSocket frames over guest TCP. Logs stream without an
external WebSocket server. Grafana Live and arbitrary application WebSockets
are not bridged. The website's Linux terminals connect directly to guest PTYs.

## Lifecycle and verification

Startup requires a user action. Readiness and workloads come from the live
Kubernetes API. Stop terminates workers, rejects outstanding requests, releases
the session lock and removes that session's disks. A new run removes abandoned
disks without touching another active session.

The integration runner boots the same kernel and startup scripts under Node,
uses the same TCP transport and OCI archives, checks two Ready nodes and five
Ready pods, writes and reads PostgreSQL through the guestbook, and checks
application HTTP responses. Browser verification additionally exercises the
website and service-worker proxy. This is an ephemeral learning environment
with demo credentials and administrative access.

The [tile rendering example](scaling-demo.md) adds scheduled stateless replicas,
replica-aware HTTP routing and a traffic page. Initial nodes share the control
panel; added workers own their VM in another tab linked through MessagePorts.

## Browser health, routing and cache

Worker MessagePorts carry ping/pong messages every five seconds. A 30-second
heartbeat timeout marks the browser unresponsive without terminating its VM.
A reply restores the connection, then a Kubernetes API poll confirms readiness.
Closed tabs remain failed until explicitly removed. Graceful removal drains
before deleting the node and its local disk; a failed drain leaves the VM alive.

The control page records a bounded activity history and HTTP counts per
application and node. Service inventory comes from the Kubernetes API and maps
selectors to pod labels. This view does not implement ClusterIP networking.
Distributed guestbook HTTP requests use Ready pod placement to choose worker
port 8082. Read requests may retry another replica; writes are never replayed.
All replicas use the original PostgreSQL address and required pod anti-affinity
keeps them on separate workers.

The module service worker caches only assets listed in a SHA-256 build manifest.
Cache keys include the content revision. Concurrent downloads share a promise,
and a successful replacement removes older revisions of that asset. Range reads
return 206 responses from the cached full asset. Cache failures fall back to
ordinary downloads. The registration bypasses HTTP caches when updating the
service worker and its imported modules. IndexedDB VM disks remain separate.

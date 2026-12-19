# Distributed tile renderer

The example renders independent Mandelbrot tiles. Each request carries all its
inputs and can run on any replica. No session or database is needed. The page
shows the serving node, elapsed time, completed tiles and failed requests.

Kubernetes runs a Deployment with one replica per worker at most. Required pod
anti-affinity prevents host-network port collisions. The control plane is
excluded. Scaling changes the replica count; it does not create nodes. Adding
a worker boots Linux in another same-origin tab and joins the existing cluster.
Closing that tab kills the VM. The client retries failed tile reads on another
healthy replica. Kubernetes subsequently detects the lost node and reconciles
the Deployment. A spare worker is required to restore the full replica count.

The browser proxy discovers Ready renderer pods from Kubernetes and routes
requests across their current nodes. It retries only this stateless GET workload.
The page's concurrency control generates demand; it is not an autoscaler.
Measurements include browser proxy and emulation overhead. This demonstrates
horizontal scaling behavior, not production throughput or database failover.

New worker tabs need the same browser profile and origin as the control panel.
The control panel must stay open for routing and scheduling. Cross-browser and
cross-computer peering, highly available control planes and PostgreSQL failover
remain outside this example.

## Try it

1. Start the control-plane node and wait for Ready.
2. Select **Add node** twice, allowing each worker tab to open and join
   automatically before adding the next.
3. Set rendering replicas to 2 and select **Apply replicas**. This example
   imports only the small application and pause archives. The dashboards and
   PostgreSQL demo do not need to be installed.
4. Open live traffic and start with 2 concurrent requests. Tiles show the worker
   that rendered them. Increase concurrency to create more pending work.
5. Close the added worker tab. Its node stays visible as failed. Traffic can
   continue on the surviving replica; an in-flight request may need a retry.
6. Add another worker tab, then select **Apply replicas** to load the rendering
   images onto it. The Deployment restores its desired replica count after
   Kubernetes detects the lost node and removes its pod. This can take a minute
   or longer.

The control plane runs in the control-panel tab. Each worker owns its
VM in a separate tab. Six node slots are available per run, including closed
workers; reset starts a new cluster. One replica per worker bounds available
capacity. Pending replicas are visible in Workloads.

## Verification

Go HTTP tests exercise real PNG rendering, deterministic inputs, serving identity,
metrics and bounded input rejection. Bun tests exercise scheduler constraints,
replica discovery, failed-tab exclusion, and retries to another replica. A native
Docker smoke run checked health and eight concurrent tile requests. The shared
browser checked cross-tab command delivery and detected a closed worker tab
without booting a VM.

The full Kubernetes rendering and tab-failure sequence has not been run. Shared
machine disk and memory budgets prevented a new multi-VM run. No throughput
improvement or Kubernetes rescheduling result has been measured yet.

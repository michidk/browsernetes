# Choose a cluster

The first visit offers three examples and Start from scratch. Choosing one turns
the current page into control-1 and starts Linux and Kubernetes immediately.
The Cluster view owns startup progress, node/pod placement and application links.
Deploy, Inspect, Experiments and the terminal remain available in every scenario.

| Choice | Nodes | Installed workloads |
| --- | --- | --- |
| Single node | 1 | Headlamp, Prometheus, Grafana and kube-state-metrics |
| Shared guestbook | 3 | Observability, PostgreSQL, guestbook and two distributed guestbook replicas |
| Distributed voting app | 5 | Observability, the starter database, Redis, vote/results frontends and four processing workers |
| Start from scratch | 1 | No bundled workloads |

The voting app uses the existing Docker Example Voting App images. Its queue,
processing workers and database give the five-node topology a concrete purpose.
The database remains a single ephemeral instance. Closing its tab loses database
availability; closing another worker demonstrates reduced processing capacity.

Example links use `?example=single`, `?example=guestbook`, `?example=voting` or
`?example=scratch` and start automatically. Existing bounded recipe links still
work. Ordinary visits do not allocate VMs. Reset stops the cluster, closes its
worker tabs, clears the launch URL and returns to the chooser.

Multi-node choices try to open worker pages synchronously during the click.
Those pages connect through the existing origin/nonce-checked MessageChannel
and wait without booting their VMs. Workers boot and join serially after the
control plane is Ready, limiting compilation and memory pressure. Reset closes
both waiting and running tabs. A closed waiting tab is discarded. If the browser
blocks opening a worker, startup offers Open worker tab to continue. Browsers
control whether newly opened pages appear in the background.

Each node defaults to 2 GiB guest RAM, so the five-node choice reserves 10 GiB
plus browser overhead once all nodes run. Applications still use host networking
and explicit node addresses, with no overlay CNI, ClusterIP routing or cluster DNS.
The static site has no hosted cluster or server component.

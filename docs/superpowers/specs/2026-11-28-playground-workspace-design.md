# Kubernetes playground workspace

The user wants a coherent learning and experimentation tool while preserving the
existing palette and the one-tab-per-node idea. The present layout combines all
forms in one long column; the terminal-only worker view hides node context.

Use a workspace with Cluster, Experiments, Deploy, Inspect and Activity views,
and an accessible terminal drawer. Keep examples optional and advanced tools
intact. Alternatives considered were a mandatory lesson wizard, which obstructs
independent experimentation, and a dense resource dashboard, which hides the
browser-tab idea. The workspace supports both exploration and short guided tasks.

Each worker receives validated node snapshots over its existing MessagePort.
Snapshots contain identity, readiness, configured resources, actual Kubernetes
node information, assigned pods with images/restarts and relevant activity.
Report last-update age and stale/disconnected states. Do not poll Kubernetes
separately from every worker or couple UI updates to terminal output.

Keep the static architecture, real terminals, heartbeat and origin/nonce checks.
Record product purpose and UI rules in project AGENTS.md. Verify navigation,
keyboard focus, narrow layouts, preserved forms, tests and a live worker's data.

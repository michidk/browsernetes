# Workspace redesign verification

The shared Browsernetes preview was checked at 1280px and 390px widths.

- Cluster, Experiments, Deploy and Inspect layouts render with the existing blue
  palette. Navigation shows only the selected view and returns to the top.
- Deployment form inputs survive switching views. There are no duplicate IDs.
- Narrow layouts have no document-level horizontal overflow. Navigation and
  tables scroll within their containers.
- The terminal fits when its drawer opens and after resizing to a narrow width.
- A real control plane booted and Add worker tab opened a second Linux VM.
- The worker received live snapshots through the authenticated MessagePort,
  progressing from joining to Ready and displaying Alpine Linux v3.24,
  kernel 7.3.4+ (arm64), k3s v1.37.2+k3s1 and containerd 2.3.7-k3s1.
- A real `learning-check` pod placed on worker-1 became Ready. Its namespace,
  container image and zero restarts appeared in the worker inventory.
- Pausing only node snapshots while keeping VM traffic and heartbeat active
  displayed the stale-data warning. It cleared when live updates resumed.
- All five views were checked at 390px, with exactly one visible view and no
  page overflow. The image deployment input survived navigation.
- Closing the worker tab marked it Closed and its pod unavailable, even while
  Kubernetes still reported its last Ready condition. The verification cluster
  was then reset and its ephemeral disks removed.
- Typing `hostname` through the worker's xterm terminal returned `worker-1`.

Automated validation: `bun test` passed 37 tests with 175 assertions,
`bun run check` passed and `bun run build` completed. The managed preview doctor
passed its listener, local HTTP and public HTTP checks.

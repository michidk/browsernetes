# Local cluster experience implementation plan

Goal: implement the approved browser-only lifecycle, routing, caching and distributed guestbook improvements.

Architecture: retain real k3s nodes. Track browser responsiveness separately from Kubernetes readiness. Route HTTP locally through the control page to Ready pods selected by actual Service selectors. Keep PostgreSQL at its existing address, and deploy guestbook replicas on worker nodes using port 8082. No backend or overlay is introduced.

- [x] Add heartbeat monitoring with recovery and distinct closed/unresponsive states; record bounded lifecycle events.
- [x] Add graceful drain/removal and treat closing a worker tab as a crash. Never force past a failed drain or remove the control node. Closed nodes can be removed explicitly.
- [x] Offer wake locks on control and worker pages, reacquire only while requested and visible, and show unsupported/denied/released states.
- [x] Add versioned shared Cache Storage for immutable kernel/runtime/image downloads, deduplicate concurrent fetches, retain normal Range behavior and degrade gracefully when storage is unavailable.
- [x] Add actual Service inventory, Ready backend mappings and request telemetry; state clearly that application HTTP routing happens in the browser.
- [x] Add distributed guestbook manifest and controls, preload every eligible node, preserve existing PostgreSQL placement and messages, and expose node/pod identity on every response.
- [x] Test heartbeat transitions, failed drains, cache reuse/invalidation, routing failover and POST semantics, and manifest placement. Build the ARM64 guestbook image, run the existing checks and verify the multi-tab workflow.

Constraints: Bun tooling; existing feature branch; no publication requested. Keep writable VM disks separate. Browser memory APIs are estimates, so display limits without claiming a guaranteed available-memory figure. Closing a tab remains an abrupt failure; only explicit removal drains. Redis/PostgreSQL remain single instances.

## Verification results

- `bun test`: 36 tests, 167 assertions, no failures.
- `bun run check`, real Helm chart checks, ARM64 guestbook image build and production build passed.
- Managed preview doctor passed local and public HTTP checks.
- Shared T3 browser ran one control node and two separate worker tabs, all Ready.
- Suppressing worker ping forwarding for 40 seconds marked it Unresponsive; restoring forwarding recovered the same VM without restarting it.
- Cache Storage contained hashed kernel, SDK, root filesystem, k3s and image assets. Cached byte-range requests returned 206 with the expected bytes and Content-Range. Wake-lock permission denial appeared in the UI.
- Two scheduled guestbook replicas answered alternating requests on worker-1 and worker-2. Both read the message created before replica deployment. A write through worker-2 reached the shared database.
- Simulating a worker-2 crash immediately excluded it despite Kubernetes still reporting Ready. Three subsequent reads and a new write returned 200 through worker-1. The guestbook page displayed all three messages.
- Removing the crashed worker and draining the remaining worker both completed. Only the control-plane disk remained in IndexedDB after removal.
- Startup was slow in this browser session. An initial bootstrap timed out, and one replica apply needed a retry after kubectl's OpenAPI request timed out. The successful run used the default 2 GiB per node and imported application images after control-plane readiness.

The separate crash button was removed at the user's request. Closing a worker tab is the crash action; graceful drain/removal remains in the control panel.

Add node also reused worker-1 after removal, joined it to Kubernetes and opened a fresh Linux shell in the selected terminal.

# Upstream runtime updates

## December 27 backport

- `982f296`: when the reader of `vm.output` leaves (a cancelled read or an
  aborted pipe), console output stops being queued for it. Before, the next
  console write threw inside the kernel's write path and could stop the VM.

`src/runtime-version.ts` moved to revision `.2` so browsers load the patched
SDK. `bun run check:runtime` now aborts the console pipe and checks that the
guest still writes to its console and runs commands.

Later upstream performance work (`c9b4a84` memory views and checksums,
`c509229` secondary CPU pre-start, `fbfe227` terminal frame parsing) and the
kernel/JIT fixes need the next SDK and kernel release; the published SDK has
diverged too far for clean JavaScript backports.

## December 25 backports

Browsernetes uses the published `unkernel@0.3.0-261211-8c60aa6` SDK and matching
SMP kernel with a Bun package patch containing these upstream changes:

- `294f21348e`: OPFS gathers fragmented writes and scatters reads in bounded
  512 KiB spans, reuses a sequential read window, and invalidates it on writes
  and discard. Short writes remain dirty and failed requests wait for sibling
  transfers before releasing guest buffers. The backport is available for
  explicit OPFS disks; existing Browsernetes nodes still use IndexedDB.
- `e4ac8d8e09`: base disk reads avoid the intermediate copy in CowDisk when the
  requested blocks have no overlay changes. ZeroBase fills caller views directly;
  FileBase reads into them. Read-only base disks use the same path. Subclasses
  overriding only `read()` retain their behavior.
- `6e96290737`: HTTP request bodies are sent when Firefox's Request implementation
  has no `body` getter, including explicitly supplied streams.
- `b078c0f825`: TCP responds to keepalive and zero-window probes without answering
  ordinary ACKs, which would otherwise cause an ACK loop.

The patch is applied by `bun install --frozen-lockfile`, in local development and
CI. The browser runtime URL has a Browsernetes revision suffix so previously
cached SDK modules cannot hide the backports. The kernel binary is unchanged.

These are selective JavaScript backports, not an upgrade to upstream main.
The newer JIT and scheduler changes require building and checking a new matching
kernel/SDK release; they are not included. The prepared HTTP disk keeps its existing
IndexedDB overlay; the Pages data-disk configuration also remains on IndexedDB. Upstream's split
HTTP images do not replace our content-addressed gzip block transport, which
already fits static Pages hosting. No startup speedup percentage is claimed.

Verification passed 102 tests (425 Bun expectations), TypeScript, chart checks,
formatting, the ordinary build and the Pages build. One- and two-CPU Linux checks
covered cgroups, real CPU counts, k3s, mounted files and PTYs. Pages checks passed
packed byte ranges and a real Linux boot through the HTTP root. The built browser
SDK imported successfully and matched the patched installed module by SHA-256;
the kernel hash remained unchanged. The Pages package was 912,271,987 bytes.

The prepared two-node integration passed with separate writable overlays, both
nodes Ready, six Ready pods, PostgreSQL writes/reads and HTTP 200 from Headlamp,
Prometheus and Grafana. An initial run was stopped while awaiting readiness; the
rerun's expanded diagnostics identified Grafana's first-start database migrations
and completed successfully. Both VMs stopped. No browser UI check or new startup
speed benchmark was run; the managed preview was not started.

## December 17 update

Browsernetes now pins `unkernel@0.3.0-261211-8c60aa6`, source commit
`8c60aa603a3e57e385b2abc7217702faf9a6cf81`. The matching SDK/kernel release
includes improved concurrent HTTP disk reads in browsers, faster kernel CRC32
and CRC32C, smaller console-output backlogs, terminal-listener notifications
and additional ARM JIT improvements. Native tooling now requires Node 24.20+.

The upstream browser disk reader uses `?kwb=<block>` URLs to give each block a
separate browser HTTP cache entry. Our service-worker cache accepts that query
only for disk assets, and stores the bytes by asset digest and requested range.
The same range can therefore be reused between the plain URL and block URLs,
and across node tabs. Other query parameters still bypass this cache.

Range requests preserve the SDK's HTTP cache mode, including `no-store` for
requests avoiding a busy browser cache entry. A `reload` retry bypasses our
saved response and waits for any older write of that range before replacing
it. Regression tests exercise actual SDK block reads, repeated cache instances,
cache modes, refresh replacement and rejected query parameters.

The newer JIT overhaul and fragmented I/O batching on upstream main are not in
this published release. No custom kernel build or unreleased SDK/kernel mixture
is introduced. No new performance percentage is claimed by this update.

Verification passed 86 tests and 400 assertions, TypeScript, formatting and the
production build. The built web SDK imported successfully, and the versioned
kernel matched the installed package and asset manifest by SHA-256. One- and
two-CPU Linux checks passed. The prepared two-node integration passed with both
nodes Ready, six Ready pods, PostgreSQL writes and reads, and HTTP 200 from
Headlamp, Prometheus and Grafana. Both VMs stopped cleanly. One unfinished
integration attempt was interrupted by a workspace restart and was retried;
it was not counted as a completed test. The preview remained stopped. No
browser UI check or new before/after performance benchmark was run.

## December 8 update

On December 8 Browsernetes upgraded to `unkernel@0.3.0-261208-e33fa0c`, source commit
`e33fa0cd7c874eda0f3d586eb58832b14ccea7b1`. This matching SDK/kernel release
includes the performance changes identified in the December 6 review:

- SIMD packet checksums and zero-block scans, with JavaScript fallbacks.
- Faster reconstruction of the SMP kernel bundle and parallel disk opening.
- Larger guest data translation caches, better JIT code retention and more ARM
  floating-point, vector, multiply, CRC and SHA instructions compiled inline.
- Earlier CPU-worker preparation and deferred secondary CPU startup, including
  the fix for starting those CPUs when CPU 0 stays busy.
- Periodic kernel yields to the host and a fix keeping SMP allocation available
  under memory pressure, where fork or creating a cgroup could otherwise fail.
- JIT garbage-collection fixes and stricter HTTP range validation before disk
  data is cached. Read-only host-file reads can run on their requesting CPU;
  this benefits native file-backed runs rather than browser HTTP disks.

The browser's explicit SMP loader now requests the default HTTP cache policy
for the versioned kernel URL. The service worker still caches by asset hash.
The SDK and kernel are refreshed together, retaining the prepared container
images and independent writable disks. Optional swap remains disabled.

This upgrade does not claim a new measured startup speedup. The previous
performance report remains a record of the earlier optimization batch.

December 8 verification passed 81 tests and 373 assertions, TypeScript checks,
formatting and the production build. The one- and two-CPU runtime checks passed.
The built browser SDK imported successfully, and its versioned kernel matched
the installed package. `PREPARED_NODES=1 bun run integration` verified two Ready
nodes with separate writable overlays, prepared images, six Ready pods,
PostgreSQL guestbook writes and reads, and HTTP 200 from Headlamp, Prometheus
and Grafana. Both VMs stopped cleanly. This used local file-backed prepared
assets and the native SDK. The preview stayed stopped; browser UI checks and a
new before/after benchmark were not run.

## December 6 review

On December 6 Browsernetes upgraded to `unkernel@0.3.0-261202-b033dc7`, replacing
`0.2.0-261127-3b71fa5`. That was the latest published package checked during that
review. The SDK and kernel are upgraded together, using the release's matching
initramfs and SMP kernel. Each build refreshes the kernel automatically. The
browser loads the kernel from the same versioned directory as the SDK, so an
older service worker's cached kernel cannot be combined with a newer SDK.

## Included from unkernel

- [Kubernetes kernel support](https://github.com/pithings/unkernel/commit/708a18e)
  and [BPF device filters](https://github.com/pithings/unkernel/commit/bf46d83)
  replace our custom kernel build and its LLVM toolchain scripts. The upstream
  SMP kernel supplies memory, CPU and cpuset cgroups. Loading SMP explicitly
  preserves those controllers for one-CPU nodes too.
- [JIT rework](https://github.com/pithings/unkernel/commit/07f198b) includes
  compiled-code chaining, more precise code invalidation and fused multiply-add.
  The release also includes additional floating-point/vector translations and
  Safari chaining. These improve the engine used by k3s and container workloads;
  no new Browsernetes speedup percentage has been measured for this upgrade.
- [VM teardown](https://github.com/pithings/unkernel/commit/f06079e) releases
  stopped kernel stacks. Idle WASI workers also terminate with the VM.
- [CPU reporting](https://github.com/pithings/unkernel/commit/55b582b) exposes
  the CPU count actually provided and why it may be limited.
- Disk fixes preserve discards during an in-flight save and complete short
  host-file transfers. Cached distro downloads avoid unnecessary network and
  full-file hashing. Boot cancellation no longer stops an already running VM.

The browser worker and all native preparation, integration and benchmark
harnesses use the SDK's SMP loader. Compiling the raw bundle directly selects
its single-CPU kernel, losing the controllers k3s requires.

## What Undroid contributes

[Undroid](https://github.com/michidk/undroid) is an Android-focused fork of the
same runtime. Its useful patterns include immutable build-addressed range
caching, matching runtime and prepared assets, verifying startup health over
HTTP, and falling back when browser storage is unavailable. Browsernetes
already has range caching and storage-failure fallback. This change adopts the
same requirement that the SDK and kernel travel together in a build, and
verifies that our existing prepared disks work with the new runtime over HTTP.

Undroid's compressed checkpoints are useful for Android's expensive framework
startup. Reusing an initialized Kubernetes node would duplicate node identities,
certificates or datastore state. Browsernetes keeps its prepared container
content and creates fresh node state instead. A future checkpoint would have
to be captured before k3s initialization and verified for each node's private
disk and CPU configuration. No Android checkpoint, tagged-pointer patch,
renderer, relay service or Android application dependency is added here.

## Candidates identified on December 6

Upstream main at `329c3e2a6de29bda76525078357861e51c808416` includes newer SIMD
packet checksums, faster SMP bundle reconstruction, larger data TLBs, additional
inline ARM instructions and parallel CPU preparation. These were newer than the
published package selected on December 6 and are included in the December 8
upgrade above. They are adopted through a matching release rather than mixing
unreleased JavaScript with an older kernel binary.

OPFS storage is also available upstream. Its data-disk backend does not directly
replace our HTTP-backed prepared disk with independent writable overlays.
Changing it requires separate storage, reset and multi-node isolation checks.

Upstream also has UDP backends and more kernel networking options. Our inter-tab
transport still carries TCP streams, so upgrading the kernel alone does not
enable Flannel, pod routing or cluster DNS. Tailscale would add external
coordination to a project intended to work locally; it is not enabled here.

The existing [performance results](performance-results.md) describe the earlier
five-optimization benchmark on the previous runtime, not this SDK upgrade.

## Side by Side

Also reviewed [0015206a2a](https://github.com/michidk/sidebyside/commit/0015206a2a),
the functional change after the earlier performance commit. Its fullscreen UI
does not apply to this cluster workspace. Browsernetes already copies runtime
imports transitively and registers its service worker with `updateViaCache:
"none"`. The matching versioned kernel path addresses the relevant SDK/kernel
cache mismatch without adding Side by Side's legacy browser packages.

## December 6 verification

`bun test` passed 81 tests and 373 assertions. TypeScript, formatting and the
production build passed. `bun run check:runtime` booted Linux with one and two
CPUs and checked cgroup controllers, actual CPU count, k3s execution, mounted
files, PTY output and post-boot abort handling. The built web SDK imported
successfully, and the versioned kernel matched the installed package and the
asset manifest by SHA-256.

`PREPARED_BASE_URL=http://127.0.0.1:42685/ bun run integration` passed with two
Ready nodes and six Ready demo pods. It checked clean node identities,
independent writable overlays, prepared containerd images, PostgreSQL guestbook
writes and reads, and HTTP 200 from Headlamp, Prometheus and Grafana. Both VMs
stopped cleanly and temporary test state was removed. These checks used the
native SDK and HTTP assets; a browser UI check and a new performance benchmark
were not run.

# Third-party software

Helm v3.19.0 is Apache-2.0 licensed. Its archive and binary checksums are pinned
in scripts/helm-artifact.ts. The static distribution includes its license at
/licenses/helm-LICENSE.txt. Source: https://github.com/helm/helm/tree/v3.19.0.
charts/browser-headlamp is this project's small compatibility chart, using the
upstream Headlamp container image.

The website uses unkernel, xterm.js, its fit, search and web-links addons, and Zod.
The xterm packages use the MIT license; their notices are included in /licenses/. Exact versions
and integrity hashes are recorded in bun.lock. The guestbook uses pgx and
its dependencies, recorded in guest/demo/go.sum.

Guest HTTP cookies use tough-cookie 6.0.0 under BSD-3-Clause, with tldts and
tldts-core under MIT. Their license notices are included in /licenses/.
Source: https://github.com/salesforce/tough-cookie/tree/v6.0.0 and
https://github.com/remusao/tldts.

The unkernel SDK is MIT-licensed. Its Linux kernel is GPL-2.0-only. The SDK,
kernel bundle, initramfs and empty data-disk template come from unkernel tag
v0.3.0-261211-8c60aa6, commit
8c60aa603a3e57e385b2abc7217702faf9a6cf81. scripts/bundle-kernel.mjs copies the
installed package's bundle without modifications. Its SMP variant includes
Kubernetes support. Corresponding source, the pinned Linux source, patch series,
toolchain inputs and build instructions are in that upstream tag. Follow its
setup.sh and kernel/build.sh to rebuild the bundle with SMP enabled.

Upstream source: https://github.com/pithings/unkernel/tree/v0.3.0-261211-8c60aa6
Linux source and licensing: https://www.kernel.org/
Alpine guest userspace: https://alpinelinux.org/

The runtime distribution includes unkernel's LICENSE and LICENSE-MIT at
/vendor/unkernel/. Keep those notices when redistributing the website.
Do not redistribute a kernel binary without its corresponding source and
build instructions under GPL-2.0's requirements.

Container images retain their upstream licenses. Kubernetes and k3s are
Apache-2.0; Headlamp is Apache-2.0; Prometheus is Apache-2.0; Grafana is
AGPL-3.0; PostgreSQL uses the PostgreSQL License. scripts/images.ts fetches digest-pinned images from their publishers and saves
archives served by the website. Exact image references are in src/images.ts. Grafana's corresponding source is available
at https://github.com/grafana/grafana/tree/v12.3.0.

The optional Example Voting App uses Docker's Apache-2.0 licensed upstream
application, with its Python frontend, .NET worker and Node.js results page.
Source: https://github.com/dockersamples/example-voting-app. Its license is
included at /licenses/example-voting-app-LICENSE.txt. The example also uses
Redis 7.4.7 from the official container image. Image archive digests are pinned
in src/images.ts; runtime dependencies retain their upstream licenses.

Podinfo 6.17.0 uses Apache-2.0. Its source is available at
https://github.com/stefanprodan/podinfo/tree/6.17.0. kube-state-metrics 2.20.0
uses Apache-2.0, with source at
https://github.com/kubernetes/kube-state-metrics/tree/v2.20.0. Their notices
are served in /licenses/. browser-podinfo is this project's compatibility chart.

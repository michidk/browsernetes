export const images = {
  podinfo: {
    tag: "ghcr.io/stefanprodan/podinfo:6.17.0",
    digest:
      "sha256:c59a38c0a430f2c4688a8d5af70e08ed04bc0b26dd0097e4117469c7e5968d67",
  },
  kubeStateMetrics: {
    tag: "registry.k8s.io/kube-state-metrics/kube-state-metrics:v2.20.0",
    digest:
      "sha256:92b46557c71ecac53825772e4827dbcd9fca876b1950060f8fb2f2ef0d7a27af",
  },
  pause: {
    tag: "rancher/mirrored-pause:3.6",
    digest:
      "sha256:fd05cc99606e9180b261362fb625dc3759fc57cbb6f6bd4fecccec64cc85ddfd",
  },
  headlamp: {
    tag: "ghcr.io/headlamp-k8s/headlamp:v0.39.0",
    digest:
      "sha256:7fe5196cdb971bbe94de5e9409bb3db407d5ce081295cd174dc44d0d312554a2",
  },
  prometheus: {
    tag: "prom/prometheus:v3.8.0",
    digest:
      "sha256:cc649966cfe845a1d1b1c8b396fa4e530f4298fdafaa27793d9e501797238456",
  },
  grafana: {
    tag: "grafana/grafana:12.3.0",
    digest:
      "sha256:fb238b17317d9dc532b5dd9008862e3a5c1a248da2c27f420446d3e068a79c46",
  },
  postgres: {
    tag: "postgres:17.7-alpine",
    digest:
      "sha256:14b9e8eea0d2425bc2e02db4b0a0c5837663891cd1177d2be4df0f704e8d7fce",
  },
  votingRedis: {
    tag: "redis:7.4.7-alpine",
    digest:
      "sha256:02f2cc4882f8bf87c79a220ac958f58c700bdec0dfb9b9ea61b62fb0e8f1bfcf",
  },
  votingVote: {
    tag: "dockersamples/examplevotingapp_vote:latest",
    digest:
      "sha256:7102d3b952ec84e3541ee12e7217e320c52aed60b13501c3158f46376a907466",
  },
  votingResult: {
    tag: "dockersamples/examplevotingapp_result:latest",
    digest:
      "sha256:06c50992ab258e1d83406784040842bb920f6938eabac19261e7ec634f878935",
  },
  votingWorker: {
    tag: "dockersamples/examplevotingapp_worker:latest",
    digest:
      "sha256:c8a8571065479c12567e8e440836e543d185c678cd4781a32b100f71e8f39c86",
  },
  guestbook: { tag: "browser-kube/guestbook:v3", digest: null },
} as const;
export type ImageName = keyof typeof images;
export function nodeImages(index: number, count: number): ImageName[] {
  return [
    "pause",
    ...(index === 0
      ? (["headlamp", "prometheus", "grafana", "kubeStateMetrics"] as const)
      : []),
    ...(index === (count > 1 ? 1 : 0)
      ? (["postgres", "guestbook"] as const)
      : []),
  ];
}

export function imageImportScript(path: string): string {
  return `k3s ctr images import ${path}`;
}

/** containerd stores Docker Hub names with an explicit registry and namespace. */
export function containerdImageName(name: ImageName): string {
  const reference = images[name].tag;
  const slash = reference.indexOf("/");
  if (slash < 0) return `docker.io/library/${reference}`;
  const registry = reference.slice(0, slash);
  return /[.:]/.test(registry) || registry === "localhost"
    ? reference
    : `docker.io/${reference}`;
}

export function preparedImageAvailable(
  name: ImageName,
  output: string,
): boolean {
  const reference = containerdImageName(name);
  const row = output
    .split("\n")
    .find((line) => line.trim().split(/\s+/)[0] === reference);
  if (
    !row ||
    !/\scomplete\s+\(\d+\/\d+\)\s/.test(row) ||
    !/\strue\s*$/.test(row)
  )
    return false;
  const digest = images[name].digest;
  return digest === null || row.trim().split(/\s+/).includes(digest);
}

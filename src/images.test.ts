import { expect, test } from "bun:test";
import { containerdImageName, preparedImageAvailable } from "./images.ts";
test("prepared image lookup matches the canonical names stored by containerd", () => {
  expect(containerdImageName("pause")).toBe(
    "docker.io/rancher/mirrored-pause:3.6",
  );
  expect(containerdImageName("postgres")).toBe(
    "docker.io/library/postgres:17.7-alpine",
  );
  expect(containerdImageName("grafana")).toBe(
    "docker.io/grafana/grafana:12.3.0",
  );
  expect(containerdImageName("headlamp")).toBe(
    "ghcr.io/headlamp-k8s/headlamp:v0.39.0",
  );
});

test("prepared image checks require the expected reference, pinned digest and unpacked content", () => {
  const row =
    "registry.k8s.io/kube-state-metrics/kube-state-metrics:v2.20.0 application/vnd.docker.distribution.manifest.v2+json sha256:92b46557c71ecac53825772e4827dbcd9fca876b1950060f8fb2f2ef0d7a27af complete (15/15) 16.5MiB true\n";
  expect(preparedImageAvailable("kubeStateMetrics", row)).toBe(true);
  expect(preparedImageAvailable("pause", row)).toBe(false);
  expect(
    preparedImageAvailable("kubeStateMetrics", row.replace(" true", " false")),
  ).toBe(false);
  expect(
    preparedImageAvailable(
      "kubeStateMetrics",
      row.replace(" complete", " incomplete"),
    ),
  ).toBe(false);
  expect(
    preparedImageAvailable(
      "kubeStateMetrics",
      row.replace("92b46557", "00000000"),
    ),
  ).toBe(false);
  expect(
    preparedImageAvailable(
      "kubeStateMetrics",
      "REF TYPE DIGEST STATUS SIZE UNPACKED\n",
    ),
  ).toBe(false);
});

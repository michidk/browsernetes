import { z } from "zod";
import type { NodeView, PodView } from "./cluster.ts";
import type { Activity } from "./health.ts";
import { Usage } from "./usage.ts";
export const NodeInfo = z.object({
  kubeletVersion: z.string().optional(),
  kernelVersion: z.string().optional(),
  osImage: z.string().optional(),
  containerRuntimeVersion: z.string().optional(),
});
export const NodeSnapshot = z.object({
  kind: z.literal("node-snapshot"),
  name: z.string().regex(/^worker-[1-5]$/),
  phase: z.enum([
    "off",
    "booting",
    "joining",
    "ready",
    "error",
    "unresponsive",
    "draining",
    "removed",
  ]),
  detail: z.string(),
  kubernetesReady: z.boolean().optional(),
  memoryMiB: z.number().int().positive(),
  cpus: z.number().int().positive(),
  address: z.string().regex(/^10\.77\.0\.[2-6]$/),
  info: NodeInfo,
  sampledAt: z.number().nonnegative(),
  usage: Usage.optional(),
  pods: z.array(
    z.object({
      name: z.string(),
      namespace: z.string(),
      phase: z.string(),
      ready: z.boolean(),
      restarts: z.number().int().nonnegative(),
      detail: z.string(),
      message: z.string(),
      images: z.array(z.string()),
    }),
  ),
  activity: z.array(z.object({ at: z.number(), text: z.string() })),
});
export type NodeSnapshot = z.infer<typeof NodeSnapshot>;
export function nodeSnapshot(input: {
  index: number;
  view: NodeView;
  memoryMiB: number;
  cpus: number;
  info: z.infer<typeof NodeInfo>;
  sampledAt: number;
  usage?: Usage;
  pods: readonly PodView[];
  activity: readonly Activity[];
}): NodeSnapshot {
  return NodeSnapshot.parse({
    kind: "node-snapshot",
    name: input.view.name,
    phase: input.view.phase,
    detail: input.view.detail,
    kubernetesReady: input.view.kubernetesReady,
    memoryMiB: input.memoryMiB,
    cpus: input.cpus,
    address: `10.77.0.${input.index + 1}`,
    info: input.info,
    sampledAt: input.sampledAt,
    usage: input.usage,
    pods: input.pods
      .filter((p) => p.node === input.view.name)
      .map((p) => ({
        name: p.name,
        namespace: p.namespace,
        phase: p.phase,
        ready: p.ready,
        restarts: p.restarts,
        detail: p.detail,
        message: p.message,
        images: p.images ?? [],
      })),
    activity: input.activity
      .filter(
        (e) =>
          e.text.includes(`${input.view.name}:`) ||
          e.text.endsWith(` on ${input.view.name}`),
      )
      .slice(0, 12),
  });
}

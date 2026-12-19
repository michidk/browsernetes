import { NodeSnapshot } from "./node-info.ts";
import { MAX_NODES } from "./config.ts";
import { z } from "zod";
import { DeploymentOperation } from "./deployment.ts";
export const Command = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("ping"), sequence: z.number() }),
  z.object({
    kind: z.literal("deploy"),
    id: z.number(),
    operation: DeploymentOperation,
  }),
  z.object({
    kind: z.literal("boot"),
    id: z.number(),
    node: z
      .number()
      .int()
      .min(0)
      .max(MAX_NODES - 1),
    memory: z.number().int().min(1024).max(3072),
    cpus: z.number().int().min(1).max(4),
    relay: z.url(),
    diskName: z.string(),
  }),
  z.object({
    kind: z.literal("image"),
    id: z.number(),
    name: z.enum([
      "podinfo",
      "kubeStateMetrics",
      "pause",
      "headlamp",
      "prometheus",
      "grafana",
      "postgres",
      "guestbook",
      "votingRedis",
      "votingVote",
      "votingResult",
      "votingWorker",
    ]),
  }),
  z.object({
    kind: z.literal("archive"),
    id: z.number(),
    bytes: z.instanceof(Uint8Array),
  }),
  z.object({ kind: z.literal("exec"), id: z.number(), script: z.string() }),
  z.object({
    kind: z.literal("terminal"),
    id: z.number(),
    cols: z.number(),
    rows: z.number(),
  }),
  z.object({ kind: z.literal("input"), text: z.string() }),
  z.object({ kind: z.literal("resize"), cols: z.number(), rows: z.number() }),
  z.object({
    kind: z.literal("fetch"),
    id: z.number(),
    port: z.number().int().min(1).max(65535),
    url: z.string(),
    method: z.string(),
    headers: z.record(z.string(), z.string()),
    body: z.instanceof(Uint8Array).optional(),
  }),
  z.object({
    kind: z.literal("accept"),
    port: z.instanceof(MessagePort),
    guestPort: z.number(),
  }),
  z.object({
    kind: z.literal("socket"),
    port: z.instanceof(MessagePort),
    guestPort: z.number().int().min(1).max(65535),
    url: z.string(),
    protocols: z.array(z.string()),
  }),
  z.object({ kind: z.literal("follow") }),
  z.object({ kind: z.literal("stop") }),
]);
export type Command = z.infer<typeof Command>;
export const Result = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("pong"), sequence: z.number() }),
  z.object({
    kind: z.literal("image-progress"),
    id: z.number(),
    phase: z.enum(["download", "import"]),
  }),
  z.object({ kind: z.literal("booted"), id: z.number() }),
  z.object({
    kind: z.literal("result"),
    id: z.number(),
    stdout: z.string(),
    stderr: z.string(),
    exitCode: z.number().nullable(),
    signal: z.number().nullable(),
  }),
  z.object({ kind: z.literal("error"), id: z.number(), error: z.string() }),
  z.object({
    kind: z.literal("http"),
    id: z.number(),
    status: z.number(),
    headers: z.record(z.string(), z.string()),
    body: z.instanceof(Uint8Array),
  }),
  z.object({ kind: z.literal("terminal-open"), id: z.number() }),
  z.object({ kind: z.literal("output"), bytes: z.instanceof(Uint8Array) }),
  z.object({ kind: z.literal("log"), text: z.string() }),
  z.object({ kind: z.literal("exit"), reason: z.string() }),
  z.object({
    kind: z.literal("route"),
    target: z.number(),
    guestPort: z.number(),
    port: z.instanceof(MessagePort),
  }),
]);
export type Result = z.infer<typeof Result>;

export const NodeTabControl = z.discriminatedUnion("kind", [
  NodeSnapshot,
  z.object({ kind: z.literal("terminate") }),
  z.object({ kind: z.literal("node-status"), text: z.string() }),
]);

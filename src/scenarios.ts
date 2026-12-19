import { z } from "zod";
export const ScenarioId = z.enum(["single", "guestbook", "voting", "scratch"]);
export type ScenarioId = z.infer<typeof ScenarioId>;
export const scenarios = {
  single: { title: "Single-node cluster", nodes: 1, observability: true },
  guestbook: { title: "Shared guestbook", nodes: 3, observability: true },
  voting: { title: "Distributed voting app", nodes: 5, observability: true },
  scratch: { title: "Empty cluster", nodes: 1, observability: false },
} satisfies Record<
  ScenarioId,
  { title: string; nodes: number; observability: boolean }
>;
export function readScenario(url: string) {
  const value = new URL(url).searchParams.get("example");
  return value === null ? undefined : ScenarioId.parse(value);
}

import { z } from "zod";
import { ChartSource, Namespace, ReleaseName } from "./deployment.ts";
export const SharedDemo = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("podinfo"),
    replicas: z.number().int().min(1).max(6),
  }),
  z.object({ kind: z.literal("headlamp") }),
  z.object({
    kind: z.literal("chart"),
    release: ReleaseName,
    namespace: Namespace,
    source: z
      .union([ChartSource.options[0], ChartSource.options[1]])
      .refine(
        (source) => !!source.version.trim(),
        "Pin a chart version before sharing.",
      ),
    values: z.string().max(6000),
  }),
]);
export type SharedDemo = z.infer<typeof SharedDemo>;
export function demoLink(base: string, demo: SharedDemo): string {
  const url = new URL(base);
  url.search = "";
  url.searchParams.set("demo", JSON.stringify(SharedDemo.parse(demo)));
  url.hash = "/deploy";
  if (url.href.length > 12000)
    throw new Error("Use shorter values to share this chart.");
  return url.href;
}
export function readDemo(url: string): SharedDemo | undefined {
  const value = new URL(url).searchParams.get("demo");
  if (value === null) return;
  if (value.length > 12000) throw new Error("Demo link is too long.");
  return SharedDemo.parse(JSON.parse(value));
}

export const RecipePreset = z.enum(["podinfo", "podinfo-failover", "headlamp"]);
export function presetRecipe(
  value: string,
): Exclude<SharedDemo, { kind: "chart" }> {
  const preset = RecipePreset.parse(value);
  return preset === "headlamp"
    ? { kind: "headlamp" }
    : { kind: "podinfo", replicas: preset === "podinfo-failover" ? 3 : 1 };
}
export function recipeRequirements(
  demo: SharedDemo,
  views: { phase: string }[] | undefined,
) {
  const required = demo.kind === "podinfo" ? demo.replicas : 1;
  if (!views)
    return {
      allowed: true,
      label: "Start demo",
      hint: `Starts a fresh ${required}-node demo automatically.`,
    };
  const ready = views.filter((v) => v.phase === "ready").length;
  if (views[0]?.phase !== "ready")
    return {
      allowed: false,
      label: "Cluster is starting…",
      hint: "Wait for the control plane to become ready.",
    };
  if (ready < required)
    return {
      allowed: false,
      label: `Needs ${required} ready nodes`,
      hint: `${ready} of ${required} required nodes ready. Choose fewer replicas or add worker tabs in Cluster.`,
    };
  return {
    allowed: true,
    label: "Deploy recipe",
    hint: `Uses ${required} ready node${required === 1 ? "" : "s"} in this cluster.`,
  };
}

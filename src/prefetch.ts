import { forEachConcurrent } from "./concurrency.ts";
import type { ScenarioId } from "./scenarios.ts";

export function scenarioAssets(scenario: ScenarioId): string[] {
  if (scenario === "scratch") return [];
  // Images are already unpacked in the lazily read node base. Warming their
  // tar archives would download a second copy that the installer never uses.
  return ["/node.erofs"];
}

export async function prefetchAssets(
  paths: readonly string[],
  options: {
    active: () => boolean;
    fetch: (path: string) => Promise<Response>;
  },
) {
  await forEachConcurrent(paths, 2, async (path) => {
    if (!options.active()) return;
    try {
      const response = await options.fetch(path);
      // Drain without retaining image archives in the control page's JS heap.
      await response.body?.pipeTo(new WritableStream({ write() {} }));
    } catch {
      // A speculative failure is retried by the normal installer when needed.
    }
  });
}

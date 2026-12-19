import { z } from "zod";
export function removalCommands(name: string, drain: boolean) {
  z.string()
    .regex(/^worker-[1-5]$/)
    .parse(name);
  return [
    ...(drain
      ? [
          `k3s kubectl drain ${name} --ignore-daemonsets --delete-emptydir-data --timeout=120s`,
        ]
      : []),
    `k3s kubectl delete node ${name} --ignore-not-found`,
  ];
}
/** Failed eviction keeps the VM alive; never silently force a drain. */
export async function removeWorker(options: {
  name: string;
  drain: boolean;
  run: (script: string) => Promise<unknown>;
  stop: () => void;
}) {
  for (const script of removalCommands(options.name, options.drain))
    await options.run(script);
  options.stop();
}
